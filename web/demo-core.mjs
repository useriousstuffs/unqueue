// Shared Unqueue demo engine.
//
// `web/server.mjs` (local Node server) and `api/demo.mjs` (Vercel function)
// both build the same engine from public deployment metadata plus the role
// secrets in the environment. Nothing here imports the HTTP layer, so the
// serverless adapter can reuse the exact scenario and state logic.
//
// Public state reads need no secrets. Scenario writes need the role keys they
// sign with; keys are read from the environment only and are never written to
// disk or returned by the API:
//   DEMO_ADMIN_SECRET, DEMO_AGENT_SECRET, DEMO_HOLDER_SECRET,
//   DEMO_LP_SECRET, DEMO_RWA_ISSUER_SECRET, DEMO_USDC_ISSUER_SECRET

import { contract, Keypair, Networks } from '@stellar/stellar-sdk';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import publicTestnet from '../config/testnet.mjs';

export const ROLE_SECRET_NAMES = Object.freeze({
  admin: 'DEMO_ADMIN_SECRET',
  agent: 'DEMO_AGENT_SECRET',
  holder: 'DEMO_HOLDER_SECRET',
  lp: 'DEMO_LP_SECRET',
  rwaIssuer: 'DEMO_RWA_ISSUER_SECRET',
  usdcIssuer: 'DEMO_USDC_ISSUER_SECRET',
});

// Roles each scenario signs with, in the order the run first needs them.
// usdcIssuer is not used by these runs (or by `npm run setup`, which signs with
// the Stellar CLI identity store), but stays in ROLE_SECRET_NAMES so all six demo
// role secrets are validated and reported in `secretsConfigured`.
export const SCENARIO_ROLES = Object.freeze({
  normal: Object.freeze(['agent', 'holder', 'admin', 'lp']),
  freeze: Object.freeze(['agent', 'rwaIssuer', 'holder']),
  clawback: Object.freeze(['agent', 'holder', 'rwaIssuer']),
  cap: Object.freeze(['agent', 'holder']),
  book: Object.freeze(['agent', 'holder', 'admin', 'lp']),
});

const vaultErrors = {
  1: 'InvalidConfig', 2: 'InvalidAmount', 3: 'InvalidCutOff', 4: 'InvalidCap',
  5: 'EpochNotFound', 6: 'EpochNotOpen', 7: 'EpochStillOpen', 8: 'EpochNotClosed',
  9: 'EpochNotFunded', 10: 'CutOffPassed', 11: 'CapExceeded', 12: 'Paused',
  13: 'RwaShortfall', 14: 'RwaNotAuthorized', 15: 'NavMissing', 16: 'NavStale',
  17: 'NavNotAdvancing', 18: 'NavInFuture', 19: 'NavNotPositive', 20: 'NavDecrease',
  21: 'NavStepTooLarge', 22: 'PayoutBelowFloor', 23: 'NothingToClaim',
  24: 'TransferMismatch', 25: 'Overflow', 26: 'ReceiptsOutstanding',
};
const bookErrors = {
  1: 'InvalidConfig', 2: 'InvalidPrice', 3: 'InvalidAmount', 4: 'NotRegistered',
  5: 'AlreadyRegistered', 6: 'BidNotFound', 7: 'BidNotActive', 8: 'NotBidOwner',
  9: 'ZeroOutput', 10: 'ExceedsCap', 11: 'Slippage', 12: 'TransferMismatch',
  13: 'Overflow',
};

export function jsonSafe(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
}

export function formatEvidence(run, { vaultId, bookId, explorer }) {
  const evidence = [
    `\n### Demo API ${run.finishedAt} — ${run.scenario}`,
    `- Vault: \`${vaultId}\`; book: \`${bookId}\``,
    ...run.steps.map((step) => {
      if (step.hash) return `- PASS ${step.label} — tx \`${step.hash}\` (${explorer}/tx/${step.hash})`;
      if (step.expectedFailure) return `- PASS ${step.label} — expected ${step.expectedFailure.name} (#${step.expectedFailure.code})`;
      return `- PASS ${step.label}`;
    }),
  ];
  return `${evidence.join('\n')}\n`;
}

export async function loadDeployment({ root, deploymentName = 'testnet' } = {}) {
  const deploymentPath = path.join(root, 'deployments', `${deploymentName}.json`);
  try {
    return JSON.parse(await readFile(deploymentPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (deploymentName === publicTestnet.deployment) return publicTestnet;
    throw new Error(`deployment '${deploymentName}' not found at ${deploymentPath}; add the file or use the committed testnet config`);
  }
}

function errorDetails(error) {
  const message = String(error?.message ?? error);
  const code = message.match(/Contract, #(\d+)/)?.[1] ?? null;
  const number = code ? Number(code) : null;
  return {
    code: number,
    name: number ? (vaultErrors[number] ?? bookErrors[number] ?? 'ContractError') : 'TransactionError',
    message: message.slice(0, 500),
  };
}

function txHash(sent) {
  return sent.getTransactionResponse?.txHash
    ?? sent.getTransactionResponse?.hash
    ?? sent.txHash
    ?? null;
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { statusCode: 504 })), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createDemo({
  deployment,
  deploymentName = deployment?.deployment ?? 'testnet',
  env = process.env,
  onEvidence = null,
  fetchImpl = fetch,
  stateTimeoutMs = Number(env.DEMO_STATE_TIMEOUT_MS ?? 30_000),
  scenarioTimeoutMs = Number(env.DEMO_SCENARIO_TIMEOUT_MS ?? 180_000),
} = {}) {
  if (!deployment?.contracts?.vault || !deployment?.contracts?.book) {
    throw new Error('deployment config must include contracts.vault and contracts.book');
  }
  if (!deployment?.assets?.rwa?.sac || !deployment?.assets?.usdc?.sac) {
    throw new Error('deployment config must include assets.rwa.sac and assets.usdc.sac');
  }
  if (!deployment?.accounts) throw new Error('deployment config must include accounts');

  const network = deployment.network ?? 'testnet';
  const rpcUrl = env.STELLAR_RPC_URL ?? deployment.rpcUrl;
  const networkPassphrase = env.STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;
  const explorer = 'https://stellar.expert/explorer/testnet';
  const vaultId = deployment.contracts.vault;
  const bookId = deployment.contracts.book;
  const rwaId = deployment.assets.rwa.sac;
  const usdcId = deployment.assets.usdc.sac;
  const roles = deployment.accounts;

  const secretStatus = {};
  const keypairs = new Map();
  for (const [role, name] of Object.entries(ROLE_SECRET_NAMES)) {
    const value = String(env[name] ?? '').trim();
    if (!value) {
      secretStatus[role] = 'missing';
      continue;
    }
    try {
      keypairs.set(role, Keypair.fromSecret(value));
      secretStatus[role] = 'valid';
    } catch {
      secretStatus[role] = 'invalid';
    }
  }
  const secretsConfigured = Object.fromEntries(
    Object.keys(ROLE_SECRET_NAMES).map((role) => [role, secretStatus[role] === 'valid']),
  );

  const clients = new Map();
  const scenarioQueue = { promise: Promise.resolve() };
  let lastRun = null;

  function roleAddress(role) {
    return roles[role];
  }

  function secretError(role) {
    if (secretStatus[role] === 'missing') {
      return new Error(`missing ${ROLE_SECRET_NAMES[role]} for write scenarios`);
    }
    if (secretStatus[role] === 'invalid') {
      return new Error(`invalid ${ROLE_SECRET_NAMES[role]} for write scenarios`);
    }
    return null;
  }

  function requireKeypair(role) {
    const error = secretError(role);
    if (error) throw error;
    return keypairs.get(role);
  }

  async function client(role, contractId) {
    const keypair = keypairs.get(role);
    const cacheKey = `${role}:${contractId}`;
    if (!clients.has(cacheKey)) {
      const options = {
        rpcUrl,
        networkPassphrase,
        publicKey: keypair?.publicKey() ?? roleAddress(role),
        ...(keypair ? contract.basicNodeSigner(keypair, networkPassphrase) : {}),
        contractId,
      };
      clients.set(cacheKey, contract.Client.from(options));
    }
    return clients.get(cacheKey);
  }

  async function readCall(role, contractId, method, args = {}) {
    const assembled = await (await client(role, contractId))[method](args);
    return (await assembled.simulate()).result;
  }

  async function sendStep(run, label, role, contractId, method, args) {
    requireKeypair(role);
    let assembled;
    try {
      assembled = await (await client(role, contractId))[method](args);
      if (assembled.simulation?.error) {
        const details = errorDetails({ message: assembled.simulation.error });
        throw Object.assign(new Error(`${details.name}: ${details.message}`), { details });
      }
      const sent = await assembled.signAndSend();
      const hash = txHash(sent);
      const step = { label, ok: true, hash, explorer: hash ? `${explorer}/tx/${hash}` : null };
      run.steps.push(step);
      return jsonSafe(sent.result);
    } catch (error) {
      const simulationError = assembled?.simulation?.error;
      const details = errorDetails({ message: `${error.message ?? error}\n${simulationError ?? ''}` });
      run.steps.push({ label, ok: false, error: details });
      throw Object.assign(new Error(`${label}: ${details.name} — ${details.message}`), { details });
    }
  }

  async function expectedFailure(run, label, role, contractId, method, args, expectedCode) {
    requireKeypair(role);
    try {
      const assembled = await (await client(role, contractId))[method](args);
      const simulated = await assembled.simulate();
      if (simulated.simulation?.error) {
        const details = errorDetails({ message: simulated.simulation.error });
        if (details.code !== expectedCode) {
          throw new Error(`${label}: expected Contract #${expectedCode}, got ${details.name}`);
        }
        run.steps.push({ label, ok: true, expectedFailure: details });
        return details;
      }
    } catch (error) {
      const details = errorDetails(error);
      if (details.code !== expectedCode) {
        throw new Error(`${label}: expected Contract #${expectedCode}, got ${details.name}`);
      }
      run.steps.push({ label, ok: true, expectedFailure: details });
      return details;
    }
    throw new Error(`${label}: unexpectedly succeeded`);
  }

  async function ledgerSeconds() {
    const response = await fetchImpl('https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1', {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Horizon request failed: ${response.status}`);
    const page = await response.json();
    return Math.floor(new Date(page._embedded.records[0].closed_at).getTime() / 1000);
  }

  async function waitUntil(timestamp) {
    for (;;) {
      const now = await ledgerSeconds();
      if (now >= timestamp) return;
      await new Promise((resolve) => setTimeout(resolve, Math.min(5000, (timestamp - now) * 1000)));
    }
  }

  async function openEpoch(run, cap = 100_000_000n, wait = 60) {
    const id = BigInt(await readCall('admin', vaultId, 'next_epoch_id'));
    const cutOff = BigInt((await ledgerSeconds()) + wait);
    await sendStep(run, 'Open epoch', 'agent', vaultId, 'open_epoch', { cut_off: cutOff, cap });
    return { id, cutOff };
  }

  async function closeEpoch(run, id, cutOff) {
    await waitUntil(Number(cutOff));
    for (;;) {
      try {
        return await sendStep(run, 'Close epoch', 'admin', vaultId, 'close_epoch', { id });
      } catch (error) {
        if (error.details?.code !== 7) throw error;
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  async function normal(run) {
    const epoch = await openEpoch(run);
    const amount = 100_000_000n;
    const receipt = await readCall('admin', vaultId, 'receipt', { id: epoch.id });
    await sendStep(run, 'Holder deposits RWA', 'holder', vaultId, 'request', { owner: roleAddress('holder'), amount });
    await sendStep(run, 'Register receipt', 'admin', bookId, 'register_receipt', { receipt });
    const bidId = await sendStep(run, 'LP posts 90% bid', 'lp', bookId, 'post_bid', {
      lp: roleAddress('lp'), receipt, price_bps: 9000, usdc_cap: 9_000_000n,
    });
    await sendStep(run, 'Holder fills bid', 'holder', bookId, 'fill', {
      holder: roleAddress('holder'), bid_id: bidId, receipt_amount: 10_000_000n, min_usdc_out: 9_000_000n,
    });
    await closeEpoch(run, epoch.id, epoch.cutOff);
    await sendStep(run, 'Attest NAV', 'agent', vaultId, 'attest_nav', {
      value: 10_000_000n, as_of: BigInt(await ledgerSeconds()),
    });
    await sendStep(run, 'Fund epoch', 'agent', vaultId, 'fund_epoch', { id: epoch.id, amount });
    await sendStep(run, 'Holder claims', 'holder', vaultId, 'claim', { holder: roleAddress('holder'), id: epoch.id });
    await sendStep(run, 'LP claims', 'lp', vaultId, 'claim', { holder: roleAddress('lp'), id: epoch.id });
  }

  async function freeze(run) {
    const epoch = await openEpoch(run, 10_000_000n, 30);
    await sendStep(run, 'Freeze vault authorization', 'rwaIssuer', rwaId, 'set_authorized', { id: vaultId, authorize: false });
    await expectedFailure(run, 'Frozen request rejected', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 1_000_000n,
    }, 14);
    await sendStep(run, 'Restore vault authorization', 'rwaIssuer', rwaId, 'set_authorized', { id: vaultId, authorize: true });
    await sendStep(run, 'Request after re-authorization', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 1_000_000n,
    });
    await closeEpoch(run, epoch.id, epoch.cutOff);
  }

  async function clawback(run) {
    const epoch = await openEpoch(run, 10_000_000n, 30);
    const amount = 1_000_000n;
    await sendStep(run, 'Holder deposits before clawback', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount,
    });
    await sendStep(run, 'Issuer claws back vault RWA', 'rwaIssuer', rwaId, 'clawback', { from: vaultId, amount });
    await expectedFailure(run, 'Shortfall request rejected', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 1n,
    }, 13);
    await sendStep(run, 'Issuer restores clawed-back RWA', 'rwaIssuer', rwaId, 'mint', {
      to: roleAddress('holder'), amount,
    });
    await sendStep(run, 'Holder restores vault balance', 'holder', rwaId, 'transfer', {
      from: roleAddress('holder'), to: vaultId, amount,
    });
    await closeEpoch(run, epoch.id, epoch.cutOff);
  }

  async function cap(run) {
    const epoch = await openEpoch(run, 10_000_000n, 30);
    await sendStep(run, 'Request to cap', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 10_000_000n,
    });
    await expectedFailure(run, 'Cap overflow rejected', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 1n,
    }, 11);
    await closeEpoch(run, epoch.id, epoch.cutOff);
  }

  async function bookScenario(run) {
    const epoch = await openEpoch(run, 10_000_000n, 30);
    const receipt = await readCall('admin', vaultId, 'receipt', { id: epoch.id });
    await sendStep(run, 'Holder deposits book inventory', 'holder', vaultId, 'request', {
      owner: roleAddress('holder'), amount: 10_000_000n,
    });
    await sendStep(run, 'Register book receipt', 'admin', bookId, 'register_receipt', { receipt });
    await sendStep(run, 'LP escrows book bid', 'lp', bookId, 'post_bid', {
      lp: roleAddress('lp'), receipt, price_bps: 9000, usdc_cap: 9_000_000n,
    });
    const bids = await readCall('admin', bookId, 'bids', { receipt, offset: 0, limit: 20 });
    run.steps.push({ label: 'Read bid book', ok: true, data: jsonSafe(bids) });
    await closeEpoch(run, epoch.id, epoch.cutOff);
  }

  const scenarios = { normal, freeze, clawback, cap, book: bookScenario };

  function hasScenario(name) {
    return Object.hasOwn(scenarios, name);
  }

  function checkScenario(name) {
    if (!hasScenario(name)) throw new Error(`unknown scenario '${name}'`);
    for (const role of SCENARIO_ROLES[name]) {
      const error = secretError(role);
      if (error) throw error;
    }
  }

  async function executeScenario(name) {
    if (!hasScenario(name)) throw new Error(`unknown scenario '${name}'`);
    checkScenario(name);
    const run = { scenario: name, startedAt: new Date().toISOString(), steps: [] };
    await scenarios[name](run);
    run.finishedAt = new Date().toISOString();
    if (onEvidence) {
      await onEvidence(formatEvidence(run, { vaultId, bookId, explorer }));
    }
    lastRun = run;
    return run;
  }

  function serial(work) {
    const next = scenarioQueue.promise.then(work, work);
    scenarioQueue.promise = next.catch(() => {});
    return next;
  }

  function runScenario(name) {
    return withTimeout(serial(() => executeScenario(name)), scenarioTimeoutMs, `${name} scenario`);
  }

  async function readState() {
    const [config, nextEpochId, openEpochId, nav, rwaBalance, usdcBalance, paused, nextBidId] = await Promise.all([
      readCall('admin', vaultId, 'config'),
      readCall('admin', vaultId, 'next_epoch_id'),
      readCall('admin', vaultId, 'open_epoch_id'),
      readCall('admin', vaultId, 'nav'),
      readCall('admin', vaultId, 'rwa_balance'),
      readCall('admin', vaultId, 'usdc_balance'),
      readCall('admin', vaultId, 'paused'),
      readCall('admin', bookId, 'next_bid_id'),
    ]);
    const next = Number(nextEpochId);
    const firstEpoch = Math.max(1, next - 10);
    const epochs = (await Promise.all(Array.from(
      { length: Math.max(0, next - firstEpoch) },
      (_, index) => readCall('admin', vaultId, 'epoch', { id: BigInt(firstEpoch + index) }).catch(() => null),
    ))).filter(Boolean);
    const receipts = epochs.map((epoch) => epoch.receipt);
    const books = (await Promise.all(receipts.slice(-5).map(async (receipt) => {
      try { return { receipt, bids: await readCall('admin', bookId, 'bids', { receipt, offset: 0, limit: 20 }) }; }
      catch { return null; }
    }))).filter(Boolean);
    const token = async (contractId, id) => readCall('admin', contractId, 'balance', { id });
    const [holderRwa, holderUsdc, lpUsdc] = await Promise.all([
      token(rwaId, roleAddress('holder')),
      token(usdcId, roleAddress('holder')),
      token(usdcId, roleAddress('lp')),
    ]);
    return jsonSafe({
      network,
      vault: vaultId,
      book: { contract: bookId, nextBidId, markets: books },
      assets: deployment.assets,
      config,
      nextEpochId,
      openEpochId,
      paused,
      nav,
      balances: {
        vaultRwa: rwaBalance,
        vaultUsdc: usdcBalance,
        holderRwa,
        holderUsdc,
        lpUsdc,
      },
      epochs,
      lastRun,
      secretsConfigured,
    });
  }

  function state() {
    return withTimeout(readState(), stateTimeoutMs, 'state request');
  }

  function health() {
    return { ok: true, network, deployment: deploymentName };
  }

  return {
    deployment,
    deploymentName,
    network,
    hasScenario,
    checkScenario,
    runScenario,
    state,
    health,
    secretsConfigured,
    secretStatus,
  };
}
