/**
 * A conversation's coding board as a user view on the harness kit's
 * `harnesses` flow: each task-list row with its title and state (orchestration's
 * `taskView`), what holds it and where each answer goes, its harness, the model
 * its first claim refused, how its review ended, where its work landed, why it
 * failed, and its pull requests with their state as last seen. The records are
 * heard on the owner's change topic, so no screen polls a run session.
 *
 * It runs at user scope, so it reaches a conversation on any flow. The input
 * names the conversation; it selects among what the caller may read and never
 * admits. A task's harness is what its run reported, else what it froze, else
 * its worker's (`harnessOfWorker`). With a `taskId`, that row
 * also carries its answer (`detail`, cut as `getTask` cuts output), its
 * report (`runReport`) and what its latest finished run came back with
 * (`result`); no other row does, so the board stays bounded.
 */
import { defineView, handler } from "@flow-state-dev/core";
import { OBSERVED_PULL_REQUESTS, observedPullRequestsCollection } from "@flow-state-dev/core/harness";
import { requireRequestHost } from "@flow-state-dev/core/internal";
import type { AcrossSessionsCollection, BlockContext } from "@flow-state-dev/core/types";
import { inboxItems, taskView, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { listedTaskSchema, READ_OUTPUT_LIMIT, TASK_PHASE_INDEX, taskListEntriesOfBoard } from "@flow-state-dev/orchestration/internal";
import { isTerminalStatus, leaseLapsed, taskSpendSchema, type Task } from "@flow-state-dev/orchestration/tasks";
import { answerTextOf, type WorkerInstallation } from "@flow-state-dev/workforce";
import {
  boardTasksIn,
  conversationLedgerResources,
  readRosterEntries,
  rosterResources,
} from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { harnessOfWorker, isCheckedCodingTask, type CodingTaskInput } from "./coding-task-input";
import { landOnSchema, workDestinationOf, workInSchema, type WorkDestination } from "../work-destination";
import { claimedCodingTask } from "./coder-flow";
import type { ResolvedModes } from "./coder-modes";
import { RUNS, runRecordCollection } from "../run-record";
import { readTaskResult, TASK_RESULTS, taskResultAt, taskResultCollection, type TaskResult } from "../task-result";
import { commandCheckResultSchema } from "../command-check";
import { screenshotCaptureSchema } from "../screenshots";
import { CODER_FLOW } from "../coder-flow-name";
import { landedOf, landedWorkSchema } from "../landed-work";
import { pullRequestWait, SESSION_PULL_REQUESTS_PAGE, sessionPullRequestOf, type SessionPullRequest } from "../pull-request-wait";
import { keepReport, runReport, type RunReport } from "../run-report";

/** The conversation board's ledger id and its `updateTask` action, where a task's own questions are answered. */
const BOARD = "tasks";
const UPDATE_TASK_ACTION = "updateTask_tasks";

/** One task as the coding board answers it. */
const codingTaskSchema = listedTaskSchema.extend({
  /** What a screen shows for it: orchestration's `taskView` title, its title, else its goal, else its id. */
  title: z.string(),
  /** What holds it for the user, each with where its answer goes (the Inbox's hold). */
  asks: z.array(z.custom<InboxHold>((value) => typeof value === "object" && value !== null)),
  /** The harness it runs through: its run's, else its worker's `harness:` setting. `null` for a plain worker's task. */
  harness: z.string().nullable(),
  /** Why its first claim refused the model it carried, naming it, when the run took its harness's default instead; `null` otherwise. */
  modelRefused: z.string().nullable(),
  /**
   * Where it works and where its commits go: what its run froze, else what its claim would settle;
   * `pullRequest` is the open one it was filed to work on. `null` for a task that isn't coding, or in
   * an app that settles neither. Optional so a client reading a server from before it guards with `== null`.
   */
  destination: z
    .object({ workIn: workInSchema, landOn: landOnSchema.nullable(), pullRequest: z.number().nullable() })
    .nullable()
    .optional(),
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
  /**
   * Work it filed, at any depth, that a run holds now: the latest lease deadline among the filed
   * tasks that are `running` with a lease, and the note of the one of those that started last (a
   * start doesn't move with a heartbeat, so the note doesn't jump between runs). `null` when no
   * filed work holds a lease: none filed, or all of it queued, held or stuck. Read for every row,
   * whatever parks it (a `children` hold, or a steer that took that hold off while the work runs
   * on). A screen tells whether it still runs by the board's rule (`leaseLapsed`) at its own
   * `now`. Optional so a client reading a server from before it guards with `== null`.
   */
  filedWork: z.object({ leaseUntil: z.number(), statusNote: z.string().nullable() }).nullable().optional(),
  /** The flow its run's session runs on, where that run's own stream is read; `null` with no run, or once its session is gone. */
  runFlow: z.string().nullable(),
  /**
   * Only on the row the input's `taskId` names, `null` on every other: what it
   * came back with (a teammate's text, a coding run's `answer`), cut at the
   * length `getTask` cuts output at, keeping a run's report at its end
   * (`keepReport`), with `answerCut` set when it was.
   */
  detail: z.object({ answer: z.string().nullable(), answerCut: z.boolean() }).nullable(),
  /**
   * `detail`'s answer read as the run's report (`runReport`), on every read, so
   * a task stored before this field gets one too. `null` without an answer, or
   * when it has none of the report's headings.
   */
  report: z.custom<RunReport>((value) => typeof value === "object" && value !== null).nullable(),
  /**
   * Only on the task the input's `taskId` names, `null` on every other: what
   * its latest finished coding run came back with, whether the task is still
   * open (its pull request waits to merge) or over. The words are cut as
   * `detail` cuts them; `screenshots` are references to the user's kept
   * images, `null` once the task ended. `null` before a run finished. Optional
   * so a client reading a server from before it guards with `== null`.
   */
  result: z
    .object({
      answer: z.string().nullable(),
      answerCut: z.boolean(),
      report: z.custom<RunReport>((value) => typeof value === "object" && value !== null).nullable(),
      branch: z.string().nullable(),
      checks: z.array(commandCheckResultSchema).nullable(),
      screenshots: screenshotCaptureSchema.nullable(),
    })
    .nullable()
    .optional(),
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
type Destination = NonNullable<CodingBoardTask["destination"]> | null;

/**
 * The coding board view over `installation`'s roster and the conversation
 * ledger. `modes` are the coding flow's, which a task's frozen settings are
 * read under. `filled` are the harnesses' ids, the only one of which a
 * coding worker with no `harness:` setting runs through. Install it in the `harnesses` flow's `views` as
 * `codingBoard`. `destination` is the app's default for where a task works and lands.
 */
export function codingBoardView(installation: WorkerInstallation, modes: ResolvedModes, filled: readonly string[], destination?: WorkDestination) {
  return defineView({
    scope: "user",
    key: (task) => task.id,
    block: handler({
      name: "harness-manager-coding-board",
      inputSchema: codingBoardInputSchema,
      outputSchema: codingBoardSchema,
      resources: { ...rosterResources(installation), ...conversationLedgerResources, [RUNS]: runRecordCollection, [TASK_RESULTS]: taskResultCollection, [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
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
        // follow-up's chain's, which it continues), then its worker's.
        // Beside it, the model refusal its run froze, whatever reported the harness.
        const runOf = async (entry: (typeof listed)[number], task: Task): Promise<{ harness: string | null; modelRefused: string | null; destination: Destination }> => {
          const reported = entry.spend?.harness;
          let where: Destination = null;
          const stamped = isCheckedCodingTask(task);
          const worker = roster.find((entry) => entry.id === task.assignee && !entry.standard) ?? roster.find((entry) => entry.id === task.assignee);
          // A coding task, stamped or stored before the stamp, read as its claim reads it.
          if (stamped || worker?.flow === CODER_FLOW) {
            const board = { collectionId: BOARD, session: input.sessionId, lookup: (id: string) => full.get(id) };
            // A row its claim refuses runs on nothing frozen; the board falls back as for any other.
            const frozen = await claimedCodingTask(ctx, modes, board, task, (task.input ?? {}) as Record<string, unknown>, stamped).then(
              (read) => read.frozen?.settings,
              () => undefined,
            );
            const asked = (stamped ? (task.input ?? {}) : {}) as CodingTaskInput;
            const settled = frozen ?? workDestinationOf(asked, destination);
            where = settled.workIn == null ? null : { workIn: settled.workIn, landOn: settled.landOn ?? null, pullRequest: chainPullRequest(task, (id) => full.get(id)) };
            if (frozen !== undefined) {
              return { harness: typeof reported === "string" ? reported : frozen.harness, modelRefused: frozen.modelRefused ?? null, destination: where };
            }
          }
          if (typeof reported === "string") return { harness: reported, modelRefused: null, destination: where };
          if (worker === undefined || worker.flow !== CODER_FLOW) return { harness: null, modelRefused: null, destination: where };
          return { harness: harnessOfWorker(worker.settings, filled) ?? null, modelRefused: null, destination: where };
        };
        // What runs under each row, at any depth: one read of the owner's open tasks, walked up from each running one.
        const filedWork = workingUnder(await openTasks(ctx), Date.now());
        const runs = await Promise.all(listed.map((entry) => {
          const task = full.get(entry.id);
          return task === undefined ? { harness: null, modelRefused: null, destination: null } : runOf(entry, task);
        }));
        const named = input.taskId === undefined ? undefined : full.get(input.taskId);
        const result = named === undefined ? null : resultOf(await readTaskResult(ctx, taskResultAt(BOARD, input.sessionId, named)));
        return listed.map((entry, at) => {
          const task = full.get(entry.id);
          const { harness, modelRefused, destination } = runs[at]!;
          const output = (task?.output ?? {}) as Record<string, unknown>;
          const review = harness !== null && entry.status === "done" && (output.review === "accepted" || output.review === "deadline") ? output.review : null;
          const wait = task === undefined ? null : pullRequestWait(task);
          const held = asks.get(entry.id) ?? [];
          // One `taskView` of the row with its asks gives its title: the rule is not copied here. Its status is the row's.
          const seen = taskView({ ...entry, board: input.sessionId }, held);
          const detail = entry.id === input.taskId ? detailOf(task) : null;
          return {
            ...entry,
            title: seen.title,
            asks: held,
            harness,
            modelRefused,
            destination,
            review,
            landed: landedOf(output.landed) ?? null,
            error: (entry.status === "failed" || entry.status === "cancelled") && typeof task?.error === "string" ? task.error : null,
            pullRequests: wait === null ? [] : wait.pullRequests.map((pullRequest) => pullRequest.number),
            recordedPullRequests: (task?.run?.sessionId === undefined ? undefined : recorded.get(task.run.sessionId)) ?? [],
            runFlow: task?.run?.sessionId === undefined ? null : (flows.get(task.run.sessionId) ?? null),
            filedWork: filedWork.get(entry.id) ?? null,
            detail,
            report: entry.id === input.taskId ? runReport(detail?.answer) : null,
            result: entry.id === input.taskId ? result : null,
            requests: entry.id === input.taskId ? requestsOf(task) : null,
          };
        });
      },
    }),
  });
}

/**
 * The pull request `task`'s work goes to: the one it, or a task it follows up, was started on,
 * else one a task it follows up opened that hasn't merged or closed. `null` for none: it opens
 * its own. A follow-up's own input names neither, since it continues its chain's branch.
 */
function chainPullRequest(task: Task, lookup: (id: string) => Task | undefined): number | null {
  const seen = new Set<string>();
  let opened: number | null | undefined;
  for (let at: Task | undefined = task; at !== undefined && !seen.has(at.id); at = at.followUpOf === undefined ? undefined : lookup(at.followUpOf)) {
    seen.add(at.id);
    const named = isCheckedCodingTask(at) ? (at.input as CodingTaskInput | undefined)?.pullRequest : undefined;
    if (named != null) return named;
    const landed = at === task ? undefined : landedOf((at.output as Record<string, unknown> | null | undefined)?.landed);
    // The latest one settles it: an older one than a merged pull request is no more open.
    if (opened === undefined && landed?.kind === "pull-request") opened = landed.state === undefined ? landed.number : null;
  }
  return opened ?? null;
}

/**
 * The owner's open tasks on ledger {@link BOARD}, across every session's board: one paged read of
 * the ledger's `phase` index, as the view reads its other records. The open rows hold every run
 * and every ancestor that waits on one: a task with open filed work can't end.
 */
async function openTasks(ctx: BlockContext): Promise<Task[]> {
  const across = (ctx.resources.acrossSessions() as Record<string, AcrossSessionsCollection | undefined>)[BOARD];
  if (across === undefined) return [];
  const found: Task[] = [];
  let after: string | undefined;
  do {
    const page = await across.list({ where: { index: TASK_PHASE_INDEX, value: "open" }, ...(after !== undefined ? { after } : {}) });
    for (const entry of page.entries) found.push(entry.value as unknown as Task);
    after = page.next;
  } while (after !== undefined);
  return found;
}

/** A filed run under a task: when its lease runs to, when it started, and its note. */
type Working = { leaseUntil: number; startedAt: number; statusNote: string | null };

/**
 * For each task with filed work running under it, at any depth, what runs there: the latest
 * lease among those runs, and the note of the one that started last. Walked up `parent` from
 * each running task whose lease hasn't lapsed at `now` (the board's rule, `leaseLapsed`), through
 * `open`; a seen set guards the walk. A run that stopped renewing is stuck, not working: it lends
 * neither its lease nor its note.
 */
function workingUnder(open: readonly Task[], now: number): Map<string, { leaseUntil: number; statusNote: string | null }> {
  const byId = new Map(open.map((task) => [task.id, task]));
  const best = new Map<string, { leaseUntil: number; latest: Working }>();
  for (const task of open) {
    if (task.status !== "running" || task.leaseUntil == null || leaseLapsed(task, now)) continue;
    const run: Working = { leaseUntil: task.leaseUntil, startedAt: task.run?.startedAt ?? task.startedAt ?? 0, statusNote: task.statusNote ?? null };
    const seen = new Set<string>([task.id]);
    for (let parent = task.parent; parent !== undefined && !seen.has(parent); parent = byId.get(parent)?.parent) {
      seen.add(parent);
      const was = best.get(parent);
      best.set(parent, {
        leaseUntil: Math.max(was?.leaseUntil ?? 0, run.leaseUntil),
        latest: was === undefined || run.startedAt > was.latest.startedAt ? run : was.latest,
      });
    }
  }
  return new Map([...best].map(([id, { leaseUntil, latest }]) => [id, { leaseUntil, statusNote: latest.statusNote }]));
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

/**
 * An answer as a card draws it: whole up to `getTask`'s cut, and past it cut
 * there by `keepReport`, so a long answer's report survives the cut.
 */
function cardAnswer(answer: string): { answer: string; answerCut: boolean } {
  return answer.length <= READ_OUTPUT_LIMIT ? { answer, answerCut: false } : { answer: keepReport(answer, READ_OUTPUT_LIMIT), answerCut: true };
}

/** An open task's answer once it ended, cut as {@link cardAnswer} cuts it. */
function detailOf(task: Task | undefined): { answer: string | null; answerCut: boolean } {
  // Only an ended task's output is its answer: a retried one keeps its last attempt's output while it runs again.
  const answer = task !== undefined && isTerminalStatus(task.status) ? answerTextOf(task.output) : undefined;
  if (answer === undefined) return { answer: null, answerCut: false };
  return cardAnswer(answer);
}

/** A task's kept result as the opened task answers it, its words cut as {@link detailOf} cuts them. */
function resultOf(kept: TaskResult | undefined): NonNullable<CodingBoardTask["result"]> | null {
  if (kept === undefined) return null;
  const { answer, answerCut } = kept.answer === null ? { answer: null, answerCut: false } : cardAnswer(kept.answer);
  return { answer, answerCut, report: runReport(answer), branch: kept.branch, checks: kept.checks, screenshots: kept.screenshots };
}

/** The coding board view, as {@link codingBoardView} builds it. Import as a type in client code. */
export type CodingBoardView = ReturnType<typeof codingBoardView>;
