/**
 * The digests workforce stores or compares (a declared routine's key, a
 * failure's fingerprint, a derived worker-session id) are pinned to fixed
 * values: a change to how they are hashed would orphan every stored row keyed
 * by the old value.
 */
import { describe, expect, it } from "vitest";
import { fingerprintOf } from "../src/error-reporter/fingerprint";
import { declaredRoutineKey } from "../src/routines/routines";
import { sha256Hex } from "../src/sha256-hex";
import { deriveWorkerSessionId } from "../src/workers/derive-session-id";

describe("stored digests", () => {
  it("hexes the leading bytes of the standard SHA-256", async () => {
    expect(await sha256Hex("abc", 8)).toBe("ba7816bf8f01cfea");
  });

  it("keeps a declared routine's stored key", async () => {
    expect(await declaredRoutineKey("nightly")).toBe("cfg_73509fab957a937635b33754");
  });

  it("keeps a failure's fingerprint", async () => {
    const parts = { flowKind: "coordinator", actionName: "run", blockPath: "root/step[2]", code: "BLOCK_FAILED", message: "boom" };
    expect(await fingerprintOf(parts)).toBe("be57befe8893d1641321a04d63841581");
  });

  it("keeps a derived worker-session id", async () => {
    const id = await deriveWorkerSessionId({ userId: "alice", orgId: "acme", flow: "workforce-worker", criteria: { worker: "scribe" } });
    expect(id).toBe("wks_b2c57dbc5c0165ae7da93b36a29aff81499f0b21");
  });
});
