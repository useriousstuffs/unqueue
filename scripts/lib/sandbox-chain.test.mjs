import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import publicTestnet from '../../config/testnet.mjs';
import { SANDBOX_AMOUNTS, createStellarSandboxChain } from '../../web/sandbox-chain.mjs';

test('sandbox chain validates deployment metadata before touching the network', () => {
  assert.throws(
    () => createStellarSandboxChain({ deployment: { assets: {}, accounts: {} }, env: {} }),
    /contracts\.receiptWasm, contracts\.vaultWasm and contracts\.bookWasm/,
  );
  assert.throws(
    () => createStellarSandboxChain({
      deployment: {
        contracts: {
          receiptWasm: publicTestnet.contracts.receiptWasm,
          vaultWasm: publicTestnet.contracts.vaultWasm,
          bookWasm: publicTestnet.contracts.bookWasm,
        },
        assets: {},
        accounts: {},
      },
      env: {},
    }),
    /assets\.rwa\.sac and assets\.usdc\.sac/,
  );
  assert.throws(
    () => createStellarSandboxChain({
      deployment: {
        contracts: {
          receiptWasm: publicTestnet.contracts.receiptWasm,
          vaultWasm: publicTestnet.contracts.vaultWasm,
          bookWasm: publicTestnet.contracts.bookWasm,
        },
        assets: {
          rwa: { sac: publicTestnet.assets.rwa.sac },
          usdc: { sac: publicTestnet.assets.usdc.sac },
        },
        accounts: {},
      },
      env: {},
    }),
    /accounts\.admin, accounts\.agent and accounts\.redemption/,
  );
});

test('sandbox chain classifies missing, invalid, and valid secrets without exposing them', () => {
  const admin = Keypair.random();
  const agent = Keypair.random();
  const rwaIssuer = Keypair.random();
  const usdcIssuer = Keypair.random();
  const env = {
    DEMO_ADMIN_SECRET: admin.secret(),
    DEMO_AGENT_SECRET: 'not-a-secret',
    DEMO_RWA_ISSUER_SECRET: `  ${rwaIssuer.secret()}  `,
    DEMO_USDC_ISSUER_SECRET: usdcIssuer.secret(),
  };
  const chain = createStellarSandboxChain({ deployment: publicTestnet, env });

  assert.deepEqual(chain.secretStatus, {
    admin: 'valid',
    agent: 'invalid',
    rwaIssuer: 'valid',
    usdcIssuer: 'valid',
  });
  assert.equal(JSON.stringify(chain.secretStatus).includes(admin.secret()), false);
  assert.doesNotThrow(() => chain.checkSecrets(['admin', 'rwaIssuer', 'usdcIssuer']));
  assert.throws(() => chain.checkSecrets(['admin', 'agent']), /invalid DEMO_AGENT_SECRET for sandbox writes/);

  const empty = createStellarSandboxChain({ deployment: publicTestnet, env: {} });
  assert.deepEqual(empty.secretStatus, {
    admin: 'missing',
    agent: 'missing',
    rwaIssuer: 'missing',
    usdcIssuer: 'missing',
  });
  assert.throws(() => empty.checkSecrets(['rwaIssuer']), /missing DEMO_RWA_ISSUER_SECRET for sandbox writes/);
});

test('sandbox settlement amounts are fixed at 7-decimal testnet units', () => {
  const expected = {
    decimals: 7,
    holderRwaMint: 100_000_000n,
    deposit: 100_000_000n,
    bidPriceBps: 9_000,
    bidUsdcCap: 9_000_000n,
    fillReceiptAmount: 10_000_000n,
    fillMinUsdcOut: 9_000_000n,
    navValue: 10_000_000n,
    fundAmount: 100_000_000n,
    holderClaimUnits: 90_000_000n,
    lpClaimUnits: 10_000_000n,
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(SANDBOX_AMOUNTS[key], value, `unexpected SANDBOX_AMOUNTS.${key}`);
  }
  assert.equal(
    SANDBOX_AMOUNTS.fillMinUsdcOut + SANDBOX_AMOUNTS.holderClaimUnits * SANDBOX_AMOUNTS.navValue / 10_000_000n,
    99_000_000n,
  );
  assert.equal(
    BigInt(SANDBOX_AMOUNTS.lpUsdcMint) - SANDBOX_AMOUNTS.bidUsdcCap + SANDBOX_AMOUNTS.lpClaimUnits * SANDBOX_AMOUNTS.navValue / 10_000_000n,
    101_000_000n,
  );
});
