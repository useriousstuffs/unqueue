import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

/** Return SHA-256 for a compiled contract Wasm file. */
export async function wasmSha256(path) {
  const bytes = await readFile(path);
  return createHash('sha256').update(bytes).digest('hex');
}

/** Assert that the three release Wasm artifacts exist and are non-empty. */
export async function assertWasmArtifacts(root) {
  const names = ['epoch_receipt.wasm', 'redemption_vault.wasm', 'discount_book.wasm'];
  const results = [];
  for (const name of names) {
    const path = new URL(`../target/wasm32v1-none/release/${name}`, root).pathname;
    const bytes = await readFile(path);
    if (bytes.length === 0) throw new Error(`empty Wasm artifact: ${name}`);
    results.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  return results;
}
