const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');
const { createStore } = require('./store');
const { createServer } = require('./server');
const { readConfig } = require('./config');
const { buildRoom, roomSnapshot, parseAction, parsePolicy, readJson } = require('./room');

function fixture(t) {
  const dir = mkdtempSync(join(__dirname, '../db/.test-room-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createStore(join(dir, 'room.sqlite'));
  store.run('migrate');
  store.run('seed');
  return store;
}

const policyOf = (overrides = {}) => ({
  budgetIrr: 850_000_000, minRoi: 2, minUplift: 0.1, maxIncentiveIrr: 50_000_000, ...overrides
});
const act = (store, decisionId, action, key, extra = {}) =>
  store.run('decision_act', { decisionId, action, key, actor: 'approver-1', ...extra });
const updatePolicy = (store, expectedVersion, policy, key, actor = 'approver-1') =>
  store.run('policy_update', { actor, key, expectedVersion, policy });

test('action and policy parsers accept only strict bounded payloads', () => {
  assert.deepEqual(parseAction({ action: 'approve' }), { action: 'approve', reason: null });
  assert.deepEqual(parseAction({ action: 'reject', reason: '  گران است  ' }), { action: 'reject', reason: 'گران است' });
  assert.deepEqual(parseAction({ action: 'defer', reason: '   ' }), { action: 'defer', reason: null });
  for (const bad of [null, [], 'approve', {}, { action: 'delete' }, { action: 'approve', extra: 1 },
    { action: 'approve', reason: 5 }, { action: 'approve', reason: 'x'.repeat(281) }]) {
    assert.equal(parseAction(bad), null);
  }
  assert.deepEqual(parsePolicy({ expectedVersion: 2, policy: policyOf({ minRoi: 2.345, minUplift: 0.12345 }) }), {
    expectedVersion: 2,
    policy: { budgetIrr: 850_000_000, minRoi: 2.35, minUplift: 0.123, maxIncentiveIrr: 50_000_000 }
  });
  const invalid = [
    null, {}, { expectedVersion: 0, policy: policyOf() }, { expectedVersion: 1.5, policy: policyOf() },
    { expectedVersion: 1, policy: null }, { expectedVersion: 1, policy: { ...policyOf(), extra: 1 } },
    { expectedVersion: 1, policy: { budgetIrr: 1, minRoi: 1, minUplift: 0.1 } },
    { expectedVersion: 1, policy: policyOf({ budgetIrr: -1 }) },
    { expectedVersion: 1, policy: policyOf({ budgetIrr: 1e13 }) },
    { expectedVersion: 1, policy: policyOf({ maxIncentiveIrr: 1.5 }) },
    { expectedVersion: 1, policy: policyOf({ minRoi: -1 }) },
    { expectedVersion: 1, policy: policyOf({ minRoi: 101 }) },
    { expectedVersion: 1, policy: policyOf({ minRoi: '2' }) },
    { expectedVersion: 1, policy: policyOf({ minUplift: -0.1 }) },
    { expectedVersion: 1, policy: policyOf({ minUplift: 1.1 }) },
    { expectedVersion: 1, policy: policyOf({ minUplift: null }) }
  ];
  for (const bad of invalid) assert.equal(parsePolicy(bad), null, JSON.stringify(bad));
});

test('bounded JSON reader enforces size, syntax and stream errors', async () => {
  const request = (chunks, error) => {
    const emitter = new EventEmitter();
    queueMicrotask(() => {
      if (error) { emitter.emit('error', new Error('boom')); return; }
      for (const chunk of chunks) emitter.emit('data', Buffer.from(chunk));
      emitter.emit('end');
    });
    return emitter;
  };
  assert.deepEqual(await readJson(request(['{"action":', '"approve"}']), 64), { action: 'approve' });
  await assert.rejects(readJson(request(['{"action":"approve"}']), 5), (error) => error === 413);
  await assert.rejects(readJson(request(['{broken']), 64), (error) => error === 400);
  await assert.rejects(readJson(request([], true), 64), (error) => error === 400);
});

test('room view model derives eligibility, workflow capabilities and defaults safely', () => {
  const empty = buildRoom();
  assert.equal(empty.committed, 0);
  assert.equal(empty.remaining, 0);
  assert.equal(empty.utilization, 0);
  assert.equal(empty.policy.version, 1);
  assert.equal(empty.policy.holdoutProtection, true);
  assert.deepEqual(empty.counts, { pending: 0, deferred: 0, approved: 0, executed: 0, rejected: 0 });
  assert.deepEqual(empty.decisions, []);
  assert.deepEqual(empty.events, []);

  const room = buildRoom({
    policy: { budgetIrr: 100, minRoi: 2, minUplift: 0.1, maxIncentiveIrr: 50, version: 3, updatedAt: 'now', updatedBy: 'lead' },
    committed: 30,
    remaining: 70,
    decisions: [
      { id: 'a', status: 'recommended', expectedValue: 60, incentive: 30, upliftScore: 0.3, reason: 'r' },
      { id: 'b', status: 'recommended', expectedValue: 60, incentive: 0, upliftScore: 0.3, reason: 'r' },
      { id: 'c', status: 'recommended', expectedValue: 60, incentive: 30, upliftScore: 0.3, reason: 'r', blocked: 'budget_exceeded' }
    ],
    actions: {
      a: { state: 'executed', actor: 'x', reservedCost: 30, receipt: 'simulation-1', updatedAt: 't', reason: 'ok' },
      b: { state: 'approved', actor: 'x', reservedCost: 0, updatedAt: 't' }
    },
    events: [{ id: 1, event: 'approved' }]
  });
  assert.equal(room.utilization, 0.3);
  assert.equal(room.remaining, 70);
  assert.equal(room.eligible, 0);
  assert.equal(room.activeValue, 120);
  assert.equal(room.counts.executed, 1);
  assert.equal(room.counts.approved, 1);
  assert.equal(room.counts.pending, 1);
  assert.equal(room.decisions[0].roi, 2);
  assert.equal(room.decisions[1].roi, null);
  assert.equal(room.decisions[0].workflow.canExecute, false);
  assert.equal(room.decisions[0].workflow.receipt, 'simulation-1');
  assert.equal(room.decisions[0].explanation.confidence, null);
  assert.equal(room.decisions[2].workflow.canApprove, false);
  assert.equal(room.decisions[2].workflow.blockedReason, 'budget_exceeded');
  assert.ok(room.decisions[2].workflow.blockedMessage.includes('بودجه'));

  const capped = buildRoom({
    policy: { budgetIrr: 100, version: 1 },
    decisions: [{ id: 'd', status: 'recommended', expectedValue: 60, incentive: 30, blocked: 'custom_reason', reason: 'r' }]
  });
  assert.equal(capped.decisions[0].workflow.blockedMessage, 'custom_reason');
  assert.equal(capped.decisions[0].workflow.canApprove, false);
  assert.equal(capped.remaining, 100);
});

test('decision workflow reserves budget, records receipts and enforces legal transitions', (t) => {
  const store = fixture(t);
  const initial = roomSnapshot(store);
  assert.equal(initial.policy.version, 1);
  assert.equal(initial.policy.budgetIrr, 850_000_000);
  assert.equal(initial.committed, 0);
  assert.equal(initial.remaining, 850_000_000);
  assert.equal(initial.eligible, 4);
  assert.equal(initial.decisions.length, 6);
  assert.equal(initial.counts.pending, 6);
  const byId = (snapshot) => Object.fromEntries(snapshot.decisions.map((item) => [item.id, item]));
  let decisions = byId(initial);
  assert.equal(decisions.usr_1042.workflow.canApprove, true);
  assert.equal(decisions.usr_1042.workflow.canDefer, true);
  assert.equal(decisions.usr_5139.workflow.canApprove, false);
  assert.equal(decisions.usr_5139.workflow.blockedReason, 'not_recommended');
  assert.equal(decisions.usr_3881.workflow.blockedReason, 'not_recommended');

  assert.equal(act(store, 'missing', 'approve', 'missing-key').status, 404);
  assert.equal(act(store, 'usr_1042', 'delete', 'missing-key').status, 400);
  assert.equal(act(store, 'usr_5139', 'approve', 'holdout-key').code, 'not_recommended');

  const approved = act(store, 'usr_1042', 'approve', 'approve-one', { reason: 'اولویت اول' });
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.body.result, { decisionId: 'usr_1042', workflowState: 'approved', reservedCost: 35_000_000 });
  assert.deepEqual(act(createStore(store.file), 'usr_1042', 'approve', 'approve-one', { reason: 'اولویت اول' }), approved);
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-one', { reason: 'دیگر' }).code, 'idempotency_conflict');
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-one', { reason: 'اولویت اول', actor: 'other' }).code, 'idempotency_conflict');
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-again').code, 'decision_already_approved');
  assert.equal(act(store, 'usr_1042', 'reject', 'reject-approved').code, 'decision_already_approved');
  assert.equal(act(store, 'usr_1042', 'defer', 'defer-approved').code, 'decision_not_pending');

  const executed = act(store, 'usr_1042', 'execute', 'execute-one');
  assert.equal(executed.status, 200);
  assert.equal(executed.body.result.workflowState, 'executed');
  assert.match(executed.body.result.receipt, /^simulation-[a-f0-9]{24}$/);
  assert.deepEqual(act(store, 'usr_1042', 'execute', 'execute-one'), executed);
  assert.equal(act(store, 'usr_1042', 'execute', 'execute-two').code, 'decision_already_executed');
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-executed').code, 'decision_already_executed');
  assert.equal(act(store, 'usr_1042', 'reject', 'reject-executed').code, 'decision_already_executed');

  const deferred = act(store, 'usr_6942', 'defer', 'defer-one', { reason: 'هفتهٔ بعد' });
  assert.equal(deferred.body.result.workflowState, 'deferred');
  assert.equal(act(store, 'usr_6942', 'defer', 'defer-two').code, 'decision_not_pending');
  assert.equal(act(store, 'usr_6942', 'execute', 'execute-deferred').code, 'decision_not_approved');
  const revived = act(store, 'usr_6942', 'approve', 'approve-deferred');
  assert.equal(revived.body.result.reservedCost, 40_000_000);

  assert.equal(act(store, 'usr_2318', 'execute', 'execute-pending').code, 'decision_not_approved');
  const rejected = act(store, 'usr_2318', 'reject', 'reject-one', { reason: 'بودجهٔ بهتر' });
  assert.equal(rejected.body.result.workflowState, 'rejected');
  assert.equal(act(store, 'usr_2318', 'reject', 'reject-two').code, 'decision_already_rejected');
  assert.equal(act(store, 'usr_2318', 'approve', 'approve-rejected').code, 'decision_rejected');
  assert.equal(act(store, 'usr_2318', 'execute', 'execute-rejected').code, 'decision_rejected');
  assert.equal(act(store, 'usr_0774', 'defer', 'defer-reject').body.result.workflowState, 'deferred');
  assert.equal(act(store, 'usr_0774', 'reject', 'reject-deferred').body.result.workflowState, 'rejected');

  const snapshot = roomSnapshot(createStore(store.file));
  decisions = byId(snapshot);
  assert.equal(snapshot.committed, 75_000_000);
  assert.equal(snapshot.remaining, 775_000_000);
  assert.equal(snapshot.activeValue, 164_000_000 + 188_000_000);
  assert.equal(snapshot.eligible, 0);
  assert.deepEqual(snapshot.counts, { pending: 2, deferred: 0, approved: 1, executed: 1, rejected: 2 });
  assert.equal(decisions.usr_1042.workflow.receipt.startsWith('simulation-'), true);
  assert.equal(decisions.usr_1042.workflow.reason, 'اولویت اول');
  assert.equal(decisions.usr_1042.workflow.actor, 'approver-1');
  assert.equal(decisions.usr_1042.workflow.canExecute, false);
  assert.equal(decisions.usr_6942.workflow.canExecute, true);
  assert.equal(decisions.usr_2318.workflow.reason, 'بودجهٔ بهتر');
  assert.equal(decisions.usr_2318.workflow.canReject, false);
  assert.equal(snapshot.events[0].event, 'rejected');
  assert.equal(snapshot.events[0].decisionId, 'usr_0774');
});

test('policy updates are versioned, idempotent and recalculate eligibility', (t) => {
  const store = fixture(t);
  assert.equal(updatePolicy(store, 2, policyOf(), 'policy-stale').code, 'policy_conflict');
  assert.equal(updatePolicy(store, 1, policyOf({ budgetIrr: 0, minRoi: 0, minUplift: 0, maxIncentiveIrr: 0 }), 'policy-zero').status, 200);
  let snapshot = roomSnapshot(store);
  assert.equal(snapshot.policy.version, 2);
  assert.equal(snapshot.eligible, 0);
  const codes = Object.fromEntries(snapshot.decisions.map((item) => [item.id, item.workflow.blockedReason]));
  assert.equal(codes.usr_1042, 'incentive_cap_exceeded');
  assert.equal(codes.usr_2318, 'incentive_cap_exceeded');

  const second = updatePolicy(store, 2, policyOf({ budgetIrr: 50_000_000, minRoi: 4, minUplift: 0.1, maxIncentiveIrr: 30_000_000 }), 'policy-two');
  assert.equal(second.status, 200);
  assert.equal(second.body.result.policy.version, 3);
  assert.equal(second.body.result.policy.minRoi, 4);
  assert.deepEqual(updatePolicy(store, 2, policyOf({ budgetIrr: 50_000_000, minRoi: 4, minUplift: 0.1, maxIncentiveIrr: 30_000_000 }), 'policy-two'), second);
  assert.equal(updatePolicy(store, 2, policyOf(), 'policy-two').code, 'idempotency_conflict');
  snapshot = roomSnapshot(store);
  const blocked = Object.fromEntries(snapshot.decisions.map((item) => [item.id, item.workflow.blockedReason]));
  assert.equal(blocked.usr_1042, 'incentive_cap_exceeded');
  assert.equal(blocked.usr_2318, null);
  assert.equal(blocked.usr_0774, 'below_min_roi');
  assert.equal(blocked.usr_6942, 'incentive_cap_exceeded');
  assert.equal(snapshot.eligible, 1);
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-capped').code, 'incentive_cap_exceeded');
  assert.equal(act(store, 'usr_2318', 'approve', 'approve-two').status, 200);

  assert.equal(updatePolicy(store, 3, policyOf({ budgetIrr: 20_000_000, minRoi: 0, minUplift: 0, maxIncentiveIrr: 50_000_000 }), 'policy-below').code, 'budget_below_committed');
  const third = updatePolicy(store, 3, policyOf({ budgetIrr: 30_000_000, minRoi: 0, minUplift: 0, maxIncentiveIrr: 50_000_000 }), 'policy-three');
  assert.equal(third.body.result.policy.version, 4);
  snapshot = roomSnapshot(store);
  assert.equal(snapshot.committed, 25_000_000);
  assert.equal(snapshot.remaining, 5_000_000);
  assert.equal(snapshot.decisions.find(({ id }) => id === 'usr_1042').workflow.blockedReason, 'budget_exceeded');
  assert.equal(snapshot.decisions.find(({ id }) => id === 'usr_0774').workflow.blockedReason, 'budget_exceeded');
  assert.equal(act(store, 'usr_1042', 'approve', 'approve-over-budget').code, 'budget_exceeded');
  assert.equal(act(store, 'usr_0774', 'approve', 'approve-over-budget-two').code, 'budget_exceeded');

  const fourth = updatePolicy(store, 4, policyOf({ budgetIrr: 30_000_000, minRoi: 0, minUplift: 0.35, maxIncentiveIrr: 50_000_000 }), 'policy-four');
  assert.equal(fourth.body.result.policy.version, 5);
  snapshot = roomSnapshot(store);
  assert.equal(snapshot.decisions.find(({ id }) => id === 'usr_1042').workflow.blockedReason, 'below_min_uplift');
  assert.equal(snapshot.events[0].event, 'policy_updated');
  assert.equal(snapshot.events[0].decisionId, 'policy');
  assert.equal(snapshot.events[0].actor, 'approver-1');
  assert.equal(snapshot.policy.updatedBy, 'approver-1');
  assert.equal(snapshot.policy.holdoutProtection, true);
  assert.throws(() => store.run('unknown'));
});

test('policy preview is read-only and its budget plan respects shared funds and holdouts', (t) => {
  const store = fixture(t);
  const preview = (policy, expectedVersion = 1) => store.run('policy_preview', { policy, expectedVersion });
  const draft = policyOf({ budgetIrr: 65_000_000 });
  const first = preview(draft).body;
  assert.equal(first.eligibleAfter, 4);
  assert.deepEqual(first.plan.selected.map(({ id }) => id), ['usr_6942', 'usr_2318']);
  assert.equal(first.plan.costIrr, 65_000_000);
  assert.equal(first.plan.netValueIrr, 251_000_000);
  assert.equal(first.canSave, true);
  assert.equal(preview(draft, 2).code, 'policy_conflict');

  assert.equal(act(store, 'usr_1042', 'approve', 'preview-approve').status, 200);
  assert.equal(act(store, 'usr_0774', 'defer', 'preview-defer').status, 200);
  const before = roomSnapshot(store);
  const below = preview(policyOf({ budgetIrr: 1 })).body;
  assert.equal(below.canSave, false);
  assert.equal(below.remainingIrr, 0);
  assert.deepEqual(below.plan.selected, []);
  const plan = preview(draft).body;
  assert.equal(plan.committedIrr, 35_000_000);
  assert.deepEqual(plan.plan.selected.map(({ id }) => id), ['usr_2318']);
  assert.deepEqual(plan.changes.map(({ id, after }) => [id, after]), [['usr_6942', 'budget_exceeded']]);
  assert.deepEqual(roomSnapshot(store), before);
  assert.equal(updatePolicy(store, 1, draft, 'preview-save').status, 200);
  assert.equal(roomSnapshot(store).eligible, plan.eligibleAfter);
});

test('withdrawing requires an approved decision and releases funds exactly once', (t) => {
  const store = fixture(t);
  const id = 'usr_1042';
  const reason = { reason: 'بازبینی بودجه' };
  assert.equal(act(store, id, 'withdraw', 'withdraw-pending', reason).status, 409);
  assert.equal(act(store, id, 'approve', 'withdraw-approve').status, 200);
  assert.equal(act(store, id, 'withdraw', 'withdraw-no-reason').code, 'withdraw_reason_required');
  const withdrawal = act(store, id, 'withdraw', 'withdraw-approved', reason);
  assert.deepEqual(withdrawal.body.result, { decisionId: id, workflowState: 'deferred', reservedCost: 0, releasedCost: 35_000_000 });
  const reloaded = createStore(store.file);
  assert.deepEqual(act(reloaded, id, 'withdraw', 'withdraw-approved', reason), withdrawal);
  assert.equal(act(reloaded, id, 'execute', 'withdraw-execute').status, 409);
  const snapshot = roomSnapshot(reloaded);
  assert.equal(snapshot.committed, 0);
  assert.equal(snapshot.events.filter(({ event }) => event === 'approval_withdrawn').length, 1);
  assert.equal(snapshot.events[0].detail, reason.reason);
  assert.equal(act(store, id, 'approve', 'withdraw-reapprove').status, 200);
  assert.equal(act(store, id, 'execute', 'withdraw-after-reapproval').status, 200);
  assert.equal(act(store, id, 'withdraw', 'withdraw-after-execute', reason).status, 409);
  assert.equal(roomSnapshot(store).committed, 35_000_000);
});

test('room HTTP routes require approver role, idempotency and strict JSON', async (t) => {
  const store = fixture(t);
  const config = readConfig({ MAND_APPROVER_KEY: 'a'.repeat(32), MAND_VIEWER_KEY: 'v'.repeat(32) });
  const server = createServer({ store, config, autoDispatch: false });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const action = (id, key, body, token = config.approverKey, type = 'application/json') => fetch(`${base}/api/decisions/${id}/actions`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...(type ? { 'Content-Type': type } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  const policy = (key, body, token = config.approverKey, type = 'application/json') => fetch(`${base}/api/policy`, {
    method: 'PUT',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...(type ? { 'Content-Type': type } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });

  const room = await fetch(`${base}/api/room`);
  assert.equal(room.status, 200);
  assert.equal(room.headers.get('x-request-id').length > 10, true);
  const initial = await room.json();
  assert.equal(initial.policy.version, 1);
  assert.equal(initial.decisions.length, 6);
  assert.equal(initial.decisions[0].explanation.confidence, null);

  const preview = (body, type = 'application/json') => fetch(`${base}/api/policy/preview`, {
    method: 'POST', headers: { 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  const draft = { expectedVersion: 1, policy: policyOf({ budgetIrr: 65_000_000 }) };
  const projected = await preview(draft);
  assert.equal(projected.status, 200);
  assert.equal((await projected.json()).plan.costIrr, 65_000_000);
  assert.equal((await preview(draft, 'text/plain')).status, 415);
  assert.equal((await preview('{broken')).status, 400);
  assert.equal((await preview('x'.repeat(3000))).status, 413);
  assert.equal((await preview({ expectedVersion: 1, policy: {} })).status, 400);
  assert.equal((await preview({ ...draft, expectedVersion: 2 })).status, 409);
  assert.equal((await action('usr_1042', 'http-withdraw', { action: 'withdraw', reason: 'test' }, config.viewerKey)).status, 403);

  assert.equal((await action('usr_1042', 'http-key-1', { action: 'approve' }, '')).status, 401);
  assert.equal((await action('usr_1042', 'http-key-1', { action: 'approve' }, config.viewerKey)).status, 403);
  assert.equal((await action('usr_1042', null, { action: 'approve' })).status, 400);
  assert.equal((await action('usr_1042', 'http-key-1', { action: 'approve' }, config.approverKey, 'text/plain')).status, 415);
  assert.equal((await action('usr_1042', 'http-key-1', 'x'.repeat(3000))).status, 413);
  assert.equal((await action('usr_1042', 'http-key-1', '{broken')).status, 400);
  assert.equal((await action('usr_1042', 'http-key-1', { action: 'approve', extra: true })).status, 400);
  assert.equal((await action('missing', 'http-key-1', { action: 'approve' })).status, 404);
  assert.equal((await action('usr_2318', 'http-key-2', { action: 'approve' }, config.approverKey, 'application/json; charset=utf-8')).status, 200);
  const approveBody = { action: 'approve', reason: 'تأیید اول' };
  const first = await action('usr_1042', 'http-key-3', approveBody);
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.result.workflowState, 'approved');
  assert.equal(firstBody.room.committed, 60_000_000);
  assert.equal(firstBody.room.decisions.find(({ id }) => id === 'usr_1042').workflow.state, 'approved');
  const replay = await action('usr_1042', 'http-key-3', approveBody);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), firstBody);
  assert.equal((await action('usr_1042', 'http-key-3', { action: 'execute' })).status, 409);
  assert.equal((await action('usr_1042', 'http-key-4', { action: 'approve' })).status, 409);
  const execute = await action('usr_1042', 'http-key-5', { action: 'execute' });
  assert.equal(execute.status, 200);
  const executed = await execute.json();
  assert.match(executed.result.receipt, /^simulation-/);
  assert.equal(executed.room.counts.executed, 1);

  assert.equal((await policy('http-policy-1', { expectedVersion: 1, policy: policyOf() }, '')).status, 401);
  assert.equal((await policy('http-policy-1', { expectedVersion: 1, policy: policyOf() }, config.viewerKey)).status, 403);
  assert.equal((await policy(null, { expectedVersion: 1, policy: policyOf() })).status, 400);
  assert.equal((await policy('http-policy-1', { expectedVersion: 1, policy: policyOf() }, config.approverKey, 'text/plain')).status, 415);
  assert.equal((await policy('http-policy-1', 'x'.repeat(3000))).status, 413);
  assert.equal((await policy('http-policy-1', '{broken')).status, 400);
  assert.equal((await policy('http-policy-1', { expectedVersion: 1, policy: { budgetIrr: 1 } })).status, 400);
  const next = policyOf({ budgetIrr: 200_000_000, minRoi: 3, minUplift: 0.2, maxIncentiveIrr: 45_000_000 });
  const saved = await policy('http-policy-2', { expectedVersion: 1, policy: next });
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.equal(savedBody.result.policy.version, 2);
  assert.equal(savedBody.room.policy.version, 2);
  assert.equal(savedBody.room.policy.budgetIrr, 200_000_000);
  const policyReplay = await policy('http-policy-2', { expectedVersion: 1, policy: next });
  assert.deepEqual(await policyReplay.json(), savedBody);
  assert.equal((await policy('http-policy-3', { expectedVersion: 1, policy: next })).status, 409);
  assert.equal((await policy('http-policy-2', { expectedVersion: 1, policy: policyOf() })).status, 409);
  assert.equal((await policy('http-policy-4', { expectedVersion: 2, policy: policyOf({ budgetIrr: 1_000_000 }) })).status, 422);
  assert.equal((await fetch(`${base}/api/room`, { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(`${base}/api/decisions/usr_1042/actions`)).status, 404);
});
