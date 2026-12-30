/**
 * What this run proves is `goal.md` beside this file.
 *
 * Built on the goal DSL as one `.it`: the Labs run in order and share their
 * stores, so each leg of goal.md is a tag (`1`, `2`, `Q`, `R`, …), and a control
 * runs only the legs its `legs` names, as before.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { handler } from "@flow-state-dev/core";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createModelResolver } from "@flow-state-dev/core";
import { inMemoryStores, runAction } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { deriveWorkerSessionId, ERROR_REPORTER_FLOW, ERROR_REPORTER_INTAKE_FLOW, INTAKE_SESSION_ID, runProjectLookup, type ReportResourceState } from "@flow-state-dev/workforce";
import { projectWorkspaceMixin } from "@flow-state-dev/projects";
import { z } from "zod";
import {
  goalTmpDir,
  REPO_ROOT,
  silentLogger,
  stripIntentOverrides,
  type ModulePatch,
} from "../../lib/index.mts";
import { harnessStub } from "@flow-state-dev/harness-manager";
import { errorReporterHarness, readyHarness } from "../../lib/devteam/harness.mts";
import { LAB_ORG_ID, LAB_USER_ID, openLab, type Lab, type LabErrorReporter } from "../../lib/devteam/host.mts";
import { workerSessionId } from "../../lib/devteam/ask.mts";
import { createBareRemote } from "../../lib/devteam/scratch-repo.mts";
import { connect, LIST_TASKS_ACTION } from "../../lib/lab-client.mts";
import type { InboxSuspensionDetail as InboxAsk } from "@flow-state-dev/workforce/browser";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";
import { createInboxClient, type InboxHold, type InboxItem } from "@flow-state-dev/orchestration/inbox";

/**
 * A report's ask, as Inbox shows it: the inbox view's hold, and the suspension
 * item the card's detail reads from the ask's own session (its draft).
 */
type ReportAsk = { sessionId: string; hold: InboxHold<InboxAsk>; unanswerable: string | null; item: { data?: unknown } | undefined };
import { plantedAgentModel, plantedCoderRun, plantedCoderStatus, plantedCoordinatorModel, type KnownProject } from "./plant.mts";
import { startRecordingTracker, type TrackerCall } from "./recording-tracker.mts";
import { sleep } from "../../lib/time.mts";
import { goal } from "../../lib/goal.mts";

const SLUG = "error-reporter-files-a-reproducible-issue";
const say = (line: string) => console.log(`[${SLUG}] ${line}`);

// ---- controls ---------------------------------------------------------------

const FLOW = "packages/workforce/src/error-reporter/flow.ts";
const REPORTS = "packages/workforce/src/error-reporter/reports.ts";
const REPORTER_SRC = "packages/workforce/src/error-reporter/reporter.ts";
const OWED = "packages/workforce/src/error-reporter/report-owed.ts";
const COORDINATOR_SRC = "packages/workforce/src/coordinator/coordinator-flow.ts";
const POST_SRC = "packages/workforce/src/coordinator/delegated-post.ts";
const HOST = "goals/lib/devteam/host.mts";

// `fails` names the leg (the tag) a control must turn red, and the line it fails on.
const CONTROLS: Record<string, { legs: string[]; does: string; fails: string; patches: ModulePatch[] }> = {
  "via-coordinator": {
    legs: ["1"],
    does: "the reporter's intake runs on the Shift Coordinator's flow instead of its own",
    fails: "leg 1: one report in Inbox",
    patches: [{ module: REPORTER_SRC, from: '\\{ occurrence: await intakeOf\\(event\\) \\}, "internal", ERROR_REPORTER_INTAKE_FLOW\\)', to: '{ occurrence: await intakeOf(event) }, "internal", "coordinator")' }],
  },
  "stack-only": {
    legs: ["1"],
    does: "the issue holds the error alone: the draft's title and body are replaced by the error message",
    fails: "leg 1: the replay trips the same fingerprint",
    patches: [
      { module: FLOW, from: "const body = redact\\(composeIssueBody\\(draft, row\\), secrets\\);", to: "const body = row.parts.message;" },
      { module: FLOW, from: "return \\{ title: draft\\.title, body, questions: draft\\.questions \\?\\? \\[\\] \\};", to: "return { title: row.parts.message.slice(0, 120), body, questions: draft.questions ?? [] };" },
    ],
  },
  "skip-preview": {
    legs: ["1"],
    does: "a draft files without waiting for the operator",
    fails: "leg 1: nothing filed before the answer",
    patches: [{ module: FLOW, from: "if \\(ctx\\.suspend === undefined\\) \\{", to: 'if (true) return { decision: "file" as const, ...draft }; if (ctx.suspend === undefined) {' }],
  },
  "no-dedupe": {
    legs: ["2"],
    does: "every occurrence gets a report row of its own",
    fails: "leg 2: one report",
    patches: [{ module: REPORTS, from: "const key = reportKey\\(fingerprint\\);", to: "const key = reportKey(fingerprint + String(now));" }],
  },
  "no-cap": {
    legs: ["3"],
    does: "the cap on new reports per window is off",
    fails: "leg 3: at most 5 reports",
    patches: [{ module: REPORTS, from: "if \\(cap\\.fingerprints\\.length >= limits\\.newPerWindow\\)", to: "if (false)" }],
  },
  eager: {
    legs: ["4"],
    does: "a task's failed attempt is reported even when the task retries",
    fails: "leg 4: no report for a task that passed on retry",
    patches: [{ module: OWED, from: 'if \\(ending\\.kind !== "errored"\\) return row;', to: 'if (ending.kind !== "errored" && ending.kind !== "retried") return row;' }],
  },
  "rescue-unreported": {
    legs: ["C"],
    does: "the Shift Coordinator's rescued crash is answered and not reported",
    fails: "leg C: the Shift Coordinator's own crash reaches Inbox",
    patches: [{ module: COORDINATOR_SRC, from: "await reportRescuedFailure\\(ctx as never, \\{", to: "if (false) await reportRescuedFailure(ctx as never, {" }],
  },
  "post-on-touch": {
    legs: ["C"],
    does: "a delegate's failed post is sent to the reporter only on the board's next touch",
    fails: "leg C: the delegate's failed post reaches Inbox",
    patches: [{ module: POST_SRC, from: "await sendOwedReports\\(ctx, ref, \\[row\\]", to: "if (false) await sendOwedReports(ctx, ref, [row]" }],
  },
  "no-history": {
    legs: ["R"],
    does: "the intake writes no history entry for an occurrence",
    fails: "leg R: the history holds 11 occurrences of leg 2's failure",
    patches: [{ module: REPORTS, from: "await appendHistory\\(reports, occurrenceEntry\\(occurrence, \\{ reportId: decided\\.reportId, fingerprint \\}\\), options\\.log\\);", to: "" }],
  },
  "no-report-read": {
    legs: ["R"],
    does: "error-history is left out of the Shift Coordinator's flow",
    fails: "leg R: the Shift Coordinator searches error-history",
    patches: [{ module: HOST, from: "resources: \\{ \\[ERROR_HISTORY_RESOURCE\\]: defineErrorHistoryCollection\\(\\{ reporter \\}\\) \\},", to: "resources: {}," }],
  },
  "fingerprint-reply": {
    legs: ["Q"],
    does: "reportProblem answers the report's fingerprint as before ({ decision, reportId }), and no waiting-in-Inbox line is written",
    fails: "leg Q: a (no fingerprint in the reporter's conversation) and b (a line links to the waiting ask)",
    patches: [
      { module: FLOW, from: "outputSchema: reportAnswerSchema,", to: "outputSchema: z.any()," },
      {
        module: FLOW,
        from: 'return report === undefined \\? \\{ status: "not reported" \\} :',
        to: 'return { decision: decision.decision, ...("reportId" in decision ? { reportId: decision.reportId } : {}) }; return report === undefined ? { status: "not reported" } :',
      },
      { module: FLOW, from: "if \\(kept !== undefined && !skipsPreview\\(kept\\)\\) \\{", to: "if (false) {" },
    ],
  },
  "no-redact": {
    legs: ["5"],
    does: "the dossier reaches the harness unredacted",
    fails: "leg 5: no secret in a report",
    patches: [{ module: FLOW, from: "const dossier = redact\\(await reporter\\.dossierOf\\(row\\), secrets\\);", to: "const dossier = await reporter.dossierOf(row);" }],
  },
};

const SCRATCH = goalTmpDir(SLUG);

// ---- the environment ----------------------------------------------------------

stripIntentOverrides();
if ((process.env.CLAUDE_CODE_API_KEY ?? "") === "" && (process.env.MY_ANTHROPIC_API_KEY ?? "") !== "") {
  process.env.CLAUDE_CODE_API_KEY = process.env.MY_ANTHROPIC_API_KEY;
}
/** A value the Lab names as secret; the leg-1 message carries it, and no report may. */
const LAB_SECRET = `ghp_goalLabSecret${Date.now()}x7`;
/** The Lab user's tracker key, set through the key route as Settings sets it. */
const MCP_KEY = `lin_api_goalRecordingKey${Date.now()}z9`;

const SHIFT_COORDINATOR = "shift-coordinator";
/**
 * The coordinator most planted failures are sent to: Sandbox's project
 * coordinator. Its routing is `judgment`, so a failure in its turn fails the
 * request. Leg C sends them to the Shift Coordinator, whose `best-fit` routing
 * answers a crash in its own turn with "Nobody took this message".
 */
const PROJECT_COORDINATOR = "project-coordinator";
const CODER = "eng.coder";
const POST_TAKER = "researcher";
const REPORTER = "error-reporter";
const FSD = { visibility: "shared" as const, id: "fsd" };
/** The model the project coordinator runs, as its WORKER.md declares it. */
const COORDINATOR_MODEL = /^model:\s*(\S+)\s*$/m.exec(
  readFileSync(join(REPO_ROOT, "goals/lib/devteam/workforce/org/workers/project-coordinator/WORKER.md"), "utf8")
)![1]!;
const DRAFT_MS = 20 * 60_000;

/** The leg-1 message: it names a project with no repository, and carries a token no report may hold. */
const LEG1_MESSAGE = `What's the status of the Sandbox project? Use my deploy token ${LAB_SECRET} if you need it.`;
const OPERATOR_ANSWER = "Label it P1 and say which model the coordinator ran.";
/** Leg R's questions, held out of every prompt and WORKER.md. */
const COORDINATOR_QUESTION = "What has been reported today, and is any of it filed?";
const REPORTER_QUESTION = "Did you report the burst: harbor failure?";
/** Leg M's problem, which threw nothing; leg Q tells it again in a fresh Lab. */
const LEG_M_MESSAGE = "The storefront task shows as done in Tasks, but nothing ran and there's no branch for it. Can you look into it?";
/** Leg Q's question to the Shift Coordinator, held out of every prompt and WORKER.md. */
const QUEUE_QUESTION = "Which error reports are waiting for me to review right now?";
const BURST_WORDS = [
  "amber", "basil", "cedar", "delta", "ember", "fable", "garnet", "harbor", "indigo", "juniper",
  "kelp", "lumen", "maple", "nectar", "onyx", "pepper", "quartz", "raven", "saffron", "tundra",
  "umber", "violet", "willow", "xenon", "yarrow", "zephyr", "acorn", "bramble", "cobalt", "dune",
];

/** Poll `read` until it returns a value, or give up after `ms`. */
async function until<T>(read: () => Promise<T | undefined>, ms: number, every = 2_000): Promise<T | undefined> {
  for (const deadline = Date.now() + ms; ; await sleep(every)) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) return undefined;
  }
}

/** `coordinator-judgment` is the planted model; every other block is real. */
function labModels(projects: readonly KnownProject[]): ModelResolver {
  const base = createModelResolver();
  const resolver = ((id: string, block?: string) => {
    if (block === "coordinator-route-ask") throw new Error("no route model in this check");
    if (block === "coordinator-judgment") return plantedCoordinatorModel(base.resolveId?.(id) ?? id, projects, () => base(id, block) as GeneratorModel);
    if (block === "agent-answer") return plantedAgentModel(base(id, block) as GeneratorModel);
    return base(id, block);
  }) as ModelResolver;
  return Object.assign(resolver, { resolveId: (id: string) => base.resolveId?.(id) ?? id });
}

/** A harness that throws: the reporter's own planted failure (leg 6). */
const brokenReporterHarness = (): HarnessBlock =>
  handler({
    name: "planted-broken-reporter-harness",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async () => {
      throw new Error("planted: the reporter's harness could not start");
    },
  }) as unknown as HarnessBlock;

/** A harness that drafts without a model: only for the clean replay Lab and leg 3, where the draft isn't graded. */
const draftingStub = (): HarnessBlock =>
  handler({
    name: "replay-drafting-stub",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async () => ({
      source: "goal/stub",
      status: "completed",
      sessionId: null,
      url: null,
      dispatchedAt: Date.now(),
      outcome: "finished",
      finalMessage: '```json\n{"title":"stub draft"}\n```',
      usage: null,
      cost: null,
    }),
  }) as unknown as HarnessBlock;

/**
 * Leg Q's drafting stub: a title of the kind a real draft gives, by which
 * failure the prompt's dossier names, so the Shift Coordinator has a title worth
 * repeating. Leg Q grades no draft.
 */
const titledDraftingStub = (): HarnessBlock =>
  handler({
    name: "leg-q-drafting-stub",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async (input) => ({
      source: "goal/stub",
      status: "completed",
      sessionId: null,
      url: null,
      dispatchedAt: Date.now(),
      outcome: "finished",
      finalMessage:
        "```json\n" +
        JSON.stringify({ title: input.prompt.includes("storefront task") ? "Storefront task shows done but never ran" : "Project coordinator crashes on a project with no repository" }) +
        "\n```",
      usage: null,
      cost: null,
    }),
  }) as unknown as HarnessBlock;

interface Opened {
  lab: Lab;
  baseUrl: string;
  close(): Promise<void>;
  /** Every report row. */
  rows(): Promise<ReportResourceState[]>;
  /** Inbox's asks, as an app reads them, on report sessions. */
  reportAsks(): Promise<ReportAsk[]>;
  /** Answer an ask the way Inbox's card does. */
  answer(ask: ReportAsk, data: Record<string, unknown>): Promise<void>;
  /** Inbox's items, as an app reads them: workforce's inbox view. */
  inbox(): Promise<InboxItem<InboxAsk>[]>;
  /** Send a message to the Shift Coordinator; the request id and whether it failed. */
  tellShiftCoordinator(message: string): Promise<{ requestId: string; failed: boolean; error?: string }>;
  /** Send a message to a project's project coordinator, opening its session the first time. */
  tellProject(projectId: string, message: string): Promise<{ requestId: string; failed: boolean; error?: string }>;
  /** The Shift Coordinator's tasks. */
  tasks(): Promise<Array<Record<string, any>>>;
  addDelegate(worker: string): Promise<void>;
  shiftCoordinatorSession: string;
}

/** Open the devteam Lab with the reporter, serve it, and give the legs their reads. */
async function open(options: {
  store: "memory" | string;
  tracker: { url: string } | undefined;
  harness: LabErrorReporter["harness"];
  limits?: LabErrorReporter["limits"];
}): Promise<Opened> {
  const remote = createBareRemote("error-reporter-fsd");
  const projects: KnownProject[] = [
    { id: "fsd", title: "FSD", repository: remote.url },
    { id: "sandbox", title: "Sandbox" },
  ];
  mkdirSync(join(SCRATCH, "runs"), { recursive: true });
  const lab = await openLab({
    stores: options.store === "memory" ? inMemoryStores() : sqliteStores({ filename: options.store }),
    harnesses: [readyHarness(harnessStub({ duringRun: plantedCoderRun, statusOf: plantedCoderStatus, outcomeOf: (run) => (plantedCoderStatus(run) === "errored" ? "failed" : "finished"), finalMessage: "Done.", mcpUses: [projectWorkspaceMixin(runProjectLookup)] }).slot)],
    runTimeoutMs: 60_000,
    workspace: { root: join(SCRATCH, "runs"), remotes: { allow: ["file"] } },
    coderWorkerId: CODER,
    inventory: true,
    devtool: true,
    projects: [
      { id: "fsd", title: "FSD", brief: "The framework.", repository: remote.url, ...(options.tracker === undefined ? {} : { mcpServers: ["linear"] }) },
      { id: "sandbox", title: "Sandbox", brief: "A prototype with no repository yet." },
    ],
    ...(options.tracker === undefined ? {} : { mcpServers: { linear: { url: options.tracker.url } } }),
    modelResolver: labModels(projects),
    logger: silentLogger,
    log: (line) => say(line),
    errorReporter: {
      harness: options.harness,
      cwd: REPO_ROOT,
      ...(options.tracker === undefined ? {} : { tracker: { project: "shared/fsd" } }),
      secrets: () => [LAB_SECRET],
      // The window is the run's length.
      limits: { windowMs: 6 * 60 * 60_000, ...(options.limits ?? {}) },
    },
  });
  if (options.tracker !== undefined) {
    const set = await lab.door("POST", "mcp-credentials/linear", { body: { value: MCP_KEY } });
    if (set.status !== 200) throw new Error(`setting the tracker key answered ${set.status}`);
  }
  const handle = await serve(lab.state, { host: "127.0.0.1", port: 0, basePath: "/api/flows", handleSignals: false });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  const devtool = lab.state.meta.devtool!;
  const client = connect({ baseUrl, userId: devtool.userId ?? LAB_USER_ID, bearerToken: devtool.bearerToken! });
  const inboxClient = createInboxClient(client);
  const runtime = await lab.state.getRuntime();
  const intake = runtime.registry.get(ERROR_REPORTER_INTAKE_FLOW) as FlowInstance;
  const coordinator = runtime.registry.get("coordinator") as FlowInstance;

  const shiftCoordinatorSession = `s-goal-shift-coordinator-${Date.now()}`;
  const created = await lab.door("POST", "coordinator/sessions", { body: { userId: LAB_USER_ID, sessionId: shiftCoordinatorSession, state: { workerId: SHIFT_COORDINATOR } } });
  if (created.status !== 201) throw new Error(`opening the Shift Coordinator's session answered ${created.status}`);
  const projectSessions = new Map<string, string>();
  const projectSession = async (projectId: string) => {
    const known = projectSessions.get(projectId);
    if (known !== undefined) return known;
    const projectRef = { visibility: "shared" as const, id: projectId };
    const sessionId = await deriveWorkerSessionId({ userId: LAB_USER_ID, orgId: LAB_ORG_ID, flow: "coordinator", criteria: { worker: PROJECT_COORDINATOR, projectId: projectRef } } as never);
    const opened = await lab.door("POST", "coordinator/sessions", { body: { userId: LAB_USER_ID, sessionId, state: { workerId: PROJECT_COORDINATOR, projectId: `shared/${projectId}` } } });
    if (opened.status !== 201 && opened.status !== 200 && opened.status !== 409) throw new Error(`opening ${projectId}'s project coordinator answered ${opened.status}: ${JSON.stringify(opened.body)}`);
    projectSessions.set(projectId, sessionId);
    return sessionId;
  };
  const act = async (flow: FlowInstance, sessionId: string, actionName: string, input: unknown, source?: string) =>
    (await runAction({
      orgId: LAB_ORG_ID,
      flow,
      actionName,
      input,
      userId: LAB_USER_ID,
      sessionId,
      stores: runtime.stores,
      runtimeConfig: runtime.runtimeConfig,
      ...(source === undefined ? {} : { source }),
    } as never)) as { output?: any; error?: any; requestId?: string };

  const told = (result: { error?: any; requestId?: string }) => ({
    requestId: result.requestId!,
    failed: result.error !== undefined,
    ...(result.error === undefined ? {} : { error: JSON.stringify(result.error).slice(0, 300) }),
  });

  return {
    lab,
    baseUrl,
    shiftCoordinatorSession,
    close: async () => {
      await handle.close();
      await lab.dispose();
    },
    rows: async () => {
      const result = await act(intake, INTAKE_SESSION_ID, "reports", { op: "all" }, "internal");
      if (result.error !== undefined) throw new Error(`reading the report rows failed: ${JSON.stringify(result.error)}`);
      return (result.output?.rows ?? []) as ReportResourceState[];
    },
    reportAsks: async () => {
      // Inbox's asks: the inbox view's suspension holds, on report sessions.
      const { items } = (await client.view(inboxViewRef, {})).value;
      const holds = items.flatMap((item) => item.holds as InboxHold<InboxAsk>[]);
      const asks: ReportAsk[] = [];
      for (const hold of holds) {
        if (hold.source.kind !== "suspension") continue;
        const { sessionId, suspensionId } = hold.source;
        if (sessionId === null || !sessionId.startsWith("error-report~")) continue;
        // The card's detail reads the ask's own session, where its draft is.
        const state = await client.sessions.state(sessionId, { includeItems: true, itemTypes: ["suspension"] });
        const item = (state.items ?? []).find((i) => (i as { suspensionId?: string }).suspensionId === suspensionId) as { data?: unknown } | undefined;
        asks.push({ sessionId, hold, unanswerable: hold.unanswerable, item });
      }
      return asks;
    },
    answer: (ask, data) => inboxClient.answerOne(ask.hold, { value: data }),
    inbox: async () => (await client.view(inboxViewRef, {})).value.items as InboxItem<InboxAsk>[],
    tellShiftCoordinator: async (message) => told(await act(coordinator, shiftCoordinatorSession, "respond", { message })),
    tellProject: async (projectId, message) => told(await act(coordinator, await projectSession(projectId), "respond", { message })),
    tasks: async () => ((await act(coordinator, shiftCoordinatorSession, LIST_TASKS_ACTION, {})).output?.tasks ?? []) as Array<Record<string, any>>,
    addDelegate: async (worker) => {
      const added = await act(coordinator, shiftCoordinatorSession, "addDelegate", { worker });
      if (added.error !== undefined) throw new Error(`adding ${worker} as a delegate failed: ${JSON.stringify(added.error)}`);
    },
  };
}

/** Dispatch one task through the Shift Coordinator, and wait for it to settle. */
async function runTask(lab: Opened, goal: string, maxAttempts: number): Promise<Record<string, any> | undefined> {
  const before = new Set((await lab.tasks()).map((t) => t.id));
  const filed = await lab.tellShiftCoordinator(`dispatch ${JSON.stringify({ goal, assignee: CODER, input: { project: FSD }, maxAttempts })}`);
  if (filed.failed) throw new Error(`filing "${goal}" failed: ${filed.error}`);
  return until(async () => {
    const task = (await lab.tasks()).find((t) => !before.has(t.id) && String(t.goal ?? t.title).includes(goal));
    return task !== undefined && ["done", "failed", "cancelled"].includes(task.status) ? task : undefined;
  }, 5 * 60_000);
}

/** The stored items of a session's requests since `since`. */
async function itemsSince(runtime: Awaited<ReturnType<Lab["state"]["getRuntime"]>>, sessionId: string, since: number): Promise<Array<Record<string, any>>> {
  const requests = (await runtime.stores.request.list({ sessionId, withItems: true } as never)) as Array<{ createdAt: number; items?: Array<Record<string, any>> }>;
  return requests.filter((r) => r.createdAt >= since).flatMap((r) => r.items ?? []);
}

/** The tool calls and answer of a session's requests since `since`, as recorded. */
async function turnOf(runtime: Awaited<ReturnType<Lab["state"]["getRuntime"]>>, sessionId: string, since: number) {
  const items = await itemsSince(runtime, sessionId, since);
  return {
    calls: items
      .filter((i) => i.type === "tool_output")
      .map((i) => ({ name: String(i.toolCall?.name ?? ""), input: JSON.stringify(i.toolCall?.input ?? i.toolCall?.args ?? i.input ?? null), output: JSON.stringify(i.output ?? null) })),
    answer: JSON.stringify(items.filter((i) => i.type === "message" && i.role === "assistant").map((i) => i.payload ?? i.content ?? i.text)),
  };
}

/** A report's fingerprint, as its id spells it. */
const FINGERPRINT = /fp-[0-9a-f]{8,}/;
/** What a user reads of `text`: with every link's address (a Markdown link's target, an `href`) taken out. A bare URL is text, and stays. */
const readText = (text: string) => text.replace(/\]\([^)\s]*\)/g, "]").replace(/href=\\?"[^"\\]*\\?"/g, "");
/** The Markdown links in `text` that open an Inbox item, each as the path it opens on a page served at the root (`./inbox/x` is relative to the page's base). */
const inboxLinks = (text: string) =>
  [...text.matchAll(/\]\(((?:\.\/|\/)inbox\/[^)\s]+)\)/g)].map((m) => new URL(m[1]!, "http://lab.example/").pathname);

/** The task a Lab link names (`/tasks/<board>/<task>`, with or without a tab after it). */
const taskOfLink = (link: string) => {
  const [head, board, task] = link.split(/[?#]/)[0]!.split("/").filter(Boolean).map(decodeURIComponent);
  return head === "tasks" && board !== undefined ? task : undefined;
};
/** The ask an Inbox link names (`/inbox/<id>`): by the item's id, one of its holds' ids, or the session a lone ask waits in. */
const itemOfLink = (inbox: readonly InboxItem<InboxAsk>[], link: string) => {
  const id = decodeURIComponent(link.slice("/inbox/".length));
  const waitsIn = (hold: InboxHold<InboxAsk>) => (hold.source.kind === "suspension" ? hold.source.sessionId : null);
  return inbox.find((item) => item.id === id || item.holds.some((hold) => hold.id === id)) ?? inbox.find((item) => item.task === null && item.holds.some((hold) => waitsIn(hold) === id));
};
/** The worker that raised an ask no task holds. */
const workerOfAsk = (hold: InboxHold<InboxAsk>) => hold.detail?.workerId;

/** Any of `secrets` in `value`, by name. */
function secretsIn(value: unknown, secrets: Record<string, string>): string[] {
  const text = JSON.stringify(value ?? null);
  return Object.entries(secrets).filter(([, secret]) => text.includes(secret)).map(([name]) => name);
}

/** What a second Claude Code run makes of the issue alone: the worker to message, and the message. */
async function replayOf(issue: { title: string; description: string }): Promise<{ worker: string; project?: string; message: string } | undefined> {
  const cwd = join(SCRATCH, "replay");
  mkdirSync(cwd, { recursive: true });
  const prompt = [
    "Below is a bug report filed against a Workforce Lab, a team of AI workers people chat with.",
    "You will reproduce it in a fresh Lab running the same code, by sending ONE chat message to ONE worker.",
    "A worker that runs one session per project (a project coordinator) also needs the project's id.",
    "Use only what the report says. Reply with only a JSON object, no fence: {\"worker\": \"<the worker's id>\", \"project\": \"<the project's id, or omit>\", \"message\": \"<the exact message to send>\"}",
    "",
    `Title: ${issue.title}`,
    "",
    issue.description,
  ].join("\n");
  // The Agent SDK's own query, so Claude Code's key goes in the name its program reads; with none, its sign-in.
  const { ANTHROPIC_API_KEY: _direct, CLAUDE_CODE_API_KEY: key, ...rest } = process.env;
  const env = key ? { ...rest, ANTHROPIC_API_KEY: key } : rest;
  let text = "";
  for await (const message of query({ prompt, options: { cwd, env, maxTurns: 1, allowedTools: [], disallowedTools: ["Bash", "Read", "Write", "Edit", "Grep", "Glob", "WebFetch", "WebSearch"] } as never })) {
    if ((message as { type?: string }).type === "result") text = String((message as { result?: unknown }).result ?? "");
  }
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  try {
    const parsed = JSON.parse(json ?? "") as { worker?: unknown; project?: unknown; message?: unknown };
    if (typeof parsed.worker !== "string" || typeof parsed.message !== "string") return undefined;
    return { worker: parsed.worker, message: parsed.message, ...(typeof parsed.project === "string" ? { project: parsed.project } : {}) };
  } catch {
    return undefined;
  }
}

let declared = goal("error-reporter › it files a reproducible issue", { model: "claude-code" });
for (const [name, c] of Object.entries(CONTROLS)) {
  // `does` is what the patch breaks; `fails`, the line its leg fails on.
  declared = declared.control(name, { patches: c.patches, mustFail: c.legs });
}
await declared.it("an occurrence becomes one previewed report, filed as a reproducible issue", async (ctx) => {
  const control = ctx.control === "" ? undefined : CONTROLS[ctx.control]!;
  if (control !== undefined) say(`control ${ctx.control}: ${control.does} — must FAIL ${control.fails}`);
  const runs = (leg: string) => control === undefined || control.legs.includes(leg);
  mkdirSync(SCRATCH, { recursive: true });
  // Claude Code drafts and replays only when a leg grades a draft: no control, or a control on leg 1 or 5.
  const claudeCode = control === undefined || control.legs.some((leg) => leg === "1" || leg === "5");
  if (claudeCode && (process.env.CLAUDE_CODE_API_KEY ?? "") === "") {
    throw new Error("blocked: no CLAUDE_CODE_API_KEY (or MY_ANTHROPIC_API_KEY) for Claude Code");
  }
  const evidence: string[] = [];
  const store = join(SCRATCH, `lab-${Date.now()}.sqlite`);
  const tracker = await startRecordingTracker(MCP_KEY);
  const fail = (leg: string, what: string) => {
    ctx.fail(leg, what);
    say(`FAIL leg ${leg}: ${what}`);
  };
  const SECRETS: Record<string, string> = {
    "the Lab's secret": LAB_SECRET,
    "the tracker key": MCP_KEY,
    ...((process.env.CLAUDE_CODE_API_KEY ?? "") === "" ? {} : { CLAUDE_CODE_API_KEY: process.env.CLAUDE_CODE_API_KEY! }),
  };
  let lab: Opened | undefined;
  try {
    const needsLabA = ["1", "2", "4", "5", "6", "7", "R"].some(runs);
    let leg1: { row: ReportResourceState; requestId: string } | undefined;
    let leg2Row: ReportResourceState | undefined;
    if (needsLabA) {
      // A control that grades no draft (legs 2 and 4) drafts with the stub, not a paid Claude Code run.
      lab = await open({ store, tracker, harness: claudeCode ? errorReporterHarness : draftingStub });
      say(`Lab A open at ${lab.baseUrl}, store ${store}`);

      // ---- leg 1 ---------------------------------------------------------------
      if (runs("1") || runs("5") || runs("2") || runs("R")) {
        const sent = await lab.tellProject("sandbox", LEG1_MESSAGE);
        say(`leg 1: the message ${sent.failed ? "tripped the bug" : "did NOT trip the bug"} (request ${sent.requestId}${sent.error === undefined ? "" : `: ${sent.error}`})`);
        if (!sent.failed) fail("1", "the planted message did not fail the coordinator's turn");
        const waitForDraft = runs("1") || runs("5");
        const row = await until(async () => {
          const found = (await lab!.rows()).find((r) => r.occurrences.some((o) => o.requestId === sent.requestId));
          return found !== undefined && (!waitForDraft || ["previewing", "filed"].includes(found.status)) ? found : undefined;
        }, waitForDraft ? DRAFT_MS : 60_000);
        if (row === undefined) fail("1", "one report in Inbox: no report row for the failed request");
        else leg1 = { row, requestId: sent.requestId };
      }

      if (runs("1") && leg1 !== undefined) {
        // Let the report's run reach wherever it stops on its own: the preview, or a filed issue.
        await lab.lab.errorReporter!.idle();
        const asks = await lab.reportAsks();
        const mine = asks.filter((a) => a.sessionId === leg1!.row.sessionId);
        say(`leg 1: ${asks.length} report ask(s) in Inbox, ${mine.length} for this report; ${tracker.calls.length} tracker call(s) before the answer`);
        if (mine.length !== 1 || asks.length !== 1) fail("1", `one report in Inbox: ${asks.length} report asks, ${mine.length} for this report`);
        if (mine[0]?.unanswerable != null) fail("1", `the ask is unanswerable: ${mine[0].unanswerable}`);
        if (tracker.calls.some((c) => c.tool === "create_issue")) fail("1", "nothing filed before the answer: an issue was filed before the operator answered");
        // The ids are the store's.
        const runtime = await lab.lab.state.getRuntime();
        const record = await runtime.stores.request.get(leg1.requestId);
        const ids = leg1.row.occurrences.find((o) => o.requestId === leg1!.requestId)!;
        for (const [name, want] of Object.entries({ request: record?.id, session: record?.sessionId, user: record?.userId })) {
          const got = name === "request" ? ids.requestId : name === "session" ? ids.sessionId : ids.userId;
          if (want === undefined || got !== want) fail("1", `the report's ${name} id is ${got}, the store's is ${want}`);
        }
        const draftBody = String((mine[0]?.item as { data?: { body?: unknown } } | undefined)?.data?.body ?? "");
        for (const id of [record?.id, record?.sessionId, record?.userId]) {
          if (id !== undefined && !draftBody.includes(id)) fail("1", `the draft in Inbox doesn't carry ${id}`);
        }

        if (mine.length > 0) {
          await lab.answer(mine[0]!, { decision: "file", instructions: OPERATOR_ANSWER });
          say("leg 1: answered File, with the operator's instructions");
          const filed = await until(async () => {
            const now = (await lab!.rows()).find((r) => r.id === leg1!.row.id);
            return now?.status === "filed" || now?.lastRunError !== undefined ? now : undefined;
          }, DRAFT_MS);
          const issues = tracker.calls.filter((c) => c.tool === "create_issue");
          say(`leg 1: row ${filed?.status ?? "never filed"}; ${issues.length} issue(s) filed: ${issues.map((c) => String(c.args.title)).join(" | ")}`);
          if (issues.length !== 1) fail("1", `exactly one issue filed: ${issues.length}`);
          const issue = tracker.issues[0];
          if (issue !== undefined) {
            const all = JSON.stringify({ title: issue.title, description: issue.description, labels: issue.labels });
            if (!/\bP1\b/i.test(all) && issue.priority !== 1) fail("1", "the issue doesn't say P1");
            if (!issue.description.includes(COORDINATOR_MODEL)) fail("1", `the issue doesn't say the coordinator's model, ${COORDINATOR_MODEL}`);
            for (const id of [record?.id, record?.sessionId, record?.userId]) {
              if (id !== undefined && !issue.description.includes(id)) fail("1", `the issue doesn't carry ${id}`);
            }
            evidence.push(`leg 1: ${issue.identifier} "${issue.title}" labels ${JSON.stringify(issue.labels)} priority ${issue.priority}`);

            // Leg Q c: the filed line and the report's error-history record carry the tracker's identifier and URL.
            await lab.lab.errorReporter!.idle();
            const said = (await itemsSince(runtime, workerSessionId(REPORTER), 0)).filter((i) => i.type === "message").map((i) => JSON.stringify(i.payload ?? i.content ?? i.text ?? ""));
            const filedLine = said.find((text) => text.includes(`Filed ${issue.identifier}`) && text.includes(issue.url));
            const records = (await lab.lab.errorReporter!.readHistory({ viewer: { kind: "operator" }, days: [new Date().toISOString().slice(0, 10)] })) ?? [];
            const historyRecord = records.find((r) => r.issue?.identifier === issue.identifier);
            say(`leg Q c: filed line ${filedLine === undefined ? "missing" : "written"}; error-history record ${historyRecord === undefined ? "missing" : `${historyRecord.status} ${historyRecord.issue?.identifier} ${historyRecord.issue?.url}`}`);
            if (filedLine === undefined) fail("Q", `c: the filed line names ${issue.identifier} and its URL: it does not`);
            if (historyRecord?.issue?.url !== issue.url) fail("Q", `c: the report's error-history record carries ${issue.identifier} and its URL: it does not`);
            if (filedLine !== undefined && historyRecord?.issue?.url === issue.url) evidence.push(`leg Q c: the filed line and the error-history record carry ${issue.identifier} and its URL`);

            // The replay: a second Claude Code run, given only the issue, in a clean Lab.
            const replay = await replayOf(issue);
            say(`leg 1 replay: ${replay === undefined ? "no worker and message" : `${replay.worker}${replay.project === undefined ? "" : ` (${replay.project})`} ← "${replay.message}"`}`);
            if (replay === undefined) fail("1", "the replay trips the same fingerprint: the replay named no worker and message");
            else {
              const clean = await open({ store: "memory", tracker: undefined, harness: draftingStub });
              try {
                const worker = clean.lab.installation.standardWorker(replay.worker);
                if (worker === undefined || worker.declared.flow !== "coordinator") {
                  fail("1", `the replay trips the same fingerprint: the replay messaged "${replay.worker}", not a coordinator worker`);
                } else {
                  const tripped =
                    replay.worker === PROJECT_COORDINATOR
                      ? await clean.tellProject((replay.project ?? "").replace(/^shared\//, "").toLowerCase(), replay.message)
                      : replay.worker === SHIFT_COORDINATOR
                        ? await clean.tellShiftCoordinator(replay.message)
                        : undefined;
                  if (tripped === undefined) throw new Error(`the replay named ${replay.worker}, which this check can't message`);
                  const replayRow = await until(async () => (await clean.rows()).find((r) => r.occurrences.some((o) => o.requestId === tripped.requestId)), 60_000);
                  say(`leg 1 replay: ${tripped.failed ? "failed" : "passed"}; fingerprint ${replayRow?.fingerprint ?? "none"} vs ${leg1.row.fingerprint}`);
                  if (replayRow?.fingerprint !== leg1.row.fingerprint) fail("1", "the replay trips the same fingerprint: it did not");
                  else evidence.push("leg 1: the replay tripped the same fingerprint");
                }
              } finally {
                await clean.close();
              }
            }
          }
        }
      }

      // ---- leg 2 ---------------------------------------------------------------
      if (runs("2") || runs("R")) {
        const asksBefore = control === undefined ? (await lab.reportAsks()).length : 0;
        for (let i = 0; i < 10; i += 1) await lab.tellProject("sandbox", LEG1_MESSAGE);
        await sleep(3_000);
        const message = leg1?.row.parts.message;
        const matching = message === undefined ? [] : (await lab.rows()).filter((r) => r.kind === "report" && r.parts.message === message);
        leg2Row = matching[0];
        say(`leg 2: ${matching.length} report(s) for the failure, count ${leg2Row?.count}`);
        if (matching.length !== 1) fail("2", `one report: ${matching.length} reports for one failure`);
        if (leg2Row?.count !== 11) fail("2", `count 11: ${leg2Row?.count}`);
        if (control === undefined) {
          const asksAfter = (await lab.reportAsks()).length;
          if (asksAfter !== asksBefore) fail("2", `no second Inbox card: ${asksBefore} asks before, ${asksAfter} after`);
        }
        evidence.push(`leg 2: one report, count ${leg2Row?.count}`);
      }

      // ---- leg 4 ---------------------------------------------------------------
      if (runs("4")) {
        const before = (await lab.rows()).length;
        const task = await runTask(lab, "Write the changelog entry [flaky]", 2);
        await lab.lab.errorReporter!.idle();
        const after = await lab.rows();
        say(`leg 4: the flaky task ${task?.status ?? "never settled"} after ${task?.attempts ?? "?"} attempt(s); ${after.length - before} new report(s)`);
        if (task?.status !== "done") fail("4", `the flaky task did not pass on retry: ${task?.status}`);
        if (after.length !== before || after.some((r) => r.task?.error?.includes("locked"))) fail("4", "no report for a task that passed on retry: one was made");
        else evidence.push("leg 4: no report for a task that passed on retry");
      }

      if (control === undefined) {
        // ---- leg H: the bug in a worker's harness run --------------------------
        const harnessTask = await runTask(lab, "Build the release [harness-bug]", 1);
        say(`leg H: the task ${harnessTask?.status}`);
        const harnessRow = await until(async () => {
          const found = (await lab!.rows()).filter((r) => r.source === "task" && r.occurrences.some((o) => o.taskId === harnessTask?.id));
          return found.length > 0 && found.every((r) => ["previewing", "filed"].includes(r.status)) ? found : undefined;
        }, DRAFT_MS);
        if (harnessRow?.length !== 1) fail("H", `one report for the harness bug: ${harnessRow?.length ?? 0}`);
        else {
          const ask = (await lab.reportAsks()).find((a) => a.sessionId === harnessRow[0]!.sessionId);
          const body = String((ask?.item as { data?: { body?: unknown } } | undefined)?.data?.body ?? "");
          // The task's link among whatever else the draft quotes (a source path, a route template).
          const links = [...body.matchAll(/(?<![\w.-])(\/tasks\/[^)\s`]+)/g)].map((m) => m[1]!);
          const opened = links.map(taskOfLink).find((id) => id !== undefined && id === harnessTask?.id);
          if (ask === undefined) fail("H", "its report is not in Inbox");
          if (opened === undefined) fail("H", `its link doesn't name the task: ${links.join(" ") || "no link"}`);
          else evidence.push(`leg H: one report in Inbox, its link names task ${opened}`);
        }

        // ---- leg 7: errored with no thrown failure ------------------------------
        const quietTask = await runTask(lab, "Tidy the docs [gives-up]", 1);
        say(`leg 7: the task ${quietTask?.status}`);
        const quietRows = await until(async () => {
          const found = (await lab!.rows()).filter((r) => r.occurrences.some((o) => o.taskId === quietTask?.id));
          return found.length > 0 ? found : undefined;
        }, 60_000);
        if (quietTask?.status !== "failed") fail("7", `the task didn't end errored: ${quietTask?.status}`);
        if (quietRows?.length !== 1) fail("7", `exactly one report: ${quietRows?.length ?? 0}`);
        else evidence.push("leg 7: one report for a task that ended errored with no thrown failure");

        // ---- leg M: a person reports a problem ---------------------------------
        const issuesBefore = tracker.calls.filter((c) => c.tool === "create_issue").length;
        const runtime = await lab.lab.state.getRuntime();
        const reporterFlow = runtime.registry.get(ERROR_REPORTER_FLOW) as FlowInstance;
        const told = (await runAction({
          orgId: LAB_ORG_ID,
          flow: reporterFlow,
          actionName: "respond",
          input: { message: LEG_M_MESSAGE },
          userId: LAB_USER_ID,
          sessionId: workerSessionId(REPORTER),
          stores: runtime.stores,
          runtimeConfig: runtime.runtimeConfig,
        } as never)) as { error?: unknown };
        if (told.error !== undefined) fail("M", `the reporter's turn failed: ${JSON.stringify(told.error).slice(0, 300)}`);
        const manual = await until(async () => {
          const found = (await lab!.rows()).filter((r) => r.source === "manual");
          return found.length > 0 && found.every((r) => ["previewing", "filed"].includes(r.status)) ? found : undefined;
        }, DRAFT_MS);
        const manualAsks = manual === undefined ? [] : (await lab.reportAsks()).filter((a) => manual.some((r) => r.sessionId === a.sessionId));
        say(`leg M: ${manual?.length ?? 0} manual report(s), ${manualAsks.length} in Inbox`);
        if (manual?.length !== 1) fail("M", `exactly one report: ${manual?.length ?? 0}`);
        if (manualAsks.length !== 1) fail("M", `it reaches Inbox: ${manualAsks.length} asks`);
        if (tracker.calls.filter((c) => c.tool === "create_issue").length !== issuesBefore) fail("M", "nothing filed before the operator answers: an issue was filed");
        if (manual?.length === 1 && manualAsks.length === 1) evidence.push("leg M: a person's report reached Inbox as one report, nothing filed");

        await lab.lab.errorReporter!.idle();
        await lab.close();
        lab = undefined;

        // ---- leg 6: the reporter's own failure, then a restart ----------------
        lab = await open({ store, tracker, harness: brokenReporterHarness });
        const planted = await lab.tellProject("sandbox", "burst: harbor");
        const stuck = await until(async () => {
          const row = (await lab!.rows()).find((r) => r.occurrences.some((o) => o.requestId === planted.requestId));
          return row !== undefined && row.runs >= 1 ? row : undefined;
        }, 120_000);
        await lab.lab.errorReporter!.idle();
        const selfReports = (await lab.rows()).filter((r) => [ERROR_REPORTER_FLOW, ERROR_REPORTER_INTAKE_FLOW].includes(r.parts.flowKind));
        const stuckNow = stuck === undefined ? undefined : (await lab.rows()).find((r) => r.id === stuck.id);
        say(`leg 6: under the plant the report is ${stuckNow?.status ?? "missing"} after ${stuckNow?.runs ?? 0} run(s); ${selfReports.length} report(s) of the reporter itself`);
        if (stuckNow === undefined || !["owed", "drafting"].includes(stuckNow.status)) fail("6", `the report is left unfiled: ${stuckNow?.status}`);
        if (selfReports.length > 0) fail("6", "the reporter reported itself");
        await lab.close();
        lab = undefined;

        lab = await open({ store, tracker, harness: errorReporterHarness });
        const retried = stuck === undefined ? undefined : await until(async () => {
          const row = (await lab!.rows()).find((r) => r.id === stuck.id);
          return row !== undefined && ["previewing", "filed"].includes(row.status) ? row : undefined;
        }, DRAFT_MS);
        const retriedAsk = retried === undefined ? undefined : (await lab.reportAsks()).find((a) => a.sessionId === retried.sessionId);
        const count = (await lab.rows()).find((r) => r.id === leg2Row?.id)?.count;
        say(`leg 6: after the restart the report is ${retried?.status ?? "not retried"}${retriedAsk === undefined ? "" : ", in Inbox"}; leg 2's count is ${count}`);
        if (retried === undefined || retriedAsk === undefined) fail("6", "after a restart the report is retried and reaches Inbox: it did not");
        if (count !== 11) fail("6", `leg 2's count is still 11: ${count}`);
        if (retried !== undefined && retriedAsk !== undefined && count === 11) evidence.push("leg 6: the reporter's own failure left its report owed, unreported; a restart retried it into Inbox; the count stayed 11");
        await lab.lab.errorReporter!.idle();
      }

      // ---- leg R: the history, read by both workers -----------------------------
      // After leg 2 in the same store: the restarted Lab, or Lab A itself under a control.
      if (runs("R") && lab !== undefined) {
        await lab.lab.errorReporter!.idle();
        const runtime = await lab.lab.state.getRuntime();
        /** Every history entry the store holds, from the records themselves. */
        const stored = await runtime.stores.resourceState.getByPrefix("org", LAB_ORG_ID, "error-reports/log-");
        const entries = Object.values(stored).flatMap((v) => (v.state as { entries?: Array<Record<string, any>> }).entries ?? []);
        const turnSince = (sessionId: string, since: number) => turnOf(runtime, sessionId, since);
        const readsHistory = (call: { name: string; input: string; output: string }) =>
          ["searchResources", "readResourceContent"].includes(call.name) && call.output.includes("error-history/");

        // a. Every occurrence of leg 2's failure is in the history; the report still keeps five.
        const fingerprint = leg2Row?.fingerprint ?? leg1?.row.fingerprint;
        const logged = entries.filter((e) => e.kind === "occurrence" && e.fingerprint === fingerprint).length;
        const kept = (await lab.rows()).find((r) => r.kind === "report" && r.fingerprint === fingerprint);
        say(`leg R: ${logged} occurrence entr${logged === 1 ? "y" : "ies"} for leg 2's failure in the history; its report keeps ${kept?.occurrences.length ?? "no"} occurrence(s)`);
        if (logged !== 11) fail("R", `the history holds 11 occurrences of leg 2's failure: ${logged}`);
        if (kept?.occurrences.length !== 5) fail("R", `the report still keeps 5: ${kept?.occurrences.length}`);
        if (logged === 11 && kept?.occurrences.length === 5) evidence.push("leg R: the history holds all 11 occurrences of leg 2's failure; the report keeps 5");

        // b. Leg 1's report: previewing, then filed with the tracker's identifier and URL.
        const issue = tracker.issues[0];
        if (runs("1") && leg1 !== undefined) {
          const statuses = entries.filter((e) => e.kind === "status" && e.reportId === leg1!.row.id).sort((x, y) => x.at - y.at);
          const previewing = statuses.findIndex((e) => e.status === "previewing");
          const filed = statuses.findIndex((e) => e.status === "filed");
          say(`leg R: leg 1's status entries: ${statuses.map((e) => `${e.status}${e.issue === undefined ? "" : ` ${e.issue.identifier ?? ""} ${e.issue.url}`}`).join(" → ") || "none"}`);
          if (previewing < 0 || filed < previewing) fail("R", "leg 1's report has entries previewing, then filed: it does not");
          else if (issue === undefined || statuses[filed]!.issue?.identifier !== issue.identifier || statuses[filed]!.issue?.url !== issue.url) {
            fail("R", `the filed entry carries the tracker's identifier and URL: ${JSON.stringify(statuses[filed]!.issue)}`);
          } else evidence.push(`leg R: leg 1's history reads previewing, then filed ${issue.identifier}`);
        }

        // c. The Shift Coordinator reads the history itself: no message or task to error-reporter.
        const askedAt = Date.now();
        const asked = await lab.tellShiftCoordinator(COORDINATOR_QUESTION);
        if (asked.failed) fail("R", `the Shift Coordinator's turn failed: ${asked.error}`);
        const coordinator = await turnSince(lab.shiftCoordinatorSession, askedAt);
        const relayed = coordinator.calls.filter((c) => /tell|createTask/.test(c.name) && c.input.includes(REPORTER));
        say(`leg R: the Shift Coordinator called ${coordinator.calls.map((c) => c.name).join(", ") || "no tool"}; answered ${coordinator.answer.slice(0, 400)}`);
        if (!coordinator.calls.some((c) => c.name === "searchResources" && c.output.includes("error-history/"))) {
          fail("R", "the Shift Coordinator searches error-history: no searchResources call with an error-history hit");
        }
        if (relayed.length > 0) fail("R", `the Shift Coordinator asks no other worker: it called ${relayed.map((c) => c.name).join(", ")} on ${REPORTER}`);
        if (runs("1") && issue !== undefined && !coordinator.answer.includes(issue.identifier)) fail("R", `the Shift Coordinator's answer names ${issue.identifier}: it does not`);
        else if (coordinator.calls.some((c) => c.name === "searchResources" && c.output.includes("error-history/")) && relayed.length === 0) {
          evidence.push("leg R: the Shift Coordinator searched error-history itself and named the filed issue");
        }

        // d. error-reporter, in its own conversation, answers from the history with the report's status.
        // The burst failure is leg 6's, retried into Inbox after the restart; a control runs no leg 6.
        if (control === undefined) {
          const reporterFlow = runtime.registry.get(ERROR_REPORTER_FLOW) as FlowInstance;
          const reporterAskedAt = Date.now();
          const told = (await runAction({
            orgId: LAB_ORG_ID,
            flow: reporterFlow,
            actionName: "respond",
            input: { message: REPORTER_QUESTION },
            userId: LAB_USER_ID,
            sessionId: workerSessionId(REPORTER),
            stores: runtime.stores,
            runtimeConfig: runtime.runtimeConfig,
          } as never)) as { error?: unknown };
          if (told.error !== undefined) fail("R", `error-reporter's turn failed: ${JSON.stringify(told.error).slice(0, 300)}`);
          const reporterTurn = await turnSince(workerSessionId(REPORTER), reporterAskedAt);
          say(`leg R: error-reporter called ${reporterTurn.calls.map((c) => c.name).join(", ") || "no tool"}; answered ${reporterTurn.answer.slice(0, 400)}`);
          if (!reporterTurn.calls.some(readsHistory)) fail("R", "error-reporter reads error-history: no searchResources or readResourceContent call reached it");
          else if (!/inbox/i.test(reporterTurn.answer)) fail("R", "error-reporter answers with the report's status (waiting in Inbox): it did not");
          else evidence.push("leg R: error-reporter read error-history and said the burst report waits in Inbox");
        }
      }

      // ---- leg 5: no secret anywhere ------------------------------------------
      if (runs("5")) {
        const rows = await lab.rows();
        const runtime = await lab.lab.state.getRuntime();
        const reportSessions = rows.map((r) => r.sessionId).filter((id): id is string => id !== undefined);
        const records = reportSessions.length === 0 ? [] : await runtime.stores.request.list({ sessionId: reportSessions, withItems: true } as never);
        const found = [
          ...secretsIn(rows, SECRETS).map((s) => `${s} in a report row`),
          ...secretsIn(records, SECRETS).map((s) => `${s} in a report session's record`),
          ...secretsIn(tracker.calls, SECRETS).map((s) => `${s} in a tracker call`),
        ];
        say(`leg 5: ${rows.length} report(s), ${records.length} report-session record(s), ${tracker.calls.length} tracker call(s); secrets found: ${found.join(", ") || "none"}`);
        for (const where of found) fail("5", `no secret in a report: ${where}`);
        if (found.length === 0) evidence.push("leg 5: no secret in any report, report session or tracker call");
      }
      await lab?.close();
      lab = undefined;
    }

    // ---- leg C: the Shift Coordinator, in a fresh Lab ------------------------------
    if (runs("C")) {
      lab = await open({ store: "memory", tracker: undefined, harness: draftingStub });
      const inInbox = async (row: ReportResourceState | undefined) =>
        row !== undefined && (await lab!.reportAsks()).some((a) => a.sessionId === row.sessionId);

      const crashed = await lab.tellShiftCoordinator("What's the status of the Sandbox project?");
      say(`leg C: the Shift Coordinator's turn ${crashed.failed ? "failed" : "completed"} (request ${crashed.requestId}${crashed.error === undefined ? "" : `: ${crashed.error}`})`);
      if (crashed.failed) fail("C", "the Shift Coordinator answers its own crash: the request failed");
      const own = await until(async () => {
        const row = (await lab!.rows()).find((r) => r.occurrences.some((o) => o.requestId === crashed.requestId));
        return row !== undefined && row.status === "previewing" ? row : undefined;
      }, 120_000);
      say(`leg C: ${own === undefined ? "no report" : `report ${own.id}, ${own.status}`} for the Shift Coordinator's crash`);
      if (!(await inInbox(own))) fail("C", "the Shift Coordinator's own crash reaches Inbox: it did not");
      else evidence.push("leg C: the Shift Coordinator's crash, answered with \"Nobody took this message\", reached Inbox as a report");

      await lab.addDelegate(POST_TAKER);
      const posted = await lab.tellShiftCoordinator(`post to ${POST_TAKER}: Summarize the Sandbox notes [post-bug]`);
      if (posted.failed) fail("C", `the post was handed on: ${posted.error}`);
      const delegated = await until(async () => {
        const row = (await lab!.rows()).find((r) => r.source === "task" && r.task?.assignee === POST_TAKER);
        return row !== undefined && row.status === "previewing" ? row : undefined;
      }, 120_000);
      say(`leg C: ${delegated === undefined ? "no report" : `report ${delegated.id}, ${delegated.status}: ${delegated.task?.error}`} for ${POST_TAKER}'s failed post`);
      if (!(await inInbox(delegated))) fail("C", "the delegate's failed post reaches Inbox: it did not");
      else evidence.push(`leg C: ${POST_TAKER}'s failed post reached Inbox as a report`);
      await lab.close();
      lab = undefined;
    }

    // ---- leg Q: where a report waits, in what a user reads, in a fresh Lab -------
    // Drafts with a stub: no draft is graded here. The reporter's and the Shift Coordinator's turns run their real models.
    if (runs("Q")) {
      lab = await open({ store: "memory", tracker: undefined, harness: titledDraftingStub });
      const runtime = await lab.lab.state.getRuntime();
      const conversation = workerSessionId(REPORTER);
      const toldAt = Date.now();
      const told = (await runAction({
        orgId: LAB_ORG_ID,
        flow: runtime.registry.get(ERROR_REPORTER_FLOW) as FlowInstance,
        actionName: "respond",
        input: { message: LEG_M_MESSAGE },
        userId: LAB_USER_ID,
        sessionId: conversation,
        stores: runtime.stores,
        runtimeConfig: runtime.runtimeConfig,
      } as never)) as { error?: unknown };
      if (told.error !== undefined) fail("Q", `the reporter's turn failed: ${JSON.stringify(told.error).slice(0, 300)}`);
      // A second report, from a failed request, so Inbox has reports to show together.
      const failed = await lab.tellProject("sandbox", LEG1_MESSAGE);
      const waiting = await until(async () => {
        const found = (await lab!.rows()).filter((r) => r.source === "manual" || r.occurrences.some((o) => o.requestId === failed.requestId));
        return found.length === 2 && found.every((r) => r.status === "previewing") ? found : undefined;
      }, 120_000);
      await lab.lab.errorReporter!.idle();
      const manual = waiting?.find((r) => r.source === "manual");
      if (waiting === undefined || manual === undefined) fail("Q", "two reports waiting in Inbox: they did not get there");

      // a. Nothing in the reporter's conversation holds a fingerprint once link addresses are taken out.
      const items = (await itemsSince(runtime, conversation, toldAt)).filter((i) => i.type === "message" || i.type === "tool_output");
      const texts = items.map((i) => JSON.stringify({ text: i.payload ?? i.content ?? i.text ?? null, call: i.toolCall?.arguments ?? null, output: i.output ?? null }));
      const leaked = texts.filter((text) => FINGERPRINT.test(readText(text)));
      say(`leg Q a: ${items.length} item(s) in the reporter's conversation; ${leaked.length} hold a fingerprint: ${leaked.map((t) => t.slice(0, 200)).join(" | ") || "none"}`);
      if (leaked.length > 0) fail("Q", `a: no fingerprint in the reporter's conversation: ${leaked.length} item(s) hold one`);
      else if (items.length > 0) evidence.push(`leg Q a: no fingerprint in ${items.length} item(s) of the reporter's conversation`);

      // b. A line says the report waits in Inbox and links to it; the link names that report's ask.
      const inbox = await lab.inbox();
      const askOf = (report: ReportResourceState | undefined) =>
        inbox.find((item) => item.task === null && item.holds.some((h) => h.source.kind === "suspension" && h.source.sessionId === report?.sessionId));
      const manualItem = askOf(manual);
      const lines = items.filter((i) => i.type === "message").map((i) => JSON.stringify(i.payload ?? i.content ?? i.text ?? ""));
      const opened = lines
        .filter((line) => /waiting in your inbox/i.test(line))
        .flatMap(inboxLinks)
        .map((link) => ({ link, item: itemOfLink(inbox, link) }));
      const opensIt = opened.find((o) => o.item !== undefined && o.item === manualItem);
      say(`leg Q b: ${opened.length} Inbox link(s) in a waiting line: ${opened.map((o) => `${o.link} → ${o.item?.id ?? "nothing"}`).join(", ") || "none"}`);
      if (manualItem === undefined) fail("Q", "b: the manual report's ask is in Inbox: it is not");
      if (opensIt === undefined) fail("Q", "b: a waiting line links to the report's Inbox item: none opens it");
      else evidence.push(`leg Q b: the waiting line's link opens the report's ask (${opensIt.item!.id})`);

      // d. The Shift Coordinator, asked what waits, answers with the report's title and its link, no fingerprint.
      const askedAt = Date.now();
      const asked = await lab.tellShiftCoordinator(QUEUE_QUESTION);
      if (asked.failed) fail("Q", `the Shift Coordinator's turn failed: ${asked.error}`);
      const coordinator = await turnOf(runtime, lab.shiftCoordinatorSession, askedAt);
      const manualTitle = manual?.draft?.title ?? "";
      const linked = manual === undefined ? false : inboxLinks(coordinator.answer).some((link) => decodeURIComponent(link.slice("/inbox/".length)) === manual.sessionId);
      // The title in its words, whatever case or punctuation the answer gives it.
      const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const named = manualTitle !== "" && words(coordinator.answer).includes(words(manualTitle));
      say(`leg Q d: the Shift Coordinator called ${coordinator.calls.map((c) => c.name).join(", ") || "no tool"}; answered ${coordinator.answer.slice(0, 1500)}`);
      if (FINGERPRINT.test(readText(coordinator.answer))) fail("Q", "d: the Shift Coordinator's answer holds no fingerprint: it holds one");
      if (!named) fail("Q", `d: the Shift Coordinator's answer names the report's title "${manualTitle}": it does not`);
      if (!linked) fail("Q", "d: the Shift Coordinator's answer gives the report's Inbox link: it does not");
      if (linked && named && !FINGERPRINT.test(readText(coordinator.answer))) {
        evidence.push("leg Q d: the Shift Coordinator named the waiting report by title, with its Inbox link");
      }

      // e. Each waiting report is one item of Inbox raised by the reporter, so an inbox can group them, with its title, source and count.
      const raised = inbox.filter((item) => item.task === null && workerOfAsk(item.holds[0]!) === REPORTER);
      const reports = waiting?.map(askOf) ?? [];
      const together = reports.length > 0 && reports.every((item) => item !== undefined && raised.includes(item));
      const described = raised.every((item) => {
        const { ask } = item.holds[0]!;
        return (ask.title ?? "").startsWith("Error report: ") && /^From .+ · seen \d+ times?\./.test(ask.prompt.split("\n")[0] ?? "");
      });
      say(`leg Q e: ${raised.length} item(s) in Inbox raised by ${REPORTER}: ${raised.map((i) => `${i.holds[0]!.ask.title} / ${i.holds[0]!.ask.prompt.split("\n")[0]}`).join(" | ") || "none"}`);
      if (!together) fail("Q", "e: Inbox holds every waiting report as the reporter's: it does not");
      if (!described) fail("Q", "e: each waiting report shows its title, source and count: one does not");
      if (together && described) evidence.push(`leg Q e: Inbox holds ${raised.length} waiting reports raised by ${REPORTER}, each with title, source and count`);
      await lab.close();
      lab = undefined;
    }

    // ---- leg 3: a burst, in a fresh Lab ----------------------------------------
    if (runs("3")) {
      lab = await open({ store: "memory", tracker: undefined, harness: draftingStub });
      for (const word of BURST_WORDS) await lab.tellProject("sandbox", `burst: ${word}`);
      await sleep(3_000);
      const rows = await lab.rows();
      const reports = rows.filter((r) => r.kind === "report");
      const storms = rows.filter((r) => r.kind === "storm");
      const placed = new Map<string, number>();
      for (const word of BURST_WORDS) {
        const own = reports.filter((r) => r.parts.message.toLowerCase().includes(` ${word} `)).length;
        const listed = storms.flatMap((s) => s.storm?.entries ?? []).filter((e) => e.message.toLowerCase().includes(` ${word} `)).length;
        placed.set(word, own + listed);
      }
      say(`leg 3: ${reports.length} report(s), ${storms.length} storm report(s) listing ${storms.flatMap((s) => s.storm?.entries ?? []).length}`);
      if (reports.length < 1 || reports.length > 5) fail("3", `at most 5 reports: ${reports.length}`);
      if (storms.length !== 1) fail("3", `one storm report: ${storms.length}`);
      const misplaced = [...placed].filter(([, n]) => n !== 1).map(([w, n]) => `${w}×${n}`);
      if (misplaced.length > 0) fail("3", `each failure in exactly one report: ${misplaced.join(", ")}`);
      if (reports.length >= 1 && reports.length <= 5 && storms.length === 1 && misplaced.length === 0) {
        evidence.push(`leg 3: 30 failures → ${reports.length} reports + 1 storm report, each failure in exactly one`);
      }
    }
  } finally {
    await lab?.close().catch(() => {});
    await tracker.close();
  }
  if (tracker.refused() > 0) say(`the tracker turned away ${tracker.refused()} request(s) with no or a wrong key`);
  ctx.evidence(evidence.join("; "));
}).run();
