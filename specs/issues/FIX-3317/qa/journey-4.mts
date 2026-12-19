/**
 * FIX-3317 journey 4, an app showing tasks: a three-level tree on a real
 * workforce host, read through the surfaces an app reads (the inbox view's
 * board tasks and Inbox items, orchestration's `taskView`, and the board's
 * `listTasks_tasks` with `under`), never the collection.
 *
 * The tree: a lead files a task for `j.mid`; `j.mid`'s task turn files two
 * pieces under it, one for `j.left` filed with a question for the person
 * (waiting on the person) and one for `j.right` filed held (waiting on its
 * filer, a teammate). `j.mid`'s task then waits on its children.
 *
 *   status    each row's status, as the inbox view and `taskView` show it, is its stored one
 *   on-you    only the piece with the person's question reads waiting on you, and is the
 *             Inbox's one item
 *   tree      `listTasks_tasks({ under })` on the lead's conversation lists exactly the two pieces
 *
 * Control (`J4_CONTROL=no-parent`): the filing path links no piece to the
 * task its turn works (a scratch patch to `board.ts`, applied as it loads), so
 * `tree` must FAIL.
 *
 * Run: ln -sfn ../../../../goals/node_modules specs/issues/FIX-3317/qa/node_modules && pnpm tsx specs/issues/FIX-3317/qa/journey-4.mts
 * (the link lends this folder the goals' packages; it is ignored by git)
 */
import { handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { taskView } from "@flow-state-dev/orchestration/inbox";
import { workerConfigSchema, workerFlow, type WorkerInstallation, type WorkerTaskBoard } from "@flow-state-dev/workforce";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { actingAs, goalTmpDir, runGoal, runPatchedGoal, silentLogger, untilIdle, workforceFolders, workforceTree, type ModulePatch } from "../../../../goals/lib/index.mts";

const USER = "u_journey_4";
const ORG = "org_journey_4";
const CONTROL = process.env.J4_CONTROL ?? "";
const CONTROLS: Record<string, ModulePatch[]> = {
  "no-parent": [{ module: "packages/workforce/src/conversation-board/board.ts", from: String.raw`\.\.\.\(\(init\.parent \?\? owner\) !== undefined \? \{ parent: init\.parent \?\? owner \} : \{\}\)`, to: "...{}" }]
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) throw new Error(`unknown J4_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).join(", ")}`);
if (CONTROL !== "" && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: CONTROLS[CONTROL]!, scratch: goalTmpDir("journey-4"), label: `control ${CONTROL}:` }).status);
}
const doorInput = z.object({ message: z.string() });

/** One flow: a message `[file:<w>] <goal>` files for `w`; a task's turn that says `[tree]` files the two pieces. */
const crew = workerFlow((installation: WorkerInstallation, taskBoard: WorkerTaskBoard) => {
  const turn = handler({
    name: "j4-turn",
    inputSchema: doorInput,
    outputSchema: z.string(),
    resources: { ...installation.resources },
    execute: async (input, ctx) => {
      const filing = /^\[file:([^\]]+)\] (.+)$/.exec(input.message);
      const tasks = await taskBoard.files(ctx) ? await taskBoard.tasks(ctx) : undefined;
      if (filing !== null && tasks !== undefined) return `Filed ${(await tasks.createTask({ goal: filing[2]!, assignee: filing[1]! })).id}.`;
      if (input.message.includes("[tree]") && tasks !== undefined) {
        await tasks.createTask({ goal: "set the chairs", assignee: "j.left", askUser: [{ kind: "question", prompt: "How many chairs?" }] });
        await tasks.createTask({ goal: "set the tables", assignee: "j.right", held: true });
        return "Filed two pieces.";
      }
      return "Noted.";
    }
  });
  return {
    kind: "crew",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: { respond: { inputSchema: doorInput.strict(), block: turn, userMessage: (i: { message: string }) => i.message } },
    onMessageReceived: turn,
    onTaskReceived: turn,
    onTaskSettled: turn
  };
});

const workers = [
  { id: "j.lead", declared: { flow: "crew", description: "Hands work out.", delegates: ["j.mid"] }, body: "Hands work out." },
  { id: "j.mid", declared: { flow: "crew", description: "Splits a job.", delegates: ["j.left", "j.right"] }, body: "Splits a job." },
  { id: "j.left", declared: { flow: "crew", description: "Chairs." }, body: "Chairs." },
  { id: "j.right", declared: { flow: "crew", description: "Tables." }, body: "Tables." }
];

await runGoal(async (failures, tell) => {
  const state = createFlowState({
    kits: [workforce()],
    folders: workforceFolders(workforceTree(workers)),
    fill: { [workforce.slots.workerFlows]: { crew } },
    stores: { default: { primary: inMemoryStores() } },
    logger: silentLogger,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    }
  } as never);
  try {
    const runtime = await state.getRuntime();
    const { client, act, open } = actingAs(await state.getRouter(), USER);
    const desk = await open("crew", { workerId: "j.lead" });
    await act("crew", desk, "respond", { message: "[file:j.mid] [tree] ready the hall" });
    await untilIdle(runtime.stores);

    // What the app reads: the inbox view's board tasks (finished ones too) and its items.
    const view = (await client.view(inboxViewRef, { done: true })).value;
    const top = view.tasks.find((t) => t.assignee === "j.mid");
    const left = view.tasks.find((t) => t.assignee === "j.left");
    const right = view.tasks.find((t) => t.assignee === "j.right");
    tell.over("the tree's rows", [top, left, right].filter((t) => t !== undefined));
    if (top === undefined || left === undefined || right === undefined) {
      failures.push(`setup · the tree has ${view.tasks.map((t) => `${t.assignee}:${t.status}`).join(", ")}`);
      return { failures, evidence: "" };
    }
    // status: the stored status, no mapping; each waits.
    const stored = new Map<string, { status: string }>();
    for (const session of (await runtime.stores.session.list({ userId: USER, orgId: ORG, parentage: "all" } as never)) as Array<{ id: string }>) {
      for (const value of Object.values(await runtime.stores.resourceState.getByPrefix("session", session.id, "tasks/")) as Array<{ state: any }>) stored.set(value.state.id, value.state);
    }
    for (const [name, row] of [["top", top], ["left", left], ["right", right]] as const) {
      const shown = taskView(row as never);
      if (row.status !== stored.get(row.id)?.status || shown.status !== stored.get(row.id)?.status) failures.push(`status · ${name}: the view shows ${row.status}/${shown.status}, stored ${stored.get(row.id)?.status}`);
      if (row.status !== "waiting") failures.push(`status · ${name} is ${row.status}, wanted waiting`);
      const onYou = shown.hold !== null;
      if (onYou !== (name === "left")) failures.push(`on-you · ${name} reads ${onYou ? "" : "not "}waiting on you`);
    }
    const items = view.items.filter((item) => item.task !== null);
    if (items.length !== 1 || items[0]!.task?.taskId !== left.id) failures.push(`on-you · the Inbox lists ${items.map((i) => i.task?.taskId).join(", ") || "nothing"}, wanted only ${left.id}`);
    // tree: the board's own read under the top task, as an app calls it.
    const under = ((await act("crew", desk, "listTasks_tasks", { under: top.id })) as { tasks?: Array<{ id: string }> }).tasks ?? [];
    const ids = under.map((t) => t.id).sort();
    if (JSON.stringify(ids) !== JSON.stringify([left.id, right.id].sort())) failures.push(`tree · listTasks({ under: ${top.id} }) lists [${ids.join(", ")}], wanted [${[left.id, right.id].sort().join(", ")}]`);
    return {
      failures,
      evidence: `${CONTROL === "" ? "" : `control ${CONTROL}: `}top ${top.status} [${(stored.get(top.id) as any)?.holds?.map((h: any) => `${h.source.kind}:${h.ask.kind}`).join(",")}], left ${left.status} [${(stored.get(left.id) as any)?.holds?.map((h: any) => `${h.source.kind}:${h.ask.kind}`).join(",")}], right ${right.status} [${(stored.get(right.id) as any)?.holds?.map((h: any) => `${h.source.kind}:${h.ask.kind}`).join(",")}]; Inbox items ${items.length}; under the top: ${ids.length}`
    };
  } finally {
    await state.dispose();
  }
});
