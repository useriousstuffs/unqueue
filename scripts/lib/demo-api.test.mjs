import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from '../../web/demo-api.mjs';

function fakeDemo(overrides = {}) {
  const runs = [];
  const blocked = new Set(['blocked']);
  const demo = {
    runs,
    health: () => ({ ok: true, network: 'testnet', deployment: 'testnet' }),
    state: async () => ({ network: 'testnet', lastRun: null }),
    hasScenario: (name) => name === 'normal' || blocked.has(name),
    checkScenario: (name) => {
      if (blocked.has(name)) throw new Error('missing DEMO_HOLDER_SECRET for write scenarios');
    },
    runScenario: async (name) => {
      runs.push(name);
      return { scenario: name, startedAt: '2026-12-16T00:00:00.000Z', steps: [] };
    },
    ...overrides,
  };
  return demo;
}

test('routes health and state with JSON headers', async () => {
  const api = createDemoApi({ demo: fakeDemo(), onError: () => {} });
  const health = await api.handle({ method: 'GET', pathname: '/healthz', clientKey: 'a' });
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ok: true, network: 'testnet', deployment: 'testnet' });
  assert.equal(health.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['access-control-allow-origin'], '*');

  const state = await api.handle({ method: 'GET', pathname: '/api/state', clientKey: 'a' });
  assert.equal(state.status, 200);
  assert.deepEqual(state.body, { network: 'testnet', lastRun: null });
});

test('runs a known scenario once per cooldown and returns 429 with retry-after', async () => {
  let clock = 1_000;
  const demo = fakeDemo();
  const api = createDemoApi({ demo, cooldownMs: 10_000, now: () => clock, onError: () => {} });

  const first = await api.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'alice' });
  assert.equal(first.status, 200);
  assert.equal(first.body.scenario, 'normal');
  assert.deepEqual(demo.runs, ['normal']);

  const limited = await api.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'alice' });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.body, { error: 'scenario rate limit reached', retryAfterMs: 10_000 });
  assert.equal(limited.headers['retry-after'], '10');
  assert.deepEqual(demo.runs, ['normal']);

  const otherClient = await api.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'bob' });
  assert.equal(otherClient.status, 200);
  assert.deepEqual(demo.runs, ['normal', 'normal']);

  clock += 10_000;
  const afterCooldown = await api.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'alice' });
  assert.equal(afterCooldown.status, 200);
  assert.deepEqual(demo.runs, ['normal', 'normal', 'normal']);
});

test('returns 404 for unknown scenarios and null for non-API routes', async () => {
  const demo = fakeDemo();
  const api = createDemoApi({ demo, onError: () => {} });
  const unknown = await api.handle({ method: 'POST', pathname: '/api/scenario/nope', clientKey: 'a' });
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: "unknown scenario 'nope'" });
  assert.deepEqual(demo.runs, []);

  const prototypeName = await api.handle({ method: 'POST', pathname: '/api/scenario/toString', clientKey: 'a' });
  assert.equal(prototypeName.status, 404);
  assert.deepEqual(prototypeName.body, { error: "unknown scenario 'toString'" });

  assert.equal(await api.handle({ method: 'GET', pathname: '/api/scenario/normal', clientKey: 'a' }), null);
  assert.equal(await api.handle({ method: 'POST', pathname: '/api/state', clientKey: 'a' }), null);
  assert.equal(await api.handle({ method: 'GET', pathname: '/', clientKey: 'a' }), null);
  assert.equal(await api.handle({ method: 'GET', pathname: '/favicon.svg', clientKey: 'a' }), null);
});

test('preflights missing role secrets without consuming the cooldown', async () => {
  const demo = fakeDemo();
  const api = createDemoApi({ demo, cooldownMs: 10_000, now: () => 5_000, onError: () => {} });

  const blocked = await api.handle({ method: 'POST', pathname: '/api/scenario/blocked', clientKey: 'alice' });
  assert.equal(blocked.status, 500);
  assert.deepEqual(blocked.body, {
    error: 'missing DEMO_HOLDER_SECRET for write scenarios',
    details: null,
  });
  assert.deepEqual(demo.runs, []);

  const normal = await api.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'alice' });
  assert.equal(normal.status, 200);
  assert.deepEqual(demo.runs, ['normal']);
});

test('preserves engine error status codes and details', async () => {
  const errors = [];
  const timeout = Object.assign(new Error('state request timed out after 1ms'), { statusCode: 504 });
  const demo = fakeDemo({
    state: async () => { throw timeout; },
  });
  const api = createDemoApi({ demo, onError: (error) => errors.push(error) });

  const result = await api.handle({ method: 'GET', pathname: '/api/state', clientKey: 'a' });
  assert.equal(result.status, 504);
  assert.deepEqual(result.body, { error: 'state request timed out after 1ms', details: null });
  assert.deepEqual(errors, [timeout]);

  const contractError = Object.assign(new Error('Close epoch: CapExceeded'), {
    details: { code: 11, name: 'CapExceeded', message: 'Contract, #11' },
  });
  const failedDemo = fakeDemo({
    checkScenario: () => {},
    runScenario: async () => { throw contractError; },
  });
  const failedApi = createDemoApi({ demo: failedDemo, onError: () => {} });
  const failed = await failedApi.handle({ method: 'POST', pathname: '/api/scenario/normal', clientKey: 'a' });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, {
    error: 'Close epoch: CapExceeded',
    details: { code: 11, name: 'CapExceeded', message: 'Contract, #11' },
  });
});
