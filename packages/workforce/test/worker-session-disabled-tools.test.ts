/**
 * A session opened with some of its worker's tools turned off
 * (`startSession(worker, { disabledTools })`): the model isn't offered them
 * there, a call to one files nothing, and the worker's other sessions keep
 * them. Holds on the agent flow and on the coordinator flow.
 *
 * `createTask` is the tool under test because the conversation board's mixin
 * brings it: a worker's own `tools:` line can't take it away.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockGenerator } from "@flow-state-dev/testing";
import { boardWorkers, bootBoardHost, type BoardHost } from "./conversation-board-harness";

let host: BoardHost;
afterEach(async () => {
  vi.restoreAllMocks();
  await host.dispose();
});

describe.each([
  { flow: "agent", worker: "solo", assignee: "self" },
  { flow: "coordinator", worker: "lead", assignee: "eng.tasker" }
])("a session on the $flow flow opened with createTask turned off", ({ worker, assignee }) => {
  /** A host whose model files a task whenever it is asked to, and what each session's turns were offered. */
  function boot() {
    const offered: string[][] = [];
    /** Whether the next turn asked to file does: a step it files for itself hears the same words. */
    const model = { files: true };
    const files = () =>
      mockGenerator({
        script: [
          {
            when: (input) => {
              if (!model.files || !JSON.stringify(input).includes("file it")) return false;
              model.files = false;
              return true;
            },
            then: { toolCalls: [{ toolCallId: "call-file", toolName: "createTask", args: { goal: "Find it.", assignee } }], text: "Done." }
          },
          { when: () => true, then: { text: "OK." } }
        ]
      });
    host = bootBoardHost({
      standard: [...boardWorkers(), { id: "solo", declared: {}, body: "You work alone.", skills: [] }],
      agentAnswer: files(),
      judgment: files(),
      observeTools: (block, names) => {
        if (block?.startsWith("agent-answer") === true || block?.startsWith("coordinator-judgment") === true) offered.push(names);
      }
    });
    return { offered, model };
  }

  it("is never offered it and files nothing, while another session of the worker still files", async () => {
    const { offered, model } = boot();
    const alice = host.client("alice");

    const limited = await alice.startSession(worker, { disabledTools: ["createTask"] });
    await alice.send(limited.id, "file it");
    await host.settled();
    // The model did call it.
    expect(model.files).toBe(false);
    expect(offered.length).toBeGreaterThan(0);
    for (const names of offered) expect(names).not.toContain("createTask");
    // The rest of the board's tools stay on.
    expect(offered[0]).toContain("listTasks");
    expect(await host.rows("alice")).toEqual([]);

    offered.length = 0;
    model.files = true;
    const open = await alice.startSession(worker);
    await alice.send(open.id, "file it");
    await host.settled();
    expect(offered[0]).toContain("createTask");
    expect((await host.rows("alice")).map((task) => [task.goal, task.partition])).toEqual([["Find it.", open.id]]);
  });

  it("warns when a name matches none of the worker's tools", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    boot();
    const alice = host.client("alice");
    const { id } = await alice.startSession(worker, { disabledTools: ["creatTask"] });
    await alice.send(id, "hello");
    await host.settled();
    expect(warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('"creatTask"'))).not.toEqual([]);
  });
});
