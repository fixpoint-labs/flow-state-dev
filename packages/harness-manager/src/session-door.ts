/**
 * A coding run's door: a person's line typed in the run's session.
 *
 * The session's task is the board row whose run link names the session (the
 * task, or the latest of its follow-ups, which run there one at a time),
 * found from server state, never from the line.
 *
 * | The task is | The line |
 * |---|---|
 * | open | a steer from the person, kept on the task: the coding run takes it at its next step, or the task gets one more turn before it settles |
 * | finished | talk: one harness run resumes the task's coding session with the line, outside any attempt, and its answer is a reply in the session. The task, its output and its attempts don't change |
 * | finished, its harness confirmed no coding session | refused, by name |
 * | not started in this session | refused, by name |
 *
 * A refusal fails the request, so a composer never reads it as delivered;
 * the line stays in the session with the refusal after it.
 *
 * The talk half is {@link harnessTalkTurn}, one block the door runs for a
 * finished task and a coder runs for a message about one: there is
 * one talk path. The turn itself never steers, so it refuses an open task: a
 * coder's messages steer that one before the turn (`steersOpenTask`).
 */
import { handler, sequencer, type DefinedMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { harnessModelSchema, type HarnessBlock, type HarnessModel } from "@flow-state-dev/core/harness";
import {
  isTerminalStatus,
  type Task,
  type TaskCollectionRef,
} from "@flow-state-dev/orchestration/tasks";
import {
  LINE_STEER_REFUSALS,
  tasksInSession,
  steerFromLine,
  type LineSteerRefusal,
} from "@flow-state-dev/orchestration/internal";
import { checkoutGitDirs, WORKTREES, worktreesCollection, type WorkspaceHost } from "@flow-state-dev/workspace";
import { existsSync } from "node:fs";
import { z } from "zod";
import { resolveOwnership, type HarnessSlot } from "./manager";
import { readRunRecord, runTopic, RUNS, runRecordCollection, type RunRecordState } from "./run-record";
import { restoreCheckout } from "./restore-checkout";
import { harnessUsageCollection, recordHarnessUsage } from "./harness-usage";
import { HARNESS_USAGE } from "./usage-keys";
import { acquireCheckout, checkoutLeaseFromState, releaseCheckout, runTaskBoardSegment } from "./workspace";

/** What the door takes: the line. A caller builds it without knowing the kind. */
export const sessionDoorInputSchema = z.object({ message: z.string() });

/** What the door did: steered the open task, or answered the line. */
export const sessionDoorOutputSchema = z.union([
  z.object({ steered: z.string() }),
  z.object({ reply: z.string().nullable(), taskId: z.string() }),
]);

/** What a talk turn takes: the text the coding session is resumed with. */
export const harnessTalkInputSchema = z.object({ message: z.string() });

/** What a talk turn answers: the coding session's reply, and the task it was about. */
export const harnessTalkOutputSchema = z.object({ reply: z.string().nullable(), taskId: z.string() });

/**
 * Why the door refused a line. The steer refusals (`steer-limit`, `finished`,
 * `not-supported`) read as they do on every door that takes a line.
 * `task-running` is a talk turn's alone: it was asked to talk about a task
 * still open, running or waiting, which it never steers.
 */
export type SessionDoorRefusalReason = "not-started" | "cannot-continue" | "task-running" | "before-run-settings" | LineSteerRefusal;

/** What a person reads for each refusal. */
const REFUSAL_TEXT: Record<SessionDoorRefusalReason, string> = {
  "not-started": "This task hasn't started here, so there's no session to write into.",
  "cannot-continue": "This run's harness confirmed no coding session, so it can't take a message once finished.",
  "task-running": "This task is still open, so there is no finished work to talk about yet. Steer the task instead, or send this again once it ends.",
  "before-run-settings":
    "This task ran before its coder was recorded with it, so its coding session can't be continued safely. File a new task to go on with the work.",
  ...LINE_STEER_REFUSALS,
};

/** The door refused. The request fails with this, so nothing reads as delivered. */
export class SessionDoorRefused extends Error {
  constructor(readonly reason: SessionDoorRefusalReason) {
    super(REFUSAL_TEXT[reason]);
    this.name = "SessionDoorRefused";
  }
}

/** The board a session's run may be on, as the host resolves it per request. */
export interface SessionDoorTaskBoard {
  /** The board's rows, as the managers that ran them read them. */
  readonly tasks: TaskCollectionRef;
  /**
   * The issue and mode a row's run is keyed by, or `undefined` for a row no
   * manager behind this door runs.
   */
  readonly runOf: (
    row: Task,
  ) =>
    | { issue: string; mode: string }
    | undefined
    | Promise<{ issue: string; mode: string } | undefined>;
}

// BP-034: a renamed option is refused by name, never ignored.
/** Refuse the option `taskBoard` replaced. */
export function refuseBoardOption(options: object, factory: string): void {
  if (Object.hasOwn(options, "board")) {
    throw new Error(`${factory}: \`board\` is now \`taskBoard\`: the task board the session's run is on.`); // retired-name-refusal
  }
}

/** How a host builds a talk turn: the door's options but the steer's. */
export interface HarnessTalkTurnOptions {
  /** Names the turn's blocks. Default `"harness-manager"`. */
  readonly name?: string;
  /**
   * The board the calling session's run is on, resolved per request from
   * server state (the session's own fields), never from the line.
   */
  readonly taskBoard: (ctx: BlockContext) => Promise<SessionDoorTaskBoard | undefined>;
  /** The harness, as the managers behind the door are given it: talk resumes the coding session with it. */
  readonly harness: HarnessSlot;
  /** Mixins the turn's blocks hold, for the board ledgers `taskBoard` resolves. */
  readonly uses?: readonly DefinedMixin[];
  /**
   * How long one talk run may take, in ms, which also sizes the hold on the
   * checkout it runs in. Default 10 minutes.
   */
  readonly talkTimeoutMs?: number;
  /**
   * The workspace host the finished run worked on, so a talk whose worktree
   * was removed since makes it again from the run's branch. Absent: such a
   * talk is refused, `cannot-continue`.
   */
  readonly workspaceOf?: (record: RunRecordState) => WorkspaceHost;
}

/** How a host builds the door. */
export interface HarnessSessionDoorOptions extends HarnessTalkTurnOptions {
  /**
   * Called after a steer that left the task waiting on it (it was running
   * nothing): start the turn the steer is owed. A Workforce host passes
   * `startOwedSteerTurn`, which resolves to whether it started one; the door
   * reads nothing from the result.
   */
  readonly onSteered?: (ctx: BlockContext, row: Task) => Promise<unknown>;
}

/** The newest of `rows`, by filing time, then attempts. */
function newest(rows: readonly Task[]): Task {
  return rows.reduce((last, task) =>
    task.createdAt > last.createdAt || (task.createdAt === last.createdAt && task.attempts > last.attempts) ? task : last,
  );
}

/**
 * The row a line in this session is about, in the chain of the task the
 * session ran (that task and its follow-ups, which run here one at a time),
 * as Workforce's door resolves it: the open row running here; else the
 * latest open one, a follow-up waiting to start; else, every one finished,
 * the latest that ran here, whose coding session talk resumes.
 */
export async function sessionTask(tasks: TaskCollectionRef, sessionId: string): Promise<Task | undefined> {
  const rows = await tasksInSession(tasks, sessionId);
  const linked = rows.filter((task) => task.run?.sessionId === sessionId);
  if (linked.length === 0) return undefined;
  const open = rows.filter((task) => !isTerminalStatus(task.status));
  const here = open.filter((task) => task.run?.sessionId === sessionId);
  return newest(here.length > 0 ? here : open.length > 0 ? open : linked);
}

/**
 * The run record of `task`'s run, as a session reads it: keyed by the board's
 * `runOf`, so the root and each of its follow-ups read the one run.
 */
export async function readSessionRunRecord(ctx: BlockContext, board: SessionDoorTaskBoard, task: Task): Promise<RunRecordState | undefined> {
  const identity = await board.runOf(task);
  if (identity === undefined) return undefined;
  const epic = runTaskBoardSegment(board.tasks.collectionId, board.tasks.session);
  return readRunRecord(ctx, runTopic(epic, identity.issue, identity.mode));
}

/** The default bound on one talk run. */
const DEFAULT_TALK_TIMEOUT_MS = 10 * 60_000;

/** What the talk's first step hands on: the prompt the harness resumes the coding session with. */
const talkPromptSchema = z.object({ prompt: z.string() });

/** The talk's per-request values: where it runs and what it resumes. */
const talkStateSchema = z.object({
  cwd: z.string().nullable().default(null),
  /** The repository the checkout is a worktree of, and its branch, from the run record: what its git dirs are found from. */
  repository: z.string().nullable().default(null),
  branch: z.string().nullable().default(null),
  resume: z.string().nullable().default(null),
  /** Whether the run worked in a temp folder: the talk is held to it too, as the run was. */
  folder: z.boolean().default(false),
  /** The model the finished run's first claim froze; `null` for none (the harness's own options). */
  model: harnessModelSchema.nullable().default(null),
  taskId: z.string().nullable().default(null),
  /** The hold on the checkout the talk runs in, released when it ends. */
  lockPath: z.string().nullable().default(null),
  leaseToken: z.string().nullable().default(null),
});

/**
 * The talk half of a coding run's door, as a block of its own: one
 * harness run resumes the coding session of this session's finished task with
 * the message, outside any attempt, and its final text is the reply. The task,
 * its output and its attempts don't change. The door runs it for a person's
 * line; a coder's `onMessageReceived` runs it as its turn for a message.
 *
 * Refuses, failing the request, when the session has no task
 * (`not-started`), when its task is still open (`task-running`: a message
 * never steers), and when the run confirmed no coding session
 * (`cannot-continue`).
 *
 * @returns A block taking `{ message }` and answering `{ reply, taskId }`.
 */
export function harnessTalkTurn(options: HarnessTalkTurnOptions) {
  refuseBoardOption(options, "harnessTalkTurn");
  const name = options.name ?? "harness-manager";
  const talkTimeoutMs = options.talkTimeoutMs ?? DEFAULT_TALK_TIMEOUT_MS;
  const { ownership } = resolveOwnership({ runTimeoutMs: talkTimeoutMs });

  // The talk's harness, fed from this turn's own state: the checkout the
  // finished run worked in and the session it confirmed. Outside any
  // attempt, so it records no session of its own.
  const talkHarness: HarnessBlock = options.harness({
    cwd: ({ sequencer }) => {
      const cwd = sequencer?.state.cwd;
      return typeof cwd === "string" ? cwd : "";
    },
    worktree: ({ sequencer }) => {
      const cwd = sequencer?.state.cwd;
      return typeof cwd === "string" ? cwd : "";
    },
    // The checkout's git dirs, from what the run recorded, never from the checkout itself.
    gitDirs: ({ sequencer }) => {
      const { cwd, repository, branch } = sequencer?.state ?? {};
      return typeof cwd === "string" && typeof repository === "string" && typeof branch === "string"
        ? checkoutGitDirs({ repository, checkout: cwd, branch })
        : [];
    },
    resume: ({ sequencer }) => {
      const resume = sequencer?.state.resume;
      return typeof resume === "string" ? resume : null;
    },
    // As the run was held: the session it resumes knows where the user's project is.
    access: ({ sequencer }) => (sequencer?.state.folder === true && talkHarness.enforcesAccess?.includes("contained") === true ? "contained" : undefined),
    // The run's frozen model, so a talk never runs another model on its session.
    model: ({ sequencer }) => (sequencer?.state.model as HarnessModel | null | undefined) ?? undefined,
    onSession: () => undefined,
    // A talk is one turn the person waits on: a line while it runs is its own talk.
    onSteerable: () => undefined,
    // The person talking is the principal, so the window lands in their row.
    onUsage: async (report, ctx) => {
      await recordHarnessUsage(ctx, report);
    },
  });

  const find = handler({
    name: `${name}-talk`,
    inputSchema: harnessTalkInputSchema,
    outputSchema: talkPromptSchema,
    sequencerStateSchema: talkStateSchema,
    // A talk reads the finished run and records its harness usage.
    resources: { [RUNS]: runRecordCollection, [HARNESS_USAGE]: harnessUsageCollection, [WORKTREES]: worktreesCollection },
    uses: options.uses,
    execute: async (input, ctx) => {
      const board = await options.taskBoard(ctx);
      const row = board === undefined ? undefined : await sessionTask(board.tasks, ctx.session.identity.id);
      if (board === undefined || row === undefined) throw new SessionDoorRefused("not-started");
      if (!isTerminalStatus(row.status)) throw new SessionDoorRefused("task-running");
      const record = await readSessionRunRecord(ctx, board, row);
      if (record?.sessionId == null || record.workspacePath == null) throw new SessionDoorRefused("cannot-continue");
      // The checkout is held for the talk, as for any run, so a follow-up
      // claimed meanwhile waits rather than resume the same session beside it.
      const lease = await acquireCheckout(record.workspacePath, `talk:${row.id}:${ctx.request.identity.id}`, ownership, Date.now, ctx.signal);
      await ctx.sequencer!.patchState({
        cwd: record.workspacePath,
        repository: record.repository,
        branch: record.branch,
        resume: record.sessionId,
        folder: record.frozenWorkIn === "temp-folder",
        model: record.frozenModel ?? null,
        taskId: row.id,
        lockPath: lease.lockPath,
        leaseToken: lease.token,
      });
      // Under the hold, so no removal lands between this and the run. The rescue below lets go.
      const host = options.workspaceOf?.(record);
      const there = host === undefined ? existsSync(record.workspacePath) : await restoreCheckout(ctx, host, record);
      if (!there) throw new SessionDoorRefused("cannot-continue");
      return { prompt: input.message };
    },
  });

  const reply = handler({
    name: `${name}-talk-reply`,
    inputSchema: z.unknown(),
    outputSchema: harnessTalkOutputSchema,
    sequencerStateSchema: talkStateSchema,
    execute: async (value, ctx) => {
      releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
      const handle = value as { finalMessage?: string | null };
      return { reply: handle.finalMessage ?? null, taskId: ctx.sequencer?.state.taskId ?? "" };
    },
  });

  return sequencer({ name: `${name}-talk`, inputSchema: harnessTalkInputSchema, stateSchema: talkStateSchema })
    .step(find)
    .step(talkHarness, { abortSignal: () => AbortSignal.timeout(talkTimeoutMs) })
    .step(reply)
    .rescue([
      {
        block: handler({
          name: `${name}-talk-release`,
          inputSchema: z.unknown(),
          outputSchema: z.unknown(),
          sequencerStateSchema: talkStateSchema,
          execute: (error: unknown, ctx) => {
            releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
            throw error;
          },
        }),
      },
    ]);
}

/** What the door's first step hands on: a steer done, or the line to talk with. */
const decidedSchema = z.union([z.object({ steered: z.string() }), z.object({ talk: z.string() })]);

/**
 * A coding run's door: declare it as the coding flow's action,
 * `actions: { message: harnessSessionDoor({ taskBoard, harness }) }`.
 *
 * @returns The action entry.
 */
export function harnessSessionDoor(options: HarnessSessionDoorOptions) {
  const name = options.name ?? "harness-manager";
  const talk = harnessTalkTurn(options);

  // An open task takes the line as a steer; a finished one hands it to the
  // talk turn, which reads the row again and refuses what changed meanwhile.
  const decide = handler({
    name: `${name}-session-door`,
    inputSchema: sessionDoorInputSchema,
    outputSchema: decidedSchema,
    uses: options.uses ?? [],
    execute: async (input, ctx: BlockContext) => {
      const board = await options.taskBoard(ctx);
      const row = board === undefined ? undefined : await sessionTask(board.tasks, ctx.session.identity.id);
      if (board === undefined || row === undefined) throw new SessionDoorRefused("not-started");
      if (isTerminalStatus(row.status)) return { talk: input.message };
      const refused = await steerFromLine(board.tasks, row.id, input.message, ctx);
      if (refused !== undefined) throw new SessionDoorRefused(refused);
      const after = board.tasks.get(row.id);
      // A line that answered the task's last open question owes it its turn too.
      if (after?.turnOwed === true) await options.onSteered?.(ctx, after);
      return { steered: row.id };
    },
  });

  const block = sequencer({ name: `${name}-session-door`, inputSchema: sessionDoorInputSchema })
    .step(decide)
    .stepIf(
      (decided: z.infer<typeof decidedSchema>) => "talk" in decided,
      (decided: z.infer<typeof decidedSchema>) => ({ message: (decided as { talk: string }).talk }),
      talk,
    )
    .step(
      handler({
        name: `${name}-session-door-reply`,
        inputSchema: z.unknown(),
        outputSchema: sessionDoorOutputSchema,
        execute: (value) => value as z.infer<typeof sessionDoorOutputSchema>,
      }),
    );

  return {
    block,
    inputSchema: sessionDoorInputSchema,
    userMessage: (input: { message: string }) => input.message,
    description:
      "Send a person's line into this coding run's session. While its task is open, the line steers it; " +
      "once the task has finished, the line is talk: the run's coding session answers it, and the task " +
      "doesn't change.",
  };
}
