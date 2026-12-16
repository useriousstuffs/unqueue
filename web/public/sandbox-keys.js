// Browser-side throwaway Stellar key generation for the guided sandbox.
//
// Uses WebCrypto Ed25519 (no CDN, no dependency, no wallet extension). The
// private key never leaves the browser except as the Stellar secret sent to the
// sandbox API to sign a visitor's own testnet transactions; the server derives
// the public keys itself and never stores or returns the secret.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ED25519_SEED_VERSION = 0x90; // 'S' StrKey version byte (18 << 3)
const ED25519_PUBLIC_VERSION = 0x30; // 'G' StrKey version byte (6 << 3)

export function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xffff) : ((crc << 1) & 0xffff);
    }
  }
  return crc;
}

function base32Encode(bytes) {
  let output = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function encodeStrKey(versionByte, payload) {
  const data = new Uint8Array(1 + payload.length + 2);
  data[0] = versionByte;
  data.set(payload, 1);
  const checksum = crc16Xmodem(data.subarray(0, 1 + payload.length));
  data[1 + payload.length] = checksum & 0xff;
  data[2 + payload.length] = (checksum >> 8) & 0xff;
  return base32Encode(data);
}

export function sandboxKeysSupported(cryptoApi = globalThis.crypto) {
  return Boolean(cryptoApi?.subtle?.generateKey);
}

export async function generateSandboxKeypair(cryptoApi = globalThis.crypto) {
  if (!sandboxKeysSupported(cryptoApi)) {
    throw new Error('WebCrypto is unavailable; use a modern browser over HTTPS or localhost');
  }
  let pair;
  try {
    pair = await cryptoApi.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  } catch (error) {
    throw new Error(`Ed25519 key generation is unavailable in this browser (${error?.message ?? error})`);
  }
  const pkcs8 = new Uint8Array(await cryptoApi.subtle.exportKey('pkcs8', pair.privateKey));
  if (pkcs8.length !== 48) {
    throw new Error(`unexpected Ed25519 PKCS#8 length: ${pkcs8.length}`);
  }
  const seed = pkcs8.slice(-32);
  const rawPublic = new Uint8Array(await cryptoApi.subtle.exportKey('raw', pair.publicKey));
  if (rawPublic.length !== 32) {
    throw new Error(`unexpected Ed25519 public key length: ${rawPublic.length}`);
  }
  return {
    secret: encodeStrKey(ED25519_SEED_VERSION, seed),
    publicKey: encodeStrKey(ED25519_PUBLIC_VERSION, rawPublic),
  };
}
