/**
 * The work recorder: turns the translation layer's observation events into rows
 * in the two resource collections.
 *
 * It contains NO tool names: everything it consumes is framework vocabulary,
 * which keeps the vendor mapping to one site.
 *
 * **Watching the work must never break the work.** Every failure (an
 * unkeyable path, a write that throws, an unknown shape) degrades to a missing
 * entry plus a DURABLE gap entry. A status note goes out too, but cannot be the
 * record: `ctx.emit.status` dedupes on the message into a latest-wins slot.
 */
import { realpathSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { normalizeResourcePath } from "@flow-state-dev/core/types";
import { harnessConversationNamespace } from "@flow-state-dev/core/harness";
import type { ObservedOutcome } from "@flow-state-dev/core/harness";
import type { ClaudeCodeFileOpKind, ObservedGapKind } from "./work-collections";
import type { TranslatedEvent } from "./types";

/**
 * The slice of a collection ref the recorder may touch. `list`/`count` are
 * absent on purpose: they trigger a full-prefix load on a lazy collection.
 */
export interface UpsertableCollection {
  upsert(
    key: string,
    update: Record<string, unknown>,
    createOnly?: Record<string, unknown>,
  ): Promise<unknown>;
}

/** Options for {@link createClaudeCodeWorkRecorder}. */
export interface ClaudeCodeWorkRecorderOptions {
  /**
   * The run's own namespace, prefixed onto every key (may span segments), so a
   * reused child session keeps its runs apart. It must identify **one
   * invocation of the agent**, not one request: a generator can call the agent
   * several times in a request, and gap ordinals restart per recorder.
   */
  runId: string;
  /** The request this run belongs to, stamped on every plan entry it writes. */
  requestId?: string;
  files: UpsertableCollection;
  plan: UpsertableCollection;
  /**
   * The run's plan list marker (core's `observed-plan-list`). When a plan entry
   * fails to write, the run's plan is marked `incomplete` there with the
   * reason. Nothing else is written: Claude Code's plan arrives item by item.
   */
  planList?: UpsertableCollection;
  /** Where skips land. Without it, skips degrade to the status note alone. */
  gaps?: UpsertableCollection;
  /**
   * How long writes coalesce before a flush. Per-event writes stack on an
   * already-quadratic persistence path; flushing only at the end loses a
   * killed run's record, which matters most.
   */
  flushIntervalMs?: number;
  /**
   * The directory the run was given; relative paths are keyed inside it.
   * Omitted, keys resolve against this process's directory. Must match what
   * the SDK was handed (see {@link canonicalFilePathKey}).
   */
  cwd?: string;
  /** Called with a human-readable note when an entry could not be recorded. */
  onSkipped?: (note: string) => void;
  /** Clock seam for tests. */
  now?: () => number;
}

/** A live recorder for one run. */
export interface ClaudeCodeWorkRecorder {
  /** Buffer one translated event. Ignores events it does not consume. Never throws. */
  observe(event: TranslatedEvent): void;
  /**
   * The conversation the harness confirmed this run is in. From here on plan
   * entries and the plan's marker are keyed under it, so a later run of the
   * conversation updates the same plan, and the run's marker points there.
   * File and gap entries stay the run's. Never throws.
   */
  bindConversation(conversationId: string): void;
  /** Write everything buffered. Never throws. */
  flush(): Promise<void>;
  /** Cancel the pending interval and flush one last time. Never throws. */
  stop(): Promise<void>;
}

const DEFAULT_FLUSH_INTERVAL_MS = 1_000;

/**
 * Canonicalize a path the run addressed into a collection key segment.
 *
 * - **`resolve`, never a manual prefix**: the key normalizer rejects `..`
 *   segments, and a rejected key would drop entries silently.
 * - **An absolute path wins over `cwd`**, so a run reaching outside its
 *   checkout is recorded. This is a log, not a fence.
 * - **The leading separator is dropped**, so one path has one key.
 *
 * `cwd` is expected already normalized ({@link normalizeWorkingDirectory});
 * this runs per file event, so it does no filesystem IO.
 */
export function canonicalFilePathKey(rawPath: string, cwd?: string): string {
  const absolute =
    cwd === undefined || cwd === "" ? resolvePath(rawPath) : resolvePath(cwd, rawPath);
  return absolute.replace(/\\/g, "/").replace(/^\/+/, "");
}

/** One buffered file row, merged across every touch inside a flush window. */
interface PendingFileEntry {
  /**
   * Absent when a settlement is being held for another call still open on this
   * path — the upsert then leaves the row's existing kind alone, so kind and
   * outcome never describe different calls.
   */
  lastKind?: ClaudeCodeFileOpKind;
  outcome: ObservedOutcome;
  lastTouchedAt: number;
  /** Applied operations on this path so far. See the schema's `appliedCount`. */
  appliedCount: number;
}

/** One buffered plan row. Absent fields are left alone by the upsert. */
interface PendingPlanEntry {
  title?: string;
  status?: string;
  previousStatus?: string;
  lastOutcome: ObservedOutcome;
  lastTouchedAt: number;
  requestId?: string;
}

/**
 * Reduce a working directory to the ONE value every consumer uses, or
 * `undefined`.
 *
 * - **Empty string means unset**: `""` survives the SDK's `cwd ?? default`, and
 *   Node's spawner silently falls back to the process directory.
 * - **Symlinks resolve to the physical path**: the spawned process reports
 *   physical paths, so a lexical key would diverge and leave ordinary writes
 *   `pending`.
 *
 * An unresolvable path is handed back as written, to fail in the SDK. Applied
 * at both public doors, the agent's `cwd` and {@link createClaudeCodeWorkRecorder}.
 */
export function normalizeWorkingDirectory(
  cwd: string | undefined,
): string | undefined {
  if (cwd === undefined || cwd === "") return undefined;
  try {
    return realpathSync(cwd);
  } catch {
    return cwd;
  }
}

/**
 * Create a recorder for one run. Writes are buffered per key and flushed on an
 * interval, so a path touched repeatedly costs one write per window.
 */
export function createClaudeCodeWorkRecorder(options: ClaudeCodeWorkRecorderOptions): ClaudeCodeWorkRecorder {
  const {
    runId,
    requestId,
    files,
    plan,
    planList,
    gaps,
    cwd: rawCwd,
    flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
    onSkipped,
    now = Date.now,
  } = options;

  // Normalized here too, because this function is exported. Idempotent.
  const cwd = normalizeWorkingDirectory(rawCwd);

  const pendingFiles = new Map<string, PendingFileEntry>();
  const pendingPlan = new Map<string, PendingPlanEntry>();
  const pendingGaps = new Map<string, Record<string, unknown>>();
  /**
   * Where plan rows and the plan's marker are keyed: the bound conversation's
   * namespace, or the run's until one is bound.
   */
  let planNamespace = runId;
  /** The pointer from this run to its conversation, waiting for the next flush. */
  let pendingPointer: string | null = null;
  /** Ordinal for the next gap row. Zero-padded so key order is time order. */
  let gapOrdinal = 0;
  /**
   * The status last recorded as CONFIRMED per item, for `previousStatus`. Held
   * in memory: the recorder is the only writer, and a read per event is the
   * cost the coalesced flush avoids.
   */
  const confirmedStatus = new Map<string, string>();
  /**
   * Applied operations per file key. In memory for the same reason, and not on
   * the buffered entry, which is cleared on every flush.
   */
  const appliedCounts = new Map<string, number>();
  /**
   * Unsettled call ids per key. Entries are keyed by SUBJECT while mutations
   * are per CALL, so an entry leaves `pending` only when no call on it is
   * outstanding.
   */
  const outstandingCalls = new Map<string, Map<string, ClaudeCodeFileOpKind | undefined>>();
  /**
   * Keys that have had two calls open at once. Deriving a previous status
   * assumes arrival order is real; one overlap breaks that for the rest of the
   * entry's life, leaving only the harness's own `from`.
   */
  const orderingUnknowable = new Set<string>();

  /**
   * Fold this event's outcome with any other calls in flight on the same key,
   * and return the outcome TOGETHER WITH the metadata of the call it describes:
   * `lastKind` and `outcome` are one pair, and only this function knows which
   * call the outcome is about.
   */
  const settleAgainstOpenCalls = (
    scope: "file" | "plan",
    subjectKey: string,
    callId: string,
    outcome: ObservedOutcome,
    meta?: ClaudeCodeFileOpKind,
  ): { outcome: ObservedOutcome; meta: ClaudeCodeFileOpKind | undefined } => {
    // Scoped: a plan item id can collide with a root-level file path.
    const key = `${scope}:${subjectKey}`;
    if (outcome === "pending") {
      const open = outstandingCalls.get(key) ?? new Map<string, ClaudeCodeFileOpKind | undefined>();
      if (open.size > 0 && !open.has(callId)) orderingUnknowable.add(key);
      open.set(callId, meta);
      outstandingCalls.set(key, open);
      return { outcome: "pending", meta };
    }
    const open = outstandingCalls.get(key);
    open?.delete(callId);
    if (open !== undefined && open.size > 0) {
      // Another call is still open, so `pending` now describes it; the last
      // inserted is the most recently attempted.
      const stillOpen = [...open.values()].at(-1);
      return { outcome: "pending", meta: stillOpen };
    }
    outstandingCalls.delete(key);
    return { outcome, meta };
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Serializes flushes so a timer flush and the final flush cannot interleave. */
  let writing: Promise<void> = Promise.resolve();

  /**
   * Call `onSkipped`, swallowing anything it throws: an unguarded call inside
   * the flush chain would reject `flush()`/`stop()` and fail a good run.
   */
  const report = (reason: string): void => {
    try {
      onSkipped?.(reason);
    } catch {
      // Deliberately empty: see above.
    }
  };

  /**
   * Record a gap: a durable entry plus a live note. `rawPath` is stored as
   * STATE because the failing case is a path that cannot be a key.
   */
  const gap = (kind: ObservedGapKind, reason: string, rawPath?: string): void => {
    report(reason);
    gapOrdinal += 1;
    pendingGaps.set(`${runId}/${String(gapOrdinal).padStart(6, "0")}`, {
      kind,
      reason,
      ...(rawPath !== undefined ? { rawPath } : {}),
      at: now(),
    });
    armTimer();
  };

  const armTimer = (): void => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, flushIntervalMs);
    // Never hold the process open for a bookkeeping flush.
    (timer as { unref?: () => void }).unref?.();
  };

  /** Compose and validate a key up front, so the gap can carry the raw value. */
  const keyFor = (
    subject: ObservedGapKind,
    label: string,
    segment: string,
    rawPath?: string,
  ): string | null => {
    const namespace = subject === "plan" ? planNamespace : runId;
    try {
      return normalizeResourcePath(`${namespace}/${segment}`);
    } catch (err) {
      gap(subject, `a ${label} could not be keyed: ${(err as Error).message}`, rawPath);
      return null;
    }
  };

  const observeFileOp = (event: Extract<TranslatedEvent, { kind: "file_op_observed" }>): void => {
    const canonical = canonicalFilePathKey(event.path, cwd);
    // The harness wrote a different path even after canonicalization.
    if (
      event.resolvedPath !== undefined &&
      canonicalFilePathKey(event.resolvedPath, cwd) !== canonical
    ) {
      // THE GAP IS THE WHOLE RECORD: the settlement describes the harness's
      // path, not this key. The attempt stays `pending`.
      gap(
        "file",
        `a file mutation was attempted on the path the run named and the harness reported ` +
          `writing "${event.resolvedPath}" instead, so nothing was settled for either`,
        event.path,
      );
      return;
    }
    const key = keyFor("file", "file operation", canonical, event.path);
    if (key === null) return;
    // Paired: a held settlement describes another open call and carries its kind.
    const { outcome, meta } = settleAgainstOpenCalls(
      "file",
      key,
      event.callId,
      event.outcome,
      event.op,
    );
    // Counted from the EVENT's outcome, not the folded one: a write that
    // landed while a sibling is open still counts.
    if (event.outcome === "applied") appliedCounts.set(key, (appliedCounts.get(key) ?? 0) + 1);
    pendingFiles.set(key, {
      ...pendingFiles.get(key),
      ...(meta !== undefined ? { lastKind: meta } : {}),
      outcome,
      lastTouchedAt: now(),
      appliedCount: appliedCounts.get(key) ?? 0,
    });
    armTimer();
  };

  const observePlanItem = (
    event: Extract<TranslatedEvent, { kind: "plan_item_observed" }>,
  ): void => {
    const key = keyFor("plan", "plan item", event.itemId);
    if (key === null) return;
    // No pairing: `status` is the item's confirmed state, not per-call metadata.
    const { outcome: settled } = settleAgainstOpenCalls("plan", key, event.callId, event.outcome);
    const merged: PendingPlanEntry = {
      ...pendingPlan.get(key),
      lastOutcome: settled,
      lastTouchedAt: now(),
      ...(requestId !== undefined ? { requestId } : {}),
    };
    if (event.title !== undefined) merged.title = event.title;
    if (event.status !== undefined && event.outcome === "applied") {
      // The harness's own `from` wins; deriving is the fallback, abandoned once
      // ordering is unknowable (out-of-order settlements would assert a move
      // backwards).
      const prior =
        event.previousStatus ??
        (orderingUnknowable.has(`plan:${key}`) ? undefined : confirmedStatus.get(event.itemId));
      // The CURRENT status is recorded unconditionally: the harness confirmed it.
      confirmedStatus.set(event.itemId, event.status);
      merged.status = event.status;
      // Only a real change moves `previousStatus`.
      if (prior !== undefined && prior !== event.status) merged.previousStatus = prior;
    }
    pendingPlan.set(key, merged);
    armTimer();
  };

  /** Write one buffered map out. A failed entry becomes a gap of its own. */
  const drain = async (
    collection: UpsertableCollection,
    buffer: Map<string, Record<string, unknown>>,
    subject: ObservedGapKind | null,
    label: string,
  ): Promise<void> => {
    for (const [key, update] of buffer) {
      try {
        await collection.upsert(key, update);
      } catch (err) {
        const reason = `a ${label} entry for "${key}" could not be written: ${(err as Error).message}`;
        // A gap row's OWN failure has nowhere left to go and would loop if it
        // tried, so it reports rather than raising another gap.
        if (subject !== null) gap(subject, reason);
        else report(reason);
        if (subject === "plan") await markPlanIncomplete(reason);
      }
    }
  };

  /**
   * Mark the plan `incomplete` in its list marker: the conversation's, once
   * one is bound. Its own failure becomes a plan gap: the gap row is still the
   * durable record.
   */
  const markPlanIncomplete = async (reason: string): Promise<void> => {
    if (planList === undefined) return;
    const namespace = planNamespace;
    try {
      await planList.upsert(namespace, { status: "incomplete", reason });
    } catch (err) {
      gap("plan", `the plan list marker for "${namespace}" could not be written: ${(err as Error).message}`);
    }
  };

  /** Write the run's pointer to its conversation. A failure is a plan gap. */
  const writePointer = async (conversation: string): Promise<void> => {
    if (planList === undefined) return;
    try {
      await planList.upsert(runId, { conversation });
    } catch (err) {
      gap("plan", `the pointer from run "${runId}" to its plan could not be written: ${(err as Error).message}`);
    }
  };

  const flush = async (): Promise<void> => {
    // Snapshot and clear before awaiting: a mid-flush event is the next window's.
    const fileBatch = new Map<string, Record<string, unknown>>(
      [...pendingFiles].map(([key, entry]) => [key, { ...entry }]),
    );
    const planBatch = new Map<string, Record<string, unknown>>(
      [...pendingPlan].map(([key, entry]) => [key, { ...entry }]),
    );
    const pointer = pendingPointer;
    pendingFiles.clear();
    pendingPlan.clear();
    pendingPointer = null;
    if (fileBatch.size === 0 && planBatch.size === 0 && pendingGaps.size === 0 && pointer === null) return;

    writing = writing.then(async () => {
      await drain(files, fileBatch, "file", "file operation");
      await drain(plan, planBatch, "plan", "plan item");
      if (pointer !== null) await writePointer(pointer);
      // Gaps LAST, so a gap raised by the drains above is in this batch (and,
      // at the final flush, written at all).
      const gapBatch = new Map(pendingGaps);
      pendingGaps.clear();
      if (gaps !== undefined) await drain(gaps, gapBatch, null, "gap");
    });
    await writing;
  };

  return {
    observe(event: TranslatedEvent): void {
      try {
        if (event.kind === "file_op_observed") observeFileOp(event);
        else if (event.kind === "plan_item_observed") observePlanItem(event);
        else if (event.kind === "work_gap_observed")
          gap(event.subject, event.reason, event.rawPath);
      } catch (err) {
        gap(
          event.kind === "plan_item_observed" ? "plan" : "file",
          `an observed ${event.kind} could not be buffered: ${(err as Error).message}`,
        );
      }
    },
    bindConversation(conversationId: string): void {
      try {
        const namespace = harnessConversationNamespace(conversationId);
        if (namespace === planNamespace) return;
        // Rows buffered under the old namespace keep their keys: they were
        // observed before the harness confirmed where the run is.
        planNamespace = namespace;
        pendingPointer = namespace;
        armTimer();
      } catch (err) {
        gap("plan", `the run's conversation could not be bound: ${(err as Error).message}`);
      }
    },
    flush,
    /**
     * Flush once, then await whatever was in flight. One flush suffices only
     * because `flush` drains gaps LAST in the same chained body, so a write
     * failing during it lands in its gap batch. If that order changes, `stop()`
     * must drain to quiescence.
     */
    async stop(): Promise<void> {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      await flush();
      await writing;
    },
  };
}
