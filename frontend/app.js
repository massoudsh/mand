const number = new Intl.NumberFormat('fa-IR');
const formatIrr = (value) => `${number.format(Math.round(value / 1000000))} میلیون ریال`;
const formatMillion = (value) => `${number.format(value)} م.ت`;
const formatScore = (value) => new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 0 }).format(value);
const formatCount = (value) => number.format(value);
const decimal = (value) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(value);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const VIEWS = {
  overview: { title: 'نمای کلی', eyebrow: 'مرکز تصمیم' },
  customers: { title: 'مشتریان', eyebrow: 'پروفایل، ارزش و پیشنهاد' },
  campaigns: { title: 'کمپین‌ها', eyebrow: 'اجرا و حاکمیت ارسال' },
  growth: { title: 'رشد و آزمایش', eyebrow: 'مشوق، آزمایش و زمان‌بندی' },
  market: { title: 'بازار', eyebrow: 'رقیبان و شکاف محصول' },
  report: { title: 'گزارش', eyebrow: 'عملکرد شش‌ماهه' },
  pilot: { title: 'پایلوت', eyebrow: 'آزمون میدانی' }
};

const state = { decisions: [], filter: 'all', market: 'wide', payload: null };
const activationKeys = new Map();
const stateLabels = { draft: 'پیش‌نویس', queued: 'در صف', sending: 'در حال شبیه‌سازی', sent: 'شبیه‌سازی تأیید شد', failed: 'شبیه‌سازی ناموفق' };
const bandLabels = { champion: 'قهرمان', loyal: 'وفادار', 'at-risk': 'در خطر', lost: 'از دست‌رفته', potential: 'بالقوه' };
const offerReasons = { cooldown: 'دورهٔ خنک‌شدن', segment: 'خارج از سگمنت', negative_value: 'ارزش خالص منفی', holdout: 'گروه کنترل' };
const healthLabels = { healthy: 'سالم', degraded: 'با اختلال', down: 'قطع' };
const decisionLabels = { ship: 'اجرا شود', stop: 'متوقف شود', continue: 'ادامهٔ آزمون' };
const scanStatus = { integrated: 'این نسخه', existing: 'از قبل موجود', roadmap: 'نقشهٔ راه', 'not-covered': 'بدون پوشش' };

const $ = (selector) => document.querySelector(selector);
const setHtml = (selector, html) => { $(selector).innerHTML = html; };
const setText = (selector, text) => { $(selector).textContent = text; };

function renderExplanation(value) {
  if (!value) return '';
  return `<details class="explain"><summary>دلیل و محدودیت‌ها</summary><ul>${value.factors.map((factor) => `<li>${escape(factor)}</li>`).join('')}</ul><p>${escape(value.counterfactual)}</p><small>دادهٔ مصنوعی · اطمینان آماری محاسبه نشده</small></details>`;
}

function renderDecisions() {
  const visible = state.filter === 'recommended' ? state.decisions.filter((item) => item.status === 'recommended') : state.decisions;
  setHtml('#decisions', visible.map((item) => `
    <tr>
      <td><span class="cell-title">${escape(item.name)}</span><span class="cell-sub">${escape(item.segment)}</span></td>
      <td><span class="score ${item.riskScore >= .65 ? 'score--high' : 'score--low'}">${formatScore(item.riskScore)}</span></td>
      <td><span class="value-up">${formatScore(item.upliftScore)}</span></td>
      <td><span class="tag ${item.status === 'holdout' ? 'tag--muted' : ''}">${item.status === 'holdout' ? 'بدون مداخله' : `${escape(item.channel)} · ${formatIrr(item.incentive)}`}</span></td>
      <td>${escape(item.timing)}</td>
      <td class="cell-reason">${renderExplanation(item.explanation)}</td>
    </tr>`).join(''));
  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === state.filter));
  });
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
  if (!input.value) {
    status.textContent = 'کلید مسئول تأیید لازم است.';
    input.focus();
    return;
  }
  if (!window.confirm('فقط شبیه‌سازی انجام می‌شود و پیامی ارسال نخواهد شد. تأیید می‌کنید؟')) return;
  const id = button.dataset.campaignId;
  if (!activationKeys.has(id)) activationKeys.set(id, crypto.randomUUID());
  button.disabled = true;
  try {
    const response = await fetch(`/api/campaigns/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.value}`, 'Idempotency-Key': activationKeys.get(id) }
    });
    const result = await response.json();
    if (!response.ok) {
      const messages = { 401: 'کلید معتبر نیست.', 403: 'نقش مسئول تأیید لازم است.', 409: 'کمپین قبلاً تغییر کرده است.', 422: 'هزینه از سقف کمپین یا مشتری بیشتر است.' };
      throw new Error(messages[response.status] || result.error.message);
    }
    status.textContent = 'کمپین در صف شبیه‌سازی ثبت شد؛ برای وضعیت نهایی به‌روزرسانی کنید.';
    renderCampaigns((await getJson('/api/campaigns')).campaigns);
  } catch (error) {
    status.textContent = error.message || 'ارتباط قطع شد؛ با همان درخواست دوباره تلاش کنید.';
  } finally {
    input.value = '';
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
        <li><span class="day">${escape(event.at.replace('T', ' '))}</span><strong>${escape(event.title)}</strong><small>${escape(event.type)}${event.channel ? ` · ${escape(event.channel)}` : ''}${event.amount ? ` · ${formatIrr(event.amount)}` : ''}</small></li>`).join('')}</ol>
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
  if (typeof location === 'undefined') return 'overview';
  const key = location.hash.replace('#', '');
  return Object.hasOwn(VIEWS, key) ? key : 'overview';
}

function showView(view, { silent = false } = {}) {
  const key = Object.hasOwn(VIEWS, view) ? view : 'overview';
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
  const [overview, segments, campaigns, report, comparison, growth, intelligence] = await Promise.all([
    getJson('/api/overview'), getJson('/api/segments'), getJson('/api/campaigns'), getJson('/api/report'),
    getJson('/api/comparison'), getJson('/api/growth'), getJson('/api/intelligence')
  ]);
  setText('#value', formatIrr(overview.expectedIncrementalValue));
  setText('#roi', `${overview.expectedRoi}×`);
  setText('#budget', formatIrr(overview.committedBudget));
  setText('#remaining', `${formatIrr(overview.remainingBudget)} باقی‌مانده`);
  setText('#interventions', formatCount(overview.interventionCount));
  state.decisions = overview.decisions;
  renderDecisions();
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

document.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
  state.filter = button.dataset.filter === 'recommended' ? 'recommended' : 'all';
  renderDecisions();
}));

document.querySelectorAll('[data-market]').forEach((button) => button.addEventListener('click', () => {
  if (state.payload) renderMarket(state.payload, button.dataset.market);
}));

$('#refresh-all').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await load();
    setText('#campaign-status', '');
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
  const authorization = `Bearer ${input.value}`;
  input.value = '';
  setHtml('#pilot-results', '');
  status.textContent = 'در حال دریافت…';
  try {
    const response = await fetch('/api/pilot/report', { headers: { Authorization: authorization } });
    if (!response.ok) {
      status.textContent = response.status === 404 ? 'پایلوت فعال نیست.' : response.status === 401 ? 'کلید پایلوت معتبر نیست.' : 'دریافت گزارش ناموفق بود.';
      return;
    }
    renderPilot(await response.json());
    status.textContent = '';
  } catch {
    status.textContent = 'دریافت گزارش ناموفق بود.';
  } finally {
    button.disabled = false;
  }
});

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => showView(viewFromHash(), { silent: true }));
}

showView(viewFromHash(), { silent: true });
load().catch(() => showError(true));
