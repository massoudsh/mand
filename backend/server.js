const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const pkg = require('../package.json');
const { buildOverview, loadSeed } = require('./data');
const { buildComparison } = require('./market');
const { buildSegments, buildCampaigns, buildReport } = require('./features');
const { growthSnapshot } = require('./radar');
const { buildIntelligence, getCustomer } = require('./intelligence');
const { createStore } = require('./store');
const { createDispatcher } = require('./dispatch');
const { readConfig } = require('./config');
const { pilotConfig, runPilot } = require('./pilot');
const { roomSnapshot, parseAction, parsePolicy } = require('./room');
const { applySecurityHeaders, sendJson, failure, readJsonBody, isJson, writeGuard } = require('./http');
const { createRouter } = require('./router');

const frontendDir = path.join(__dirname, '..', 'frontend');

// Explicit static allowlist: only these four files are ever served from disk.
const staticFiles = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8', cache: 'no-cache' },
  '/fonts/Vazirmatn.woff2': { file: 'fonts/Vazirmatn.woff2', type: 'font/woff2', cache: 'public, max-age=31536000, immutable' }
};

function staticHandler(entry) {
  return () => ({
    status: 200,
    raw: fs.readFileSync(path.join(frontendDir, entry.file)),
    contentType: entry.type,
    cacheControl: entry.cache
  });
}

function createServer({ config = readConfig(), store = createStore(config.dbPath), dispatcher = createDispatcher(store), autoDispatch = true, pilot = null } = {}) {
  const router = createRouter();
  const jsonRead = (request, response, limit = 2048) => readJsonBody(request, response, limit);

  for (const [routePath, entry] of Object.entries(staticFiles)) router.get(routePath, staticHandler(entry));

  router.get('/api/health', () => ({ status: 200, body: { status: 'ok' } }), {
    path: '/api/health', description: 'Liveness probe'
  });
  router.get('/api/ready', () => {
    store.run('ready');
    if (!dispatcher.adapter.ready()) throw new Error('Adapter unavailable');
    return { status: 200, body: { status: 'ok', mode: 'simulation' } };
  }, { path: '/api/ready', description: 'Database and dispatch adapter readiness; 503 when unavailable' });
  router.get('/api/overview', () => ({ status: 200, body: buildOverview({ ...loadSeed(), decisions: store.run('decisions') }) }), {
    path: '/api/overview', description: 'Legacy overview: KPIs and recommended decisions'
  });
  router.get('/api/room', () => ({ status: 200, body: roomSnapshot(store) }), {
    path: '/api/room', description: 'Decision room: policy, workflow states, budget, eligibility and recent events'
  });
  router.get('/api/comparison', () => ({ status: 200, body: buildComparison() }), {
    path: '/api/comparison', description: 'Competitive comparison and product gaps'
  });
  router.get('/api/segments', () => ({ status: 200, body: { segments: buildSegments({ segments: store.run('segments') }) } }), {
    path: '/api/segments', description: 'Behavioural customer segments'
  });
  router.get('/api/campaigns', () => ({ status: 200, body: { campaigns: buildCampaigns({ campaigns: store.run('campaigns') }) } }), {
    path: '/api/campaigns', description: 'Multichannel campaigns and delivery state'
  });
  router.get('/api/report', () => ({ status: 200, body: buildReport() }), {
    path: '/api/report', description: 'Six-month management report'
  });
  router.get('/api/growth', () => ({ status: 200, body: growthSnapshot(buildCampaigns({ campaigns: store.run('campaigns') })) }), {
    path: '/api/growth', description: 'Market scan, journeys, connectors, loyalty, experiments and timing'
  });
  router.get('/api/intelligence', () => ({ status: 200, body: buildIntelligence() }), {
    path: '/api/intelligence', description: 'Top rivals, RFM, offer decisions, consent governance and integration health'
  });
  router.get(/^\/api\/customers\/([a-zA-Z0-9_-]+)$/, ({ params }) => {
    const customer = getCustomer(params[0]);
    return customer ? { status: 200, body: customer } : { status: 404, code: 'customer_not_found' };
  }, { path: '/api/customers/:id', description: 'Single customer 360 profile and unified timeline' });

  router.post(/^\/api\/decisions\/([a-zA-Z0-9_-]{1,64})\/actions$/, async ({ request, response, params }) => {
    const guard = writeGuard(request, response, config);
    if (!guard) return null;
    const body = await jsonRead(request, response);
    if (!body.ok) return null;
    const input = parseAction(body.body);
    if (!input) return { status: 400, code: 'invalid_action_request' };
    const result = store.run('decision_act', { decisionId: params[0], actor: guard.identity.actor, key: guard.key, ...input });
    if (result.code) return { status: result.status, code: result.code };
    return { status: result.status, body: { ...result.body, room: roomSnapshot(store) } };
  }, { path: '/api/decisions/:id/actions', auth: 'approver', description: 'Approve, defer, reject, execute or withdraw a decision (idempotent)' });

  router.put('/api/policy', async ({ request, response }) => {
    const guard = writeGuard(request, response, config);
    if (!guard) return null;
    const body = await jsonRead(request, response);
    if (!body.ok) return null;
    const input = parsePolicy(body.body);
    if (!input) return { status: 400, code: 'invalid_policy' };
    const result = store.run('policy_update', { actor: guard.identity.actor, key: guard.key, ...input });
    if (result.code) return { status: result.status, code: result.code };
    return { status: result.status, body: { ...result.body, room: roomSnapshot(store) } };
  }, { path: '/api/policy', auth: 'approver', description: 'Update the policy with optimistic concurrency (idempotent)' });

  router.post('/api/policy/preview', async ({ request, response }) => {
    if (!isJson(request)) return { status: 415, code: 'json_required' };
    const body = await jsonRead(request, response);
    if (!body.ok) return null;
    const input = parsePolicy(body.body);
    if (!input) return { status: 400, code: 'invalid_policy' };
    const result = store.run('policy_preview', input);
    return result.code ? { status: result.status, code: result.code } : { status: result.status, body: result.body };
  }, { path: '/api/policy/preview', description: 'Read-only policy preview; no key required' });

  router.post(/^\/api\/campaigns\/([a-zA-Z0-9_-]+)\/activate$/, ({ request, response, params }) => {
    const guard = writeGuard(request, response, config, { requireJson: false });
    if (!guard) return null;
    const result = store.run('activate', { campaignId: params[0], actor: guard.identity.actor, key: guard.key });
    if (result.code) return { status: result.status, code: result.code };
    return { status: result.status, body: { campaign: result.campaign } };
  }, { path: '/api/campaigns/:id/activate', auth: 'approver', description: 'Queue a draft campaign for simulated delivery (idempotent)' });

  router.get('/api', () => ({
    status: 200,
    body: { name: 'mand', version: pkg.version, endpoints: router.list() }
  }), { path: '/api', description: 'Service metadata and endpoint index' });

  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Request-Id', randomUUID());
    applySecurityHeaders(response);
    let pathname = '/';
    try {
      const url = new URL(request.url, 'http://localhost');
      pathname = url.pathname;
      if (url.pathname.startsWith('/api/pilot/')) {
        const result = await runPilot(request, url.pathname, pilot, store);
        return result.code ? failure(response, result.status, result.code) : sendJson(response, result.status, result.body);
      }
      const handled = await router.handle({ request, response, url });
      if (!handled) return failure(response, 404, 'not_found');
      return undefined;
    } catch {
      if (!response.headersSent) return failure(response, pathname === '/api/ready' ? 503 : 500, 'dependency_unavailable');
      return undefined;
    }
  });
  if (autoDispatch) {
    const timer = setInterval(() => dispatcher.dispatch().catch(() => {}), 1000);
    timer.unref();
    server.once('close', () => clearInterval(timer));
  }
  if (pilot && autoDispatch) {
    const timer = setInterval(() => {
      try { store.run('pilot_tick', { tenant: pilot.tenant, budget: pilot.budget, now: Math.floor(Date.now() / 1000) }); }
      catch { console.error('Pilot scheduler could not complete its tick'); }
    }, 30_000);
    timer.unref();
    server.once('close', () => clearInterval(timer));
  }
  return server;
}

if (require.main === module) {
  const config = readConfig();
  const pilot = pilotConfig(process.env);
  const store = createStore(config.dbPath);
  store.run('migrate');
  store.run('seed');
  createServer({ config, store, pilot }).listen(config.port, () => console.log(`Mand simulation server on port ${config.port}`));
}

module.exports = { createServer };
