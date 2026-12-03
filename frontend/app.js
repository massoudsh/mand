const number = new Intl.NumberFormat('fa-IR');
const formatIrr = (value) => `${number.format(Math.round(value / 1000000))} میلیون ریال`;
const formatMillion = (value) => `${number.format(value)} م.ت`;
const formatScore = (value) => new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 0 }).format(value);
const formatCount = (value) => number.format(value);
const decimal = (value) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(value);
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const body = document.querySelector('#decisions');
const filter = document.querySelector('#filter');
let decisions = [];
let recommendedOnly = false;
const activationKeys = new Map();
const stateLabels = { draft: 'پیش‌نویس', queued: 'در صف', sending: 'در حال شبیه‌سازی', sent: 'شبیه‌سازی تأیید شد', failed: 'شبیه‌سازی ناموفق' };

function renderExplanation(value) {
  return `<details><summary>دلیل و محدودیت‌ها</summary><ul>${value.factors.map((factor) => `<li>${escape(factor)}</li>`).join('')}</ul><p>${escape(value.counterfactual)}</p><small>دادهٔ مصنوعی · اطمینان آماری محاسبه نشده</small></details>`;
}

function renderDecisions() {
  const visible = recommendedOnly ? decisions.filter((item) => item.status === 'recommended') : decisions;
  body.innerHTML = visible.map((item) => `
    <tr>
      <td><span class="person">${escape(item.name)}</span><span class="segment">${escape(item.segment)}</span></td>
      <td><span class="score ${item.riskScore >= .65 ? 'risk-high' : 'risk-low'}">${formatScore(item.riskScore)}</span></td>
      <td><span class="uplift">${formatScore(item.upliftScore)}</span></td>
      <td><span class="action ${item.status === 'holdout' ? 'none' : ''}">${item.status === 'holdout' ? 'بدون مداخله' : `${escape(item.channel)} · ${formatIrr(item.incentive)}`}</span></td>
      <td>${escape(item.timing)}</td><td class="reason">${renderExplanation(item.explanation)}</td>
    </tr>`).join('');
  filter.textContent = recommendedOnly ? 'نمایش همه' : 'فقط پیشنهادها';
  filter.classList.toggle('active', recommendedOnly);
}

function renderSegments(segments) {
  document.querySelector('#segments').innerHTML = segments.map((segment) => `
    <article class="segment-card ${escape(segment.tone)}">
      <p>${escape(segment.label)}</p>
      <strong>${formatCount(segment.count)}</strong>
      <small>${formatScore(segment.share)} از کاربران فعال</small>
      <dl><dt>ریسک</dt><dd>${formatScore(segment.risk)}</dd><dt>ارزش ۹۰ روزه</dt><dd>${formatIrr(segment.value)}</dd></dl>
      ${renderExplanation(segment.explanation)}
    </article>`).join('');
}

function renderCampaigns(campaigns) {
  document.querySelector('#campaigns').innerHTML = campaigns.map((campaign) => `
    <article class="campaign-card">
      <header><span class="pill ${campaign.state === 'sent' ? 'sent' : ''}">${escape(stateLabels[campaign.state] || campaign.state)}</span><span class="channel">${escape(campaign.channel)}</span></header>
      <h3>${escape(campaign.name)}</h3>
      <p>${escape(campaign.segment)} · ${formatCount(campaign.audience)} مخاطب · ${escape(campaign.sendAt)}</p>
      <div class="campaign-foot"><span>سقف ${formatIrr(campaign.budget)}</span><span>هزینه ${formatIrr(campaign.expectedCost)}</span></div>
      ${renderExplanation(campaign.explanation)}
      ${campaign.state === 'draft' ? `<button class="activate-campaign" data-campaign-id="${escape(campaign.id)}" type="button">تأیید شبیه‌سازی کمپین</button>` : `<div class="activated">${escape(stateLabels[campaign.state])} · بدون ارسال واقعی</div>`}
    </article>`).join('');
  document.querySelectorAll('.activate-campaign').forEach((button) => button.addEventListener('click', () => activateCampaign(button)));
}

async function activateCampaign(button) {
  const input = document.querySelector('#approver-key');
  const status = document.querySelector('#campaign-status');
  if (!input.value) { status.textContent = 'کلید مسئول تأیید لازم است.'; input.focus(); return; }
  if (!window.confirm('فقط شبیه‌سازی انجام می‌شود و پیامی ارسال نخواهد شد. تأیید می‌کنید؟')) return;
  const id = button.dataset.campaignId;
  if (!activationKeys.has(id)) activationKeys.set(id, crypto.randomUUID());
  button.disabled = true;
  try {
    const response = await fetch(`/api/campaigns/${encodeURIComponent(id)}/activate`, {
      method: 'POST', headers: { Authorization: `Bearer ${input.value}`, 'Idempotency-Key': activationKeys.get(id) }
    });
    const result = await response.json();
    if (!response.ok) {
      const messages = { 401: 'کلید معتبر نیست.', 403: 'نقش مسئول تأیید لازم است.', 409: 'کمپین قبلاً تغییر کرده است.', 422: 'هزینه از سقف کمپین یا مشتری بیشتر است.' };
      throw new Error(messages[response.status] || result.error.message);
    }
    status.textContent = 'کمپین در صف شبیه‌سازی ثبت شد؛ برای وضعیت نهایی تازه‌سازی کنید.';
    renderCampaigns((await getJson('/api/campaigns')).campaigns);
  } catch (error) {
    status.textContent = error.message || 'ارتباط قطع شد؛ با همان درخواست دوباره تلاش کنید.';
  } finally {
    input.value = '';
    button.disabled = false;
  }
}

function renderReport(report) {
  document.querySelector('#report-summary').textContent = `بازده شش‌ماهه ${report.totalRoi}× · رشد ${report.current.revenueGrowth}٪ در ${report.current.month}`;
  document.querySelector('#report').innerHTML = report.monthly.map((month) => `
    <tr><td>${escape(month.month)}</td><td>${formatMillion(month.revenue)}</td><td>${formatMillion(month.committed)}</td><td class="uplift">${month.roi}×</td>
    <td>${month.revenueGrowth === null ? '—' : `${month.revenueGrowth > 0 ? '+' : ''}${month.revenueGrowth}٪`}</td></tr>`).join('');
  const peak = Math.max(...report.monthly.map(({ revenue }) => revenue));
  document.querySelector('#sparkline').innerHTML = report.monthly.map((month) => `
    <div class="bar"><span style="height:${Math.round((month.revenue / peak) * 100)}%"></span><small>${escape(month.month)}</small></div>`).join('');
}

function renderComparison(comparison) {
  document.querySelector('#as-of').textContent = comparison.asOf;
  document.querySelector('#gap-summary').textContent = `${number.format(comparison.openGapCount)} شکاف باز از ${number.format(comparison.criteria.length)} معیار`;
  document.querySelector('#comparison').innerHTML = comparison.gaps.map((gap) => `
    <tr><td>${escape(gap.label)} ${gap.sourceType === 'estimated' ? '<span class="pill">برآورد تأییدنشده</span>' : ''}</td><td>${coverage(gap.ourScore)}</td><td>${coverage(gap.bestRivalScore)}</td>
    <td><span class="gap ${gap.gap ? 'open' : 'closed'}">${gap.gap ? `${number.format(gap.gap)} فاصله` : 'هم‌تراز'}</span></td></tr>`).join('');
  document.querySelector('#top-features').innerHTML = comparison.topFeatures.map((feature, index) => `
    <li><span class="rank">${number.format(index + 1)}</span><div><strong>${escape(feature.title)}</strong><p>${escape(feature.why)}</p></div><span class="pill sent">در اپ فعال شد</span></li>`).join('');
  document.querySelector('#priority-features').innerHTML = comparison.priorityFeatures.map((feature) => `
    <article class="priority-card"><header><span class="priority">${escape(feature.priority)}</span><span class="pill ${feature.status === 'ready' ? 'sent' : ''}">${feature.status === 'ready' ? 'در اپ فعال شد' : 'در نقشه‌راه'}</span></header><h4>${escape(feature.title)}</h4><p>${escape(feature.reason)}</p><small>${escape(feature.value)}</small></article>`).join('');
}

function coverage(score) {
  const dots = [1, 2, 3].map((level) => `<i class="dot ${level <= score ? 'full' : 'empty'}"></i>`).join('');
  return `<span class="coverage" aria-label="${score} از 3">${dots}</span>`;
}

function renderGrowth(growth) {
  const { scan, journeys, connectors, experiments, loyalty, timing } = growth;
  const statusLabels = { integrated: 'این نسخه', existing: 'از قبل موجود', roadmap: 'نقشهٔ راه', 'not-covered': 'بدون پوشش' };
  const decisions = { ship: 'اجرا شود', stop: 'متوقف شود', continue: 'ادامهٔ آزمون' };
  document.querySelector('#scan-as-of').textContent = scan.asOf;
  document.querySelector('#scan-summary').textContent = `${formatCount(scan.rivals.length)} رقیب · ${formatCount(scan.selected.length)} قابلیت یکپارچه‌شده`;
  document.querySelector('#scan-methodology').textContent = scan.methodology;
  document.querySelector('#rivals').innerHTML = scan.rivals.map((rival) => `
    <tr><td><strong>${escape(rival.name)}</strong><span class="segment">${escape(rival.category)}</span></td>
    <td><span class="pill">${rival.region === 'iran' ? 'ایران' : 'بین‌المللی'}</span></td>
    <td class="feature-list">${escape(rival.featureLabels.join(' · '))}</td>
    <td class="reason">${escape(rival.note)}</td></tr>`).join('');
  document.querySelector('#feature-ranking').innerHTML = scan.ranking.map((feature) => `
    <span class="rank-chip ${escape(feature.status)}"><b>${formatCount(feature.rank)}</b> ${escape(feature.label)} <small>${formatCount(feature.rivalCount)} رقیب · ${escape(statusLabels[feature.status])}</small></span>`).join('');

  document.querySelector('#journeys').innerHTML = journeys.map((journey) => `
    <article class="journey-card">
      <header><span class="pill">${escape(journey.trigger)}</span><span class="channel">${escape(journey.segment)}</span></header>
      <h4>${escape(journey.name)}</h4>
      <ol class="funnel">${journey.steps.map((step) => `
        <li><span class="day">روز ${formatCount(step.day)}</span><strong>${escape(step.label)}</strong><small>${formatCount(step.conversions)} تبدیل · ${formatIrr(step.projectedRevenue)}</small></li>`).join('')}</ol>
      <div class="campaign-foot"><span>نرخ کل ${formatScore(journey.conversionRate)}</span><span class="roi">${formatIrr(journey.projectedRevenue)}</span></div>
      ${renderExplanation(journey.explanation)}
    </article>`).join('');

  document.querySelector('#connectors').innerHTML = connectors.connectors.map((connector) => `
    <article class="connector ${connector.active ? 'active' : ''}">
      <header><strong>${escape(connector.label)}</strong><span class="pill ${connector.active ? 'sent' : ''}">${connector.active ? 'متصل به کمپین' : 'آماده'}</span></header>
      <small>${formatCount(connector.simulatedThroughput)} پیام/ساعت · ${formatIrr(connector.unitCost)} هر پیام</small>
    </article>`).join('');
  document.querySelector('#connector-warning').textContent = connectors.uncovered.length ? `کانال بدون اتصال: ${connectors.uncovered.map((item) => item.channel).join('، ')}` : 'همهٔ کانال‌های کمپین‌های فعلی پوشش داده شده‌اند؛ ارسال همچنان شبیه‌سازی است.';

  document.querySelector('#loyalty').innerHTML = loyalty.allocation.map((reward) => `
    <tr><td>${escape(reward.label)}</td><td>${formatCount(reward.points)}</td><td>${formatCount(reward.units)}</td><td>${formatIrr(reward.spend)}</td>
    <td class="uplift">${formatIrr(reward.incrementalRevenue)}</td><td>${reward.unmetDemand ? formatCount(reward.unmetDemand) : '—'}</td></tr>`).join('');
  document.querySelector('#loyalty-summary').textContent = `از بودجهٔ ${formatIrr(loyalty.budget)}، ${formatIrr(loyalty.spend)} تخصیص یافت؛ بازده برآوردی ${loyalty.roi === null ? '—' : `${decimal(loyalty.roi)}×`} · منبع تخصیص: uplift به ازای ریال هزینه (دادهٔ مصنوعی)`;

  document.querySelector('#experiments').innerHTML = experiments.experiments.map((experiment) => `
    <article class="experiment-card ${escape(experiment.decision)}">
      <header><span class="pill ${experiment.decision === 'ship' ? 'sent' : experiment.decision === 'stop' ? 'bad' : ''}">${escape(decisions[experiment.decision])}</span><span class="channel">${escape(experiment.metric)}</span></header>
      <h4>${escape(experiment.name)}</h4>
      <p>${escape(experiment.segment)} · کنترل ${formatScore(experiment.controlRate)} → آزمون ${formatScore(experiment.treatmentRate)}</p>
      <div class="campaign-foot"><span>اثر ${experiment.absoluteLift > 0 ? '+' : ''}${decimal(experiment.absoluteLift * 100)} واحد درصد</span><span>p = ${decimal(experiment.pValue)}</span></div>
    </article>`).join('');
  document.querySelector('#experiment-warning').textContent = `${experiments.warning} آزمون SRM: ${experiments.experiments.every((item) => item.srmPValue >= 0.01) ? 'سالم' : 'نیازمند بررسی'}.`;

  document.querySelector('#timing').innerHTML = timing.segments.map((segment) => `
    <tr><td>${escape(segment.segment)}</td><td>${escape(segment.window.label)}</td><td>${formatScore(segment.openRate)}</td><td>${formatCount(segment.projectedOpens)}</td>
    <td>${decimal(segment.contactRate)} پیام/هفته</td>
    <td>${segment.capExceeded ? `<span class="gap open">${formatScore(segment.suppressedShare)} حذف</span>` : '<span class="gap closed">در محدوده</span>'}</td></tr>`).join('');
}

const bandLabels = { champion: 'قهرمان', loyal: 'وفادار', 'at-risk': 'در خطر', lost: 'از دست‌رفته', potential: 'بالقوه' };
const offerReasons = { cooldown: 'دورهٔ خنک‌شدن', segment: 'خارج از سگمنت', negative_value: 'ارزش خالص منفی', holdout: 'گروه کنترل' };
const healthLabels = { healthy: 'سالم', degraded: 'با اختلال', down: 'قطع' };

function renderCustomerDetail(customer) {
  document.querySelector('#customer-detail').innerHTML = `
    <article class="journey-card">
      <header><span class="pill ${customer.holdout ? 'bad' : 'sent'}">${customer.holdout ? 'گروه کنترل' : escape(bandLabels[customer.rfm.band])}</span><span class="channel">${escape(customer.segment)}</span></header>
      <h4>${escape(customer.name)}</h4>
      <p>${formatCount(customer.sendsLast7Days)} ارسال در ۷ روز · ارزش عمر ${formatIrr(customer.rfm.clv)} · ${customer.dnd ? 'DND فعال' : 'DND غیرفعال'}</p>
      <div class="chip-row">${Object.entries(customer.consent).map(([channel, allowed]) => `
        <span class="pill ${allowed ? 'sent' : 'bad'}">${escape(channel)} ${allowed ? 'مجاز' : 'لغو'}</span>`).join('')}</div>
      <ol class="timeline">${customer.timeline.map((event) => `
        <li><span class="day">${escape(event.at.replace('T', ' '))}</span><strong>${escape(event.title)}</strong><small>${escape(event.type)}${event.channel ? ` · ${escape(event.channel)}` : ''}${event.amount ? ` · ${formatIrr(event.amount)}` : ''}</small></li>`).join('')}</ol>
      ${renderExplanation(customer.explanation)}
    </article>`;
}

function renderIntelligence(intel, detail) {
  document.querySelector('#int-as-of').textContent = intel.asOf;
  document.querySelector('#int-summary').textContent = `${formatCount(intel.rivals.length)} رقیب · ${formatCount(intel.features.length)} قابلیت افزوده`;
  document.querySelector('#int-methodology').textContent = intel.methodology;
  document.querySelector('#int-rivals').innerHTML = intel.rivals.map((rival) => `
    <tr><td><strong>${escape(rival.name)}</strong><span class="segment">${escape(rival.category)}</span></td>
    <td><span class="pill">${rival.country === 'iran' ? 'ایران' : 'بین‌المللی'}</span></td>
    <td class="feature-list">${escape(rival.featureLabels.join(' · '))}</td>
    <td class="reason">${escape(rival.note)}</td></tr>`).join('');
  document.querySelector('#int-ranking').innerHTML = intel.featureRanking.map((feature) => `
    <span class="rank-chip ${feature.selected ? 'integrated' : 'roadmap'}"><b>${formatCount(feature.rivalCount)}</b> ${escape(feature.label)} <small>${formatCount(feature.rivalNames.length)} رقیب · ${feature.selected ? 'این نسخه' : 'از قبل موجود'}</small></span>`).join('');

  document.querySelector('#int-rfm').innerHTML = intel.rfm.customers.map((customer) => `
    <tr><td><strong>${escape(customer.name)}</strong>${customer.holdout ? ' <span class="pill bad">کنترل</span>' : ''}</td><td>${escape(customer.segment)}</td>
    <td>${formatCount(customer.scores.recency)}</td><td>${formatCount(customer.scores.frequency)}</td><td>${formatCount(customer.scores.monetary)}</td>
    <td><span class="pill ${customer.band === 'champion' ? 'sent' : ''}">${escape(bandLabels[customer.band])}</span></td><td>${formatIrr(customer.clv)}</td></tr>`).join('');

  document.querySelector('#int-offers').innerHTML = intel.offers.decisions.map((decision) => `
    <article class="offer-card ${decision.recommended ? 'has-offer' : ''}">
      <header><span class="pill ${decision.holdout ? 'bad' : decision.recommended ? 'sent' : ''}">${decision.holdout ? 'گروه کنترل' : decision.recommended ? 'ارسال شود' : 'بدون ارسال'}</span><span class="channel">${escape(decision.name)}</span></header>
      <h4>${decision.recommended ? `${escape(decision.recommended.label)} · ${formatIrr(decision.recommended.cost)}` : 'هیچ پیشنهاد واجدشرطی نیست'}</h4>
      ${decision.recommended ? `<p>ارزش خالص ${formatIrr(decision.recommended.netValue)} · کانال ${escape(decision.recommended.channel)}</p>` : ''}
      <div class="chip-row">${decision.rejected.map((item) => `<span class="pill">${escape(item.label)}: ${escape(offerReasons[item.reason] || item.reason)}</span>`).join('')}</div>
      ${renderExplanation(decision.explanation)}
    </article>`).join('');

  document.querySelector('#int-suppression').innerHTML = intel.suppression.map((row) => `
    <tr><td><strong>${escape(row.name)}</strong><span class="segment">${escape(row.campaignId)}</span></td><td>${escape(row.channels.join(' + '))}</td>
    <td>${formatCount(row.audience)}</td><td>${formatCount(row.suppressed.consent)}</td><td>${formatCount(row.suppressed.dnd)}</td>
    <td>${formatCount(row.suppressed.frequency)}</td><td>${formatCount(row.suppressed.quietHours)}</td>
    <td><span class="gap ${row.deliverableShare < 0.6 ? 'open' : 'closed'}">${formatCount(row.deliverable)} · ${formatScore(row.deliverableShare)}</span></td></tr>`).join('');

  document.querySelector('#int-health').innerHTML = intel.integrations.integrations.map((item) => `
    <tr><td><strong>${escape(item.label)}</strong><span class="segment">${escape(item.id)}</span></td>
    <td>${formatCount(item.lastSyncMinutes)} دقیقه پیش · SLA ${formatCount(item.slaMinutes)}</td>
    <td>${formatScore(item.failureRate)}</td>
    <td><span class="pill ${item.status === 'healthy' ? 'sent' : item.status === 'down' ? 'bad' : ''}">${escape(healthLabels[item.status])}</span></td>
    <td class="reason">${escape(item.recommendation)}</td></tr>`).join('');

  const picker = document.querySelector('#customer-picker');
  picker.innerHTML = intel.customers.map((customer) => `<option value="${escape(customer.id)}">${escape(customer.name)} · ${escape(customer.segment)}</option>`).join('');
  picker.onchange = () => loadCustomer(picker.value);
  if (detail) renderCustomerDetail(detail);
}

async function loadCustomer(id) {
  try {
    renderCustomerDetail(await getJson(`/api/customers/${encodeURIComponent(id)}`));
  } catch {
    document.querySelector('#customer-detail').textContent = 'دریافت تایم‌لاین ناموفق بود؛ دوباره تلاش کنید.';
  }
}

function renderPilot(report) {
  const rial = (value) => value === null ? '—' : `${formatCount(Math.round(value))} ریال`;
  const labels = { scheduled: 'زمان‌بندی شده', holdout: 'کنترل', cancelled: 'لغو شده', blocked: 'مسدود', would_send: 'ارسال فرضی' };
  document.querySelector('#pilot-results').innerHTML = `
    <p>آزمون: ${formatCount(report.arms.treatment.mature)} از ${formatCount(report.arms.treatment.assigned)} کامل · کنترل: ${formatCount(report.arms.holdout.mature)} از ${formatCount(report.arms.holdout.assigned)} کامل</p>
    <p>اختلاف مشاهده‌شده به‌ازای هر کاربر: ${rial(report.observedDifference)} · بازهٔ ۹۵٪: ${report.observedDifference95CI?.map(rial).join(' تا ') ?? '—'}</p>
    <p>هزینهٔ فرضی: ${rial(report.modeledSpend)} از ${rial(report.budget)} · سود مدل‌شده: ${rial(report.modeledNet)} · روش پایه: ${rial(report.baselineModeledNet)}</p>
    <div class="table-wrap"><table><thead><tr><th>شناسهٔ کاربر</th><th>وضعیت</th><th>دلیل</th><th>پیشنهاد</th></tr></thead><tbody>${report.recentJourneys.map((row) => `
      <tr><td>${escape(row.customerId)}</td><td>${escape(labels[row.state] ?? row.state)}</td><td>${escape(row.reason ?? '—')}</td><td>${escape(row.offer ?? '—')}</td></tr>`).join('') || '<tr><td colspan="4">هنوز مسیری ثبت نشده است.</td></tr>'}</tbody></table></div>`;
}

document.querySelector('#pilot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.querySelector('#pilot-key');
  const status = document.querySelector('#pilot-status');
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  const authorization = `Bearer ${input.value}`;
  input.value = '';
  document.querySelector('#pilot-results').textContent = '';
  status.textContent = 'در حال دریافت…';
  try {
    const response = await fetch('/api/pilot/report', { headers: { Authorization: authorization } });
    if (!response.ok) {
      status.textContent = response.status === 404 ? 'پایلوت فعال نیست.' : response.status === 401 ? 'کلید پایلوت معتبر نیست.' : 'دریافت گزارش ناموفق بود.';
      return;
    }
    renderPilot(await response.json());
    status.textContent = '';
  } catch { status.textContent = 'دریافت گزارش ناموفق بود.'; }
  finally { button.disabled = false; }
});

function showView(view) {
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
  document.querySelectorAll('[data-view-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.viewPanel === view));
}

async function getJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.json();
}

async function load() {
  const [overview, segments, campaigns, report, comparison, growth, intelligence] = await Promise.all([
    getJson('/api/overview'), getJson('/api/segments'), getJson('/api/campaigns'), getJson('/api/report'), getJson('/api/comparison'), getJson('/api/growth'), getJson('/api/intelligence')
  ]);
  document.querySelector('#value').textContent = formatIrr(overview.expectedIncrementalValue);
  document.querySelector('#roi').textContent = `${overview.expectedRoi}×`;
  document.querySelector('#budget').textContent = formatIrr(overview.committedBudget);
  document.querySelector('#remaining').textContent = `${formatIrr(overview.remainingBudget)} باقی‌مانده`;
  document.querySelector('#interventions').textContent = formatCount(overview.interventionCount);
  decisions = overview.decisions;
  renderDecisions();
  renderSegments(segments.segments);
  renderCampaigns(campaigns.campaigns);
  renderReport(report);
  renderComparison(comparison);
  renderGrowth(growth);
  renderIntelligence(intelligence);
  if (intelligence.customers.length) loadCustomer(intelligence.customers[0].id);
}

document.querySelector('#refresh-campaigns').addEventListener('click', async () => {
  try { renderCampaigns((await getJson('/api/campaigns')).campaigns); }
  catch { document.querySelector('#campaign-status').textContent = 'دریافت وضعیت ناموفق بود؛ دوباره تلاش کنید.'; }
});
filter.addEventListener('click', () => { recommendedOnly = !recommendedOnly; renderDecisions(); });
document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.view)));
load().catch(() => { body.innerHTML = '<tr><td colspan="6">بارگذاری داده با خطا روبه‌رو شد.</td></tr>'; });
