const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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
  assert.ok(!detail.includes('<script'));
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
  assert.equal(element('#page-title').textContent, 'نمای کلی');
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

  const css = fs.readFileSync(path.join(__dirname, '../frontend/styles.css'), 'utf8');
  assert.ok(css.includes('@font-face') && css.includes('/fonts/Vazirmatn.woff2'));
  assert.ok(css.includes('.btn--primary') && css.includes('.btn--secondary') && css.includes('.btn--sm'));
  assert.ok(!css.includes('fonts.googleapis'));

  const font = fs.readFileSync(path.join(__dirname, '../frontend/fonts/Vazirmatn.woff2'));
  assert.equal(font.subarray(0, 4).toString(), 'wOF2');
  assert.ok(font.length > 50000);
});
