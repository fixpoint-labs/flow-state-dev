/**
 * Tool-executor suspension control-flow (FIX-814).
 *
 * `runWithRetryPolicy` must NEVER retry a suspension signal — retrying would
 * re-enter the gate under the configured policy before the generator loop can
 * surface it (or convert a rejection into the denial result). This holds even
 * when a retry policy with no `retryableErrors` allowlist would otherwise
 * retry every error.
 */
import { describe, it, expect, vi } from "vitest";
import { mergeRetryPolicy, runWithRetryPolicy } from "../src/helpers/retry-policy";
import {
  SuspensionError,
  SuspensionRejectedError,
  SuspensionTimeoutError,
} from "../src/errors/suspension-error";

describe("runWithRetryPolicy — suspension bail (FIX-814)", () => {
  it("does not retry a SuspensionError even with a permissive retry policy", async () => {
    const run = vi.fn(async () => {
      throw new SuspensionError({ suspensionId: "s1", reason: "approval" });
    });
    await expect(
      runWithRetryPolicy(run, mergeRetryPolicy({ maxAttempts: 5, baseDelayMs: 0 }, undefined))
    ).rejects.toBeInstanceOf(SuspensionError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not retry a SuspensionRejectedError even with a permissive retry policy", async () => {
    const run = vi.fn(async () => {
      throw new SuspensionRejectedError("s1", "alice");
    });
    await expect(
      runWithRetryPolicy(run, mergeRetryPolicy({ maxAttempts: 5, baseDelayMs: 0 }, undefined))
    ).rejects.toBeInstanceOf(SuspensionRejectedError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not retry a SuspensionTimeoutError even with a permissive retry policy", async () => {
    const run = vi.fn(async () => {
      throw new SuspensionTimeoutError("s1");
    });
    await expect(
      runWithRetryPolicy(run, mergeRetryPolicy({ maxAttempts: 5, baseDelayMs: 0 }, undefined))
    ).rejects.toBeInstanceOf(SuspensionTimeoutError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("still retries an ordinary error under the same policy (control)", async () => {
    let attempts = 0;
    const run = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("transient");
      return "ok";
    });
    await expect(
      runWithRetryPolicy(run, mergeRetryPolicy({ maxAttempts: 5, baseDelayMs: 0 }, undefined))
    ).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });
});
