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
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', addEventListener() {}, classList: { toggle() {} } });
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Map, crypto: { randomUUID: () => 'demo-key' },
    document: { querySelector: element, querySelectorAll: () => [] },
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
  context.value = { factors: ['<script>alert(1)</script>'], counterfactual: '<img>' };
  const html = vm.runInContext('renderExplanation(value)', context);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;img&gt;'));
  assert.ok(html.includes('اطمینان آماری محاسبه نشده'));
});

test('growth view renders the ten-rival scan and five integrations without a browser', () => {
  const { context, element } = mountApp();
  context.growth = growthSnapshot([]);
  vm.runInContext('renderGrowth(growth)', context);
  assert.equal((element('#rivals').innerHTML.match(/<tr>/g) || []).length, 10);
  assert.ok(element('#journeys').innerHTML.includes('بازگردانی خاموش‌ها'));
  assert.equal((element('#connectors').innerHTML.match(/class="connector/g) || []).length, 6);
  assert.equal((element('#experiments').innerHTML.match(/experiment-card/g) || []).length, 3);
  assert.equal((element('#timing').innerHTML.match(/<tr>/g) || []).length, 3);
  assert.ok(element('#loyalty').innerHTML.includes('بازگشت وجه'));
  assert.ok(!element('#rivals').innerHTML.includes('<script'));
  assert.equal(element('#scan-summary').textContent.includes('۱۰'), true);
});

test('customer intelligence view renders five rivals, offers, governance and 360 without a browser', () => {
  const { context, element } = mountApp();
  context.intel = buildIntelligence();
  vm.runInContext('renderIntelligence(intel)', context);
  assert.equal((element('#int-rivals').innerHTML.match(/<tr>/g) || []).length, 5);
  assert.equal((element('#int-ranking').innerHTML.match(/rank-chip/g) || []).length, 7);
  assert.equal((element('#int-rfm').innerHTML.match(/<tr>/g) || []).length, 6);
  assert.equal((element('#int-offers').innerHTML.match(/offer-card/g) || []).length, 6);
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
