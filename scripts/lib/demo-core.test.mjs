import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { Keypair } from '@stellar/stellar-sdk';
import os from 'node:os';
import path from 'node:path';
import publicTestnet from '../../config/testnet.mjs';
import {
  ROLE_SECRET_NAMES,
  SCENARIO_ROLES,
  createDemo,
  formatEvidence,
  jsonSafe,
  loadDeployment,
} from '../../web/demo-core.mjs';

function secretsFor(...roles) {
  return Object.fromEntries(roles.map((role) => [ROLE_SECRET_NAMES[role], Keypair.random().secret()]));
}

test('preflight reports missing role secrets in execution order', () => {
  const demo = createDemo({ deployment: publicTestnet, env: {} });
  assert.deepEqual(demo.secretsConfigured, {
    admin: false,
    agent: false,
    holder: false,
    lp: false,
    rwaIssuer: false,
    usdcIssuer: false,
  });
  assert.equal(demo.hasScenario('normal'), true);
  assert.equal(demo.hasScenario('book'), true);
  assert.equal(demo.hasScenario('toString'), false);
  assert.throws(() => demo.checkScenario('normal'), /^Error: missing DEMO_AGENT_SECRET for write scenarios$/);
  assert.throws(() => demo.checkScenario('cash'), /^Error: unknown scenario 'cash'$/);
  assert.equal(demo.health().ok, true);
});

test('preflight requires only the roles a scenario signs with', () => {
  const env = secretsFor('agent', 'holder', 'admin', 'lp');
  env.DEMO_USDC_ISSUER_SECRET = 'not-a-secret-key';
  const demo = createDemo({ deployment: publicTestnet, env });

  assert.doesNotThrow(() => demo.checkScenario('normal'));
  assert.doesNotThrow(() => demo.checkScenario('cap'));
  assert.doesNotThrow(() => demo.checkScenario('book'));
  assert.throws(() => demo.checkScenario('freeze'), /^Error: missing DEMO_RWA_ISSUER_SECRET for write scenarios$/);
  assert.throws(() => demo.checkScenario('clawback'), /^Error: missing DEMO_RWA_ISSUER_SECRET for write scenarios$/);
  assert.equal(demo.secretsConfigured.admin, true);
  assert.equal(demo.secretsConfigured.agent, true);
  assert.equal(demo.secretsConfigured.holder, true);
  assert.equal(demo.secretsConfigured.lp, true);
  assert.equal(demo.secretsConfigured.rwaIssuer, false);
  assert.equal(demo.secretsConfigured.usdcIssuer, false);

  assert.deepEqual(Object.keys(SCENARIO_ROLES), ['normal', 'freeze', 'clawback', 'cap', 'book']);
});

test('invalid and padded secrets are handled without crashing the engine', () => {
  const secret = Keypair.random().secret();
  const env = {
    ...secretsFor('admin', 'holder', 'lp'),
    DEMO_AGENT_SECRET: ` ${secret} `,
    DEMO_RWA_ISSUER_SECRET: 'SINVALID',
  };
  const demo = createDemo({ deployment: publicTestnet, env });
  assert.equal(demo.secretsConfigured.agent, true);
  assert.equal(demo.secretsConfigured.rwaIssuer, false);
  assert.doesNotThrow(() => demo.checkScenario('normal'));
  assert.throws(() => demo.checkScenario('freeze'), /^Error: invalid DEMO_RWA_ISSUER_SECRET for write scenarios$/);

  const invalidAgent = createDemo({
    deployment: publicTestnet,
    env: { ...env, DEMO_AGENT_SECRET: 'SINVALID' },
  });
  assert.equal(invalidAgent.secretsConfigured.agent, false);
  assert.throws(() => invalidAgent.checkScenario('cap'), /^Error: invalid DEMO_AGENT_SECRET for write scenarios$/);
});

test('engine rejects incomplete deployment configs', () => {
  assert.throws(() => createDemo({ deployment: {}, env: {} }), /contracts\.vault/);
  assert.throws(
    () => createDemo({ deployment: { ...publicTestnet, assets: {} }, env: {} }),
    /assets\.rwa\.sac/,
  );
  assert.throws(
    () => createDemo({ deployment: { ...publicTestnet, accounts: null }, env: {} }),
    /accounts/,
  );
});

test('evidence formatting matches the committed Demo API sections', () => {
  const hash = 'a'.repeat(64);
  const run = {
    scenario: 'freeze',
    finishedAt: '2026-12-16T12:00:00.000Z',
    steps: [
      { label: 'Open epoch', ok: true, hash },
      { label: 'Frozen request rejected', ok: true, expectedFailure: { name: 'RwaNotAuthorized', code: 14 } },
      { label: 'Read bid book', ok: true },
    ],
  };
  assert.equal(
    formatEvidence(run, { vaultId: 'CVAULT', bookId: 'CBOOK', explorer: 'https://stellar.expert/explorer/testnet' }),
    [
      '',
      '### Demo API 2026-12-16T12:00:00.000Z — freeze',
      '- Vault: `CVAULT`; book: `CBOOK`',
      `- PASS Open epoch — tx \`${hash}\` (https://stellar.expert/explorer/testnet/tx/${hash})`,
      '- PASS Frozen request rejected — expected RwaNotAuthorized (#14)',
      '- PASS Read bid book',
      '',
    ].join('\n'),
  );
});

test('jsonSafe converts bigints, bytes, and nested values', () => {
  assert.deepEqual(jsonSafe({
    amount: 12_300_000n,
    bytes: new Uint8Array([0, 15, 255]),
    nested: [{ id: 1n }],
    flag: true,
  }), {
    amount: '12300000',
    bytes: '000fff',
    nested: [{ id: '1' }],
    flag: true,
  });
});

test('loadDeployment prefers local metadata and falls back to committed testnet config', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unqueue-config-'));
  try {
    const fallback = await loadDeployment({ root: temp, deploymentName: 'testnet' });
    assert.deepEqual(fallback, publicTestnet);

    const deployments = path.join(temp, 'deployments');
    await mkdir(deployments, { recursive: true });
    const local = { ...publicTestnet, rpcUrl: 'https://local.example.invalid' };
    await writeFile(path.join(deployments, 'testnet.json'), JSON.stringify(local));
    const loaded = await loadDeployment({ root: temp, deploymentName: 'testnet' });
    assert.equal(loaded.rpcUrl, 'https://local.example.invalid');

    await assert.rejects(
      () => loadDeployment({ root: temp, deploymentName: 'missing' }),
      /deployment 'missing' not found.*committed testnet config/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
