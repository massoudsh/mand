const fs = require('node:fs');
const path = require('node:path');
const { explanation } = require('./explanation');

const dataPath = path.join(__dirname, '..', 'db', 'intelligence.json');
const featuresPath = path.join(__dirname, '..', 'db', 'features.json');
const PROVENANCE = { sourceType: 'market-scan', sourceDate: '2026-12-01', confidence: null };

function loadIntelligence() {
  return JSON.parse(fs.readFileSync(dataPath, 'utf8'));
}

function loadFeatureFixture() {
  return JSON.parse(fs.readFileSync(featuresPath, 'utf8'));
}

function countAbove(value, thresholds) {
  return thresholds.filter((threshold) => value > threshold).length;
}

function scoreRfm(customer, rules) {
  return {
    recency: Math.max(1, Math.min(5, 5 - countAbove(customer.recencyDays, rules.recencyThresholds))),
    frequency: Math.max(1, Math.min(5, 1 + countAbove(customer.frequency, rules.frequencyThresholds))),
    monetary: Math.max(1, Math.min(5, 1 + countAbove(customer.monetary, rules.monetaryThresholds)))
  };
}

function bandFor({ recency, frequency, monetary }) {
  if (recency >= 4 && frequency >= 4 && monetary >= 4) return 'champion';
  if (recency >= 3 && frequency >= 3) return 'loyal';
  if (recency <= 2 && frequency >= 3) return 'at-risk';
  if (recency <= 2 && frequency <= 2) return 'lost';
  return 'potential';
}

function buildRfm(data = loadIntelligence()) {
  const customers = data.customers.map((customer) => {
    const scores = scoreRfm(customer, data.rfm);
    const band = bandFor(scores);
    const clv = Math.round(customer.avgOrder * customer.frequency * data.rfm.margin * data.rfm.retentionYears[band]);
    return {
      id: customer.id,
      name: customer.name,
      segment: customer.segment,
      segmentCode: customer.segmentCode,
      holdout: Boolean(customer.holdout),
      scores,
      band,
      clv,
      explanation: explanation(
        [`تازگی ${customer.recencyDays} روز`, `${customer.frequency} خرید ۱۲ ماهه`, `مبلغ ${customer.monetary} ریال`],
        `برچسب «${band}» از آستانه‌های ثابت دمو می‌آید؛ مدل RFM تولیدی باید روی دادهٔ واقعی کالیبره شود.`
      )
    };
  });
  const bands = customers.reduce((total, customer) => ({ ...total, [customer.band]: (total[customer.band] || 0) + 1 }), {});
  const totalClv = customers.reduce((total, customer) => total + customer.clv, 0);
  return {
    rules: data.rfm,
    customers,
    bands,
    totalClv,
    averageClv: Math.round(totalClv / customers.length)
  };
}

function buildOfferDecisions(data = loadIntelligence(), rfm = buildRfm(data)) {
  const scored = new Map(rfm.customers.map((customer) => [customer.id, customer]));
  const decisions = data.customers.map((customer) => {
    if (customer.holdout) {
      return {
        customerId: customer.id,
        name: customer.name,
        band: scored.get(customer.id)?.band,
        holdout: true,
        recommended: null,
        eligibleCount: 0,
        rejected: data.offers.map((offer) => ({ id: offer.id, label: offer.label, reason: 'holdout' })),
        explanation: explanation([customer.segment, 'کاربر در گروه کنترل است'], 'کاربران holdout عمداً هیچ پیشنهادی نمی‌گیرند تا اثر افزایشی اندازه‌گیری شود.')
      };
    }
    const eligible = [];
    const rejected = [];
    for (const offer of data.offers) {
      const uplift = offer.uplift[customer.segmentCode];
      if (uplift === undefined) {
        rejected.push({ id: offer.id, label: offer.label, reason: 'segment' });
        continue;
      }
      if (customer.lastOfferDaysAgo < offer.cooldownDays) {
        rejected.push({ id: offer.id, label: offer.label, reason: 'cooldown', daysLeft: offer.cooldownDays - customer.lastOfferDaysAgo });
        continue;
      }
      const expectedValue = Math.round(uplift * customer.avgOrder);
      const netValue = expectedValue - offer.cost;
      if (netValue <= 0) {
        rejected.push({ id: offer.id, label: offer.label, reason: 'negative_value', netValue });
        continue;
      }
      eligible.push({
        id: offer.id,
        label: offer.label,
        channel: offer.channel,
        cost: offer.cost,
        uplift,
        expectedValue,
        netValue,
        efficiency: Number((expectedValue / offer.cost).toFixed(2))
      });
    }
    eligible.sort((a, b) => b.netValue - a.netValue || b.efficiency - a.efficiency);
    const recommended = eligible[0] || null;
    return {
      customerId: customer.id,
      name: customer.name,
      band: scored.get(customer.id)?.band,
      holdout: false,
      recommended,
      eligibleCount: eligible.length,
      rejected,
      explanation: explanation(
        eligible.slice(0, 2).map((offer) => `${offer.label}: ارزش خالص ${Math.round(offer.netValue / 1000)} هزار ریال`),
        recommended ? `${recommended.label} انتخاب شد؛ ارزش خالص مثبت، دورهٔ خنک‌شدن و واجدشرایطی سگمنت اعمال شده است.` : 'هیچ پیشنهادی ارزش خالص مثبت نداشت؛ ارسال انجام نمی‌شود.'
      )
    };
  });
  const recommended = decisions.filter(({ recommended }) => recommended);
  const totalCost = recommended.reduce((total, { recommended: offer }) => total + offer.cost, 0);
  const totalExpectedValue = recommended.reduce((total, { recommended: offer }) => total + offer.expectedValue, 0);
  return {
    decisions,
    recommendedCount: recommended.length,
    totalCost,
    totalExpectedValue,
    roi: totalCost ? Number((totalExpectedValue / totalCost).toFixed(2)) : null
  };
}

function channelKey(label) {
  const value = String(label).toLowerCase();
  if (value.includes('push')) return 'push';
  if (value.includes('sms')) return 'sms';
  if (value.includes('whatsapp')) return 'whatsapp';
  if (value.includes('in-app') || value.includes('inapp')) return 'inapp';
  if (value.includes('email')) return 'email';
  return null;
}

function resolveSegmentCode(campaign, labels) {
  if (campaign.segmentCode) return campaign.segmentCode;
  const label = labels.get(campaign.segment);
  return label || 'default';
}

function buildSuppression(data = loadIntelligence(), campaigns = loadFeatureFixture().campaigns) {
  const labels = new Map(loadFeatureFixture().segments.map((segment) => [segment.label, segment.id]));
  const settings = data.suppression;
  return campaigns.map((campaign) => {
    const segmentCode = resolveSegmentCode(campaign, labels);
    const policy = settings.segments[segmentCode] || settings.segments.default;
    const channels = String(campaign.channel).split('+').map(channelKey).filter(Boolean);
    const consentRate = channels.length
      ? channels.reduce((total, channel) => total + (policy[channel] ?? 1), 0) / channels.length
      : 1;
    const audience = campaign.audience;
    const consent = Math.round(audience * (1 - consentRate));
    const dnd = Math.round((audience - consent) * policy.dnd);
    const frequency = Math.round((audience - consent - dnd) * settings.frequencyShare);
    const quietHours = Math.round((audience - consent - dnd - frequency) * settings.quietHours.quietShare);
    const suppressed = consent + dnd + frequency + quietHours;
    const deliverable = audience - suppressed;
    return {
      campaignId: campaign.id,
      name: campaign.name,
      channel: campaign.channel,
      channels,
      segmentCode,
      audience,
      consentRate: Number(consentRate.toFixed(3)),
      suppressed: { consent, dnd, frequency, quietHours, total: suppressed },
      deliverable,
      deliverableShare: Number((deliverable / audience).toFixed(3)),
      explanation: explanation(
        [`کانال ${channels.join('، ')}`, `نرخ رضایت ${Math.round(consentRate * 100)}٪`],
        `${Math.round((suppressed / audience) * 100)}٪ مخاطبان پیش از ارسال حذف می‌شوند؛ ساعات سکوت ${settings.quietHours.start} تا ${settings.quietHours.end} و سقف ${settings.weeklyCap} پیام در هفته.`
      )
    };
  });
}

function buildIntegrations(data = loadIntelligence()) {
  const integrations = data.integrations.map((item) => {
    const down = item.failureRate >= 0.2 || item.lastSyncMinutes > item.slaMinutes * 4;
    const stale = item.lastSyncMinutes > item.slaMinutes;
    const degraded = !down && (stale || item.failureRate >= 0.05 || item.schemaDrift);
    const status = down ? 'down' : degraded ? 'degraded' : 'healthy';
    const recommendation = down
      ? 'خرابی تأییدشده؛ صف ارسال را متوقف و adapter را جایگزین کنید.'
      : item.schemaDrift
        ? 'تغییر schema شناسایی شد؛ نقشهٔ نگاشت را بازبینی کنید.'
        : stale
          ? 'همگام‌سازی از SLA عقب است؛ همگام‌سازی دستی اجرا کنید.'
          : item.failureRate >= 0.05
            ? 'نرخ خطا بالاست؛ لاگ adapter را بررسی کنید.'
            : 'بدون اقدام.';
    return {
      ...item,
      status,
      stale,
      freshnessScore: Math.max(0, Math.min(100, Math.round(100 - (item.lastSyncMinutes / item.slaMinutes) * 50))),
      recommendation
    };
  });
  const summary = integrations.reduce((total, item) => ({ ...total, [item.status]: (total[item.status] || 0) + 1 }), {});
  return { integrations, summary, liveSends: false };
}

function buildCustomers(data = loadIntelligence(), rfm = buildRfm(data)) {
  const scored = new Map(rfm.customers.map((customer) => [customer.id, customer]));
  return data.customers.map((customer) => {
    const timeline = [...customer.events].sort((a, b) => b.at.localeCompare(a.at));
    const touchpoints = {};
    for (const event of timeline) {
      if (event.channel) touchpoints[event.channel] = (touchpoints[event.channel] || 0) + 1;
    }
    const deniedChannels = Object.entries(customer.consent).filter(([, allowed]) => !allowed).map(([channel]) => channel);
    return {
      id: customer.id,
      name: customer.name,
      segment: customer.segment,
      segmentCode: customer.segmentCode,
      holdout: Boolean(customer.holdout),
      dnd: Boolean(customer.dnd),
      sendsLast7Days: customer.sendsLast7Days,
      consent: customer.consent,
      deniedChannels,
      touchpoints,
      rfm: scored.get(customer.id),
      timeline,
      explanation: explanation(
        [`${timeline.length} رویداد یکپارچه`, `${deniedChannels.length} کانال بدون رضایت`],
        'تایم‌لاین از دادهٔ مصنوعی ساخته شده است؛ در استقرار واقعی نیازمند اتصال CRM، پشتیبانی و وفاداری است.'
      )
    };
  });
}

function getCustomer(id, data = loadIntelligence()) {
  const rfm = buildRfm(data);
  return buildCustomers(data, rfm).find((customer) => customer.id === id) || null;
}

function rankFeatures(data = loadIntelligence()) {
  const counts = new Map();
  for (const rival of data.rivals) {
    for (const key of rival.features) {
      const entry = counts.get(key) || { key, rivalCount: 0, rivals: [] };
      entry.rivalCount += 1;
      entry.rivals.push(rival.name);
      counts.set(key, entry);
    }
  }
  return data.featureCatalog
    .map(({ key, label }) => {
      const integrated = data.features.find((feature) => feature.key === key);
      return {
        key,
        label,
        title: integrated?.title || label,
        capability: integrated?.capability || null,
        selected: Boolean(integrated),
        rivalCount: counts.get(key)?.rivalCount || 0,
        rivalNames: counts.get(key)?.rivals || [],
        ...PROVENANCE
      };
    })
    .sort((a, b) => Number(b.selected) - Number(a.selected) || b.rivalCount - a.rivalCount || a.key.localeCompare(b.key));
}

function buildIntelligence({ data = loadIntelligence(), campaigns = loadFeatureFixture().campaigns } = {}) {
  const rfm = buildRfm(data);
  const offers = buildOfferDecisions(data, rfm);
  const customers = buildCustomers(data, rfm);
  const ranking = rankFeatures(data);
  return {
    asOf: data.asOf,
    scanDate: data.scanDate,
    methodology: data.methodology,
    rivals: data.rivals.map((rival) => ({
      ...rival,
      featureLabels: rival.features.map((key) => data.featureCatalog.find(({ key: catalogKey }) => catalogKey === key)?.label),
      ...PROVENANCE
    })),
    features: ranking.filter(({ selected }) => selected),
    featureRanking: ranking,
    rfm,
    offers,
    suppression: buildSuppression(data, campaigns),
    integrations: buildIntegrations(data),
    customers: customers.map((customer) => ({
      id: customer.id,
      name: customer.name,
      segment: customer.segment,
      band: customer.rfm.band,
      clv: customer.rfm.clv,
      holdout: customer.holdout,
      touchpoints: customer.timeline.length
    }))
  };
}

module.exports = {
  loadIntelligence, scoreRfm, bandFor, buildRfm, buildOfferDecisions, channelKey,
  buildSuppression, buildIntegrations, buildCustomers, getCustomer, rankFeatures, buildIntelligence
};
