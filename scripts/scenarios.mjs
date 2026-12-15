// Run the Day-8 adversarial scenarios against deployments/testnet.json.
//
// Scenarios are deliberately CLI-driven and use the deployed mock assets:
// pause semantics, stale NAV, RWA shortfall after clawback, frozen-vault
// funding rejection, zero-unit settlement, and independent second-epoch
// receipts. Expected contract failures are asserted by their stable error code.
// Run `npm run scenarios` after `npm run setup` and `npm run e2e`.

import { appendFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const deploymentPath = path.join(root, 'deployments', `${deploymentName}.json`);
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const deployment = JSON.parse(await readFile(deploymentPath, 'utf8'));
const network = deployment.network ?? 'testnet';
const rpcUrl = deployment.rpcUrl ?? 'https://soroban-testnet.stellar.org';
const horizonUrl = process.env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
const stellarBin = process.env.STELLAR_BIN ?? 'stellar';
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE
  ?? 'Test SDF Network ; September 2015';
const waitSeconds = Number(process.env.SCENARIO_WAIT_SECONDS ?? 30);

const { vault, book } = deployment.contracts;
const { rwa, usdc } = deployment.assets;
const { admin, agent, holder, redemption } = deployment.accounts;
const identities = deployment.identities;
const holderIdentity = process.env.SCENARIO_HOLDER_IDENTITY ?? identities.holder;
const holderAddress = holderIdentity === identities.holder
  ? holder
  : process.env.SCENARIO_HOLDER_ADDRESS;

if (!holderAddress) {
  throw new Error('SCENARIO_HOLDER_ADDRESS is required when SCENARIO_HOLDER_IDENTITY is custom');
}

const records = [];

function invokeArgs(contract, source, args, send = true) {
  return [
    'contract', 'invoke', '--id', contract, '--source', source,
    '--network', network, '--rpc-url', rpcUrl,
    ...(send ? [] : ['--send=no']), '--', ...args,
  ];
}

function run(...args) {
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
  if (result.error || result.status !== 0) {
    const error = result.error ?? new Error(output);
    error.output = output;
    throw error;
  }
  return output;
}

function tryRun(...args) {
  try {
    return { ok: true, output: run(...args) };
  } catch (error) {
    return { ok: false, output: error.output ?? String(error) };
  }
}

function txHash(output) {
  return output.match(/\/tx\/([a-f0-9]{64})\b/i)?.[1]
    ?? output.match(/Signing transaction:\s*([a-f0-9]{64})\b/i)?.[1]
    ?? null;
}

function errorCode(output) {
  return output.match(/Contract, #(\d+)/)?.[1] ?? null;
}

function record(label, output, ok = true) {
  const hash = txHash(output);
  const code = ok ? null : errorCode(output);
  records.push({ label, ok, hash, code });
  console.log(`${ok ? '✓' : '✗'} ${label}${hash ? ` (${hash})` : code ? ` (Contract #${code})` : ''}`);
  if (!ok) console.log(output);
  return output;
}

function invoke(label, contract, source, ...args) {
  const output = run(...invokeArgs(contract, source, args));
  return record(label, output);
}

function view(contract, source, ...args) {
  return run(...invokeArgs(contract, source, args, false));
}

function expectedFailure(label, contract, source, expectedCode, ...args) {
  const result = tryRun(...invokeArgs(contract, source, args));
  if (result.ok) throw new Error(`${label} unexpectedly succeeded`);
  const actualCode = errorCode(result.output);
  if (actualCode !== String(expectedCode)) {
    throw new Error(`${label} returned Contract #${actualCode ?? 'unknown'}, expected #${expectedCode}\n${result.output}`);
  }
  records.push({ label, ok: true, hash: null, code: actualCode, expectedFailure: true });
  console.log(`✓ ${label} (expected Contract #${actualCode})`);
  return result.output;
}

function jsonView(contract, source, ...args) {
  const output = view(contract, source, ...args);
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(`expected JSON view for ${args[0]}:\n${output}`);
  return JSON.parse(output.slice(start, end + 1));
}

function integerView(contract, source, ...args) {
  const output = view(contract, source, ...args);
  const match = output.match(/-?\d+/);
  if (!match) throw new Error(`expected integer view for ${args[0]}:\n${output}`);
  return BigInt(match[0]);
}

async function ledgerSeconds() {
  const response = await fetch(`${horizonUrl}/ledgers?order=desc&limit=1`);
  if (!response.ok) throw new Error(`Horizon latest-ledger request failed: ${response.status}`);
  const page = await response.json();
  const closedAt = page?._embedded?.records?.[0]?.closed_at;
  if (!closedAt) throw new Error('Horizon latest-ledger response had no closed_at');
  return Math.floor(new Date(closedAt).getTime() / 1000);
}

async function sleep(seconds) {
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

async function closeAfterCutoff(id, label) {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const result = tryRun(...invokeArgs(vault, identities.admin, ['close_epoch', '--id', String(id)]));
    if (result.ok) {
      record(label, result.output);
      return;
    }
    if (errorCode(result.output) !== '7' || attempt === 23) {
      throw new Error(`${label} failed:\n${result.output}`);
    }
    await sleep(5);
  }
}

function nextEpochId() {
  return Number(integerView(vault, identities.admin, 'next_epoch_id'));
}

async function openEpoch(label, cap = '10000000') {
  const id = nextEpochId();
  const cutoff = (await ledgerSeconds()) + waitSeconds;
  invoke(label, vault, identities.agent, 'open_epoch', '--cut-off', String(cutoff), '--cap', cap);
  return { id, cutoff };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Find an existing non-empty Closed epoch for rejection scenarios. The normal
// e2e leaves one available before all claims settle, and reruns remain safe.
const nextId = nextEpochId();
let closedEpoch = null;
for (let id = nextId - 1; id >= 1; id -= 1) {
  const epoch = jsonView(vault, identities.admin, 'epoch', '--id', String(id));
  if (epoch.status === 1 && BigInt(epoch.total_units) > 0n) {
    closedEpoch = epoch;
    break;
  }
}
if (!closedEpoch) throw new Error('no non-empty Closed epoch available for rejection scenarios');

const config = jsonView(vault, identities.admin, 'config');
const nav = jsonView(vault, identities.admin, 'nav');

// Pause blocks opening but must not alter the rest of the lifecycle.
invoke('pause vault', vault, identities.admin, 'pause');
expectedFailure('paused open_epoch rejected', vault, identities.agent, 12,
  'open_epoch', '--cut-off', String((await ledgerSeconds()) + waitSeconds), '--cap', '10000000');
invoke('unpause vault', vault, identities.admin, 'unpause');

// Make the existing NAV stale with a temporary one-second limit, then restore
// the deployed guardrails even if the rejection itself is the only assertion.
invoke('set one-second NAV age', vault, identities.admin, 'set_limits',
  '--max-nav-age', '1', '--max-nav-step-bps', String(config.max_nav_step_bps),
  '--max-funding-gap-bps', String(config.max_funding_gap_bps));
if ((await ledgerSeconds()) <= Number(nav.as_of) + 1) await sleep(5);
expectedFailure('stale NAV funding rejected', vault, identities.agent, 16,
  'fund_epoch', '--id', String(closedEpoch.id), '--amount', String(closedEpoch.total_units));
invoke('restore NAV age limit', vault, identities.admin, 'set_limits',
  '--max-nav-age', String(config.max_nav_age), '--max-nav-step-bps', String(config.max_nav_step_bps),
  '--max-funding-gap-bps', String(config.max_funding_gap_bps));

// Remove every currently-unfunded RWA unit through the issuer's clawback. The
// vault must reject opening while its held balance is below unfunded_units.
const unfunded = integerView(vault, identities.admin, 'unfunded_units');
const heldBefore = integerView(vault, identities.admin, 'rwa_balance');
assert(unfunded > 0n && heldBefore >= unfunded, `unexpected shortfall fixture: held=${heldBefore}, unfunded=${unfunded}`);
invoke('claw back unfunded RWA for shortfall test', rwa.sac, identities.rwaIssuer,
  'clawback', '--from', vault, '--amount', unfunded.toString());
expectedFailure('RWA shortfall blocks open_epoch', vault, identities.agent, 13,
  'open_epoch', '--cut-off', String((await ledgerSeconds()) + waitSeconds), '--cap', '10000000');
invoke('mint RWA to restore shortfall', rwa.sac, identities.rwaIssuer,
  'mint', '--to', holderAddress, '--amount', unfunded.toString());
invoke('restore vault RWA balance', rwa.sac, holderIdentity,
  'transfer', '--from', holderAddress, '--to', vault, '--amount', unfunded.toString());

// Freeze the vault at the SAC level. Funding fails at the authorization guard,
// then re-authorization restores the normal state.
invoke('freeze vault authorization', rwa.sac, identities.rwaIssuer,
  'set_authorized', '--id', vault, '--authorize', 'false');
expectedFailure('frozen vault funding rejected', vault, identities.agent, 14,
  'fund_epoch', '--id', String(closedEpoch.id), '--amount', String(closedEpoch.total_units));
invoke('restore vault authorization', rwa.sac, identities.rwaIssuer,
  'set_authorized', '--id', vault, '--authorize', 'true');

// Empty epochs settle immediately and deploy a receipt distinct from every
// non-empty epoch.
const empty = await openEpoch('open zero-unit epoch');
await sleep(Math.max(1, empty.cutoff - await ledgerSeconds() + 1));
await closeAfterCutoff(empty.id, 'close zero-unit epoch');
const emptyRecord = jsonView(vault, identities.admin, 'epoch', '--id', String(empty.id));
assert(emptyRecord.status === 3 && emptyRecord.total_units === '0', 'zero-unit epoch did not settle immediately');
record('zero-unit epoch settled immediately', JSON.stringify(emptyRecord));

// A following epoch receives a different receipt, is funded and claimed
// independently of the empty epoch.
const second = await openEpoch('open independent second epoch');
const deposit = '10000000';
invoke('deposit into independent second epoch', vault, holderIdentity,
  'request', '--owner', holderAddress, '--amount', deposit);
const secondRecord = jsonView(vault, identities.admin, 'epoch', '--id', String(second.id));
assert(secondRecord.receipt !== emptyRecord.receipt, 'two epochs reused the same receipt address');
record('second epoch has independent receipt', JSON.stringify({ empty: emptyRecord.receipt, second: secondRecord.receipt }));
await sleep(Math.max(1, second.cutoff - await ledgerSeconds() + 1));
await closeAfterCutoff(second.id, 'close independent second epoch');
const asOf = await ledgerSeconds();
invoke('refresh NAV for second epoch', vault, identities.agent,
  'attest_nav', '--value', String(nav.value), '--as-of', String(asOf));
invoke('fund independent second epoch', vault, identities.agent,
  'fund_epoch', '--id', String(second.id), '--amount', deposit);
invoke('claim independent second epoch', vault, holderIdentity,
  'claim', '--holder', holderAddress, '--id', String(second.id));
const settledSecond = jsonView(vault, identities.admin, 'epoch', '--id', String(second.id));
assert(settledSecond.status === 3, 'independent second epoch did not settle after claim');
record('independent second epoch settled', JSON.stringify(settledSecond));

const lines = [
  `\n### Adversarial scenarios ${new Date().toISOString()}`,
  `- Vault: \`${vault}\`; RWA SAC: \`${rwa.sac}\`; USDC SAC: \`${usdc.sac}\``,
  `- Closed rejection fixture: epoch \`${closedEpoch.id}\`; zero epoch: \`${empty.id}\`; second epoch: \`${second.id}\``,
  ...records.map(({ label, hash, code, expectedFailure }) => {
    const suffix = hash
      ? ` — tx \`${hash}\` (https://stellar.expert/explorer/testnet/tx/${hash})`
      : expectedFailure ? ` — expected Contract #${code}` : '';
    return `- PASS ${label}${suffix}`;
  }),
];
await appendFile(evidencePath, `${lines.join('\n')}\n`);
console.log(`Evidence appended to ${path.relative(root, evidencePath)}`);
