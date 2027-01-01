/**
 * The lead brings a waiting task's card into its reply, so the user answers where they read about it and
 * isn't sent to look for the task. The tool may only show: an answer it could give would be a yes the user never gave.
 *
 * The lab's host in process, its model scripted.
 */
import { describe, expect, it } from "vitest";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import { WAITING_CARD_DATA_TYPE } from "../src/lib/waiting-card.ts";
import { openHost, scratch } from "./scripted-host.ts";

const LEAD = "teammates.chief-of-staff";

/** Lead's conversation with one task filed in it, which waits for the user's yes before it works in their own branch. */
async function withWaitingTask() {
  const s = scratch(true);
  const calls: Record<string, { toolName: string; args: Record<string, unknown> }> = {
    [LEAD]: { toolName: "createTask", args: { goal: "Note the task", assignee: "teammates.codex", input: { workIn: "current-branch" } } },
  };
  const host = await openHost(s, { on: true, repository: s.work }, calls, { scriptedHarnessStepMs: 1 });
  await host.say(LEAD, "Do the work.");
  const session = await host.workforce.ensureWorkerSession({ worker: LEAD });
  const until = async <T,>(read: () => Promise<T | undefined> | T | undefined): Promise<T> => {
    for (let n = 0; n < 800; n += 1) {
      const found = await read();
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`never came: ${host.results.join("\n")}`);
  };
  const task = async () => (await host.client.view(codingBoardViewRef(), { sessionId: session.id })).value[0];
  const waiting = await until(async () => ((await task())?.asks.length ? task() : undefined));
  /** Lead calls the tool on `id`, and what it was told. */
  const show = async (id: string) => {
    calls[LEAD] = { toolName: "showWaitingTask", args: { id } };
    const before = host.results.length;
    await host.say(LEAD, "What needs me?");
    return until(() => host.results.slice(before).find((result) => result.includes("showWaitingTask")));
  };
  /** The tasks whose cards the conversation was told to draw. */
  const shown = async () =>
    (await host.client.sessions.requests(session.id, { limit: 20, includeItems: true }))
      .flatMap((request) => (request.items ?? []) as Array<{ type: string; dataType?: string; value?: { taskId?: string } }>)
      .filter((item) => item.type === "data" && item.dataType === WAITING_CARD_DATA_TYPE)
      .map((item) => item.value?.taskId);
  const answer = async (done: boolean) => {
    const sent = await host.client.flow(session.flowKind).send("updateTask_tasks", { id: waiting!.id, answers: waiting!.asks[0]!.id, done }, { sessionId: session.id });
    await sent.result();
    await until(async () => ((await task())?.asks.length === 0 ? true : undefined));
  };
  return { task, waiting: waiting!, show, shown, answer, until };
}

describe("the lead's showWaitingTask", () => {
  it("writes the waiting task's card into the conversation, and leaves the answer to the user", async () => {
    const host = await withWaitingTask();
    expect(await host.show(host.waiting.id)).toContain("ok");
    expect(await host.until(async () => ((await host.shown()).length > 0 ? host.shown() : undefined))).toEqual([host.waiting.id]);
    const after = await host.task();
    expect(after?.asks.map((hold) => hold.id), "still waiting for the user's own press").toEqual(host.waiting.asks.map((hold) => hold.id));
    expect(after?.status).toBe("waiting");
  }, 60_000);

  it("shows nothing for a task this conversation doesn't have, or one that waits on nothing", async () => {
    const host = await withWaitingTask();
    expect(await host.show("nope")).toContain("no_such_task");
    await host.answer(false);
    expect(await host.show(host.waiting.id)).toContain("not_waiting");
    expect(await host.shown()).toEqual([]);
  }, 60_000);
});
