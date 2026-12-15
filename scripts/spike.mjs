// Verify the issuer-gated classic-asset sequence on Stellar Testnet.
//
// This intentionally uses the pinned Stellar CLI for the asset-control
// operations whose flags were verified in docs/VERIFIED-FACTS.md. It does not
// print or persist secret keys. The target contract must already exist because
// an arbitrary C-address cannot make the outgoing-transfer check meaningful.
//
// Required:
//   VAULT_CONTRACT_ID=C...       deployed vault that holds the test asset
//   FUNDING_EPOCH_ID=<u64>       closed epoch containing the test deposit
//   FUNDING_AGENT_IDENTITY=name  vault issuer-agent CLI identity
//   FUNDING_AMOUNT=<base units>   amount passed to vault.fund_epoch
// Optional:
//   ISSUER_IDENTITY, HOLDER_IDENTITY, ASSET_CODE, SAC_CONTRACT_ID, SPIKE_AMOUNT
//
// Example (PowerShell):
//   $env:VAULT_CONTRACT_ID = 'C...'
//   npm run spike

import { appendFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const network = 'testnet';
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const stellarBin = process.env.STELLAR_BIN ?? 'stellar';
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? 'Test SDF Network ; September 2015';
const rpcUrl = process.env.STELLAR_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const vault = process.env.VAULT_CONTRACT_ID;
const fundingEpoch = process.env.FUNDING_EPOCH_ID;
const fundingAgent = process.env.FUNDING_AGENT_IDENTITY;
const fundingAmount = process.env.FUNDING_AMOUNT;
const issuer = process.env.ISSUER_IDENTITY ?? 'unqueue-spike-issuer';
const holder = process.env.HOLDER_IDENTITY ?? 'unqueue-spike-holder';
const assetCode = process.env.ASSET_CODE ?? 'UNQSPK';
const amount = process.env.SPIKE_AMOUNT ?? '10';

if (!vault || !/^C[A-Z2-7]{55}$/.test(vault)) {
  throw new Error('VAULT_CONTRACT_ID must be an existing Stellar contract id (C...).');
}
if (!fundingEpoch || !fundingAgent || !fundingAmount) {
  throw new Error('FUNDING_EPOCH_ID, FUNDING_AGENT_IDENTITY and FUNDING_AMOUNT are required to verify the vault outgoing-transfer guard.');
}
if (!/^[A-Z0-9]{1,12}$/.test(assetCode)) {
  throw new Error('ASSET_CODE must contain 1-12 uppercase letters or digits.');
}

function stellar(...args) {
  const result = spawnSync(stellarBin, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      STELLAR_NETWORK: network,
      STELLAR_RPC_URL: rpcUrl,
      STELLAR_NETWORK_PASSPHRASE: networkPassphrase,
    },
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  if (result.error || result.status !== 0) throw result.error ?? new Error(output);
  return output;
}

function tryStellar(...args) {
  try {
    return { ok: true, output: stellar(...args) };
  } catch (error) {
    const stdout = error.stdout?.toString() ?? '';
    const stderr = error.stderr?.toString() ?? '';
    return { ok: false, output: `${stdout}\n${stderr}`.trim() };
  }
}

function ensureIdentity(identity) {
  if (tryStellar('keys', 'address', identity).ok) return stellar('keys', 'address', identity);
  stellar('keys', 'generate', identity, '--network', network, '--fund');
  return stellar('keys', 'address', identity);
}

function tx(...args) {
  return stellar('tx', 'new', ...args, '--network', network);
}

function invoke(contractId, source, ...args) {
  return stellar(
    'contract', 'invoke', '--id', contractId, '--source', source,
    '--network', network, '--rpc-url', rpcUrl, '--', ...args,
  );
}

function invokeView(contractId, source, ...args) {
  return stellar(
    'contract', 'invoke', '--id', contractId, '--source', source,
    '--network', network, '--rpc-url', rpcUrl, '--send=no', '--', ...args,
  );
}

function findHash(output) {
  return output.match(/\/tx\/([a-f0-9]{64})\b/i)?.[1]
    ?? output.match(/Signing transaction:\s*([a-f0-9]{64})\b/i)?.[1]
    ?? null;
}

function findContractId(output) {
  return output.match(/\bC[A-Z2-7]{55}\b/)?.[0] ?? null;
}

const records = [];
function record(label, output, ok = true) {
  const hash = findHash(output);
  records.push({ label, ok, hash });
  console.log(`${ok ? '✓' : '✗'} ${label}${hash ? ` (${hash})` : ''}`);
  if (!ok) console.log(output);
  return output;
}

const issuerAddress = ensureIdentity(issuer);
const holderAddress = ensureIdentity(holder);
const asset = `${assetCode}:${issuerAddress}`;

// Flags must be set before the SAC balance is created. This is the exact CLI
// flag sequence verified against stellar-cli 30.0.1.
record('set AUTH_REQUIRED + AUTH_REVOCABLE + AUTH_CLAWBACK_ENABLED', tx(
  'set-options', '--source-account', issuer,
  '--set-required', '--set-revocable', '--set-clawback-enabled',
));

let sac = process.env.SAC_CONTRACT_ID;
if (!sac) {
  const deployed = tryStellar('contract', 'asset', 'deploy', '--asset', asset, '--source', issuer, '--network', network);
  if (!deployed.ok) throw new Error(`SAC deployment failed:\n${deployed.output}`);
  sac = findContractId(deployed.output);
  if (!sac) throw new Error(`SAC deployment returned no C-address:\n${deployed.output}`);
}
console.log(`SAC: ${sac}`);

record('holder creates trustline', tx(
  'change-trust', '--line', asset, '--source-account', holder,
));
record('issuer authorizes holder trustline', tx(
  'set-trustline-flags', '--source-account', issuer,
  '--trustor', holderAddress, '--asset', asset, '--set-authorize',
));
record('issuer authorizes vault contract', invoke(sac, issuer, 'set_authorized', '--id', vault, '--authorize', 'true'));
record('read vault authorization=true', invokeView(sac, issuer, 'authorized', '--id', vault));

record('issuer mints holder balance', invoke(sac, issuer, 'mint', '--to', holderAddress, '--amount', amount));
record('holder transfers asset into vault', invoke(sac, holder, 'transfer', '--from', holderAddress, '--to', vault, '--amount', amount));
record('read vault balance', invokeView(sac, issuer, 'balance', '--id', vault));

record('issuer freezes vault authorization', invoke(sac, issuer, 'set_authorized', '--id', vault, '--authorize', 'false'));
record('read vault authorization=false', invokeView(sac, issuer, 'authorized', '--id', vault));

// A contract cannot sign a top-level CLI transaction. Instead, call the
// deployed vault's real funding entrypoint: it attempts the RWA transfer from
// the vault to its redemption account, so a frozen authorization must make the
// invocation fail before USDC is pulled. The epoch/NAV/amount are supplied by
// the setup script, not guessed here.
const frozenFunding = tryStellar(
  'contract', 'invoke', '--id', vault, '--source', fundingAgent,
  '--network', network, '--rpc-url', rpcUrl, '--',
  'fund_epoch', '--id', fundingEpoch, '--amount', fundingAmount,
);
record('frozen vault funding fails', frozenFunding.output, !frozenFunding.ok);
if (frozenFunding.ok) throw new Error('frozen vault funding unexpectedly succeeded');

record('issuer re-authorizes vault', invoke(sac, issuer, 'set_authorized', '--id', vault, '--authorize', 'true'));
record('issuer claws back vault balance', invoke(sac, issuer, 'clawback', '--from', vault, '--amount', amount));
record('read vault balance after clawback', invokeView(sac, issuer, 'balance', '--id', vault));

await mkdir(path.dirname(evidencePath), { recursive: true });
const date = new Date().toISOString();
const lines = [
  `\n### Spike ${date}`,
  `- Asset: \`${asset}\``,
  `- SAC: \`${sac}\``,
  `- Vault contract: \`${vault}\``,
  `- Issuer: \`${issuerAddress}\`; holder: \`${holderAddress}\``,
  ...records.map(({ label, ok, hash }) => `- ${ok ? 'PASS' : 'EXPECTED-FAIL'} ${label}${hash ? ` — tx \`${hash}\` (https://stellar.expert/explorer/testnet/tx/${hash})` : ''}`),
];
await appendFile(evidencePath, `${lines.join('\n')}\n`);
console.log(`Evidence appended to ${path.relative(root, evidencePath)}`);
