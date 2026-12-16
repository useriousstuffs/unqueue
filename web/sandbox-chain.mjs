// Stellar testnet adapter for the hosted guided sandbox.
//
// Everything here is real testnet traffic signed by throwaway keys:
// - shared server-held roles: admin, agent, rwaIssuer, usdcIssuer (env only)
// - browser-generated throwaway holder/LP keys, used transiently for signing
//   the setup trustlines and their own sandbox steps
//
// Fresh vault and discount-book contracts are deployed per session from the
// three Wasm hashes in public deployment metadata. The shared mock assets
// (UNQRWA / UNQUSD) and shared admin/agent/redemption addresses are reused.
// No secret is logged, persisted, or returned.

import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  contract,
  rpc,
} from '@stellar/stellar-sdk';

export const SANDBOX_ROLE_SECRET_NAMES = Object.freeze({
  admin: 'DEMO_ADMIN_SECRET',
  agent: 'DEMO_AGENT_SECRET',
  rwaIssuer: 'DEMO_RWA_ISSUER_SECRET',
  usdcIssuer: 'DEMO_USDC_ISSUER_SECRET',
});

export const SANDBOX_AMOUNTS = Object.freeze({
  decimals: 7,
  epochCap: 1_000_000_000n, // 100 RWA cap for the session epoch
  holderRwaMint: 100_000_000n, // 10 UNQRWA minted to the holder
  deposit: 100_000_000n, // 10 UNQRWA deposited into epoch 1
  lpUsdcMint: 100_000_000n, // 10 UNQUSD minted to the LP
  agentUsdcMint: 100_000_000n, // keeps the shared agent funded for 10 USDC
  bidPriceBps: 9_000, // 90% of par
  bidUsdcCap: 9_000_000n, // 0.9 UNQUSD escrow for 1 receipt at 90%
  fillReceiptAmount: 10_000_000n, // 1 receipt
  fillMinUsdcOut: 9_000_000n, // 0.9 UNQUSD
  navValue: 10_000_000n, // 1.00 UNQUSD per UNQRWA (7 decimals)
  fundAmount: 100_000_000n, // 10 UNQUSD funded for 10 deposited RWA
  holderClaimUnits: 90_000_000n, // holder keeps 9 receipts after the fill
  lpClaimUnits: 10_000_000n, // LP keeps 1 receipt after the fill
});

const EPOCH_STATUS_NAMES = ['Open', 'Closed', 'Funded', 'Settled'];
const EXPLORER = 'https://stellar.expert/explorer/testnet';

function secretStatusFor(env) {
  const keypairs = new Map();
  const status = {};
  for (const [role, name] of Object.entries(SANDBOX_ROLE_SECRET_NAMES)) {
    const value = String(env[name] ?? '').trim();
    if (!value) {
      status[role] = 'missing';
      continue;
    }
    try {
      keypairs.set(role, Keypair.fromSecret(value));
      status[role] = 'valid';
    } catch {
      status[role] = 'invalid';
    }
  }
  return { keypairs, status };
}

function normalizeBid(raw) {
  if (!raw) return null;
  return {
    id: String(raw.id),
    lp: String(raw.lp),
    receipt: String(raw.receipt),
    priceBps: Number(raw.price_bps ?? raw.priceBps ?? 0),
    usdcCap: String(raw.usdc_cap ?? raw.usdcCap ?? '0'),
    usdcRemaining: String(raw.usdc_remaining ?? raw.usdcRemaining ?? '0'),
    createdAt: Number(raw.created_at ?? raw.createdAt ?? 0),
    active: Boolean(raw.active),
  };
}

function normalizeEpoch(raw) {
  if (!raw) return null;
  const statusValue = raw.status;
  const numeric = typeof statusValue === 'number' || typeof statusValue === 'bigint'
    ? Number(statusValue)
    : (/^\d+$/.test(String(statusValue)) ? Number(statusValue) : null);
  const status = numeric === null ? String(statusValue) : (EPOCH_STATUS_NAMES[numeric] ?? String(statusValue));
  const optionalNumber = (value) => (value === null || value === undefined ? null : Number(value));
  return {
    id: String(raw.id),
    receipt: String(raw.receipt),
    status,
    cutOff: Number(raw.cut_off ?? raw.cutOff ?? 0),
    cap: String(raw.cap ?? '0'),
    totalUnits: String(raw.total_units ?? raw.totalUnits ?? '0'),
    openedAt: Number(raw.opened_at ?? raw.openedAt ?? 0),
    closedAt: optionalNumber(raw.closed_at ?? raw.closedAt),
    payout: String(raw.payout ?? '0'),
    navUsed: String(raw.nav_used ?? raw.navUsed ?? '0'),
    navAsOf: Number(raw.nav_as_of ?? raw.navAsOf ?? 0),
    fundedAt: optionalNumber(raw.funded_at ?? raw.fundedAt),
    claimedUnits: String(raw.claimed_units ?? raw.claimedUnits ?? '0'),
    claimedUsdc: String(raw.claimed_usdc ?? raw.claimedUsdc ?? '0'),
    settledAt: optionalNumber(raw.settled_at ?? raw.settledAt),
  };
}

export function createStellarSandboxChain({ deployment, env = process.env } = {}) {
  if (!deployment?.contracts?.receiptWasm || !deployment?.contracts?.vaultWasm || !deployment?.contracts?.bookWasm) {
    throw new Error('sandbox deployment must include contracts.receiptWasm, contracts.vaultWasm and contracts.bookWasm');
  }
  if (!deployment?.assets?.rwa?.sac || !deployment?.assets?.usdc?.sac) {
    throw new Error('sandbox deployment must include assets.rwa.sac and assets.usdc.sac');
  }
  if (!deployment?.accounts?.admin || !deployment?.accounts?.agent || !deployment?.accounts?.redemption) {
    throw new Error('sandbox deployment must include accounts.admin, accounts.agent and accounts.redemption');
  }

  const rpcUrl = env.STELLAR_RPC_URL ?? deployment.rpcUrl;
  const horizonUrl = env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
  const networkPassphrase = env.STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;
  const server = new rpc.Server(rpcUrl);
  const horizon = new Horizon.Server(horizonUrl);
  const { keypairs: roleKeypairs, status: secretStatus } = secretStatusFor(env);

  const rwaAsset = new Asset(deployment.assets.rwa.code, deployment.assets.rwa.issuer);
  const usdcAsset = new Asset(deployment.assets.usdc.code, deployment.assets.usdc.issuer);
  const rwaSac = deployment.assets.rwa.sac;
  const usdcSac = deployment.assets.usdc.sac;
  const adminPublic = deployment.accounts.admin;

  const queues = new Map();
  function serialized(publicKey, work) {
    const next = (queues.get(publicKey) ?? Promise.resolve()).then(work, work);
    queues.set(publicKey, next.catch(() => {}));
    return next;
  }

  function secretError(role) {
    const name = SANDBOX_ROLE_SECRET_NAMES[role];
    if (secretStatus[role] === 'missing') return new Error(`missing ${name} for sandbox writes`);
    if (secretStatus[role] === 'invalid') return new Error(`invalid ${name} for sandbox writes`);
    return null;
  }

  function requireRole(role) {
    const error = secretError(role);
    if (error) throw error;
    return roleKeypairs.get(role);
  }

  function checkSecrets(roles) {
    for (const role of roles) {
      const error = secretError(role);
      if (error) throw error;
    }
  }

  function wrapError(label, error) {
    let raw = String(error?.rawMessage ?? error?.message ?? error);
    const codes = error?.response?.data?.extras?.result_codes;
    if (codes) raw += ` (${JSON.stringify(codes)})`;
    const wrapped = new Error(`${label}: ${raw}`);
    wrapped.rawMessage = raw;
    wrapped.cause = error;
    if (error?.hash) wrapped.hash = error.hash;
    if (error?.explorer) wrapped.explorer = error.explorer;
    return wrapped;
  }

  const clientCache = new Map();
  function cachedClient(cacheKey, options) {
    if (!clientCache.has(cacheKey)) clientCache.set(cacheKey, contract.Client.from(options));
    return clientCache.get(cacheKey);
  }

  function readClient(contractId) {
    return cachedClient(`read:${contractId}`, {
      rpcUrl,
      networkPassphrase,
      contractId,
      publicKey: adminPublic,
    });
  }

  function signerClient(signer, contractId, cacheKey = null) {
    const options = {
      rpcUrl,
      networkPassphrase,
      contractId,
      publicKey: signer.publicKey(),
      ...contract.basicNodeSigner(signer, networkPassphrase),
    };
    if (cacheKey) return cachedClient(cacheKey, options);
    return contract.Client.from(options);
  }

  async function readCall(contractId, method, args = {}) {
    const client = await readClient(contractId);
    const assembled = await client[method](args);
    const simulated = await assembled.simulate();
    if (simulated.simulation?.error) {
      throw new Error(String(simulated.simulation.error));
    }
    return simulated.result;
  }

  async function sendWithSigner({ signer, cacheKey = null, contractId, method, args, label }) {
    return serialized(signer.publicKey(), async () => {
      let assembled;
      try {
        const client = await signerClient(signer, contractId, cacheKey);
        assembled = await client[method](args);
        if (assembled.simulation?.error) {
          const raw = String(assembled.simulation.error);
          const error = new Error(`${label}: ${raw}`);
          error.rawMessage = raw;
          throw error;
        }
        const sent = await assembled.signAndSend();
        const hash = sent.getTransactionResponse?.txHash
          ?? sent.getTransactionResponse?.hash
          ?? sent.txHash
          ?? null;
        const status = sent.getTransactionResponse?.status;
        if (status !== 'SUCCESS') {
          const error = new Error(`${label}: transaction ${status ?? 'did not confirm'} on-chain`);
          error.rawMessage = String(status ?? 'not confirmed');
          if (hash) {
            error.hash = hash;
            error.explorer = `${EXPLORER}/tx/${hash}`;
          }
          throw error;
        }
        // Do not read `sent.result` here: the SDK result getter throws for
        // void-returning contract methods. Callers that need a value re-read
        // it from chain views instead.
        return { label, hash, explorer: hash ? `${EXPLORER}/tx/${hash}` : null };
      } catch (error) {
        if (error.message?.startsWith(`${label}:`)) throw error;
        throw wrapError(label, error);
      }
    });
  }

  function sendRoleTx(role, contractId, method, args, label) {
    const signer = requireRole(role);
    return sendWithSigner({
      signer,
      cacheKey: `role:${role}:${contractId}`,
      contractId,
      method,
      args,
      label,
    });
  }

  function sendSignerTx(signer, contractId, method, args, label) {
    return sendWithSigner({ signer, contractId, method, args, label });
  }

  async function classicTx(signer, operations, label) {
    return serialized(signer.publicKey(), async () => {
      try {
        const account = await horizon.loadAccount(signer.publicKey());
        const builder = new TransactionBuilder(account, {
          fee: '100000',
          networkPassphrase,
        }).setTimeout(60);
        for (const operation of operations) builder.addOperation(operation);
        const tx = builder.build();
        tx.sign(signer);
        const result = await horizon.submitTransaction(tx);
        return { label, hash: result.hash, explorer: `${EXPLORER}/tx/${result.hash}` };
      } catch (error) {
        throw wrapError(label, error);
      }
    });
  }

  async function fundAccount(account, label) {
    return serialized(account, async () => {
      try {
        const result = await server.fundAddress(account);
        const hash = result?.txHash ?? result?.hash ?? null;
        return { label, hash, explorer: hash ? `${EXPLORER}/tx/${hash}` : null };
      } catch (error) {
        throw wrapError(label, error);
      }
    });
  }

  async function deployContract({ admin, args, wasmHash, label }) {
    return serialized(admin.publicKey(), async () => {
      try {
        const tx = await contract.Client.deploy(args, {
          rpcUrl,
          networkPassphrase,
          publicKey: admin.publicKey(),
          ...contract.basicNodeSigner(admin, networkPassphrase),
          wasmHash,
          format: 'hex',
          timeoutInSeconds: 45,
        });
        const sent = await tx.signAndSend();
        const hash = sent.getTransactionResponse?.txHash
          ?? sent.getTransactionResponse?.hash
          ?? sent.txHash
          ?? null;
        if (sent.getTransactionResponse?.status !== 'SUCCESS') {
          const error = new Error(`${label}: deployment did not confirm on-chain`);
          if (hash) error.hash = hash;
          throw error;
        }
        const contractId = sent.result?.options?.contractId;
        if (!contractId) throw new Error('deployment returned no contract id');
        return {
          contractId,
          tx: { label, hash, explorer: hash ? `${EXPLORER}/tx/${hash}` : null },
        };
      } catch (error) {
        throw wrapError(label, error);
      }
    });
  }

  async function createSession({ holderKeypair, lpKeypair }) {
    checkSecrets(['admin', 'agent', 'rwaIssuer', 'usdcIssuer']);
    const admin = requireRole('admin');
    const agent = requireRole('agent');
    const rwaIssuer = requireRole('rwaIssuer');
    const usdcIssuer = requireRole('usdcIssuer');
    const holder = holderKeypair.publicKey();
    const lp = lpKeypair.publicKey();

    const [holderFunded, lpFunded] = await Promise.all([
      fundAccount(holder, 'Fund holder XLM'),
      fundAccount(lp, 'Fund LP XLM'),
    ]);

    const [holderTrust, lpTrust] = await Promise.all([
      classicTx(holderKeypair, [
        Operation.changeTrust({ asset: rwaAsset }),
        Operation.changeTrust({ asset: usdcAsset }),
      ], 'Holder trustlines UNQRWA + UNQUSD'),
      classicTx(lpKeypair, [
        Operation.changeTrust({ asset: usdcAsset }),
      ], 'LP trustline UNQUSD'),
    ]);

    const [rwaTrustAuth, usdcTrustAuth] = await Promise.all([
      classicTx(rwaIssuer, [
        Operation.setTrustLineFlags({
          trustor: holder,
          asset: rwaAsset,
          flags: { authorized: true },
        }),
      ], 'Authorize holder UNQRWA trustline'),
      classicTx(usdcIssuer, [
        Operation.setTrustLineFlags({
          trustor: holder,
          asset: usdcAsset,
          flags: { authorized: true },
        }),
        Operation.setTrustLineFlags({
          trustor: lp,
          asset: usdcAsset,
          flags: { authorized: true },
        }),
      ], 'Authorize holder + LP UNQUSD trustlines'),
    ]);

    const vaultConfig = {
      admin: admin.publicKey(),
      issuer_agent: agent.publicKey(),
      redemption_account: deployment.accounts.redemption,
      rwa: rwaSac,
      usdc: usdcSac,
      receipt_wasm: Buffer.from(deployment.contracts.receiptWasm, 'hex'),
      rwa_decimals: Number(deployment.assets.rwa.decimals ?? SANDBOX_AMOUNTS.decimals),
      usdc_decimals: Number(deployment.assets.usdc.decimals ?? SANDBOX_AMOUNTS.decimals),
      max_nav_age: 86_400,
      max_nav_step_bps: 1_000,
      max_funding_gap_bps: 500,
    };

    // Admin signs both deployments, so they run serially (same source account).
    const vaultDeploy = await deployContract({
      admin,
      args: { config: vaultConfig },
      wasmHash: deployment.contracts.vaultWasm,
      label: 'Deploy session vault',
    });
    const bookDeploy = await deployContract({
      admin,
      args: { usdc: usdcSac, registrar: admin.publicKey() },
      wasmHash: deployment.contracts.bookWasm,
      label: 'Deploy session book',
    });
    const vault = vaultDeploy.contractId;
    const book = bookDeploy.contractId;

    // Per-role queues serialize calls from each shared issuer signer.
    const [vaultRwaAuth, vaultUsdcAuth, bookUsdcAuth, mintRwa, mintLp, mintAgent] = await Promise.all([
      sendRoleTx('rwaIssuer', rwaSac, 'set_authorized', { id: vault, authorize: true }, 'Authorize vault in UNQRWA SAC'),
      sendRoleTx('usdcIssuer', usdcSac, 'set_authorized', { id: vault, authorize: true }, 'Authorize vault in UNQUSD SAC'),
      sendRoleTx('usdcIssuer', usdcSac, 'set_authorized', { id: book, authorize: true }, 'Authorize book in UNQUSD SAC'),
      sendRoleTx('rwaIssuer', rwaSac, 'mint', { to: holder, amount: SANDBOX_AMOUNTS.holderRwaMint }, 'Mint 10 mock UNQRWA to holder'),
      sendRoleTx('usdcIssuer', usdcSac, 'mint', { to: lp, amount: SANDBOX_AMOUNTS.lpUsdcMint }, 'Mint 10 mock UNQUSD to LP'),
      sendRoleTx('usdcIssuer', usdcSac, 'mint', { to: agent.publicKey(), amount: SANDBOX_AMOUNTS.agentUsdcMint }, 'Mint 10 mock UNQUSD to agent'),
    ]);

    return {
      vault,
      book,
      holder,
      lp,
      txs: [
        holderFunded,
        lpFunded,
        holderTrust,
        lpTrust,
        rwaTrustAuth,
        usdcTrustAuth,
        vaultDeploy.tx,
        bookDeploy.tx,
        vaultRwaAuth,
        vaultUsdcAuth,
        bookUsdcAuth,
        mintRwa,
        mintLp,
        mintAgent,
      ],
    };
  }

  async function readState({ vault, book, holder, lp }) {
    const [latestLedger, nextEpochRaw, openEpochRaw, navRaw, vaultRwaRaw, vaultUsdcRaw, bookNextBidRaw, holderRwaRaw, holderUsdcRaw, lpUsdcRaw, bookUsdcRaw] = await Promise.all([
      server.getLatestLedger(),
      readCall(vault, 'next_epoch_id'),
      readCall(vault, 'open_epoch_id'),
      readCall(vault, 'nav'),
      readCall(vault, 'rwa_balance'),
      readCall(vault, 'usdc_balance'),
      readCall(book, 'next_bid_id'),
      readCall(rwaSac, 'balance', { id: holder }),
      readCall(usdcSac, 'balance', { id: holder }),
      readCall(usdcSac, 'balance', { id: lp }),
      readCall(usdcSac, 'balance', { id: book }),
    ]);

    const nextEpochId = BigInt(nextEpochRaw ?? 1);
    let epoch = null;
    if (nextEpochId > 1n) {
      epoch = normalizeEpoch(await readCall(vault, 'epoch', { id: 1n }));
    }
    const nextBidId = BigInt(bookNextBidRaw ?? 1);
    let isRegistered = false;
    let bid = null;
    let bids = [];
    let holderReceipt = '0';
    let lpReceipt = '0';
    if (epoch?.receipt) {
      const [registeredRaw, bidRaw, bidsRaw, holderReceiptRaw, lpReceiptRaw] = await Promise.all([
        readCall(book, 'is_registered', { receipt: epoch.receipt }),
        readCall(book, 'bid', { bid_id: 1n }),
        readCall(book, 'bids', { receipt: epoch.receipt, offset: 0, limit: 20 }),
        readCall(epoch.receipt, 'balance', { id: holder }),
        readCall(epoch.receipt, 'balance', { id: lp }),
      ]);
      isRegistered = Boolean(registeredRaw);
      bid = normalizeBid(bidRaw);
      bids = Array.isArray(bidsRaw) ? bidsRaw.map(normalizeBid) : [];
      holderReceipt = String(holderReceiptRaw ?? 0);
      lpReceipt = String(lpReceiptRaw ?? 0);
    }

    return {
      chainNow: Number(latestLedger.closeTime),
      vault: {
        nextEpochId: String(nextEpochId),
        openEpochId: openEpochRaw === null || openEpochRaw === undefined ? null : String(openEpochRaw),
      },
      epoch,
      nav: navRaw
        ? { value: String(navRaw.value), asOf: Number(navRaw.as_of ?? navRaw.asOf ?? 0) }
        : null,
      book: {
        nextBidId: String(nextBidId),
        isRegistered,
        bid,
        bids,
      },
      balances: {
        holderRwa: String(holderRwaRaw ?? 0),
        holderUsdc: String(holderUsdcRaw ?? 0),
        holderReceipt,
        lpUsdc: String(lpUsdcRaw ?? 0),
        lpReceipt,
        vaultRwa: String(vaultRwaRaw ?? 0),
        vaultUsdc: String(vaultUsdcRaw ?? 0),
        bookUsdc: String(bookUsdcRaw ?? 0),
      },
    };
  }

  async function latestLedgerTime() {
    return Number((await server.getLatestLedger()).closeTime);
  }

  return {
    secretStatus,
    checkSecrets,
    createSession,
    readState,
    latestLedgerTime,
    openEpoch: ({ session, cutOff }) => sendRoleTx(
      'agent',
      session.vault,
      'open_epoch',
      { cut_off: BigInt(cutOff), cap: SANDBOX_AMOUNTS.epochCap },
      'Open epoch',
    ),
    deposit: ({ session, holderKeypair }) => sendSignerTx(
      holderKeypair,
      session.vault,
      'request',
      { owner: holderKeypair.publicKey(), amount: SANDBOX_AMOUNTS.deposit },
      'Deposit 10 UNQRWA',
    ),
    registerReceipt: ({ session, receipt }) => sendRoleTx(
      'admin',
      session.book,
      'register_receipt',
      { receipt },
      'Register receipt market',
    ),
    postBid: ({ session, lpKeypair, receipt }) => sendSignerTx(
      lpKeypair,
      session.book,
      'post_bid',
      {
        lp: lpKeypair.publicKey(),
        receipt,
        price_bps: SANDBOX_AMOUNTS.bidPriceBps,
        usdc_cap: SANDBOX_AMOUNTS.bidUsdcCap,
      },
      'Post 90% bid',
    ),
    fill: ({ session, holderKeypair }) => sendSignerTx(
      holderKeypair,
      session.book,
      'fill',
      {
        holder: holderKeypair.publicKey(),
        bid_id: 1n,
        receipt_amount: SANDBOX_AMOUNTS.fillReceiptAmount,
        min_usdc_out: SANDBOX_AMOUNTS.fillMinUsdcOut,
      },
      'Fill 1 receipt',
    ),
    closeEpoch: async ({ session }) => sendRoleTx(
      'admin',
      session.vault,
      'close_epoch',
      { id: 1n },
      'Close epoch',
    ),
    attestNav: async ({ session }) => {
      const asOf = await latestLedgerTime();
      return sendRoleTx(
        'agent',
        session.vault,
        'attest_nav',
        { value: SANDBOX_AMOUNTS.navValue, as_of: BigInt(asOf) },
        'Attest NAV 1.00',
      );
    },
    fundEpoch: ({ session }) => sendRoleTx(
      'agent',
      session.vault,
      'fund_epoch',
      { id: 1n, amount: SANDBOX_AMOUNTS.fundAmount },
      'Fund epoch with 10 UNQUSD',
    ),
    claim: ({ session, keypair }) => sendSignerTx(
      keypair,
      session.vault,
      'claim',
      { holder: keypair.publicKey(), id: 1n },
      keypair.publicKey() === session.holder ? 'Holder claim 9 receipts' : 'LP claim 1 receipt',
    ),
  };
}
