// FIX-2878.
/**
 * The model check a first claim runs, on the paths a run never reaches.
 *
 * Why it matters: the check's answer is frozen for the task's whole life. A
 * claim that was stopped while it waited for the harness's list must freeze
 * nothing, or the task would keep a refusal no list ever gave.
 */
import { describe, expect, it } from "vitest";
import type { Harness } from "@flow-state-dev/core/harness";
import { checkTaskModel } from "../src/kit/model-check";

const harness = (models: Harness["models"]): Harness => ({ id: "codex", agent: () => ({}) as never, readiness: async () => ({ ready: true }), pass: [], defaultModel: "gpt-6-luna", models });

describe("the first claim's model check", () => {
  it("throws for a claim stopped while it waited for the list, refusing nothing", async () => {
    const stop = new AbortController();
    const waiting = harness(
      ({ signal } = {}) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const checked = checkTaskModel(waiting, "gpt-7", stop.signal);
    stop.abort(new Error("stopped"));
    await expect(checked).rejects.toThrow("stopped");
  });
});
