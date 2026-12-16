// Vercel function entry point for the Unqueue demo API.
//
// `vercel.json` rewrites the public routes to this single function:
//   /api/state                -> /api/demo?__route=state
//   /api/scenario/:name       -> /api/demo?__route=scenario&__scenario=:name
//   /healthz                  -> /api/demo?__route=healthz
//   /api/sandbox/state        -> /api/demo?__route=sandbox-state
//   /api/sandbox/session      -> /api/demo?__route=sandbox-session
//   /api/sandbox/step/:step   -> /api/demo?__route=sandbox-step&__step=:step
//
// The function uses the committed public testnet config and the six
// DEMO_*_SECRET environment variables. Vercel's filesystem is read-only, so
// evidence is returned in the response only; it is not appended to the repo.

import publicTestnet from '../config/testnet.mjs';
import { createDemo } from '../web/demo-core.mjs';
import { createDemoApi, JSON_HEADERS } from '../web/demo-api.mjs';
import { createSandbox } from '../web/sandbox-core.mjs';

export function clientKey(headers) {
  return headers.get('x-real-ip')
    ?? headers.get('x-vercel-forwarded-for')
    ?? headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
}

export function routePath(url) {
  const route = url.searchParams.get('__route');
  if (route === 'state') return '/api/state';
  if (route === 'healthz') return '/healthz';
  if (route === 'scenario') return `/api/scenario/${url.searchParams.get('__scenario') ?? ''}`;
  if (route === 'sandbox-state') return '/api/sandbox/state';
  if (route === 'sandbox-session') return '/api/sandbox/session';
  if (route === 'sandbox-step') return `/api/sandbox/step/${url.searchParams.get('__step') ?? ''}`;
  // Also accept direct paths so `vercel dev` and future routing changes work.
  if (
    url.pathname === '/api/state'
    || url.pathname === '/healthz'
    || url.pathname === '/api/sandbox/state'
    || url.pathname === '/api/sandbox/session'
  ) {
    return url.pathname;
  }
  if (url.pathname.startsWith('/api/scenario/') || url.pathname.startsWith('/api/sandbox/step/')) {
    return url.pathname;
  }
  return null;
}

export function createVercelHandler({
  env = process.env,
  deployment = publicTestnet,
  deploymentName = deployment?.deployment ?? 'testnet',
  onError = console.error,
  sandbox: sandboxOverride = null,
} = {}) {
  const demo = createDemo({
    deployment,
    deploymentName,
    env,
    onEvidence: null,
  });
  const sandbox = sandboxOverride ?? createSandbox({ deployment, env });
  const api = createDemoApi({
    demo,
    sandbox,
    cooldownMs: Number(env.DEMO_SCENARIO_COOLDOWN_MS ?? 10_000),
    sandboxCooldownMs: Number(env.DEMO_SANDBOX_COOLDOWN_MS ?? 60_000),
    onError,
  });

  return {
    async fetch(request) {
      const url = new URL(request.url);
      const pathname = routePath(url);
      if (!pathname) {
        return new Response(JSON.stringify({ error: 'not found' }), {
          status: 404,
          headers: JSON_HEADERS,
        });
      }
      let body = null;
      if (request.method === 'POST') {
        try {
          body = await request.text();
        } catch {
          body = '';
        }
      }
      const result = await api.handle({
        method: request.method,
        pathname,
        clientKey: clientKey(request.headers),
        headers: request.headers,
        body,
      });
      if (!result) {
        return new Response(JSON.stringify({ error: 'not found' }), {
          status: 404,
          headers: JSON_HEADERS,
        });
      }
      return new Response(JSON.stringify(result.body), {
        status: result.status,
        headers: result.headers,
      });
    },
  };
}

export default createVercelHandler();
