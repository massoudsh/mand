const test = require('node:test');
const assert = require('node:assert/strict');
const {
  loadIntelligence, scoreRfm, bandFor, buildRfm, buildOfferDecisions, channelKey,
  buildSuppression, buildIntegrations, buildCustomers, getCustomer, rankFeatures, buildIntelligence
} = require('./intelligence');

test('five top rivals expose five features each with market-scan provenance', () => {
  const data = loadIntelligence();
  const scan = buildIntelligence({ data });
  assert.equal(scan.rivals.length, 5);
  assert.equal(scan.rivals.filter(({ country }) => country === 'iran').length, 2);
  assert.equal(scan.rivals.filter(({ country }) => country === 'international').length, 3);
  assert.ok(scan.rivals.every((rival) => rival.featureLabels.length === 5));
  assert.ok(scan.rivals.every((rival) => rival.sourceType === 'market-scan' && rival.sourceDate === '2026-12-01' && rival.confidence === null));
  assert.equal(scan.features.length, 5);
  assert.equal(scan.featureRanking.length, 7);
  assert.deepEqual(scan.featureRanking.filter(({ selected }) => selected).map(({ key }) => key), ['consentGovernance', 'customerProfile', 'dataSync', 'offerDecisioning', 'rfmScoring']);
  assert.equal(scan.featureRanking.find(({ key }) => key === 'journeyOrchestration').selected, false);
});

test('RFM scores, bands and CLV follow the fixed demo thresholds', () => {
  assert.deepEqual(scoreRfm({ recencyDays: 3, frequency: 9, monetary: 27000000 }, loadIntelligence().rfm), { recency: 5, frequency: 3, monetary: 3 });
  assert.deepEqual(scoreRfm({ recencyDays: 90, frequency: 2, monetary: 1000000 }, loadIntelligence().rfm), { recency: 1, frequency: 1, monetary: 1 });
  assert.equal(bandFor({ recency: 5, frequency: 5, monetary: 5 }), 'champion');
  assert.equal(bandFor({ recency: 3, frequency: 4, monetary: 2 }), 'loyal');
  assert.equal(bandFor({ recency: 2, frequency: 3, monetary: 2 }), 'at-risk');
  assert.equal(bandFor({ recency: 1, frequency: 1, monetary: 1 }), 'lost');
  assert.equal(bandFor({ recency: 2, frequency: 2, monetary: 5 }), 'lost');
  assert.equal(bandFor({ recency: 4, frequency: 2, monetary: 2 }), 'potential');
  const rfm = buildRfm();
  const user = rfm.customers.find(({ id }) => id === 'usr_1042');
  assert.equal(user.band, 'champion');
  assert.equal(user.clv, Math.round(6000000 * 14 * 0.35 * 3));
  assert.equal(rfm.bands.champion, 2);
  assert.equal(rfm.averageClv, Math.round(rfm.totalClv / rfm.customers.length));
});

test('offer decisioning respects holdout, cooldown, segment and net value', () => {
  const decisions = buildOfferDecisions();
  const byId = new Map(decisions.decisions.map((item) => [item.customerId, item]));
  const holdout = byId.get('usr_5139');
  assert.equal(holdout.holdout, true);
  assert.equal(holdout.recommended, null);
  assert.ok(holdout.rejected.every(({ reason }) => reason === 'holdout'));
  const atRisk = byId.get('usr_1042');
  assert.equal(atRisk.recommended.id, 'of_shipping');
  assert.ok(atRisk.recommended.netValue > 0);
  assert.equal(atRisk.recommended.netValue, atRisk.recommended.expectedValue - atRisk.recommended.cost);
  assert.ok(atRisk.rejected.some(({ reason }) => reason === 'cooldown'));
  const champion = byId.get('usr_3881');
  assert.equal(champion.recommended, null);
  assert.ok(champion.rejected.every(({ reason }) => reason === 'negative_value'));
  assert.equal(decisions.recommendedCount, 4);
  assert.equal(decisions.roi, Number((decisions.totalExpectedValue / decisions.totalCost).toFixed(2)));
  assert.ok(decisions.decisions.every(({ explanation }) => explanation.confidence === null));
});

test('consent governance reconciles every audience into suppressed and deliverable', () => {
  const rows = buildSuppression();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].channels, ['push', 'sms']);
  for (const row of rows) {
    const { suppressed } = row;
    assert.equal(suppressed.total, suppressed.consent + suppressed.dnd + suppressed.frequency + suppressed.quietHours);
    assert.equal(row.deliverable + suppressed.total, row.audience);
    assert.ok(row.deliverableShare > 0 && row.deliverableShare < 1);
  }
  assert.equal(rows[0].segmentCode, 'dormant');
  assert.ok(rows[0].suppressed.consent > 0);
  assert.equal(channelKey('Push + SMS'), 'push');
  assert.equal(channelKey('In-app'), 'inapp');
  assert.equal(channelKey('WhatsApp'), 'whatsapp');
  assert.equal(channelKey('Fax'), null);
  const fallback = buildSuppression(loadIntelligence(), [{ id: 'x', name: 'x', channel: 'SMS', audience: 1000, segment: 'سگمنت ناشناس' }]);
  assert.equal(fallback[0].segmentCode, 'default');
});

test('integration health classifies stale, failing and drifted connectors', () => {
  const { integrations, summary, liveSends } = buildIntegrations();
  const byId = new Map(integrations.map((item) => [item.id, item]));
  assert.equal(byId.get('crm').status, 'healthy');
  assert.equal(byId.get('push').status, 'down');
  assert.equal(byId.get('warehouse').status, 'degraded');
  assert.equal(byId.get('warehouse').stale, true);
  assert.equal(byId.get('loyalty').status, 'degraded');
  assert.ok(byId.get('loyalty').recommendation.includes('schema'));
  assert.deepEqual(summary, { healthy: 2, degraded: 2, down: 1 });
  assert.equal(liveSends, false);
  assert.ok(integrations.every(({ freshnessScore }) => freshnessScore >= 0 && freshnessScore <= 100));
});

test('customer 360 merges events in reverse chronological order', () => {
  const customers = buildCustomers();
  const user = customers.find(({ id }) => id === 'usr_1042');
  assert.equal(user.timeline.length, 4);
  assert.equal(user.timeline[0].at, '2026-11-30T19:40');
  assert.deepEqual(user.deniedChannels, ['whatsapp']);
  assert.deepEqual(user.touchpoints, { inapp: 2, push: 1 });
  assert.equal(user.rfm.band, 'champion');
  assert.equal(user.explanation.sourceType, 'synthetic');
  assert.equal(getCustomer('usr_0774').segment, 'در خطرِ خاموشی');
  assert.equal(getCustomer('missing'), null);
});

test('intelligence snapshot combines scan, RFM, offers, governance and health', () => {
  const snapshot = buildIntelligence();
  assert.deepEqual(Object.keys(snapshot), [
    'asOf', 'scanDate', 'methodology', 'rivals', 'features', 'featureRanking',
    'rfm', 'offers', 'suppression', 'integrations', 'customers'
  ]);
  assert.equal(snapshot.customers.length, 6);
  assert.equal(snapshot.customers.find(({ id }) => id === 'usr_5139').holdout, true);
  assert.ok(snapshot.rfm.customers.every(({ explanation }) => explanation.confidence === null));
});
