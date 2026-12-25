const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createStore } = require('./store');
const { roomSnapshot } = require('./room');
const { buildComparison } = require('./market');
const { growthSnapshot } = require('./radar');
const { buildIntelligence, getCustomer } = require('./intelligence');

function mountApp() {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        innerHTML: '', textContent: '', hidden: false, value: '', disabled: false,
        dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
        addEventListener() {}, setAttribute() {}, removeAttribute() {}, focus() {}
      });
    }
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Map, Object, crypto: { randomUUID: () => 'demo-key' },
    document: { title: '', querySelector: element, querySelectorAll: () => [] },
    fetch: async () => ({ ok: false })
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../frontend/app.js'), 'utf8'), context);
  return { context, element };
}

test('comparison renders estimated disclaimers and explanation escapes markup without a browser', () => {
  const { context, element } = mountApp();
  context.comparison = buildComparison();
  vm.runInContext('renderComparison(comparison)', context);
  assert.equal((element('#comparison').innerHTML.match(/برآورد تأییدنشده/g) || []).length, 8);
  assert.ok(element('#gap-summary').textContent.includes('شکاف'));
  context.value = { factors: ['<script>alert(1)</script>'], counterfactual: '<img>' };
  const html = vm.runInContext('renderExplanation(value)', context);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;img&gt;'));
  assert.ok(html.includes('اطمینان آماری محاسبه نشده'));
});

test('growth view renders journeys, connectors, loyalty, experiments and timing', () => {
  const { context, element } = mountApp();
  context.growth = growthSnapshot([]);
  vm.runInContext('renderGrowth(growth)', context);
  assert.ok(element('#journeys').innerHTML.includes('بازگردانی خاموش‌ها'));
  assert.equal((element('#connectors').innerHTML.match(/class="connector/g) || []).length, 6);
  assert.equal((element('#experiments').innerHTML.match(/class="card experiment/g) || []).length, 3);
  assert.equal((element('#timing').innerHTML.match(/<tr>/g) || []).length, 3);
  assert.ok(element('#loyalty').innerHTML.includes('بازگشت وجه'));
  assert.ok(element('#loyalty-summary').textContent.includes('تخصیص'));
  assert.ok(!element('#journeys').innerHTML.includes('<script'));
});

test('customer intelligence renders RFM, offers, governance and 360 without a browser', () => {
  const { context, element } = mountApp();
  context.intel = buildIntelligence();
  vm.runInContext('renderIntelligence(intel)', context);
  assert.equal((element('#int-rfm').innerHTML.match(/<tr>/g) || []).length, 6);
  assert.equal((element('#int-offers').innerHTML.match(/class="card offer/g) || []).length, 6);
  assert.equal((element('#int-suppression').innerHTML.match(/<tr>/g) || []).length, 3);
  assert.equal((element('#int-health').innerHTML.match(/<tr>/g) || []).length, 5);
  assert.equal((element('#customer-picker').innerHTML.match(/<option/g) || []).length, 6);
  assert.ok(element('#int-offers').innerHTML.includes('دورهٔ خنک‌شدن'));
  context.customer = getCustomer('usr_1042');
  vm.runInContext('renderCustomerDetail(customer)', context);
  const detail = element('#customer-detail').innerHTML;
  assert.ok(detail.includes('خرید ۶٫۲ میلیون ریالی'));
  assert.ok(detail.includes('whatsapp') && detail.includes('لغو'));
  assert.ok(detail.includes('خرید') || detail.includes('کمپین'));
  assert.ok(!detail.includes('<script'));
});

test('timestamps are localized to Persian calendar instead of raw ISO slices', () => {
  const { context } = mountApp();
  const room = vm.runInContext("formatDateTime('2026-01-05T09:30:00+00:00')", context);
  assert.ok(room.includes('۱۴۰۴') || room.includes('۱۴۰۳') || room.includes('۱۴۰۵'), room);
  assert.ok(!room.includes('T') && !room.includes('2026'));
  const synthetic = vm.runInContext("formatDateTime('2025-07-14T10:20')", context);
  assert.ok(!synthetic.includes('T') && !synthetic.includes('2025'));
  assert.equal(vm.runInContext("formatDateTime('')", context), '');
  const node = { textContent: '', dataset: {} };
  context.node = node;
  vm.runInContext('showStatus(node, "خطا", "error")', context);
  assert.equal(node.textContent, 'خطا');
  assert.equal(node.dataset.tone, 'error');
});

test('market view shows exactly one rival table and one ranking, switching depth', () => {
  const { context, element } = mountApp();
  context.payload = { comparison: buildComparison(), growth: growthSnapshot([]), intelligence: buildIntelligence() };
  vm.runInContext("renderMarket(payload, 'wide')", context);
  assert.equal((element('#market-rivals').innerHTML.match(/<tr>/g) || []).length, 10);
  assert.equal((element('#market-ranking').innerHTML.match(/class="chip /g) || []).length, 9);
  assert.equal(element('#coverage-panel').hidden, false);
  assert.ok(element('#comparison').innerHTML.includes('برآورد تأییدنشده'));
  assert.ok(element('#market-methodology').textContent.length > 20);

  vm.runInContext("renderMarket(payload, 'deep')", context);
  assert.equal((element('#market-rivals').innerHTML.match(/<tr>/g) || []).length, 5);
  assert.equal((element('#market-ranking').innerHTML.match(/class="chip /g) || []).length, 7);
  assert.equal(element('#coverage-panel').hidden, true);
});

test('router switches pages and titles without a browser', () => {
  const { context, element } = mountApp();
  vm.runInContext("showView('customers')", context);
  assert.equal(element('#page-title').textContent, 'مشتریان');
  assert.equal(element('#page-eyebrow').textContent, 'پروفایل، ارزش و پیشنهاد');
  vm.runInContext("showView('unknown-view')", context);
  assert.equal(element('#page-title').textContent, 'میز تصمیم');
  vm.runInContext("showView('room')", context);
  assert.equal(element('#page-title').textContent, 'میز تصمیم');
  assert.equal(element('#page-eyebrow').textContent, 'سیاست‌نامه، تصمیم، تأیید و اجرا');
});

test('decision room renders steps, queue, policy and activity ledger without a browser', (t) => {
  const dir = fs.mkdtempSync(path.join(__dirname, '../db/.test-ui-room-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStore(path.join(dir, 'ui.sqlite'));
  store.run('migrate'); store.run('seed');
  const { context, element } = mountApp();
  context.room = roomSnapshot(store);
  vm.runInContext('renderRoom(room)', context);
  assert.equal((element('#room-steps').innerHTML.match(/class="flow-step/g) || []).length, 4);
  assert.equal((element('#decision-queue').innerHTML.match(/class="queue-card /g) || []).length, 6);
  assert.ok(element('#decision-queue').innerHTML.includes('تأیید و رزرو بودجه'));
  assert.ok(element('#decision-queue').innerHTML.includes('تأیید ناممکن'));
  assert.ok(element('#decision-queue').innerHTML.includes('دلیل و محدودیت‌ها'));
  assert.equal(element('#policy-budget').value, '850');
  assert.equal(element('#policy-roi').value, '2');
  assert.equal(element('#policy-uplift').value, '10');
  assert.equal(element('#policy-cap').value, '50');
  assert.equal(element('#policy-version').textContent, 'نسخهٔ ۱');
  assert.ok(element('#room-committed').textContent.includes('میلیون ریال'));
  assert.ok(element('#room-eligible').textContent.includes('۴'));
  assert.ok(element('#room-meter').innerHTML.includes('style="width:0%"'));
  assert.ok(element('#room-events').innerHTML.includes('هنوز رخدادی ثبت نشده'));

  store.run('decision_act', { decisionId: 'usr_1042', action: 'approve', key: 'ui-approve', actor: 'ui-lead', reason: 'بررسی شد' });
  store.run('decision_act', { decisionId: 'usr_1042', action: 'execute', key: 'ui-execute', actor: 'ui-lead' });
  store.run('decision_act', { decisionId: 'usr_2318', action: 'approve', key: 'ui-approve-two', actor: 'ui-lead' });
  store.run('policy_update', {
    actor: 'ui-lead', key: 'ui-policy', expectedVersion: 1,
    policy: { budgetIrr: 400_000_000, minRoi: 2, minUplift: 0.1, maxIncentiveIrr: 50_000_000 }
  });
  context.room = roomSnapshot(store);
  vm.runInContext('renderRoom(room)', context);
  const queue = element('#decision-queue').innerHTML;
  assert.ok(queue.includes('رسید شبیه‌سازی: simulation-'));
  assert.ok(queue.includes('یادداشت تصمیم: بررسی شد'));
  assert.ok(queue.includes('اجرای شبیه‌سازی'));
  const events = element('#room-events').innerHTML;
  assert.ok(events.includes('به‌روزرسانی سیاست‌نامه'));
  assert.ok(events.includes('اجرای شبیه‌سازی'));
  assert.ok(events.includes('ui-lead'));
  assert.equal(element('#policy-version').textContent, 'نسخهٔ ۲');
  assert.equal(element('#policy-budget').value, '400');
  assert.ok(element('#room-committed').textContent.includes('۶۰ میلیون ریال'));
  assert.ok(element('#room-active-value').textContent.includes('۲۹۲ میلیون ریال'));
  assert.ok(element('#room-meter').innerHTML.includes('style="width:15%"'));
  assert.ok(queue.includes('data-action="execute"'));
  assert.ok(queue.includes('data-action="withdraw"'));
  const detail = vm.runInContext("policyDetail(JSON.stringify({version:2,budgetIrr:400000000,minRoi:2,minUplift:0.1,maxIncentiveIrr:50000000}))", context);
  assert.ok(detail.includes('نسخهٔ ۲') && detail.includes('بودجه'));
  assert.equal(vm.runInContext("policyDetail('raw-detail')", context), 'raw-detail');
});

test('policy preview renders budget, escaped reasons and a warning without saving', () => {
  const { context, element } = mountApp();
  context.preview = { eligibleBefore: 4, eligibleAfter: 0, committedIrr: 35_000_000, remainingIrr: 0, canSave: false,
    changes: [{ name: '<img>', before: null, after: 'budget_exceeded' }],
    plan: { selected: [], costIrr: 0, netValueIrr: 0 } };
  vm.runInContext('renderPolicyPreview(preview)', context);
  const content = element('#policy-preview-result').innerHTML;
  assert.ok(content.includes('&lt;img&gt;'));
  assert.ok(content.includes('قابل ثبت نیست'));
  assert.ok(content.includes('هیچ مبلغی رزرو نشده است'));
  vm.runInContext('clearPolicyPreview()', context);
  assert.equal(element('#policy-preview-result').innerHTML, '');
});

test('shell has no duplicate ids, no duplicated rival containers and a self-hosted font', () => {
  const html = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.filter((id, i) => ids.indexOf(id) !== i)}`);
  for (const removed of ['rivals', 'int-rivals', 'feature-ranking', 'int-ranking', 'top-features', 'priority-features', 'refresh-campaigns']) {
    assert.ok(!ids.includes(removed), `${removed} should no longer exist`);
  }
  assert.ok(!html.includes('fonts.googleapis.com'));
  assert.ok(html.includes('rel="preload"') && html.includes('/fonts/Vazirmatn.woff2'));
  assert.ok(html.includes('data-view-panel="room"'));
  assert.ok(!html.includes('data-view-panel="overview"'));
  for (const id of ['room-steps', 'room-meter', 'room-committed', 'decision-queue', 'policy-form', 'room-events', 'approver-key']) {
    assert.ok(ids.includes(id), `${id} should exist in the shell`);
  }
  assert.equal(ids.filter((id) => id.endsWith('approver-key')).length, 1, 'approver key input must be shared, not duplicated');
  assert.ok(html.includes('class="key-field"'));
  assert.ok(html.includes('aria-live="polite"') && html.includes('id="policy-preview-status"'));

  const css = fs.readFileSync(path.join(__dirname, '../frontend/styles.css'), 'utf8');
  assert.ok(css.includes('@font-face') && css.includes('/fonts/Vazirmatn.woff2'));
  assert.ok(css.includes('.btn--primary') && css.includes('.btn--secondary') && css.includes('.btn--sm'));
  assert.ok(!css.includes('fonts.googleapis'));
  assert.ok(!/letter-spacing/.test(css), 'Persian typography must not use letter-spacing');
  const sizes = [...css.matchAll(/font-size:\s*([0-9.]+)px/g)].map((match) => Number(match[1]));
  assert.ok(sizes.every((size) => size >= 12), 'smallest type step should stay readable (>= 12px)');
  assert.ok(css.includes('.status-line[data-tone="error"]'));

  const font = fs.readFileSync(path.join(__dirname, '../frontend/fonts/Vazirmatn.woff2'));
  assert.equal(font.subarray(0, 4).toString(), 'wOF2');
  assert.ok(font.length > 50000);
});
