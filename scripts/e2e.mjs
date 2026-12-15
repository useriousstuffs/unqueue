// Run the happy-path testnet lifecycle against deployments/testnet.json.
//
// This is deliberately CLI-based for the first scaffold so every submitted
// operation is visible in the terminal and in TESTNET-EVIDENCE.md. It exercises
// the real nested-auth paths: holder.request, LP.post_bid and holder.fill.
// Run `npm run setup` first.

import { appendFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const deploymentPath = path.join(root, 'deployments', `${deploymentName}.json`);
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const network = 'testnet';
const stellarBin = process.env.STELLAR_BIN ?? 'stellar';
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? 'Test SDF Network ; September 2015';
const horizonUrl = process.env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';

const deployment = JSON.parse(await readFile(deploymentPath, 'utf8'));
const { vault, book } = deployment.contracts;
const { rwa, usdc } = deployment.assets;
const { admin, agent, holder, lp } = deployment.accounts;
const identities = deployment.identities;
const records = [];

function run(...args) {
  const result = spawnSync(stellarBin, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      STELLAR_NETWORK: network,
      STELLAR_RPC_URL: deployment.rpcUrl,
      STELLAR_NETWORK_PASSPHRASE: networkPassphrase,
    },
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  if (output) console.log(output);
  if (result.error || result.status !== 0) throw result.error ?? new Error(output);
  return output;
}

function tx(label, contract, sourceIdentity, ...args) {
  const output = run(
    'contract', 'invoke', '--id', contract, '--source', sourceIdentity,
    '--network', network, '--rpc-url', deployment.rpcUrl, '--', ...args,
  );
  const hash = output.match(/\/tx\/([a-f0-9]{64})\b/i)?.[1]
    ?? output.match(/Signing transaction:\s*([a-f0-9]{64})\b/i)?.[1]
    ?? null;
  records.push({ label, hash });
  return output;
}

function view(contract, sourceIdentity, ...args) {
  return run(
    'contract', 'invoke', '--id', contract, '--source', sourceIdentity,
    '--network', network, '--rpc-url', deployment.rpcUrl, '--send=no', '--', ...args,
  );
}

function firstContractId(output, label) {
  const id = output.match(/\bC[A-Z2-7]{55}\b/)?.[0];
  if (!id) throw new Error(`could not parse ${label} from CLI output:\n${output}`);
  return id;
}

async function ledgerSeconds() {
  const response = await fetch(`${horizonUrl}/ledgers?order=desc&limit=1`);
  if (!response.ok) throw new Error(`Horizon latest-ledger request failed: ${response.status}`);
  const page = await response.json();
  const closedAt = page?._embedded?.records?.[0]?.closed_at;
  if (!closedAt) throw new Error('Horizon latest-ledger response had no closed_at');
  return Math.floor(new Date(closedAt).getTime() / 1000);
}

const now = await ledgerSeconds();
// Leave enough wall-clock time for RPC simulation and submission before the
// request. Soroban timestamps are whole seconds, and testnet submission can
// cross several ledgers.
const cutoff = now + 60;
const amount = '100000000'; // 10 whole RWA units at 7 decimals
const receiptAmount = '10000000'; // LP buys one whole RWA unit out of ten
const bidUsdc = '9000000'; // 9 USDC for 1 receipt unit at 90%
const epochId = Number(view(vault, identities.admin, 'next_epoch_id').match(/\d+/)?.[0]);
if (!Number.isSafeInteger(epochId)) throw new Error('could not read next epoch id');

tx('open epoch', vault, identities.agent, 'open_epoch', '--cut-off', String(cutoff), '--cap', amount);
tx('holder deposits RWA', vault, identities.holder, 'request', '--owner', holder, '--amount', amount);
const receipt = firstContractId(view(vault, identities.admin, 'receipt', '--id', String(epochId)), 'receipt address');
tx('register receipt', book, identities.admin, 'register_receipt', '--receipt', receipt);
const bidOutput = tx('LP posts 90% bid', book, identities.lp, 'post_bid', '--lp', lp, '--receipt', receipt, '--price-bps', '9000', '--usdc-cap', bidUsdc);
const bidId = Number(bidOutput.match(/(?:^|\n)(\d+)(?:\n|$)/)?.[1]);
if (!Number.isSafeInteger(bidId)) throw new Error('could not read bid id');
tx('holder fills bid', book, identities.holder, 'fill', '--holder', holder, '--bid-id', String(bidId), '--receipt-amount', receiptAmount, '--min-usdc-out', bidUsdc);

const remaining = cutoff - await ledgerSeconds();
if (remaining > 0) {
  console.log(`waiting ${remaining + 1}s for the epoch cutoff`);
  await new Promise((resolve) => setTimeout(resolve, (remaining + 1) * 1000));
}
// The testnet ledger timestamp can lag the local wall clock by a few seconds.
// Retry only the documented `EpochStillOpen` case instead of assuming one
// local second equals one Soroban ledger timestamp.
for (let attempt = 0; attempt < 24; attempt += 1) {
  try {
    tx('close epoch', vault, identities.admin, 'close_epoch', '--id', String(epochId));
    break;
  } catch (error) {
    if (!String(error).includes('Contract, #7') || attempt === 23) throw error;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}
const navTime = await ledgerSeconds();
tx('attest NAV 1.00', vault, identities.agent, 'attest_nav', '--value', '10000000', '--as-of', String(navTime));
tx('fund epoch with actual proceeds', vault, identities.agent, 'fund_epoch', '--id', String(epochId), '--amount', amount);
tx('holder claims', vault, identities.holder, 'claim', '--holder', holder, '--id', String(epochId));
tx('LP claims', vault, identities.lp, 'claim', '--holder', lp, '--id', String(epochId));

const lines = [
  `\n### E2E ${new Date().toISOString()}`,
  `- Vault: \`${vault}\`; book: \`${book}\`; receipt: \`${receipt}\``,
  ...records.map(({ label, hash }) => `- PASS ${label}${hash ? ` — tx \`${hash}\` (https://stellar.expert/explorer/testnet/tx/${hash})` : ''}`),
];
await appendFile(evidencePath, `${lines.join('\n')}\n`);
console.log('E2E lifecycle complete; evidence appended.');
