// FIX-2077.
/**
 * The request-end seam: a framework package asks the runtime to
 * call it back once a request's work is over.
 *
 * "Over" is later than the action's return and later than `requestFinished`. The
 * runtime drains the request's background work, runs `requestFinished`, and then
 * drains what `actionErrored` and `requestFinished` fills started. A hook registered here runs
 * after that last drain, on every way a request can end: completed,
 * incomplete, failed, aborted, interrupted, and suspended. It is the one place
 * that can say "nothing this request started is still writing".
 *
 * Framework-facing, not a flow-author hook. A flow author's `requestFinished` keeps
 * running where it does, and a throw from it cannot skip a hook registered
 * here. The slot is a symbol key, as the dispatch seam's is, so no handler body
 * reaches it by name.
 */

import type { ModelUsageEntry } from "./flow";
import type { HarnessBilling, HarnessRunSpend } from "./harness";
import type { InternalBlockContext } from "./block";
import type { ModelAccount } from "./model";

/** How a request ended, as a request-end hook is told. */
export type RequestEndStatus = "completed" | "incomplete" | "failed" | "aborted" | "interrupted" | "suspended";

// FIX-2088.
/** One step of a request's background work that failed. */
export interface BackgroundFailure {
  /** The step's name, as `.sideChain()` recorded it. */
  readonly step: string;
  /** Its error's message. */
  readonly message: string;
}

/** What a request-end hook is handed. */
export interface RequestEnding {
  /** How the request ended. */
  readonly status: RequestEndStatus;
  // FIX-2129.
  /**
   * On `suspended`: the suspension it parked on. `reason` is why
   * (`user_approval`, `user_input`, `external_event`, or a flow's own); the
   * rest is what a reader of a task waiting on it shows: its id,
   * its kind when `suspendForUser` set one, what it asks (`title`, `message`),
   * and its deadline (`expiresAt`), absent when it has none.
   */
  readonly suspension?: {
    readonly reason: string;
    readonly suspensionId?: string;
    readonly kind?: import("./suspension").SuspendForUserKind;
    readonly title?: string;
    readonly message?: string;
    readonly expiresAt?: number;
    // FIX-3008.
    /** The events that end it unanswered, when its call named some (`SuspendForUserOptions.closedBy`). */
    readonly closedBy?: ReadonlyArray<{ readonly event: string; readonly key: string }>;
  };
  /** On `failed`: the request's error message, as its record carries it. */
  readonly error?: { readonly message: string };
  /**
   * The steps of the request's background work that failed, gathered across
   * every drain, in the order they were drained: work the action started,
   * work its end hooks started, and work a default `.waitForSideChain()`
   * drained. Absent when none failed.
   *
   * Never handed on for a request whose cancel fired (the explicit abort),
   * whatever its steps did after it; a dropped connection is not a cancel.
   * Never handed on at `suspended` either: the resume reruns a step that has
   * no completed trace, and the rerun's outcome is the one handed on.
   *
   * The request's own status never depends on these: the runtime only hands
   * them on. A hook that must fail something on them (the claim gate fails a
   * task's attempt) does so itself.
   */
  readonly backgroundFailures?: readonly BackgroundFailure[];
  // FIX-2145.
  /**
   * What the request spent since its last ending: its model calls
   * by model and its harness runs, as the request's spend ledger counted them.
   * Counted per ending, so a request that suspends and resumes hands each
   * part on once: a harness run reported again after an ending is handed on
   * as its change since. Always present; both parts are empty for a request
   * that spent nothing.
   */
  readonly spend: RequestSpend;
}

// FIX-2145.
/**
 * What a request spent, counted where it was spent. One ledger per
 * request: every model result a generator or evaluator reports is added to
 * `byModel`, and every run a harness settles through `reportHarnessSpend` is
 * appended to `harnessRuns`. `ctx.request.tokenUsage` reads `byModel` (an
 * action's token budget counts model calls only); a request-end hook is
 * handed both.
 */
export interface RequestSpend {
  // FIX-2288.
  /**
   * Model calls, by model id: the same entries `ctx.request.tokenUsage.byModel`
   * reads. Keyed in the order each model was last called.
   */
  readonly byModel: Readonly<Record<string, ModelUsageEntry>>;
  // FIX-2288.
  /**
   * Harness runs, one entry per run, as each was last reported, in the order
   * they were last reported (a run reported again moves to the end).
   */
  readonly harnessRuns: readonly HarnessRunSpend[];
  // FIX-3430.
  /**
   * The part of `byModel` whose account is known, by model and account: a
   * second reading of the same calls, never added to them. On what an ending
   * hands on and what is pending; absent when no call named its account, and
   * on a request's total.
   */
  readonly byAccount?: readonly RequestAccountSpend[];
}

/**
 * What a request-end hook may hand back: a failure that is the request's own.
 * On a request that completed, the runtime then records the request as failed
 * with this error (the record it already wrote is patched), so its status
 * never reads as success for work a framework package could not record.
 *
 * A request with a hook still owed holds back its terminal status event until
 * its hooks have run, and then emits the status they leave it with, so a
 * stream client is told once: `failed` here, never `completed` first.
 * `requestFinished` and the lifecycle seams run before the hooks (the hooks wait
 * for what `requestFinished` starts), so they report the request's own end; the
 * recorded status may then be failed by a request-end hook.
 */
export interface RequestEndVerdict {
  readonly fail: Error;
}

/**
 * A request-end hook. Runs once per request end, after the last drain. A
 * rejection is logged by the runtime and does not change how the request
 * ended; a hook that must fail the request returns a {@link RequestEndVerdict}.
 */
export type RequestEndHook = (ending: RequestEnding) => void | RequestEndVerdict | Promise<void | RequestEndVerdict>;

// FIX-2795.
/** How a request-end hook runs. */
export interface RequestEndHookOptions {
  /** The hook's resource writes are not stopped by an explicit abort of the request. Off by default. */
  readonly writesOutliveAbort?: boolean;
}

/** The per-request registry the runtime attaches under {@link REQUEST_END_SEAM}. */
export interface RequestEndSeam {
  /** Add a hook for the running request. Hooks run in the order they were added. */
  add(hook: RequestEndHook, options?: RequestEndHookOptions): void;
}

/** The context slot the runtime attaches its request-end registry under. */
export const REQUEST_END_SEAM: unique symbol = Symbol.for("@flow-state-dev/request-end-seam");

/**
 * Ask to be called once the running request's work is over (see the module
 * header for what "over" means).
 *
 * @returns `false` when the context carries no seam: a hand-built test
 *   context, or a block run outside a request. The caller decides what that
 *   means for it.
 */
export function onRequestEnded(ctx: object, hook: RequestEndHook, options?: RequestEndHookOptions): boolean {
  const seam = (ctx as Pick<InternalBlockContext, typeof REQUEST_END_SEAM>)[REQUEST_END_SEAM];
  if (seam == null) return false;
  seam.add(hook, options);
  return true;
}

// FIX-2145.
/**
 * The session-config slot a framework package puts a request-end hook in,
 * so every request of a flow gets the hook without a block having
 * to call {@link onRequestEnded}.
 *
 * Framework-facing, like {@link REQUEST_END_SEAM}: a symbol key, set by the
 * package that builds the session config, never written by a flow author. When a request
 * starts, the runtime calls the function with the request's context and adds
 * what it returns to the request's registry, exactly as `onRequestEnded(ctx,
 * hook)` would: same list, same order, same shutdown drain. Returning
 * `undefined` adds nothing.
 */
export const SESSION_REQUEST_END_HOOK: unique symbol = Symbol.for("@flow-state-dev/session-request-end-hook");

/** What sits under {@link SESSION_REQUEST_END_HOOK}: called once per request start. */
export type SessionRequestEndHook = (ctx: import("./block").BlockContext) => RequestEndHook | undefined;

// FIX-2145.
/**
 * The context slot the runtime attaches the request's spend ledger under.
 * Reached through {@link reportHarnessSpend} in `./harness` and
 * {@link readRequestSpend}, never by name from a handler body.
 */
export const REQUEST_SPEND_SEAM: unique symbol = Symbol.for("@flow-state-dev/request-spend-seam");

/** The request's spend ledger, as a harness and {@link readRequestSpend} reach it. */
export interface RequestSpendSeam {
  /**
   * Add one harness report to the request's spend. A report with a `runId`
   * replaces that run's earlier report; one without is one settled run. The
   * engine's seam names that run before it counts it.
   */
  reportHarnessRun(run: HarnessRunSpend): void;
  // FIX-2288.
  /**
   * What the request has spent since its last ending: the part its next
   * ending hands on. Reads, never takes: the ending still hands it on.
   */
  pending(): RequestSpend;
  /**
   * Everything the request has spent across all its runs: every model call,
   * and every harness run, including those an earlier run's suspension or
   * interruption already handed on. Reads, never takes.
   */
  total(): RequestSpend;
}

// FIX-2288.
/**
 * What the running request has spent since its last ending: its
 * model calls by model and its harness runs as last reported, the part its
 * next ending hands on in `RequestEnding.spend`. A request that suspended and
 * resumed reads only what it spent since it resumed, as its ending hands on.
 *
 * Framework-facing, like {@link reportHarnessSpend}: a framework package that
 * shows a request's spend while it runs (a task's run, which writes it onto
 * its task) reads it here. A flow author reads `ctx.request.tokenUsage`.
 *
 * @returns `undefined` when the context carries no spend ledger: a hand-built
 *   test context, or a block run outside a request.
 */
export function readRequestSpend(ctx: object): RequestSpend | undefined {
  const seam = (ctx as Pick<InternalBlockContext, typeof REQUEST_SPEND_SEAM>)[REQUEST_SPEND_SEAM];
  return seam?.pending();
}

/**
 * What the running request has spent across all its runs: every model call,
 * and every harness run, however often it suspended, was interrupted or was
 * continued. Unlike {@link readRequestSpend}, this includes what earlier
 * endings already handed on, so a record of the whole request (a turn) reads
 * the same after a resume as before it.
 *
 * Framework-facing, like {@link readRequestSpend}.
 *
 * @returns `undefined` when the context carries no spend ledger.
 */
export function readRequestTotalSpend(ctx: object): RequestSpend | undefined {
  const seam = (ctx as Pick<InternalBlockContext, typeof REQUEST_SPEND_SEAM>)[REQUEST_SPEND_SEAM];
  return seam?.total();
}

// FIX-3430.
/** What a request's calls of one model spent on one account. */
export interface RequestAccountSpend extends ModelAccount {
  /** The model id, as `RequestSpend.byModel` keys it. */
  model: string;
  /** Prompt tokens. */
  prompt: number;
  /** Completion tokens. */
  completion: number;
}

// FIX-2145, shared by FIX-2288.
/**
 * One source of a request's spend: a model, or
 * a harness billed one way. What {@link requestSpendSources} turns a
 * {@link RequestSpend} into, so a worker's usage and a task's tokens count
 * the same way.
 */
export interface RequestSpendSource {
  /** The model id, or the harness name. */
  source: string;
  kind: "model" | "harness";
  /** How a harness run was paid for; `null` for a model and when the harness can't tell. */
  billing: HarnessBilling | null;
  /** The model's prompt tokens, or what the harness reported as input. */
  inputTokens: number;
  /** The model's completion tokens, or what the harness reported as output. */
  outputTokens: number;
  /** The cost a harness reported on an `api-key` run, summed; `null` when none was. */
  costUsd: number | null;
  /** Harness runs, or request endings that called the model. */
  runs: number;
  /** Harness runs that reported no tokens. */
  unreported: number;
}

/**
 * Add one source into a list of sources, matched on source, kind and billing.
 * Returns a new list; neither input is changed.
 */
export function addRequestSpendSource(sources: readonly RequestSpendSource[], add: RequestSpendSource): RequestSpendSource[] {
  const at = sources.findIndex((s) => s.source === add.source && s.kind === add.kind && s.billing === add.billing);
  if (at < 0) return [...sources, add];
  const was = sources[at]!;
  const merged: RequestSpendSource = {
    ...was,
    inputTokens: was.inputTokens + add.inputTokens,
    outputTokens: was.outputTokens + add.outputTokens,
    costUsd: was.costUsd === null && add.costUsd === null ? null : (was.costUsd ?? 0) + (add.costUsd ?? 0),
    runs: was.runs + add.runs,
    unreported: was.unreported + add.unreported
  };
  return sources.map((s, i) => (i === at ? merged : s));
}

// FIX-2145; FIX-2288.
/**
 * What a request spent, as tokens per source (one conversion, so a
 * task's count and a worker's agree). Input is the model's prompt
 * tokens or what the harness reported as input; output likewise. A harness
 * run that reported no tokens counts as a run, with `unreported: 1` and no
 * tokens. A dollar figure only where a harness reported one on an `api-key`
 * run. Empty when the request spent nothing.
 */
export function requestSpendSources(spend: RequestSpend): RequestSpendSource[] {
  let sources: RequestSpendSource[] = [];
  for (const [model, entry] of Object.entries(spend.byModel)) {
    sources = addRequestSpendSource(sources, {
      source: model,
      kind: "model",
      billing: null,
      inputTokens: entry.prompt,
      outputTokens: entry.completion,
      costUsd: null,
      runs: 1,
      unreported: 0
    });
  }
  for (const run of spend.harnessRuns) {
    const reported = run.inputTokens !== null || run.outputTokens !== null;
    sources = addRequestSpendSource(sources, {
      source: run.harness,
      kind: "harness",
      billing: run.billing,
      inputTokens: run.inputTokens ?? 0,
      outputTokens: run.outputTokens ?? 0,
      costUsd: run.billing === "api-key" && run.costUsd !== null ? run.costUsd : null,
      runs: 1,
      unreported: reported ? 0 : 1
    });
  }
  return sources;
}

// FIX-3430.
/** One source of a request's spend, and the account it was paid from. */
export interface RequestSpendAccountSource extends RequestSpendSource {
  /** Who served a model's calls: its maker, or a gateway. `null` when that isn't known, and for a harness, which its `source` names. */
  provider: string | null;
  /** The last four characters of the key used, or `null` when none is known. */
  key: string | null;
}

/**
 * What a request spent, as {@link requestSpendSources} answers it with each
 * source split by the account it was paid from. Summed over accounts it is
 * the same: a model's tokens whose account isn't known keep a source of their
 * own, and one model's `runs` are counted on the first of its sources only.
 */
export function requestSpendByAccount(spend: RequestSpend): RequestSpendAccountSource[] {
  const models = requestSpendSources({ byModel: spend.byModel, harnessRuns: [] }).flatMap((source) => {
    const accounts = (spend.byAccount ?? []).filter((entry) => entry.model === source.source);
    const split: RequestSpendAccountSource[] = accounts.map((entry) => ({
      ...source,
      provider: entry.provider,
      key: entry.key,
      inputTokens: entry.prompt,
      outputTokens: entry.completion
    }));
    const inputTokens = source.inputTokens - accounts.reduce((sum, entry) => sum + entry.prompt, 0);
    const outputTokens = source.outputTokens - accounts.reduce((sum, entry) => sum + entry.completion, 0);
    if (split.length === 0 || inputTokens > 0 || outputTokens > 0) split.push({ ...source, provider: null, key: null, inputTokens, outputTokens });
    return split.map((entry, i) => (i === 0 ? entry : { ...entry, runs: 0 }));
  });
  const harnesses = spend.harnessRuns.flatMap((run) =>
    requestSpendSources({ byModel: {}, harnessRuns: [run] }).map((source) => ({ ...source, provider: null, key: run.key ?? null }))
  );
  return [...models, ...harnesses];
}
