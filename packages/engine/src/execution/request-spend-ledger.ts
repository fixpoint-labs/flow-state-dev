// FIX-2145; FIX-2288.
/**
 * A request's spend ledger: the one count of what a request spent.
 *
 * Built once per request beside the request-end registry. Two things feed it:
 *
 * - every model result a generator or evaluator reports, through the base
 *   `onGeneratorModelResult` handler the execution context installs (per-block
 *   captures chain up to it), added per model; a report marked
 *   `countsIn: "trace"` is a multi-step run's aggregate whose steps were
 *   already added, and is skipped;
 * - every harness report through core's `reportHarnessSpend`: a report with a
 *   `runId` replaces that run's earlier one, so a harness that
 *   reports as it goes counts each run once, at its latest report; a report
 *   without one is a settled run of its own.
 *
 * A model result that names the account it was paid from is also counted by
 * model and account, a second reading of the same tokens, for the part not yet
 * handed on. What a dead run's log recovers names no account.
 *
 * `ctx.request.tokenUsage` reads {@link RequestSpendLedger.total}'s `byModel`,
 * so an action's token budget counts model calls in production as in
 * development; a trace row's `modelUsage` is DevTool's and no longer read for
 * it. A request-end hook is handed {@link RequestSpendLedger.takeSinceLastEnding},
 * and core's `readRequestSpend` reads {@link RequestSpendLedger.pending}, the
 * same slice, without taking it.
 */
import { cacheTokensOf } from "@flow-state-dev/core/internal";
import type { BlockTraceItem } from "@flow-state-dev/core/items";
import type { RequestAccountSpend, RequestSpend, RuntimeItem } from "@flow-state-dev/core/internal";
import type { GeneratorModelResultPayload, ModelAccount, ModelUsageEntry } from "@flow-state-dev/core/types";
import type { HarnessRunSpend } from "@flow-state-dev/core/harness";
import { storeIdentity } from "../bus/publish-writes";

/** One request's ledger. */
export interface RequestSpendLedger {
  /** Add one model result, unless it is an aggregate the ledger already counted. */
  addModelResult(report: GeneratorModelResultPayload): void;
  /** Add one harness report: replaces its run's earlier report when it names a `runId`. */
  reportHarnessRun(run: HarnessRunSpend): void;
  /** Everything counted so far. */
  total(): RequestSpend;
  /**
   * What was counted since the last call (since the ledger was built, on the
   * first), so a request that ends more than once hands each part on once.
   */
  takeSinceLastEnding(): RequestSpend;
  // FIX-2288.
  /** What {@link takeSinceLastEnding} would hand on now, without taking it. */
  pending(): RequestSpend;
}

/**
 * Build one request's ledger. `carried` is what the request spent before a
 * suspension it resumes from: counted in {@link RequestSpendLedger.total}, and
 * already handed on, so {@link RequestSpendLedger.takeSinceLastEnding} never
 * hands it on again. `recovered` and `recoveredHarnessRuns` are what a run that
 * never ended (its process died) left in the log: counted, and handed on at
 * this run's first ending. `carriedHarnessRuns` are the harness runs an
 * earlier ending already handed on: in {@link RequestSpendLedger.total} like
 * `carried`, never handed on again, and a later report under the same run id,
 * reported here or recovered from the log, is handed on as its change since.
 */
export function createRequestSpendLedger(
  carried: Readonly<Record<string, ModelUsageEntry>> = {},
  recovered: Readonly<Record<string, ModelUsageEntry>> = {},
  recoveredHarnessRuns: readonly HarnessRunSpend[] = [],
  carriedHarnessRuns: readonly HarnessRunSpend[] = []
): RequestSpendLedger {
  const byModel: Record<string, ModelUsageEntry> = Object.assign(Object.create(null), copyOf(carried));
  for (const [model, entry] of Object.entries(recovered)) addEntry((byModel[model] ??= emptyEntry()), entry);
  // One entry per run, as last reported, in the order last reported. A report
  // with no run id is a run of its own, under a key nothing else reports to.
  // A run the log recovered under a carried run's id is that run's later
  // report: it replaces the carried one, which stays what was handed on.
  const carriedRuns = keyedRuns(carriedHarnessRuns, "carried");
  const harnessRuns = new Map<string, HarnessRunSpend>(carriedRuns);
  for (const [key, run] of keyedRuns(recoveredHarnessRuns, "recovered")) {
    harnessRuns.delete(key);
    harnessRuns.set(key, run);
  }
  // Each run as the last ending handed it on.
  let takenRuns = new Map<string, HarnessRunSpend>([...carriedRuns].map(([key, run]) => [key, { ...run }]));
  let takenByModel: Record<string, ModelUsageEntry> = copyOf(carried);
  let settledRuns = 0;
  // What was counted since the last ending with its account known, by model and account.
  let sinceByAccount = new Map<string, RequestAccountSpend>();

  function since(): RequestSpend {
    const byModelSince: Record<string, ModelUsageEntry> = {};
    for (const [model, entry] of Object.entries(byModel)) {
      const taken = takenByModel[model] ?? emptyEntry();
      const delta: ModelUsageEntry = {
        prompt: entry.prompt - taken.prompt,
        completion: entry.completion - taken.completion,
        total: entry.total - taken.total,
        cacheReadTokens: entry.cacheReadTokens - taken.cacheReadTokens,
        cacheCreationTokens: entry.cacheCreationTokens - taken.cacheCreationTokens
      };
      if (Object.values(delta).some((n) => n !== 0)) byModelSince[model] = delta;
    }
    const runs: HarnessRunSpend[] = [];
    for (const [key, run] of harnessRuns) {
      const taken = takenRuns.get(key);
      if (taken === undefined) runs.push({ ...run });
      else if (!sameRun(taken, run)) runs.push(changeOf(taken, run));
    }
    const byAccount = [...sinceByAccount.values()].map((entry) => ({ ...entry }));
    return { byModel: byModelSince, harnessRuns: runs, ...(byAccount.length === 0 ? {} : { byAccount }) };
  }

  return {
    addModelResult(report) {
      if (report.countsIn === "trace" || report.usage === undefined) return;
      const entry = byModel[report.model] ?? emptyEntry();
      addEntry(entry, entryOf(report));
      // Moved to the end, as a harness run is: the model called last is the last key.
      delete byModel[report.model];
      byModel[report.model] = entry;
      if (report.account !== undefined) addAccountSpend(sinceByAccount, report, report.account);
    },
    reportHarnessRun(run) {
      const key = run.runId === undefined ? `settled:${settledRuns++}` : `run:${run.runId}`;
      // Moved to the end: the latest report is the last entry.
      harnessRuns.delete(key);
      harnessRuns.set(key, { ...run });
    },
    total() {
      return { byModel: copyOf(byModel), harnessRuns: [...harnessRuns.values()].map((run) => ({ ...run })) };
    },
    takeSinceLastEnding() {
      const taken = since();
      takenByModel = copyOf(byModel);
      takenRuns = new Map([...harnessRuns].map(([key, run]) => [key, { ...run }]));
      sinceByAccount = new Map();
      return taken;
    },
    pending() {
      return since();
    }
  };
}

/**
 * `runs` by ledger key, each run at its last report: `run:<id>`, or
 * `<prefix>:<index>` for a run that names no id.
 */
function keyedRuns(runs: readonly HarnessRunSpend[], prefix: string): Map<string, HarnessRunSpend> {
  const keyed = new Map<string, HarnessRunSpend>();
  runs.forEach((run, i) => {
    const key = run.runId === undefined ? `${prefix}:${i}` : `run:${run.runId}`;
    keyed.delete(key);
    keyed.set(key, { ...run });
  });
  return keyed;
}

/** Add one model report to what its account spent. */
function addAccountSpend(into: Map<string, RequestAccountSpend>, report: GeneratorModelResultPayload, { provider, key }: ModelAccount): void {
  const { prompt, completion } = entryOf(report);
  const at = JSON.stringify([report.model, provider, key]);
  const was = into.get(at) ?? { model: report.model, provider, key, prompt: 0, completion: 0 };
  into.set(at, { ...was, prompt: was.prompt + prompt, completion: was.completion + completion });
}

/** Whether two reports of one run say the same. */
function sameRun(a: HarnessRunSpend, b: HarnessRunSpend): boolean {
  return (
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.costUsd === b.costUsd &&
    a.billing === b.billing &&
    a.model === b.model
  );
}

/**
 * A run reported again after an ending handed it on: its change since, so the
 * run's tokens are handed on once across endings. A count the earlier report
 * lacked is handed on whole; one the later report lacks stays `null`.
 */
function changeOf(taken: HarnessRunSpend, run: HarnessRunSpend): HarnessRunSpend {
  const minus = (now: number | null, then: number | null) => (now === null ? null : now - (then ?? 0));
  return {
    ...run,
    inputTokens: minus(run.inputTokens, taken.inputTokens),
    outputTokens: minus(run.outputTokens, taken.outputTokens),
    costUsd: minus(run.costUsd, taken.costUsd)
  };
}

/**
 * What the request's log says it spent after item `afterItemIndex`: each block
 * trace's `modelUsage`, by model, and the harness runs its `harnessSpend`
 * lists. A request whose process died mid-run settled no spend, and its
 * continuation replays the blocks the log says finished without running them
 * again, so this is what those blocks cost.
 */
export function loggedSpendOf(
  items: readonly RuntimeItem[],
  afterItemIndex: number
): { byModel: Record<string, ModelUsageEntry>; harnessRuns: HarnessRunSpend[] } {
  const byModel: Record<string, ModelUsageEntry> = {};
  const harnessRuns: HarnessRunSpend[] = [];
  for (const item of items) {
    if (item.type !== "block_trace" || item.itemIndex <= afterItemIndex) continue;
    for (const run of (item as BlockTraceItem).harnessSpend ?? []) harnessRuns.push({ ...run });
    const usage = (item as BlockTraceItem).modelUsage;
    if (usage === undefined) continue;
    addEntry((byModel[usage.model] ??= emptyEntry()), {
      prompt: Number(usage.promptTokens ?? 0),
      completion: Number(usage.completionTokens ?? 0),
      total: Number(usage.totalTokens ?? 0),
      cacheReadTokens: Number(usage.cacheReadTokens ?? 0),
      cacheCreationTokens: Number(usage.cacheCreationTokens ?? 0)
    });
  }
  return { byModel, harnessRuns };
}

/**
 * Per request store, the requests whose interrupted run is still ending in
 * this process, by how many such runs are. While one is, that run hands on
 * what the request spent through its ending, so a continuation counts that
 * spend toward its budget but must not hand it on again. A run in another
 * process, live or dead, is never in here: its continuation hands the spend on,
 * since a dead run never will.
 */
const endingInterruptedRuns = new WeakMap<object, Map<string, number>>();

/**
 * Mark `requestId`'s interrupted run as ending in this process, before its
 * record says `interrupted`, so no continuation reads that record unmarked
 * while the run can still hand its spend on.
 *
 * @returns The release, to call once the ending has handed the spend on and
 *   recorded it.
 */
export function holdInterruptedEnding(requestStore: object, requestId: string): () => void {
  // The raw store and its change-bus wrapper are one store (FIX-2426).
  let runs = endingInterruptedRuns.get(storeIdentity(requestStore));
  if (runs === undefined) endingInterruptedRuns.set(storeIdentity(requestStore), (runs = new Map()));
  runs.set(requestId, (runs.get(requestId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (runs.get(requestId) ?? 1) - 1;
    if (left > 0) runs.set(requestId, left);
    else runs.delete(requestId);
  };
}

/** Whether an interrupted run of `requestId` is still ending in this process. */
export function isInterruptedEndingHeld(requestStore: object, requestId: string): boolean {
  return endingInterruptedRuns.get(storeIdentity(requestStore))?.has(requestId) === true;
}

/** `a` and `b` added up by model, as a new map; neither is changed. */
export function sumSpend(
  a: Readonly<Record<string, ModelUsageEntry>>,
  b: Readonly<Record<string, ModelUsageEntry>>
): Record<string, ModelUsageEntry> {
  const sum = copyOf(a);
  for (const [model, entry] of Object.entries(b)) addEntry((sum[model] ??= emptyEntry()), entry);
  return sum;
}

function addEntry(entry: ModelUsageEntry, added: ModelUsageEntry): void {
  entry.prompt += added.prompt;
  entry.completion += added.completion;
  entry.total += added.total;
  entry.cacheReadTokens += added.cacheReadTokens;
  entry.cacheCreationTokens += added.cacheCreationTokens;
}

function emptyEntry(): ModelUsageEntry {
  return { prompt: 0, completion: 0, total: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
}

function copyOf(byModel: Record<string, ModelUsageEntry>): Record<string, ModelUsageEntry> {
  return Object.fromEntries(Object.entries(byModel).map(([model, entry]) => [model, { ...entry }]));
}

/**
 * One report's usage as a ledger entry. Cache fields prefer the adapter's
 * normalised ones and fall back to Anthropic's provider metadata, as the
 * trace capture reads them.
 */
function entryOf(report: GeneratorModelResultPayload): ModelUsageEntry {
  const usage = report.usage!;
  const cache = cacheTokensOf(usage, report.providerMetadata);
  return {
    prompt: Number(usage.promptTokens ?? 0),
    completion: Number(usage.completionTokens ?? 0),
    total: Number(usage.totalTokens ?? 0),
    cacheReadTokens: Number(cache.read ?? 0),
    cacheCreationTokens: Number(cache.creation ?? 0)
  };
}
