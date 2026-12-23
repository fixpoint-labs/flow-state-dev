/**
 * Goal check — a worker flow that can't do what its roles promise is refused
 * when it is hired, and every worker takes a user's message on `respond` and
 * runs its delegation board on `dispatch`. No model. The legs, what each
 * reads, and the control are in goal.md.
 *
 *   a  five flows with one fault each are each refused by the workforce kit's hire,
 *      with one problem naming the flow, the role and the entry; nothing hired
 *   b  a flow `workerFlow` builds from a `respond` door and its entry points
 *      hires as both roles on a real engine; a task it files
 *      starts through `dispatch`, and its ending arrives on `onTaskSettled`
 *   c  the repo's worker flows (agent, coordinator, Shift Manager's devteam)
 *      hire; each has `respond` and no `run`, and each manager `dispatch` and
 *      no `runTaskBoard`, read off the registered copies
 *
 * Run: pnpm tsx goals/workers/roles-checked-at-hire/run.mts
 * Control: GOAL_CONTROL=no-role-check (the role check removed from the hire; the goal DSL re-runs this file under the patch)
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { taskLedgers } from "@flow-state-dev/orchestration/task-board";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import {
  messageReceivedEntry,
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type WorkerInstallation,
  type WorkerManifest,
  type WorkerRole
} from "@flow-state-dev/workforce";
import {
  RUN_STAMP,
  actingAs,
  installWorkers,
  silentLogger,
  untilIdle,
  workforceTree,
  type ModulePatch
} from "../../lib/index.mts";
import { openLab } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { harnessStub } from "@flow-state-dev/harness-manager";
import { readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { errorText } from "@flow-state-dev/core/helpers";
import { goal } from "../../lib/goal.mts";

const USER_ID = "u_roles_at_hire";
const ORG_ID = "org_roles_at_hire";

const CONTROLS: Record<string, ModulePatch[]> = {
  // The hire with no role check: a flow's roles, and its factories' pieces, go unread.
  "no-role-check": [
    {
      module: "packages/workforce/src/worker-flow-contract.ts",
      from: String.raw`\.\.\.roleProblems\(name, flow, roles\)`,
      to: "...[]"
    }
  ]
};


const doorInput = z.object({ message: z.string() });
const turn = handler({ name: "roles-goal-turn", inputSchema: doorInput, execute: async () => "Noted." });
const respond = { inputSchema: doorInput.strict(), block: turn, userMessage: (input: { message: string }) => input.message };

/** The message ear every flow the kit hires carries, so a fixture's one fault is its role fault. */
const ear = (installation: WorkerInstallation, kind: string) => ({ onMessageReceived: messageReceivedEntry({ installation, flowKind: kind }) });

/** A worker flow on `installation`, with the door, the message ear and whatever `over` adds. */
function flowOn(installation: WorkerInstallation, kind: string, over: Record<string, unknown> = {}): unknown {
  return defineFlow({
    kind,
    cardinality: "collection",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources },
    actions: { respond },
    internal: { actions: ear(installation, kind) },
    ...over
  } as never);
}

/**
 * Leg a's five flows. Each has one fault only the role check can refuse, and
 * the words its one problem must hold: the flow, the role, the entry. The
 * manager's task board is `workerFlow`'s to install, so no app spreads part of
 * it: a flow that declares a manager without the builder carries entries of
 * its own.
 */
const BROKEN: Array<{ name: string; fault: string; roles: string[]; build: (i: WorkerInstallation) => unknown; names: string[] }> = [
  {
    name: "takes-nothing",
    fault: "a contributor without `onTaskReceived`",
    roles: ["contributor"],
    build: (i) => flowOn(i, "takes-nothing"),
    names: ['"contributor"', '"onTaskReceived"', "workerTaskEntry"]
  },
  {
    name: "gated-elsewhere",
    fault: "an `onTaskReceived` not built by `workerTaskEntry`",
    roles: ["contributor"],
    build: (i) =>
      flowOn(i, "gated-elsewhere", {
        task: { actions: { onTaskReceived: { block: turn, from: taskLedgers({ name: "feature-board", resolve: async () => undefined as never }) } } }
      }),
    names: ['"contributor"', '"onTaskReceived"', "workerTaskEntry"]
  },
  {
    name: "own-pass",
    fault: "a manager whose `dispatch` is its own, not its task board's",
    roles: ["manager"],
    build: (i) =>
      flowOn(i, "own-pass", { internal: { actions: { ...ear(i, "own-pass"), dispatch: { inputSchema: z.object({}).strict(), block: turn } } } }),
    names: ['"manager"', '"dispatch"', "workerFlow"]
  },
  {
    name: "quiet-taker",
    fault: "a `workerTaskEntry` with `contributor` undeclared",
    roles: [],
    build: (i) => flowOn(i, "quiet-taker", { task: { actions: { onTaskReceived: workerTaskEntry({ name: "quiet-taker-work", turn }) } } }),
    names: ['"contributor"', '"onTaskReceived"', "roles"]
  },
  {
    name: "old-door",
    fault: "a door named `run`",
    roles: [],
    build: (i) => flowOn(i, "old-door", { actions: { run: respond } }),
    names: ['"run"', '"respond"']
  }
];

/** What the workforce kit's hire did with one flow: the copies it served, or what it threw. */
async function hire(entry: { name: string; roles: string[]; build: (i: WorkerInstallation) => unknown }): Promise<{ copies?: FlowInstance[]; refusal?: string }> {
  try {
    return { copies: (await installWorkers(workforceTree([]), { [entry.name]: workerFlow(entry.build, { roles: entry.roles as WorkerRole[] }) })).copies };
  } catch (error) {
    return { refusal: errorText(error) };
  }
}

/** The names a registered copy declares in each section. */
const namesOf = (copy: FlowInstance) => ({
  actions: Object.keys((copy as { actions?: object }).actions ?? {}),
  internal: Object.keys((copy as { internal?: { actions?: object } }).internal?.actions ?? {})
});

await goal("workers › roles checked at hire", { model: "n/a" })
  // The door named `run` is still refused, by the door check, which the control leaves on.
  .control("no-role-check", { patches: CONTROLS["no-role-check"]!, mustFail: ["a:refused"] })
  .leg("a", "five flows with one fault each are each refused by the hire, with one problem naming the flow, the role and the entry", async ({ fail, over, evidence }) => {
    const refused: string[] = [];
    for (const broken of over("broken flows", BROKEN)) {
      const { copies, refusal } = await hire(broken);
      if (refusal === undefined) {
        fail("refused", `${broken.name} (${broken.fault}): hired ${copies?.length ?? 0} copies, nothing refused`);
        continue;
      }
      const problems = refusal.split("\n  - ").slice(1);
      if (problems.length !== 1) {
        fail("one-problem", `${broken.name}: ${problems.length} problems: ${refusal}`);
        continue;
      }
      const problem = problems[0]!;
      const missing = [`"${broken.name}"`, ...broken.names].filter((word) => !problem.includes(word));
      if (missing.length > 0) fail("names", `${broken.name}: the problem doesn't name ${missing.join(", ")}: ${problem}`);
      else refused.push(broken.name);
    }
    evidence(`${refused.length}/${BROKEN.length} broken flows refused at hire, each with one problem naming flow, role and entry (${refused.join(", ")})`);
  })
  .leg("b", "a flow workerFlow builds from a respond door and its entry points hires as both roles; its task starts through dispatch and ends on onTaskSettled", async ({ fail, over, evidence }) => {
    const LEAD = "desk.lead";
    const HAND = "desk.hand";
    const workers: WorkerManifest[] = [
      { id: LEAD, declared: { flow: "desk", description: "Files the work.", delegates: [HAND] }, body: "Files the work." },
      { id: HAND, declared: { flow: "desk", description: "Does the work." }, body: "Does the work." }
    ];
    // Its roles are read from its entry points: the builder's task board makes it a manager, `onTaskReceived` a contributor.
    const desk = workerFlow((installation) => ({
      kind: "desk",
      cardinality: "collection",
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources },
      actions: { respond },
      onMessageReceived: turn,
      onTaskSettled: turn,
      onTaskReceived: workerTaskEntry({ name: "roles-goal-desk-work", turn })
    }));
    let hired: FlowInstance[] = [];
    try {
      hired = (await installWorkers(workforceTree(workers), { desk })).copies;
    } catch (error) {
      fail("hired", `the flow built from the factories was refused: ${errorText(error)}`);
    }
    let filedEnded = false;
    if (hired.length > 0) {
      const state = createFlowState({
        flows: hired,
        stores: { default: { primary: inMemoryStores() } },
        logger: silentLogger,
        resolvePrincipal: (context: any) => {
          const user = context.request?.headers.get("x-user");
          return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
        }
      } as never);
      try {
        const runtime = await state.getRuntime();
        const { act, open } = actingAs(await state.getRouter(), USER_ID);
        const conversation = await open("desk", { workerId: LEAD });
        const goal = `count the chairs ${RUN_STAMP}`;
        const filed = await act("desk", conversation, "createTask_tasks", { goal, assignee: HAND });
        if (filed?.ok !== true) fail("filed", `the lead's conversation could not file: ${JSON.stringify(filed)}`);
        await untilIdle(runtime.stores);

        // What the engine ran, read from its request store.
        const requests = await runtime.stores.request.list({ sessionId: conversation });
        const ran = (name: string) => requests.filter((r) => r.actionName === name && r.status === "completed");
        over("the conversation's requests", requests);
        if (ran("dispatch").length === 0) fail("dispatch", `no completed \`dispatch\` in the conversation: ${requests.map((r) => `${r.actionName}:${r.status}`).join(", ")}`);
        if (requests.some((r) => r.actionName === "runTaskBoard")) fail("dispatch", "the conversation ran `runTaskBoard`");
        if (ran("onTaskSettled").length === 0) fail("settled", `the task's ending never arrived on \`onTaskSettled\`: ${requests.map((r) => `${r.actionName}:${r.status}`).join(", ")}`);
        const all = await runtime.stores.request.list({});
        if (!all.some((r) => r.actionName === "onTaskReceived" && r.status === "completed" && r.sessionId !== conversation)) {
          fail("worked", "no completed `onTaskReceived` ran in a task session of its own");
        }
        const rows = Object.values(await runtime.stores.resourceState.getByPrefix("user", `${USER_ID}:~org:${ORG_ID}`, "tasks/")).map(
          (value) => value.state as Task
        );
        const row = over("the stored tasks", rows).find((r) => r.goal === goal);
        if (row?.status !== "done") fail("completed", `the task is ${row?.status ?? "not stored"}, not completed`);
        else filedEnded = true;
      } finally {
        await state.dispose?.();
      }
    }
    evidence(`the factory-built flow hired as contributor and manager, its task ${filedEnded ? "completed" : "did not complete"} through \`dispatch\` and \`onTaskSettled\``);
  })
  .leg("c", "the repo's worker flows hire; each has respond and no run, and each manager dispatch and no runTaskBoard", async ({ fail, over, evidence }) => {
    const copies: Array<{ host: string; copy: FlowInstance; manager: boolean }> = [];
    {
      try {
        // The kit's own built-in agent and coordinator, as an app gets them from config alone.
        const built = await installWorkers(workforceTree([]), {}, { agent: {}, coordinator: { routeModel: "roles-goal/route" } });
        const resolved = built.installation.workerFlows();
        for (const copy of built.copies) {
          // The roster flow is no worker flow; a host with no roles reads as none.
          if (resolved[copy.id] === undefined) continue;
          const roles: readonly string[] = resolved[copy.id]!.roles ?? [];
          copies.push({ host: "built-ins", copy, manager: roles.includes("manager") || roles.includes("coordinator") });
        }
      } catch (error) {
        fail("hired", `the built-in agent and coordinator were refused: ${errorText(error)}`);
      }
    }
    const root = mkdtempSync(join(tmpdir(), "roles-goal-devteam-"));
    try {
      const lab = await openLab({
        stores: inMemoryStores(),
        harnesses: [readyHarness(harnessStub().slot)],
        runTimeoutMs: 30_000,
        workspace: { root, remotes: { allow: ["file"] } },
        coderWorkerId: "eng.coder",
        inventory: true,
        logger: silentLogger
      } as never);
      try {
        const resolved = lab.installation.workerFlows();
        const runtime = await lab.state.getRuntime();
        for (const flowName of Object.keys(resolved)) {
          const copy = runtime.registry.get(flowName) as FlowInstance | undefined;
          if (copy === undefined) {
            fail("registered", `Shift Manager's "${flowName}" is not registered`);
            continue;
          }
          const roles: readonly string[] = resolved[flowName]!.roles ?? [];
          copies.push({ host: "devteam", copy, manager: roles.includes("manager") || roles.includes("coordinator") });
        }
      } finally {
        await lab.dispose();
      }
    } catch (error) {
      fail("hired", `Shift Manager's devteam host did not open: ${errorText(error)}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    for (const { host, copy, manager } of over("registered worker flows", copies)) {
      const { actions, internal } = namesOf(copy);
      if (!actions.includes("respond")) fail("respond", `${host} "${copy.id}" has no \`respond\`: ${actions.join(", ")}`);
      if (actions.includes("run")) fail("no-run", `${host} "${copy.id}" still has \`run\``);
      if (manager && !internal.includes("dispatch")) fail("dispatch", `${host} manager "${copy.id}" has no \`dispatch\``);
      if (internal.includes("runTaskBoard")) fail("no-runTaskBoard", `${host} "${copy.id}" still has \`runTaskBoard\``);
    }
    const managers = over("managers", copies.filter((c) => c.manager));
    evidence(`${copies.length} registered worker flows (${copies.map((c) => `${c.host}:${c.copy.id}`).join(", ")}) take \`respond\`, ${managers.length} managers run \`dispatch\``);
  })
  .run();
