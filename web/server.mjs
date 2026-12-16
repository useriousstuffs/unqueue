// Unqueue's no-wallet testnet demo server.
//
// Public state reads work with only deployments/<name>.json. Scenario writes
// require the role secrets below; they are loaded from the environment only and
// are never written to disk or returned by the API:
//   DEMO_ADMIN_SECRET, DEMO_AGENT_SECRET, DEMO_HOLDER_SECRET,
//   DEMO_LP_SECRET, DEMO_RWA_ISSUER_SECRET, DEMO_USDC_ISSUER_SECRET
//
// Run: npm start

import { contract, Keypair, Networks } from '@stellar/stellar-sdk';
import { appendFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const deploymentPath = path.join(root, 'deployments', `${deploymentName}.json`);
const publicPath = path.join(root, 'web', 'public');
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const deployment = JSON.parse(await readFile(deploymentPath, 'utf8'));
const network = deployment.network ?? 'testnet';
const rpcUrl = process.env.STELLAR_RPC_URL ?? deployment.rpcUrl;
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;
const port = Number(process.env.PORT ?? 8080);
const explorer = 'https://stellar.expert/explorer/testnet';
const stateTimeoutMs = Number(process.env.DEMO_STATE_TIMEOUT_MS ?? 30_000);
const scenarioTimeoutMs = Number(process.env.DEMO_SCENARIO_TIMEOUT_MS ?? 180_000);
const scenarioCooldownMs = Number(process.env.DEMO_SCENARIO_COOLDOWN_MS ?? 10_000);
const scenarioRate = new Map();

const roleSecretNames = {
  admin: 'DEMO_ADMIN_SECRET',
  agent: 'DEMO_AGENT_SECRET',
  holder: 'DEMO_HOLDER_SECRET',
  lp: 'DEMO_LP_SECRET',
  rwaIssuer: 'DEMO_RWA_ISSUER_SECRET',
  usdcIssuer: 'DEMO_USDC_ISSUER_SECRET',
};

const roles = deployment.accounts;
const secrets = Object.fromEntries(Object.entries(roleSecretNames).map(([role, name]) => [
  role,
  process.env[name] ?? null,
]));
const keypairs = new Map();
for (const [role, secret] of Object.entries(secrets)) {
  if (secret) keypairs.set(role, Keypair.fromSecret(secret));
}

const vaultId = deployment.contracts.vault;
const bookId = deployment.contracts.book;
const rwaId = deployment.assets.rwa.sac;
const usdcId = deployment.assets.usdc.sac;
const clients = new Map();
const scenarioQueue = { promise: Promise.resolve() };
let lastRun = null;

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

function jsonSafe(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
}

function roleAddress(role) {
  return roles[role];
}

function requireKeypair(role) {
  const keypair = keypairs.get(role);
  if (!keypair) {
    throw new Error(`missing ${roleSecretNames[role]} for write scenarios`);
  }
  return keypair;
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
  const response = await fetch('https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1', {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Horizon request failed: ${response.status}`);
  const page = await response.json();
  return Math.floor(new Date(page._embedded.records[0].closed_at).getTime() / 1000);
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { statusCode: 504 })), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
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

async function runScenario(name) {
  const work = scenarios[name];
  if (!work) throw new Error(`unknown scenario '${name}'`);
  const run = { scenario: name, startedAt: new Date().toISOString(), steps: [] };
  await work(run);
  run.finishedAt = new Date().toISOString();
  const evidence = [
    `\n### Demo API ${run.finishedAt} — ${name}`,
    `- Vault: \`${vaultId}\`; book: \`${bookId}\``,
    ...run.steps.map((step) => {
      if (step.hash) return `- PASS ${step.label} — tx \`${step.hash}\` (${explorer}/tx/${step.hash})`;
      if (step.expectedFailure) return `- PASS ${step.label} — expected ${step.expectedFailure.name} (#${step.expectedFailure.code})`;
      return `- PASS ${step.label}`;
    }),
  ];
  await appendFile(evidencePath, `${evidence.join('\n')}\n`);
  lastRun = run;
  return run;
}

function serial(work) {
  const next = scenarioQueue.promise.then(work, work);
  scenarioQueue.promise = next.catch(() => {});
  return next;
}

async function state() {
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
    book: bookId,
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
    book: { contract: bookId, nextBidId, markets: books },
    lastRun,
    secretsConfigured: Object.fromEntries(Object.keys(roleSecretNames).map((role) => [role, Boolean(secrets[role])])),
  });
}

function json(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(jsonSafe(body)));
}

const staticTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

async function staticFile(response, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (relative.includes('..') || relative.includes('\\')) return false;
  try {
    const data = await readFile(path.join(publicPath, relative));
    const contentType = staticTypes[path.extname(relative).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, {
      'content-type': contentType,
      'x-content-type-options': 'nosniff',
      'cache-control': relative.startsWith('fonts/') ? 'public, max-age=86400' : 'no-cache',
    });
    response.end(data);
    return true;
  } catch {
    return false;
  }
}

const httpServer = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  try {
    if (request.method === 'GET' && url.pathname === '/healthz') {
      return json(response, 200, { ok: true, network, deployment: deploymentName });
    }
    if (request.method === 'GET' && url.pathname === '/api/state') {
      return json(response, 200, await withTimeout(state(), stateTimeoutMs, 'state request'));
    }
    if (request.method === 'POST' && url.pathname.startsWith('/api/scenario/')) {
      const name = url.pathname.slice('/api/scenario/'.length);
      if (!scenarios[name]) return json(response, 404, { error: `unknown scenario '${name}'` });
      const key = request.socket.remoteAddress ?? 'unknown';
      const retryAt = scenarioRate.get(key) ?? 0;
      if (retryAt > Date.now()) {
        response.setHeader('retry-after', Math.ceil((retryAt - Date.now()) / 1000));
        return json(response, 429, { error: 'scenario rate limit reached', retryAfterMs: retryAt - Date.now() });
      }
      scenarioRate.set(key, Date.now() + scenarioCooldownMs);
      const run = await withTimeout(serial(() => runScenario(name)), scenarioTimeoutMs, `${name} scenario`);
      return json(response, 200, run);
    }
    if (request.method === 'GET' && await staticFile(response, url.pathname)) return;
    json(response, 404, { error: 'not found' });
  } catch (error) {
    console.error(error);
    json(response, error.statusCode ?? 500, { error: error.message, details: error.details ?? null });
  }
});

httpServer.listen(port, () => {
  console.log(`Unqueue demo: http://localhost:${port}`);
  console.log(`Deployment: ${deploymentName}; write secrets configured: ${keypairs.size}/${Object.keys(roleSecretNames).length}`);
});
