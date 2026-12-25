const number = new Intl.NumberFormat('fa-IR');
const formatIrr = (value) => `${number.format(Math.round(value / 1000000))} میلیون ریال`;
const formatMillion = (value) => `${number.format(value)} م.ت`;
const formatScore = (value) => new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 0 }).format(value);
const formatCount = (value) => number.format(value);
const decimal = (value) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(value);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

// Room timestamps are UTC ISO strings; synthetic timeline entries are already local wall-clock.
const dateTimeTehran = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });
const dateTimeLocal = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
function formatDateTime(value) {
  const text = String(value ?? '');
  if (!text) return '';
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text);
  const date = new Date(local ? `${text}:00Z` : text);
  if (Number.isNaN(date.getTime())) return text.slice(0, 16).replace('T', ' ');
  return (local ? dateTimeLocal : dateTimeTehran).format(date);
}
const timelineLabels = { order: 'خرید', campaign: 'کمپین', loyalty: 'باشگاه مشتریان', support: 'پشتیبانی', consent: 'رضایت' };

const VIEWS = {
  room: { title: 'میز تصمیم', eyebrow: 'سیاست‌نامه، تصمیم، تأیید و اجرا' },
  customers: { title: 'مشتریان', eyebrow: 'پروفایل، ارزش و پیشنهاد' },
  market: { title: 'بازار', eyebrow: 'رقیبان و شکاف محصول' },
  report: { title: 'گزارش', eyebrow: 'عملکرد شش‌ماهه' },
  campaigns: { title: 'کمپین‌ها', eyebrow: 'اجرا و حاکمیت ارسال' },
  growth: { title: 'رشد و آزمایش', eyebrow: 'مشوق، آزمایش و زمان‌بندی' },
  pilot: { title: 'پایلوت', eyebrow: 'آزمون میدانی' }
};

const state = { market: 'wide', payload: null, room: null };
const activationKeys = new Map();
const actionKeys = new Map();
const stateLabels = { draft: 'پیش‌نویس', queued: 'در صف', sending: 'در حال شبیه‌سازی', sent: 'شبیه‌سازی تأیید شد', failed: 'شبیه‌سازی ناموفق' };
const workflowLabels = { pending: 'در انتظار تصمیم', deferred: 'به تعویق افتاده', approved: 'تأییدشده · بودجه رزرو شد', executed: 'اجرا شد (شبیه‌سازی)', rejected: 'ردشده' };
const workflowTone = { pending: '', deferred: 'pill--warn', approved: 'pill--info', executed: 'pill--ok', rejected: 'pill--bad' };
const workflowOrder = { pending: 0, deferred: 1, approved: 2, executed: 3, rejected: 4 };
const actionVerbs = { approve: 'تأیید و رزرو بودجه', defer: 'تعویق', reject: 'رد', execute: 'اجرای شبیه‌سازی', withdraw: 'لغو تأیید' };
const eventLabels = { approved: 'تأیید تصمیم', rejected: 'رد تصمیم', deferred: 'تعویق تصمیم', executed: 'اجرای شبیه‌سازی', policy_updated: 'به‌روزرسانی سیاست‌نامه', approval_withdrawn: 'لغو تأیید و آزادسازی بودجه' };
const policyInputs = ['#policy-budget', '#policy-roi', '#policy-uplift', '#policy-cap'];
let previewRevision = 0;
const roomErrors = {
  decision_already_approved: 'این تصمیم قبلاً تأیید شده است.',
  decision_already_executed: 'این تصمیم قبلاً اجرا شده است.',
  decision_rejected: 'این تصمیم رد شده است.',
  decision_not_pending: 'فقط تصمیمِ در انتظار قابل تعویق است.',
  decision_not_approved: 'ابتدا تصمیم را تأیید و بودجه را رزرو کنید.',
  decision_already_rejected: 'این تصمیم قبلاً رد شده است.',
  decision_not_found: 'این تصمیم پیدا نشد.',
  withdraw_reason_required: 'برای لغو تأیید، دلیل را وارد کنید.',
  not_recommended: 'سیاست‌نامه این مورد را برای مداخله پیشنهاد نمی‌کند.',
  below_min_uplift: 'اثر افزایشی از حداقل سیاست کمتر است.',
  below_min_roi: 'بازده مورد انتظار از حداقل سیاست کمتر است.',
  incentive_cap_exceeded: 'مشوق از سقف مجاز سیاست بیشتر است.',
  budget_exceeded: 'بودجهٔ باقی‌مانده برای این تصمیم کافی نیست.',
  policy_conflict: 'سیاست‌نامه هم‌زمان تغییر کرده بود؛ نسخهٔ تازه بارگذاری شد.',
  budget_below_committed: 'سقف بودجه نمی‌تواند کمتر از بودجهٔ رزروشده باشد.',
  idempotency_conflict: 'همین درخواست با محتوای متفاوت تکرار شده است؛ دوباره تلاش کنید.'
};
const bandLabels = { champion: 'قهرمان', loyal: 'وفادار', 'at-risk': 'در خطر', lost: 'از دست‌رفته', potential: 'بالقوه' };
const offerReasons = { cooldown: 'دورهٔ خنک‌شدن', segment: 'خارج از سگمنت', negative_value: 'ارزش خالص منفی', holdout: 'گروه کنترل' };
const healthLabels = { healthy: 'سالم', degraded: 'با اختلال', down: 'قطع' };
const decisionLabels = { ship: 'اجرا شود', stop: 'متوقف شود', continue: 'ادامهٔ آزمون' };
const scanStatus = { integrated: 'این نسخه', existing: 'از قبل موجود', roadmap: 'نقشهٔ راه', 'not-covered': 'بدون پوشش' };

const $ = (selector) => document.querySelector(selector);
const setHtml = (selector, html) => { $(selector).innerHTML = html; };
const setText = (selector, text) => { $(selector).textContent = text; };
function showStatus(node, text, tone = '') {
  node.textContent = text;
  node.dataset.tone = tone;
}

function renderExplanation(value) {
  if (!value) return '';
  return `<details class="explain"><summary>دلیل و محدودیت‌ها</summary><ul>${value.factors.map((factor) => `<li>${escape(factor)}</li>`).join('')}</ul><p>${escape(value.counterfactual)}</p><small>دادهٔ مصنوعی · اطمینان آماری محاسبه نشده</small></details>`;
}

function policyDetail(detail) {
  try {
    const value = JSON.parse(detail);
    return `نسخهٔ ${formatCount(value.version)} · بودجه ${formatIrr(value.budgetIrr)} · حداقل بازده ${decimal(value.minRoi)}× · حداقل اثر ${formatScore(value.minUplift)} · سقف مشوق ${formatIrr(value.maxIncentiveIrr)}`;
  } catch {
    return detail;
  }
}

function renderFlight(room) {
  const open = room.counts.pending + room.counts.deferred;
  const steps = [
    { label: 'سیاست‌نامه', meta: `نسخهٔ ${formatCount(room.policy.version)} · سقف ${formatIrr(room.policy.budgetIrr)}`, done: true },
    { label: 'بررسی و تصمیم', meta: `${formatCount(open)} تصمیم باز · ${formatCount(room.eligible)} واجدشرط`, active: open > 0 },
    { label: 'تأیید و رزرو بودجه', meta: `${formatCount(room.counts.approved)} آمادهٔ اجرا`, active: room.counts.approved > 0 },
    { label: 'اجرای شبیه‌سازی', meta: `${formatCount(room.counts.executed)} رسید ثبت‌شده`, active: room.counts.executed > 0 }
  ];
  setHtml('#room-steps', steps.map((step, index) => `
    <li class="flow-step ${step.done ? 'is-done' : ''} ${step.active ? 'is-active' : ''}">
      <b>${formatCount(index + 1)}</b>
      <div><strong>${escape(step.label)}</strong><small>${escape(step.meta)}</small></div>
    </li>`).join(''));
}

function renderQueue(room) {
  const items = [...room.decisions].sort((a, b) => {
    const order = (workflowOrder[a.workflow.state] ?? 9) - (workflowOrder[b.workflow.state] ?? 9);
    return order || (Number(b.expectedValue) || 0) - (Number(a.expectedValue) || 0);
  });
  setHtml('#decision-queue', items.map((item) => {
    const workflow = item.workflow;
    const blocked = workflow.blockedReason;
    const open = workflow.state === 'pending' || workflow.state === 'deferred';
    const actions = [];
    if (workflow.canApprove) actions.push(`<button class="btn btn--primary btn--sm queue-action" type="button" data-action="approve" data-id="${escape(item.id)}">تأیید و رزرو بودجه</button>`);
    else if (open && blocked) actions.push(`<button class="btn btn--primary btn--sm" type="button" disabled title="${escape(workflow.blockedMessage)}">تأیید ناممکن</button>`);
    if (workflow.canExecute) actions.push(`<button class="btn btn--primary btn--sm queue-action" type="button" data-action="execute" data-id="${escape(item.id)}">اجرای شبیه‌سازی</button>`);
    if (workflow.canWithdraw) actions.push(`<button class="btn btn--secondary btn--sm queue-action" type="button" data-action="withdraw" data-id="${escape(item.id)}">لغو تأیید</button>`);
    if (workflow.canDefer) actions.push(`<button class="btn btn--secondary btn--sm queue-action" type="button" data-action="defer" data-id="${escape(item.id)}">تعویق</button>`);
    if (workflow.canReject) actions.push(`<button class="btn btn--danger btn--sm queue-action" type="button" data-action="reject" data-id="${escape(item.id)}">رد</button>`);
    const editable = open || workflow.state === 'approved';
    const initials = Array.from(String(item.name || ''))[0] || String(item.id || '').split('_').pop().slice(0, 2);
    return `
    <article class="queue-card state-${escape(workflow.state)}" data-decision="${escape(item.id)}">
      <header class="queue-card-head">
        <div class="queue-identity">
          <span class="avatar" aria-hidden="true">${escape(initials)}</span>
          <div><h3>${escape(item.name)}</h3><p>${escape(item.segment)} · ${escape(item.id)}</p></div>
        </div>
        <span class="pill ${workflowTone[workflow.state] || ''}">${escape(workflowLabels[workflow.state] || workflow.state)}</span>
      </header>
      <div class="queue-metrics">
        <div><small>ریسک نمونه</small><strong class="${item.riskScore >= .65 ? 'score--high' : 'score--low'}">${formatScore(item.riskScore)}</strong></div>
        <div><small>اثر افزایشی</small><strong class="value-up">${formatScore(item.upliftScore)}</strong></div>
        <div><small>بازده مورد انتظار</small><strong>${item.roi === null || item.roi === undefined ? '—' : `${decimal(item.roi)}×`}</strong></div>
        <div><small>پیشنهاد</small><strong>${item.status === 'recommended' ? `${escape(item.channel)} · ${formatIrr(item.incentive)}` : 'بدون مداخله'}</strong></div>
      </div>
      <p class="queue-timing">زمان پیشنهادی: ${escape(item.timing)}${workflow.updatedAt ? ` · آخرین تغییر: ${escape(formatDateTime(workflow.updatedAt))}` : ''}</p>
      ${open && blocked ? `<p class="queue-blocked">مسدودشده با سیاست‌نامه: ${escape(workflow.blockedMessage)}</p>` : ''}
      ${workflow.receipt ? `<p class="queue-receipt" dir="ltr">رسید شبیه‌سازی: ${escape(workflow.receipt)}</p>` : ''}
      ${workflow.reason ? `<p class="queue-reason-note">یادداشت تصمیم: ${escape(workflow.reason)}</p>` : ''}
      ${renderExplanation(item.explanation)}
      ${editable ? `<label class="queue-note"><span>${workflow.canWithdraw ? 'دلیل تصمیم (برای لغو تأیید الزامی)' : 'دلیل تصمیم (اختیاری)'}</span><input class="queue-reason" data-reason-for="${escape(item.id)}" type="text" maxlength="280" placeholder="مثلاً: اولویت کمپین بازگشت وجه"></label>` : ''}
      <footer class="queue-actions">${actions.join('') || '<span class="hint">گردش‌کار این تصمیم بسته شده است.</span>'}</footer>
    </article>`;
  }).join(''));
  document.querySelectorAll('.queue-action').forEach((button) => button.addEventListener('click', () => submitDecision(button)));
}

function renderEvents(room) {
  const names = new Map(room.decisions.map((item) => [item.id, item.name]));
  setHtml('#room-events', room.events.length ? room.events.map((event) => `
    <li class="activity-item activity-${escape(event.event)}">
      <span class="activity-dot" aria-hidden="true"></span>
      <div>
        <strong>${escape(eventLabels[event.event] || event.event)}${event.decisionId === 'policy' ? '' : ` · ${escape(names.get(event.decisionId) || event.decisionId)}`}</strong>
        <small>${escape(event.actor || 'سامانه')} · ${escape(formatDateTime(event.timestamp))}</small>
        ${event.detail ? `<p>${escape(event.decisionId === 'policy' ? policyDetail(event.detail) : event.detail)}</p>` : ''}
      </div>
    </li>`).join('') : '<li class="activity-empty hint">هنوز رخدادی ثبت نشده است؛ اولین تصمیم را بگیرید.</li>');
}

function renderRoom(room) {
  clearPolicyPreview();
  state.room = room;
  const { policy, counts } = room;
  setText('#room-committed', formatIrr(room.committed));
  setText('#room-budget-note', `از سقف ${formatIrr(policy.budgetIrr)} · مصرف ${formatScore(room.utilization)}`);
  setText('#room-remaining', formatIrr(room.remaining));
  setText('#room-eligible', `${formatCount(room.eligible)} تصمیم واجدشرط تأیید`);
  setText('#room-active-value', formatIrr(room.activeValue));
  setText('#room-state-note', `${formatCount(counts.approved)} تأییدشده · ${formatCount(counts.executed)} اجراشده · ${formatCount(counts.rejected)} ردشده`);
  setText('#room-policy-roi', `${decimal(policy.minRoi)}×`);
  setText('#room-policy-version', `حداقل اثر ${formatScore(policy.minUplift)} · سقف مشوق ${formatIrr(policy.maxIncentiveIrr)}`);
  setText('#policy-version', `نسخهٔ ${formatCount(policy.version)}`);
  setText('#policy-meta', policy.updatedAt ? `آخرین تغییر توسط ${policy.updatedBy || 'سامانه'} · ${formatDateTime(policy.updatedAt)}` : 'مقادیر پیش‌فرض دمو');
  const width = Math.min(100, Math.max(0, Math.round(room.utilization * 100)));
  setHtml('#room-meter', `<span style="width:${width}%"></span>`);
  const values = {
    '#policy-budget': policy.budgetIrr / 1000000,
    '#policy-roi': policy.minRoi,
    '#policy-uplift': Number((policy.minUplift * 100).toFixed(1)),
    '#policy-cap': policy.maxIncentiveIrr / 1000000
  };
  for (const [selector, value] of Object.entries(values)) {
    const input = $(selector);
    if (input && !input.dataset.dirty) input.value = String(value);
  }
  renderFlight(room);
  renderQueue(room);
  renderEvents(room);
}

async function submitDecision(button) {
  const keyInput = $('#approver-key');
  const status = $('#room-status');
  const key = keyInput.value.trim();
  if (!key) {
    showStatus(status, 'کلید مسئول تأیید لازم است؛ آن را در نوار بالا وارد کنید.', 'error');
    keyInput.focus();
    return;
  }
  const id = button.dataset.id;
  const action = button.dataset.action;
  const verb = actionVerbs[action] || action;
  if ((action === 'approve' || action === 'execute') && !window.confirm(`${verb}: فقط شبیه‌سازی است و پیامی ارسال نمی‌شود. ادامه می‌دهید؟`)) return;
  const reasonInput = document.querySelector(`.queue-reason[data-reason-for="${id}"]`);
  const reason = reasonInput ? reasonInput.value.trim() : '';
  if (action === 'withdraw' && !reason) {
    showStatus(status, roomErrors.withdraw_reason_required, 'error');
    reasonInput?.focus();
    return;
  }
  if (action === 'withdraw' && !window.confirm('رزرو آزاد می‌شود و تصمیم به وضعیت تعویق برمی‌گردد. ادامه می‌دهید؟')) return;
  const cacheKey = `${id}:${action}:${reason}`;
  if (!actionKeys.has(cacheKey)) actionKeys.set(cacheKey, crypto.randomUUID());
  const idempotency = actionKeys.get(cacheKey);
  button.disabled = true;
  showStatus(status, 'در حال ثبت…');
  try {
    const response = await fetch(`/api/decisions/${encodeURIComponent(id)}/actions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': idempotency, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, reason })
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401) { keyInput.value = ''; throw new Error('کلید معتبر نیست؛ آن را در نوار بالا دوباره وارد کنید.'); }
      if (response.status === 403) throw new Error('نقش مسئول تأیید لازم است.');
      if (response.status === 409 || response.status === 422) getJson('/api/room').then(renderRoom).catch(() => {});
      throw new Error(roomErrors[result?.error?.code] || 'درخواست پذیرفته نشد؛ دوباره تلاش کنید.');
    }
    actionKeys.delete(cacheKey);
    showStatus(status, action === 'withdraw' ? `تأیید لغو شد؛ ${formatIrr(result.result.releasedCost)} آزاد شد.`
      : `${verb} ثبت شد: ${workflowLabels[result.result.workflowState] || result.result.workflowState}`);
    renderRoom(result.room);
  } catch (error) {
    showStatus(status, error.message || 'ارتباط قطع شد؛ با همان درخواست دوباره تلاش کنید.', 'error');
    button.disabled = false;
  }
}

function readPolicyForm(status) {
  const raw = policyInputs.map((selector) => $(selector).value.trim());
  const [budgetRaw, roiRaw, upliftRaw, capRaw] = raw;
  const budgetIrr = Math.round(Number(budgetRaw) * 1000000);
  const minRoi = Number(roiRaw);
  const minUplift = Number((Number(upliftRaw) / 100).toFixed(3));
  const maxIncentiveIrr = Math.round(Number(capRaw) * 1000000);
  const invalid = raw.some((value) => !value) || !Number.isFinite(budgetIrr) || budgetIrr < 0
    || !Number.isFinite(minRoi) || minRoi < 0 || minRoi > 100
    || !Number.isFinite(minUplift) || minUplift < 0 || minUplift > 1
    || budgetIrr > 1e12 || !Number.isFinite(maxIncentiveIrr) || maxIncentiveIrr < 0 || maxIncentiveIrr > 1e12;
  if (invalid) {
    showStatus(status, 'بودجه و سقف مشوق باید نامنفی و حداکثر یک تریلیون ریال باشند؛ بازده و درصد اثر افزایشی باید بین ۰ تا ۱۰۰ باشند.', 'error');
    return null;
  }
  return { budgetIrr, minRoi, minUplift, maxIncentiveIrr };
}

function clearPolicyPreview() {
  previewRevision += 1;
  setHtml('#policy-preview-result', '');
  showStatus($('#policy-preview-status'), '');
}

function renderPolicyPreview(data) {
  const reason = (code) => code ? roomErrors[code] || code : 'واجدشرط';
  setHtml('#policy-preview-result', `
    <p>تصمیم‌های واجدشرط به‌صورت جداگانه: ${formatCount(data.eligibleBefore)} در سیاست فعلی؛ ${formatCount(data.eligibleAfter)} در پیش‌نویس.</p>
    <p>بودجهٔ رزروشده: ${formatIrr(data.committedIrr)} · باقی‌مانده در پیش‌نویس: ${formatIrr(data.remainingIrr)}</p>
    ${data.canSave ? '' : '<p class="queue-blocked">این پیش‌نویس قابل ثبت نیست؛ سقف آن کمتر از بودجهٔ رزروشده است.</p>'}
    ${data.changes.length ? `<ul>${data.changes.map((item) => `<li><strong>${escape(item.name)}</strong>: ${escape(reason(item.before))} ← ${escape(reason(item.after))}</li>`).join('')}</ul>` : '<p>وضعیت واجدشرط بودن و دلیل مسدودی تغییری نکرده است.</p>'}
    <h3>چیدمان پیشنهادی بودجه</h3>
    ${data.plan.selected.length ? `<ol>${data.plan.selected.map((item) => `<li>${escape(item.name)} · هزینه ${formatIrr(item.costIrr)} · ارزش خالص ${formatIrr(item.netValueIrr)}</li>`).join('')}</ol>
    <p>جمع هزینه: ${formatIrr(data.plan.costIrr)} · جمع ارزش خالص مدل‌شده: ${formatIrr(data.plan.netValueIrr)}</p>` : '<p>گزینه‌ای با ارزش خالص مثبت در بودجهٔ باقی‌مانده جا نمی‌شود.</p>'}
    <small>دادهٔ مصنوعی؛ اولویت با ارزش خالص بیشتر است. نتیجه تضمین بهینگی نیست و هیچ مبلغی رزرو نشده است.</small>`);
}

async function previewPolicy() {
  const room = state.room;
  if (!room) return;
  clearPolicyPreview();
  const status = $('#policy-preview-status');
  const policy = readPolicyForm(status);
  if (!policy) return;
  const revision = previewRevision;
  const button = $('#policy-preview');
  button.disabled = true;
  showStatus(status, 'در حال محاسبهٔ پیش‌نمایش…');
  try {
    const response = await fetch('/api/policy/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion: room.policy.version, policy })
    });
    const data = await response.json();
    if (revision !== previewRevision) return;
    if (!response.ok) throw new Error(response.status === 409
      ? 'نسخهٔ سیاست تغییر کرده؛ صفحه را تازه‌سازی و دوباره پیش‌نمایش بگیرید.' : 'پیش‌نمایش محاسبه نشد.');
    renderPolicyPreview(data);
    showStatus(status, 'پیش‌نمایش آماده است؛ سیاست‌نامه تغییر نکرده است.');
  } catch (error) {
    if (revision === previewRevision) showStatus(status, error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function submitPolicy(event) {
  event.preventDefault();
  const status = $('#policy-status');
  const keyInput = $('#approver-key');
  const button = $('#policy-submit');
  const room = state.room;
  if (!room) return;
  const key = keyInput.value.trim();
  if (!key) {
    showStatus(status, 'برای ثبت سیاست‌نامه، کلید مسئول تأیید را در نوار بالا وارد کنید.', 'error');
    keyInput.focus();
    return;
  }
  const policy = readPolicyForm(status);
  if (!policy) return;
  const cacheKey = `policy:${room.policy.version}:${JSON.stringify(policy)}`;
  if (!actionKeys.has(cacheKey)) actionKeys.set(cacheKey, crypto.randomUUID());
  button.disabled = true;
  showStatus(status, 'در حال ثبت نسخهٔ جدید…');
  try {
    const response = await fetch('/api/policy', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': actionKeys.get(cacheKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion: room.policy.version, policy })
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401) { keyInput.value = ''; throw new Error('کلید معتبر نیست؛ آن را در نوار بالا دوباره وارد کنید.'); }
      if (response.status === 403) throw new Error('نقش مسئول تأیید لازم است.');
      if (response.status === 409 || response.status === 422) {
        policyInputs.forEach((selector) => { const input = $(selector); if (input) input.dataset.dirty = ''; });
        getJson('/api/room').then(renderRoom).catch(() => {});
      }
      throw new Error(roomErrors[result?.error?.code] || 'ثبت سیاست‌نامه پذیرفته نشد.');
    }
    actionKeys.delete(cacheKey);
    policyInputs.forEach((selector) => { const input = $(selector); if (input) input.dataset.dirty = ''; });
    showStatus(status, `نسخهٔ ${formatCount(result.result.policy.version)} سیاست‌نامه ثبت شد و واجدشرطی تصمیم‌ها دوباره سنجیده شد.`);
    renderRoom(result.room);
  } catch (error) {
    showStatus(status, error.message || 'ارتباط قطع شد؛ دوباره تلاش کنید.', 'error');
  } finally {
    button.disabled = false;
  }
}

function renderSegments(segments) {
  setHtml('#segments', segments.map((segment) => `
    <article class="segment-card tone-${escape(segment.tone)}">
      <p>${escape(segment.label)}</p>
      <strong class="stat">${formatCount(segment.count)}</strong>
      <small>${formatScore(segment.share)} از کاربران فعال</small>
      <dl class="facts"><dt>ریسک</dt><dd>${formatScore(segment.risk)}</dd><dt>ارزش ۹۰ روزه</dt><dd>${formatIrr(segment.value)}</dd></dl>
      ${renderExplanation(segment.explanation)}
    </article>`).join(''));
}

function renderCampaigns(campaigns) {
  setHtml('#campaigns', campaigns.map((campaign) => {
    const draft = campaign.state === 'draft';
    const tone = campaign.state === 'sent' ? 'pill--ok' : campaign.state === 'failed' ? 'pill--bad' : '';
    return `
    <article class="card">
      <header class="card-head">
        <span class="pill ${tone}">${escape(stateLabels[campaign.state] || campaign.state)}</span>
        <span class="card-tag">${escape(campaign.channel)}</span>
      </header>
      <h3 class="card-title">${escape(campaign.name)}</h3>
      <p class="card-meta">${escape(campaign.segment)} · ${formatCount(campaign.audience)} مخاطب · ${escape(campaign.sendAt)}</p>
      <div class="card-foot"><span>سقف ${formatIrr(campaign.budget)}</span><span>هزینه ${formatIrr(campaign.expectedCost)}</span></div>
      ${renderExplanation(campaign.explanation)}
      ${draft
        ? `<button class="btn btn--primary btn--block activate-campaign" data-campaign-id="${escape(campaign.id)}" type="button">تأیید شبیه‌سازی کمپین</button>`
        : `<div class="notice">${escape(stateLabels[campaign.state])} · بدون ارسال واقعی</div>`}
    </article>`;
  }).join(''));
  document.querySelectorAll('.activate-campaign').forEach((button) => button.addEventListener('click', () => activateCampaign(button)));
}

async function activateCampaign(button) {
  const input = $('#approver-key');
  const status = $('#campaign-status');
  const key = input.value.trim();
  if (!key) {
    showStatus(status, 'کلید مسئول تأیید لازم است؛ آن را در نوار بالا وارد کنید.', 'error');
    input.focus();
    return;
  }
  if (!window.confirm('فقط شبیه‌سازی انجام می‌شود و پیامی ارسال نخواهد شد. تأیید می‌کنید؟')) return;
  const id = button.dataset.campaignId;
  if (!activationKeys.has(id)) activationKeys.set(id, crypto.randomUUID());
  button.disabled = true;
  showStatus(status, 'در حال ثبت…');
  try {
    const response = await fetch(`/api/campaigns/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': activationKeys.get(id) }
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401) input.value = '';
      const messages = { 401: 'کلید معتبر نیست؛ آن را در نوار بالا دوباره وارد کنید.', 403: 'نقش مسئول تأیید لازم است.', 409: 'کمپین قبلاً تغییر کرده است.', 422: 'هزینه از سقف کمپین یا مشتری بیشتر است.' };
      throw new Error(messages[response.status] || result.error.message);
    }
    showStatus(status, 'کمپین در صف شبیه‌سازی ثبت شد؛ برای وضعیت نهایی به‌روزرسانی کنید.');
    renderCampaigns((await getJson('/api/campaigns')).campaigns);
  } catch (error) {
    showStatus(status, error.message || 'ارتباط قطع شد؛ با همان درخواست دوباره تلاش کنید.', 'error');
  } finally {
    button.disabled = false;
  }
}

function renderReport(report) {
  setText('#report-summary', `بازده شش‌ماهه ${report.totalRoi}× · رشد ${report.current.revenueGrowth}٪ در ${report.current.month}`);
  setHtml('#report', report.monthly.map((month) => `
    <tr><td>${escape(month.month)}</td><td>${formatMillion(month.revenue)}</td><td>${formatMillion(month.committed)}</td><td class="value-up">${month.roi}×</td>
    <td>${month.revenueGrowth === null ? '—' : `${month.revenueGrowth > 0 ? '+' : ''}${month.revenueGrowth}٪`}</td></tr>`).join(''));
  const peak = Math.max(...report.monthly.map(({ revenue }) => revenue));
  setHtml('#sparkline', report.monthly.map((month) => `
    <div class="bar"><span style="height:${Math.round((month.revenue / peak) * 100)}%"></span><small>${escape(month.month)}</small></div>`).join(''));
}

function renderComparison(comparison) {
  setText('#as-of', comparison.asOf);
  setText('#gap-summary', `${number.format(comparison.openGapCount)} شکاف باز از ${number.format(comparison.criteria.length)} معیار`);
  setHtml('#comparison', comparison.gaps.map((gap) => `
    <tr><td>${escape(gap.label)} ${gap.sourceType === 'estimated' ? '<span class="pill pill--warn">برآورد تأییدنشده</span>' : ''}</td>
    <td>${coverage(gap.ourScore)}</td><td>${coverage(gap.bestRivalScore)}</td>
    <td><span class="gap ${gap.gap ? 'gap--open' : 'gap--closed'}">${gap.gap ? `${number.format(gap.gap)} فاصله` : 'هم‌تراز'}</span></td></tr>`).join(''));
}

function coverage(score) {
  const dots = [1, 2, 3].map((level) => `<i class="dot ${level <= score ? 'dot--full' : 'dot--empty'}"></i>`).join('');
  return `<span class="coverage" aria-label="${score} از ۳">${dots}</span>`;
}

function renderGrowth(growth) {
  const { journeys, connectors, experiments, loyalty, timing } = growth;

  setHtml('#journeys', journeys.map((journey) => `
    <article class="card">
      <header class="card-head"><span class="pill">${escape(journey.trigger)}</span><span class="card-tag">${escape(journey.segment)}</span></header>
      <h3 class="card-title">${escape(journey.name)}</h3>
      <ol class="funnel">${journey.steps.map((step) => `
        <li><span class="day">روز ${formatCount(step.day)}</span><strong>${escape(step.label)}</strong><small>${formatCount(step.conversions)} تبدیل · ${formatIrr(step.projectedRevenue)}</small></li>`).join('')}</ol>
      <div class="card-foot"><span>نرخ کل ${formatScore(journey.conversionRate)}</span><span class="value-up">${formatIrr(journey.projectedRevenue)}</span></div>
      ${renderExplanation(journey.explanation)}
    </article>`).join(''));

  setHtml('#connectors', connectors.connectors.map((connector) => `
    <article class="connector ${connector.active ? 'is-active' : ''}">
      <header><strong>${escape(connector.label)}</strong><span class="pill ${connector.active ? 'pill--ok' : ''}">${connector.active ? 'متصل' : 'آماده'}</span></header>
      <small>${formatCount(connector.simulatedThroughput)} پیام/ساعت · ${formatIrr(connector.unitCost)} هر پیام</small>
    </article>`).join(''));
  setText('#connector-warning', connectors.uncovered.length
    ? `کانال بدون اتصال: ${connectors.uncovered.map((item) => item.channel).join('، ')}`
    : 'همهٔ کانال‌های کمپین‌های فعلی پوشش داده شده‌اند؛ ارسال همچنان شبیه‌سازی است.');

  setHtml('#loyalty', loyalty.allocation.map((reward) => `
    <tr><td>${escape(reward.label)}</td><td>${formatCount(reward.points)}</td><td>${formatCount(reward.units)}</td><td>${formatIrr(reward.spend)}</td>
    <td class="value-up">${formatIrr(reward.incrementalRevenue)}</td><td>${reward.unmetDemand ? formatCount(reward.unmetDemand) : '—'}</td></tr>`).join(''));
  setText('#loyalty-summary', `از بودجهٔ ${formatIrr(loyalty.budget)}، ${formatIrr(loyalty.spend)} تخصیص یافت؛ بازده برآوردی ${loyalty.roi === null ? '—' : `${decimal(loyalty.roi)}×`} · منبع تخصیص: uplift به ازای ریال هزینه (دادهٔ مصنوعی)`);

  setHtml('#experiments', experiments.experiments.map((experiment) => `
    <article class="card experiment experiment--${escape(experiment.decision)}">
      <header class="card-head">
        <span class="pill ${experiment.decision === 'ship' ? 'pill--ok' : experiment.decision === 'stop' ? 'pill--bad' : ''}">${escape(decisionLabels[experiment.decision])}</span>
        <span class="card-tag">${escape(experiment.metric)}</span>
      </header>
      <h3 class="card-title">${escape(experiment.name)}</h3>
      <p class="card-meta">${escape(experiment.segment)} · کنترل ${formatScore(experiment.controlRate)} → آزمون ${formatScore(experiment.treatmentRate)}</p>
      <div class="card-foot"><span>اثر ${experiment.absoluteLift > 0 ? '+' : ''}${decimal(experiment.absoluteLift * 100)} واحد درصد</span><span>p = ${decimal(experiment.pValue)}</span></div>
    </article>`).join(''));
  setText('#experiment-warning', `${experiments.warning} آزمون SRM: ${experiments.experiments.every((item) => item.srmPValue >= 0.01) ? 'سالم' : 'نیازمند بررسی'}.`);

  setHtml('#timing', timing.segments.map((segment) => `
    <tr><td>${escape(segment.segment)}</td><td>${escape(segment.window.label)}</td><td>${formatScore(segment.openRate)}</td><td>${formatCount(segment.projectedOpens)}</td>
    <td>${decimal(segment.contactRate)} پیام/هفته</td>
    <td>${segment.capExceeded ? `<span class="gap gap--open">${formatScore(segment.suppressedShare)} حذف</span>` : '<span class="gap gap--closed">در محدوده</span>'}</td></tr>`).join(''));
}

function renderIntelligence(intel, detail) {
  setHtml('#int-rfm', intel.rfm.customers.map((customer) => `
    <tr><td><strong>${escape(customer.name)}</strong>${customer.holdout ? ' <span class="pill pill--bad">کنترل</span>' : ''}</td><td>${escape(customer.segment)}</td>
    <td>${formatCount(customer.scores.recency)}</td><td>${formatCount(customer.scores.frequency)}</td><td>${formatCount(customer.scores.monetary)}</td>
    <td><span class="pill ${customer.band === 'champion' ? 'pill--ok' : ''}">${escape(bandLabels[customer.band])}</span></td><td>${formatIrr(customer.clv)}</td></tr>`).join(''));

  setHtml('#int-offers', intel.offers.decisions.map((decision) => `
    <article class="card offer ${decision.recommended ? 'is-recommended' : ''}">
      <header class="card-head">
        <span class="pill ${decision.holdout ? 'pill--bad' : decision.recommended ? 'pill--ok' : ''}">${decision.holdout ? 'گروه کنترل' : decision.recommended ? 'ارسال شود' : 'بدون ارسال'}</span>
        <span class="card-tag">${escape(decision.name)}</span>
      </header>
      <h3 class="card-title">${decision.recommended ? `${escape(decision.recommended.label)} · ${formatIrr(decision.recommended.cost)}` : 'هیچ پیشنهاد واجدشرطی نیست'}</h3>
      ${decision.recommended ? `<p class="card-meta">ارزش خالص ${formatIrr(decision.recommended.netValue)} · کانال ${escape(decision.recommended.channel)}</p>` : ''}
      <div class="chip-row">${decision.rejected.map((item) => `<span class="pill">${escape(item.label)}: ${escape(offerReasons[item.reason] || item.reason)}</span>`).join('')}</div>
      ${renderExplanation(decision.explanation)}
    </article>`).join(''));

  setHtml('#int-suppression', intel.suppression.map((row) => `
    <tr><td><span class="cell-title">${escape(row.name)}</span><span class="cell-sub">${escape(row.campaignId)}</span></td><td>${escape(row.channels.join(' + '))}</td>
    <td>${formatCount(row.audience)}</td><td>${formatCount(row.suppressed.consent)}</td><td>${formatCount(row.suppressed.dnd)}</td>
    <td>${formatCount(row.suppressed.frequency)}</td><td>${formatCount(row.suppressed.quietHours)}</td>
    <td><span class="gap ${row.deliverableShare < 0.6 ? 'gap--open' : 'gap--closed'}">${formatCount(row.deliverable)} · ${formatScore(row.deliverableShare)}</span></td></tr>`).join(''));

  setHtml('#int-health', intel.integrations.integrations.map((item) => `
    <tr><td><span class="cell-title">${escape(item.label)}</span><span class="cell-sub">${escape(item.id)}</span></td>
    <td>${formatCount(item.lastSyncMinutes)} دقیقه پیش · SLA ${formatCount(item.slaMinutes)}</td>
    <td>${formatScore(item.failureRate)}</td>
    <td><span class="pill ${item.status === 'healthy' ? 'pill--ok' : item.status === 'down' ? 'pill--bad' : 'pill--warn'}">${escape(healthLabels[item.status])}</span></td>
    <td class="cell-reason">${escape(item.recommendation)}</td></tr>`).join(''));

  const picker = $('#customer-picker');
  picker.innerHTML = intel.customers.map((customer) => `<option value="${escape(customer.id)}">${escape(customer.name)} · ${escape(customer.segment)}</option>`).join('');
  picker.onchange = () => loadCustomer(picker.value);
  if (detail) renderCustomerDetail(detail);
}

function renderCustomerDetail(customer) {
  setHtml('#customer-detail', `
    <article class="profile">
      <header class="card-head">
        <span class="pill ${customer.holdout ? 'pill--bad' : 'pill--ok'}">${customer.holdout ? 'گروه کنترل' : escape(bandLabels[customer.rfm.band])}</span>
        <span class="card-tag">${escape(customer.segment)}</span>
      </header>
      <h3>${escape(customer.name)}</h3>
      <p class="card-meta">${formatCount(customer.sendsLast7Days)} ارسال در ۷ روز · ارزش عمر ${formatIrr(customer.rfm.clv)} · ${customer.dnd ? 'DND فعال' : 'DND غیرفعال'}</p>
      <div class="chip-row">${Object.entries(customer.consent).map(([channel, allowed]) => `
        <span class="pill ${allowed ? 'pill--ok' : 'pill--bad'}">${escape(channel)} ${allowed ? 'مجاز' : 'لغو'}</span>`).join('')}</div>
      <ol class="timeline">${customer.timeline.map((event) => `
        <li><span class="day">${escape(formatDateTime(event.at))}</span><strong>${escape(event.title)}</strong><small>${escape(timelineLabels[event.type] || event.type)}${event.channel ? ` · ${escape(event.channel)}` : ''}${event.amount ? ` · ${formatIrr(event.amount)}` : ''}</small></li>`).join('')}</ol>
      ${renderExplanation(customer.explanation)}
    </article>`);
}

async function loadCustomer(id) {
  try {
    renderCustomerDetail(await getJson(`/api/customers/${encodeURIComponent(id)}`));
  } catch {
    setText('#customer-detail', 'دریافت تایم‌لاین ناموفق بود؛ دوباره تلاش کنید.');
  }
}

function renderMarket(payload, mode = state.market) {
  state.payload = payload;
  state.market = mode === 'deep' ? 'deep' : 'wide';
  const wide = state.market === 'wide';
  const { comparison, growth, intelligence } = payload;
  const rivals = wide ? growth.scan.rivals : intelligence.rivals;
  const ranking = wide ? growth.scan.ranking : intelligence.featureRanking;

  setText('#market-as-of', wide ? growth.scan.asOf : intelligence.asOf);
  setText('#market-methodology', wide ? growth.scan.methodology : intelligence.methodology);
  setText('#market-summary', wide
    ? `${formatCount(rivals.length)} رقیب · ${formatCount(growth.scan.selected.length)} قابلیت یکپارچه‌شده`
    : `${formatCount(rivals.length)} رقیب · ${formatCount(intelligence.features.length)} قابلیت افزوده`);

  setHtml('#market-rivals', rivals.map((rival) => `
    <tr>
      <td><span class="cell-title">${escape(rival.name)}</span><span class="cell-sub">${escape(rival.category)}</span></td>
      <td><span class="pill">${(rival.region || rival.country) === 'iran' ? 'ایران' : 'بین‌المللی'}</span></td>
      <td class="cell-list">${escape(rival.featureLabels.join(' · '))}</td>
      <td class="cell-reason">${escape(rival.note)}</td>
    </tr>`).join(''));

  setHtml('#market-ranking', ranking.map((feature, index) => {
    const integrated = wide ? feature.status === 'integrated' : feature.selected;
    const meta = wide ? (scanStatus[feature.status] || feature.status) : (feature.selected ? 'این نسخه' : 'از قبل موجود');
    return `<li class="chip ${integrated ? 'chip--integrated' : 'chip--roadmap'}"><b>${formatCount(index + 1)}</b><span>${escape(feature.title || feature.label)}</span><small>${formatCount(feature.rivalCount)} رقیب · ${escape(meta)}</small></li>`;
  }).join(''));

  document.querySelectorAll('[data-market]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.market === state.market));
  });
  $('#coverage-panel').hidden = !wide;
  if (wide) renderComparison(comparison);
}

function renderPilot(report) {
  const rial = (value) => value === null || value === undefined ? '—' : `${formatCount(Math.round(value))} ریال`;
  const labels = { scheduled: 'زمان‌بندی شده', holdout: 'کنترل', cancelled: 'لغو شده', blocked: 'مسدود', would_send: 'ارسال فرضی' };
  setHtml('#pilot-results', `
    <div class="pilot-stats">
      <div class="pilot-stat"><p>آزمون کامل‌شده</p><strong>${formatCount(report.arms.treatment.mature)} / ${formatCount(report.arms.treatment.assigned)}</strong></div>
      <div class="pilot-stat"><p>کنترل کامل‌شده</p><strong>${formatCount(report.arms.holdout.mature)} / ${formatCount(report.arms.holdout.assigned)}</strong></div>
      <div class="pilot-stat"><p>اختلاف مشاهده‌شده به‌ازای کاربر</p><strong>${rial(report.observedDifference)}</strong></div>
    </div>
    <p class="note">بازهٔ ۹۵٪: ${report.observedDifference95CI ? report.observedDifference95CI.map(rial).join(' تا ') : '—'} · هزینهٔ فرضی: ${rial(report.modeledSpend)} از ${rial(report.budget)} · سود مدل‌شده: ${rial(report.modeledNet)} · روش پایه: ${rial(report.baselineModeledNet)}</p>
    <div class="table-wrap"><table><thead><tr><th>شناسهٔ کاربر</th><th>وضعیت</th><th>دلیل</th><th>پیشنهاد</th></tr></thead><tbody>${report.recentJourneys.map((row) => `
      <tr><td>${escape(row.customerId)}</td><td>${escape(labels[row.state] ?? row.state)}</td><td>${escape(row.reason ?? '—')}</td><td>${escape(row.offer ?? '—')}</td></tr>`).join('') || '<tr><td colspan="4">هنوز مسیری ثبت نشده است.</td></tr>'}</tbody></table></div>`);
}

function viewFromHash() {
  if (typeof location === 'undefined') return 'room';
  const key = location.hash.replace('#', '');
  return Object.hasOwn(VIEWS, key) ? key : 'room';
}

function showView(view, { silent = false } = {}) {
  const key = Object.hasOwn(VIEWS, view) ? view : 'room';
  document.querySelectorAll('[data-view-panel]').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.viewPanel === key));
  document.querySelectorAll('.nav-link').forEach((link) => {
    const active = link.dataset.view === key;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  setText('#page-title', VIEWS[key].title);
  setText('#page-eyebrow', VIEWS[key].eyebrow);
  document.title = `${VIEWS[key].title} · ماند`;
  if (!silent && typeof location !== 'undefined' && location.hash !== `#${key}`) location.hash = key;
  if (typeof window !== 'undefined') window.scrollTo(0, 0);
}

function showError(visible) {
  $('#app-error').hidden = !visible;
}

async function getJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.json();
}

async function load() {
  const [room, segments, campaigns, report, comparison, growth, intelligence] = await Promise.all([
    getJson('/api/room'), getJson('/api/segments'), getJson('/api/campaigns'), getJson('/api/report'),
    getJson('/api/comparison'), getJson('/api/growth'), getJson('/api/intelligence')
  ]);
  renderRoom(room);
  renderSegments(segments.segments);
  renderCampaigns(campaigns.campaigns);
  renderReport(report);
  renderGrowth(growth);
  renderIntelligence(intelligence);
  renderComparison(comparison);
  renderMarket({ comparison, growth, intelligence }, state.market);
  showError(false);
  if (intelligence.customers.length) loadCustomer(intelligence.customers[0].id);
}

document.querySelectorAll('.nav-link').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault();
  showView(link.dataset.view);
}));

document.querySelectorAll('[data-market]').forEach((button) => button.addEventListener('click', () => {
  if (state.payload) renderMarket(state.payload, button.dataset.market);
}));

policyInputs.forEach((selector) => $(selector).addEventListener('input', (event) => {
  event.currentTarget.dataset.dirty = '1';
  clearPolicyPreview();
}));

$('#policy-form').addEventListener('submit', submitPolicy);
$('#policy-preview').addEventListener('click', previewPolicy);

$('#refresh-all').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await load();
    showStatus($('#campaign-status'), '');
  } catch {
    showError(true);
  } finally {
    button.disabled = false;
  }
});

$('#pilot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#pilot-key');
  const status = $('#pilot-status');
  const button = $('#pilot-submit');
  button.disabled = true;
  const authorization = `Bearer ${input.value.trim()}`;
  input.value = '';
  setHtml('#pilot-results', '');
  showStatus(status, 'در حال دریافت…');
  try {
    const response = await fetch('/api/pilot/report', { headers: { Authorization: authorization } });
    if (!response.ok) {
      showStatus(status, response.status === 404 ? 'پایلوت فعال نیست.' : response.status === 401 ? 'کلید پایلوت معتبر نیست.' : 'دریافت گزارش ناموفق بود.', 'error');
      return;
    }
    renderPilot(await response.json());
    showStatus(status, '');
  } catch {
    showStatus(status, 'دریافت گزارش ناموفق بود.', 'error');
  } finally {
    button.disabled = false;
  }
});

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => showView(viewFromHash(), { silent: true }));
}

showView(viewFromHash(), { silent: true });
load().catch(() => showError(true));
