import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import {
  crc16Xmodem,
  encodeStrKey,
  generateSandboxKeypair,
  sandboxKeysSupported,
} from '../../web/public/sandbox-keys.js';

test('WebCrypto Ed25519 throwaway keys are valid Stellar StrKeys', async () => {
  assert.equal(sandboxKeysSupported(), true);
  const first = await generateSandboxKeypair();
  const second = await generateSandboxKeypair();
  assert.match(first.secret, /^S[A-Z2-7]{55}$/);
  assert.match(first.publicKey, /^G[A-Z2-7]{55}$/);
  assert.equal(Keypair.fromSecret(first.secret).publicKey(), first.publicKey);
  assert.equal(Keypair.fromSecret(second.secret).publicKey(), second.publicKey);
  assert.notEqual(first.secret, second.secret);
  assert.notEqual(first.publicKey, second.publicKey);
});

test('StrKey checksum matches CRC16-XModem and rejects altered payloads', () => {
  const seed = new Uint8Array(32).fill(7);
  const secret = encodeStrKey(0x90, seed);
  assert.match(secret, /^S[A-Z2-7]{55}$/);
  const decoded = Keypair.fromSecret(secret);
  assert.equal(decoded.secret(), secret);
  assert.equal(crc16Xmodem(new TextEncoder().encode('123456789')), 0x31c3);

  const publicKey = encodeStrKey(0x30, new Uint8Array(32).fill(9));
  assert.match(publicKey, /^G[A-Z2-7]{55}$/);
  const tampered = `${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`;
  assert.throws(() => Keypair.fromSecret(tampered));
});

test('unsupported WebCrypto surfaces a readable error', async () => {
  assert.equal(sandboxKeysSupported({}), false);
  await assert.rejects(() => generateSandboxKeypair({}), /WebCrypto is unavailable/);
  await assert.rejects(
    () => generateSandboxKeypair({ subtle: { generateKey: async () => { throw new Error('no ed25519'); } } }),
    /Ed25519 key generation is unavailable/,
  );
});
