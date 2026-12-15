import test from 'node:test';
import assert from 'node:assert/strict';
import { wasmSha256 } from './wasm.mjs';

test('wasmSha256 is deterministic for a local file', async () => {
  const first = await wasmSha256(new URL('../../Cargo.toml', import.meta.url));
  const second = await wasmSha256(new URL('../../Cargo.toml', import.meta.url));
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(first, second);
});
