// Deploy a fresh Unqueue testnet scaffold with disclosed mock assets.
//
// The script uses throwaway Stellar CLI identities. It writes only public
// addresses, contract ids and transaction hashes to deployments/testnet.json;
// secret keys remain in the CLI's local identity store and are never written by
// this script.
//
// Environment overrides are useful for reruns:
//   node scripts/setup.mjs --fresh       overwrite demo identities and redeploy
//   node scripts/setup.mjs --reuse       keep existing identities when possible
//   DEPLOYMENT=testnet
//   ADMIN_IDENTITY, AGENT_IDENTITY, REDEMPTION_IDENTITY, HOLDER_IDENTITY,
//   LP_IDENTITY, RWA_ISSUER_IDENTITY, USDC_ISSUER_IDENTITY

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const network = 'testnet';
const rpcUrl = process.env.STELLAR_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? 'Test SDF Network ; September 2015';
const stellarBin = process.env.STELLAR_BIN ?? 'stellar';
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const fresh = process.argv.includes('--fresh')
  || (!process.argv.includes('--reuse') && process.env.FRESH !== 'false');
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const outputPath = path.join(root, 'deployments', `${deploymentName}.json`);

const names = {
  admin: process.env.ADMIN_IDENTITY ?? 'unqueue-demo-admin',
  agent: process.env.AGENT_IDENTITY ?? 'unqueue-demo-agent',
  redemption: process.env.REDEMPTION_IDENTITY ?? 'unqueue-demo-redemption',
  holder: process.env.HOLDER_IDENTITY ?? 'unqueue-demo-holder',
  lp: process.env.LP_IDENTITY ?? 'unqueue-demo-lp',
  rwaIssuer: process.env.RWA_ISSUER_IDENTITY ?? 'unqueue-demo-rwa-issuer',
  usdcIssuer: process.env.USDC_ISSUER_IDENTITY ?? 'unqueue-demo-usdc-issuer',
};

const rwaCode = process.env.RWA_CODE ?? 'UNQRWA';
const usdcCode = process.env.USDC_CODE ?? 'UNQUSD';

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
  if (output) console.log(output);
  if (result.error || result.status !== 0) {
    const error = result.error ?? new Error(`stellar exited with status ${result.status}`);
    error.stdout = result.stdout ?? '';
    error.stderr = result.stderr ?? '';
    throw error;
  }
  return output;
}

function tryRun(...args) {
  try {
    return { ok: true, output: run(...args) };
  } catch (error) {
    return {
      ok: false,
      output: `${error.stdout?.toString() ?? ''}\n${error.stderr?.toString() ?? ''}`.trim(),
    };
  }
}

function hash(output) {
  return output.match(/\/tx\/([a-f0-9]{64})\b/i)?.[1]
    ?? output.match(/Signing transaction:\s*([a-f0-9]{64})\b/i)?.[1]
    ?? null;
}

function contractId(output) {
  return output.match(/\bC[A-Z2-7]{55}\b/)?.[0] ?? null;
}

function wasmHash(output) {
  const matches = output.match(/\b[a-f0-9]{64}\b/gi) ?? [];
  // The CLI prints a transaction hash and then the installed Wasm hash; using
  // the final digest avoids accidentally placing the transaction hash in the
  // vault constructor config.
  return matches.at(-1) ?? null;
}

const records = [];
function tx(label, ...args) {
  const output = run('tx', 'new', ...args, '--network', network);
  records.push({ label, hash: hash(output) });
  return output;
}

function invoke(label, id, source, ...args) {
  const output = run(
    'contract', 'invoke', '--id', id, '--source', source,
    '--network', network, '--rpc-url', rpcUrl, '--', ...args,
  );
  records.push({ label, hash: hash(output) });
  return output;
}

function deploy(label, wasm, source, constructorArgs) {
  const output = run(
    'contract', 'deploy', '--wasm', wasm, '--source', source,
    '--network', network, '--rpc-url', rpcUrl, '--', ...constructorArgs,
  );
  const id = contractId(output);
  if (!id) throw new Error(`${label} returned no contract id:\n${output}`);
  records.push({ label, hash: hash(output), contract: id });
  return id;
}

function ensureIdentity(name) {
  if (fresh) {
    run('keys', 'generate', name, '--overwrite', '--network', network, '--fund');
    return run('keys', 'address', name);
  }
  if (!tryRun('keys', 'address', name).ok) {
    run('keys', 'generate', name, '--network', network, '--fund');
  }
  return run('keys', 'address', name);
}

const address = Object.fromEntries(Object.entries(names).map(([role, name]) => [role, ensureIdentity(name)]));

run('contract', 'build', '--locked');

const rwaAsset = `${rwaCode}:${address.rwaIssuer}`;
const usdcAsset = `${usdcCode}:${address.usdcIssuer}`;
tx('RWA issuer access flags', 'set-options', '--source-account', names.rwaIssuer, '--set-required', '--set-revocable', '--set-clawback-enabled');
tx('USDC issuer access flags', 'set-options', '--source-account', names.usdcIssuer, '--set-required', '--set-revocable', '--set-clawback-enabled');

const rwaSacOutput = run('contract', 'asset', 'deploy', '--asset', rwaAsset, '--source', names.rwaIssuer, '--network', network);
const rwaSac = contractId(rwaSacOutput);
const usdcSacOutput = run('contract', 'asset', 'deploy', '--asset', usdcAsset, '--source', names.usdcIssuer, '--network', network);
const usdcSac = contractId(usdcSacOutput);
if (!rwaSac || !usdcSac) throw new Error('SAC deployment did not return both contract ids');

// Classic accounts need a trustline before issuer authorization. Contract
// addresses are authorized directly through the SAC after deployment.
for (const account of [names.holder, names.redemption]) {
  tx(`RWA trustline ${account}`, 'change-trust', '--line', rwaAsset, '--source-account', account);
  tx(`authorize RWA trustline ${account}`, 'set-trustline-flags', '--source-account', names.rwaIssuer, '--trustor', address[account === names.holder ? 'holder' : 'redemption'], '--asset', rwaAsset, '--set-authorize');
}
for (const account of [names.agent, names.lp, names.holder]) {
  tx(`USDC trustline ${account}`, 'change-trust', '--line', usdcAsset, '--source-account', account);
  const role = account === names.agent ? 'agent' : account === names.lp ? 'lp' : 'holder';
  tx(`authorize USDC trustline ${account}`, 'set-trustline-flags', '--source-account', names.usdcIssuer, '--trustor', address[role], '--asset', usdcAsset, '--set-authorize');
}

const receiptInstall = run(
  'contract', 'install', '--wasm', 'target/wasm32v1-none/release/epoch_receipt.wasm',
  '--source', names.admin, '--network', network, '--rpc-url', rpcUrl,
);
const receiptWasm = wasmHash(receiptInstall);
if (!receiptWasm) throw new Error(`receipt Wasm install returned no hash:\n${receiptInstall}`);

const config = JSON.stringify({
  admin: address.admin,
  issuer_agent: address.agent,
  redemption_account: address.redemption,
  rwa: rwaSac,
  usdc: usdcSac,
  receipt_wasm: receiptWasm,
  rwa_decimals: 7,
  usdc_decimals: 7,
  max_nav_age: 86_400,
  max_nav_step_bps: 1_000,
  max_funding_gap_bps: 500,
});
const vault = deploy('vault deployment', 'target/wasm32v1-none/release/redemption_vault.wasm', names.admin, ['--config', config]);
const book = deploy('book deployment', 'target/wasm32v1-none/release/discount_book.wasm', names.admin, ['--usdc', usdcSac, '--registrar', address.admin]);
const vaultWasm = createHash('sha256')
  .update(await readFile(path.join(root, 'target', 'wasm32v1-none', 'release', 'redemption_vault.wasm')))
  .digest('hex');
const bookWasm = createHash('sha256')
  .update(await readFile(path.join(root, 'target', 'wasm32v1-none', 'release', 'discount_book.wasm')))
  .digest('hex');

invoke('authorize RWA vault', rwaSac, names.rwaIssuer, 'set_authorized', '--id', vault, '--authorize', 'true');
invoke('authorize USDC book', usdcSac, names.usdcIssuer, 'set_authorized', '--id', book, '--authorize', 'true');
invoke('authorize USDC vault', usdcSac, names.usdcIssuer, 'set_authorized', '--id', vault, '--authorize', 'true');

invoke('mint mock RWA to holder', rwaSac, names.rwaIssuer, 'mint', '--to', address.holder, '--amount', '1000000000');
invoke('mint mock USDC to agent', usdcSac, names.usdcIssuer, 'mint', '--to', address.agent, '--amount', '100000000000');
invoke('mint mock USDC to LP', usdcSac, names.usdcIssuer, 'mint', '--to', address.lp, '--amount', '100000000000');

const deployment = {
  network,
  rpcUrl,
  deployment: deploymentName,
  assets: {
    rwa: { code: rwaCode, issuer: address.rwaIssuer, asset: rwaAsset, sac: rwaSac, decimals: 7 },
    usdc: { code: usdcCode, issuer: address.usdcIssuer, asset: usdcAsset, sac: usdcSac, decimals: 7 },
  },
  contracts: { vault, book, receiptWasm, vaultWasm, bookWasm },
  accounts: address,
  identities: names,
  transactions: records,
};
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(deployment, null, 2)}\n`);
const evidence = records.filter((item) => item.hash).map((item) => `- ${item.label}: tx \`${item.hash}\` (https://stellar.expert/explorer/testnet/tx/${item.hash})`);
await appendFile(evidencePath, `\n### Setup ${new Date().toISOString()}\n- Vault: \`${vault}\`\n- Book: \`${book}\`\n- RWA SAC: \`${rwaSac}\`; USDC SAC: \`${usdcSac}\`\n${evidence.join('\n')}\n`);
console.log(`Wrote ${path.relative(root, outputPath)}`);
