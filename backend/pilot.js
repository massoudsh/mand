const { timingSafeEqual, createHash } = require('node:crypto');

const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const money = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000;

function pilotConfig(env) {
  const tenant = env.MAND_PILOT_TENANT;
  const key = env.MAND_PILOT_KEY;
  if (!tenant && !key) return null;
  const budget = Number(env.MAND_PILOT_BUDGET_IRR ?? 10_000_000);
  if (!tenant || !identifier.test(tenant) || !key || key.length < 32 || key === env.MAND_APPROVER_KEY || key === env.MAND_VIEWER_KEY || !money(budget)) {
    throw new Error('Pilot requires a valid tenant, dedicated key of at least 32 characters, and valid IRR budget');
  }
  return { tenant, key, budget };
}

function authorized(header, key) {
  const token = header?.startsWith('Bearer ') && header.slice(7);
  const hash = (value) => createHash('sha256').update(value).digest();
  return Boolean(token && timingSafeEqual(hash(token), hash(key)));
}

function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validEvent(event, now) {
  if (!exact(event, ['id', 'customerId', 'type', 'occurredAt', 'data']) ||
      typeof event.id !== 'string' || !identifier.test(event.id) || typeof event.customerId !== 'string' || !identifier.test(event.customerId) ||
      !Number.isSafeInteger(event.occurredAt) || event.occurredAt < 0 || event.occurredAt > now) return false;
  const { type, data } = event;
  if (type === 'purchase' || type === 'refund') return Boolean(exact(data, ['orderValue', 'margin']) && money(data.orderValue) && money(data.margin) && data.margin <= data.orderValue);
  if (type === 'consent') return Boolean(exact(data, ['channel', 'allowed', 'dnd']) && data.channel === 'push' && typeof data.allowed === 'boolean' && typeof data.dnd === 'boolean');
  return Boolean((type === 'contact' || type === 'winback_requested') && exact(data, []));
}

function readEvent(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 4096) chunks.push(chunk);
      else reject(413);
    });
    request.on('error', () => reject(400));
    request.on('end', () => {
      if (size > 4096) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(400); }
    });
  });
}

async function runPilot(request, pathname, config, store) {
  if (!config) return { status: 404, code: 'not_found' };
  if (!authorized(request.headers.authorization, config.key)) return { status: 401, code: 'authentication_required' };
  const args = { tenant: config.tenant, budget: config.budget, now: Math.floor(Date.now() / 1000) };
  const customer = pathname.match(/^\/api\/pilot\/customers\/([a-zA-Z0-9_-]{1,64})$/);
  if (request.method === 'GET' && pathname === '/api/pilot/report') return { status: 200, body: store.run('pilot_report', args) };
  if (request.method === 'GET' && customer) {
    const body = store.run('pilot_profile', { ...args, customerId: customer[1] });
    return body.code ? body : { status: 200, body };
  }
  if (request.method !== 'POST' || pathname !== '/api/pilot/events') return { status: 405, code: 'method_not_allowed' };
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return { status: 415, code: 'json_required' };
  let event;
  try { event = await readEvent(request); }
  catch (status) { return { status, code: status === 413 ? 'event_too_large' : 'invalid_json' }; }
  if (!validEvent(event, args.now)) return { status: 400, code: 'invalid_event' };
  const body = store.run('pilot_ingest', { ...args, event });
  return body.code ? body : { status: body.duplicate ? 200 : 201, body };
}

module.exports = { pilotConfig, runPilot };
