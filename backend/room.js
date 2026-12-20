const { decisionExplanation } = require('./explanation');

const ACTIONS = new Set(['approve', 'reject', 'defer', 'execute', 'withdraw']);
const POLICY_KEYS = ['budgetIrr', 'minRoi', 'minUplift', 'maxIncentiveIrr'];
const MAX_MONEY = 1_000_000_000_000;
const MAX_REASON = 280;

// Blocking codes produced by db/room.py; the UI turns them into Persian guidance.
const BLOCKED_MESSAGES = {
  not_recommended: 'سیاست این مورد را پیشنهاد نمی‌کند',
  below_min_uplift: 'اثر افزایشی کمتر از حداقل سیاست است',
  below_min_roi: 'بازده مورد انتظار کمتر از حداقل سیاست است',
  incentive_cap_exceeded: 'مشوق از سقف مجاز سیاست بیشتر است',
  budget_exceeded: 'بودجهٔ باقی‌مانده برای این تصمیم کافی نیست'
};

const isPlain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const validMoney = (value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY;
const round = (value, digits) => Number(value.toFixed(digits));

// Accepts only {action, reason?}; reason is optional free text up to 280 code points.
function parseAction(body) {
  if (!isPlain(body) || !ACTIONS.has(body.action)) return null;
  if (!Object.keys(body).every((key) => key === 'action' || key === 'reason')) return null;
  const reason = body.reason ?? '';
  if (typeof reason !== 'string' || [...reason].length > MAX_REASON) return null;
  return { action: body.action, reason: reason.trim() || null };
}

// Accepts an optimistic-concurrency policy update with all four guardrail thresholds.
function parsePolicy(body) {
  if (!isPlain(body) || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1) return null;
  const policy = body.policy;
  if (!isPlain(policy) || Object.keys(policy).length !== POLICY_KEYS.length) return null;
  if (!POLICY_KEYS.every((key) => Object.hasOwn(policy, key))) return null;
  const { budgetIrr, minRoi, minUplift, maxIncentiveIrr } = policy;
  if (!validMoney(budgetIrr) || !validMoney(maxIncentiveIrr)) return null;
  if (typeof minRoi !== 'number' || !Number.isFinite(minRoi) || minRoi < 0 || minRoi > 100) return null;
  if (typeof minUplift !== 'number' || !Number.isFinite(minUplift) || minUplift < 0 || minUplift > 1) return null;
  return {
    expectedVersion: body.expectedVersion,
    policy: {
      budgetIrr,
      minRoi: round(minRoi, 2),
      minUplift: round(minUplift, 3),
      maxIncentiveIrr
    }
  };
}

function readJson(request, limit = 2048) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
      else reject(413);
    });
    request.on('error', () => reject(400));
    request.on('end', () => {
      if (size > limit) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(400); }
    });
  });
}

function squash(state) {
  if (state === 'pending' || state === 'deferred') return { canApprove: true, canDefer: state === 'pending', canReject: true, canExecute: false };
  if (state === 'approved') return { canApprove: false, canDefer: false, canReject: false, canExecute: true };
  return { canApprove: false, canDefer: false, canReject: false, canExecute: false };
}

// Turns the persisted snapshot into a workflow-ready view model for the UI and API consumers.
function buildRoom(raw = {}) {
  const policy = raw.policy || {};
  const actions = raw.actions || {};
  const committed = Number(raw.committed) || 0;
  const decisions = (raw.decisions || []).map((decision) => {
    const { blocked = null, ...rest } = decision;
    const action = actions[decision.id];
    const state = action?.state || 'pending';
    const incentive = Number(decision.incentive) || 0;
    const expectedValue = Number(decision.expectedValue) || 0;
    const capabilities = squash(state);
    const blockedReason = capabilities.canApprove && blocked ? blocked : null;
    return {
      ...rest,
      blocked: state === 'pending' || state === 'deferred' ? blocked : null,
      roi: incentive ? round(expectedValue / incentive, 2) : null,
      explanation: decision.explanation || decisionExplanation(decision),
      workflow: {
        state,
        reason: action?.reason || null,
        actor: action?.actor || null,
        updatedAt: action?.updatedAt || null,
        reservedCost: action?.reservedCost || 0,
        receipt: action?.receipt || null,
        ...capabilities,
        canWithdraw: state === 'approved',
        canApprove: capabilities.canApprove && !blocked,
        blockedReason,
        blockedMessage: blockedReason ? BLOCKED_MESSAGES[blockedReason] || blockedReason : null
      }
    };
  });
  const counts = { pending: 0, deferred: 0, approved: 0, executed: 0, rejected: 0 };
  for (const decision of decisions) counts[decision.workflow.state] = (counts[decision.workflow.state] || 0) + 1;
  const budgetIrr = Number(policy.budgetIrr) || 0;
  const activeValue = decisions
    .filter(({ workflow }) => workflow.state === 'approved' || workflow.state === 'executed')
    .reduce((total, item) => total + (Number(item.expectedValue) || 0), 0);
  return {
    currency: 'IRR',
    policy: {
      budgetIrr,
      minRoi: Number(policy.minRoi) || 0,
      minUplift: Number(policy.minUplift) || 0,
      maxIncentiveIrr: Number(policy.maxIncentiveIrr) || 0,
      holdoutProtection: true,
      version: Number(policy.version) || 1,
      updatedAt: policy.updatedAt || null,
      updatedBy: policy.updatedBy || null
    },
    committed,
    remaining: Math.max(0, Number.isFinite(raw.remaining) ? raw.remaining : budgetIrr - committed),
    utilization: budgetIrr ? round(committed / budgetIrr, 4) : 0,
    counts,
    activeValue,
    eligible: decisions.filter(({ workflow }) => workflow.canApprove).length,
    decisions,
    events: raw.events || []
  };
}

function roomSnapshot(store) {
  return buildRoom(store.run('room_snapshot'));
}

module.exports = { buildRoom, roomSnapshot, parseAction, parsePolicy, readJson, BLOCKED_MESSAGES };
