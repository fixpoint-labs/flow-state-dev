/**
 * Build-time mode: a config compiles to a sequencer that runs as an ordinary flow action on the
 * real engine, and a config that can't run is refused before it reaches a flow.
 */
import { defineFlow } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { testFlow } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { checkWorkflow, compileWorkflow } from "../src/compile";
import { catalog, triageConfig } from "../src/example";

const run = async (spec: unknown, input: unknown) => {
  const flow = defineFlow({ kind: "compiled", actions: { run: { block: compileWorkflow(spec, catalog) } } } as never);
  const result = await testFlow({ flow: flow() as unknown as FlowInstance, action: "run", input, userId: "u1", sessionId: "s1" });
  if (result.status !== "completed") throw result.error ?? new Error(result.status);
  return result.output as Record<string, unknown>;
};

describe("compileWorkflow", () => {
  it("runs every step kind: block, if/else, parallel, forEach, loop, saved steps and output mapping", async () => {
    const out = await run(triageConfig, { text: "App crash on login export", files: ["log.txt", "x.exe"] });
    expect(out).toEqual({
      label: "bug",
      owner: "on-call",
      tags: ["login", "export"],
      reproduced: true,
      scans: [
        { file: "log.txt", safe: true },
        { file: "x.exe", safe: false }
      ],
      reply: "Draft 3 for: App crash on login export",
      // The loop ran until score > 2: three rounds, not max (5).
      rounds: 3
    });
  });

  it("takes the else branch when the condition fails", async () => {
    const out = await run(triageConfig, { text: "How do I change billing?", files: [] });
    expect(out).toMatchObject({ label: "question", owner: "support", tags: ["billing"], reproduced: false, scans: [] });
  });

  it("stops a loop at max even when until never holds", async () => {
    const spec = { name: "capped", steps: [{ loop: { until: { ref: "$.score", gt: 99 }, max: 4 }, do: [{ block: "draftReply", input: { text: "$input.text", previous: "$" } }] }] };
    expect(await run(spec, { text: "hi" })).toEqual({ reply: "Draft 4 for: hi", score: 4 });
  });

  it("refuses a config that names a block outside the catalog, reads an unsaved step, or saves inside a loop", () => {
    const bad = {
      name: "bad",
      steps: [
        { block: "deleteEverything" },
        { block: "route", input: "$steps.kind" },
        { forEach: "$input.files", do: [{ block: "scan", input: { file: "$" }, as: "one" }] }
      ]
    };
    expect(() => checkWorkflow(bad, catalog)).toThrowError(/no block "deleteEverything"[\s\S]*reads "\$steps.kind" before[\s\S]*can't save "as: one" inside forEach/);
  });

  it("refuses config that isn't the config shape", () => {
    expect(() => checkWorkflow({ name: "x", steps: [{ block: "tag", run: "rm -rf /" }] }, catalog)).toThrow();
  });
});
