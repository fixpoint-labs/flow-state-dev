// FIX-1613, FIX-2174.
/**
 * History summary: a long conversation keeps what it said before
 * its history window, and keeps going past the model's context window.
 *
 * `historySummary({ summarize, foldAt? })` returns the halves the way memory's
 * `system()` does:
 *
 * - `mixin`, installed on the generator that answers (`uses`). It holds
 *   the running summary in a session resource, gives it to the model as one
 *   context section, and starts that generator's history reads after the
 *   summary's mark, so no turn is read twice.
 * - `fold`, the step that folds (`.tap(fold)` before that generator, or
 *   beside it through `answering`). Once the oldest unfolded turn reaches the
 *   oldest quarter of the window, it folds up to a quarter of the window into
 *   the summary with the author's `summarize` block, before anything leaves;
 *   with `foldAt`, also once the summary and the turns after its mark pass the
 *   token budget. A turn that has not settled (running, suspended, parked) is
 *   kept by id and folded once it settles.
 * - `answering(answer)`, the wrapper that runs the fold beside the answer and
 *   compacts and answers once more when the answer's first model call
 *   overflows the model's window.
 * - `compact`, which folds every settled turn on request, with optional
 *   instructions for the summarize block.
 *
 * Every fold lands through one write, only if no other fold landed since its
 * plan read, and is counted by why it ran (`foldsBy`). A fold moves the mark;
 * it never deletes a stored item.
 *
 * The engine knows nothing about summaries: it opens the window
 * (`ctx.session.window`), the turn reads (`ctx.session.items.turns()`) and
 * `history({ afterRequestId })`, and records `historyStart` on each request.
 */
import { z } from "zod";
import { defineMixin } from "../mixin";
import { handler } from "../blocks/handler";
import { sequencer } from "../blocks/sequencer";
import type { DefinedResource, ResourceRef } from "../types/resource";
import type { BlockContext, BlockDefinition, BlockInput, BlockOutput } from "../types/block";
import type { HistoryTurn, LLMMessage } from "../types/scope";
import type { TokenCounter } from "../types/tokens";
import { estimateTokenCounter } from "../adapters/token-counter";
import { ContextLengthError } from "../errors/context-length-error";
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
  /** What a `compact` was asked to keep or stress, for the summarize block to follow. */
  instructions?: string;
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

/** Why a fold ran; each reason is counted in the summary's `foldsBy`. */
export type HistorySummaryFoldReason = keyof HistorySummaryState["foldsBy"];

/** What a fold's plan decided: the turns to fold and where the mark lands. */
type FoldPlan = {
  summary: string | null;
  turns: LLMMessage[];
  /** Why this fold runs, counted once its write lands. */
  reason: HistorySummaryFoldReason;
  /** A compact's instructions for the summarize block. */
  instructions?: string;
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

/** The turns after the mark as a plan reads them, and what the summary's record says about them. */
type TurnsAfterMark = {
  after: HistoryTurn[];
  /** Turns held pending that have settled since: folded first. */
  settledPending: HistoryTurn[];
  /** Pending turns that stay pending. */
  stillPending: string[];
  /** Turns left the window unsummarized since the last fold. */
  lost: boolean;
};

/**
 * The model the budget is counted for. The fold doesn't know which model
 * answers; the estimate's default ratio is the one any unlisted model gets.
 */
const COUNT_MODEL = "intent/utility";

/**
 * What the answer's first attempt passes on when it overflowed on its first
 * model call: the wrapper compacts and answers again. Read by shape, since a
 * resumed request hands the recorded value back, not this object.
 */
const OVERFLOWED = { historySummaryOverflowed: true } as const;

function isOverflowed(value: unknown): boolean {
  return typeof value === "object" && value !== null && (value as { historySummaryOverflowed?: unknown }).historySummaryOverflowed === true;
}

/** Most summarize calls one compact makes; each folds at least one turn, so a window's worth fits. */
const MAX_COMPACT_PASSES = 200;

/**
 * What `compact` takes: optional instructions the summarize block is handed.
 * Other keys pass through, so the answer's overflow marker reaches the plan
 * and the compact counts as `overflow`, not `manual`.
 */
const compactInputSchema = z.object({ instructions: z.string().optional() }).passthrough().optional();

/** The summary's public face, as its client view exposes it: what `compact` returns. */
export type HistorySummaryView = Pick<HistorySummaryState, "throughRequestId" | "complete" | "folds" | "foldsBy">;

/** A turn's size as the model would read it. */
async function turnTokens(counter: TokenCounter, turn: HistoryTurn): Promise<number> {
  return turn.messages.length === 0 ? 0 : counter.countMessages(turn.messages, COUNT_MODEL);
}

/**
 * Read the turns after the summary's mark, and which pending turns have
 * settled; `null` when the request loaded no history window.
 */
async function readTurnsAfterMark(
  ctx: Pick<BlockContext, "session" | "request">,
  state: HistorySummaryState
): Promise<TurnsAfterMark | null> {
  const window = ctx.session.window;
  if (window === undefined) return null;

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

  return { after, settledPending, stillPending, lost };
}

/**
 * The plan that folds the turns after the mark up to `batchEnd`, plus any
 * pending turns that settled; `null` when that is nothing. The waiting turns
 * in the batch move to pending, and the mark moves past them.
 */
function planFrom(
  state: HistorySummaryState,
  read: TurnsAfterMark,
  batchEnd: number,
  reason: HistorySummaryFoldReason,
  instructions?: string
): FoldPlan | null {
  const { after, settledPending, stillPending, lost } = read;
  const batch: HistoryTurn[] = after.slice(0, batchEnd);
  if (batch.length === 0 && settledPending.length === 0) return null;

  const folded = [...settledPending, ...batch.filter((t) => t.settled)];
  const pending = [...new Set([...stillPending, ...batch.filter((t) => !t.settled).map((t) => t.requestId)])];
  const last = batch.at(-1);
  const gap = state.gap || lost;
  return {
    summary: state.summary,
    turns: folded.flatMap((t) => t.messages),
    reason,
    ...(instructions !== undefined ? { instructions } : {}),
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
}

/** The summarize block's input for a plan. */
function summarizeInput(planned: FoldPlan): HistorySummaryInput {
  return {
    summary: planned.summary,
    turns: planned.turns,
    ...(planned.instructions !== undefined ? { instructions: planned.instructions } : {}),
  };
}

export interface HistorySummaryOptions {
  /**
   * The block that writes the summary: handed the summary so far and the turns
   * to fold (and a compact's `instructions`, when given), returning
   * `{ summary }`, optionally with `keyPoints`, which are kept under the
   * summary. Core's `summarizer(...)` returns that shape.
   */
  summarize: BlockDefinition<any, any>;
  /** The resource's accessor name and storage key. Default `historySummary`. */
  name?: string;
  /**
   * Fold by size as well as by turn count. Once the summary and the turns
   * after its mark pass `tokens`, counted with the flow's token counter
   * (`ctx.tokenCounter`, an estimate by default), the fold folds the oldest
   * settled turns until about three quarters of it is left: a quarter early,
   * like the turn trigger. It also sizes `compact`'s batches: each summarize
   * call is handed at most a quarter of it in turns. Not the history read's
   * `limit: { tokens }`, which drops turns instead of folding them.
   */
  foldAt?: { tokens: number };
}

/**
 * Build a history summary: a mixin for the generator that answers, a fold
 * step, `answering(answer)` that runs the fold beside the answer and
 * recovers an overflow, and `compact`.
 *
 * ```ts
 * const earlier = historySummary({
 *   summarize: summarizer({ name: "earlier-turns", granularity: "detailed" }),
 *   foldAt: { tokens: 100_000 },
 * });
 *
 * sequencer({ name: "chat", inputSchema })
 *   .step(earlier.answering(generator({ name: "answer", history: true, uses: [earlier.mixin], ... })));
 * ```
 */
export function historySummary(options: HistorySummaryOptions) {
  const name = options.name ?? HISTORY_SUMMARY_NAME;
  const resource = name === HISTORY_SUMMARY_NAME ? historySummaryResource : historySummaryResourceNamed(name);
  const resources: Record<string, DefinedResource<HistorySummaryState>> = { [name]: resource };
  const foldAt = options.foldAt;
  if (foldAt !== undefined && !(Number.isFinite(foldAt.tokens) && foldAt.tokens > 0)) {
    throw new Error(`historySummary "${name}": foldAt.tokens must be a positive number, got ${String(foldAt.tokens)}.`);
  }

  // The mark of the summary each answer's prompt holds, read where the
  // summary was: a fold that lands beside the answer between its context and
  // its history reads would otherwise move the history past turns that
  // summary does not hold.
  const markGiven = new WeakMap<object, string | null>();

  const mixin = defineMixin({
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
          // `answering` records the step before it starts the fold beside the answer.
          if (window?.startRequestId !== undefined && state.attempts === 0 && !state.foldStepRan) {
            throw new Error(
              `historySummary "${name}": turns have left the history window and no fold has run. ` +
                `Wrap this generator in \`${name}.answering(...)\`, or run its fold step before it ` +
                `(\`.tap(${name}.fold)\`, or on workforce's agent option \`hooks: { answerStarted: [${name}.fold] }\`).`
            );
          }
          markGiven.set(ctx, state.throughRequestId);
          return state.summary === null ? null : wrapSummary(state.summary);
        },
      },
      // The summary stands for every turn up to its mark.
      history: {
        history: (ctx) => {
          const throughRequestId = markGiven.has(ctx)
            ? (markGiven.get(ctx) as string | null)
            : (ctx.resources[name] as ResourceRef<HistorySummaryState>).state.throughRequestId;
          return throughRequestId === null ? {} : { afterRequestId: throughRequestId };
        },
      },
    },
  });

  /** Once per conversation, so a turn that finds nothing due still shows its fold step is wired. */
  const recordFoldStep = async (ref: ResourceRef<HistorySummaryState>) => {
    if (!ref.state.foldStepRan) {
      await ref.updateState((stored) => ({ ...HISTORY_SUMMARY_DEFAULT, ...stored, foldStepRan: true }));
    }
  };

  const plan = handler({
    name: `${name}-plan`,
    inputSchema: z.unknown(),
    resources,
    execute: async (_input, ctx): Promise<FoldPlan | null> => {
      const window = ctx.session.window;
      if (window === undefined) return null;
      const { state } = ctx.resources[name];
      await recordFoldStep(ctx.resources[name]);
      const read = await readTurnsAfterMark(ctx, state);
      if (read === null) return null;
      const { after } = read;
      const self = ctx.request.identity.id;
      const quarter = Math.max(1, Math.floor(window.turns / 4));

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
      let reason: HistorySummaryFoldReason = "turns";

      // The budget: the summary and every turn after its mark, as the model
      // would read them. Past it, the oldest settled turns fold until about
      // three quarters is left, so the fold starts a quarter early.
      if (foldAt !== undefined) {
        const counter = ctx.tokenCounter ?? estimateTokenCounter;
        const sizes = await Promise.all(after.map((t) => turnTokens(counter, t)));
        let left = (state.summary === null ? 0 : await counter.count(state.summary, COUNT_MODEL)) +
          sizes.reduce((sum, size) => sum + size, 0);
        if (left > foldAt.tokens) {
          let end = 0;
          for (let i = 0; i < after.length && left > foldAt.tokens * 0.75; i++) {
            if (!after[i]!.settled) continue;
            left -= sizes[i]!;
            end = i + 1;
          }
          if (end > batchEnd) {
            batchEnd = end;
            if (!due) reason = "tokens";
          }
        }
      }
      return planFrom(state, read, batchEnd, reason);
    },
  });

  /** The write a plan's summary lands through: only if no other fold landed since the plan read. */
  const writeFor = (planned: BlockDefinition<any, any>, writeName: string) =>
    handler({
      name: writeName,
      inputSchema: z.object({ summary: z.string(), keyPoints: z.array(z.string()).optional() }).passthrough(),
      resources,
      execute: async (output, ctx) => {
        // Core's `summarizer` can put a fact in `keyPoints` alone: keep them
        // with the summary, so the next fold and the model both read them.
        const summary = storedSummary(output.summary, output.keyPoints);
        const decided = ctx.getBlockOutput(planned) as FoldPlan | null | undefined;
        if (decided == null) return;
        await ctx.resources[name].updateState((stored) => {
          // A retry can load a record written before all these fields had defaults.
          const state = { ...HISTORY_SUMMARY_DEFAULT, ...stored };
          // Another fold of this conversation landed first: keep its write.
          return state.folds !== decided.expectedFolds
            ? state
            : {
                ...state,
                ...decided.next,
                summary,
                folds: state.folds + 1,
                foldsBy: { ...state.foldsBy, [decided.reason]: state.foldsBy[decided.reason] + 1 },
                attempts: state.attempts + 1,
              };
        });
      },
    });
  const write = writeFor(plan, `${name}-write`);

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
    .stepIf((planned: FoldPlan | null) => planned !== null, (planned: FoldPlan | null) => summarizeInput(planned!), options.summarize)
    // Only after a summary ran: a skipped step passes the plan (or null) on.
    .stepIf((value: unknown) => value != null && !("next" in (value as object)), write)
    .rescue([{ block: failed }]);

  /**
   * Fold every settled turn after the mark, a batch per summarize call, each
   * handed the summary so far: at most a quarter of `foldAt` in turns, or a
   * quarter of the window's turns without one (the turn fold's batch). A
   * turn bigger than the batch goes alone. A turn still open stays pending.
   * Each batch lands through the fold's write; one another fold beat is
   * planned again from the summary it left, so the compact ends compacted.
   * Counted `manual`, or `overflow` when the answer's overflow ran it.
   */
  const planAll = handler({
    name: `${name}-compact-plan`,
    inputSchema: z.unknown(),
    resources,
    execute: async (_input, ctx): Promise<FoldPlan | null> => {
      const window = ctx.session.window;
      if (window === undefined) return null;
      const { state } = ctx.resources[name];
      const read = await readTurnsAfterMark(ctx, state);
      if (read === null) return null;
      const counter = ctx.tokenCounter ?? estimateTokenCounter;
      const limit = foldAt !== undefined ? foldAt.tokens / 4 : Math.max(1, Math.floor(window.turns / 4));
      const sizeOf = async (turn: HistoryTurn) => (foldAt !== undefined ? turnTokens(counter, turn) : 1);
      const [pendingSizes, afterSizes] = await Promise.all([
        Promise.all(read.settledPending.map(sizeOf)),
        Promise.all(read.after.map((turn) => (turn.settled ? sizeOf(turn) : 0))),
      ]);
      let taken = 0;
      let used = 0;
      const fits = (size: number): boolean => {
        if (taken > 0 && used + size > limit) return false;
        taken += 1;
        used += size;
        return true;
      };
      // Turns that settled after waiting come first and count toward the
      // batch; those past it stay pending for the next pass.
      let pendingTaken = 0;
      while (pendingTaken < pendingSizes.length && fits(pendingSizes[pendingTaken]!)) pendingTaken++;
      let batchEnd = 0;
      for (let i = 0; pendingTaken === pendingSizes.length && i < read.after.length; i++) {
        if (!read.after[i]!.settled) continue;
        if (!fits(afterSizes[i]!)) break;
        batchEnd = i + 1;
      }
      const batch: TurnsAfterMark = {
        ...read,
        settledPending: read.settledPending.slice(0, pendingTaken),
        stillPending: [...read.stillPending, ...read.settledPending.slice(pendingTaken).map((t) => t.requestId)],
      };
      // The compact's own input, the same on every pass: its instructions,
      // or the marker the answer's overflow hands it.
      const input = ctx.parent?.input;
      const reason: HistorySummaryFoldReason = isOverflowed(input) ? "overflow" : "manual";
      const instructions = (input as z.infer<typeof compactInputSchema>)?.instructions;
      return planFrom(state, batch, batchEnd, reason, instructions);
    },
  });
  const writeAll = writeFor(planAll, `${name}-compact-write`);
  const compacted = handler({
    name: `${name}-compacted`,
    inputSchema: z.unknown(),
    resources,
    execute: (_input, ctx): HistorySummaryView => {
      const { throughRequestId, complete, folds, foldsBy } = { ...HISTORY_SUMMARY_DEFAULT, ...ctx.resources[name].state };
      return { throughRequestId, complete, folds, foldsBy };
    },
  });
  const compact = sequencer({ name: `${name}-compact`, inputSchema: compactInputSchema })
    .step(planAll)
    .stepIf((planned: FoldPlan | null) => planned !== null, (planned: FoldPlan | null) => summarizeInput(planned!), options.summarize)
    .stepIf((value: unknown) => value != null, writeAll)
    // Again while a pass found turns to fold: a pass that found none passes its `null` plan on.
    .loopBack(planAll.name, { when: (value) => value !== null, maxIterations: MAX_COMPACT_PASSES })
    .step(compacted);

  const placed = handler({
    name: `${name}-placed`,
    inputSchema: z.unknown(),
    resources,
    execute: async (_input, ctx) => {
      // Before the fold starts beside the answer, so the answer's check for a
      // missing fold never reads the record ahead of the fold's plan.
      await recordFoldStep(ctx.resources[name]);
    },
  });

  const overflowed = handler({
    name: `${name}-overflowed`,
    inputSchema: z.unknown(),
    execute: (error) => {
      // Only an overflow on the answer's first model call is answered again:
      // after a step or a tool ran, it would run again and repeat its items.
      if (!(error instanceof ContextLengthError) || error.firstModelCall !== true) throw error;
      return OVERFLOWED;
    },
  });

  /**
   * Wrap the generator that answers: the fold runs beside it, as a side
   * chain, and the answer starts at once. When the answer's first model call
   * overflows the model's window (`ContextLengthError`), the wrapper waits for
   * that fold (`.waitForSideChain()`), compacts every settled turn (reason
   * `overflow`) and runs the answer once more with the input it first had.
   * An overflow after a tool ran, or on that second run, fails the turn with
   * the `ContextLengthError`.
   */
  const answering = <TAnswer extends BlockDefinition<any, any>>(answer: TAnswer) => {
    const attempt = sequencer({ name: `${name}-answer`, inputSchema: z.unknown() })
      .step(answer)
      .rescue([{ when: [ContextLengthError], block: overflowed }]);
    const again = sequencer({ name: `${name}-answer-again`, inputSchema: z.unknown() })
      .step(compact)
      // The wrapper's input: what the answer was first handed.
      .step((_value, ctx) => ctx.parent?.input, answer);
    return sequencer({ name: `${name}-answering`, inputSchema: z.unknown() })
      .tap(placed)
      .sideChain(fold)
      .step(attempt)
      .exitIf((value) => !isOverflowed(value))
      .waitForSideChain()
      .step(again) as unknown as BlockDefinition<any, any, BlockInput<TAnswer>, BlockOutput<TAnswer>>;
  };

  return { mixin, fold, compact, answering, resource };
}
