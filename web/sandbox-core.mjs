// State machine and stateless session codec for the hosted guided sandbox.
//
// Each session gets its own vault + discount-book deployment on Stellar
// testnet and a browser-generated throwaway holder/LP keypair. The server
// holds only the shared admin/agent/issuer roles from the environment and signs
// with the holder/LP secrets only when a request needs them.
//
// The browser receives an HMAC-signed session token (derived from existing
// DEMO_* secrets; no new env var). The token identifies the session's contract
// ids and public keys; it never contains a secret key. All session state lives
// on-chain and is re-read on every request, so the serverless function stays
// stateless.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import {
  SANDBOX_AMOUNTS,
  SANDBOX_ROLE_SECRET_NAMES,
  createStellarSandboxChain,
} from './sandbox-chain.mjs';

export { SANDBOX_AMOUNTS, SANDBOX_ROLE_SECRET_NAMES };

export const SANDBOX_TOKEN_HEADER = 'x-unqueue-sandbox-token';
export const EXPLORER = 'https://stellar.expert/explorer/testnet';

export const DEFAULT_CUTOFF_SECONDS = 45;
export const DEFAULT_SESSION_TTL_SECONDS = 1_800;

export class SandboxError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.name = 'SandboxError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

// Stable contract error maps. Codes are part of the contracts' public
// interface; see contracts/*/src/errors.rs and docs/ARCHITECTURE.md.
export const CONTRACT_ERRORS = Object.freeze({
  vault: Object.freeze({
    1: 'InvalidConfig',
    2: 'InvalidAmount',
    3: 'InvalidCutOff',
    4: 'InvalidCap',
    5: 'EpochNotFound',
    6: 'EpochNotOpen',
    7: 'EpochStillOpen',
    8: 'EpochNotClosed',
    9: 'EpochNotFunded',
    10: 'CutOffPassed',
    11: 'CapExceeded',
    12: 'Paused',
    13: 'RwaShortfall',
    14: 'RwaNotAuthorized',
    15: 'NavMissing',
    16: 'NavStale',
    17: 'NavNotAdvancing',
    18: 'NavInFuture',
    19: 'NavNotPositive',
    20: 'NavDecrease',
    21: 'NavStepTooLarge',
    22: 'PayoutBelowFloor',
    23: 'NothingToClaim',
    24: 'TransferMismatch',
    25: 'Overflow',
    26: 'ReceiptsOutstanding',
  }),
  book: Object.freeze({
    1: 'InvalidConfig',
    2: 'InvalidPrice',
    3: 'InvalidAmount',
    4: 'NotRegistered',
    5: 'AlreadyRegistered',
    6: 'BidNotFound',
    7: 'BidNotActive',
    8: 'NotBidOwner',
    9: 'ZeroOutput',
    10: 'ExceedsCap',
    11: 'Slippage',
    12: 'TransferMismatch',
    13: 'Overflow',
  }),
  receipt: Object.freeze({
    1: 'InvalidAmount',
    2: 'InsufficientBalance',
    3: 'InsufficientAllowance',
    4: 'InvalidExpiry',
    5: 'InvalidDecimals',
    6: 'Overflow',
  }),
  asset: Object.freeze({}),
});

const VAULT_STEPS = new Set([
  'open-epoch',
  'deposit',
  'close-epoch',
  'attest-nav',
  'fund-epoch',
  'holder-claim',
  'lp-claim',
]);
const BOOK_STEPS = new Set(['register-receipt', 'post-bid', 'fill']);

export const SANDBOX_STEPS = Object.freeze([
  Object.freeze({
    name: 'open-epoch',
    title: 'Open epoch',
    short: 'Open epoch',
    signer: 'server',
    description: 'The issuer agent opens epoch 1 with a deposit window and a 100 UNQRWA cap.',
  }),
  Object.freeze({
    name: 'deposit',
    title: 'Deposit 10 UNQRWA',
    short: 'Deposit',
    signer: 'holder',
    description: 'Your throwaway holder locks 10 mock UNQRWA and mints 10 epoch receipts 1:1.',
  }),
  Object.freeze({
    name: 'register-receipt',
    title: 'Register receipt',
    short: 'Register',
    signer: 'server',
    description: 'Admin registers the epoch receipt in this session’s isolated discount book.',
  }),
  Object.freeze({
    name: 'post-bid',
    title: 'Post 90% bid',
    short: 'Post bid',
    signer: 'lp',
    description: 'Your throwaway LP escrows 0.9 mock UNQUSD for 1 receipt at 90% of par.',
  }),
  Object.freeze({
    name: 'fill',
    title: 'Fill 1 receipt',
    short: 'Fill',
    signer: 'holder',
    description: 'Holder sells 1 receipt to the LP for 0.9 mock UNQUSD and keeps 9 receipts.',
  }),
  Object.freeze({
    name: 'close-epoch',
    title: 'Close epoch',
    short: 'Close',
    signer: 'server',
    description: 'After the deposit cutoff, admin closes epoch 1. Wait for the window if needed.',
  }),
  Object.freeze({
    name: 'attest-nav',
    title: 'Attest NAV 1.00',
    short: 'Attest NAV',
    signer: 'server',
    description: 'The issuer agent attests 1.00 UNQUSD per UNQRWA on-chain.',
  }),
  Object.freeze({
    name: 'fund-epoch',
    title: 'Fund 10 UNQUSD',
    short: 'Fund',
    signer: 'server',
    description: 'The agent funds the epoch from mock redemption proceeds: 10 UNQUSD for 10 receipts.',
  }),
  Object.freeze({
    name: 'holder-claim',
    title: 'Holder claims 9 receipts',
    short: 'Holder claim',
    signer: 'holder',
    description: 'Holder burns 9 receipts and receives 9.0 UNQUSD pro-rata.',
  }),
  Object.freeze({
    name: 'lp-claim',
    title: 'LP claims 1 receipt',
    short: 'LP claim',
    signer: 'lp',
    description: 'LP burns the 1 filled receipt for 1.0 UNQUSD; the epoch settles.',
  }),
]);

const STEP_BY_NAME = new Map(SANDBOX_STEPS.map((step) => [step.name, step]));

function positiveNumber(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function toBigInt(value, fallback = 0n) {
  try {
    return BigInt(value ?? fallback);
  } catch {
    return fallback;
  }
}

function secretStatusIsValid(status) {
  return status === 'valid';
}

export function decodeContractError(error, contract = 'vault') {
  const raw = String(error?.rawMessage ?? error?.message ?? error ?? '');
  const match = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (!match) return null;
  const code = Number(match[1]);
  const table = CONTRACT_ERRORS[contract] ?? CONTRACT_ERRORS.vault;
  return {
    contract,
    code,
    name: table[code] ?? 'UnknownContractError',
    message: match[0],
  };
}

function tokenKey(env) {
  const admin = String(env.DEMO_ADMIN_SECRET ?? '').trim();
  const agent = String(env.DEMO_AGENT_SECRET ?? '').trim();
  if (!admin || !agent) {
    throw new SandboxError(500, 'missing DEMO_ADMIN_SECRET for sandbox writes');
  }
  return createHash('sha256')
    .update(`unqueue-sandbox-token-v1\n${admin}\n${agent}`)
    .digest();
}

export function encodeSandboxToken(payload, env) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', tokenKey(env)).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

export function decodeSandboxToken(token, env) {
  const text = String(token ?? '').trim();
  const parts = text.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  let expected;
  let given;
  try {
    expected = createHmac('sha256', tokenKey(env)).update(encoded).digest();
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

export function deriveStepStates(snapshot) {
  const epoch = snapshot?.epoch ?? null;
  const book = snapshot?.book ?? {};
  const balances = snapshot?.balances ?? {};
  const now = Number(snapshot?.chainNow ?? 0);
  const bid = book.bid ?? null;
  const bidActive = Boolean(bid && bid.active !== false);
  const holderReceipt = toBigInt(balances.holderReceipt);
  const lpReceipt = toBigInt(balances.lpReceipt);
  const totalUnits = toBigInt(epoch?.totalUnits);
  const claimedUnits = toBigInt(epoch?.claimedUnits);
  const epochStatus = epoch ? String(epoch.status) : null;
  const cutOff = Number(epoch?.cutOff ?? 0);
  const nav = snapshot?.nav ?? null;
  const closedAt = epoch?.closedAt === null || epoch?.closedAt === undefined ? null : Number(epoch.closedAt);
  const nextEpochId = snapshot?.vault?.nextEpochId;

  const done = {
    'open-epoch': Boolean(epoch) || (nextEpochId !== undefined && String(nextEpochId) !== '1'),
    deposit: Boolean(epoch) && totalUnits > 0n,
    'register-receipt': Boolean(book.isRegistered),
    'post-bid': Boolean(bid),
    fill: Boolean(bid) && toBigInt(bid.usdcRemaining) < toBigInt(bid.usdcCap),
    'close-epoch': Boolean(epoch) && epochStatus !== 'Open',
    'attest-nav': Boolean(epoch) && (
      epochStatus === 'Funded'
      || epochStatus === 'Settled'
      || (nav && closedAt !== null && Number(nav.asOf ?? 0) >= closedAt && toBigInt(nav.value) > 0n)
    ),
    'fund-epoch': Boolean(epoch) && (
      epochStatus === 'Funded'
      || epochStatus === 'Settled'
      || (epoch?.fundedAt !== null && epoch?.fundedAt !== undefined)
    ),
    'holder-claim': Boolean(epoch) && claimedUnits > 0n && holderReceipt === 0n,
    'lp-claim': Boolean(epoch) && epochStatus === 'Settled',
  };

  let allPreviousDone = true;
  return SANDBOX_STEPS.map((definition) => {
    const isDone = Boolean(done[definition.name]);
    let status;
    let waitUntil = null;
    let note = null;

    if (isDone) {
      status = 'done';
    } else if (!allPreviousDone) {
      status = 'locked';
    } else {
      switch (definition.name) {
        case 'deposit':
          if (!epoch || epochStatus !== 'Open') {
            status = 'locked';
          } else if (now >= cutOff) {
            status = 'expired';
            note = 'Deposit window closed before the deposit landed. Start a fresh sandbox.';
          } else {
            status = 'ready';
          }
          break;
        case 'post-bid':
          status = book.isRegistered ? 'ready' : 'locked';
          break;
        case 'fill':
          status = bid && bidActive && holderReceipt > 0n ? 'ready' : 'locked';
          break;
        case 'close-epoch':
          if (!epoch) {
            status = 'locked';
          } else if (now < cutOff) {
            status = 'waiting';
            waitUntil = cutOff;
          } else {
            status = 'ready';
          }
          break;
        case 'holder-claim':
          status = (epochStatus === 'Funded' || epochStatus === 'Settled') && holderReceipt > 0n
            ? 'ready'
            : 'locked';
          break;
        case 'lp-claim':
          status = (epochStatus === 'Funded' || epochStatus === 'Settled') && lpReceipt > 0n
            ? 'ready'
            : 'locked';
          break;
        default:
          status = 'ready';
      }
    }

    if (!isDone) allPreviousDone = false;
    return {
      ...definition,
      status,
      waitUntil,
      note,
    };
  });
}

export function deriveProgress(snapshot) {
  const steps = deriveStepStates(snapshot);
  const epoch = snapshot?.epoch ?? null;
  const now = Number(snapshot?.chainNow ?? 0);
  const cutOff = epoch ? Number(epoch.cutOff ?? 0) : null;
  const next = steps.find((step) => step.status === 'ready');
  const waiting = steps.find((step) => step.status === 'waiting');
  const expired = steps.some((step) => step.status === 'expired');
  const complete = steps.every((step) => step.status === 'done');
  const openStatus = epoch && String(epoch.status) === 'Open';
  return {
    steps,
    nextStep: next?.name ?? null,
    waitingStep: waiting?.name ?? null,
    complete,
    expired,
    cutoffPassed: Boolean(epoch) && now >= cutOff,
    cutoffRemaining: openStatus ? Math.max(0, cutOff - now) : null,
    waitRemaining: waiting ? Math.max(0, waiting.waitUntil - now) : null,
  };
}

function publicSession(session) {
  return {
    vault: session.vault,
    book: session.book,
    holder: session.holder,
    lp: session.lp,
    createdAt: Number(session.iat ?? session.createdAt ?? 0),
    expiresAt: Number(session.exp ?? session.expiresAt ?? 0),
  };
}

function keypairFromInput(secret, label) {
  const text = typeof secret === 'string' ? secret.trim() : '';
  if (!text) throw new SandboxError(400, `${label}Secret is required`);
  try {
    return Keypair.fromSecret(text);
  } catch {
    throw new SandboxError(400, `${label}Secret is not a valid Stellar secret key`);
  }
}

function contractForStep(name) {
  if (BOOK_STEPS.has(name)) return 'book';
  if (VAULT_STEPS.has(name)) return 'vault';
  return 'vault';
}

function serializeAmounts() {
  const amounts = {};
  for (const [key, value] of Object.entries(SANDBOX_AMOUNTS)) {
    amounts[key] = typeof value === 'bigint' ? value.toString() : value;
  }
  return {
    ...amounts,
    expected: {
      holderRwa: '0',
      holderUsdc: '99000000',
      holderReceipt: '0',
      lpUsdc: '101000000',
      lpReceipt: '0',
      vaultRwa: '0',
      vaultUsdc: '0',
      bookUsdc: '0',
    },
  };
}

export function createSandbox({
  deployment,
  env = process.env,
  chain = null,
  now = Date.now,
  sessionTtlSeconds = positiveNumber(env.DEMO_SANDBOX_TTL_SECONDS, DEFAULT_SESSION_TTL_SECONDS),
  cutoffSeconds = positiveNumber(env.DEMO_SANDBOX_CUTOFF_SECONDS, DEFAULT_CUTOFF_SECONDS),
} = {}) {
  const sandboxChain = chain ?? createStellarSandboxChain({ deployment, env });
  const ttl = Math.max(60, Math.floor(sessionTtlSeconds));
  const cutoff = Math.max(5, Math.floor(cutoffSeconds));
  const currentSeconds = () => Math.floor(now() / 1000);

  function secretStatus() {
    const source = sandboxChain.secretStatus ?? {};
    const status = {};
    for (const [role, name] of Object.entries(SANDBOX_ROLE_SECRET_NAMES)) {
      const value = source[role];
      status[role] = value === 'valid' || value === 'missing' || value === 'invalid'
        ? value
        : 'missing';
    }
    return status;
  }

  function secretFailures() {
    const status = secretStatus();
    const failures = [];
    for (const [role, name] of Object.entries(SANDBOX_ROLE_SECRET_NAMES)) {
      if (!secretStatusIsValid(status[role])) {
        failures.push({ role, name, status: status[role] });
      }
    }
    return failures;
  }

  function checkReady() {
    const failures = secretFailures();
    if (!failures.length) return;
    const first = failures[0];
    const verb = first.status === 'invalid' ? 'invalid' : 'missing';
    throw new SandboxError(500, `${verb} ${first.name} for sandbox writes`, {
      secrets: secretStatus(),
      missing: failures.map((failure) => failure.name),
    });
  }

  function meta() {
    const secrets = secretStatus();
    return {
      ready: Object.values(secrets).every(secretStatusIsValid),
      secrets,
      steps: SANDBOX_STEPS,
      amounts: serializeAmounts(),
      cutoffSeconds: cutoff,
      ttlSeconds: ttl,
      explorer: EXPLORER,
    };
  }

  function requireSession(token) {
    const text = typeof token === 'string' ? token.trim() : '';
    if (!text) throw new SandboxError(401, 'missing sandbox token');
    const payload = decodeSandboxToken(text, env);
    if (
      !payload
      || payload.v !== 1
      || typeof payload.vault !== 'string'
      || typeof payload.book !== 'string'
      || typeof payload.holder !== 'string'
      || typeof payload.lp !== 'string'
      || !Number.isFinite(Number(payload.exp))
    ) {
      throw new SandboxError(401, 'invalid sandbox token');
    }
    if (currentSeconds() >= Number(payload.exp)) {
      throw new SandboxError(410, 'sandbox session expired; start a new sandbox');
    }
    return payload;
  }

  function signingKeypair(step, session, { holderSecret, lpSecret }) {
    if (step.signer === 'holder') {
      const keypair = keypairFromInput(holderSecret, 'holder');
      if (keypair.publicKey() !== session.holder) {
        throw new SandboxError(403, 'holderSecret does not match this sandbox session');
      }
      return keypair;
    }
    if (step.signer === 'lp') {
      const keypair = keypairFromInput(lpSecret, 'lp');
      if (keypair.publicKey() !== session.lp) {
        throw new SandboxError(403, 'lpSecret does not match this sandbox session');
      }
      return keypair;
    }
    return null;
  }

  const sandbox = {
    meta,
    checkReady,
    hasStep: (name) => STEP_BY_NAME.has(name),
    steps: SANDBOX_STEPS,

    async createSession({ holderSecret, lpSecret } = {}) {
      checkReady();
      const holderKeypair = keypairFromInput(holderSecret, 'holder');
      const lpKeypair = keypairFromInput(lpSecret, 'lp');
      if (holderKeypair.publicKey() === lpKeypair.publicKey()) {
        throw new SandboxError(400, 'holder and LP must use different throwaway keys');
      }
      const created = await sandboxChain.createSession({ holderKeypair, lpKeypair });
      const iat = currentSeconds();
      const tokenPayload = {
        v: 1,
        vault: created.vault,
        book: created.book,
        holder: holderKeypair.publicKey(),
        lp: lpKeypair.publicKey(),
        iat,
        exp: iat + ttl,
      };
      const token = encodeSandboxToken(tokenPayload, env);
      const snapshot = await sandboxChain.readState({
        vault: tokenPayload.vault,
        book: tokenPayload.book,
        holder: tokenPayload.holder,
        lp: tokenPayload.lp,
      });
      return {
        ...meta(),
        token,
        session: publicSession(tokenPayload),
        snapshot,
        progress: deriveProgress(snapshot),
        txs: Array.isArray(created.txs) ? created.txs : [],
      };
    },

    async getState(token) {
      const session = requireSession(token);
      const snapshot = await sandboxChain.readState({
        vault: session.vault,
        book: session.book,
        holder: session.holder,
        lp: session.lp,
      });
      return {
        ...meta(),
        session: publicSession(session),
        snapshot,
        progress: deriveProgress(snapshot),
      };
    },

    async runStep({ token, name, holderSecret, lpSecret } = {}) {
      const step = STEP_BY_NAME.get(name);
      if (!step) throw new SandboxError(404, `unknown sandbox step '${name}'`);
      checkReady();
      const session = requireSession(token);
      const keypair = signingKeypair(step, session, { holderSecret, lpSecret });
      const sessionRef = {
        vault: session.vault,
        book: session.book,
        holder: session.holder,
        lp: session.lp,
      };

      const before = await sandboxChain.readState(sessionRef);
      const beforeProgress = deriveProgress(before);
      const stepState = beforeProgress.steps.find((candidate) => candidate.name === name);
      if (stepState.status === 'done') {
        throw new SandboxError(409, `${step.title} is already complete`, {
          step: name,
          status: 'done',
        });
      }
      if (stepState.status === 'locked') {
        const index = beforeProgress.steps.findIndex((candidate) => candidate.name === name);
        const previous = beforeProgress.steps.slice(0, index).find((candidate) => candidate.status !== 'done');
        throw new SandboxError(409, `${step.title} is locked until earlier steps are complete`, {
          step: name,
          status: 'locked',
          previousStep: previous?.name ?? null,
        });
      }
      if (stepState.status === 'waiting') {
        const waitSeconds = Math.max(0, Number(stepState.waitUntil) - Number(before.chainNow));
        throw new SandboxError(409, `${step.title} is waiting for the epoch cutoff`, {
          step: name,
          status: 'waiting',
          waitUntil: stepState.waitUntil,
          retryAfterMs: waitSeconds * 1000,
        });
      }
      if (stepState.status === 'expired') {
        throw new SandboxError(409, stepState.note ?? 'sandbox deposit window expired; start a new sandbox', {
          step: name,
          status: 'expired',
        });
      }

      const receipt = before.epoch?.receipt ?? null;
      let txResult;
      try {
        switch (name) {
          case 'open-epoch': {
            const ledgerNow = typeof sandboxChain.latestLedgerTime === 'function'
              ? await sandboxChain.latestLedgerTime()
              : before.chainNow;
            const cutOff = Number(ledgerNow) + cutoff;
            txResult = await sandboxChain.openEpoch({ session: sessionRef, cutOff });
            break;
          }
          case 'deposit':
            txResult = await sandboxChain.deposit({ session: sessionRef, holderKeypair: keypair });
            break;
          case 'register-receipt':
            if (!receipt) throw new SandboxError(409, 'epoch receipt is not available yet', { step: name, status: 'locked' });
            txResult = await sandboxChain.registerReceipt({ session: sessionRef, receipt });
            break;
          case 'post-bid':
            if (!receipt) throw new SandboxError(409, 'epoch receipt is not available yet', { step: name, status: 'locked' });
            txResult = await sandboxChain.postBid({ session: sessionRef, lpKeypair: keypair, receipt });
            break;
          case 'fill':
            txResult = await sandboxChain.fill({ session: sessionRef, holderKeypair: keypair });
            break;
          case 'close-epoch':
            txResult = await sandboxChain.closeEpoch({ session: sessionRef });
            break;
          case 'attest-nav':
            txResult = await sandboxChain.attestNav({ session: sessionRef });
            break;
          case 'fund-epoch':
            txResult = await sandboxChain.fundEpoch({ session: sessionRef });
            break;
          case 'holder-claim':
          case 'lp-claim':
            txResult = await sandboxChain.claim({ session: sessionRef, keypair });
            break;
          default:
            throw new SandboxError(404, `unknown sandbox step '${name}'`);
        }
      } catch (error) {
        if (error instanceof SandboxError) throw error;
        const decoded = decodeContractError(error, contractForStep(name));
        if (decoded) {
          const details = {
            ...decoded,
            hash: error.hash ?? null,
            explorer: error.explorer ?? null,
          };
          throw new SandboxError(
            422,
            `${step.title} rejected on-chain: ${decoded.name} (#${decoded.code})`,
            details,
          );
        }
        const message = String(error?.message ?? error);
        const details = {
          hash: error?.hash ?? null,
          explorer: error?.explorer ?? null,
        };
        throw new SandboxError(500, message, details);
      }

      const txs = Array.isArray(txResult) ? txResult.filter(Boolean) : txResult ? [txResult] : [];
      const snapshot = await sandboxChain.readState(sessionRef);
      return {
        ...meta(),
        session: publicSession(session),
        snapshot,
        progress: deriveProgress(snapshot),
        step: {
          name,
          title: step.title,
          signer: step.signer,
          txs,
        },
        txs,
      };
    },
  };

  return sandbox;
}
