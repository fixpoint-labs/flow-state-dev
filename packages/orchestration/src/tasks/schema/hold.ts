/**
 * What holds a task: one list of holds, `Task.holds`, whatever the task's
 * status. A `waiting` task has at least one open hold, and its holds say on
 * what; the status says whether it moves, the holds say why not.
 *
 * Three sources, discriminated on `source.kind`:
 *
 * - **`"suspension"`**: the mirror of a task run's parked `suspendForUser` stop.
 *   The claim gate's stop arm opens it in the write that drops the lease, and
 *   the write that admits the run's resume closes it. After a cancel it stays,
 *   with its address, until the `cancelled` resume it owes (`resumeOwed`) is
 *   paid. Answered through the engine's answer route.
 * - **`"task"`**: the task's own hold, a question or an `approval`, with
 *   nothing parked. It is open
 *   while no steer carries its id (`TaskSteer.answers`), so "answered" is never
 *   stored twice. Released by its first releaser: in this epic only an answer,
 *   a steer from the user carrying its id, or the board's "no answer came"
 *   steer at a deadline a host set. Or an **`external`** wait:
 *   `actor: "system"`, the running turn waiting on something outside the
 *   board, one `{ by: "event" }` releaser per thing it waits on. It is
 *   released the same way, by any steer that answers it (a person's line, a
 *   delivered message), and never by the Inbox, which lists only `"user"`
 *   holds.
 *
 * - **`"board"`**: a hold the board keeps for itself, `actor: "system"`,
 *   nothing for a person to answer, released by the board's own write that
 *   takes it off the row: `release` (filed held, until its filer releases it),
 *   `children` (work the task filed is still open; released by the last open
 *   child's ending, or by the task's next turn), and `suspended` (its own
 *   request is parked on a stop that isn't for a person; released when that
 *   request resumes).
 *
 * A suspension hold may name events that end it too (`source.closedBy`): a
 * delivery of one ends the parked stop unanswered, and the run reads what
 * ended it.
 *
 * Permanent: stored holds don't expire.
 *
 * Server-written only, through the collection's one hold write
 * (`../collection/holds`); no caller patch reaches it. `actor` and
 * `closedBy` are stored from the first write, so a later kind needs no
 * migration.
 */
import { z } from "zod";

/** The most characters of a hold's prompt a task keeps: a list of tasks stays small. */
export const MAX_QUESTION_PROMPT = 1_000;

/** Who a hold waits on: the Inbox lists `"user"` holds; an `external` wait is the `"system"`'s. */
const holdActorSchema = z.enum(["user", "system"]);

/**
 * What releases a task's own hold: an `answer` (a question or an approval), or an
 * `event` naming one thing an `external` wait waits on, by its `key`. Either
 * way the hold closes when a steer carries its id.
 */
const eventReleaserSchema = z.object({ by: z.literal("event"), event: z.string(), key: z.string() });
const releaserSchema = z.union([z.object({ by: z.literal("answer") }), eventReleaserSchema]);

const holdBase = {
  /** Unique on its task. A suspension hold's is its suspension's id; an own hold's is minted when it opens. */
  id: z.string(),
  actor: holdActorSchema,
  /** When it opened, epoch ms. */
  openedAt: z.number(),
  /** When it ends unanswered, epoch ms. **Absent** when no deadline is set: it waits until answered or cancelled. */
  due: z.number().optional(),
};

/** A task run's parked stop for a person, mirrored on its task. */
export const suspensionHoldSchema = z.object({
  ...holdBase,
  /**
   * The stop's address: the run's request and its suspension. The flow its
   * answer goes through is the one that owns the session the row's run link
   * names, read there.
   */
  source: z.object({
    kind: z.literal("suspension"),
    requestId: z.string(),
    suspensionId: z.string(),
    /**
     * The events outside the board that end the stop unanswered, as its call
     * named them (`suspendForUser`'s `closedBy`): a review of work on a pull
     * request names that pull request. A delivery of one ends the stop without
     * cancelling the task ({@link releaseUserStop}). **Absent** on a stop that
     * names none.
     */
    closedBy: z.array(eventReleaserSchema).optional(),
  }),
  ask: z.object({
    kind: z.enum(["approval", "review", "input"]),
    prompt: z.string(),
    title: z.string().optional(),
  }),
});

/** A question, an approval or an external wait: the task's own hold, with no run parked behind it. */
export const ownHoldSchema = z.object({
  ...holdBase,
  source: z.object({ kind: z.literal("task"), closedBy: z.array(releaserSchema) }),
  ask: z.object({
    /** `question` and `approval` wait on a person; `external` (`actor: "system"`) on something outside the board. */
    kind: z.enum(["question", "approval", "external"]),
    prompt: z.string(),
    title: z.string().optional(),
    /**
     * What an approval's No does, applied by the answer handler: `"cancel"`
     * cancels the task, the No and its note kept as the cancel's reason;
     * `"continue"` lets the work go on with "No." in its brief. Written on
     * every approval from its first write, `"cancel"` unless its asker said
     * otherwise. **Absent** on a question.
     */
    onReject: z.enum(["cancel", "continue"]).optional(),
  }),
  /**
   * Asked midway, by the turn holding the task's claim, rather than at
   * filing. Only a midway question may be answered by the filer's own tool;
   * every other own hold is the user's.
   */
  midway: z.literal(true).optional(),
});

/** What a board hold waits on: its filer's release, open children, or its own parked request. */
export const boardHoldKindSchema = z.enum(["release", "children", "suspended"]);

/** A hold the board keeps for itself: open while it is on the row, taken off by the write that releases it. */
export const boardHoldSchema = z.object({
  ...holdBase,
  /** `requestId`: on a `suspended` hold, the request whose stop it is. */
  source: z.object({ kind: z.literal("board"), requestId: z.string().optional() }),
  ask: z.object({ kind: boardHoldKindSchema, prompt: z.string() }),
});

/** One hold on a task. */
export const taskHoldSchema = z.union([suspensionHoldSchema, ownHoldSchema, boardHoldSchema]);

export type SuspensionHold = z.infer<typeof suspensionHoldSchema>;
export type OwnHold = z.infer<typeof ownHoldSchema>;
export type BoardHold = z.infer<typeof boardHoldSchema>;
export type BoardHoldKind = z.infer<typeof boardHoldKindSchema>;
export type TaskHold = z.infer<typeof taskHoldSchema>;

/** One thing an external wait waits on: what kind of event (`"pull-request"`), and which one (`key`). */
export interface ExternalWaitEvent {
  readonly event: string;
  readonly key: string;
}

/**
 * What the turn holding a task's claim waits on outside the board:
 * a line a screen can show (`prompt`), and the events that end the wait.
 */
export interface ExternalWait {
  readonly prompt: string;
  readonly title?: string;
  readonly events: readonly ExternalWaitEvent[];
}

/** What a filer or a worker asks: a question's words, or an `approval` with what its No does. */
export type QuestionInit = Readonly<
  Omit<OwnHold["ask"], "kind"> & {
    kind: Exclude<OwnHold["ask"]["kind"], "external">;
    /**
     * No deadline, whatever the host's `userDeadlineMs`: the hold waits until
     * the user answers it or the task is cancelled, so a deadline never releases
     * the task without them. Set by server code only; the task tools never pass it.
     */
    untimed?: true;
    /**
     * How long this hold waits, in milliseconds from its opening: the asker's
     * own, in place of the host's `userDeadlineMs`. **Absent** for the host's.
     */
    deadline?: number;
  }
>;
