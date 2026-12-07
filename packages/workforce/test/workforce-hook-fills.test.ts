/**
 * Workforce's jobs as hook fills: the failure report and the subscription
 * teardown on `orchestration.taskSettled`, the user-turn mark on
 * `requestStarted`, the routine seed on `requestFinished`, carried into every
 * worker flow by `installation.session()`, ahead of the kit slot's fills.
 *
 * Why it matters: these were wired by hand into the conversation board and
 * each door, so a new door could forget the mark and a new kit had to copy
 * the report. As fills, a door can't be missed and the board imports neither
 * the reporter nor subscriptions; removing a fill must stop its job.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineFlow, handler, type HookSlotFill } from "@flow-state-dev/core";
import { REQUEST_FINISHED, REQUEST_STARTED, SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { taskSettledEntry, taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration";

const reports = vi.hoisted(() => ({ outcome: "taken" as "taken" | "not-taken", sent: [] as string[] }));
vi.mock("../src/error-reporter/report-owed", async (original) => ({
  ...(await original<typeof import("../src/error-reporter/report-owed")>()),
  sendTaskReport: async (_ctx: unknown, task: { id: string }, _failure: unknown, _board: unknown, from: string) => {
    reports.sent.push(`${task.id}:${from}`);
    return reports.outcome;
  }
}));

import { reportTaskFailureFill } from "../src/error-reporter/task-failure-fill";
import { markUserTurnFill } from "../src/standing-rules/user-turn";
import { routineSeedFill } from "../src/routines/seed-fill";
import { workforce } from "../src/kit/workforce-kit";
import { createWorkerInstallation } from "../src/workers/installation";
import { USER_TURN_STATE } from "../src/standing-rules/user-turn-read";

const SRC = join(__dirname, "..", "src");
const noop = (name: string) => handler({ name, inputSchema: z.any(), execute: () => ({}) });

describe("the workforce kit's hooks slot", () => {
  it("is a key per point, with .at() before the point", () => {
    expect(workforce.slots.hooks.taskSettled).toBe("workforce.hooks.taskSettled");
    expect(workforce.slots.hooks.requestStarted).toBe("workforce.hooks.requestStarted");
    expect(workforce.slots.hooks.at("task-settled").taskSettled).toBe('workforce.hooks.at("task-settled").taskSettled');
  });
});

describe("installation.session()", () => {
  it("carries Workforce's own fills first, then the slot's, in order", () => {
    const appFill = noop("app-on-settled");
    const installation = createWorkerInstallation({ hookFills: [{ hook: taskSettledHook, block: appFill }] });
    const fills = installation.session()[SESSION_HOOK_FILLS];
    expect(fills.map((fill: HookSlotFill) => [fill.hook.name, fill.block.name])).toEqual([
      ["requestStarted", "workforce-mark-user-turn"],
      ["requestFinished", "workforce-seed-routines"],
      ["orchestration.taskSettled", "workforce-report-task-failure"],
      ["orchestration.taskSettled", "workforce-end-task-subscriptions"],
      ["orchestration.taskSettled", "app-on-settled"]
    ]);
    expect(fills[0]!.hook).toBe(REQUEST_STARTED.hook);
    expect(fills[1]!.hook).toBe(REQUEST_FINISHED.hook);
  });

  it("puts them on a worker flow it didn't define: the entry's taskSettled and the request points", () => {
    const appFill = noop("app-on-settled");
    const installation = createWorkerInstallation({ hookFills: [{ hook: taskSettledHook, block: appFill }] });
    const flow = defineFlow({
      kind: "custom-worker",
      session: installation.session(),
      actions: { respond: { inputSchema: z.object({ message: z.string() }), block: noop("turn") } },
      internal: { actions: { onTaskSettled: taskSettledEntry({ block: noop("board") }) } }
    } as never)();
    const point = [...(flow.hookFills ?? new Map()).entries()].find(([block]) => block.name === "task-settled");
    expect(point).toBeDefined();
    const [[, settled]] = [...point![1]].filter(([declaration]) => declaration.hook === taskSettledHook);
    expect(settled.map((block) => block.name)).toEqual(["workforce-report-task-failure", "workforce-end-task-subscriptions", "app-on-settled"]);
    expect(flow.lifecycleFills?.requestStarted.map((block) => block.name)).toEqual(["workforce-mark-user-turn"]);
    expect(flow.lifecycleFills?.requestFinished.map((block) => block.name)).toEqual(["workforce-seed-routines"]);
  });
});

describe("the report fill", () => {
  const value = (over: Partial<TaskSettledValue> = {}): TaskSettledValue => ({
    notice: { boardId: "tasks", taskId: "t1", attempt: 1, ending: "errored", error: "boom" },
    task: { id: "t1" } as never,
    board: { boardId: "tasks", session: "s1" },
    heard: true,
    ...over
  });
  const run = (input: TaskSettledValue) => reportTaskFailureFill.config.execute(input, {} as never);

  it("reports a conversation-board failure once, and throws while the intake hasn't taken it, so the notice stays owed", async () => {
    reports.sent.length = 0;
    reports.outcome = "taken";
    await run(value());
    expect(reports.sent).toEqual(["t1:conversation-task-report"]);
    reports.outcome = "not-taken";
    await expect(run(value())).rejects.toThrow(/stays owed/);
    reports.outcome = "taken";
  });

  it("reports nothing for a completion or another board's task, as the copies it replaced did", async () => {
    reports.sent.length = 0;
    await run(value({ notice: { boardId: "tasks", taskId: "t1", attempt: 1, ending: "completed" } }));
    await run(value({ board: { boardId: "plan", session: "s1" } }));
    expect(reports.sent).toEqual([]);
  });
});

describe("the user-turn mark fill", () => {
  const door = { inputSchema: z.object({ message: z.string() }), userMessage: (input: { message: string }) => input.message };
  const ctx = (actions: Record<string, unknown>, requestState: Record<string, unknown> = {}) => {
    const patches: Record<string, unknown>[] = [];
    return {
      patches,
      ctx: {
        flow: { actions },
        session: { state: {}, patchState: async () => {}, atomicState: async () => {} },
        request: { state: requestState, patchState: async (patch: Record<string, unknown>) => void patches.push(patch) }
      }
    };
  };
  const run = (actionName: string, c: ReturnType<typeof ctx>) => markUserTurnFill.config.execute({ requestId: "r1", actionName }, c.ctx as never);

  it("marks a request on the respond door, and no other action", async () => {
    const onDoor = ctx({ respond: door, work: door });
    await run("respond", onDoor);
    expect(onDoor.patches.some((patch) => patch[USER_TURN_STATE] === true)).toBe(true);
    const elsewhere = ctx({ respond: door, work: door });
    await run("work", elsewhere);
    expect(elsewhere.patches).toEqual([]);
  });

  it("leaves a request that started its turn already (a resume) as it is", async () => {
    const resumed = ctx({ respond: door }, { workforceTurnHop: 0 });
    await run("respond", resumed);
    expect(resumed.patches).toEqual([]);
  });
});

describe("the routine seed fill", () => {
  it("seeds nothing outside a worker session", async () => {
    const installation = createWorkerInstallation({});
    const fill = routineSeedFill(installation);
    // No worker named: returns before reading any routine resource.
    await expect(fill.config.execute({}, { session: { state: {}, identity: {} } } as never)).resolves.toEqual({});
  });
});

describe("the conversation board", () => {
  it("imports neither the Error Reporter nor subscriptions", () => {
    const dir = join(SRC, "conversation-board");
    const offenders = readdirSync(dir)
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => /from "\.\.\/(error-reporter|subscriptions)\//.test(readFileSync(join(dir, file), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("keeps no routine-seed side table", () => {
    const options = readFileSync(join(SRC, "routines", "routines-options.ts"), "utf8");
    expect(options).not.toMatch(/setRoutineSeed|routineSeedOf/);
  });
});
