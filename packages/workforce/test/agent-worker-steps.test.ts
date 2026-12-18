/**
 * A worker's own steps are tasks for `"self"` on its board (FIX-3302 D2): an
 * `agent` worker with no delegates is offered the task tools for them, a
 * `createTask` for `"self"` is a row on the conversation's board under the
 * worker's own id, the board's pass runs it in a session of its own through
 * the flow's task entry, and its ending wakes the conversation's turn to
 * answer with it.
 *
 * The model is scripted by what each call's input says; what is asserted is
 * read back from the store.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src/manifest";
import { boardWorkers, bootBoardHost, messageOf } from "./conversation-board-harness";

const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

function script(): MockGeneratorScriptEntry[] {
  let filed = false;
  return [
    // The woken turn reads the step's ending, its output among it.
    { when: (input) => textOf(input).includes("OUTLINE-ALPHA"), then: { text: "Final post, from the outline." } },
    { when: (input) => filed && textOf(input).includes("write the post"), then: { text: "I'll outline it first." } },
    // The step's own turn, in a session of its own.
    { when: (input) => textOf(input).includes("Outline the post"), then: { text: "OUTLINE-ALPHA" } },
    {
      when: (input) => {
        if (filed || !textOf(input).includes("write the post")) return false;
        filed = true;
        return true;
      },
      then: { toolCalls: [{ toolCallId: "call-outline", toolName: "createTask", args: { goal: "Outline the post", assignee: "self" } }] }
    },
    { when: () => true, then: { text: "OK." } }
  ];
}

const worker = (id: string, declared: Record<string, unknown>, body = ""): WorkerManifest => ({ id, declared, body, skills: [] });

describe("an `agent` worker with no delegates files a step for itself", () => {
  it("files it on its board under its own id, runs it in a session of its own, and is woken to answer with it", async () => {
    const h = bootBoardHost({
      standard: [...boardWorkers(), worker("solo", {}, "You work alone.")],
      agentAnswer: mockGenerator({ script: script() })
    });
    try {
      const created = await h.create("alice", "agent", { state: { workerId: "solo" } });
      const talk = created.body.session!.id;
      const result = await h.act("alice", talk, "respond", { message: "write the post" }, "agent");
      expect(result.error, messageOf(result.error)).toBeUndefined();
      await h.settled();

      // One row, on the conversation's own board, stored under the worker's id: "self" is only an input word.
      const steps = await h.rows("alice");
      expect(steps.map((row) => [row.goal, row.status, row.assignee, row.partition])).toEqual([["Outline the post", "done", "solo", talk]]);
      expect(JSON.stringify(steps[0]!.output)).toContain("OUTLINE-ALPHA");
      // Claimed once, by the board's pass, and run in a session other than the conversation's.
      expect(steps[0]!.attempts).toBe(1);
      expect(steps[0]!.run?.sessionId).toBeDefined();
      expect(steps[0]!.run?.sessionId).not.toBe(talk);
      // The filing turn answered at once; the step's ending woke a later turn, which answered with it.
      expect(JSON.stringify(result.output)).toContain("I'll outline it first.");
      const requests = await h.requestsOf(talk);
      expect(requests.length).toBeGreaterThan(1);
      expect((await h.messages(talk)).map((m) => m.text)).toContain("Final post, from the outline.");
    } finally {
      await h.dispose();
    }
  });
});
