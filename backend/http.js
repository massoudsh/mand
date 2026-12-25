const { authorize } = require('./config');

// Applied to every response. Inline styles are allowed only because the dashboard
// renders data-driven meter widths; no inline or remote scripts are permitted.
const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; '),
  'permissions-policy': 'camera=(), microphone=(), geolocation=()'
});

function applySecurityHeaders(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
}

function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(JSON.stringify(body));
}

function failure(response, status, code, headers = {}) {
  return sendJson(response, status, { error: { code, message: code.replaceAll('_', ' ') } }, headers);
}

function readJson(request, limit = 2048) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
      else reject(413);
    });
    request.on('error', () => reject(400));
    request.on('end', () => {
      if (size > limit) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(400); }
    });
  });
}

// Parses a bounded JSON body and writes the shared error envelope when it cannot.
async function readJsonBody(request, response, limit = 2048) {
  try {
    return { ok: true, body: await readJson(request, limit) };
  } catch (status) {
    failure(response, status, status === 413 ? 'body_too_large' : 'invalid_json');
    return { ok: false };
  }
}

function isJson(request) {
  return request.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json';
}

// Shared guard for approver-only mutations: role, idempotency key and (optionally) JSON content type.
function writeGuard(request, response, config, { requireJson = true } = {}) {
  const identity = authorize(request.headers.authorization, config);
  if (!identity) { failure(response, 401, 'authentication_required'); return null; }
  if (identity.role !== 'approver') { failure(response, 403, 'approver_required'); return null; }
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\w-]{8,128}$/.test(key)) { failure(response, 400, 'idempotency_key_required'); return null; }
  if (requireJson && !isJson(request)) { failure(response, 415, 'json_required'); return null; }
  return { identity, key };
}

module.exports = {
  SECURITY_HEADERS, applySecurityHeaders, sendJson, failure,
  readJson, readJsonBody, isJson, writeGuard
};
