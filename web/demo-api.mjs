// HTTP-agnostic dispatcher shared by the local server and the Vercel function.
//
// It returns `{ status, headers, body }` for a JSON API response, or `null`
// when the path is not an API route (the local server then tries static files).
// Scenario runs are serialized inside the engine and rate-limited per client
// key; on Vercel that key is the platform-provided client IP. The hosted
// sandbox adds its own routes for session creation, state reads and individual
// on-chain steps.

import { SANDBOX_TOKEN_HEADER } from './sandbox-core.mjs';

export { SANDBOX_TOKEN_HEADER };

export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'access-control-allow-origin': '*',
});

function readHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = name.toLowerCase();
  let value = headers[lower];
  if (value === undefined) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === lower) {
        value = headers[key];
        break;
      }
    }
  }
  if (Array.isArray(value)) value = value[0];
  return value === undefined ? null : value;
}

function readJsonBody(body) {
  if (body === null || body === undefined) return {};
  let parsed = body;
  if (typeof body === 'string') {
    const text = body.trim();
    if (!text) return {};
    try {
      parsed = JSON.parse(text);
    } catch {
      const error = new Error('invalid JSON body');
      error.statusCode = 400;
      throw error;
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const error = new Error('JSON body must be an object');
    error.statusCode = 400;
    throw error;
  }
  return parsed;
}

export function createDemoApi({
  demo,
  sandbox = null,
  cooldownMs = 10_000,
  sandboxCooldownMs = 60_000,
  now = Date.now,
  onError = console.error,
} = {}) {
  if (!demo) throw new Error('createDemoApi requires a demo engine');
  const scenarioRate = new Map();
  const sandboxRate = new Map();

  function json(status, body, headers = {}) {
    return { status, headers: { ...JSON_HEADERS, ...headers }, body };
  }

  function rateLimited(rate, clientKey, current, label) {
    const retryAt = rate.get(clientKey) ?? 0;
    if (retryAt <= current) return null;
    const retryAfterMs = retryAt - current;
    return json(429, {
      error: `${label} rate limit reached`,
      retryAfterMs,
    }, {
      'retry-after': String(Math.ceil(retryAfterMs / 1000)),
    });
  }

  return {
    async handle({ method, pathname, clientKey = 'unknown', headers = null, body = null }) {
      try {
        if (method === 'GET' && pathname === '/healthz') {
          return json(200, demo.health());
        }
        if (method === 'GET' && pathname === '/api/state') {
          return json(200, await demo.state());
        }
        if (method === 'POST' && pathname.startsWith('/api/scenario/')) {
          const name = pathname.slice('/api/scenario/'.length);
          if (!demo.hasScenario(name)) {
            return json(404, { error: `unknown scenario '${name}'` });
          }
          demo.checkScenario(name);
          const current = now();
          const limited = rateLimited(scenarioRate, clientKey, current, 'scenario');
          if (limited) return limited;
          scenarioRate.set(clientKey, current + cooldownMs);
          const run = await demo.runScenario(name);
          return json(200, run);
        }

        if (sandbox && method === 'GET' && pathname === '/api/sandbox/state') {
          const token = readHeader(headers, SANDBOX_TOKEN_HEADER);
          if (!token) return json(200, sandbox.meta());
          return json(200, await sandbox.getState(token));
        }

        if (sandbox && method === 'POST' && pathname === '/api/sandbox/session') {
          sandbox.checkReady();
          const current = now();
          const limited = rateLimited(sandboxRate, clientKey, current, 'sandbox');
          if (limited) return limited;
          const payload = readJsonBody(body);
          sandboxRate.set(clientKey, current + sandboxCooldownMs);
          const session = await sandbox.createSession({
            holderSecret: payload.holderSecret,
            lpSecret: payload.lpSecret,
          });
          return json(200, session);
        }

        if (sandbox && method === 'POST' && pathname.startsWith('/api/sandbox/step/')) {
          const name = pathname.slice('/api/sandbox/step/'.length);
          if (!sandbox.hasStep(name)) {
            return json(404, { error: `unknown sandbox step '${name}'` });
          }
          const token = readHeader(headers, SANDBOX_TOKEN_HEADER);
          const payload = readJsonBody(body);
          const result = await sandbox.runStep({
            token,
            name,
            holderSecret: payload.holderSecret,
            lpSecret: payload.lpSecret,
          });
          return json(200, result);
        }

        return null;
      } catch (error) {
        const status = error.statusCode ?? 500;
        if (status >= 500) onError?.(error);
        const details = error.details ?? null;
        const retryAfterMs = details?.retryAfterMs;
        const extraHeaders = {};
        if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
          extraHeaders['retry-after'] = String(Math.ceil(retryAfterMs / 1000));
        }
        return json(status, {
          error: error.message ?? String(error),
          details,
        }, extraHeaders);
      }
    },
  };
}
