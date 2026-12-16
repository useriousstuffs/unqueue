// HTTP-agnostic dispatcher shared by the local server and the Vercel function.
//
// It returns `{ status, headers, body }` for a JSON API response, or `null`
// when the path is not an API route (the local server then tries static files).
// Scenario runs are serialized inside the engine and rate-limited per client
// key; on Vercel that key is the platform-provided client IP.

export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'access-control-allow-origin': '*',
});

export function createDemoApi({
  demo,
  cooldownMs = 10_000,
  now = Date.now,
  onError = console.error,
} = {}) {
  if (!demo) throw new Error('createDemoApi requires a demo engine');
  const scenarioRate = new Map();

  function json(status, body, headers = {}) {
    return { status, headers: { ...JSON_HEADERS, ...headers }, body };
  }

  return {
    async handle({ method, pathname, clientKey = 'unknown' }) {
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
          const retryAt = scenarioRate.get(clientKey) ?? 0;
          if (retryAt > current) {
            return json(429, {
              error: 'scenario rate limit reached',
              retryAfterMs: retryAt - current,
            }, {
              'retry-after': String(Math.ceil((retryAt - current) / 1000)),
            });
          }
          scenarioRate.set(clientKey, current + cooldownMs);
          const run = await demo.runScenario(name);
          return json(200, run);
        }
        return null;
      } catch (error) {
        onError?.(error);
        return json(error.statusCode ?? 500, {
          error: error.message ?? String(error),
          details: error.details ?? null,
        });
      }
    },
  };
}
