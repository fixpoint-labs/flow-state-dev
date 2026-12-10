// FIX-3176 (epic FIX-3165, A1 reopened: option b).
/**
 * The hash a trust grant records over the `trustedOnly` values the operator
 * confirmed: SHA-256 over JSON with every object's keys sorted, so the same
 * values always hash the same, whatever order a file wrote them in.
 *
 * Host only (`node:crypto`); `trusted-only.ts` stays importable by a plugin build.
 */
import { createHash } from "node:crypto";

/** `value` as JSON with each object's keys sorted, at any depth. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The hex SHA-256 of `value`'s sorted-key JSON. */
export function valueHash(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}
