// Verify the frozen testnet deployment, local Wasm, and public vault state.
// This is read-only: it fetches deployed Wasm and simulates view calls only.

import { contract, Networks } from '@stellar/stellar-sdk';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const deployment = JSON.parse(await readFile(path.join(root, 'deployments', `${deploymentName}.json`), 'utf8'));
const rpcUrl = process.env.STELLAR_RPC_URL ?? deployment.rpcUrl;
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;
const stellarBin = process.env.STELLAR_BIN ?? 'stellar';
const temp = await mkdtemp(path.join(os.tmpdir(), 'unqueue-demo-check-'));

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function fetchWasm(target, output, byHash = false) {
  const result = spawnSync(stellarBin, [
    'contract', 'fetch', byHash ? '--wasm-hash' : '--contract-id', target, '--rpc-url', rpcUrl,
    '--network-passphrase', networkPassphrase, '--out-file', output,
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) throw result.error ?? new Error(`${result.stdout}\n${result.stderr}`.trim());
}

async function checkWasm(label, target, localPath, byHash = false) {
  const remotePath = path.join(temp, `${label}.wasm`);
  fetchWasm(target, remotePath, byHash);
  const [local, remote] = await Promise.all([readFile(localPath), readFile(remotePath)]);
  const localHash = sha256(local);
  const remoteHash = sha256(remote);
  if (localHash !== remoteHash) throw new Error(`${label} Wasm mismatch: local ${localHash}, deployed ${remoteHash}`);
  console.log(`PASS ${label} Wasm ${remoteHash}`);
  return remoteHash;
}

async function view(client, method, args = {}) {
  const assembled = await client[method](args);
  const simulated = await assembled.simulate();
  if (simulated.simulation?.error) throw new Error(`${method} simulation failed: ${simulated.simulation.error}`);
  const result = simulated.result;
  if (result?.error) throw new Error(`${method} returned an error: ${result.error.message ?? result.error}`);
  return result;
}

try {
  const localReceipt = path.join(root, 'target', 'wasm32v1-none', 'release', 'epoch_receipt.wasm');
  const localVault = path.join(root, 'target', 'wasm32v1-none', 'release', 'redemption_vault.wasm');
  const localBook = path.join(root, 'target', 'wasm32v1-none', 'release', 'discount_book.wasm');
  const receiptHash = await checkWasm('receipt', deployment.contracts.receiptWasm, localReceipt, true);
  await checkWasm('vault', deployment.contracts.vault, localVault);
  await checkWasm('book', deployment.contracts.book, localBook);
  if (receiptHash !== deployment.contracts.receiptWasm) throw new Error(`receipt hash differs from deployment metadata: ${receiptHash}`);

  const options = {
    rpcUrl, networkPassphrase, publicKey: deployment.accounts.admin,
  };
  const vault = await contract.Client.from({ ...options, contractId: deployment.contracts.vault });
  const book = await contract.Client.from({ ...options, contractId: deployment.contracts.book });
  const config = await view(vault, 'config');
  const nextEpoch = await view(vault, 'next_epoch_id');
  const paused = await view(vault, 'paused');
  const bookUsdc = await view(book, 'usdc');
  const address = (value) => String(value);
  if (address(config.rwa) !== deployment.assets.rwa.sac) throw new Error('vault config RWA does not match deployment');
  if (address(config.usdc) !== deployment.assets.usdc.sac) throw new Error('vault config USDC does not match deployment');
  if (address(bookUsdc) !== deployment.assets.usdc.sac) throw new Error('book USDC does not match deployment');
  if (Number(nextEpoch) < 1 || paused !== false) throw new Error(`unexpected public state: next_epoch_id=${nextEpoch}, paused=${paused}`);
  console.log(`PASS state vault=${deployment.contracts.vault} next_epoch_id=${nextEpoch} paused=${paused}`);
  console.log('Demo check passed.');
} finally {
  await rm(temp, { recursive: true, force: true });
}
