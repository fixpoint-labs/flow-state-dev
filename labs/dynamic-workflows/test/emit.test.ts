/**
 * Source mode: the emitted file is the committed one (so it never drifts from the config), and it
 * runs to the same output as the compiled sequencer.
 */
import { readFileSync } from "node:fs";
import { defineFlow } from "@flow-state-dev/core";
import type { BlockDefinition, FlowInstance } from "@flow-state-dev/core/types";
import { testFlow } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { compileWorkflow } from "../src/compile";
import { emitWorkflowSource } from "../src/emit";
import { catalog, triageConfig } from "../src/example";
import { triage as generated } from "../src/generated/triage";

const run = async (block: BlockDefinition<any, any>, input: unknown) => {
  const flow = defineFlow({ kind: "emitted", actions: { run: { block } } } as never);
  const result = await testFlow({ flow: flow() as unknown as FlowInstance, action: "run", input, userId: "u1", sessionId: "s1" });
  if (result.status !== "completed") throw result.error ?? new Error(result.status);
  return result.output;
};

describe("emitWorkflowSource", () => {
  it("matches the committed src/generated/triage.ts (run `pnpm generate` after changing the config)", () => {
    const fresh = emitWorkflowSource(triageConfig, catalog, { catalogModule: "../example", runtimeModule: "../compile" });
    expect(fresh).toBe(readFileSync(new URL("../src/generated/triage.ts", import.meta.url), "utf8"));
  });

  it.each([
    { text: "App crash on login export", files: ["log.txt", "x.exe"] },
    { text: "How do I change billing?", files: [] }
  ])("runs to the same output as the compiled sequencer: %o", async (input) => {
    expect(await run(generated, input)).toEqual(await run(compileWorkflow(triageConfig, catalog), input));
  });
});
