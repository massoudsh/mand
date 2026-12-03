const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createStore } = require('./store');
const { createServer } = require('./server');
const { pilotConfig } = require('./pilot');

const DAY = 86400;
const start = Date.UTC(2026, 11, 1, 8) / 1000;
const event = (id, customerId, type, occurredAt, data = {}) => ({ id, customerId, type, occurredAt, data });
const purchase = { orderValue: 12_000_000, margin: 5_000_000 };
const consent = { channel: 'push', allowed: true, dnd: false };

function fixture(t) {
  const dir = mkdtempSync(join(__dirname, '../db/.test-pilot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createStore(join(dir, 'pilot.sqlite'));
  store.run('migrate');
  return store;
}

// Pin randomly assigned arms only for deterministic downstream branch coverage.
function pinArms(store) {
  const result = spawnSync('python3', ['-c', `import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("UPDATE pilot_enrollment SET arm='treatment',state='scheduled' WHERE tenant='partner' AND customer!='control'")
    db.execute("UPDATE pilot_enrollment SET arm='holdout',state='holdout' WHERE tenant='partner' AND customer='control'")`, store.file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

test('pilot workflow persists assignment, deduplicates events, gates sends and respects budget', (t) => {
  const store = fixture(t);
  const run = (action, now, args = {}) => createStore(store.file).run(`pilot_${action}`, { tenant: 'partner', budget: 100_000, now, ...args });
  const ingest = (input, now = input.occurredAt) => run('ingest', now, { event: input });
  for (const customer of ['alpha', 'beta', 'cancel', 'revoked', 'cap', 'dnd', 'control']) {
    ingest(event(`history-${customer}`, customer, 'purchase', start - 30 * DAY, purchase));
    ingest(event(`yes-${customer}`, customer, 'consent', start - 1, consent));
    ingest(event(`trigger-${customer}`, customer, 'winback_requested', start));
  }
  const initial = run('report', start);
  assert.equal(initial.arms.treatment.assigned + initial.arms.holdout.assigned, 7);
  assert.deepEqual(ingest(event('trigger-alpha', 'alpha', 'winback_requested', start), start + DAY), { duplicate: true });
  assert.equal(ingest(event('trigger-alpha', 'beta', 'winback_requested', start)).status, 409);
  ingest(event('another-trigger', 'alpha', 'winback_requested', start + 1));
  assert.deepEqual(run('report', start + 1).arms, initial.arms);
  assert.equal(run('profile', start, { tenant: 'other', customerId: 'alpha' }).status, 404);
  assert.deepEqual(run('report', start, { tenant: 'other' }).states, {});
  pinArms(store);
  ingest(event('new-order', 'cancel', 'purchase', start + DAY, purchase));
  ingest(event('refund', 'cancel', 'refund', start + DAY + 1, { orderValue: 2_000_000, margin: 1_000_000 }));
  ingest(event('revoke', 'revoked', 'consent', start + DAY, { ...consent, allowed: false }));
  ingest(event('dnd-on', 'dnd', 'consent', start + DAY, { ...consent, dnd: true }));
  ingest(event('already-contacted-1', 'cap', 'contact', start + DAY));
  ingest(event('already-contacted-2', 'cap', 'contact', start + DAY + 1));
  assert.equal(run('tick', start + DAY).wouldSend, 0);
  assert.equal(run('tick', start + 2 * DAY).wouldSend, 1);
  assert.equal(run('tick', start + 2 * DAY).wouldSend, 0);
  const report = run('report', start + 14 * DAY);
  const byId = Object.fromEntries(report.recentJourneys.map((row) => [row.customerId, row]));
  assert.equal(byId.alpha.offer, 'loyalty_bonus');
  assert.equal(byId.beta.reason, 'budget');
  assert.equal(byId.cancel.state, 'cancelled');
  assert.equal(byId.revoked.reason, 'no_consent');
  assert.equal(byId.cap.reason, 'frequency_cap');
  assert.equal(byId.dnd.reason, 'do_not_disturb');
  assert.equal(byId.control.state, 'holdout');
  assert.equal(report.modeledSpend, 100_000);
  assert.equal(report.modeledNet, 300_000);
  assert.equal(report.baselineModeledNet, 280_000);
  assert.equal(report.observedDifference, 4_000_000 / 6);
  assert.equal(report.measuredIncrementalProfit, null);
  assert.equal(report.observedDifference95CI, null);
  const profile = run('profile', start + 2 * DAY, { customerId: 'cancel' });
  assert.equal(profile.annualMonetary, 22_000_000);
  assert.equal(profile.annualFrequency, 2);
  assert.equal(profile.timeline[0].type, 'refund');
  assert.equal(profile.rfm.monetary, 2);
});

test('pilot HTTP requires its own key and accepts only strict bounded event payloads', async (t) => {
  const store = fixture(t);
  const key = 'pilot-test-'.repeat(4);
  assert.equal(pilotConfig({}), null);
  assert.throws(() => pilotConfig({ MAND_PILOT_TENANT: 'partner' }));
  const pilot = pilotConfig({ MAND_PILOT_TENANT: 'partner', MAND_PILOT_KEY: key });
  const server = createServer({ store, config: {}, pilot, autoDispatch: false });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/pilot`;
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const post = (body, options = {}) => fetch(base + '/events', { method: 'POST', headers, body, ...options });
  assert.equal((await fetch(base + '/report')).status, 401);
  assert.equal((await fetch(base + '/report', { headers })).status, 200);
  assert.equal((await fetch(base + '/customers/missing', { headers })).status, 404);
  assert.equal((await fetch(base + '/events', { headers })).status, 405);
  assert.equal((await post('{}', { headers: { Authorization: headers.Authorization } })).status, 415);
  assert.equal((await post('x'.repeat(4100))).status, 413);
  assert.equal((await post('{')).status, 400);
  const input = event('test-id', 'alpha', 'consent', 1, consent);
  assert.equal((await post(JSON.stringify({ ...input, tenant: 'other' }))).status, 400);
  assert.equal((await post(JSON.stringify(input))).status, 201);
  assert.equal((await post(JSON.stringify(input))).status, 200);
  assert.equal((await post(JSON.stringify({ ...input, customerId: 'beta' }))).status, 409);
  const profile = await fetch(base + '/customers/alpha', { headers });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).timeline[0].type, 'consent');
});
