/**
 * The one delivery of a delegated row's ending (the convergence
 * point): run by every writer of such an ending, whoever it is (the claim
 * gate in a task session, a refused hand-over, the settle of a row whose
 * worker died too often, a cancel), because every ending passes through a
 * backing's transition and the backing runs it there.
 *
 * Around the ending's write:
 *
 * 1. **Before**, the wake (`RequestHost.wakes`): a debt's due time in the
 *    filer's session, naming the board's pass entry. Written first, so a crash
 *    between the two leaves a wake that pays nothing, never a debt with none.
 * 2. **The write** marks what is owed (`./task-notice`'s `recordEnding`, and
 *    `Task.resumeOwed` for a waited-on row).
 * 3. **After**, the fast path: the notice goes to the filer's notice entry at
 *    once, naming the dependents the ending cancelled; a waited-on row's
 *    ending, or a retry, runs the filer's pass, which resumes the turn or
 *    starts the next attempt. A send that fails or can't be addressed from
 *    here leaves the debt to the wake. Only the filer's delivery clears it.
 *
 * A filer whose session is gone can never be told: its notice is settled
 * undeliverable, recorded on the row, and handed to the board's
 * `onUndeliverable`. Nothing here fails the write that already committed.
 */
import { requestHostOf, dispatchThroughSeam, onRequestEnded, REQUEST_END_SEAM } from "@flow-state-dev/core/internal";
import type { BlockContext, DispatchOutcome, SessionTarget } from "@flow-state-dev/core/types";
import type { Task } from "../schema/task";
import type { OwnHold } from "../schema/hold";
import { openOwnHolds } from "../collection/holds";
import { clearNotice, NOTICE_DUE_MS, owedNotices, UNDELIVERABLE_PREFIX, type TaskNotice } from "./task-notice";

/** The internal entry a notice arrives on in the filer's session, unless a board names another. Pinned. */
export const TASK_SETTLED_ENTRY = "onTaskSettled";

/** Where a notice goes from the running request: a session target, and its flow when not the sender's own. */
export interface NoticeAddress {
  readonly session: SessionTarget;
  readonly flowKind?: string;
}

/**
 * How a board that hands rows out delivers its endings, declared on
 * its ledger (`defineTaskCollection({ delivery })`). A board built with a task
 * dispatcher marks its ledger with the defaults ({@link markDelegating}).
 */
export interface DeclaredDelivery {
  /**
   * The internal entry a wake runs in the filer's session: the board's pass,
   * which pays what is owed and clears the wake. Default
   * {@link TASK_SETTLED_ENTRY}, which pays on an empty input.
   */
  readonly passEntry?: string;
  /** The entry a row's notice arrives on. Default {@link TASK_SETTLED_ENTRY}. */
  readonly noticeEntry?: (row: Task) => string;
  /**
   * How the running request reaches the filer's session, or `undefined` when
   * it can't (the wake delivers instead). Default: the filer's session by id,
   * on the running flow.
   */
  readonly address?: (ctx: BlockContext, filerSessionId: string) => NoticeAddress | undefined;
  /** A notice settled undeliverable: its filer's session is gone. */
  readonly onUndeliverable?: (ctx: BlockContext, row: Task, notice: TaskNotice, detail: string) => Promise<void>;
  /**
   * A task on this ledger asked its filer questions midway: told with the row's open midway
   * questions, from the asking request. Not the notice pipeline (no marker, no wake). Must be
   * idempotent per hold, since a replayed turn asks again. Runs inline after the lease is dropped;
   * a throw is logged, never fails the question.
   */
  readonly onMidwayQuestion?: (ctx: BlockContext, row: Task, questions: readonly OwnHold[]) => Promise<void>;
  /**
   * `false`: an ending owes its filer no notice, only the resume of a request
   * parked on it. A plan board's ledger: its drain waits on every
   * row, so nobody else is told how one ended. Default: every ending owes one.
   */
  readonly notices?: false;
}

/** The record of a notice settled undeliverable: when, and why. */
export function undeliverableRecord(notice: Pick<TaskNotice, "attempt" | "ending">, detail: string, at: number): Record<string, unknown> {
  return { [`${UNDELIVERABLE_PREFIX}${notice.attempt}:${notice.ending}`]: { at, detail } };
}

/**
 * Who filed a row: `Task.filer`'s session. The one rule a cascade's notice
 * suppression and a notice's naming both use.
 */
export function taskFiler(row: Task): string | undefined {
  return row.filer?.sessionId;
}

/** What a backing runs around an ending's write, bound to the running request. */
export interface DeliveryHooks {
  /**
   * Tell the filer of `row` its open midway questions, through the ledger's
   * {@link DeclaredDelivery.onMidwayQuestion}. Absent when the ledger declares none.
   */
  tellMidwayQuestions?(row: Task): Promise<void>;
  /** `false` when an ending owes no notice, only a parked wait's resume ({@link DeclaredDelivery.notices}). */
  readonly notices?: false;
  /** The session that filed `row`, or `undefined` when none is known. */
  filerOf(row: Task): string | undefined;
  /** Before a write that may end `row`: owe the wake. */
  beforeEnding(row: Task): Promise<void>;
  /**
   * Owe the filer's pass at `dueAt` for `row`: a claim's lease end. Always written, even in the
   * filer's own session, so a concurrent claim bumps the version and a pass's settle can't drop the
   * lease end.
   */
  owePassAt(row: Task, dueAt: number): Promise<void>;
  /** After the write: deliver what `row` owes now, at once. */
  afterEnding(
    row: Task,
    rows: readonly Task[],
    patchMetadata: (id: string, patch: Record<string, unknown>) => Promise<void>
  ): Promise<void>;
  /**
   * Run `send` once the running request has ended, on the engine's request-end seam. At a park it
   * doesn't run: the filer's pass is owed one wake and sends what the request held. A failure is
   * logged and stays owed. Nothing runs without a seam or on a host that doesn't record running
   * requests. Optional, so hand-built hooks keep compiling.
   */
  whenRequestEnds?(send: () => Promise<void>): void;
}

/**
 * The boards a request has asked to send at its stop, keyed by
 * its request-end seam, which every resolution in the request shares and a
 * resume replaces. Weak, so a request's entry goes with it.
 */
const sendsAtStop = new WeakMap<object, Set<string>>();

/** The refusal that says the filer's session is gone: it can never be told. */
const FILER_GONE = "session-not-found";

/**
 * Bind a ledger's delivery to the running request.
 *
 * @param board The ledger's id and the session whose board this resolution reads.
 */
export function createDelivery(
  ctx: BlockContext,
  declared: DeclaredDelivery,
  board: { readonly collectionId: string; readonly session?: string }
): DeliveryHooks {
  const passEntry = declared.passEntry ?? TASK_SETTLED_ENTRY;
  const filerOf = taskFiler;
  const addressOf = (filer: string): NoticeAddress | undefined =>
    declared.address !== undefined ? declared.address(ctx, filer) : { session: { id: filer } };

  const send = async (address: NoticeAddress, action: string, payload: unknown): Promise<DispatchOutcome | undefined> => {
    try {
      return await dispatchThroughSeam(ctx, {
        type: "internal",
        action,
        ...(address.flowKind !== undefined ? { flowKind: address.flowKind } : {}),
        session: address.session,
        payload,
        from: `${board.collectionId}-delivery`
      });
    } catch {
      // Not definitive: the debt stays for the wake.
      return undefined;
    }
  };

  const settleUndeliverable = async (
    row: Task,
    notice: TaskNotice,
    detail: string,
    patchMetadata: (id: string, patch: Record<string, unknown>) => Promise<void>
  ): Promise<void> => {
    await patchMetadata(row.id, { ...clearNotice(notice), ...undeliverableRecord(notice, detail, Date.now()) });
    await declared.onUndeliverable?.(ctx, row, notice, detail);
  };

  // A ledger that owes no notices owes its filer's pass only for a request
  // parked on a row: a live wait slot.
  const owesNothing = (row: Task): boolean => declared.notices === false && (row.wait == null || row.wait.lapsed === true);

  return {
    ...(declared.notices === false ? { notices: false as const } : {}),
    filerOf,
    beforeEnding: (row) => owePassAt(row, Date.now() + NOTICE_DUE_MS),
    owePassAt,
    afterEnding,
    whenRequestEnds,
    ...(declared.onMidwayQuestion !== undefined ? { tellMidwayQuestions } : {})
  };

  async function tellMidwayQuestions(row: Task): Promise<void> {
    const holds = openOwnHolds(row).filter((hold) => hold.midway === true);
    if (holds.length === 0) return;
    if (filerOf(row) === undefined) {
      // A screen's or a schedule's filing, or a filer no longer known: the Inbox has it.
      console.debug("[orchestration] a midway question has no filer to tell: it is in the Inbox only", { boardId: board.collectionId, taskId: row.id });
      return;
    }
    try {
      await declared.onMidwayQuestion!(ctx, row, holds);
    } catch (error) {
      // The question stands on the row and in the Inbox; only the filer's telling failed.
      console.warn("[orchestration] a midway question couldn't be told to its filer: it stays in the Inbox", {
        boardId: board.collectionId,
        taskId: row.id,
        error: (error as Error).message
      });
    }
  }

  function whenRequestEnds(send: () => Promise<void>): void {
    // Only on a host that records running requests; elsewhere a hook would be owed for nothing (a
    // harness never runs it; a host's shutdown would wait on it).
    if (requestHostOf(ctx)?.waits?.running === undefined) return;
    // Once per request and board.
    const seam = (ctx as { readonly [REQUEST_END_SEAM]?: object })[REQUEST_END_SEAM];
    if (seam === undefined) return;
    const boardKey = `${board.collectionId}\u0000${board.session ?? ""}`;
    const registered = sendsAtStop.get(seam) ?? new Set<string>();
    if (registered.has(boardKey)) return;
    registered.add(boardKey);
    sendsAtStop.set(seam, registered);
    onRequestEnded(ctx, async (ending) => {
      // At a park: one wake and no row I/O (the hook runs before the park is recorded). The pass sends
      // what the request held and releases its lapsed wait slots; the request that runs again after the
      // park registers anew.
      if (ending.status === "suspended") {
        if (declared.notices !== false) await owePassAtPark();
        return;
      }
      try {
        await send();
      } catch (error) {
        console.warn("[orchestration] a notice held for the request that filed its task wasn't sent as it ended: the filer's pass sends it", {
          boardId: board.collectionId,
          error: (error as Error).message
        });
      }
    });
  }

  /** The filing or waiting request parked: owe this (its filer's) session's pass one wake. */
  async function owePassAtPark(): Promise<void> {
    try {
      await requestHostOf(ctx)?.wakes?.owe({ entry: passEntry, dueAt: Date.now() + NOTICE_DUE_MS });
    } catch (error) {
      console.warn("[orchestration] a wake for the filer's pass at a park couldn't be written: a notice held for the request goes out at its next resend", {
        boardId: board.collectionId,
        error: (error as Error).message
      });
    }
  }

  async function owePassAt(row: Task, dueAt: number): Promise<void> {
    if (owesNothing(row)) return;
    const filer = filerOf(row);
    const wakes = requestHostOf(ctx)?.wakes;
    if (filer === undefined || wakes === undefined) return;
    try {
      await wakes.owe({ entry: passEntry, dueAt, sessionId: filer });
    } catch (error) {
      // The fast path still runs; the debt waits for the filer's next pass.
      console.warn("[orchestration] a wake for the filer's pass couldn't be written: its debt waits for the filer's next pass", {
        boardId: board.collectionId,
        taskId: row.id,
        error: (error as Error).message
      });
    }
  }

  async function afterEnding(
    row: Task,
    rows: readonly Task[],
    patchMetadata: (id: string, patch: Record<string, unknown>) => Promise<void>
  ): Promise<void> {
    try {
      const filer = filerOf(row);
      const notices = owedNotices(row, board.collectionId, rows, filerOf);
      if (filer === undefined) {
        for (const notice of notices) await settleUndeliverable(row, notice, "no session is known to have filed it", patchMetadata);
        return;
      }
      const address = addressOf(filer);
      if (address === undefined) return;
      // The filer's pass resumes a waited-on row's turn, and starts a retry only on a board that declares
      // its own `passEntry`; the default pass pays notices and cascades only.
      const runsPass = row.resumeOwed === true || (row.status === "pending" && declared.passEntry !== undefined && row.attempts > 0);
      // Inside the filer's own pass this waits its turn.
      if (runsPass) await send(address, passEntry, {});
      const entry = declared.noticeEntry?.(row) ?? TASK_SETTLED_ENTRY;
      for (const notice of notices) {
        const outcome = await send(address, entry, notice);
        if (outcome !== undefined && !outcome.ok && outcome.refused === FILER_GONE) {
          await settleUndeliverable(row, notice, outcome.detail, patchMetadata);
        }
      }
    } catch (error) {
      // Never fails the write that committed: the wake pays what is left.
      console.warn("[orchestration] a settled task's delivery failed after its write: the filer's next wake pays it", {
        boardId: board.collectionId,
        taskId: row.id,
        error: (error as Error).message
      });
    }
  }
}

/** A declared ledger, as {@link markDelegating} reads it. */
type DelegatingLedger = { readonly __taskCollection: { delivery?: DeclaredDelivery } };

/**
 * Mark a ledger as one a board hands rows out from, so each ending owes its filer a notice
 * ({@link createDelivery}); a declared `delivery` is kept. Called by `taskBoard()` for a board
 * with a task dispatcher; a plan board passes `{ notices: false }`.
 */
export function markDelegating(ledger: unknown, delivery: DeclaredDelivery = {}): void {
  const declared = (ledger as Partial<DelegatingLedger> | undefined)?.__taskCollection;
  if (declared === undefined) return;
  declared.delivery ??= delivery;
}
