/**
 * The host legs b and d drive: a real `createFlowState` app on the harness kit
 * and workforce, no model, filing from Lead's conversation through the router
 * a client files with.
 *
 * Four scripted harnesses (`harnessStub`) under different ids, all reporting
 * one source (`harness-manager/stub`): `alpha` (the kit's default), `beta`,
 * `planner` (read-only, so a plan harness) and `gamma`, whose model list the
 * leg can make fail. Each lists `<id>-m1` (its default) and `<id>-m2`, and
 * keeps a report of what each run was handed: harness, model, access, the
 * session it resumed, its working folder and its prompt. Two modes,
 * `implement` (needs `issue`) and `answer`.
 *
 * Built beside `goals/harness-manager/a-task-runs-on-its-own-coder/run.mts`,
 * whose host it follows; that one is not importable (its module is its run).
 * This one adds what the closure's own rows need: the conversation's *Code
 * with* pick, a delegate on the built-in `agent` flow whose task session files
 * coding work, a model list that fails, and a restart on another default mode.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_ORG_ID, handler, sequencer } from "@flow-state-dev/core";
import { harnessRunInputSchema, type Harness, type HarnessFeeds, type HarnessModel } from "@flow-state-dev/core/harness";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { commitScriptedWork, harnessStub, type CompletionRunContext, type HarnessStub, type PromptRunContext, type StubRun } from "@flow-state-dev/harness-manager";
import { harnesses, type CoderFlowOptions } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { filingConversationBoard, workerConfigOf } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { sleep } from "../../../lib/time.mts";
import { workforceFolders } from "../../../lib/workers.mts";

export const USER = "alice";
/** The user scope the run records are kept under. */
export const USER_KEY = `${USER}:~org:${DEFAULT_ORG_ID}`;
const ENDED = ["done", "failed", "cancelled"];
export const HARNESS_IDS = ["alpha", "beta", "planner", "gamma"] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();

/** What one scripted harness reported it was handed, with the harness it is. */
export type Ran = StubRun & { harness: string };
export type Row = { id: string; status: string; goal?: string; assignee?: string; error?: string; input?: Record<string, unknown>; run?: { sessionId?: string }; metadata?: Record<string, unknown> };
export type Filed = { ok: true; taskId: string } | { ok: false; error: string };

export interface BootOptions {
  /** Where this app's repository, team and checkouts go. */
  dir: string;
  /** Coding workers by id, each its frontmatter beyond `flow: coder`. */
  workers: Record<string, string>;
  /** Also hire `core.helper` on the built-in `agent` flow, a delegate of Lead that may file tasks itself. */
  helper?: boolean;
  defaultHarness?: HarnessId;
  defaultMode?: "implement" | "answer";
  /** Each run commits a file, so a run reads as one that changed something. */
  commits?: boolean;
  /** Started again over an earlier app's stores, folders and conversation, as after a redeploy. */
  again?: { root: string; primary: ReturnType<typeof inMemoryStores>; conversation: string };
}

/** What a leg sets before it files, read by the scripted harnesses as they run. */
export const hooks: {
  /** Work one run does in its checkout. */
  during?: (run: StubRun) => void | Promise<void>;
  /** A task a run files from inside itself, when its prompt holds `when`. */
  child?: { when: string; assignee: string; goal: string; input?: Record<string, unknown>; metadata?: Record<string, unknown> };
  /** A task the delegate `core.helper`'s model files from its own turn (a tool call, below its generator), once, when its prompt holds `when`. */
  modelFiles?: { when: string; assignee: string; goal: string; input?: Record<string, unknown> };
  /** What the helper's model was handed after its filing: the tool's answer, refusal included. */
  modelSaw?: string;
  /** Harnesses whose model list fails while they are named here. */
  listFails: Set<string>;
} = { listFails: new Set() };

/** The helper's judgment: one `createTask` tool call, from `hooks.modelFiles`, in the turn whose messages hold its marker; every other step stops. */
const helperModels: ModelResolver = Object.assign(
  (_id: string, block?: string) => {
    if (block === undefined || !/agent|generator|worker/i.test(block)) throw new Error(`no model in this host (asked for ${block ?? "a block"})`);
    const judgment: GeneratorModel = {
      modelId: "goal/helper",
      async generate() {
        throw new Error("the owned tool loop calls generateStep");
      },
      async generateStep(options: { messages?: unknown[] }) {
        const said = JSON.stringify(options.messages ?? []);
        const call = hooks.modelFiles;
        if (call !== undefined && said.includes(call.when) && said.includes(`t-${call.goal}`)) hooks.modelSaw = said;
        if (call === undefined || !said.includes(call.when) || said.includes(`t-${call.goal}`)) return { text: "Done.", finishReason: "stop" };
        return { toolCalls: [{ toolCallId: `t-${call.goal}`, toolName: "createTask", args: { goal: call.goal, assignee: call.assignee, ...(call.input === undefined ? {} : { input: call.input }) } }], finishReason: "tool-calls" };
      },
    };
    return judgment;
  },
  { resolveId: (id: string) => id },
) as unknown as ModelResolver;

export async function boot(options: BootOptions) {
  const root = options.again?.root ?? join(options.dir, `app-${Math.random().toString(36).slice(2, 8)}`);
  const repo = join(root, "repo");
  const team = join(root, "workforce");
  if (options.again === undefined) {
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "--initial-branch=main", ".");
    writeFileSync(join(repo, "tracked.txt"), "content\n");
    git(repo, "add", ".");
    git(repo, "-c", "user.email=g@example.test", "-c", "user.name=g", "commit", "-q", "-m", "root");
  }
  rmSync(team, { recursive: true, force: true });
  const ids = Object.keys(options.workers);
  const delegates = [...ids, ...(options.helper === true ? ["helper"] : [])];
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": `---\nname: Lead\ndescription: Lead.\ndelegates:\n${delegates.map((id) => `  - core.${id}\n`).join("")}---\nYou are Lead.`,
  };
  for (const [id, extra] of Object.entries(options.workers)) files[`teams/core/workers/${id}/WORKER.md`] = `---\nname: Coder ${id}\ndescription: Coder ${id}.\nflow: coder\n${extra}---\nYou are Coder ${id}.`;
  if (options.helper === true) files["teams/core/workers/helper/WORKER.md"] = `---\nname: Helper\ndescription: Helper.\ndelegates: all\n---\nYou are Helper.`;
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(team, file, ".."), { recursive: true });
    writeFileSync(join(team, file), body);
  }

  const reports: Ran[] = [];
  const stub = (id: string): HarnessStub => {
    const made = harnessStub({
      duringRun: async (run) => {
        await hooks.during?.(run);
        if (options.commits === true) await commitScriptedWork(run);
      },
    });
    // Each harness's report, in one list, naming the harness that ran.
    const runs = made.runs;
    runs.push = (...added: StubRun[]) => {
      reports.push(...added.map((run) => Object.assign(run, { harness: id })));
      return Array.prototype.push.apply(runs, added);
    };
    return made;
  };
  // A run may file a task from inside itself, as a worker splitting its work does.
  const fileChild = handler({
    name: "goal-file-child",
    inputSchema: harnessRunInputSchema,
    outputSchema: z.unknown(),
    execute: async (input, ctx) => {
      const child = hooks.child;
      if (child === undefined || !input.prompt.includes(child.when)) return {};
      hooks.child = undefined;
      const board = await filingConversationBoard(ctx as never);
      if (board === undefined) throw new Error("setup: the coding run found no board to file on");
      await board.tasks.createTask({ goal: child.goal, assignee: child.assignee, ...(child.input === undefined ? {} : { input: child.input }), ...(child.metadata === undefined ? {} : { metadata: child.metadata }) });
      return {};
    },
  });
  const harness = (id: HarnessId): Harness => {
    const made = stub(id);
    return {
      id,
      label: id,
      ...(id === "planner" ? { access: "read-only" as const } : {}),
      agent: (feeds: HarnessFeeds) =>
        Object.assign(sequencer({ name: `goal-${id}`, inputSchema: harnessRunInputSchema }).tap(fileChild).step(made.slot(feeds)), { enforcesAccess: ["read-only", "contained", "full"] }) as never,
      readiness: async () => ({ ready: true as const }),
      pass: [],
      models: async () => {
        if (hooks.listFails.has(id)) throw new Error(`${id}'s catalog is down`);
        return { status: "models" as const, models: [1, 2].map((n) => ({ id: `${id}-m${n}`, label: `${id} m${n}`, isDefault: n === 1 })) };
      },
    };
  };
  // What a run is handed names its mode, task and worker, so its report says them.
  const prompt = (mode: string) => (run: PromptRunContext) =>
    `mode ${mode} | ${run.task.goal} | issue ${String((run.task.input as { issue?: unknown } | undefined)?.issue)} | ${String(workerConfigOf(run.ctx).instructions ?? "")}`;
  const finished = (run: CompletionRunContext) => run.stopReport === "finished";
  const modes: Pick<CoderFlowOptions, "modes" | "defaultMode"> = {
    modes: {
      implement: { instructions: prompt("implement"), doneWhen: finished, requires: ["issue"] },
      answer: { instructions: prompt("answer"), doneWhen: finished },
    },
    defaultMode: options.defaultMode ?? "answer",
  };
  const primary = options.again?.primary ?? inMemoryStores();
  const state: FlowState = createFlowState({
    kits: [
      harnesses({
        workspace: localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) }),
        defaultHarness: options.defaultHarness ?? "alpha",
        ...modes,
      }),
      workforce(),
    ],
    folders: workforceFolders(team),
    fill: { [harnesses.slots.harnesses]: HARNESS_IDS.map(harness) },
    stores: { default: { primary } },
    ...(options.helper === true ? { modelResolver: helperModels } : {}),
  });
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const settle = async (requestId: string) => {
    for (let n = 0; n < 1000 && (await stores.request.get(requestId))?.status === "in_progress"; n++) await sleep(10);
    return stores.request.get(requestId);
  };
  const conversation =
    options.again?.conversation ??
    (await (async () => {
      const created = await post(["agent", "sessions"], { userId: USER, state: { workerId: "core.lead" } });
      if (created.status !== 201) throw new Error(`setup: no conversation: ${JSON.stringify(created.body)}`);
      return created.body.session.id as string;
    })());

  /** Run one action of `session` (the conversation, unless named) as the user, and answer its output, or its error. */
  const act = async (action: string, input: Record<string, unknown>, on: { flow?: string; session?: string; metadata?: Record<string, unknown> } = {}): Promise<any> => {
    const sent = await post([on.flow ?? "agent", on.session ?? conversation, "actions", action], { userId: USER, input, ...(on.metadata === undefined ? {} : { metadata: on.metadata }) });
    if (sent.status !== 202) return { ok: false, error: JSON.stringify(sent.body) };
    const done = await settle(sent.body.request.id);
    return done?.result?.output ?? { ok: false, error: JSON.stringify(done?.result?.error) };
  };
  /** The tasks on `session`'s board (the conversation's, unless named). */
  const rows = async (session = conversation) =>
    Object.entries(await stores.resourceState.getByPrefix("session", session, "tasks/")).map(([key, entry]) => ({ key, row: entry.state as Row & Record<string, unknown> }));
  const row = async (id: string, session = conversation) => (await rows(session)).find((entry) => entry.row.id === id)?.row;
  /** Rewrite a stored task as an older build, or another writer, left it. */
  const rewrite = async (id: string, change: (row: Record<string, any>) => Record<string, unknown>) => {
    const found = (await rows()).find((entry) => entry.row.id === id);
    if (found === undefined) throw new Error(`setup: no task ${id} to rewrite`);
    await stores.resourceState.set("session", conversation, found.key, change(found.row) as never, "any");
  };
  /** Wait for a task to leave pending and in-progress, or for the wait to run out. */
  const ended = async (id: string, session = conversation) => {
    let found = await row(id, session);
    for (let n = 0; n < 400 && (found === undefined || !ENDED.includes(found.status)); n++) {
      await sleep(15);
      found = await row(id, session);
    }
    return found;
  };
  let filings = 0;
  /** File a task to `assignee` from Lead's conversation (or `on` another session's board), the filer's `input` as sent. */
  const file = async (assignee: string, input?: Record<string, unknown>, extra: { goal?: string; held?: boolean; metadata?: Record<string, unknown>; followUpOf?: string; on?: { flow?: string; session?: string; metadata?: Record<string, unknown> } } = {}): Promise<Filed> =>
    act(
      "createTask_tasks",
      {
        goal: extra.goal ?? `task ${(filings += 1)} for ${assignee}`,
        ...(extra.followUpOf === undefined ? { assignee } : { followUpOf: extra.followUpOf }),
        ...(extra.held === true ? { held: true } : {}),
        ...(input === undefined ? {} : { input }),
        ...(extra.metadata === undefined ? {} : { metadata: extra.metadata }),
      },
      extra.on,
    );
  /** File a task and wait for it to end; answers its id, or the refusal. */
  const run = async (assignee: string, input?: Record<string, unknown>, goal?: string, extra: Parameters<typeof file>[2] = {}) => {
    const filed = await file(assignee, input, { ...extra, ...(goal === undefined ? {} : { goal }) });
    if (!filed.ok) return filed;
    await ended(filed.taskId, extra.on?.session);
    return filed;
  };
  /** Run the board's pass, which claims anything pending, by filing and waiting for one more task. */
  const kick = async () => {
    const filed = await run(`core.${ids[0]}`, { mode: "answer" }, `kick ${(filings += 1)}`);
    if (!filed.ok) throw new Error(`setup: the kick was refused: ${filed.error}`);
  };
  /** Release a held (or ended) task, its row changed first, and let the board claim it. */
  const release = async (id: string, change: (row: Record<string, any>) => Record<string, unknown> = (r) => r) => {
    await rewrite(id, (stored) => {
      const { output: _o, completedAt: _c, leaseUntil: _l, error: _e, ...rest } = stored;
      // Queued, its filer's release hold closed: an open hold keeps any task from being claimed.
      const holds = ((rest.holds ?? []) as Array<{ source?: { kind?: string }; ask?: { kind?: string } }>).filter((h) => !(h.source?.kind === "board" && h.ask?.kind === "release"));
      return { ...change({ ...rest, holds }), status: "queued" };
    });
    await kick();
    return ended(id);
  };
  /** The run records a task's run wrote, by key. */
  const records = async (id: string) =>
    Object.entries(await stores.resourceState.getByPrefix("user", USER_KEY, "runs/"))
      .filter(([key]) => key.includes(id) || key.includes(id.replace(/_/g, "-")))
      .map(([key, entry]): Record<string, any> & { key: string } => ({ ...(entry.state as Record<string, any>), key }));
  /** Rewrite a task's run records as another build left them. */
  const rewriteRecords = async (id: string, change: (record: Record<string, any>) => Record<string, unknown>) => {
    for (const { key, ...record } of await records(id)) await stores.resourceState.set("user", USER_KEY, key, change(record) as never, "any");
  };
  /** Every report naming `goal` in its prompt. */
  const ran = (goal: string) => reports.filter((report) => report.prompt.includes(goal));
  /** A line typed in a run's own session, through its door; `undefined` when taken, else the refusal. */
  const say = async (sessionId: string, message: string, more: Record<string, unknown> = {}) => {
    const sent = await post(["coder", sessionId, "actions", "respond"], { userId: USER, input: { message, ...more } });
    if (sent.status !== 202) return JSON.stringify(sent.body);
    const done = await settle(sent.body.request.id);
    return done?.result?.error === undefined ? undefined : JSON.stringify(done.result.error);
  };
  /** Set the conversation's *Code with* pick, as the client's `setSessionFields` does; `undefined` when stored, else the refusal. */
  const pick = async (codeWith: { harness: string; model?: HarnessModel }): Promise<string | undefined> => {
    const out = await act("setSessionFields", { fields: { codeWith } });
    return out?.fields?.codeWith === undefined ? JSON.stringify(out) : undefined;
  };
  /** The conversation's stored *Code with* pick. */
  const picked = async () => ((await stores.session.get(conversation)) as { state?: Record<string, unknown> } | null)?.state?.codeWith;
  return { root, repo, primary, conversation, state, stores, reports, ran, file, run, act, post, settle, row, rows, rewrite, release, kick, records, rewriteRecords, say, ended, pick, picked };
}
export type App = Awaited<ReturnType<typeof boot>>;

/** A filed task's id, or a setup throw naming the refusal. */
export const idOf = (filed: Filed, what: string): string => {
  if (!filed.ok) throw new Error(`setup: ${what} was refused: ${filed.error}`);
  return filed.taskId;
};
export const label = (model: HarnessModel | undefined | null) => (model === undefined || model === null ? String(model) : typeof model === "string" ? model : JSON.stringify(model));
