import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import {
  SANDBOX_STEPS,
  SandboxError,
  createSandbox,
  decodeContractError,
  decodeSandboxToken,
  deriveProgress,
  deriveStepStates,
  encodeSandboxToken,
} from '../../web/sandbox-core.mjs';

function tokenEnv() {
  return {
    DEMO_ADMIN_SECRET: Keypair.random().secret(),
    DEMO_AGENT_SECRET: Keypair.random().secret(),
  };
}

function hostError(contract, code) {
  const raw = `HostError: Error(Contract, #${code})`;
  const error = new Error(raw);
  error.rawMessage = raw;
  return error;
}

function makeFakeChain({ secretStatus } = {}) {
  const now = { value: 1_000_000 };
  const snapshot = {
    chainNow: now.value,
    vault: { nextEpochId: '1', openEpochId: null },
    epoch: null,
    nav: null,
    book: { nextBidId: '1', isRegistered: false, bid: null, bids: [] },
    balances: {
      holderRwa: '100000000',
      holderUsdc: '0',
      holderReceipt: '0',
      lpUsdc: '100000000',
      lpReceipt: '0',
      vaultRwa: '0',
      vaultUsdc: '0',
      bookUsdc: '0',
    },
  };
  const calls = [];
  let holderPublic = null;
  let lpPublic = null;
  let txNumber = 0;

  function tx(label) {
    txNumber += 1;
    const hash = String(txNumber).padStart(64, 'a');
    return { label, hash, explorer: `https://stellar.expert/explorer/testnet/tx/${hash}` };
  }

  const chain = {
    secretStatus: secretStatus ?? { admin: 'valid', agent: 'valid', rwaIssuer: 'valid', usdcIssuer: 'valid' },
    calls,
    snapshot,
    now,
    advance(seconds) {
      now.value += seconds;
      snapshot.chainNow = now.value;
    },
    async createSession({ holderKeypair, lpKeypair }) {
      holderPublic = holderKeypair.publicKey();
      lpPublic = lpKeypair.publicKey();
      calls.push(['createSession', holderPublic, lpPublic]);
      snapshot.chainNow = now.value;
      return {
        vault: `C${'A'.repeat(55)}`,
        book: `C${'B'.repeat(55)}`,
        holder: holderPublic,
        lp: lpPublic,
        txs: [tx('Deploy session contracts')],
      };
    },
    async readState() {
      snapshot.chainNow = now.value;
      return JSON.parse(JSON.stringify(snapshot));
    },
    async latestLedgerTime() {
      return now.value;
    },
    async openEpoch({ session, cutOff }) {
      calls.push(['openEpoch', session.vault, cutOff]);
      snapshot.vault.openEpochId = '1';
      snapshot.vault.nextEpochId = '2';
      snapshot.epoch = {
        id: '1',
        receipt: `C${'R'.repeat(55)}`,
        status: 'Open',
        cutOff,
        cap: '1000000000',
        totalUnits: '0',
        openedAt: now.value,
        closedAt: null,
        payout: '0',
        navUsed: '0',
        navAsOf: 0,
        fundedAt: null,
        claimedUnits: '0',
        claimedUsdc: '0',
        settledAt: null,
      };
      return tx('Open epoch');
    },
    async deposit({ holderKeypair }) {
      calls.push(['deposit', holderKeypair.publicKey()]);
      if (!snapshot.epoch) throw hostError('vault', 5);
      if (now.value >= snapshot.epoch.cutOff) throw hostError('vault', 10);
      snapshot.balances.holderRwa = '0';
      snapshot.balances.holderReceipt = '100000000';
      snapshot.balances.vaultRwa = '100000000';
      snapshot.epoch.totalUnits = '100000000';
      return tx('Deposit 10 mock UNQRWA');
    },
    async registerReceipt({ receipt }) {
      calls.push(['registerReceipt', receipt]);
      snapshot.book.isRegistered = true;
      return tx('Register receipt market');
    },
    async postBid({ lpKeypair, receipt }) {
      calls.push(['postBid', lpKeypair.publicKey(), receipt]);
      snapshot.book.bid = {
        id: '1',
        lp: lpKeypair.publicKey(),
        receipt,
        priceBps: 9_000,
        usdcCap: '9000000',
        usdcRemaining: '9000000',
        createdAt: now.value,
        active: true,
      };
      snapshot.book.bids = [snapshot.book.bid];
      snapshot.book.nextBidId = '2';
      snapshot.balances.lpUsdc = '91000000';
      snapshot.balances.bookUsdc = '9000000';
      return tx('Post 90% bid');
    },
    async fill({ holderKeypair }) {
      calls.push(['fill', holderKeypair.publicKey()]);
      const bid = snapshot.book.bid;
      if (!bid || bid.active === false) throw hostError('book', 7);
      snapshot.balances.holderReceipt = '90000000';
      snapshot.balances.lpReceipt = '10000000';
      snapshot.balances.holderUsdc = '9000000';
      snapshot.balances.bookUsdc = '0';
      bid.usdcRemaining = '0';
      bid.active = false;
      snapshot.book.bids = [];
      return tx('Fill 1 receipt');
    },
    async closeEpoch() {
      calls.push(['closeEpoch']);
      if (now.value < snapshot.epoch.cutOff) throw hostError('vault', 7);
      snapshot.epoch.status = 'Closed';
      snapshot.epoch.closedAt = now.value;
      snapshot.vault.openEpochId = null;
      return tx('Close epoch');
    },
    async attestNav() {
      calls.push(['attestNav']);
      snapshot.nav = { value: '10000000', asOf: now.value };
      snapshot.epoch.navAsOf = now.value;
      return tx('Attest NAV 1.00');
    },
    async fundEpoch() {
      calls.push(['fundEpoch']);
      snapshot.epoch.status = 'Funded';
      snapshot.epoch.fundedAt = now.value;
      snapshot.epoch.payout = '100000000';
      snapshot.epoch.navUsed = '10000000';
      snapshot.balances.vaultRwa = '0';
      snapshot.balances.vaultUsdc = '100000000';
      return tx('Fund epoch with 10 mock UNQUSD');
    },
    async claim({ keypair }) {
      const publicKey = keypair.publicKey();
      calls.push(['claim', publicKey]);
      if (publicKey === holderPublic) {
        snapshot.balances.holderReceipt = '0';
        snapshot.balances.holderUsdc = '99000000';
        snapshot.balances.vaultUsdc = '10000000';
        snapshot.epoch.claimedUnits = '90000000';
        snapshot.epoch.claimedUsdc = '90000000';
        return tx('Holder claim 9 receipts');
      }
      if (publicKey === lpPublic) {
        snapshot.balances.lpReceipt = '0';
        snapshot.balances.lpUsdc = '101000000';
        snapshot.balances.vaultUsdc = '0';
        snapshot.epoch.claimedUnits = '100000000';
        snapshot.epoch.claimedUsdc = '100000000';
        snapshot.epoch.status = 'Settled';
        snapshot.epoch.settledAt = now.value;
        return tx('LP claim 1 receipt');
      }
      throw hostError('vault', 23);
    },
  };
  return chain;
}

test('sandbox token codec signs, verifies, and rejects tampering or another key', () => {
  const env = tokenEnv();
  const payload = {
    v: 1,
    vault: `C${'A'.repeat(55)}`,
    book: `C${'B'.repeat(55)}`,
    holder: Keypair.random().publicKey(),
    lp: Keypair.random().publicKey(),
    iat: 100,
    exp: 200,
  };
  const token = encodeSandboxToken(payload, env);
  assert.equal(token.split('.').length, 2);
  assert.deepEqual(decodeSandboxToken(token, env), payload);
  assert.equal(decodeSandboxToken(`${token}x`, env), null);
  assert.equal(decodeSandboxToken('', env), null);
  assert.equal(decodeSandboxToken(token, tokenEnv()), null);

  const [, signature] = token.split('.');
  const tampered = Buffer.from(JSON.stringify({ ...payload, vault: `C${'Z'.repeat(55)}` })).toString('base64url');
  assert.equal(decodeSandboxToken(`${tampered}.${signature}`, env), null);
});

test('meta reports readiness, env override, steps, and expected settlement', () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const meta = sandbox.meta();
  assert.equal(meta.ready, true);
  assert.deepEqual(meta.secrets, { admin: 'valid', agent: 'valid', rwaIssuer: 'valid', usdcIssuer: 'valid' });
  assert.equal(meta.cutoffSeconds, 45);
  assert.equal(meta.ttlSeconds, 1_800);
  assert.equal(meta.steps.length, 10);
  assert.deepEqual(meta.steps.map((step) => step.name), SANDBOX_STEPS.map((step) => step.name));
  assert.equal(meta.amounts.expected.holderUsdc, '99000000');
  assert.equal(meta.amounts.expected.lpUsdc, '101000000');
  assert.equal(meta.amounts.expected.bookUsdc, '0');
  assert.equal(sandbox.hasStep('fill'), true);
  assert.equal(sandbox.hasStep('toString'), false);

  const custom = createSandbox({
    env: { ...env, DEMO_SANDBOX_CUTOFF_SECONDS: '60', DEMO_SANDBOX_TTL_SECONDS: '900' },
    chain: fake,
    now: () => 1_700_000_000_000,
  });
  assert.equal(custom.meta().cutoffSeconds, 60);
  assert.equal(custom.meta().ttlSeconds, 900);
});

test('missing secrets fail closed before creating a session', async () => {
  const missing = { admin: 'missing', agent: 'missing', rwaIssuer: 'missing', usdcIssuer: 'missing' };
  const fake = makeFakeChain({ secretStatus: missing });
  const sandbox = createSandbox({ env: {}, chain: fake, now: () => 1_700_000_000_000 });
  const meta = sandbox.meta();
  assert.equal(meta.ready, false);
  assert.deepEqual(meta.secrets, missing);
  assert.throws(
    () => sandbox.checkReady(),
    (error) => error instanceof SandboxError
      && error.statusCode === 500
      && /^missing DEMO_ADMIN_SECRET for sandbox writes$/.test(error.message),
  );
  const holder = Keypair.random();
  const lp = Keypair.random();
  await assert.rejects(
    () => sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() }),
    /missing DEMO_ADMIN_SECRET for sandbox writes/,
  );
  assert.equal(fake.calls.length, 0);
});

test('session creation validates throwaway keys and keeps secrets out of the token', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const holder = Keypair.random();
  const lp = Keypair.random();

  await assert.rejects(
    () => sandbox.createSession({ holderSecret: 'not-a-secret', lpSecret: lp.secret() }),
    (error) => error.statusCode === 400 && /holderSecret is not a valid Stellar secret key/.test(error.message),
  );
  await assert.rejects(
    () => sandbox.createSession({ holderSecret: '', lpSecret: lp.secret() }),
    (error) => error.statusCode === 400 && /holderSecret is required/.test(error.message),
  );
  await assert.rejects(
    () => sandbox.createSession({ holderSecret: holder.secret(), lpSecret: holder.secret() }),
    (error) => error.statusCode === 400 && /different throwaway keys/.test(error.message),
  );
  assert.equal(fake.calls.length, 0);

  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });
  assert.equal(created.ready, true);
  assert.equal(created.ready, true);
  assert.match(created.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(created.session.holder, holder.publicKey());
  assert.equal(created.session.lp, lp.publicKey());
  assert.equal(created.session.createdAt, 1_700_000_000);
  assert.equal(created.session.expiresAt, 1_700_001_800);
  assert.equal(created.txs.length, 1);
  assert.equal(created.progress.nextStep, 'open-epoch');
  assert.equal(created.progress.steps[0].status, 'ready');
  assert.ok(created.progress.steps.slice(1).every((step) => step.status === 'locked'));

  const decoded = decodeSandboxToken(created.token, env);
  assert.deepEqual(Object.keys(decoded).sort(), ['book', 'exp', 'holder', 'iat', 'lp', 'v', 'vault']);
  assert.equal(decoded.holder, holder.publicKey());
  assert.equal(decoded.lp, lp.publicKey());
  assert.equal(JSON.stringify(decoded).includes(holder.secret()), false);
  assert.equal(JSON.stringify(decoded).includes(lp.secret()), false);
  assert.equal(JSON.stringify(created).includes(holder.secret()), false);
  assert.equal(JSON.stringify(created).includes(lp.secret()), false);
});

test('session tokens expire and tampered tokens are rejected', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  let clock = 1_700_000_000_000;
  const sandbox = createSandbox({ env, chain: fake, now: () => clock });
  const holder = Keypair.random();
  const lp = Keypair.random();
  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });

  await assert.rejects(() => sandbox.getState(''), (error) => error.statusCode === 401);
  await assert.rejects(() => sandbox.getState(`${created.token}x`), (error) => error.statusCode === 401);
  const state = await sandbox.getState(created.token);
  assert.equal(state.progress.nextStep, 'open-epoch');

  clock += 1_800 * 1000;
  await assert.rejects(
    () => sandbox.getState(created.token),
    (error) => error.statusCode === 410 && /expired/.test(error.message),
  );
});

test('step gating rejects locked, done, unknown, and wrong-key actions', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const holder = Keypair.random();
  const lp = Keypair.random();
  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });

  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'toString' }),
    (error) => error.statusCode === 404 && /unknown sandbox step/.test(error.message),
  );
  await assert.rejects(
    () => sandbox.runStep({ token: '', name: 'open-epoch' }),
    (error) => error.statusCode === 401 && /missing sandbox token/.test(error.message),
  );
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'deposit', holderSecret: holder.secret() }),
    (error) => error.statusCode === 409
      && error.details.status === 'locked'
      && error.details.previousStep === 'open-epoch',
  );
  assert.equal(fake.calls.filter(([name]) => name === 'deposit').length, 0);

  await sandbox.runStep({ token: created.token, name: 'open-epoch' });
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'open-epoch' }),
    (error) => error.statusCode === 409 && error.details.status === 'done',
  );
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'deposit' }),
    (error) => error.statusCode === 400 && /holderSecret is required/.test(error.message),
  );
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'deposit', holderSecret: lp.secret() }),
    (error) => error.statusCode === 403 && /holderSecret does not match/.test(error.message),
  );

  await sandbox.runStep({ token: created.token, name: 'deposit', holderSecret: holder.secret() });
  await sandbox.runStep({ token: created.token, name: 'register-receipt' });
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'post-bid', lpSecret: holder.secret() }),
    (error) => error.statusCode === 403 && /lpSecret does not match/.test(error.message),
  );
  await sandbox.runStep({ token: created.token, name: 'post-bid', lpSecret: lp.secret() });
  await sandbox.runStep({ token: created.token, name: 'fill', holderSecret: holder.secret() });
});

test('full ten-step lifecycle settles with the expected balances', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const holder = Keypair.random();
  const lp = Keypair.random();
  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });
  const token = created.token;

  const opened = await sandbox.runStep({ token, name: 'open-epoch' });
  const openCall = fake.calls.find(([name]) => name === 'openEpoch');
  assert.equal(openCall[2], fake.now.value + 45);
  assert.equal(opened.snapshot.epoch.cutOff, fake.now.value + 45);
  assert.equal(opened.progress.nextStep, 'deposit');
  assert.equal(opened.progress.cutoffRemaining, 45);
  assert.equal(opened.step.name, 'open-epoch');
  assert.equal(opened.step.title, 'Open epoch');
  assert.equal(opened.txs.length, 1);

  const deposited = await sandbox.runStep({ token, name: 'deposit', holderSecret: holder.secret() });
  assert.equal(deposited.progress.nextStep, 'register-receipt');
  assert.equal(fake.calls.find(([name]) => name === 'deposit')[1], holder.publicKey());

  const registered = await sandbox.runStep({ token, name: 'register-receipt' });
  assert.equal(registered.progress.nextStep, 'post-bid');

  const posted = await sandbox.runStep({ token, name: 'post-bid', lpSecret: lp.secret() });
  assert.equal(posted.progress.nextStep, 'fill');
  assert.equal(fake.calls.find(([name]) => name === 'postBid')[1], lp.publicKey());

  const filled = await sandbox.runStep({ token, name: 'fill', holderSecret: holder.secret() });
  assert.equal(filled.progress.waitingStep, 'close-epoch');
  assert.equal(filled.progress.nextStep, null);
  const waiting = filled.progress.steps.find((step) => step.name === 'close-epoch');
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.waitUntil, fake.now.value + 45);

  await assert.rejects(
    () => sandbox.runStep({ token, name: 'close-epoch' }),
    (error) => error.statusCode === 409
      && error.details.status === 'waiting'
      && error.details.retryAfterMs === 45_000
      && error.details.waitUntil === fake.now.value + 45,
  );
  assert.equal(fake.calls.filter(([name]) => name === 'closeEpoch').length, 0);

  fake.advance(45);
  const closed = await sandbox.runStep({ token, name: 'close-epoch' });
  assert.equal(closed.progress.nextStep, 'attest-nav');
  const attested = await sandbox.runStep({ token, name: 'attest-nav' });
  assert.equal(attested.progress.nextStep, 'fund-epoch');
  const funded = await sandbox.runStep({ token, name: 'fund-epoch' });
  assert.equal(funded.progress.nextStep, 'holder-claim');
  const holderClaimed = await sandbox.runStep({ token, name: 'holder-claim', holderSecret: holder.secret() });
  assert.equal(holderClaimed.progress.nextStep, 'lp-claim');
  await assert.rejects(
    () => sandbox.runStep({ token, name: 'holder-claim', holderSecret: holder.secret() }),
    (error) => error.statusCode === 409 && error.details.status === 'done',
  );

  const settled = await sandbox.runStep({ token, name: 'lp-claim', lpSecret: lp.secret() });
  assert.equal(settled.progress.complete, true);
  assert.equal(settled.progress.nextStep, null);
  assert.equal(settled.step.title, 'LP claims 1 receipt');
  assert.equal(settled.step.txs.length, 1);
  assert.equal(settled.snapshot.epoch.status, 'Settled');
  assert.equal(settled.snapshot.epoch.claimedUnits, '100000000');
  assert.equal(settled.snapshot.epoch.claimedUsdc, '100000000');
  assert.equal(settled.snapshot.balances.holderRwa, '0');
  assert.equal(settled.snapshot.balances.holderUsdc, '99000000');
  assert.equal(settled.snapshot.balances.holderReceipt, '0');
  assert.equal(settled.snapshot.balances.lpUsdc, '101000000');
  assert.equal(settled.snapshot.balances.lpReceipt, '0');
  assert.equal(settled.snapshot.balances.vaultRwa, '0');
  assert.equal(settled.snapshot.balances.vaultUsdc, '0');
  assert.equal(settled.snapshot.balances.bookUsdc, '0');
});

test('missed deposit cutoff expires the session without sending a transaction', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const holder = Keypair.random();
  const lp = Keypair.random();
  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });
  await sandbox.runStep({ token: created.token, name: 'open-epoch' });
  fake.advance(46);
  const state = await sandbox.getState(created.token);
  assert.equal(state.progress.expired, true);
  assert.equal(state.progress.cutoffPassed, true);
  const deposit = state.progress.steps.find((step) => step.name === 'deposit');
  assert.equal(deposit.status, 'expired');
  assert.match(deposit.note, /Deposit window closed/);
  assert.ok(state.progress.steps.slice(2).every((step) => step.status === 'locked'));

  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'deposit', holderSecret: holder.secret() }),
    (error) => error.statusCode === 409 && error.details.status === 'expired',
  );
  assert.equal(fake.calls.filter(([name]) => name === 'deposit').length, 0);
});

test('contract rejections decode to stable error names and explorer links', async () => {
  const env = tokenEnv();
  const fake = makeFakeChain();
  const sandbox = createSandbox({ env, chain: fake, now: () => 1_700_000_000_000 });
  const holder = Keypair.random();
  const lp = Keypair.random();
  const created = await sandbox.createSession({ holderSecret: holder.secret(), lpSecret: lp.secret() });
  for (const [name, args] of [
    ['open-epoch', {}],
    ['deposit', { holderSecret: holder.secret() }],
    ['register-receipt', {}],
    ['post-bid', { lpSecret: lp.secret() }],
  ]) {
    await sandbox.runStep({ token: created.token, name, ...args });
  }
  fake.fill = async () => {
    const raw = 'HostError: Error(Contract, #11)';
    const error = new Error(`Fill 1 receipt: ${raw}`);
    error.rawMessage = raw;
    error.hash = 'abc123';
    error.explorer = 'https://stellar.expert/explorer/testnet/tx/abc123';
    throw error;
  };
  await assert.rejects(
    () => sandbox.runStep({ token: created.token, name: 'fill', holderSecret: holder.secret() }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.message, 'Fill 1 receipt rejected on-chain: Slippage (#11)');
      assert.deepEqual(error.details, {
        contract: 'book',
        code: 11,
        name: 'Slippage',
        message: 'Error(Contract, #11)',
        hash: 'abc123',
        explorer: 'https://stellar.expert/explorer/testnet/tx/abc123',
      });
      return true;
    },
  );

  assert.deepEqual(decodeContractError(new Error('Error(Contract, #10)'), 'vault'), {
    contract: 'vault',
    code: 10,
    name: 'CutOffPassed',
    message: 'Error(Contract, #10)',
  });
  assert.equal(decodeContractError(new Error('Error(Contract, #2)'), 'receipt').name, 'InsufficientBalance');
  assert.equal(decodeContractError(new Error('plain network failure'), 'vault'), null);
});

test('deriveStepStates and deriveProgress stay pure over snapshots', () => {
  const initial = makeFakeChain().snapshot;
  const initialSteps = deriveStepStates(initial);
  assert.equal(initialSteps[0].status, 'ready');
  assert.ok(initialSteps.slice(1).every((step) => step.status === 'locked'));
  assert.equal(deriveProgress(initial).nextStep, 'open-epoch');

  const openSnapshot = {
    ...initial,
    chainNow: 1_000_010,
    vault: { nextEpochId: '2', openEpochId: '1' },
    epoch: {
      id: '1',
      receipt: `C${'R'.repeat(55)}`,
      status: 'Open',
      cutOff: 1_000_045,
      totalUnits: '0',
      claimedUnits: '0',
      claimedUsdc: '0',
      payout: '0',
      navUsed: '0',
      closedAt: null,
      fundedAt: null,
      settledAt: null,
    },
  };
  const openProgress = deriveProgress(openSnapshot);
  assert.equal(openProgress.steps[0].status, 'done');
  assert.equal(openProgress.steps[1].status, 'ready');
  assert.equal(openProgress.nextStep, 'deposit');
  assert.equal(openProgress.cutoffRemaining, 35);
  assert.equal(openProgress.expired, false);
});
