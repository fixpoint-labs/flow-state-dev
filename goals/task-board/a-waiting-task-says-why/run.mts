/**
 * Goal check — a task that isn't moving says so one way: its stored status is
 * `waiting` and its holds say on what; a task about to run is `queued`, and
 * the claim takes it. No row sits open with nothing to move it. See goal.md.
 *
 * Model-free. A real flow run by `runAction` on the engine's stores, its board
 * on the session. A scripted worker files and parks rows through the board's
 * own calls, the way a worker's turn ends; a scripted model releases held
 * rows through the `updateTask` tool a model is given, and reads the board
 * through `listTasks`. Every grade reads `listTasks`' answer and the task view
 * (`taskView`) of each row, never the collection.
 *
 * Run: pnpm tsx goals/task-board/a-waiting-task-says-why/run.mts
 * Control: GOAL_CONTROL=steer-left-open | release-ignores-roster (see goal.md)
 */
import { randomInt } from "node:crypto";
import { z } from "zod";
import { defineFlow, generator, handler, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { runAction } from "@flow-state-dev/engine";
import { createTaskToolsMixin, type AssigneeRoster } from "@flow-state-dev/orchestration";
import { taskView } from "@flow-state-dev/orchestration/inbox";
import { getOrCreateTaskCollection, ticketForClaim, type Task, type TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { createMockModelResolver, type MockGeneratorInstance } from "@flow-state-dev/testing";
import { durableStores, goalTmpDir, runGoal, runPatchedGoal, stripIntentOverrides, type ModulePatch } from "../../lib/index.mts";

const BOARD = "tasks";
const SCRATCH = goalTmpDir("a-waiting-task-says-why");

const CONTROL = process.env.GOAL_CONTROL ?? "";
const CONTROLS: Record<string, { patches: ModulePatch[]; assertion: string }> = {
  // Before this change: a steer's turn parked the row open, no lease, with nothing to claim it.
  "steer-left-open": {
    assertion: "steer:claimed",
    patches: [
      {
        module: "packages/orchestration/src/tasks/collection/internal.ts",
        from: String.raw`return \{ status: "queued", holds: takenUp, leaseUntil: undefined, turnOwed: true, \.\.\.kept, \.\.\.untaken \};`,
        to: `return { status: "running", holds: takenUp, leaseUntil: undefined, ...kept, ...untaken };`
      }
    ]
  },
  // Before this change: a release reads no roster, so an unassigned held task is queued for no one.
  "release-ignores-roster": {
    assertion: "release:refused",
    patches: [
      {
        module: "packages/orchestration/src/skills/task-tools-mixin.ts",
        from: String.raw`if \(input\.status === "queued" && input\.assignee === undefined && current\.assignee === undefined && !claimless\)`,
        to: `if (false)`
      }
    ]
  }
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const control = CONTROL === "" ? undefined : CONTROLS[CONTROL]!;
if (control !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: control.patches, scratch: SCRATCH, label: `control ${CONTROL}:` }).status);
}

// This flow's generators are scripted; no intent ladder applies.
stripIntentOverrides();

// The assignee mix is picked per run: a different one must pass too.
const pick = <T,>(options: readonly T[]): T => options[randomInt(options.length)]!;
const WORKER = pick(["desk.coder", "eng.builder", "ops.runner"]);
const OTHER = pick(["desk.writer", "eng.reviewer", "ops.auditor"]);
const STAMP = randomInt(1_000_000).toString(36);
/** One row per old way of saying "not moving", and the two bugs' repros. */
const ROWS = {
  release: `held-${STAMP}`, // the held status
  children: `filed-${STAMP}`, // keptOpenBy "filed"
  suspended: `suspended-${STAMP}`, // keptOpenBy "suspended"
  person: `person-${STAMP}`, // keptOpenBy "person": a stop for a person, mirrored
  steer: `steer-${STAMP}`, // keptOpenBy "steer": FIX-2860
  refused: `no-taker-${STAMP}`, // FIX-3111, nothing would take it
  sole: `sole-${STAMP}`, // FIX-3111, one worker would
} as const;

const roster = (members: string[]): AssigneeRoster => ({
  has: (name) => members.includes(name),
  describe: () => members.join(", "),
  soleAssignee: () => (members.length === 1 ? members[0] : undefined),
});

const sessionState = z.object({ tasks: z.record(z.string(), z.unknown()).default({}) });
const board = (ctx: unknown): Promise<TaskCollectionRef> =>
  getOrCreateTaskCollection({ ctx: ctx as never, backing: "state", collectionId: BOARD, state: (ctx as { session: never }).session });

/** A scripted model: each call makes `calls`, then answers with what the tools returned. */
function scripted(calls: Array<{ toolName: string; args: unknown }>): MockGeneratorInstance {
  return {
    calls: [],
    next: (_input: unknown, context?: { toolResults: unknown[] }) =>
      (context?.toolResults.length ?? 0) === 0
        ? { toolCalls: calls.map((call, i) => ({ toolCallId: `call-${i}`, ...call })) }
        : { text: JSON.stringify(context!.toolResults) },
  } as unknown as MockGeneratorInstance;
}

/** The scripted worker: it files and parks rows the way a worker's turn ends, and claims as a board pass does. */
const worker = handler({
  name: "scripted-worker",
  inputSchema: z.object({ step: z.enum(["park", "claim"]) }),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (input, ctx) => {
    const tasks = await board(ctx);
    const claimOf = async (id: string) => {
      const claimed = await tasks.claim(WORKER, { leaseDurationMs: 60_000, eligibility: (t) => t.id === id });
      return claimed === null ? null : ticketForClaim(BOARD, claimed);
    };
    if (input.step === "claim") {
      // A board pass after the turns ended: what it takes runs.
      const taken: string[] = [];
      for (const id of [ROWS.steer, ROWS.sole, ROWS.release, ROWS.children, ROWS.suspended, ROWS.person]) {
        if ((await claimOf(id)) !== null) taken.push(id);
      }
      return { taken };
    }
    await tasks.createTask({ id: ROWS.release, goal: "Wait for a go", assignee: WORKER, held: true });
    await tasks.createTask({ id: ROWS.refused, goal: "Pick someone later", held: true });
    await tasks.createTask({ id: ROWS.sole, goal: "Pick someone later too", held: true });
    const parked: Record<string, unknown> = {};
    for (const [id, on] of [
      [ROWS.children, "children"],
      [ROWS.suspended, "suspended"],
      [ROWS.person, "suspended"],
      [ROWS.steer, "steer"],
    ] as const) {
      await tasks.createTask({ id, goal: `Work ${id}`, assignee: WORKER });
      const claim = await claimOf(id);
      if (claim === null) throw new Error(`setup: ${id} was not claimed`);
      // The claim gate links the run working it, as on every dispatched attempt.
      await tasks.linkRun(id, { sessionId: ctx.session.identity.id, requestId: ctx.request.identity.id, attempt: claim.attempt }, { claim });
      const hold =
        id === ROWS.person
          ? {
              id: `susp_${STAMP}`,
              actor: "user" as const,
              openedAt: Date.now(),
              source: { kind: "suspension" as const, requestId: ctx.request.identity.id, suspensionId: `susp_${STAMP}` },
              ask: { kind: "approval" as const, prompt: "Ship it?" },
            }
          : undefined;
      parked[id] = await tasks.parkTurn!(id, on, { claim, ...(hold === undefined ? {} : { hold }), ...(on === "steer" ? { owesTurn: true } : {}) });
    }
    return parked;
  },
});

const releaser = (name: string, members: string[], id: string) =>
  generator({
    name,
    model: createMockModelResolver({ generators: { [name]: scripted([{ toolName: "updateTask", args: { id, status: "queued" } }]) } })(name, name),
    prompt: "Release the task.",
    itemVisibility: { client: false, history: false },
    uses: [createTaskToolsMixin(board, roster(members))],
  });

const reader = generator({
  name: "board-reader",
  model: createMockModelResolver({ generators: { "board-reader": scripted([{ toolName: "listTasks", args: {} }]) } })("board-reader", "board-reader"),
  prompt: "List the tasks.",
  itemVisibility: { client: false, history: false },
  uses: [createTaskToolsMixin(board)],
});

const flow = defineFlow({
  kind: "goal-a-waiting-task-says-why",
  session: { stateSchema: sessionState },
  actions: {
    work: { block: worker, inputSchema: z.object({ step: z.enum(["park", "claim"]) }) },
    // Two workers could take it: nothing claims a task naming nobody.
    releaseToNoOne: { block: releaser("release-to-no-one", [WORKER, OTHER], ROWS.refused), inputSchema: z.unknown() },
    // One worker is left by its release.
    releaseToSole: { block: releaser("release-to-sole", [WORKER], ROWS.sole), inputSchema: z.unknown() },
    list: { block: reader, inputSchema: z.unknown() },
  },
} as never)();

type ToolResult = { toolName: string; result: any };

await runGoal(async (failures) => {
  const { stores, runtimeConfig } = durableStores();
  const sessionId = oneOffSessionId();
  const act = async (actionName: string, input: unknown) => {
    const result = await runAction({ sessionId, orgId: DEFAULT_ORG_ID, flow: flow as never, actionName, input, userId: "goal-user", stores, runtimeConfig: runtimeConfig as never });
    const record = await stores.request.get(result.requestId!);
    if (record?.status !== "completed") throw new Error(`setup: ${actionName} ended ${record?.status}: ${JSON.stringify(record?.result ?? null).slice(0, 400)}`);
    return (record.result as { output?: unknown } | undefined)?.output;
  };
  const toolResults = (output: unknown): ToolResult[] => JSON.parse(String(output)) as ToolResult[];
  const listed = async (): Promise<Task[]> => {
    const [read] = toolResults(await act("list", {}));
    if (read?.result?.ok !== true) throw new Error(`setup: listTasks answered ${JSON.stringify(read?.result)}`);
    return read.result.tasks as Task[];
  };

  const parked = await act("work", { step: "park" });
  const [noOne] = toolResults(await act("releaseToNoOne", {}));
  const [sole] = toolResults(await act("releaseToSole", {}));
  const before = await listed();
  const { taken } = (await act("work", { step: "claim" })) as { taken: string[] };
  const after = await listed();
  const at = (rows: Task[], id: string) => rows.find((row) => row.id === id);
  const kinds = (row: Task | undefined) => (row?.holds ?? []).map((hold) => `${hold.source.kind}:${hold.ask.kind}`);

  // Each hold kind's row reads waiting with that hold, and the claim leaves it.
  for (const [id, want] of [
    [ROWS.release, "board:release"],
    [ROWS.children, "board:children"],
    [ROWS.suspended, "board:suspended"],
    [ROWS.person, "suspension:approval"],
    [ROWS.refused, "board:release"],
  ] as const) {
    const row = at(before, id);
    if (row?.status !== "waiting" || !kinds(row).includes(want)) {
      failures.push(`hold:${want} — wanted ${id} waiting on ${want}; listTasks read ${row?.status} with ${JSON.stringify(kinds(row))}`);
    }
    if (taken.includes(id)) failures.push(`hold:not-claimed — ${id} waits on ${want}, and the claim took it`);
  }
  // "On you" is read from the holds: only the person's row is waiting on the user.
  for (const row of before) {
    const view = taskView({ ...row, board: BOARD } as never);
    if (view.status !== row.status) failures.push(`view:status — ${row.id}'s view reads ${view.status}, stored ${row.status}`);
    const onYou = view.hold !== null;
    if (onYou !== (row.id === ROWS.person)) failures.push(`view:on-you — ${row.id} reads ${onYou ? "" : "not "}waiting on you`);
  }

  // FIX-2860: a steer's turn left the row queued for the turn it owes, and the claim took it.
  const steered = at(before, ROWS.steer);
  if (steered?.status !== "queued") failures.push(`steer:queued — wanted the steered row queued for its turn; it reads ${steered?.status}`);
  if (!taken.includes(ROWS.steer) || at(after, ROWS.steer)?.status !== "running") {
    failures.push(`steer:claimed — wanted the steered row claimed again and running; taken ${JSON.stringify(taken)}, it reads ${at(after, ROWS.steer)?.status}`);
  }

  // FIX-3111: a release follows the filing rule for its assignee.
  const refusedRow = at(before, ROWS.refused);
  if (noOne?.result?.ok !== false || !/^no_taker: /.test(String(noOne?.result?.error)) || refusedRow?.status !== "waiting") {
    failures.push(`release:refused — wanted the release refused by name with two workers to pick from, and the row left waiting; got ${JSON.stringify(noOne?.result)}, the row ${refusedRow?.status}`);
  }
  const soleRow = at(after, ROWS.sole);
  if (sole?.result?.ok !== true || soleRow?.assignee !== WORKER || !taken.includes(ROWS.sole) || soleRow?.status !== "running") {
    failures.push(`release:sole — wanted the release to go to ${WORKER}, the one worker, and run; got ${JSON.stringify(sole?.result)}, the row ${soleRow?.status} for ${soleRow?.assignee}`);
  }

  // Every row ends in a state something moves: queued for the claim, running in the hands of the
  // claim that just took it, or waiting on an open hold that names what releases it.
  for (const row of after) {
    const open = (row.holds ?? []).length > 0;
    const moves = row.status === "queued" || (row.status === "running" && taken.includes(row.id)) || (row.status === "waiting" && open);
    if (!moves) failures.push(`every-row-moves — ${row.id} reads ${row.status}, holds ${JSON.stringify(kinds(row))}, ${taken.includes(row.id) ? "" : "not "}claimed: nothing moves it`);
  }

  if (control !== undefined) {
    const named = failures.some((f) => f.startsWith(`${control.assertion} `));
    failures.unshift(named ? `control ${CONTROL}: ${control.assertion} failed, as it must` : `control ${CONTROL}: ${control.assertion} did NOT fail, so the check can't see what the control removes`);
  }
  return {
    failures,
    evidence:
      `workers ${WORKER}, ${OTHER}; parked ${JSON.stringify(parked)}; ` +
      `rows ${JSON.stringify(before.map((row) => [row.id.split("-")[0], row.status, kinds(row)]))}; ` +
      `claimed ${JSON.stringify(taken.map((id) => id.split("-")[0]))}; release to no one ${String(noOne?.result?.error ?? noOne?.result?.ok).slice(0, 60)}; ` +
      `release to the one worker ${soleRow?.assignee}, ${soleRow?.status}`,
  };
});
