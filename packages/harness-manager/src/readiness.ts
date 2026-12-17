/**
 * Harness readiness: which coding harnesses can run on this machine, and what
 * to do about one that can't.
 *
 * A host hands {@link harnessReadiness} one core `HarnessReadinessCheck` per
 * harness (`checkClaudeCodeReadiness`, `checkCodexReadiness`,
 * `checkCursorReadiness`). The rows feed {@link formatHarnessReadiness} (the
 * start log and the coordinator's context), {@link harnessReadinessView} (a
 * screen's chips), {@link harnessReadinessMixin} (a coordinator context
 * entry) and `refusal(harness)` (a coding flow's gate before a task starts).
 *
 * - **Never fatal.** `read()` never throws. A check that throws, rejects or
 *   passes `timeoutMs` is a not-ready row with `unanswered: true`.
 * - **No poll.** A check runs on the first read, on a `refresh`, and from
 *   `refusal` for a harness last read as not ready. Concurrent runs of one
 *   harness's check share one call.
 * - **Nothing is stored.** Readiness is this machine's state, held in memory.
 */
import { defineMixin, defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import { harnessModelLabel, type HarnessModel, type HarnessReadiness, type HarnessReadinessCheck } from "@flow-state-dev/core/harness";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { answerWithin } from "./answer-within";
import { singleFlight } from "./single-flight";
import { chosenHarness, readyAgents } from "./chosen-harness";
import { CODE_WITH_FIELD } from "./code-with-field";
import { requestHostOf } from "@flow-state-dev/core/internal";

/** How long a check may take before it reads as unanswered: 30 s, a cold Codex start. */
export const READINESS_CHECK_TIMEOUT_MS = 30_000;

/** One harness a host offers, and how to check it. */
export interface HarnessReadinessSlot {
  /** The name the user sees (`Codex`). Defaults to the harness's key. */
  label?: string;
  /** The harness's own check, from its integration package. */
  check: HarnessReadinessCheck;
}

/** One harness's readiness, as last read. */
export const harnessReadinessViewSchema = z.object({
  /** The harness's key, as the host names it (`codex`). */
  harness: z.string(),
  /** The name the user sees. */
  label: z.string(),
  ready: z.boolean(),
  /** What is wrong, for the user. `null` when ready. */
  reason: z.string().nullable(),
  /** What to do about it. `null` when ready, or when the check named nothing. */
  remedy: z.string().nullable(),
  /** The check got no answer, so nothing is known either way. */
  unanswered: z.boolean(),
  /** What a run signs in with: a `login` or an `api-key`. `null` when not ready, or when the harness can't tell. */
  credential: z.enum(["login", "api-key"]).nullable(),
  /**
   * Who a login is signed in as (an email or a plan name), when the harness
   * reports it. `null` otherwise. The in-process read always has it; the view
   * gives it out only when the host opts in ({@link HarnessReadinessViewOptions}),
   * since every caller the flow signs in reads the view.
   */
  account: z.string().nullable(),
  /** When the check finished, in epoch ms. */
  checkedAt: z.number(),
});

export type HarnessReadinessView = z.infer<typeof harnessReadinessViewSchema>;

/** Options for {@link harnessReadiness}. */
export interface HarnessReadinessOptions {
  /** How long one check may take. Default {@link READINESS_CHECK_TIMEOUT_MS}. */
  timeoutMs?: number;
  /**
   * The host's stop. Once it aborts, every check running is aborted, whichever
   * read started it, and reads as unanswered once it settles; a check started
   * after it reads that way at once.
   */
  signal?: AbortSignal;
}

/** What {@link HarnessReadinessRead.read} is asked for. */
export interface ReadReadinessOptions {
  /** Run the checks again: every harness (`true`), or one by its key. Default: the kept rows. */
  refresh?: boolean | string;
}

/** The kept readiness of a host's harnesses. */
export interface HarnessReadinessRead {
  /** The harnesses' keys, in the order the host gave them. */
  readonly harnesses: readonly string[];
  /**
   * Every harness's row, in {@link harnesses} order. Runs a check for any
   * harness with no row yet, and for those `refresh` names. Never throws.
   */
  read(options?: ReadReadinessOptions): Promise<HarnessReadinessView[]>;
  /**
   * Why a task on `harness` can't start, as a sentence that names it and
   * says what to do, or `undefined` when it can. A ready row answers without
   * a check; a not-ready or missing one gets one fresh check, so a sign-in
   * made since the last read counts. A harness the host didn't name answers `undefined`:
   * there is nothing to check.
   */
  refusal(harness: string): Promise<string | undefined>;
}

/**
 * Keep the readiness of a host's harnesses (see the file header).
 *
 * @param slots One check per harness, keyed by the harness's name.
 * @throws When no harness is given.
 */
export function harnessReadiness(
  slots: Readonly<Record<string, HarnessReadinessSlot>>,
  options: HarnessReadinessOptions = {},
): HarnessReadinessRead {
  const harnesses = Object.keys(slots);
  if (harnesses.length === 0) throw new Error("harnessReadiness: no harness to check.");
  const timeoutMs = options.timeoutMs ?? READINESS_CHECK_TIMEOUT_MS;
  const rows = new Map<string, HarnessReadinessView>();
  const once = singleFlight<HarnessReadinessView>();

  const run = (harness: string): Promise<HarnessReadinessView> =>
    once(harness, () => {
      const slot = slots[harness]!;
      return checkWithin(slot.check, timeoutMs, options.signal).then((answer) => {
        const row = rowOf(harness, slot.label ?? harness, answer, Date.now());
        rows.set(harness, row);
        return row;
      });
    });

  const read: HarnessReadinessRead["read"] = async (asked = {}) => {
    const refresh = asked.refresh;
    return Promise.all(
      harnesses.map((harness) => {
        const kept = rows.get(harness);
        const again = refresh === true || refresh === harness;
        return kept !== undefined && !again ? kept : run(harness);
      }),
    );
  };

  return {
    harnesses,
    read,
    async refusal(harness) {
      if (!(harness in slots)) return undefined;
      if (rows.get(harness)?.ready === true) return undefined;
      // No row, or a not-ready one: either way one fresh check answers.
      const row = await run(harness);
      return row.ready ? undefined : refusalOf(row);
    },
  };
}

/** A task's refusal on a harness that isn't ready, or whose check got no answer. */
function refusalOf(row: HarnessReadinessView): string {
  const why = `${withStop(row.reason ?? "its check failed")}${remedyOf(row)}`;
  return row.unanswered
    ? `Couldn't tell whether ${row.label} is set up on this machine: ${why} Try starting the task again in a moment.`
    : `${row.label} isn't set up on this machine: ${why} Then start the task again.`;
}

/** The row's remedy as a trailing sentence, or nothing. */
function remedyOf(row: HarnessReadinessView): string {
  return row.remedy === null ? "" : ` ${withStop(row.remedy)}`;
}

/** `text` ending in one full stop. */
function withStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Run one check, reading a throw, a rejection or a timeout as not ready. `stop` aborts the check too. */
function checkWithin(check: HarnessReadinessCheck, timeoutMs: number, stop?: AbortSignal): Promise<HarnessReadiness> {
  return answerWithin<HarnessReadiness>(
    ({ signal }) => check({ signal: stop === undefined ? signal : AbortSignal.any([signal, stop]) }),
    timeoutMs,
    () => ({ ready: false, reason: `The check did not answer within ${timeoutMs / 1000} s`, unanswered: true }),
    (error) => ({ ready: false, reason: `The check failed: ${messageOf(error)}`, unanswered: true }),
  );
}

/** A row from one check's answer. */
function rowOf(harness: string, label: string, answer: HarnessReadiness, checkedAt: number): HarnessReadinessView {
  if (answer.ready) {
    return {
      harness,
      label,
      ready: true,
      reason: null,
      remedy: null,
      unanswered: false,
      credential: answer.credential ?? null,
      account: answer.account ?? null,
      checkedAt,
    };
  }
  return {
    harness,
    label,
    ready: false,
    reason: answer.reason,
    remedy: answer.remedy ?? null,
    unanswered: answer.unanswered === true,
    credential: null,
    account: null,
    checkedAt,
  };
}

/** The message a thrown value is shown with. */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  const text = String(error);
  return text === "" ? "no message" : text;
}

/**
 * The rows as text: one line per harness, `✓ Cursor`,
 * `✗ Codex: <reason>. <remedy>.`, or `? Claude Code: <reason>.` for a check
 * that got no answer, under a heading. The start log and the coordinator's
 * context both print this.
 */
export function formatHarnessReadiness(rows: readonly HarnessReadinessView[]): string {
  const lines = rows.map((row) => {
    if (row.ready) return `✓ ${row.label}`;
    return `${row.unanswered ? "?" : "✗"} ${row.label}: ${withStop(row.reason ?? "its check failed")}${remedyOf(row)}`;
  });
  return ["Coding harnesses on this machine:", ...lines].join("\n");
}

/** What the readiness view takes: `refresh: true` is Re-check; `sessionId` reads the mark for that conversation. */
const readinessViewInputSchema = z.object({ refresh: z.boolean().optional(), sessionId: z.string().min(1).optional() });

/** What the readiness view answers: one row per harness, keyed by harness, each saying whether it is the chosen agent. */
const readinessViewOutputSchema = z.array(
  harnessReadinessViewSchema.extend({
    /** The agent a coding task filed now runs on (`chosenHarness`): the conversation's pick, else the app's default. At most one row; none while nothing is chosen. */
    chosen: z.boolean(),
  }),
);

/** The readiness view, as {@link harnessReadinessView} builds it. Import as a type in client code. */
export type HarnessReadinessViewDefinition = ViewDefinition<
  BlockDefinition<typeof readinessViewInputSchema, typeof readinessViewOutputSchema>,
  "user"
>;

/** Options for {@link harnessReadinessView}. */
export interface HarnessReadinessViewOptions {
  /**
   * Give each entry's `account` (an email or plan) to callers. Default false:
   * every caller the flow signs in reads the view, so only a host whose one
   * user is the machine's owner turns it on. The credential kind is always given.
   */
  exposeAccount?: boolean;
  /** The app's default agent (the harness kit's `defaultHarness`), marked `chosen` where no pick names another. */
  defaultHarness?: string;
}

/**
 * The *Code with* pick's harness in the conversation `sessionId`, read as the caller's own session;
 * `undefined` for none, a session that isn't the caller's, or a host that can't read sessions.
 */
async function pickIn(ctx: BlockContext, sessionId: string): Promise<string | undefined> {
  const sessions = requestHostOf(ctx)?.sessions;
  if (sessions === undefined) return undefined;
  // `read` answers readonly fields alone; a turn-written pick is read from the list, which owns the same rule.
  const listed = (await sessions.list({ ids: [sessionId] })).sessions[0];
  const pick = listed?.state[CODE_WITH_FIELD] as { harness?: unknown } | undefined;
  return typeof pick?.harness === "string" ? pick.harness : undefined;
}

/**
 * The readiness read, as a user-scope view a host installs on a flow:
 * `views: { readiness: harnessReadinessView(readiness) }`. A screen reads it
 * with no session (`harnessReadinessViewRef` from `/browser`); input
 * `{ refresh: true }` is Re-check. Answers one {@link HarnessReadinessView} per
 * harness. The rows are this machine's, so the view reads no resource.
 *
 * Each entry's `account` is `null` unless `options.exposeAccount` is set: it
 * names whoever this machine is signed in as, and every caller reads the view.
 */
export function harnessReadinessView(readiness: HarnessReadinessRead, options: HarnessReadinessViewOptions = {}): HarnessReadinessViewDefinition {
  const shown = options.exposeAccount === true ? (entry: HarnessReadinessView) => entry : (entry: HarnessReadinessView) => ({ ...entry, account: null });
  return defineView({
    scope: "user",
    key: (readiness) => readiness.harness,
    description:
      "Which coding harnesses can run on this machine, and what to do about one that can't. " +
      "`refresh: true` checks them again.",
    block: handler({
      name: "harness-readiness",
      inputSchema: readinessViewInputSchema,
      outputSchema: readinessViewOutputSchema,
      execute: async (input, ctx) => {
        const entries = await readiness.read({ refresh: input.refresh === true });
        const chosen = chosenHarness({ pick: input.sessionId === undefined ? undefined : await pickIn(ctx, input.sessionId), setting: options.defaultHarness });
        return entries.map((entry) => ({ ...shown(entry), chosen: entry.harness === chosen }));
      },
    }),
  }) as HarnessReadinessViewDefinition;
}

/** The guidance under the rows in the coordinator's context. */
export const READINESS_GUIDANCE =
  "File coding work only on a harness marked ✓. If the user asks for one marked ✗, don't start it there: " +
  "say it isn't set up and what to run, and offer a ready one. One marked ? didn't answer its check: say so, and offer a ready one. " +
  "If the user says they have just set a harness up, start the task: starting it checks that harness again.";

/**
 * The line under the rows naming the app's default coder, by its label, so
 * the coordinator starts coding work there unless the user names another.
 */
function defaultCoderLine(label: string): string {
  return `${label} is this app's default coder: start coding work on the coding worker that runs on ${label}, unless the user names another.`;
}

/**
 * The line under the rows naming the conversation's *Code with* pick, by its
 * harness's label, in place of the default coder's: coding work runs there,
 * and a coder the user names in words is picked in *Code with*, never filed.
 */
function pickedCoderLine(label: string, model: HarnessModel | undefined): string {
  const on = model === undefined ? label : `${label}, model ${harnessModelLabel(model)}`;
  return (
    `Coding work in this conversation runs on ${on}, the coder the user picked in Code with. Don't ask which coder, and don't pick another: ` +
    `a coding task you file runs there. If the user names another coder in words, tell them to pick it in Code with. ` +
    `If ${label} is marked ✗, file nothing: say what to run, or ask them to pick a ready one.`
  );
}

/**
 * The line under the rows when no agent is chosen (no pick, no default): name
 * the ready agents and ask for a pick, since a filing before one is refused.
 */
function unchosenLine(entries: readonly HarnessReadinessView[]): string {
  const which = readyAgents(entries) ?? "none is ready on this machine";
  return (
    `No coding agent is chosen in this conversation: ${which}. Before you file coding work, ask the user to pick one in Code with; ` +
    `a coding task filed before that is refused, unless the worker it is for names its own agent (\`harness:\`).`
  );
}

/** The *Code with* pick a turn's filings run on, as the harness kit resolves it for the turn's session; `undefined` for none. */
export type CodeWithPickOf = (ctx: BlockContext) => Promise<{ readonly harness: string; readonly model?: HarnessModel } | undefined>;

/**
 * The readiness rows in a generator's context, for a host's coordinator:
 * `uses: [harnessReadinessMixin(readiness)]`. Reads the kept rows; they
 * move on a Re-check, or a task start through `refusal` on a harness not
 * marked ready.
 *
 * @param defaultHarness The app's default coder, by harness id, named under
 *   the rows by its row's label. Omitted, or a harness with no row, names none.
 * @param pickOf The turn's *Code with* pick, named in place of the default by
 *   its row's label. A pick whose harness has no row names nothing.
 */
export function harnessReadinessMixin(readiness: HarnessReadinessRead, defaultHarness?: string, pickOf?: CodeWithPickOf) {
  return defineMixin({
    name: "harness-manager:readiness",
    presets: {
      context: {
        context: [
          async (_input: unknown, ctx: BlockContext) => {
            const entries = await readiness.read();
            const labelOf = (harness: string | undefined) => entries.find((entry) => entry.harness === harness)?.label;
            const pick = await pickOf?.(ctx);
            // The one order (`chosenHarness`): the pick, then the app's default; with neither, nothing is chosen.
            // A worker's own `harness:` is that worker's, not the conversation's, so it marks nothing here.
            const chosen = chosenHarness({ pick: pick?.harness, setting: defaultHarness });
            const label = labelOf(chosen);
            const named =
              chosen === undefined
                ? `\n\n${unchosenLine(entries)}`
                : label === undefined
                  ? ""
                  : pick !== undefined
                    ? `\n\n${pickedCoderLine(label, pick.model)}`
                    : `\n\n${defaultCoderLine(label)}`;
            return { harnessReadiness: `${formatHarnessReadiness(entries)}${named}\n\n${READINESS_GUIDANCE}` };
          },
        ],
      },
      default: ["context"],
    },
  });
}
