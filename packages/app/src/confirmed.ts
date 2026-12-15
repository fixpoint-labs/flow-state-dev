// FIX-3176 (epic FIX-3165, A1 (b)).
/**
 * The hash a trust grant records over the `trustedOnly` values the operator
 * confirmed: SHA-256 over core's canonical JSON (object keys sorted at any
 * depth), so the same values always hash the same, whatever order a file
 * wrote them in. Values parsed from `settings.json` are always plain JSON.
 *
 * Host only (`node:crypto`); `trusted-only.ts` stays importable by a plugin build.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "@flow-state-dev/core/helpers";

/** The hex SHA-256 of `value`'s canonical JSON. */
export function valueHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}
