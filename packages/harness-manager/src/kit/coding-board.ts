// FIX-2725 D2.
/**
 * A conversation's coding board as a user view on the harness kit's own
 * `harnesses` flow: the board's task-list rows, each with its title and the
 * state the user sees it in (orchestration's `taskView`, read with its asks),
 * what holds it for the user and where each answer goes, the harness it runs through, the model
 * its first claim refused (when it ran its harness's default instead), how its
 * review ended, where its work landed, why it failed, the numbers of the
 * pull requests it waits on, and the pull requests its run session's record
 * holds, each with its link and its state as last seen. The records are read
 * across the user's sessions too, one run session a query, and heard on the
 * owner's change topic for them: a merge a run's follow writes later reaches
 * the screen with the board, so no screen reads or polls a run session's record.
 *
 * It runs at user scope, so it reaches a conversation on any flow, an app's
 * own agent flow included: the conversation's board is read across the user's
 * sessions, narrowed to that one in the store's query, and the session reads
 * are the request host's, which answer only the caller's own sessions. The
 * input names the conversation; it selects among what the caller may read and
 * never admits. The read is heard on the owner's change topic, so a task
 * filed later is heard, on an empty board too.
 *
 * No action runs here. A task's harness is what its run reported, else what
 * its run froze (a follow-up's chain's), else what the server filled on it,
 * else its worker's `harness:` setting from the roster. Review, landing and error come
 * from the row, read on the server and cut to those fields. With a `taskId`
 * in the input, the row it names also carries its answer (`detail`), cut as
 * `getTask` cuts output: the read an open task's popup makes. No other row,
 * and no read without one, carries an answer, so the board stays bounded.
 * That task's answer is also read as the run's report (`report`, by
 * `runReport`), so a card draws it without parsing.
 */
import { defineView, handler } from "@flow-state-dev/core";
import { OBSERVED_PULL_REQUESTS, observedPullRequestsCollection } from "@flow-state-dev/core/harness";
import { requireRequestHost } from "@flow-state-dev/core/internal";
import type { AcrossSessionsCollection } from "@flow-state-dev/core/types";
import { inboxItems, taskView, type InboxHold, type TaskViewStatus } from "@flow-state-dev/orchestration/inbox";
import { listedTaskSchema, readable, taskListEntriesOfBoard } from "@flow-state-dev/orchestration/internal";
import { isTerminalStatus, taskSpendSchema, type Task } from "@flow-state-dev/orchestration/tasks";
import { answerTextOf, type WorkerInstallation } from "@flow-state-dev/workforce";
import {
  boardTasksIn,
  conversationLedgerResources,
  readRosterEntries,
  rosterResources,
} from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { isCheckedCodingTask } from "./coding-task-input";
import { claimedCodingTask } from "./coder-flow";
import type { ResolvedModes } from "./coder-modes";
import { RUNS, runRecordCollection } from "../run-record";
import { CODER_FLOW } from "../coder-flow-name";
import { landedOf, landedWorkSchema } from "../landed-work";
import { pullRequestWait, SESSION_PULL_REQUESTS_PAGE, sessionPullRequestOf, type SessionPullRequest } from "../pull-request-wait";
import { runReport, type RunReport } from "../run-report";

/** The conversation board's ledger id and its `updateTask` action, where a task's own questions are answered. */
const BOARD = "tasks";
const UPDATE_TASK_ACTION = "updateTask_tasks";

/**
 * Every `TaskViewStatus`. `satisfies` holds this list to orchestration's; the
 * handler's return holds orchestration's to this list, since it writes a
 * `taskView` state into the row.
 */
const TASK_VIEW_STATES = ["queued", "held", "running", "waiting", "failed", "done", "cancelled"] as const satisfies readonly TaskViewStatus[];

/** One task as the coding board answers it. */
const codingTaskSchema = listedTaskSchema.extend({
  /** What a screen shows for it: orchestration's `taskView` title, its title, else its goal, else its id. */
  title: z.string(),
  /** What the user sees it as: orchestration's `taskView` state of the row, read with its `asks`. */
  state: z.enum(TASK_VIEW_STATES),
  /** What holds it for the user, each with where its answer goes (the Inbox's hold). */
  asks: z.array(z.custom<InboxHold>((value) => typeof value === "object" && value !== null)),
  /** The harness it runs through: its run's, else its worker's `harness:` setting. `null` for a plain worker's task. */
  harness: z.string().nullable(),
  // FIX-2878.
  /** Why its first claim refused the model it carried, naming it, when the run took its harness's default instead; `null` otherwise. */
  modelRefused: z.string().nullable(),
  /** How a coding run's review ended: `accepted`, `deadline` (nobody answered); `null` when none was asked or it isn't done. */
  review: z.enum(["accepted", "deadline"]).nullable(),
  /** Where an accepted run's work went, once it landed. */
  landed: landedWorkSchema.nullable(),
  /** Why its last attempt failed, or the reason it was cancelled with; `null` otherwise. */
  error: z.string().nullable(),
  /** The numbers of the pull requests it waits on to merge or close; their links are the recorded work view's. */
  pullRequests: z.array(z.number().nullable()),
  /**
   * The pull requests its run session's record holds (`observed-pull-requests`),
   * every request's, each with its link, title and state as last seen: what
   * `readSessionPullRequests` reads of that session, at most 200. Empty with
   * no run, or a run session that records none. Optional so a client reading
   * a server from before it guards with `?? []`.
   */
  recordedPullRequests: z.array(z.custom<SessionPullRequest>((value) => typeof value === "object" && value !== null)).optional(),
  /** The flow its run's session runs on, where that run's own stream is read; `null` with no run, or once its session is gone. */
  runFlow: z.string().nullable(),
  /**
   * Only on the row the input's `taskId` names, `null` on every other: what it
   * came back with (a teammate's text, a coding run's `answer`), cut as
   * `getTask` cuts output, with `answerCut` set when it was.
   */
  detail: z.object({ answer: z.string().nullable(), answerCut: z.boolean() }).nullable(),
  // FIX-3019.
  /**
   * `detail`'s answer read as the run's report (`runReport`), on every read, so
   * a task stored before this field gets one too. `null` without an answer, or
   * when it has none of the report's headings.
   */
  report: z.custom<RunReport>((value) => typeof value === "object" && value !== null).nullable(),
  // FIX-3019.
  /**
   * Only on the task the input's `taskId` names, `null` on every other: the
   * requests its runs were admitted under, every attempt's, once each (its
   * spend's, and its current run's), so a screen shows only the task's own
   * items of a run session that later tasks share. Optional so a client
   * reading a server from before it guards with `== null`.
   */
  requests: z.array(z.string()).nullable().optional(),
});

const codingBoardSchema = z.array(codingTaskSchema);
/** With `taskId`, every row still comes back, with `detail` filled only on the one it names: an open task's read. */
const codingBoardInputSchema = z.object({ sessionId: z.string().min(1), taskId: z.string().min(1).optional() });

/** One task of the coding board. */
export type CodingBoardTask = z.infer<typeof codingTaskSchema>;

/**
 * The coding board view over `installation`'s roster and the conversation
 * ledger. `modes` are the coding flow's, which a task's frozen settings are
 * read under. `defaultHarness` is what a coding worker with no `harness:`
 * setting runs through. Install it in the `harnesses` flow's `views` as
 * `codingBoard`.
 */
export function codingBoardView(installation: WorkerInstallation, modes: ResolvedModes, defaultHarness?: string) {
  return defineView({
    scope: "user",
    key: (task) => task.id,
    block: handler({
      name: "harness-manager-coding-board",
      inputSchema: codingBoardInputSchema,
      outputSchema: codingBoardSchema,
      resources: { ...rosterResources(installation), ...conversationLedgerResources, [RUNS]: runRecordCollection, [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
      execute: async (input, ctx) => {
        const sessions = requireRequestHost(ctx).sessions;
        if (sessions === undefined) throw new Error("This host can't read your sessions, so the coding board can't answer here.");
        const conversation = await sessions.read(input.sessionId);
        // Not the caller's, or gone: the read is heard on the caller's own user
        // topic, where a session made again under this id publishes.
        if (conversation === undefined) return [];
        // That conversation's board alone, read across the user's sessions and
        // heard on the owner's change topic, so a task filed later is heard too.
        const filed = await boardTasksIn(ctx, BOARD, input.sessionId);
        const listed = taskListEntriesOfBoard(filed);
        const full = new Map(filed.map((task: Task) => [task.id, task]));
        // Where an answer goes: the conversation's flow, and each run session's, read by identity alone.
        const flows = new Map<string, string | null>([[input.sessionId, conversation.flowId ?? conversation.flowKind]]);
        const recordSessions = [...new Set([...full.values()].flatMap((task) => (task.run?.sessionId === undefined ? [] : [task.run.sessionId])))];
        const runSessions = recordSessions.filter((id) => !flows.has(id));
        const reads = await Promise.all(runSessions.map((id) => sessions.read(id)));
        runSessions.forEach((id, at) => flows.set(id, reads[at] === undefined ? null : (reads[at]!.flowId ?? reads[at]!.flowKind)));
        // Each run session's pull-request record, read once however many tasks ran in it.
        const records = (ctx.resources.acrossSessions() as Record<string, AcrossSessionsCollection | undefined>)[OBSERVED_PULL_REQUESTS];
        const recorded = new Map(await Promise.all(recordSessions.map(async (id) => [id, records === undefined ? [] : await recordedIn(records, id)] as const)));
        const asks = new Map(
          inboxItems({
            rows: [...full.values()].map((task) => ({
              ...task,
              board: input.sessionId,
              holder: { sessionId: input.sessionId, action: UPDATE_TASK_ACTION },
            })),
            suspensions: [],
            flowOf: (id) => flows.get(id),
          }).flatMap((item) => (item.task === null ? [] : [[item.task.taskId, [...item.holds]] as const])),
        );
        const roster = await readRosterEntries(ctx, installation);
        // The harness its runs reported, as the list folds the stored spend into the entry's view of it;
        // a task no run reported on yet shows the harness its run froze, read as the claim reads it (a
        // follow-up's chain's, which it continues), then the harness the server filled on it, which its
        // first claim runs (FIX-2878), and only one that carries none takes its worker's setting.
        // Beside it, the model refusal its run froze (FIX-2878), whatever reported the harness.
        const runOf = async (entry: (typeof listed)[number], task: Task): Promise<{ harness: string | null; modelRefused: string | null }> => {
          const reported = entry.spend?.harness;
          const stamped = isCheckedCodingTask(task);
          const worker = roster.find((entry) => entry.id === task.assignee && !entry.standard) ?? roster.find((entry) => entry.id === task.assignee);
          // A coding task, stamped or stored before the stamp, read as its claim reads it.
          if (stamped || worker?.flow === CODER_FLOW) {
            const board = { collectionId: BOARD, session: input.sessionId, lookup: (id: string) => full.get(id) };
            // A row its claim refuses runs on nothing frozen; the board falls back as for any other.
            const frozen = await claimedCodingTask(ctx, modes, board, task, (task.input ?? {}) as Record<string, unknown>, stamped).then(
              (read) => read.frozen,
              () => undefined,
            );
            if (frozen !== undefined) return { harness: typeof reported === "string" ? reported : frozen.harness, modelRefused: frozen.modelRefused ?? null };
          }
          if (typeof reported === "string") return { harness: reported, modelRefused: null };
          const filled = (task.input as { harness?: unknown } | undefined)?.harness;
          if (stamped && typeof filled === "string") return { harness: filled, modelRefused: null };
          if (worker === undefined || worker.flow !== CODER_FLOW) return { harness: null, modelRefused: null };
          const setting = worker.settings.harness;
          return { harness: typeof setting === "string" ? setting : (defaultHarness ?? null), modelRefused: null };
        };
        const runs = await Promise.all(listed.map((entry) => {
          const task = full.get(entry.id);
          return task === undefined ? { harness: null, modelRefused: null } : runOf(entry, task);
        }));
        return listed.map((entry, at) => {
          const task = full.get(entry.id);
          const { harness, modelRefused } = runs[at]!;
          const output = (task?.output ?? {}) as Record<string, unknown>;
          const review = harness !== null && entry.status === "completed" && (output.review === "accepted" || output.review === "deadline") ? output.review : null;
          const wait = task === undefined ? null : pullRequestWait(task);
          const held = asks.get(entry.id) ?? [];
          // One `taskView` of the row with its asks gives both its title and its state: neither rule is copied here.
          const seen = taskView({ ...entry, board: input.sessionId }, held);
          const detail = entry.id === input.taskId ? detailOf(task) : null;
          return {
            ...entry,
            title: seen.title,
            state: seen.state,
            asks: held,
            harness,
            modelRefused,
            review,
            landed: landedOf(output.landed) ?? null,
            error: (entry.status === "errored" || entry.status === "cancelled") && typeof task?.error === "string" ? task.error : null,
            pullRequests: wait === null ? [] : wait.pullRequests.map((pullRequest) => pullRequest.number),
            recordedPullRequests: (task?.run?.sessionId === undefined ? undefined : recorded.get(task.run.sessionId)) ?? [],
            runFlow: task?.run?.sessionId === undefined ? null : (flows.get(task.run.sessionId) ?? null),
            detail,
            report: entry.id === input.taskId ? runReport(detail?.answer) : null,
            requests: entry.id === input.taskId ? requestsOf(task) : null,
          };
        });
      },
    }),
  });
}

/**
 * Session `session`'s pull-request record as a line draws each row, at most
 * {@link SESSION_PULL_REQUESTS_PAGE}: narrowed to that session in the store's
 * query. A session the caller can't reach answers none.
 */
async function recordedIn(records: AcrossSessionsCollection, session: string): Promise<SessionPullRequest[]> {
  const found: SessionPullRequest[] = [];
  let after: string | undefined;
  do {
    const page = await records.list({ where: { session }, ...(after !== undefined ? { after } : {}) });
    for (const entry of page.entries) {
      const pullRequest = sessionPullRequestOf(entry.value);
      if (pullRequest !== undefined) found.push(pullRequest);
    }
    after = page.next;
  } while (after !== undefined && found.length < SESSION_PULL_REQUESTS_PAGE);
  return found.slice(0, SESSION_PULL_REQUESTS_PAGE);
}

/** The requests `task`'s runs were admitted under: its spend's, deduped, then its current run's when the spend has none of it yet. */
function requestsOf(task: Task | undefined): string[] {
  // A spend that doesn't parse names no requests: the current run's still does.
  const spent = taskSpendSchema.safeParse(task?.spend ?? {});
  const ids = spent.success ? spent.data.requests.map((entry) => entry.requestId) : [];
  const current = task?.run?.requestId;
  return [...new Set(current === undefined ? ids : [...ids, current])];
}

/** An open task's answer once it ended, cut by `getTask`'s own cut so the two never differ. */
function detailOf(task: Task | undefined): { answer: string | null; answerCut: boolean } {
  // Only an ended task's output is its answer: a retried one keeps its last attempt's output while it runs again.
  const answer = task !== undefined && isTerminalStatus(task.status) ? answerTextOf(task.output) : undefined;
  if (answer === undefined) return { answer: null, answerCut: false };
  const { value, cut } = readable(answer);
  return { answer: value as string, answerCut: cut };
}

/** The coding board view, as {@link codingBoardView} builds it. Import as a type in client code. */
export type CodingBoardView = ReturnType<typeof codingBoardView>;
