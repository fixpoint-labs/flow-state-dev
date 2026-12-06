/**
 * Constant-time string comparison shared by every secret and signature check
 * (the webhook and HMAC verifiers, the bearer-secret resolver, push tickets,
 * and the Vercel scheduler route). Kept in one place so every check uses the
 * same timing-oracle-resistant comparison.
 */
import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time string comparison of a caller-supplied value against the
 * expected one. The byte compare always runs over the expected value's
 * length (the provided value is truncated or zero-padded to it), so neither
 * a content nor a length mismatch returns faster, and probing with inputs of
 * different lengths reveals nothing about the expected length. The lengths
 * are checked separately, and a final `&` (not `&&`) avoids a shortcut.
 */
export function constantTimeStringEqual(provided: string, expected: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf-8");
  const providedBuf = Buffer.from(provided, "utf-8");
  const padded = Buffer.alloc(expectedBuf.length);
  providedBuf.copy(padded, 0, 0, expectedBuf.length);
  const sameContent = timingSafeEqual(padded, expectedBuf);
  const sameLength = providedBuf.length === expectedBuf.length;
  return Boolean(Number(sameContent) & Number(sameLength));
}
