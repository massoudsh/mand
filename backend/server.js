const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { buildOverview, loadSeed } = require('./data');
const { buildComparison } = require('./market');
const { buildSegments, buildCampaigns, buildReport } = require('./features');
const { growthSnapshot } = require('./radar');
const { buildIntelligence, getCustomer } = require('./intelligence');
const { createStore } = require('./store');
const { createDispatcher } = require('./dispatch');
const { readConfig, authorize } = require('./config');
const { pilotConfig, runPilot } = require('./pilot');
const { roomSnapshot, parseAction, parsePolicy, readJson } = require('./room');

const frontendDir = path.join(__dirname, '..', 'frontend');
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'application/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/fonts/Vazirmatn.woff2': ['fonts/Vazirmatn.woff2', 'font/woff2']
};

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

function failure(response, status, code) {
  return sendJson(response, status, { error: { code, message: code.replaceAll('_', ' ') } });
}

// Shared write guard for approver-only mutations that must be idempotent JSON requests.
function writeGuard(request, response, config) {
  const identity = authorize(request.headers.authorization, config);
  if (!identity) { failure(response, 401, 'authentication_required'); return null; }
  if (identity.role !== 'approver') { failure(response, 403, 'approver_required'); return null; }
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\w-]{8,128}$/.test(key)) { failure(response, 400, 'idempotency_key_required'); return null; }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    failure(response, 415, 'json_required');
    return null;
  }
  return { identity, key };
}

function createServer({ config = readConfig(), store = createStore(config.dbPath), dispatcher = createDispatcher(store), autoDispatch = true, pilot = null } = {}) {
  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Request-Id', randomUUID());
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/pilot/')) {
        const result = await runPilot(request, url.pathname, pilot, store);
        return result.code ? failure(response, result.status, result.code) : sendJson(response, result.status, result.body);
      }
      if (request.method === 'GET') {
        if (url.pathname === '/api/health') return sendJson(response, 200, { status: 'ok' });
        if (url.pathname === '/api/ready') {
          store.run('ready');
          if (!dispatcher.adapter.ready()) throw new Error('Adapter unavailable');
          return sendJson(response, 200, { status: 'ok', mode: 'simulation' });
        }
        if (url.pathname === '/api/overview') return sendJson(response, 200, buildOverview({ ...loadSeed(), decisions: store.run('decisions') }));
        if (url.pathname === '/api/room') return sendJson(response, 200, roomSnapshot(store));
        if (url.pathname === '/api/comparison') return sendJson(response, 200, buildComparison());
        if (url.pathname === '/api/segments') return sendJson(response, 200, { segments: buildSegments({ segments: store.run('segments') }) });
        if (url.pathname === '/api/campaigns') return sendJson(response, 200, { campaigns: buildCampaigns({ campaigns: store.run('campaigns') }) });
        if (url.pathname === '/api/report') return sendJson(response, 200, buildReport());
        if (url.pathname === '/api/growth') return sendJson(response, 200, growthSnapshot(buildCampaigns({ campaigns: store.run('campaigns') })));
        if (url.pathname === '/api/intelligence') return sendJson(response, 200, buildIntelligence());
        const customerMatch = url.pathname.match(/^\/api\/customers\/([a-zA-Z0-9_-]+)$/);
        if (customerMatch) {
          const customer = getCustomer(customerMatch[1]);
          return customer ? sendJson(response, 200, customer) : failure(response, 404, 'customer_not_found');
        }
        if (files[url.pathname]) {
          const [file, type] = files[url.pathname];
          const content = fs.readFileSync(path.join(frontendDir, file));
          const isFont = file.endsWith('.woff2');
          response.writeHead(200, {
            'content-type': isFont ? type : `${type}; charset=utf-8`,
            'cache-control': isFont ? 'public, max-age=31536000, immutable' : 'no-cache'
          });
          return response.end(content);
        }
        return failure(response, 404, 'not_found');
      }
      const decisionMatch = url.pathname.match(/^\/api\/decisions\/([a-zA-Z0-9_-]{1,64})\/actions$/);
      if (request.method === 'POST' && decisionMatch) {
        const guard = writeGuard(request, response, config);
        if (!guard) return undefined;
        let body;
        try { body = await readJson(request); }
        catch (status) { return failure(response, status, status === 413 ? 'body_too_large' : 'invalid_json'); }
        const input = parseAction(body);
        if (!input) return failure(response, 400, 'invalid_action_request');
        const result = store.run('decision_act', { decisionId: decisionMatch[1], actor: guard.identity.actor, key: guard.key, ...input });
        if (result.code) return failure(response, result.status, result.code);
        return sendJson(response, result.status, { ...result.body, room: roomSnapshot(store) });
      }
      if (request.method === 'PUT' && url.pathname === '/api/policy') {
        const guard = writeGuard(request, response, config);
        if (!guard) return undefined;
        let body;
        try { body = await readJson(request); }
        catch (status) { return failure(response, status, status === 413 ? 'body_too_large' : 'invalid_json'); }
        const input = parsePolicy(body);
        if (!input) return failure(response, 400, 'invalid_policy');
        const result = store.run('policy_update', { actor: guard.identity.actor, key: guard.key, ...input });
        if (result.code) return failure(response, result.status, result.code);
        return sendJson(response, result.status, { ...result.body, room: roomSnapshot(store) });
      }
      if (request.method === 'POST' && url.pathname === '/api/policy/preview') {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return failure(response, 415, 'json_required');
        }
        let body;
        try { body = await readJson(request); }
        catch (status) { return failure(response, status, status === 413 ? 'body_too_large' : 'invalid_json'); }
        const input = parsePolicy(body);
        if (!input) return failure(response, 400, 'invalid_policy');
        const result = store.run('policy_preview', input);
        return result.code ? failure(response, result.status, result.code) : sendJson(response, result.status, result.body);
      }
      const match = url.pathname.match(/^\/api\/campaigns\/([a-zA-Z0-9_-]+)\/activate$/);
      if (request.method !== 'POST' || !match) return failure(response, 405, 'method_not_allowed');
      const identity = authorize(request.headers.authorization, config);
      if (!identity) return failure(response, 401, 'authentication_required');
      if (identity.role !== 'approver') return failure(response, 403, 'approver_required');
      const key = request.headers['idempotency-key'];
      if (typeof key !== 'string' || !/^[\w-]{8,128}$/.test(key)) return failure(response, 400, 'idempotency_key_required');
      const result = store.run('activate', { campaignId: match[1], actor: identity.actor, key });
      if (result.code) return failure(response, result.status, result.code);
      return sendJson(response, result.status, { campaign: result.campaign });
    } catch {
      return failure(response, request.url === '/api/ready' ? 503 : 500, 'dependency_unavailable');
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
