// FIX-1613.
/**
 * History summary: a long conversation keeps what it said before
 * its history window.
 *
 * `historySummary({ summarize })` returns two halves, the way memory's
 * `system()` does:
 *
 * - `capability`, installed on the generator that answers (`uses`). It holds
 *   the running summary in a session resource, gives it to the model as one
 *   context section, and starts that generator's history reads after the
 *   summary's mark, so no turn is read twice.
 * - `fold`, a step the flow runs before that generator (`.tap(fold)`). Once the
 *   oldest unfolded turn reaches the oldest quarter of the window, it folds up
 *   to a quarter of the window into the summary with the author's `summarize`
 *   block, before anything leaves. A turn that has not settled (running,
 *   suspended, parked) is kept by id and folded once it settles.
 *
 * The engine knows nothing about summaries: it opens the window
 * (`ctx.session.window`), the turn reads (`ctx.session.items.turns()`) and
 * `history({ afterRequestId })`, and records `historyStart` on each request.
 */
import { z } from "zod";
import { defineCapability } from "../capability";
import { handler } from "../blocks/handler";
import { sequencer } from "../blocks/sequencer";
import type { DefinedResource, ResourceRef } from "../types/resource";
import type { BlockDefinition } from "../types/block";
import type { HistoryTurn, LLMMessage } from "../types/scope";
import { MAX_READING_CHARS } from "./consult-session-history";
import {
  HISTORY_SUMMARY_DEFAULT,
  HISTORY_SUMMARY_NAME,
  historySummaryResource,
  historySummaryResourceNamed,
  type HistorySummaryState,
} from "./history-summary-resource";

export { historySummaryStateSchema, type HistorySummaryState } from "./history-summary-resource";

/** What `summarize` is handed on each fold. */
export type HistorySummaryInput = {
  /** The running summary so far; null on the first fold. */
  summary: string | null;
  /** The turns being folded, oldest first, as the model would have read them. */
  turns: LLMMessage[];
};

/** Ends a summary cut to the cap, so the model and the next fold know text is missing. */
const TRUNCATED_MARKER = "\n[earlier summary truncated]";

/** Opens the key points kept under a summary. */
const KEY_POINTS_HEADER = "\n\nKey points:\n";

/** Ends key points cut to the cap. */
const KEY_POINTS_CUT = "- [later key points truncated]";

/** Text no longer than `limit`; a longer one keeps its start and ends with the marker. */
function capSummary(summary: string, limit = MAX_READING_CHARS): string {
  return summary.length <= limit ? summary : `${summary.slice(0, limit - TRUNCATED_MARKER.length)}${TRUNCATED_MARKER}`;
}

/**
 * The summary to store: the summarizer's prose, then its key points, within
 * {@link MAX_READING_CHARS}. The next fold reads only what is stored, and a
 * fact can live in a key point alone, so the key points take their space first
 * and the prose is cut to what is left. Key points that alone pass the cap
 * keep the earliest whole ones that fit, then a line that marks the cut; the
 * prose is then cut to its marker.
 */
function storedSummary(summary: string, keyPoints: string[] | undefined): string {
  if (keyPoints === undefined || keyPoints.length === 0) return capSummary(summary);
  const lines = keyPoints.map((point) => `- ${point}`);
  let block = lines.join("\n");
  // Whole when it fits: space for a marker is held back only once something is cut.
  const whole = `${summary}${KEY_POINTS_HEADER}${block}`;
  if (whole.length <= MAX_READING_CHARS) return whole;
  const budget = MAX_READING_CHARS - TRUNCATED_MARKER.length - KEY_POINTS_HEADER.length;
  if (block.length > budget) {
    const kept: string[] = [];
    let used = KEY_POINTS_CUT.length;
    for (const line of lines) {
      if (used + line.length + 1 > budget) break;
      kept.push(line);
      used += line.length + 1;
    }
    block = [...kept, KEY_POINTS_CUT].join("\n");
  }
  const keyPointsBlock = `${KEY_POINTS_HEADER}${block}`;
  return `${capSummary(summary, MAX_READING_CHARS - keyPointsBlock.length)}${keyPointsBlock}`;
}

/** Any spelling of the wrapper's tag, opening or closing, that a model could read as the tag itself. */
const WRAPPER_TAG = /<(\s*\/?\s*earlier-conversation)/gi;

/**
 * The summary as the model reads it. The summary is model-written from text
 * that includes the user's, so a wrapper tag inside it is escaped (`&lt;`):
 * nothing in it can close the wrapper early and read as outside it. Capped
 * again, before escaping, for a summary stored before writes were capped; one
 * stored since is within the cap and reads whole, key points included.
 */
function wrapSummary(summary: string): string {
  // A no-op for a summary capped when stored; it caps one stored before writes were capped.
  return `<earlier-conversation>\n${capSummary(summary).replace(WRAPPER_TAG, "&lt;$1")}\n</earlier-conversation>`;
}

/** What the fold's first step decided: the turns to fold and where the mark lands. */
type FoldPlan = {
  summary: string | null;
  turns: LLMMessage[];
  /** The folds this plan read; another turn folding first discards this plan. */
  expectedFolds: number;
  /** The oldest turn after the mark now. A failed fold records it, so its leaving unfolded is seen. */
  oldestUnfolded: string | null;
  /** The oldest settled turn after the mark now, recorded the same way. */
  oldestUnfoldedSettled: string | null;
  next: Pick<
    HistorySummaryState,
    "throughRequestId" | "throughStartedAtMs" | "nextRequestId" | "nextSettledRequestId" | "pending" | "gap" | "complete"
  >;
};

export interface HistorySummaryOptions {
  /**
   * The block that writes the summary: handed the summary so far and the turns
   * to fold, returning `{ summary }`, optionally with `keyPoints`, which are kept
   * under the summary. Core's `summarizer(...)` returns that shape.
   */
  summarize: BlockDefinition<any, any>;
  /** The resource's accessor name and storage key. Default `historySummary`. */
  name?: string;
}

/**
 * Build a history summary: a capability for the generator that answers and a
 * fold step the flow runs before it.
 *
 * ```ts
 * const earlier = historySummary({
 *   summarize: summarizer({ name: "earlier-turns", granularity: "detailed" }),
 * });
 *
 * sequencer({ name: "chat", inputSchema })
 *   .tap(earlier.fold)
 *   .step(generator({ name: "answer", history: true, uses: [earlier.capability], ... }));
 * ```
 */
export function historySummary(options: HistorySummaryOptions) {
  const name = options.name ?? HISTORY_SUMMARY_NAME;
  const resource = name === HISTORY_SUMMARY_NAME ? historySummaryResource : historySummaryResourceNamed(name);
  const resources: Record<string, DefinedResource<HistorySummaryState>> = { [name]: resource };

  const capability = defineCapability({
    name,
    resources,
    presets: {
      default: ["context", "history"],
      context: {
        context: (_input, ctx) => {
          const { state } = ctx.resources[name] as ResourceRef<HistorySummaryState>;
          const window = ctx.session.window;
          // Only a conversation whose fold step never ran. A turn that waited
          // and resumed keeps its fold's first result, run before the window
          // filled: it answers with the summary there is, and the next fold
          // records the turns that left meanwhile as lost. It catches a
          // conversation that never runs the fold, not one path that skips it.
          // attempts === 0 covers states stored before foldStepRan, which read it as false.
          if (window?.startRequestId !== undefined && state.attempts === 0 && !state.foldStepRan) {
            throw new Error(
              `historySummary "${name}": turns have left the history window and no fold has run. ` +
                `Run its fold step before this generator (\`.tap(${name}.fold)\`, or on workforce's agent option ` +
                `\`hooks: { answerStarted: [${name}.fold] }\`).`
            );
          }
          return state.summary === null ? null : wrapSummary(state.summary);
        },
      },
      // The summary stands for every turn up to its mark.
      history: {
        history: (ctx) => {
          const { throughRequestId } = (ctx.resources[name] as ResourceRef<HistorySummaryState>).state;
          return throughRequestId === null ? {} : { afterRequestId: throughRequestId };
        },
      },
    },
  });

  const plan = handler({
    name: `${name}-plan`,
    inputSchema: z.unknown(),
    resources,
    execute: async (_input, ctx): Promise<FoldPlan | null> => {
      const window = ctx.session.window;
      if (window === undefined) return null;
      const { state } = ctx.resources[name];
      // Once per conversation, so a turn that finds nothing due still shows its fold step is wired.
      if (!state.foldStepRan) {
        await ctx.resources[name].updateState((stored) => ({ ...HISTORY_SUMMARY_DEFAULT, ...stored, foldStepRan: true }));
      }
      const quarter = Math.max(1, Math.floor(window.turns / 4));

      // Turns that left open earlier: fold the ones that have settled since.
      const pendingTurns = state.pending.length > 0
        ? await ctx.session.items.turns({ requestIds: state.pending })
        : [];
      const settledPending = pendingTurns.filter((t) => t.settled);
      // A pending turn read as still open stays pending, and so does the one
      // running this fold: a resumed turn cannot read itself, and it is behind
      // the mark, so no later window would fold it. One the read no longer
      // finds was deleted before it settled (retention): nothing is left to
      // fold, so it is dropped.
      const self = ctx.request.identity.id;
      const openIds = new Set(pendingTurns.filter((t) => !t.settled).map((t) => t.requestId));
      const stillPending = state.pending.filter((id) => id === self || openIds.has(id));

      const all = await ctx.session.items.turns();
      // After the mark by position, since two turns can share a start
      // millisecond: from the mark while the window holds it, else from the
      // oldest turn the last fold left unfolded, else by start time.
      const markAt = state.throughRequestId === null ? -1 : all.findIndex((t) => t.requestId === state.throughRequestId);
      const nextAt = state.nextRequestId === null ? -1 : all.findIndex((t) => t.requestId === state.nextRequestId);
      const after = markAt !== -1
        ? all.slice(markAt + 1)
        : nextAt !== -1
          ? all.slice(nextAt)
          : all.filter((t) => state.throughStartedAtMs === null || t.startedAtMs > state.throughStartedAtMs);

      // Turns lost: an oldest unfolded turn the last fold saw (any, or
      // settled) left the window unfolded (gone, or before the window's first
      // turn by start time then id, the engine's turn order; one after the
      // window was folded by a turn that started after this one loaded), or
      // the summary started after turns had already left the window. The
      // window's first turn is its start mark, not `all[0]`: a waiting turn
      // older than the window stays listed ahead of it.
      const first = window.startRequestId === undefined ? undefined : all.find((t) => t.requestId === window.startRequestId) ?? all[0];
      const beforeWindow = (t: HistoryTurn) =>
        first !== undefined &&
        (t.startedAtMs < first.startedAtMs || (t.startedAtMs === first.startedAtMs && t.requestId < first.requestId));
      const leftUnfolded = async (id: string | null): Promise<boolean> => {
        if (id === null || all.some((t) => t.requestId === id)) return false;
        const turn = (await ctx.session.items.turns({ requestIds: [id] }))[0];
        return turn === undefined || beforeWindow(turn);
      };
      const lost =
        (await leftUnfolded(state.nextRequestId)) ||
        (await leftUnfolded(state.nextSettledRequestId)) ||
        (state.attempts === 0 && window.startRequestId !== undefined);

      // This request is listed open where it started, so a fold that moves
      // past it keeps it pending; it is not a past turn, so it does not count
      // toward the window's fill.
      const due = after.filter((t) => t.requestId !== self).length > window.turns - quarter;
      // A quarter of settled turns per fold; the waiting turns among them move
      // to pending without taking a place, or enough of them could hold every
      // settled turn back until it left the window.
      let batchEnd = 0;
      for (let settled = 0; due && batchEnd < after.length && settled < quarter; batchEnd++) {
        if (after[batchEnd]!.settled) settled++;
      }
      const batch: HistoryTurn[] = after.slice(0, batchEnd);
      if (batch.length === 0 && settledPending.length === 0) return null;

      const folded = [...settledPending, ...batch.filter((t) => t.settled)];
      const pending = [...new Set([...stillPending, ...batch.filter((t) => !t.settled).map((t) => t.requestId)])];
      const last = batch.at(-1);
      const gap = state.gap || lost;
      return {
        summary: state.summary,
        turns: folded.flatMap((t) => t.messages),
        expectedFolds: state.folds,
        oldestUnfolded: after[0]?.requestId ?? state.nextRequestId,
        oldestUnfoldedSettled: after.find((t) => t.settled)?.requestId ?? state.nextSettledRequestId,
        next: {
          throughRequestId: last?.requestId ?? state.throughRequestId,
          throughStartedAtMs: last?.startedAtMs ?? state.throughStartedAtMs,
          nextRequestId: last === undefined ? state.nextRequestId : (after[batch.length]?.requestId ?? null),
          nextSettledRequestId:
            last === undefined
              ? state.nextSettledRequestId
              : (after.slice(batch.length).find((t) => t.settled)?.requestId ?? null),
          pending,
          gap,
          complete: !gap && pending.length === 0,
        },
      };
    },
  });

  const write = handler({
    name: `${name}-write`,
    inputSchema: z.object({ summary: z.string(), keyPoints: z.array(z.string()).optional() }).passthrough(),
    resources,
    execute: async (output, ctx) => {
      // Core's `summarizer` can put a fact in `keyPoints` alone: keep them
      // with the summary, so the next fold and the model both read them.
      const summary = storedSummary(output.summary, output.keyPoints);
      const decided = ctx.getBlockOutput(plan) as FoldPlan | null | undefined;
      if (decided == null) return;
      await ctx.resources[name].updateState((stored) => {
        // A retry can load a record written before all these fields had defaults.
        const state = { ...HISTORY_SUMMARY_DEFAULT, ...stored };
        // Another turn of this conversation folded first: keep its write.
        return state.folds !== decided.expectedFolds
          ? state
          : {
              ...state,
              ...decided.next,
              summary,
              folds: state.folds + 1,
              attempts: state.attempts + 1,
            };
      });
    },
  });

  const failed = handler({
    name: `${name}-failed`,
    inputSchema: z.unknown(),
    resources,
    execute: async (error, ctx) => {
      // The turn goes on with the summary it had; the next turn tries again,
      // and the fold started early enough that nothing leaves meanwhile.
      console.warn(
        `[historySummary] "${name}" fold failed; the next turn retries:`,
        error instanceof Error ? error.message : error
      );
      // The mark stays, but what this turn learned does not wait for a fold
      // that may never succeed: the oldest unfolded turn, so its leaving is
      // seen, and any turns already lost.
      const decided = ctx.getBlockOutput(plan) as FoldPlan | null | undefined;
      await ctx.resources[name].updateState((stored) => {
        const state = { ...HISTORY_SUMMARY_DEFAULT, ...stored };
        return decided == null || state.folds !== decided.expectedFolds
          ? { ...state, attempts: state.attempts + 1 }
          : {
              ...state,
              attempts: state.attempts + 1,
              nextRequestId: decided.oldestUnfolded,
              nextSettledRequestId: decided.oldestUnfoldedSettled,
              gap: decided.next.gap,
              complete: !decided.next.gap && state.pending.length === 0,
            };
      });
    },
  });

  const fold = sequencer({ name: `${name}-fold`, inputSchema: z.unknown() })
    .step(plan)
    .stepIf(
      (planned: FoldPlan | null) => planned !== null,
      (planned: FoldPlan | null) => ({ summary: planned!.summary, turns: planned!.turns }) satisfies HistorySummaryInput,
      options.summarize
    )
    // Only after a summary ran: a skipped step passes the plan (or null) on.
    .stepIf((value: unknown) => value != null && !("next" in (value as object)), write)
    .rescue([{ block: failed }]);

  return { capability, fold, resource };
}
