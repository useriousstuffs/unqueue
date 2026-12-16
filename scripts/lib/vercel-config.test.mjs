import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import publicTestnet from '../../config/testnet.mjs';
import { ROLE_SECRET_NAMES } from '../../web/demo-core.mjs';
import { clientKey, createVercelHandler, routePath } from '../../api/demo.mjs';
import vercelHandler from '../../api/demo.mjs';

const readJson = async (relative) => JSON.parse(await readFile(new URL(relative, import.meta.url), 'utf8'));

test('vercel.json skips the build, serves web/public, and routes API paths to api/demo.mjs', async () => {
  const config = await readJson('../../vercel.json');
  assert.equal(config.framework, null);
  assert.equal(config.buildCommand, '');
  assert.equal(config.outputDirectory, 'web/public');
  assert.equal(config.fluid, true);
  assert.ok(config.functions['api/demo.mjs'].maxDuration > 180);
  assert.equal(config.functions['api/demo.mjs'].maxDuration, 200);

  const rewrites = Object.fromEntries(config.rewrites.map((rewrite) => [rewrite.source, rewrite.destination]));
  assert.equal(rewrites['/api/state'], '/api/demo?__route=state');
  assert.equal(rewrites['/api/scenario/:__scenario'], '/api/demo?__route=scenario&__scenario=:__scenario');
  assert.equal(rewrites['/healthz'], '/api/demo?__route=healthz');

  const headers = (source) => config.headers.find((entry) => entry.source === source)?.headers ?? [];
  assert.deepEqual(headers('/fonts/:path*'), [
    { key: 'Cache-Control', value: 'public, max-age=86400' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
  ]);
  assert.deepEqual(headers('/(.*)'), [{ key: 'X-Content-Type-Options', value: 'nosniff' }]);
  for (const route of ['/', '/index.html', '/app.js', '/styles.css', '/favicon.svg']) {
    assert.deepEqual(headers(route), [{ key: 'Cache-Control', value: 'no-cache' }]);
  }
});

test('committed testnet config is public-only and structurally valid', async () => {
  assert.equal(publicTestnet.network, 'testnet');
  assert.equal(publicTestnet.deployment, 'testnet');
  assert.equal(publicTestnet.rpcUrl, 'https://soroban-testnet.stellar.org');
  assert.equal(publicTestnet.identities, undefined);
  assert.equal(publicTestnet.transactions, undefined);

  const serialized = JSON.stringify(publicTestnet);
  assert.doesNotMatch(serialized, /"(identities|transactions|secret|secrets)"/i);
  assert.doesNotMatch(serialized, /"S[A-Z2-7]{55}"/);

  for (const account of Object.values(publicTestnet.accounts)) {
    assert.match(account, /^G[A-Z2-7]{55}$/);
  }
  assert.match(publicTestnet.contracts.vault, /^C[A-Z2-7]{55}$/);
  assert.match(publicTestnet.contracts.book, /^C[A-Z2-7]{55}$/);
  assert.match(publicTestnet.contracts.receiptWasm, /^[0-9a-f]{64}$/);
  assert.match(publicTestnet.assets.rwa.sac, /^C[A-Z2-7]{55}$/);
  assert.match(publicTestnet.assets.usdc.sac, /^C[A-Z2-7]{55}$/);

  assert.equal(publicTestnet.assets.rwa.code, 'UNQRWA');
  assert.equal(publicTestnet.assets.usdc.code, 'UNQUSD');
  assert.equal(publicTestnet.assets.rwa.issuer, publicTestnet.accounts.rwaIssuer);
  assert.equal(publicTestnet.assets.usdc.issuer, publicTestnet.accounts.usdcIssuer);
  assert.equal(publicTestnet.assets.rwa.asset, `${publicTestnet.assets.rwa.code}:${publicTestnet.assets.rwa.issuer}`);
  assert.equal(publicTestnet.assets.usdc.asset, `${publicTestnet.assets.usdc.code}:${publicTestnet.assets.usdc.issuer}`);
  assert.equal(publicTestnet.assets.rwa.decimals, 7);
  assert.equal(publicTestnet.assets.usdc.decimals, 7);
});

test('committed config matches local deployments/testnet.json when present', async (t) => {
  let local;
  try {
    local = await readJson('../../deployments/testnet.json');
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('deployments/testnet.json is not present (fresh clone)');
    throw error;
  }
  for (const key of ['network', 'rpcUrl', 'deployment', 'assets', 'contracts', 'accounts']) {
    assert.deepEqual(publicTestnet[key], local[key], `public config field ${key} drifted from local deployment`);
  }
});

test('Vercel route mapping handles rewrites, direct paths, and client keys', () => {
  assert.equal(routePath(new URL('https://demo.test/api/demo?__route=state')), '/api/state');
  assert.equal(routePath(new URL('https://demo.test/api/demo?__route=healthz')), '/healthz');
  assert.equal(
    routePath(new URL('https://demo.test/api/demo?__route=scenario&__scenario=normal&__scenario=normal')),
    '/api/scenario/normal',
  );
  assert.equal(routePath(new URL('https://demo.test/api/scenario/cap')), '/api/scenario/cap');
  assert.equal(routePath(new URL('https://demo.test/api/state')), '/api/state');
  assert.equal(routePath(new URL('https://demo.test/healthz')), '/healthz');
  assert.equal(routePath(new URL('https://demo.test/api/demo')), null);
  assert.equal(routePath(new URL('https://demo.test/')), null);

  assert.equal(clientKey(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.2' })), '203.0.113.9');
  assert.equal(
    clientKey(new Headers({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.9' })),
    '198.51.100.7',
  );
  assert.equal(clientKey(new Headers()), 'unknown');
});

test('Vercel handler serves health and fails fast on missing scenario secrets', async () => {
  assert.equal(typeof vercelHandler.fetch, 'function');
  const handler = createVercelHandler({ env: {}, onError: () => {} });

  const health = await handler.fetch(new Request('https://demo.test/api/demo?__route=healthz'));
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await health.json(), { ok: true, network: 'testnet', deployment: 'testnet' });

  const blocked = await handler.fetch(new Request('https://demo.test/api/demo?__route=scenario&__scenario=normal', {
    method: 'POST',
  }));
  assert.equal(blocked.status, 500);
  assert.deepEqual(await blocked.json(), {
    error: 'missing DEMO_AGENT_SECRET for write scenarios',
    details: null,
  });

  const missing = await handler.fetch(new Request('https://demo.test/api/demo'));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'not found' });

  const wrongMethod = await handler.fetch(new Request('https://demo.test/api/demo?__route=scenario&__scenario=normal'));
  assert.equal(wrongMethod.status, 404);
});

test('.env.example lists all six secrets with empty values', async () => {
  const text = await readFile(new URL('../../.env.example', import.meta.url), 'utf8');
  const entries = text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  assert.deepEqual(
    entries.map((line) => line.split('=')[0]),
    Object.values(ROLE_SECRET_NAMES),
  );
  for (const line of entries) assert.match(line, /^DEMO_[A-Z_]+=$/);
});

test('Node 24 is pinned consistently for Vercel, CI, and package metadata', async () => {
  const pkg = await readJson('../../package.json');
  const lock = await readJson('../../package-lock.json');
  const ci = await readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.equal(pkg.engines.node, '24.x');
  assert.equal(lock.packages[''].engines.node, '24.x');
  assert.match(ci, /node-version:\s*24\.x/);
});
