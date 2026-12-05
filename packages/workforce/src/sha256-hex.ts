/**
 * The one SHA-256 digest workforce keys rows and ids by. Its output is stored
 * (routine keys, subscription ids, chain keys, fingerprints, derived session
 * ids), so the encoding (UTF-8 text in, lower-case hex of the leading bytes
 * out) must never change.
 */

/** Lower-case hex of the first `bytes` bytes of the SHA-256 of `text` (UTF-8). Refuses a runtime with no Web Crypto. */
export async function sha256Hex(text: string, bytes: number): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle === undefined) {
    throw new Error("A workforce digest needs Web Crypto (globalThis.crypto.subtle), which this runtime doesn't provide.");
  }
  const digest = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let hex = "";
  for (const byte of digest.subarray(0, bytes)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}
