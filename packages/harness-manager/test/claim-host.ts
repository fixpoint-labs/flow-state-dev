/**
 * A host for driving the manager through a task entry's claim gate, in
 * process, on two kinds of board.
 *
 * - **A fixed board**: a manager built with `boardCollectionId`, its rows on
 *   one unpartitioned, user-scoped ledger. The entry is the bare manager, so
 *   no claim reaches its input: today's shape.
 * - **Boards read from a claim**: a manager built with `ledgers`, over a
 *   session-scoped ledger (a board per conversation). The test plays the
 *   trusted entry adapter, putting the claim's ledger and the session whose
 *   board holds the row on the manager's input as the gate's ticket names
 *   them. A test names that conversation as `partition`: its session id. Its
 *   board's actions run in that session.
 *
 * Real `createFlowState`, a real `taskLedgers` gate, real fenced settlement and
 * a real git checkout. Only the harness is a stub, scripted per call, and it
 * records what it was fed.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { localRepoWorkspaceHost, type WorkspaceHost } from "@flow-state-dev/workspace";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { defineMixin, defineFlow, handler } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { HarnessAccess, HarnessBlock, HarnessDeclinedCall, HarnessRunInput } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type Task,
  type TaskCollectionRef,
} from "@flow-state-dev/orchestration/tasks";
import { taskLedgerResources, openOwnHolds, steerFromLine } from "@flow-state-dev/orchestration/internal";
import { taskLedgers } from "@flow-state-dev/orchestration/task-board";
import {
  harnessManager,
  readRunRecord,
  runRecordCollection,
  type CompletionRunContext,
  type PromptRunContext,
  type RunRecordState,
} from "../src";
import { RUNS, collectionRef } from "../src/run-record";
import { readTaskResult, TASK_RESULTS, taskResultAt, taskResultCollection, type TaskResult } from "../src/task-result";
import { WORKTREES, localWorkspaceHost, worktreesCollection, type WorktreeCollection, type WorktreeResourceState } from "@flow-state-dev/workspace";
import { seedRepo } from "./fixtures";

const ORG_ID = "org_claim_host";
export const ALICE = "alice";
/** The fixed board's ledger id. */
export const FIXED_BOARD = "feature-board";
/** The ledger kept per partition, one set of rows per conversation. */
export const CONVERSATIONS = "tasks";
export const PHASE = "implement";
/** The assignee the rows are assigned to, which the gate checks. */
const ASSIGNEE = "coder";

const dirs: string[] = [];
/** Remove every directory a host made. Call from `afterAll`. */
export function cleanUpHosts(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** What one harness call does in the checkout it is handed. */
export interface HarnessStep {
  /** The run's final message. Default `"done"`. `null` reports none. */
  answer?: string | null;
  /** Commit this many files on the run's branch first. */
  commits?: number;
  /** Write this question to the attempt's ask marker. */
  ask?: string;
  /** Calls the harness refused itself that the run ended on, as a handle reports them. */
  declined?: HarnessDeclinedCall[];
  /** The run's three-way stop word. Default `"finished"`. */
  outcome?: "finished" | "stopped-at-limit";
  /** Throw this message instead of returning a handle. */
  throws?: string;
  /** Run while the harness holds the checkout, before it reports, on the harness's own context. */
  during?: (ctx: BlockContext) => Promise<unknown>;
  /** Write these files, by name, to the reply folder the prompt names (`REPLIES:`); a function writes its own. */
  replies?: Record<string, string> | ((folder: string) => void);
  // FIX-2997.
  /** Write these files, by path in the checkout, and commit nothing: a contained run's work. */
  writes?: Record<string, string>;
}

/** What the stub harness saw on one call. */
interface SeenRun {
  cwd: string;
  prompt: string;
  resume: string | null;
  // FIX-2522.
  /** The files the run was handed beside the prompt, when it was handed any. */
  attachments?: HarnessRunInput["attachments"];
  // FIX-2900.
  /** What the run's `access` feed answered, or `undefined` when the runner handed none. */
  access?: HarnessAccess;
}

/** Commit `count` new files in the checkout `cwd`. */
function commitIn(cwd: string, count: number, tag: string): void {
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" });
  for (let i = 0; i < count; i++) {
    writeFileSync(join(cwd, `${tag}-${i}.txt`), `${tag} ${i}\n`);
    git("add", `${tag}-${i}.txt`);
    git("-c", "user.email=stub@example.test", "-c", "user.name=Stub", "commit", "-m", `${tag} commit ${i}`);
  }
}

function stubHarness(script: HarnessStep[], seen: SeenRun[], accepts: HarnessBlock["accepts"], enforcesAccess: readonly HarnessAccess[]) {
  return (feeds: HarnessFeeds): HarnessBlock =>
    Object.assign(handler({
      name: "claim-host-harness",
      inputSchema: harnessRunInputSchema,
      outputSchema: harnessRunHandleSchema,
      execute: async (input, ctx) => {
        const cwd = await feeds.cwd(ctx as never);
        const resume = await feeds.resume(ctx as never);
        const access = await feeds.access?.(ctx as never);
        seen.push({
          cwd,
          prompt: input.prompt,
          resume,
          ...(input.attachments !== undefined ? { attachments: input.attachments } : {}),
          ...(access !== undefined ? { access } : {}),
        });
        const step = script[seen.length - 1] ?? {};
        const sessionId = resume ?? `sess_${seen.length}`;
        await feeds.onSession(sessionId, ctx as never);
        if (step.commits !== undefined) commitIn(cwd, step.commits, `call${seen.length}`);
        for (const [path, text] of Object.entries(step.writes ?? {})) {
          mkdirSync(dirname(join(cwd, path)), { recursive: true });
          writeFileSync(join(cwd, path), text);
        }
        if (step.during !== undefined) await step.during(ctx as unknown as BlockContext);
        if (step.replies !== undefined) {
          const folder = /REPLIES: (\S+)/.exec(input.prompt)?.[1];
          if (folder === undefined) throw new Error("the prompt names no reply folder");
          mkdirSync(folder, { recursive: true });
          if (typeof step.replies === "function") step.replies(folder);
          else for (const [name, text] of Object.entries(step.replies)) writeFileSync(join(folder, name), text);
        }
        if (step.ask !== undefined) {
          const marker = /ASK: (\S+)/.exec(input.prompt)?.[1];
          if (marker === undefined) throw new Error("the prompt names no ask marker");
          mkdirSync(dirname(marker), { recursive: true });
          writeFileSync(marker, step.ask);
        }
        if (step.throws !== undefined) throw new Error(step.throws);
        return {
          source: "stub/test",
          status: "completed" as const,
          sessionId,
          url: null,
          dispatchedAt: Date.now(),
          outcome: step.outcome ?? ("finished" as const),
          finalMessage: step.answer === undefined ? "done" : step.answer,
          usage: null,
          cost: null,
          ...(step.declined !== undefined ? { declined: step.declined } : {}),
        };
      },
    }), accepts === undefined ? {} : { accepts }, enforcesAccess.length > 0 ? { enforcesAccess } : {}) as unknown as HarnessBlock;
}

/** The claim a test puts on the manager's input, playing the entry adapter. */
export interface InputClaim {
  collectionId: string;
  session?: string;
  incarnationId?: string;
}

export interface HostOptions {
  /** `fixed` builds the manager on `FIXED_BOARD`; `claim` builds it with a resolver. */
  mode: "fixed" | "claim";
  script?: HarnessStep[];
  /** The file types the stub harness says it takes. Default: none, as a harness that declares nothing. */
  accepts?: HarnessBlock["accepts"];
  // FIX-2900, FIX-2997.
  /** The levels the stub harness lists in `enforcesAccess`. Default all three, as the shipped harnesses do. */
  enforcesAccess?: readonly HarnessAccess[];
  /** The workspace host's level for every place (`localWorkspaceHost`'s `access`). Default none. */
  access?: HarnessAccess;
  /** A harness slot in place of the scripted stub (a goal check's real harness). `seen` then records nothing. */
  harness?: (feeds: HarnessFeeds) => HarnessBlock;
  /** The mode's name, which keys its runs. Default `PHASE`. */
  modeName?: string;
  /** The mode's done check, handed the run's answer and its checkout. Default: always done. */
  isDone?: (run: { answer?: string | null; workspacePath: string }) => boolean | Promise<boolean>;
  /** Extra manager options. */
  manager?: Record<string, unknown>;
  /** Give the host durable execution, so a run can wait for a person (`reviewChanges`). */
  durable?: boolean;
  /** Run inside the phase's prompt builder, on its context, before the prompt is built. */
  beforePrompt?: (ctx: BlockContext) => Promise<unknown>;
  /** The resolver a `claim` host's manager is given. Default: the conversations ledger, on the claim's session's board. */
  ledgers?: (ledgerId: string, ctx: BlockContext, session: string | undefined) => Promise<TaskCollectionRef | undefined>;
  /**
   * Another host's folder and stores, so this host is that one after a
   * restart: a new manager and engine over the same rows, records and checkouts.
   */
  restartOf?: { readonly dir: string; readonly stores: unknown };
  /**
   * Give the repository's `main` an upstream: a bare repository on disk as
   * `origin`, set before the host pins its fetch settings, so a teammate can
   * move the base on while a run works.
   */
  upstream?: boolean;
  /** Stand in for the workspace host's `baseTip`, as a host that can't say where the base is now. */
  baseTip?: () => Promise<string | undefined>;
  /** Name no base, so each run is cut from whichever branch the repository has checked out (`HEAD`), as a host over a person's own checkout does. */
  checkedOutBase?: boolean;
  /** Check out a local-only `preview` branch, one commit past `main`, before any run is cut: with `checkedOutBase`, runs are cut from it. */
  previewBranch?: boolean;
  /** Wrap the workspace host the manager is given, to stand in for one of its methods (a landing, say). */
  workspace?: (host: WorkspaceHost) => WorkspaceHost;
  /** Wrap the ledger the claim gate admits and checks the task on, to force an interleave at one of its writes. */
  gateLedger?: (ref: TaskCollectionRef) => TaskCollectionRef;
}

/** Build one host. */
export function claimHost(options: HostOptions) {
  const dir = options.restartOf?.dir ?? mkdtempSync(join(tmpdir(), "harness-manager-claim-host-"));
  const sourceRepo = join(dir, "repo");
  if (options.restartOf === undefined) {
    dirs.push(dir);
    mkdirSync(sourceRepo, { recursive: true });
    seedRepo(sourceRepo);
    if (options.upstream === true) {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: sourceRepo, stdio: "pipe" });
      execFileSync("git", ["clone", "-q", "--bare", sourceRepo, join(dir, "origin.git")]);
      git("remote", "set-url", "origin", join(dir, "origin.git"));
      git("fetch", "-q", "origin");
      git("branch", "-q", "--set-upstream-to=origin/main", "main");
    }
    if (options.previewBranch === true) {
      // A local-only branch with work of its own, checked out when runs are cut, as a preview checkout is.
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=me@example.test", "-c", "user.name=Me", ...args], { cwd: sourceRepo, stdio: "pipe" });
      git("checkout", "-q", "-b", "preview");
      writeFileSync(join(sourceRepo, "preview-only.txt"), "work only the preview has\n");
      git("add", "preview-only.txt");
      git("commit", "-q", "-m", "work only the preview has");
    }
  }

  const fixedLedger = defineTaskCollection({ id: FIXED_BOARD, scope: "user" as const });
  const conversations = defineTaskCollection({ id: CONVERSATIONS, scope: "session" as const });

  /** A ledger: the fixed board, or the conversations board of session `session` (the running one's own, or another reached by naming it). */
  const ledgerAt = (ctx: BlockContext, ledgerId: string, session: string | undefined) => {
    const declared = ledgerId === FIXED_BOARD ? fixedLedger : ledgerId === CONVERSATIONS ? conversations : undefined;
    if (declared === undefined) return Promise.resolve(undefined);
    const named = session !== undefined && session !== ctx.session.identity.id ? session : undefined;
    const resources = named === undefined ? ctx.resources : (ctx.resources.at({ session: named }) as BlockContext["resources"]);
    const collection = resolveResourceCollection({ resources }, ledgerId);
    if (collection === undefined) return Promise.resolve(undefined);
    return getOrCreateTaskCollection({
      ctx,
      backing: "resource",
      collectionId: ledgerId,
      collection,
      ...(named !== undefined ? { session: named } : {}),
    });
  };
  const ledgers =
    options.ledgers ??
    ((ledgerId: string, ctx: BlockContext, session: string | undefined) =>
      ledgerId === CONVERSATIONS && session !== undefined ? ledgerAt(ctx, ledgerId, session) : Promise.resolve(undefined));

  const seen: SeenRun[] = [];
  const answersSeen: Array<string | null | undefined> = [];
  const host = localRepoWorkspaceHost({
    root: join(dir, "checkouts"),
    repo: sourceRepo,
    baseRef: "main",
    provisionTimeoutMs: 10_000,
    ...(options.access === undefined ? {} : { access: options.access }),
  });
  const manager = harnessManager({
    ...(options.mode === "fixed"
      ? { boardCollectionId: FIXED_BOARD, boardCollection: fixedLedger }
      : { ledgers }),
    tenant: undefined,
    mode: {
      name: options.modeName ?? PHASE,
      instructions: async (run: PromptRunContext) => {
        await options.beforePrompt?.(run.ctx);
        return [
          `Work on ${run.issue}, attempt ${run.attempt}: ${run.task.goal}`,
          ...(run.feedback !== undefined ? [`FEEDBACK: ${run.feedback}`] : []),
          ...run.answers.map((a) => `ANSWERED: ${a.question} => ${a.answer}`),
          `ASK: ${run.askMarkerPath}`,
          ...(run.replyFolder === undefined ? [] : [`REPLIES: ${run.replyFolder}`]),
        ].join("\n");
      },
      doneWhen: {
        check: (run: CompletionRunContext) => {
          const answer = (run as { answer?: string | null }).answer;
          answersSeen.push(answer);
          return options.isDone?.({ answer, workspacePath: run.workspacePath }) ?? true;
        },
      },
    },
    workspace: (options.workspace ?? ((it: WorkspaceHost) => it))(
      options.checkedOutBase === true
        ? localWorkspaceHost({ root: join(dir, "checkouts"), remotes: { allow: [] }, localRepositories: [sourceRepo], source: () => ({ kind: "repo", repo: sourceRepo }), provisionTimeoutMs: 10_000 })
        : options.baseTip === undefined ? host : { ...host, baseTip: options.baseTip },
    ),
    runTimeoutMs: 20_000,
    ownership: { pollMs: 25 },
    harness: options.harness ?? stubHarness(options.script ?? [], seen, options.accepts, options.enforcesAccess ?? ["read-only", "contained", "full"]),
    ...(options.manager ?? {}),
  } as never);

  const ledgerResources = defineMixin({
    name: "claim-host-ledgers",
    resources: { [FIXED_BOARD]: fixedLedger, ...taskLedgerResources(conversations) },
  });

  // File a row and claim it, as a board's drain would before dispatching it.
  const seed = handler({
    name: "claim-host-seed",
    inputSchema: z.object({
      ledgerId: z.string(),
      partition: z.string().optional(),
      id: z.string(),
      goal: z.string(),
      title: z.string().optional(),
      input: z.unknown().optional(),
      maxAttempts: z.number().optional(),
      deps: z.array(z.string()).optional(),
      attachments: z.array(z.unknown()).optional(),
      followUpOf: z.string().optional(),
    }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      // A durable board reads a finished task by id.
      await ref.load?.([input.id]);
      if (ref.get(input.id) === undefined) {
        await ref.createTask({
          id: input.id,
          goal: input.goal,
          ...(input.title !== undefined ? { title: input.title } : {}),
          assignee: ASSIGNEE,
          ...(input.input !== undefined ? { input: input.input } : {}),
          ...(input.deps !== undefined ? { deps: input.deps } : {}),
          ...(input.attachments !== undefined ? { attachments: input.attachments as never } : {}),
          ...(input.followUpOf !== undefined ? { followUpOf: input.followUpOf } : {}),
          maxAttempts: input.maxAttempts ?? 2,
        });
      }
      return null;
    },
  });
  const claim = handler({
    name: "claim-host-claim",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      const claimed = await ref.claim("drain", { leaseDurationMs: 120_000, eligibility: (t) => t.id === input.id });
      return claimed === null ? null : (JSON.parse(JSON.stringify(claimed)) as unknown);
    },
  });
  // Read a row, or answer the question it parked on, as the conversation would.
  const rowAction = handler({
    name: "claim-host-row",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      // As stored: a durable board reads a finished task by id.
      const found = await ref.getCommitted!(input.id);
      return found === undefined ? null : (JSON.parse(JSON.stringify(found)) as unknown);
    },
  });
  // Answer the row's oldest open question as its user, through the board's one hold write.
  const answer = handler({
    name: "claim-host-answer",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string(), answer: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      const task = ref.get(input.id);
      const hold = task === undefined ? undefined : openOwnHolds(task)[0];
      if (hold === undefined) return { outcome: "declined", reason: "no-open-question" };
      return ref.answer!(input.id, { questionId: hold.id, message: input.answer, from: "user", by: ALICE });
    },
  });
  // A message from outside the app answering the task's external wait, as a delivery from a followed pull request writes it
  // (workforce's `answerExternalWait`): its words from `"service"`, by the sender's handle.
  const deliver = handler({
    name: "claim-host-deliver",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string(), message: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      const row = ref.get(input.id);
      const hold = row === undefined ? undefined : openOwnHolds(row)[0];
      if (hold === undefined) return { outcome: "declined", reason: "no-open-question" };
      return ref.answer!(input.id, { questionId: hold.id, message: input.message, from: "service", by: "github", key: `message:${hold.id}` });
    },
  });
  // A line typed in the task's session, as its door writes it (`steerFromLine`): a steer, or the answer to what the row waits on.
  const line = handler({
    name: "claim-host-line",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string(), message: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      return (await steerFromLine(ref, input.id, input.message, ctx as never)) ?? null;
    },
  });
  // A steer from the board, as the Inbox's steer and an app's Steer box write it (`updateTask`'s message).
  const steer = handler({
    name: "claim-host-steer",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string(), message: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      return ref.steer!(input.id, { message: input.message, from: "user", by: ALICE });
    },
  });
  const cancel = handler({
    name: "claim-host-cancel",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string() }),
    outputSchema: z.unknown(),
    uses: [ledgerResources],
    execute: async (input, ctx) => {
      const ref = (await ledgerAt(ctx, input.ledgerId, input.partition))!;
      return ref.cancel(input.id, "cancelled by the test");
    },
  });
  const records = handler({
    name: "claim-host-records",
    inputSchema: z.object({ topic: z.string() }),
    outputSchema: z.unknown(),
    resources: { runs: runRecordCollection },
    execute: async (input, ctx) => (await readRunRecord(ctx as never, input.topic)) ?? null,
  });
  // What a task's latest finished run came back with.
  const taskResult = handler({
    name: "claim-host-task-result",
    inputSchema: z.object({ ledgerId: z.string(), partition: z.string().optional(), id: z.string() }),
    outputSchema: z.unknown(),
    resources: { [TASK_RESULTS]: taskResultCollection },
    execute: async (input, ctx) => (await readTaskResult(ctx as never, taskResultAt(input.ledgerId, input.partition, { id: input.id }))) ?? null,
  });
  // The user's worktrees resource, as the host wrote it.
  const worktreeRows = handler({
    name: "claim-host-worktrees",
    inputSchema: z.object({}),
    outputSchema: z.unknown(),
    resources: { [WORKTREES]: worktreesCollection },
    execute: async (_input, ctx) => {
      const refs = await (ctx.resources as unknown as Record<string, WorktreeCollection>)[WORKTREES]!.list();
      return refs.map((entry) => entry.state);
    },
  });
  // Write a run record as it stands, as an earlier version of the manager left it.
  const putRecordBlock = handler({
    name: "claim-host-put-record",
    inputSchema: z.object({ topic: z.string(), state: z.record(z.unknown()) }),
    outputSchema: z.unknown(),
    resources: { runs: runRecordCollection },
    execute: async (input, ctx) => {
      await collectionRef(ctx as never, RUNS).upsert(input.topic, input.state);
      return null;
    },
  });

  const flow = defineFlow({
    kind: "claim-host",
    actions: {
      seed: { block: seed },
      claim: { block: claim },
      row: { block: rowAction },
      answer: { block: answer },
      line: { block: line },
      deliver: { block: deliver },
      steer: { block: steer },
      cancel: { block: cancel },
      records: { block: records },
      taskResult: { block: taskResult },
      worktrees: { block: worktreeRows },
      putRecord: { block: putRecordBlock },
    },
    task: {
      actions: {
        work: {
          block: manager as BlockDefinition,
          from: taskLedgers({
            name: "claim-host-door",
            resolve: async (ledgerId, ctx, session) => {
              const ref =
                ledgerId === FIXED_BOARD && session === undefined
                  ? await ledgerAt(ctx, ledgerId, undefined)
                  : ledgerId === CONVERSATIONS && session !== undefined
                    ? await ledgerAt(ctx, ledgerId, session)
                    : undefined;
              return ref === undefined || options.gateLedger === undefined ? ref : options.gateLedger(ref);
            },
            uses: [ledgerResources],
          }),
        },
      },
    },
  } as never)({ id: "claim-host" } as never);
  const stores = options.restartOf?.stores ?? inMemoryStores();
  const state = createFlowState({
    flows: [flow],
    stores: { test: { primary: stores } },
    defaultProfile: "test",
    dispatchDrainTimeoutMs: 60_000,
    ...(options.durable === true ? { durable: true } : {}),
  } as never);

  let sessions = 0;
  // Every action runs in this organization; `inOrg` moves the host's person to another.
  let orgId = ORG_ID;
  // A board action on a conversation's board runs in that conversation's session (`partition`), as its own turn would.
  const act = async (
    action: string,
    input: unknown,
    sessionId = (input as { partition?: string } | null)?.partition ?? `s_${++sessions}`,
    source?: string,
    requestId?: string,
  ) => {
    const runtime = await (state as unknown as {
      getRuntime(): Promise<{ stores: any; runtimeConfig: object }>;
    }).getRuntime();
    return (await runAction({
      flow,
      actionName: action,
      input,
      userId: ALICE,
      orgId,
      sessionId,
      ...(source !== undefined ? { source } : {}),
      ...(requestId !== undefined ? { requestId } : {}),
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig },
    } as never)) as { output?: unknown; error?: unknown };
  };

  const at = (ledgerId: string, partition?: string) => ({ ledgerId, ...(partition !== undefined ? { partition } : {}) });

  /** Read a row as stored. */
  const row = async (ledgerId: string, id: string, partition?: string): Promise<Task> =>
    (await act("row", { ...at(ledgerId, partition), id })).output as Task;

  /**
   * Claim the row and dispatch one attempt into the gated entry, as a
   * board's dispatch would. `claimOnInput` is what the test's adapter puts on
   * the manager's input: the gate's ledger and partition by default, on a
   * `claim` host; nothing on a `fixed` one.
   */
  const runAttempt = async (
    ledgerId: string,
    id: string,
    partition?: string,
    claimOnInput?: InputClaim | null,
    /** Run the attempt under this request id: as an inline drain runs every turn it takes in its own request. */
    requestId?: string,
  ) => {
    const claimed = (await act("claim", { ...at(ledgerId, partition), id })).output as Task | null;
    if (claimed === null) throw new Error(`row ${id} was not claimable`);
    const onInput =
      claimOnInput === undefined
        ? options.mode === "claim"
          ? { collectionId: ledgerId, ...(partition !== undefined ? { session: partition } : {}) }
          : null
        : claimOnInput;
    const result = await act(
      "work",
      {
        boardId: ledgerId,
        assignee: ASSIGNEE,
        taskId: id,
        attempt: claimed.attempts,
        createdAt: claimed.createdAt,
        ...(claimed.incarnationId !== undefined ? { incarnationId: claimed.incarnationId } : {}),
        ...(partition !== undefined ? { session: partition } : {}),
        payload: {
          taskId: id,
          goal: claimed.goal,
          ...(claimed.title !== undefined ? { title: claimed.title } : {}),
          attempts: claimed.attempts,
          ...(claimed.input !== undefined ? { input: claimed.input } : {}),
          // As the board packs a run's input (`packWorkerInput`): the brief's files, every attempt.
          ...(claimed.attachments !== undefined ? { attachments: claimed.attachments } : {}),
          ...(claimed.feedback !== undefined ? { feedback: claimed.feedback } : {}),
          ...(onInput !== null ? { claim: onInput } : {}),
        },
      },
      `s_task_${orgId === ORG_ID ? "" : `${orgId}_`}${ledgerId}_${partition ?? "none"}_${id}`,
      "task",
      requestId,
    );
    return { claimed, result };
  };

  const record = async (topic: string): Promise<RunRecordState | null> =>
    (await act("records", { topic })).output as RunRecordState | null;

  const worktrees = async (): Promise<WorktreeResourceState[]> =>
    (await act("worktrees", {})).output as WorktreeResourceState[];

  const result = async (ledgerId: string, id: string, partition?: string): Promise<TaskResult | null> =>
    (await act("taskResult", { ...at(ledgerId, partition), id })).output as TaskResult | null;

  /** Whether the host still holds each file, by its reference. */
  const holdsFiles = async (refs: readonly string[]): Promise<boolean[]> => {
    const { stores: live } = await (state as unknown as { getRuntime(): Promise<{ stores: { blobs: { head(id: string): Promise<unknown> } } }> }).getRuntime();
    return Promise.all(refs.map(async (ref) => (await live.blobs.head(ref.replace(/^fsd-blob:/, ""))) !== undefined));
  };

  const putRecord = async (topic: string, state: Record<string, unknown>): Promise<void> => {
    await act("putRecord", { topic, state });
  };
  const inOrg = (next: string): void => {
    orgId = next;
  };

  return {
    act,
    ledgerAt,
    manager,
    seed: (input: Record<string, unknown>) => act("seed", input),
    row,
    runAttempt,
    record,
    result,
    holdsFiles,
    worktrees,
    putRecord,
    inOrg,
    seen,
    answersSeen,
    dir,
    stores,
    /** The bare upstream, when the host was given one (`upstream`). */
    upstream: join(dir, "origin.git"),
  };
}

/** The message a failed action carries, however the engine wrapped it. */
export function messageOf(error: unknown): string {
  const e = error as { message?: unknown; cause?: { message?: unknown } } | undefined;
  return `${String(e?.message ?? "")} ${String(e?.cause?.message ?? "")} ${JSON.stringify(error)}`;
}

/**
 * A teammate moves the upstream's `main` on (one new file, `teammate.txt`),
 * and the run merges it into its branch in `cwd`, as a coder brings its branch
 * up to date before a pull request.
 */
export function mergeTeammateWork(upstream: string, cwd: string): void {
  const elsewhere = mkdtempSync(join(tmpdir(), "harness-manager-teammate-"));
  dirs.push(elsewhere);
  const git = (at: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=mate@example.test", "-c", "user.name=Mate", ...args], { cwd: at, stdio: "pipe" });
  git(elsewhere, "clone", "-q", upstream, "work");
  const work = join(elsewhere, "work");
  writeFileSync(join(work, "teammate.txt"), "a teammate's work\n");
  git(work, "add", "teammate.txt");
  git(work, "commit", "-q", "-m", "a teammate's change");
  git(work, "push", "-q", "origin", "HEAD:main");
  git(cwd, "fetch", "-q", upstream, "main");
  git(cwd, "merge", "-q", "--no-edit", "-m", "merge main", "FETCH_HEAD");
}
