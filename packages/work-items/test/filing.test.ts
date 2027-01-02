/**
 * Hired workers' tasks for an item. A line of the plan has one task however often it's filed, in
 * the conversation of the worker who gives that worker work, and the item is what says where it is
 * and why one was refused.
 */
import { handler } from "@flow-state-dev/core";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineWorkItemType, fileItemTask, itemTaskResources, itemTasks, milestoneInputSchema, type ItemTaskStatus } from "../src/index";
import { workItemTasksView } from "../src/browser";
import { linkedItem, taskLinkKey } from "../src/filing";
import { bootApp, gate, until } from "./harness";

type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
const releases: (() => void)[] = [];
afterEach(async () => {
  for (const release of releases.splice(0)) release();
  for (const app of apps.splice(0)) await app.dispose();
});

/** Work that's done once the tasks for it are: each line goes to whoever it names. */
async function boot(lines: string[], options: { repeat?: number; hold?: boolean; before?: (user: string) => Promise<void> } = {}) {
  const release = gate<void>();
  releases.push(release.release);
  const seen: ItemTaskStatus[][] = [];
  const errand = defineWorkItemType({
    name: "errand",
    description: "Something for somebody to do.",
    goal: "It's done",
    outcomes: ["done"],
    plan: { act: handler({ name: "errand-plan", inputSchema: milestoneInputSchema, outputSchema: z.any(), execute: () => lines }) },
    milestones: {
      work: {
        act: (installation: WorkerInstallation) =>
          handler({
            name: "errand-file",
            inputSchema: milestoneInputSchema,
            outputSchema: z.any(),
            resources: itemTaskResources(installation),
            execute: async ({ item }, ctx) => {
              await options.before?.(item.forUser!);
              for (const line of item.plan!.lines) {
                const [assignee, goal] = line.split(": ") as [string, string];
                await Promise.all(Array.from({ length: options.repeat ?? 1 }, () => fileItemTask(ctx, installation, item, { line, assignee, goal })));
              }
              return "filed the tasks";
            },
          }),
        judge: (installation: WorkerInstallation) =>
          handler({
            name: "errand-judge",
            inputSchema: milestoneInputSchema,
            outputSchema: z.any(),
            resources: itemTaskResources(installation),
            execute: async ({ item }, ctx) => {
              const tasks = await itemTasks(ctx, item);
              seen.push(tasks);
              const open = item.plan!.lines.filter((line: string) => !tasks.some((task: ItemTaskStatus) => task.line === line && task.status !== "open"));
              if (open.length > 0) return { verdict: "notYet", reason: `Still open: ${open.join(", ")}`, waits: true };
              const undone = tasks.filter(({ status }) => status !== "done");
              return undone.length === 0 ? { verdict: "met", reason: "All done." } : { verdict: "cantBeMet", reason: undone.map(({ status, why }) => why ?? status).join(" ") };
            },
          }),
      },
    },
    accept: handler({ name: "errand-accept", inputSchema: z.any(), outputSchema: z.any(), execute: ({ judged }) => (judged?.verdict === "met" && judged.milestone === "work" ? "done" : null) }),
  });
  const app = await bootApp({ ...(options.hold === true ? { hold: release.held } : {}), types: () => ({ errand }) });
  apps.push(app);
  const mia = app.as("mia");
  const { item } = await mia.act("add", { type: "errand", title: "Tea" });
  const ref = { type: "errand", key: item.key as string };
  await mia.act("press", { ...ref, press: "start" });
  const see = async () => (await mia.see(ref.key, "errand"))!;
  const wait = (check: (now: Awaited<ReturnType<typeof see>>) => unknown, what: string) =>
    until(async () => {
      const now = await see();
      return check(now) ? now : undefined;
    }, what).catch(async (error) => {
      throw new Error(`${error.message}\n${JSON.stringify(await see(), null, 1)}`);
    });
  return { ...app, mia, ref, see, wait, seen };
}

/** Wait until the lead's conversation heard its task end: a later ending would make a deleted one again. */
const heard = (runtime: App["runtime"], session: string) =>
  until(async () => (await runtime.request.list({ userId: "mia" } as never)).some(({ actionName, sessionId, status }: any) => actionName === "onTaskSettled" && sessionId === session && status === "completed"), "the lead heard the ending");

describe("a task filed for an item", () => {
  it("is there once however often it's filed, and its ending brings the item on", async () => {
    const { wait, seen, runtime, script, mia, as, ref } = await boot(["core.helper: Put the kettle on"], { repeat: 3 });
    const done = await wait((now) => now.outcome, "done");
    const filing = done.filed["core.helper: Put the kettle on"] as { task: string; session: string };
    expect(filing.task).toMatch(/^task_/);
    expect(seen.at(-1)).toMatchObject([{ status: "done", assignee: "core.helper", task: filing.task }]);
    // The one session that worked it, and the lead's own conversation, which heard the ending and didn't answer it.
    const sessions = await runtime.session.list({ userId: "mia", parentage: "all" } as never);
    expect(sessions.filter(({ state }: any) => state.workerId === "core.helper" || state.worker === "core.helper")).toHaveLength(1);
    await heard(runtime, filing.session);
    expect(script.turns).toEqual(["core.helper"]);
    // Asking again was no refusal either.
    expect(done.note).toBeNull();
    // Its user's screens find the task by the item, with what the item is called. Nobody else's do.
    expect((await mia.client.view(workItemTasksView, {})).value).toMatchObject([{ task: filing.task, session: filing.session, status: "done", items: [{ ...ref, link: "for", title: "Tea" }] }]);
    expect((await as("noa").client.view(workItemTasksView, {})).value).toEqual([]);
  });

  it("links a task to nothing through a key that names no item, as a model may have written", () => {
    expect(linkedItem(taskLinkKey({ type: "change", key: "x#1%" }))).toEqual({ type: "change", key: "x#1%" });
    for (const key of ["workItem:change:100%", "workItem:change", "workItem::x", "workItem:change:", "workItem:", "other:change:x"]) expect(linkedItem(key)).toBeUndefined();
  });

  it("says on the item why it was refused, and asks the user", async () => {
    const { wait } = await boot(["core.nobody: Put the kettle on"]);
    const asked = await wait((now) => now.question, "a question");
    expect(asked.filed["core.nobody: Put the kettle on"]).toEqual({ refused: expect.stringMatching(/no worker "core.nobody"/) });
    expect(asked.question!.text).toMatch(/no worker "core.nobody"/);
  });

  it("is asked about once its conversation is deleted, and filed again only when the user says so", async () => {
    const line = "core.helper: Put the kettle on";
    const { wait, mia, ref, script, runtime } = await boot([line, "core.nobody: Pour it"]);
    const asked = await wait((now) => now.question && "task" in now.filed[line]!, "a question");
    const filing = asked.filed[line] as { task: string; session: string };
    await heard(runtime, filing.session);
    await mia.client.sessions.delete(filing.session);
    await mia.act("answer", { ...ref, number: 1, answer: "Try again" });
    const lost = await wait((now) => now.question?.number === 2, "the lost task");
    expect(lost.question).toMatchObject({ text: expect.stringMatching(/Put the kettle on" is gone/), options: ["Try again", "Leave it"] });
    expect(script.turns).toEqual(["core.helper"]);
    await mia.act("answer", { ...ref, number: 2, answer: "Try again" });
    await wait((now) => now.question?.number === 3, "the refused line again");
    await until(async () => script.turns.length === 2, "the helper's second task");
  });

  it("stays its own user's when somebody else takes the item over, who is asked about each and keeps the item", async () => {
    const line = "core.helper: Put the kettle on";
    const { wait, as, ref, script } = await boot([line], { hold: true });
    await wait((now) => "task" in (now.filed[line] ?? {}), "filed");
    const leo = as("leo");
    await leo.act("press", { ...ref, press: "takeOver", seen: { goal: 0, criteria: 0 } });
    const asked = await wait((now) => now.question, "a question");
    expect(asked).toMatchObject({ holder: "leo", note: null, question: { text: expect.stringMatching(/is mia's, and nobody else can see/), options: ["Try again", "Leave it"] } });
    await leo.act("answer", { ...ref, number: 1, answer: "Try again" });
    expect((await wait((now) => (now.filed[line] as { by?: string } | undefined)?.by === "leo", "leo's own task")).holder).toBe("leo");
    await until(async () => script.turns.length === 2, "the helper at work for each");
  });

  it("isn't filed, and leaves nothing on the item, once somebody else has taken it over", async () => {
    const line = "core.helper: Put the kettle on";
    const [stalled, going, leos] = [gate<void>(), gate<void>(), gate<void>()];
    releases.push(going.release, leos.release);
    const { as, ref, see, script } = await boot([line], { before: async (user) => (user === "mia" ? (stalled.release(), going.held) : leos.held) });
    await stalled.held;
    await as("leo").act("press", { ...ref, press: "takeOver", seen: { goal: 0, criteria: 0 } });
    going.release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await see()).toMatchObject({ holder: "leo", filed: {} });
    expect(script.turns).toEqual([]);
  });

  it("hears a message and a cancel through its line", async () => {
    const line = "core.helper: Put the kettle on";
    const { wait, mia, ref, script, seen } = await boot([line], { hold: true });
    await wait((now) => "task" in (now.filed[line] ?? {}), "filed");
    await until(async () => script.turns.length === 1, "the helper at work");
    script.orchestrator.calls.push({ toolName: "changeItemTask", args: { line: "Another line", cancel: true } });
    await mia.act("message", { ...ref, text: "Stop that." });
    await until(async () => script.orchestrator.results.length === 1, "an answer");
    expect(JSON.stringify(script.orchestrator.results[0])).toMatch(/no task for/);
    script.orchestrator.calls.push({ toolName: "changeItemTask", args: { line, cancel: true } });
    await mia.act("message", { ...ref, text: "Stop the kettle." });
    await until(async () => seen.at(-1)?.[0]?.status === "cancelled", "cancelled");
  });
});
