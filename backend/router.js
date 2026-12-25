const { failure, sendJson } = require('./http');

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Minimal ordered router: exact string paths or RegExp patterns. Handlers return
// descriptors ({ status, body } | { status, code } | { status, raw, contentType, cacheControl })
// or null when they already wrote the response themselves (e.g. shared guards).
function createRouter() {
  const routes = [];

  function add(method, path, handler, meta = {}) {
    routes.push({
      method,
      regex: typeof path === 'string' ? new RegExp(`^${escapeRegex(path)}$`) : path,
      handler,
      meta
    });
  }

  function resolve(method, pathname) {
    let allowed = null;
    for (const route of routes) {
      const match = route.regex.exec(pathname);
      if (!match) continue;
      if (route.method === method) return { route, params: match.slice(1) };
      (allowed ||= new Set()).add(route.method);
    }
    return allowed ? { allowed: [...allowed] } : null;
  }

  async function handle({ request, response, url }) {
    const found = resolve(request.method, url.pathname);
    if (!found) return false;
    if (!found.route) {
      failure(response, 405, 'method_not_allowed', { allow: found.allowed.join(', ') });
      return true;
    }
    const result = await found.route.handler({ request, response, url, params: found.params });
    if (!result) return true;
    if (Buffer.isBuffer(result.raw)) {
      response.writeHead(result.status, {
        'content-type': result.contentType,
        'cache-control': result.cacheControl,
        ...result.headers
      });
      response.end(result.raw);
    } else if (result.code) {
      failure(response, result.status, result.code, result.headers);
    } else {
      sendJson(response, result.status, result.body, result.headers);
    }
    return true;
  }

  return {
    get: (path, handler, meta) => add('GET', path, handler, meta),
    post: (path, handler, meta) => add('POST', path, handler, meta),
    put: (path, handler, meta) => add('PUT', path, handler, meta),
    handle,
    list: () => routes.filter(({ meta }) => meta.path).map(({ method, meta }) => ({
      method,
      path: meta.path,
      auth: meta.auth || 'public',
      description: meta.description || ''
    }))
  };
}

module.exports = { createRouter };
