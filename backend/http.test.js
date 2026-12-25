const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createRouter } = require('./router');
const { SECURITY_HEADERS, applySecurityHeaders, sendJson, failure, readJson, readJsonBody, isJson, writeGuard } = require('./http');

function fakeResponse() {
  const response = {
    status: 0, headers: {}, body: '', headersSent: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    writeHead(status, headers = {}) {
      this.status = status; this.headersSent = true;
      for (const [name, value] of Object.entries(headers)) this.headers[name.toLowerCase()] = value;
    },
    end(body = '') { this.body = body; }
  };
  return response;
}

const request = (method, headers = {}, body) => {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  stream.method = method;
  stream.headers = headers;
  return stream;
};

test('security headers are shared and applied to every response', () => {
  assert.equal(SECURITY_HEADERS['x-frame-options'], 'DENY');
  assert.ok(SECURITY_HEADERS['content-security-policy'].includes("default-src 'self'"));
  const response = fakeResponse();
  applySecurityHeaders(response);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.ok(response.headers['permissions-policy'].includes('microphone=()'));
});

test('failure and sendJson write the shared envelope and cache policy', () => {
  const response = fakeResponse();
  failure(response, 401, 'authentication_required', { allow: 'GET' });
  assert.equal(response.status, 401);
  assert.equal(response.headers.allow, 'GET');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(response.body), {
    error: { code: 'authentication_required', message: 'authentication required' }
  });
  const other = fakeResponse();
  sendJson(other, 200, { ok: true });
  assert.equal(JSON.parse(other.body).ok, true);
});

test('readJson enforces bounds and reports invalid or oversized bodies', async () => {
  assert.deepEqual(await readJson(request('POST', {}, '{"a":1}'), 64), { a: 1 });
  await assert.rejects(readJson(request('POST', {}, '{bad'), 64), (error) => error === 400);
  await assert.rejects(readJson(request('POST', {}, JSON.stringify({ text: 'x'.repeat(200) })), 64), (error) => error === 413);

  const small = fakeResponse();
  const ok = await readJsonBody(request('POST', {}, '{"a":2}'), small);
  assert.deepEqual(ok, { ok: true, body: { a: 2 } });
  const oversized = fakeResponse();
  assert.deepEqual(await readJsonBody(request('POST', {}, JSON.stringify({ text: 'x'.repeat(200) })), oversized, 32), { ok: false });
  assert.equal(oversized.status, 413);
  assert.equal(JSON.parse(oversized.body).error.code, 'body_too_large');
  const invalid = fakeResponse();
  assert.deepEqual(await readJsonBody(request('POST', {}, 'nope'), invalid), { ok: false });
  assert.equal(invalid.status, 400);
});

test('writeGuard validates role, JSON content type and idempotency key', () => {
  const config = {
    approverKey: 'a'.repeat(32),
    viewerKey: 'v'.repeat(32)
  };
  const auth = `Bearer ${'a'.repeat(32)}`;
  const viewerAuth = `Bearer ${'v'.repeat(32)}`;

  const noAuth = fakeResponse();
  assert.equal(writeGuard(request('POST', {}, '{}'), noAuth, config), null);
  assert.equal(noAuth.status, 401);

  const viewer = fakeResponse();
  assert.equal(writeGuard(request('POST', { authorization: viewerAuth }, '{}'), viewer, config), null);
  assert.equal(viewer.status, 403);

  const noKey = fakeResponse();
  assert.equal(writeGuard(request('POST', { authorization: auth }, '{}'), noKey, config), null);
  assert.equal(noKey.status, 400);

  const wrongType = fakeResponse();
  assert.equal(writeGuard(request('POST', { authorization: auth, 'idempotency-key': 'key-12345', 'content-type': 'text/plain' }, '{}'), wrongType, config), null);
  assert.equal(wrongType.status, 415);

  const allowed = writeGuard(request('POST', {
    authorization: auth, 'idempotency-key': 'key-12345', 'content-type': 'application/json; charset=utf-8'
  }, '{}'), fakeResponse(), config);
  assert.equal(allowed.identity.role, 'approver');
  assert.equal(allowed.key, 'key-12345');

  const activate = writeGuard(request('POST', { authorization: auth, 'idempotency-key': 'key-12345' }), fakeResponse(), config, { requireJson: false });
  assert.equal(activate.key, 'key-12345');
  assert.equal(isJson(request('POST', { 'content-type': 'application/json' })), true);
  assert.equal(isJson(request('POST', {})), false);
});

test('router matches exact and parameter paths, reports 405 with Allow and lists endpoints', async () => {
  const router = createRouter();
  router.get('/api/ping', () => ({ status: 200, body: { pong: true } }), { path: '/api/ping', description: 'Ping' });
  router.post(/^\/api\/items\/([a-z0-9_-]+)$/, ({ params }) => ({ status: 201, body: { id: params[0] } }), { path: '/api/items/:id', auth: 'approver', description: 'Create item' });
  router.get(/^\/api\/raw$/, () => ({ status: 200, raw: Buffer.from('raw'), contentType: 'text/plain', cacheControl: 'no-cache' }));
  router.get(/^\/api\/fail$/, () => ({ status: 404, code: 'missing_thing' }));
  router.get(/^\/api\/handled$/, ({ response }) => { sendJson(response, 200, { manual: true }); return null; });

  const list = router.list();
  assert.deepEqual(list, [
    { method: 'GET', path: '/api/ping', auth: 'public', description: 'Ping' },
    { method: 'POST', path: '/api/items/:id', auth: 'approver', description: 'Create item' }
  ]);

  const ok = fakeResponse();
  assert.equal(await router.handle({ request: request('GET'), response: ok, url: new URL('http://x/api/ping') }), true);
  assert.deepEqual(JSON.parse(ok.body), { pong: true });

  const created = fakeResponse();
  await router.handle({ request: request('POST'), response: created, url: new URL('http://x/api/items/abc_1') });
  assert.equal(created.status, 201);
  assert.deepEqual(JSON.parse(created.body), { id: 'abc_1' });

  const wrongMethod = fakeResponse();
  await router.handle({ request: request('DELETE'), response: wrongMethod, url: new URL('http://x/api/ping') });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.allow, 'GET');
  assert.equal(JSON.parse(wrongMethod.body).error.code, 'method_not_allowed');

  const raw = fakeResponse();
  await router.handle({ request: request('GET'), response: raw, url: new URL('http://x/api/raw') });
  assert.equal(raw.body.toString(), 'raw');
  assert.equal(raw.headers['content-type'], 'text/plain');
  assert.equal(raw.headers['cache-control'], 'no-cache');

  const missing = fakeResponse();
  await router.handle({ request: request('GET'), response: missing, url: new URL('http://x/api/fail') });
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.body).error.code, 'missing_thing');

  const handled = fakeResponse();
  assert.equal(await router.handle({ request: request('GET'), response: handled, url: new URL('http://x/api/handled') }), true);
  assert.deepEqual(JSON.parse(handled.body), { manual: true });

  const unknown = fakeResponse();
  assert.equal(await router.handle({ request: request('GET'), response: unknown, url: new URL('http://x/api/none') }), false);
});
