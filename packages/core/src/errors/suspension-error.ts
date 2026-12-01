/**
 * Errors thrown by the ctx.suspend() mechanism in durable actions.
 *
 * SuspensionError is the control-flow signal: a block throws it to suspend
 * execution; the sequencer catches it at the step boundary. It is NOT a
 * block failure — rescue handlers do not fire for SuspensionError.
 *
 * SuspensionRejectedError and SuspensionTimeoutError are thrown on resume
 * when the suspension was rejected or timed out, respectively. These ARE
 * catchable by rescue handlers.
 */

import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { ResumeAction, SuspensionReason, SuspendForUserKind } from "../types/suspension";
import { resolveAllowedActions } from "./resolve-allowed-actions";

export interface SuspendOptions {
  reason: SuspensionReason;
  /**
   * What a user's suspension asks for. `ctx.suspendForUser` sets it, with the
   * reason it maps to; a raw `ctx.suspend` leaves it out, and its kind is then
   * read from its reason (`suspendForUserKindOf`).
   */
  kind?: SuspendForUserKind;
  /**
   * A short heading for the suspension, a few words. Surfaces that list or
   * head a suspension draw this, and `message` becomes the body under it. Omit
   * it when `message` is already one short line.
   */
  title?: string;
  /** What the suspension says. With a `title`, the body under it, and may be markdown. */
  message?: string;
  data?: Record<string, unknown>;
  /**
   * Shape of the payload the resolver supplies on resume. Pass a Zod schema
   * (the framework's schema language) or a pre-built JSON Schema object; either
   * is normalized to a plain, serializable JSON Schema for storage and DevTool
   * rendering. A raw Zod instance must never reach the stores — it carries
   * functions that fail structured-clone and JSON serialization.
   */
  resumeSchema?: ZodTypeAny | Record<string, unknown>;
  timeoutMs?: number;
  render?: { component: string; props?: Record<string, unknown> };
  /**
   * Which resolution actions this suspension permits. Omit to take the default
   * for the `reason`: `user_input` → `["submit"]`; everything else (including
   * `user_approval`) → `["approve", "reject"]`. Add `"skip"` to make the step
   * optional — a skipped resume returns the `SUSPENSION_SKIPPED` sentinel from
   * `ctx.suspend()` instead of aborting. The resume route enforces this set.
   */
  allow?: ResumeAction[];
  /**
   * The suspension's id, when the caller must record it before the turn parks
   * (a wait gate's row carries it). Must be unique within the request and the
   * same on every replay of the call that suspends. Omit to have one minted.
   */
  suspensionId?: string;
  // FIX-3008.
  /**
   * Events outside the request that end a user's suspension unanswered: each
   * names one thing (`event`, such as `"pull-request"`) by its `key`. A
   * delivery of one ends the stop as a stop-only cancel does, so the block
   * reads `{ cancelled: true }` and reads what ended it. Mirrored on the task
   * a run's stop holds (`source.closedBy`).
   */
  closedBy?: readonly SuspensionReleaser[];
}

/** One event that ends a user's suspension unanswered: what kind (`"pull-request"`), and which one (`key`). */
export interface SuspensionReleaser {
  readonly event: string;
  readonly key: string;
}

/**
 * Normalize a `resumeSchema` to a plain JSON Schema. Detects a Zod schema by
 * its `safeParse` method and converts it; a value that is already a plain
 * object (or undefined) passes through unchanged.
 */
function normalizeResumeSchema(
  schema: ZodTypeAny | Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (schema === undefined || schema === null) return undefined;
  if (typeof (schema as { safeParse?: unknown }).safeParse === "function") {
    return zodToJsonSchema(schema as ZodTypeAny) as Record<string, unknown>;
  }
  return schema as Record<string, unknown>;
}

export class SuspensionError extends Error {
  readonly suspensionId: string;
  readonly reason: SuspensionReason;
  /** What a user's suspension asks for, when the caller set it (see {@link SuspendOptions.kind}). */
  readonly kind?: SuspendForUserKind;
  /** The suspension's short heading, when the caller gave one (see {@link SuspendOptions.title}). */
  readonly title?: string;
  readonly data?: Record<string, unknown>;
  readonly resumeSchema?: Record<string, unknown>;
  readonly render?: { component: string; props?: Record<string, unknown> };
  readonly timeoutMs?: number;
  /** The events that end it unanswered, when the caller named some (see {@link SuspendOptions.closedBy}). */
  readonly closedBy?: readonly SuspensionReleaser[];
  /** Permitted resolution actions, defaulted by reason (see {@link resolveAllowedActions}). */
  readonly allow: ResumeAction[];

  /** @internal Stamped by the sequencer so runAction can build a SuspensionRecord. */
  _stepIndex?: number;
  /** @internal The currentValue at the point of suspension (input for the suspended step). */
  _currentValue?: unknown;
  /** @internal Snapshot of sequencer state at the point of suspension. */
  _sequencerState?: Record<string, unknown>;
  // FIX-811.
  /**
   * @internal `blockInstanceId` of the block that suspended, stamped at the
   * innermost execution scope (where the identity is known) as the error
   * propagates up. The outer request ctx usually has no
   * `_blockIdentity` for a nested suspension, so this is the reliable source for
   * the SuspensionRecord / `suspension` item identity and the resume logical path.
   */
  _blockInstanceId?: string;
  // FIX-811.
  /**
   * @internal `blockInstanceId` of the nearest enclosing durable sequencer —
   * the checkpoint key under which its accumulator state was saved.
   * Stamped by that sequencer's suspension catch, where its identity is known.
   * runAction uses this as the SuspensionRecord's `blockInstanceId` so resume
   * loads the right checkpoint. Distinct from `_blockInstanceId` (the leaf that
   * called `ctx.suspend()`), which keys the replay logical path.
   */
  _sequencerInstanceId?: string;

  constructor(options: SuspendOptions & { suspensionId: string }) {
    super(options.message ?? `Flow suspended: ${options.reason}`);
    this.name = "SuspensionError";
    this.suspensionId = options.suspensionId;
    this.reason = options.reason;
    if (options.kind !== undefined) this.kind = options.kind;
    if (options.title !== undefined) this.title = options.title;
    this.data = options.data;
    this.resumeSchema = normalizeResumeSchema(options.resumeSchema);
    this.render = options.render;
    this.timeoutMs = options.timeoutMs;
    if (options.closedBy !== undefined && options.closedBy.length > 0) this.closedBy = options.closedBy.map((r) => ({ event: r.event, key: r.key }));
    this.allow = resolveAllowedActions(options.reason, options.allow);
  }
}

export class SuspensionRejectedError extends Error {
  readonly suspensionId: string;
  readonly rejectedBy?: string;
  readonly rejectionData?: unknown;
  /**
   * True when nobody rejected the suspension: it passed its `expiresAt`
   * unanswered, and the run continues as if it were no longer valid.
   */
  readonly expired: boolean;
  // FIX-2129.
  /**
   * True when nobody answered: the task the suspension's request works was
   * cancelled while it waited, or the board cancelled this stop.
   * `ctx.suspendForUser` returns `{ cancelled: true }` for it instead.
   */
  readonly cancelled: boolean;

  constructor(
    suspensionId: string,
    rejectedBy?: string,
    rejectionData?: unknown,
    options?: { expired?: boolean; cancelled?: boolean }
  ) {
    const expired = options?.expired === true;
    const cancelled = options?.cancelled === true;
    super(
      cancelled
        ? `Suspension ${suspensionId} was cancelled`
        : expired
          ? `Suspension ${suspensionId} expired and is no longer valid`
          : `Suspension ${suspensionId} was rejected`
    );
    this.name = "SuspensionRejectedError";
    this.suspensionId = suspensionId;
    this.rejectedBy = rejectedBy;
    this.rejectionData = rejectionData;
    this.expired = expired;
    this.cancelled = cancelled;
  }
}

// FIX-2129, D1.
/**
 * Thrown where a suspension that is not an approval resumes at its deadline
 * with no answer: a review's or an input's `ctx.suspendForUser`,
 * or a raw `ctx.suspend` that allows no `reject`. Catch it to go ahead, end,
 * or ask again; left uncaught it fails the try. An approval at its deadline
 * reads as a no instead.
 */
export class SuspensionTimeoutError extends Error {
  readonly suspensionId: string;

  constructor(suspensionId: string) {
    super(`Suspension ${suspensionId} timed out`);
    this.name = "SuspensionTimeoutError";
    this.suspensionId = suspensionId;
  }
}
