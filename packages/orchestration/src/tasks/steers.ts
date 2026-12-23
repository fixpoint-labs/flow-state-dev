/**
 * A task's steers: words sent into an open task, kept on the task.
 *
 * The pure decisions both backings share; the schema and the cap are the
 * leaf `schema/steer.ts`. A steer changes no status, no claim, and no attempt
 * count.
 */
import type { Task } from "./schema/task";
import { boardHoldOf, externalHoldOf, hasOpenHold, openOwnHolds, steerPlacesTaken, withoutBoardHolds, type QuestionAnswer } from "./collection/holds";
import { hasSteer, MAX_JOINED_STEER_CHARS, MAX_STEERS, type TaskSteer } from "./schema/steer";

/** What a sender hands the `steer` verb. */
export interface SteerInput {
  readonly message: string;
  readonly from: TaskSteer["from"];
  /** The user, when a person sent it. */
  readonly by?: string;
  /**
   * A key naming this steer, so the same steer sent twice (a replay, an
   * upgrade step run again) adds one. A fresh id when absent.
   */
  readonly key?: string;
  // FIX-2994.
  /**
   * Words of a stream a service sends in pieces (a message per finished check): they
   * join the task's last steer while no attempt has taken it and the same sender
   * wrote it, and take no place of their own.
   */
  readonly joins?: true;
}

/** One steer as a worker is shown it: the words, who sent them, and the question they answer when they answer one. */
export interface ShownSteer {
  readonly message: string;
  readonly from: TaskSteer["from"];
  /** The question or confirm this steer answers, as it was asked. Absent on an external wait's answer, which answers no question. */
  readonly question?: string;
  /** A `"service"` steer's sender: its words are quoted as theirs, never the person's. */
  readonly by?: string;
}

/** `steer` as a worker on `task` is shown it: with the prompt of the question it answers, read off the task's holds. */
export function shownSteer(task: Pick<Task, "holds">, steer: Pick<TaskSteer, "message" | "from" | "answers" | "by">): ShownSteer {
  const hold = steer.answers === undefined ? undefined : task.holds?.find((h) => h.id === steer.answers);
  // An external wait's prompt is the board's own line, not something a worker asked.
  const question = hold === undefined || hold.ask.kind === "external" ? undefined : hold.ask.prompt;
  return {
    message: steer.message,
    from: steer.from,
    ...(question !== undefined ? { question } : {}),
    ...(steer.from === "service" && steer.by !== undefined ? { by: steer.by } : {}),
  };
}

/** The steers on `task` no request of its current attempt has taken. Rule 6 settles only when this is empty. */
export function untakenSteers(task: Pick<Task, "steers" | "attempts">): TaskSteer[] {
  return (task.steers ?? []).filter((steer) => steer.takenBy !== task.attempts);
}

/**
 * Whether request `requestId` took `steer` on `task`'s current attempt: its
 * recorded `takenFor`. A steer that records no request was taken by none.
 */
export function takenByRequest(
  task: Pick<Task, "attempts">,
  steer: Pick<TaskSteer, "takenBy" | "takenFor">,
  requestId: string
): boolean {
  return steer.takenBy === task.attempts && steer.takenFor === requestId;
}

/**
 * `task` with the steers request `requestId` took on its current attempt
 * untaken again: what a stopped request gives back (`untakeSteersOf`).
 * `task` itself when it took none.
 */
export function untakenBy<T extends Pick<Task, "steers" | "attempts">>(task: T, requestId: string): T {
  const steers = task.steers ?? [];
  const took = (steer: TaskSteer) => takenByRequest(task, steer, requestId);
  if (!steers.some(took)) return task;
  return {
    ...task,
    steers: steers.map((steer) => {
      if (!took(steer)) return steer;
      const { takenBy: _by, takenIn: _in, takenFor: _for, ...rest } = steer;
      return rest;
    }),
  };
}

/** The steers `task`'s current attempt took in the read named `takenIn`. */
export function steersTakenIn(task: Pick<Task, "steers" | "attempts">, takenIn: string): TaskSteer[] {
  return (task.steers ?? []).filter((steer) => steer.takenBy === task.attempts && steer.takenIn === takenIn);
}

/**
 * What a `steer` writes on `task`, decided inside the write: the patch, or
 * `"unchanged"` for a key already kept, or `"limit"` past {@link MAX_STEERS}.
 * Each open question keeps its answer's place under the cap, so a
 * own hold is always answerable: an ordinary steer is refused once the
 * steers and the open questions reach it.
 * A task waiting on work it filed (its `children` hold) is queued for the
 * steer instead: a turn is owed for it.
 * A waiting task's open external wait is answered by the steer, as
 * a line answers it: the steer wakes the wait and the same attempt is owed its
 * turn, in this write. Its answer has its place kept, so the cap never refuses it.
 * One sent to join ({@link SteerInput.joins}) adds to the task's last steer while it
 * can: a place per check of a CI run would use up the cap, after which the task can't
 * wait on its pull request again.
 */
export function steerWrite(
  task: Task,
  input: SteerInput,
  id: string,
  at: number
): { patch: Partial<Task> } | "unchanged" | "limit" {
  const steers = task.steers ?? [];
  if (input.key !== undefined && hasSteer(steers, input.key)) return "unchanged";
  const wait = task.status === "waiting" ? externalHoldOf(task) : undefined;
  const children = boardHoldOf(task, "children") !== undefined;
  const last = steers.at(-1);
  if (wait === undefined && !children && input.joins === true && last?.from === input.from && last.by === input.by && last.takenBy === undefined) {
    const message = `${last.message}\n\n${input.message}`;
    if (message.length <= MAX_JOINED_STEER_CHARS) {
      return { patch: { steers: [...steers.slice(0, -1), { ...last, message, joined: [...(last.joined ?? []), input.key ?? id] }] } };
    }
  }
  if (wait === undefined && steerPlacesTaken(task) >= MAX_STEERS) return "limit";
  const steer: TaskSteer = {
    id: input.key ?? id,
    message: input.message,
    from: input.from,
    ...(input.by !== undefined ? { by: input.by } : {}),
    at,
    ...(wait !== undefined ? { answers: wait.id } : {}),
  };
  const next = { ...task, steers: [...steers, steer] };
  // The steer takes the place of what the turn was parked on: open children, or the wait it answers.
  const holds = children ? withoutBoardHolds(task.holds, ["children"]) : task.holds;
  if (!children && wait === undefined) return { patch: { steers: next.steers } };
  // The turn owed for it is marked on the row, so the claim can take it when no wake does.
  const owed = task.status === "waiting" && !hasOpenHold({ ...next, holds }) ? { status: "queued" as const, turnOwed: true as const } : {};
  return { patch: { steers: next.steers, ...(children ? { holds } : {}), ...owed } };
}

/**
 * The steers after `takenBy` attempt took every untaken one in the read named
 * `takenIn`, by request `requestId` (`takenFor`), or `undefined` when none
 * was untaken. One this attempt already took is left, so the same read after
 * a crash still finds it.
 */
export function takeSteersPatch(task: Task, takenIn: string, requestId: string): Partial<Task> | undefined {
  // A held row's steers, and the answers that released it (`turnOwed`), are
  // the next turn's: the turn that asked takes none of them.
  if (hasOpenHold(task) || task.turnOwed === true) return undefined;
  const steers = task.steers ?? [];
  if (!steers.some((steer) => steer.takenBy !== task.attempts)) return undefined;
  return {
    steers: steers.map((steer) =>
      steer.takenBy === task.attempts ? steer : { ...steer, takenBy: task.attempts, takenIn, takenFor: requestId }
    ),
  };
}

/**
 * The steers as the claim that starts `attempt` leaves them: every one taken
 * by it, for its brief. `undefined` on a row with none.
 */
export function steersForAttempt(steers: Task["steers"], attempt: number): Task["steers"] {
  if (steers === undefined || steers.length === 0) return steers;
  return steers.map(({ takenIn: _read, takenFor: _for, ...steer }) => ({ ...steer, takenBy: attempt }));
}

/** Why a person's line couldn't steer its task: the limit, the task finished first, or a board that keeps no steer. */
export type LineSteerRefusal = "steer-limit" | "finished" | "not-supported";

/**
 * What a person reads for each refusal, the same words on every door that
 * takes a line typed in a task's session.
 */
export const LINE_STEER_REFUSALS: Readonly<Record<LineSteerRefusal, string>> = {
  "steer-limit": "This task has taken as many messages as it can. Cancel it and file it again, or file a follow-up once it ends.",
  finished: "The task finished before your message reached it. Send it again to talk about it.",
  "not-supported": "This task's board takes no message.",
};

/**
 * The board a line steers: its `steer` verb, which a board that keeps no
 * steers lacks, and its row as stored with the answer a question takes,
 * which a board that keeps no questions lacks.
 */
interface LineSteerLedger {
  readonly steer?: (id: string, input: SteerInput) => Promise<{ outcome: string; reason?: string } | undefined | void>;
  readonly answer?: (id: string, answer: QuestionAnswer) => Promise<{ outcome: string; reason?: string } | undefined | void>;
  readonly get?: (id: string) => Pick<Task, "status" | "holds" | "steers"> | undefined;
  readonly getCommitted?: (id: string) => Promise<Pick<Task, "status" | "holds" | "steers"> | undefined>;
}

/**
 * The oldest open hold on `taskId` a line answers, as stored: a question, or
 * an external wait, which any line ends. Never a confirm, which a
 * typed line can't answer. `null` when the line keyed `key` is on the task
 * already (a replayed request): it is kept, and answers nothing more.
 */
async function oldestOpenQuestion(ledger: LineSteerLedger, taskId: string, key: string): Promise<string | null | undefined> {
  const row = ledger.getCommitted !== undefined ? await ledger.getCommitted(taskId) : ledger.get?.(taskId);
  if (row === undefined) return undefined;
  if ((row.steers ?? []).some((steer) => steer.id === key)) return null;
  return openOwnHolds(row).find((hold) => hold.ask.kind === "question" || hold.ask.kind === "external")?.id;
}

/** The request a line arrived on: its verified user and its id, never its input. */
interface LineRequest {
  readonly user?: { readonly identity?: { readonly userId?: string } };
  readonly request: { readonly identity: { readonly id: string } };
}

/**
 * Write a person's line, typed in an open task's session, as a steer on
 * `taskId`: from the user the request was verified as, keyed by the request
 * so a replayed request adds nothing.
 *
 * The one home for what a line answers: while the task holds open
 * questions, the line is the answer to the oldest, through the board's one
 * hold write, and the others stay open. An open external wait is
 * answered the same way: the line wakes it. Never a confirm: a typed line is no
 * yes or no, so a confirm is answered in the Inbox or by `updateTask`. The
 * server picks the question, never a client.
 *
 * @returns `undefined` once the steer is kept (or was already), else why not.
 */
export async function steerFromLine(
  ledger: LineSteerLedger,
  taskId: string,
  message: string,
  ctx: LineRequest
): Promise<LineSteerRefusal | undefined> {
  const by = ctx.user?.identity?.userId;
  if (ledger.answer !== undefined) {
    // Read again once if another answer took the oldest between the read and the write.
    for (let tries = 0; tries < 2; tries += 1) {
      const question = await oldestOpenQuestion(ledger, taskId, `line:${ctx.request.identity.id}`);
      if (question === null) return undefined;
      if (question === undefined) break;
      const answered = await ledger.answer(taskId, {
        questionId: question,
        message,
        from: "user",
        ...(by !== undefined ? { by } : {}),
        key: `line:${ctx.request.identity.id}`,
      });
      if (answered == null || answered.outcome !== "declined") return undefined;
      if (answered.reason !== "answered") return "finished";
    }
  }
  if (ledger.steer === undefined) return "not-supported";
  const outcome = await ledger.steer(taskId, {
    message,
    from: "user",
    ...(by !== undefined ? { by } : {}),
    key: `line:${ctx.request.identity.id}`,
  });
  if (outcome == null || outcome.outcome !== "declined") return undefined;
  return outcome.reason === "steer-limit" ? "steer-limit" : "finished";
}
