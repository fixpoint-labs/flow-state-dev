/**
 * A worker's task turn keeps its row's `statusNote` on what it is doing
 * (`createReportProgress`'s `notesActivity`), as harness-manager does for a
 * harness run. Without it a turn whose model never calls `reportProgress`
 * leaves the note empty, and the task's card says *Starting…* for the whole
 * run however far it has got.
 *
 * Red state: with `notesActivity` doing nothing, every case here reads no note.
 *
 * Driven inside a real board drain, so the claim is the one the drain's
 * worker body stamps; the turn's item stream and its request-end seam are
 * hand-built, as in core's pull-request recorder test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { REQUEST_END_SEAM } from "@flow-state-dev/core/internal";
import { runForTest, testBlock } from "@flow-state-dev/testing";
import { z } from "zod";
import type { TaskCollectionRef, TaskWorker } from "../../src/tasks";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { taskBoard, taskWorkerInputSchema } from "../../src/task-board";
import { createReportProgress } from "../../src/skills/task-tools-mixin";
import { PROGRESS_NOTE_MS, STATUS_NOTE_LIMIT } from "../../src/skills/progress-note";
import { createFakeSequencerState } from "../helpers";

type Kind = "added" | "updated" | "done";

function boardCollection(collectionId: string): TaskCollectionRef {
  return createStateBackedTaskCollection({
    collectionId,
    state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
  });
}

/** The turn's request: a context over the drain's own, with an item stream to call tools on and an end to run. */
function turnRequest(ctx: BlockContext) {
  const listeners = new Set<{ listener: (item: unknown, kind: Kind) => void; filter?: (item: unknown, kind: Kind) => boolean }>();
  const ends: Array<() => unknown> = [];
  const response = {
    emit: () => undefined,
    getItems: () => [],
    getItemCount: () => 0,
    subscribeToItems(listener: (item: unknown, kind: Kind) => void, options?: { filter?: (item: unknown, kind: Kind) => boolean }) {
      const entry = { listener, filter: options?.filter };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
  };
  const turn = Object.create(ctx, {
    response: { value: response },
    [REQUEST_END_SEAM]: { value: { add: (hook: () => unknown) => ends.push(hook) } },
  }) as BlockContext;
  const call = (name: string, args: unknown, kind: Kind = "added") => {
    const item = { id: `call-${name}`, type: "tool_output", status: "in_progress", toolCall: { name, arguments: JSON.stringify(args) } };
    for (const { listener, filter } of [...listeners]) if (filter === undefined || filter(item, kind)) listener(item, kind);
  };
  const end = async () => {
    for (const hook of ends) await hook();
  };
  return { turn, call, end, listeners };
}

/** A drain whose one worker runs `turn` with the progress pieces and a hand-built request over its context. */
async function drainWith(
  collection: TaskCollectionRef,
  turn: (progress: ReturnType<typeof createReportProgress>, request: ReturnType<typeof turnRequest>) => Promise<unknown>,
) {
  const progress = createReportProgress({ resolve: async () => collection });
  const worker = handler({
    name: "notes-worker",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.unknown(),
    execute: async (_input, ctx) => turn(progress, turnRequest(ctx as BlockContext)),
  }) as TaskWorker;
  const board = taskBoard({
    name: `${collection.collectionId}-board`,
    collection: () => collection,
    concurrency: 1,
    initialTasks: [{ id: "mine", goal: "do mine" }],
    workers: worker,
  });
  const result = await testBlock(board.drain, { input: undefined });
  expect(result.error).toBeNull();
}

/** Let the fenced writes land. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("a task turn's activity on its row", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
  afterEach(() => vi.useRealTimers());

  it("says Thinking… as the turn starts, then what its latest tool call does", async () => {
    const collection = boardCollection("notes-own");
    const seen: unknown[] = [];
    await drainWith(collection, async (progress, request) => {
      await progress.notesActivity(request.turn);
      await flush();
      seen.push(collection.get("mine")?.statusNote);
      request.call("readFile", { path: "plugins/game/PLUGIN.md" });
      request.call("writePluginFile", { path: "plugins/game/sidebar.tsx" });
      await vi.advanceTimersByTimeAsync(PROGRESS_NOTE_MS);
      seen.push(collection.get("mine")?.statusNote);
      await request.end();
      return "done";
    });
    expect(seen).toEqual(["Thinking…", "Editing plugins/game/sidebar.tsx"]);
  });

  it("leaves the model's own reportProgress note to stand, over an activity note still pending", async () => {
    const collection = boardCollection("notes-model");
    const seen: unknown[] = [];
    await drainWith(collection, async (progress, request) => {
      await progress.notesActivity(request.turn);
      await flush();
      // Inside the first window, so this note waits for its end.
      request.call("readFile", { path: "README.md" });
      // The tool's own write, then the call the turn hears for it.
      await runForTest(progress.tool, { statusNote: "Drafting the summary" }, request.turn);
      request.call("reportProgress", { statusNote: "Drafting the summary" });
      await vi.advanceTimersByTimeAsync(PROGRESS_NOTE_MS);
      seen.push(collection.get("mine")?.statusNote);
      await request.end();
      return "done";
    });
    expect(seen).toEqual(["Drafting the summary"]);
  });

  it("never stores a reportProgress note the tool would refuse as too long", async () => {
    const collection = boardCollection("notes-overlong");
    const seen: unknown[] = [];
    await drainWith(collection, async (progress, request) => {
      await progress.notesActivity(request.turn);
      await flush();
      request.call("readFile", { path: "README.md" });
      // A model steered into a note past the limit: the tool throws, so the turn must not write it either.
      request.call("reportProgress", { statusNote: "x".repeat(STATUS_NOTE_LIMIT + 1) });
      await vi.advanceTimersByTimeAsync(PROGRESS_NOTE_MS);
      seen.push(collection.get("mine")?.statusNote);
      await request.end();
      return "done";
    });
    expect(seen).toEqual(["Reading README.md"]);
  });

  it("hears a request once, and stops at the request's end", async () => {
    const collection = boardCollection("notes-once");
    const seen: number[] = [];
    await drainWith(collection, async (progress, request) => {
      await progress.notesActivity(request.turn);
      await progress.notesActivity(request.turn);
      seen.push(request.listeners.size);
      await request.end();
      seen.push(request.listeners.size);
      return "done";
    });
    expect(seen).toEqual([1, 0]);
  });

  it("hears again once a suspended turn resumes: the next model call starts it afresh", async () => {
    const collection = boardCollection("notes-resume");
    const seen: number[] = [];
    await drainWith(collection, async (progress, request) => {
      await progress.notesActivity(request.turn);
      // The turn parks on a suspension: the request ends.
      await request.end();
      seen.push(request.listeners.size);
      // Resumed, the next model call reads the tools again.
      await progress.notesActivity(request.turn);
      seen.push(request.listeners.size);
      await request.end();
      return "done";
    });
    expect(seen).toEqual([0, 1]);
  });

  it("notes nothing on a turn that holds no task", async () => {
    const collection = boardCollection("notes-none");
    const progress = createReportProgress({ resolve: async () => collection });
    const outside = turnRequest({ request: { identity: { id: "req_x" } } } as unknown as BlockContext);
    await progress.notesActivity(outside.turn);
    expect(outside.listeners.size).toBe(0);
  });
});
