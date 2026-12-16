import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi, SANDBOX_TOKEN_HEADER } from '../../web/demo-api.mjs';
import { SandboxError } from '../../web/sandbox-core.mjs';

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

function fakeSandbox(overrides = {}) {
  const calls = [];
  const meta = {
    ready: true,
    secrets: { admin: 'valid', agent: 'valid', rwaIssuer: 'valid', usdcIssuer: 'valid' },
    steps: [{ name: 'open-epoch', title: 'Open epoch', signer: 'server' }],
    amounts: { expected: { holderUsdc: '99000000' } },
    cutoffSeconds: 45,
    ttlSeconds: 1800,
    explorer: 'https://stellar.expert/explorer/testnet',
  };
  const sandbox = {
    calls,
    metaValue: meta,
    meta: () => {
      calls.push(['meta']);
      return meta;
    },
    checkReady: () => {
      calls.push(['checkReady']);
    },
    hasStep: (name) => ['open-epoch', 'fill', 'close-epoch'].includes(name),
    createSession: async ({ holderSecret, lpSecret }) => {
      calls.push(['createSession', holderSecret, lpSecret]);
      return { token: 'signed.token', session: { holder: 'GHOLDER', lp: 'GLP' }, progress: { nextStep: 'open-epoch' } };
    },
    getState: async (token) => {
      calls.push(['getState', token]);
      return { session: { token }, progress: { nextStep: 'deposit' } };
    },
    runStep: async (input) => {
      calls.push(['runStep', input]);
      return { step: { name: input.name }, progress: { nextStep: 'register-receipt' } };
    },
    ...overrides,
  };
  return sandbox;
}

test('routes sandbox meta and token state through Headers and plain objects', async () => {
  const sandbox = fakeSandbox();
  const api = createDemoApi({ demo: fakeDemo(), sandbox, onError: () => {} });

  const meta = await api.handle({ method: 'GET', pathname: '/api/sandbox/state', clientKey: 'a' });
  assert.equal(meta.status, 200);
  assert.deepEqual(meta.body, sandbox.metaValue);
  assert.equal(meta.headers['cache-control'], 'no-store');
  assert.equal(sandbox.calls.filter(([name]) => name === 'meta').length, 1);
  assert.equal(sandbox.calls.some(([name]) => name === 'getState'), false);

  const viaHeaders = await api.handle({
    method: 'GET',
    pathname: '/api/sandbox/state',
    clientKey: 'a',
    headers: new Headers({ [SANDBOX_TOKEN_HEADER]: 'header-token' }),
  });
  assert.equal(viaHeaders.status, 200);
  assert.deepEqual(viaHeaders.body, { session: { token: 'header-token' }, progress: { nextStep: 'deposit' } });

  const viaPlainObject = await api.handle({
    method: 'GET',
    pathname: '/api/sandbox/state',
    clientKey: 'a',
    headers: { [SANDBOX_TOKEN_HEADER]: ['plain-token'] },
  });
  assert.equal(viaPlainObject.status, 200);
  assert.deepEqual(viaPlainObject.body, { session: { token: 'plain-token' }, progress: { nextStep: 'deposit' } });

  assert.deepEqual(sandbox.calls.filter(([name]) => name === 'getState').map((call) => call[1]), ['header-token', 'plain-token']);
  assert.equal(await api.handle({ method: 'POST', pathname: '/api/sandbox/state', clientKey: 'a' }), null);
  assert.equal(await api.handle({ method: 'GET', pathname: '/api/sandbox/session', clientKey: 'a' }), null);
  assert.equal(await api.handle({ method: 'GET', pathname: '/api/sandbox/step/fill', clientKey: 'a' }), null);
});

test('sandbox session creation checks readiness before cooldown and enforces its own limit', async () => {
  let clock = 20_000;
  const sandbox = fakeSandbox();
  const api = createDemoApi({
    demo: fakeDemo(),
    sandbox,
    sandboxCooldownMs: 60_000,
    now: () => clock,
    onError: () => {},
  });

  const created = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: JSON.stringify({ holderSecret: 'SHOLDER', lpSecret: 'SLP' }),
  });
  assert.equal(created.status, 200);
  assert.deepEqual(created.body, {
    token: 'signed.token',
    session: { holder: 'GHOLDER', lp: 'GLP' },
    progress: { nextStep: 'open-epoch' },
  });
  assert.deepEqual(sandbox.calls[0], ['checkReady']);
  assert.deepEqual(sandbox.calls[1], ['createSession', 'SHOLDER', 'SLP']);

  const limited = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: { holderSecret: 'SHOLDER', lpSecret: 'SLP' },
  });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.body, { error: 'sandbox rate limit reached', retryAfterMs: 60_000 });
  assert.equal(limited.headers['retry-after'], '60');
  assert.equal(sandbox.calls.filter(([name]) => name === 'createSession').length, 1);

  const otherClient = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'bob',
    body: { holderSecret: 'SHOLDER2', lpSecret: 'SLP2' },
  });
  assert.equal(otherClient.status, 200);
  assert.equal(sandbox.calls.filter(([name]) => name === 'createSession').length, 2);

  clock += 60_000;
  const afterCooldown = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: { holderSecret: 'SHOLDER3', lpSecret: 'SLP3' },
  });
  assert.equal(afterCooldown.status, 200);
  assert.equal(sandbox.calls.filter(([name]) => name === 'createSession').length, 3);
});

test('sandbox readiness failure returns details and does not consume cooldown', async () => {
  let ready = false;
  const errors = [];
  const sandbox = fakeSandbox({
    checkReady: () => {
      sandbox.calls.push(['checkReady']);
      if (!ready) {
        throw new SandboxError(500, 'missing DEMO_ADMIN_SECRET for sandbox writes', {
          secrets: { admin: 'missing', agent: 'missing', rwaIssuer: 'missing', usdcIssuer: 'missing' },
          missing: ['DEMO_ADMIN_SECRET', 'DEMO_AGENT_SECRET', 'DEMO_RWA_ISSUER_SECRET', 'DEMO_USDC_ISSUER_SECRET'],
        });
      }
    },
  });
  const api = createDemoApi({
    demo: fakeDemo(),
    sandbox,
    sandboxCooldownMs: 60_000,
    now: () => 1_000,
    onError: (error) => errors.push(error),
  });

  const blocked = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: { holderSecret: 'SHOLDER', lpSecret: 'SLP' },
  });
  assert.equal(blocked.status, 500);
  assert.equal(blocked.body.error, 'missing DEMO_ADMIN_SECRET for sandbox writes');
  assert.deepEqual(blocked.body.details.missing, [
    'DEMO_ADMIN_SECRET',
    'DEMO_AGENT_SECRET',
    'DEMO_RWA_ISSUER_SECRET',
    'DEMO_USDC_ISSUER_SECRET',
  ]);
  assert.equal(errors.length, 1);
  assert.equal(sandbox.calls.some(([name]) => name === 'createSession'), false);

  ready = true;
  const allowed = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: { holderSecret: 'SHOLDER', lpSecret: 'SLP' },
  });
  assert.equal(allowed.status, 200);
  assert.equal(sandbox.calls.filter(([name]) => name === 'createSession').length, 1);
});

test('sandbox session rejects malformed JSON bodies without consuming cooldown', async () => {
  const sandbox = fakeSandbox();
  const api = createDemoApi({
    demo: fakeDemo(),
    sandbox,
    sandboxCooldownMs: 60_000,
    now: () => 1_000,
    onError: () => {},
  });

  const malformed = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: '{not json',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { error: 'invalid JSON body', details: null });

  const arrayBody = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: '[]',
  });
  assert.equal(arrayBody.status, 400);
  assert.deepEqual(arrayBody.body, { error: 'JSON body must be an object', details: null });
  assert.equal(sandbox.calls.some(([name]) => name === 'createSession'), false);

  const empty = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/session',
    clientKey: 'alice',
    body: '',
  });
  assert.equal(empty.status, 200);
  assert.deepEqual(sandbox.calls.find(([name]) => name === 'createSession'), ['createSession', undefined, undefined]);
});

test('sandbox steps validate names, forward token and body, and map retry-after and workspace errors', async () => {
  const errors = [];
  let stepImpl = async (input) => {
    sandbox.calls.push(['runStep', input]);
    return { step: { name: input.name }, txs: [] };
  };
  const sandbox = fakeSandbox({ runStep: (input) => stepImpl(input) });
  const api = createDemoApi({ demo: fakeDemo(), sandbox, onError: (error) => errors.push(error) });

  const unknown = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/step/toString',
    clientKey: 'a',
    headers: { [SANDBOX_TOKEN_HEADER]: 'signed.token' },
    body: '{}',
  });
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: "unknown sandbox step 'toString'" });
  assert.equal(sandbox.calls.some(([name]) => name === 'runStep'), false);

  const ok = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/step/fill',
    clientKey: 'a',
    headers: { [SANDBOX_TOKEN_HEADER]: 'signed.token' },
    body: { holderSecret: 'SHOLDER' },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { step: { name: 'fill' }, txs: [] });
  assert.deepEqual(sandbox.calls.find(([name]) => name === 'runStep'), [
    'runStep',
    { token: 'signed.token', name: 'fill', holderSecret: 'SHOLDER', lpSecret: undefined },
  ]);

  stepImpl = async () => {
    throw new SandboxError(409, 'Close epoch is waiting for the epoch cutoff', {
      step: 'close-epoch',
      status: 'waiting',
      waitUntil: 123,
      retryAfterMs: 4_300,
    });
  };
  const waiting = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/step/close-epoch',
    clientKey: 'a',
    headers: { [SANDBOX_TOKEN_HEADER]: 'signed.token' },
    body: '{}',
  });
  assert.equal(waiting.status, 409);
  assert.equal(waiting.headers['retry-after'], '5');
  assert.deepEqual(waiting.body, {
    error: 'Close epoch is waiting for the epoch cutoff',
    details: { step: 'close-epoch', status: 'waiting', waitUntil: 123, retryAfterMs: 4_300 },
  });
  assert.equal(errors.length, 0);

  stepImpl = async () => {
    throw new SandboxError(422, 'Fill 1 receipt rejected on-chain: Slippage (#11)', {
      contract: 'book',
      code: 11,
      name: 'Slippage',
      message: 'Error(Contract, #11)',
      hash: 'abc123',
      explorer: 'https://stellar.expert/explorer/testnet/tx/abc123',
    });
  };
  const rejected = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/step/fill',
    clientKey: 'a',
    headers: new Headers({ [SANDBOX_TOKEN_HEADER]: 'signed.token' }),
    body: '{}',
  });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.error, 'Fill 1 receipt rejected on-chain: Slippage (#11)');
  assert.equal(rejected.body.details.name, 'Slippage');
  assert.equal(rejected.body.details.explorer, 'https://stellar.expert/explorer/testnet/tx/abc123');
  assert.equal(errors.length, 0);

  stepImpl = async () => {
    throw new SandboxError(410, 'sandbox session expired; start a new sandbox');
  };
  const expired = await api.handle({
    method: 'POST',
    pathname: '/api/sandbox/step/fill',
    clientKey: 'a',
    headers: { [SANDBOX_TOKEN_HEADER]: 'signed.token' },
    body: '{}',
  });
  assert.equal(expired.status, 410);
  assert.deepEqual(expired.body, { error: 'sandbox session expired; start a new sandbox', details: null });
  assert.equal(errors.length, 0);
});

test('sandbox routes are inert when the API is created without a sandbox', async () => {
  const api = createDemoApi({ demo: fakeDemo(), onError: () => {} });
  assert.equal(await api.handle({ method: 'GET', pathname: '/api/sandbox/state' }), null);
  assert.equal(await api.handle({ method: 'POST', pathname: '/api/sandbox/session', body: '{}' }), null);
  assert.equal(await api.handle({ method: 'POST', pathname: '/api/sandbox/step/fill', body: '{}' }), null);
});
