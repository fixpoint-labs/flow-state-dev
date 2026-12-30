/**
 * The agent worker flow's answer points: `hooks.answerStarted` runs blocks on
 * every turn before the worker answers, and `hooks.answerCompleted` after it,
 * with the answer text. A history summary's fold goes on the first, so the
 * answer reads a summary that already holds the turns about to leave the
 * window. The two options they replace, `beforeAnswer` and `afterAnswer`, are
 * refused by name.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { handler } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { executeBlock } from "@flow-state-dev/engine";
import { createTestContext, mockGenerator } from "@flow-state-dev/testing";
import { AGENT_FLOW, defineAgentWorkerFlow } from "../src/agent-worker-flow";
import { mintWorkers } from "../src/hire";
import type { WorkerManifest } from "../src/manifest";

function lead(flow: ReturnType<typeof defineAgentWorkerFlow>): FlowInstance {
  const manifest: WorkerManifest = { id: "engineering.lead", declared: {}, body: "Lead." };
  return mintWorkers([manifest], { workerFlows: { [AGENT_FLOW]: flow } })[0]!;
}

async function runTurn(worker: FlowInstance, message: string) {
  const answer = mockGenerator({ name: "agent-answer", script: [{ text: "answered" }] });
  const runtime = await createTestContext({
    flow: { ...worker, cardinality: "singleton" },
    orgId: "test-org",
    org: { state: {} },
    sessionId: "test-session",
    sequencerName: worker.actions.respond!.block.name,
    declaredResources: worker.actions.respond!.block.declaredResources,
    generators: { "agent-answer": answer }
  });
  const result = await executeBlock({ block: worker.actions.respond.block, input: { message }, ctx: runtime.ctx });
  return { result, answer };
}

type Named = { name: string; childBlocks?: readonly Named[] };
const names = (block: Named): string[] => [block.name, ...(block.childBlocks ?? []).flatMap(names)];

describe("defineAgentWorkerFlow hooks.answerStarted", () => {
  it("runs the block before the worker answers, and the answer still comes", async () => {
    const seen: { answeredYet: boolean }[] = [];
    const before = handler({
      name: "before-the-answer",
      inputSchema: z.any(),
      execute: (_input, ctx) => {
        seen.push({
          answeredYet: ctx.response.getItems().some((item) => item.type === "message" && item.role === "assistant")
        });
        return "this must not become the worker's input";
      }
    });

    const { result, answer } = await runTurn(
      lead(defineAgentWorkerFlow({ hooks: { answerStarted: [before] } })),
      "hello"
    );

    expect(result.error).toBeUndefined();
    expect(seen).toEqual([{ answeredYet: false }]);
    expect(answer.calls).toHaveLength(1);
  });

  it("is reached by the turn only when the app fills it", () => {
    const before = handler({ name: "before-the-answer", inputSchema: z.any(), execute: () => null });

    expect(
      names(lead(defineAgentWorkerFlow({ hooks: { answerStarted: [before] } })).actions.respond!.block as Named)
    ).toContain("before-the-answer");
    expect(names(lead(defineAgentWorkerFlow({})).actions.respond!.block as Named)).not.toContain("before-the-answer");
  });
});

describe("defineAgentWorkerFlow hooks.answerCompleted", () => {
  it("runs the block after the worker answers, with the answer text", async () => {
    const seen: unknown[] = [];
    const after = handler({
      name: "after-the-answer",
      inputSchema: z.string(),
      execute: (input) => {
        seen.push(input);
        return null;
      }
    });

    const { result } = await runTurn(lead(defineAgentWorkerFlow({ hooks: { answerCompleted: [after] } })), "hello");

    expect(result.error).toBeUndefined();
    expect(seen).toEqual(["answered"]);
  });

  // A capture call is slow, and the point runs alongside the turn: one slow
  // fill must not hold the next back, so the fills run at the same time.
  it("runs its fills at the same time, not one after another", async () => {
    const started = new Set<string>();
    const sawTheOther: Record<string, boolean> = {};
    const waiting = (name: string, other: string) =>
      handler({
        name,
        inputSchema: z.string(),
        execute: async () => {
          started.add(name);
          // Wait for the other fill to start, for as long as a slow capture might take.
          for (let tick = 0; tick < 30 && !started.has(other); tick += 1) await new Promise((resolve) => setTimeout(resolve, 10));
          sawTheOther[name] = started.has(other);
          return null;
        }
      });

    const { result } = await runTurn(
      lead(defineAgentWorkerFlow({ hooks: { answerCompleted: [waiting("capture-a", "capture-b"), waiting("capture-b", "capture-a")] } })),
      "hello"
    );

    expect(result.error).toBeUndefined();
    // The point runs alongside the turn: wait for both fills to finish.
    for (let tick = 0; tick < 200 && Object.keys(sawTheOther).length < 2; tick += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sawTheOther).toEqual({ "capture-a": true, "capture-b": true });
  });
});

describe("the removed answer options", () => {
  const block = handler({ name: "old", inputSchema: z.any(), execute: () => null });

  it("refuses afterAnswer by name, naming hooks.answerCompleted", () => {
    expect(() => defineAgentWorkerFlow({ afterAnswer: block } as never)).toThrow(
      /afterAnswer option was removed\. Use hooks: \{ answerCompleted: \[block\] \}/
    );
  });

  it("refuses beforeAnswer by name, naming hooks.answerStarted", () => {
    expect(() => defineAgentWorkerFlow({ beforeAnswer: block } as never)).toThrow(
      /beforeAnswer option was removed\. Use hooks: \{ answerStarted: \[block\] \}/
    );
  });
});
