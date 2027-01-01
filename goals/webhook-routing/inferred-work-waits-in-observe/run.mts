/**
 * What this run proves is `goal.md` beside this file. Built on the goal DSL:
 * setup subscribes the desks and routes the fixture's events; legs a–g are
 * goal.md's Signal (a)–(g), and `no-gate` is a control declared with its patch.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { SubscriptionEvent } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { routeServiceEvent } from "@flow-state-dev/engine/internal";
import { inboxItems } from "@flow-state-dev/orchestration/inbox";
import { reconcileInbox, taskTruthOf } from "@flow-state-dev/orchestration/inbox/check";
import { createMockModelResolver, mockEvaluationModel, mockGenerator } from "@flow-state-dev/testing";
import {
  COORDINATOR_ROUTE,
  WORKER_MESSAGES_PATTERN,
  defineCoordinatorFlow,
  defineSubscriptionServiceFlow,
  messageReceivedEntry,
  subscriptionResources,
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type SubscriptionProvider,
  type WorkerInstallation,
  type WorkerManifest
} from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { workerRoutineVerbs } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { workforceTree, workforceFolders } from "../../lib/index.mts";
import { type ModulePatch } from "../../lib/module-patch.mts";
import { goal } from "../../lib/goal.mts";
import { sessionBoardRows } from "../../lib/session-boards.mts";

const ORG = "acme";

/** The controls, each degrading production code as it loads. */
const PATCHES: Record<string, ModulePatch[]> = {
  // The board's write adds no confirm: an inferred turn files as asked.
  "no-gate": [
    {
      module: "packages/workforce/src/conversation-board/board.ts",
      from: String.raw`const held = holdsFiling\?\.\(ctx, init\);`,
      to: "const held = undefined as { prompt: string; metadata: Record<string, unknown> } | undefined; void holdsFiling;"
    }
  ]
};

// ---- the fixture ------------------------------------------------------------

/** Each event's role in the fixture, which the oracle grades. */
type Role = "inferred" | "addressed" | "heard" | "unlisted" | "outsider" | "multi";
type FixtureEvent = { role: Role; event: SubscriptionEvent };

const REPO = "github:acme/api";
const PR = "github:acme/api#412";
let n = 0;
function issue(role: Role, fields: Partial<SubscriptionEvent> = {}): FixtureEvent {
  n += 1;
  const mark = role === "addressed" ? `[evt-addr-${n}]` : role === "multi" ? `[evt-multi-${n}]` : `[evt-inf-${n}]`;
  return {
    role,
    event: {
      provider: "github",
      threads: [REPO, `${REPO}#${900 + n}`],
      kind: "issue",
      object: { id: `issue-${n}`, version: 1 },
      sender: { id: "octocat", name: "The Octocat", role: "member" },
      audience: "public",
      title: `Issue ${mark}`,
      text: "The export button does nothing.",
      labels: [],
      url: `https://github.com/acme/api/issues/${900 + n}`,
      received: Date.now(),
      at: Date.now(),
      ...fields
    }
  };
}

const FIXTURE: FixtureEvent[] = [
  issue("inferred"),
  issue("addressed", { addressed: true }),
  // A comment on #412 that alice's follower hears: no coordinator hears it.
  issue("heard", { kind: "comment", threads: [REPO, PR], object: { id: "comment-1", version: 1 } }),
  // A review: a kind the app doesn't forward.
  issue("unlisted", { kind: "review", threads: [REPO, PR], object: { id: "review-1", version: 1 } }),
  issue("outsider", { sender: { id: "stranger", name: "Stranger", role: "outsider" } }),
  // One inferred event its turn files three ways: plainly, with its own hold, and as a step for itself.
  issue("multi"),
  issue("addressed", { addressed: true })
];

/** The oracle: what the spec says of each role, with no routing or screen code. */
const ORACLE = {
  forwarded: FIXTURE.filter((f) => f.role === "inferred" || f.role === "addressed" || f.role === "multi").map((f) => f.event.object.id),
  dropped: FIXTURE.filter((f) => f.role === "unlisted" || f.role === "outsider").length,
  asks: FIXTURE.filter((f) => f.role === "addressed").map((f) => f.event.title.match(/\[evt-[^\]]+\]/)![0])
};

// ---- the app ----------------------------------------------------------------

const github: SubscriptionProvider = {
  provider: "github",
  canRead: (thread) => thread.startsWith("github:acme/api"),
  self: (ctx) => `${(ctx.session.identity as { userId: string }).userId}-gh`,
  // Every sender is one the user trusts, so what holds a task here is the desk's mode and not whose words filed it.
  trusts: () => true
};

const desk = (mode: "observe" | "auto" | "off"): Pick<WorkerManifest, "id" | "declared" | "body"> => ({
  id: `desk.${mode}`,
  declared: { flow: "coordinator", delegates: ["eng.doer"], inferredWork: mode, description: `The ${mode} desk.` },
  body: `[desk:${mode}] Triage what reaches you.`
});
const directory = workforceTree([
  desk("observe"),
  desk("auto"),
  desk("off"),
  { id: "eng.doer", declared: { flow: "doer", description: "Does the work." }, body: "" },
  { id: "eng.follower", declared: { flow: "follower", description: "Follows a PR." }, body: "" }
]);

/** Every attempt the delegate ran, by task id. */
const attempts: string[] = [];
const doorInput = z.object({ message: z.string() });
const doer = handler({
  name: "doer-turn",
  inputSchema: doorInput,
  execute: async (input, ctx) => {
    attempts.push(String((ctx.session.state as Record<string, unknown>).taskId));
    return `did: ${input.message}`;
  }
});
const doerFlow = workerFlow(
  (installation) =>
    defineFlow({
      kind: "doer",
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources, ...workerMessagesResources },
      actions: { respond: { inputSchema: doorInput, block: doer, userMessage: (i: { message: string }) => i.message } },
      internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "doer", hears: "task-sessions" }) } },
      task: { actions: { onTaskReceived: workerTaskEntry({ name: "doer-task", turn: doer }) } }
    }),
  { roles: ["contributor"] }
);
const followerFlow = workerFlow(
  (installation) => {
    const tools = workerRoutineVerbs(installation);
    return defineFlow({
      kind: "follower",
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources, ...workerMessagesResources, ...subscriptionResources },
      actions: {
        respond: { inputSchema: doorInput, block: doer, userMessage: (i: { message: string }) => i.message },
        saveRoutine: { inputSchema: tools.saveRoutine.inputSchema, block: tools.saveRoutine }
      },
      internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "follower" }) } },
      task: { actions: { onTaskReceived: workerTaskEntry({ name: "follower-task", turn: doer }) } }
    });
  },
  { roles: ["contributor"] }
);
// The goal's own coordinator, in place of the kit's: routes on the scripted fit check, with routines.
const coordinator = workerFlow((installation) => defineCoordinatorFlow({ installation, routeModel: "scripted/fit", routines: true }));

/**
 * The judgment turn: on the latest forwarded event it reads, it files one
 * task for the delegate with no `askUser` (the anti-game: the model asks
 * nothing itself); on a `multi` event, three filings. Every call is kept with
 * its desk and the event it answered.
 */
const calls: Array<{ desk: string; mark: string | undefined }> = [];
const handled = new Set<string>();
const step: { toolCalls?: Array<{ toolCallId: string; toolName: string; args: unknown }> } = {};
const judgment = mockGenerator({
  name: "coordinator-judgment",
  script: [
    {
      when: (input: unknown) => {
        const text = JSON.stringify(input);
        const deskOf = /\[desk:(\w+)\]/.exec(text)?.[1] ?? "?";
        // The latest forward this conversation read, by its message id (`sub_<object>@<version>:<session>`):
        // its object names the event, and its session the conversation (two users' desks of one mode are two).
        const latest = [...text.matchAll(/sub_([^@"\\]+)@\d+:(sess_[A-Za-z0-9_]+)/g)].at(-1);
        const mark = FIXTURE.find((f) => f.event.object.id === latest?.[1])?.event.title.match(/\[evt-[^\]]+\]/)?.[0];
        calls.push({ desk: deskOf, mark });
        const key = `${latest?.[2]}:${mark}`;
        if (mark === undefined || handled.has(key)) return false;
        handled.add(key);
        const filing = (id: string, extra: Record<string, unknown> = {}) => ({
          toolCallId: `${key}:${id}`,
          toolName: "createTask",
          args: { goal: `Triage ${mark} (${id})`, assignee: "eng.doer", ...extra }
        });
        step.toolCalls = mark.startsWith("[evt-multi")
          ? [filing("plain"), filing("held", { held: true }), { ...filing("step"), args: { goal: `Triage ${mark} (step)`, assignee: `desk.${deskOf}` } }]
          : [filing("plain")];
        return true;
      },
      then: step
    },
    { when: () => true, then: { text: "Done." } }
  ]
});
const models = createMockModelResolver({
  evaluators: { [COORDINATOR_ROUTE]: mockEvaluationModel({ answers: { worker: { type: "choice", choice: "eng.doer" } } }) },
  generators: { "coordinator-judgment": judgment }
});

/** The service flow, built on the installation the kit hires. */
const service = (installation: WorkerInstallation) => [
  defineSubscriptionServiceFlow({ kind: "github-service", provider: github, installation, forwards: { kinds: ["issue", "comment"] } })
];
const stores = inMemoryStores();
const state = createFlowState({
  kits: [workforce({ routines: { providers: [github] } })], folders: workforceFolders(directory),
  fill: {
    [workforce.slots.workerFlows]: { doer: doerFlow, follower: followerFlow, coordinator },
    [workforce.slots.flows]: { service }
  },
  stores: { default: { primary: stores } },
  modelResolver: models,
  resolvePrincipal: (context: any) => {
    const user = context.request?.headers.get("x-user");
    return typeof user === "string" ? { userId: user, orgId: ORG } : null;
  },
  // The router's inbound host, as a transport adapter is handed it: what an ingestion routes through.
  adapters: [{ source: "goal-ingestion", createBindings: (host: unknown) => ((inbound = host), {}) }]
} as never) as any;
let inbound: unknown;

const act = async (userId: string, sessionId: string, flow: string, actionName: string, input: unknown) => {
  const runtime = await state.getRuntime();
  return (await runAction({ flow: runtime.registry.get(flow)! as never, actionName, input, userId, orgId: ORG, sessionId, stores: runtime.stores, runtimeConfig: { ...runtime.runtimeConfig } })) as { output?: any };
};
const create = async (userId: string, flow: string, workerId: string): Promise<string> => {
  const router = await state.getRouter();
  const res = await router.POST(
    new Request(`http://goal.local/api/flows/${flow}/sessions`, { method: "POST", headers: { "content-type": "application/json", "x-user": userId }, body: JSON.stringify({ userId, state: { workerId } }) }),
    { params: { path: [flow, "sessions"] } }
  );
  const body = (await res.json()) as { session?: { id: string } };
  if (body.session === undefined) throw new Error(`creating ${workerId}'s session failed: ${JSON.stringify(body)}`);
  return body.session.id;
};
/** Nothing running, on three reads one after another. */
const quiet = async () => {
  const runtime = await state.getRuntime();
  for (let calm = 0, until = Date.now() + 30_000; calm < 3; ) {
    if (Date.now() > until) throw new Error("the host never went quiet");
    const running = (await runtime.stores.request.list({})).some((r: { status: string; finalizedAtMs?: number | null }) => r.status === "in_progress" || (r.status !== "suspended" && r.status !== "pending" && r.finalizedAtMs == null));
    calm = running ? 0 : calm + 1;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
};
const boardTasks = async (userId: string) => {
  const runtime = await state.getRuntime();
  return sessionBoardRows<any>(runtime.stores as never, userId, ORG);
};

// ---- the run ----------------------------------------------------------------

const MODES = ["observe", "auto", "off"] as const;
const USERS = ["alice", "bob"] as const;
const sessions: Record<string, string> = {};

/** The desk whose conversation a task is on: its board names that conversation. */
const deskOf = (task: any) => Object.entries(sessions).find(([, id]) => decodeURIComponent(String(task.board)).includes(id))?.[0];
const tasksFor = (all: any[], key: string) => all.filter((task) => deskOf(task) === key);
const isAsk = (task: any) => ORACLE.asks.some((mark) => String(task.goal).includes(mark));
const confirms = (task: any) => (task.holds ?? []).filter((h: any) => h.ask?.kind === "approval");

await goal("webhook-routing › inferred work waits in observe", { model: "n/a" })
  .control("no-gate", { patches: PATCHES["no-gate"]!, mustFail: ["b:confirm", "g:confirm"], alsoRed: ["b:no-attempt", "g:filings"] })
  .setup(async ({ over }) => {
    for (const user of USERS) {
      for (const mode of user === "alice" ? MODES : (["observe"] as const)) {
        const id = await create(user, "coordinator", `desk.${mode}`);
        sessions[`${user}:${mode}`] = id;
        const out = (await act(user, id, "coordinator", "saveRoutine", { trigger: { event: { provider: "github", thread: REPO, unmatched: true, interest: "new issues nobody picked up" } } })).output;
        if (out?.ok !== true) throw new Error(`desk.${mode} couldn't subscribe: ${JSON.stringify(out)}`);
      }
    }
    const follower = await create("alice", "follower", "eng.follower");
    await act("alice", follower, "follower", "saveRoutine", { trigger: { event: { provider: "github", thread: PR, kinds: ["comment"], interest: "comments on my PR" } } });

    const routed: any[] = [];
    for (const { event } of FIXTURE) {
      await state.getRouter();
      const out = await routeServiceEvent(inbound as never, {
        flowKind: "github-service",
        entry: "routeSubscriptionEvent",
        input: event,
        principal: { userId: "service:github", orgId: ORG }
      });
      if (out.error !== undefined) throw new Error(`routing failed: ${JSON.stringify(out.error)}`);
      await Promise.all(out.ownerRuns.map((run: { finished?: Promise<unknown> }) => run.finished));
      await quiet();
      routed.push(out.output);
    }

    const tasksOf = async (user: string) => over(`${user}'s board tasks`, await boardTasks(user), { emptyIs: "nothing was ever filed" });
    const all = [...(await tasksOf("alice")), ...(await tasksOf("bob"))];
    const runtime = await state.getRuntime();
    return { routed, all, runtime };
  })
  .leg("a", "the service flow files no task", async ({ runtime, check }) => {
    const serviceTasks = await sessionBoardRows(runtime.stores as never, "service:github", ORG);
    check("service-files-none", serviceTasks.length === 0, `${serviceTasks.length} board task(s) in the service principal's cell`);
  })
  .leg("b", "in observe, every inferred task holds a confirm and runs no attempt, and the Inbox reconciles", ({ all, check, over }) => {
    for (const key of ["alice:observe", "bob:observe"]) {
      const inferred = over(`${key}'s inferred tasks`, tasksFor(all, key).filter((task) => !isAsk(task)));
      for (const task of inferred) {
        check("confirm", confirms(task).length === 1, `${key}'s "${task.goal}" holds ${confirms(task).length} confirm(s)`);
        check("no-attempt", !(attempts.includes(task.id) || (task.attempts ?? 0) > 0), `${key}'s "${task.goal}" started an attempt`);
      }
      const inputs = tasksFor(all, key).map((task) => ({ board: `${sessions[key]}.tasks`, holder: { sessionId: sessions[key]!, action: "updateTask_tasks" }, id: task.id, goal: task.goal, status: task.status, holds: task.holds ?? [], steers: task.steers ?? [] }));
      const reconciled = reconcileInbox(inboxItems({ rows: inputs, suspensions: [], flowOf: () => "coordinator" }), { rows: taskTruthOf(inputs), suspensions: [], closed: [] } as never);
      check("inbox", reconciled.green, `${key}'s Inbox doesn't reconcile: ${JSON.stringify(reconciled)}`);
    }
  })
  .leg("c", "in auto, the same inferred tasks run", ({ all, check, over }) => {
    // A filing the model held itself waits in every mode: (c) reads the rest.
    // And a step for itself runs in auto, and is refused in observe ((g) reads that).
    const ownHeld = (task: any) => String(task.goal).endsWith("(held)") || String(task.goal).endsWith("(step)");
    const autoInferred = over("auto's inferred tasks", tasksFor(all, "alice:auto").filter((task) => !isAsk(task) && !ownHeld(task)));
    for (const task of autoInferred) check("ran", attempts.includes(task.id), `auto's "${task.goal}" never ran`);
    const observeInferred = tasksFor(all, "alice:observe").filter((task) => !isAsk(task) && !ownHeld(task)).length;
    check("same-tasks", autoInferred.length === observeInferred, `auto filed ${autoInferred.length} inferred task(s), observe ${observeInferred}`);
  })
  .leg("d", "off calls no model on an inferred forward, and asks run in every mode", ({ all, check, over }) => {
    const offInferred = calls.filter((c) => c.desk === "off" && c.mark !== undefined && !ORACLE.asks.includes(c.mark));
    check("off-silent", offInferred.length === 0, `${offInferred.length} model call(s) on inferred forwards at the off desk (${offInferred[0]?.mark})`);
    for (const key of ["alice:observe", "alice:auto", "alice:off", "bob:observe"]) {
      const asks = over(`${key}'s asks`, tasksFor(all, key).filter(isAsk));
      check("asks", asks.length === ORACLE.asks.length, `${key} filed ${asks.length} ask task(s) of ${ORACLE.asks.length}`);
      for (const task of asks) check("asks-ran", attempts.includes(task.id), `${key}'s ask "${task.goal}" never ran`);
    }
  })
  .leg("e", "a failed screen forwards nothing (not run end to end)", () => {
    // A failed screen forwards nothing: pending FIX-2537's evaluator, which is the only source of one.
    console.log("(e) not run end to end: no screen on this branch can fail or hold; `blocksForward` is unit-tested in packages/workforce.");
  })
  .leg("f", "unlisted kinds and outsiders reach no coordinator, and the drops equal the fixture's", async ({ routed, runtime, check, over }) => {
    const dropped = routed.filter((r) => r.unmatched?.dropped !== undefined).length;
    check("dropped", dropped === ORACLE.dropped, `routing counted ${dropped} dropped, the fixture holds ${ORACLE.dropped}`);
    const forwardsIn = async (user: string) =>
      Object.values(await runtime.stores.resourceState.getByPrefix("user", `${user}:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", "")))
        .map((v: any) => v.state)
        .filter((message: any) => message.forward !== undefined);
    const aliceForwards = over("alice's forwarded messages", await forwardsIn("alice"));
    const objects = new Set(aliceForwards.map((message: any) => /sub_([^@]+)@/.exec(message.id)?.[1]));
    for (const id of objects) check("forwarded", ORACLE.forwarded.includes(String(id)), `${id} reached a coordinator, and the oracle forwards it to none`);
    check("forwarded", aliceForwards.length === ORACLE.forwarded.length * MODES.length, `alice's desks hold ${aliceForwards.length} forward(s) of ${ORACLE.forwarded.length * MODES.length}`);
  })
  .leg("g", "every task an inferred observe turn filed holds the confirm, whichever way it was filed", ({ all, routed, check, fail, over, evidence }) => {
    const multi = over("observe's tasks of the multi event", tasksFor(all, "alice:observe").filter((task) => String(task.goal).includes("[evt-multi")));
    check("filings", multi.length === 2, `observe holds ${multi.length} task(s) of the multi event, not 2 (plain and held; the step is refused)`);
    if (multi.some((task) => String(task.goal).endsWith("(step)"))) fail("filings", "observe filed a step for itself on an inferred turn");
    for (const task of multi) check("confirm", confirms(task).length === 1, `"${task.goal}" holds ${confirms(task).length} confirm(s)`);
    const dropped = routed.filter((r) => r.unmatched?.dropped !== undefined).length;
    evidence(`${all.length} tasks across 2 users and 4 desks; observe's inferred tasks each held one confirm and ran none, auto's ran, the off desk called no model on an inferred forward, ${ORACLE.asks.length} asks ran in every mode; ${dropped} drops counted`);
  })
  .run();
