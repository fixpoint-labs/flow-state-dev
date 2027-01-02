/**
 * The coding-harness contract. A harness is a coding agent driven as a block: it takes a
 * prompt, runs to completion in its own loop, and returns a handle describing the run.
 *
 * Vendor-neutral: a harness's own extras belong on its extension of these shapes. Abort is not
 * a field: a conforming harness forwards the block's `ctx.signal` into whatever cancels its
 * run, and a cancelled run throws. Nothing here enforces that.
 */
import { z } from "zod";
import type { BlockContext, BlockDefinition, InternalBlockContext } from "./block";
import type { AnyResourceRef } from "./resource";
import type { ModelUsageEntry } from "./flow";
import { findModelEntry, modelPricingEstimator } from "../adapters/model-lookup";
import { REQUEST_SPEND_SEAM } from "./request-end";
import type { FileContent } from "../items/content";
import { attachmentReferenceSchema, type AttachmentAccepts } from "../attachments";

/**
 * Which harness, and which of its doors, produced a handle. By convention `<package>/<door>`
 * (`claude-code/sdk`, `codex/sdk`), which keeps the values comparable.
 */
export type HarnessSource = string;

/**
 * Lifecycle status of a run. A fire-and-forget door only ever reports `"dispatched"`; a harness
 * that observes its run reaches `"completed"` or `"errored"`.
 */
export type HarnessRunStatus = z.infer<typeof harnessRunStatusSchema>;
/** Runtime validator for {@link HarnessRunStatus}. */
const harnessRunStatusSchema = z.enum(["dispatched", "running", "completed", "errored"]);

/**
 * How a run ended, or `null` until known. `"stopped-at-limit"` covers turns, budget and time. A
 * vendor's own richer reason stays on the vendor's extension.
 */
export type HarnessRunOutcome = z.infer<typeof harnessRunOutcomeSchema>;
/** Runtime validator for {@link HarnessRunOutcome}. */
const harnessRunOutcomeSchema = z.enum(["finished", "stopped-at-limit", "failed"]);

/** Token usage a harness reported, or `null` when it reported none. */
export interface HarnessRunUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Where a cost came from: `"reported"` by the harness, or `"estimated"` by us because the
 * harness reports none.
 */
export type HarnessCostBasis = z.infer<typeof harnessCostBasisSchema>;
/** Runtime validator for {@link HarnessCostBasis}. */
const harnessCostBasisSchema = z.enum(["reported", "estimated"]);

/** What a run cost, and where the number came from. */
export interface HarnessRunCost {
  usd: number;
  basis: HarnessCostBasis;
}

/**
 * Price a run's token usage from core's model table. `null`, never zero, when there is no
 * usage, no model, or no priced row for the model. The basis is always `"estimated"`.
 */
export function estimateHarnessCost(usage: ModelUsageEntry | null, model: string | undefined): HarnessRunCost | null {
  if (usage === null || model === undefined || model === "") return null;
  if (findModelEntry(model)?.pricing === undefined) return null;
  return { usd: modelPricingEstimator().estimate(usage, model), basis: "estimated" };
}

/**
 * A tool call the harness refused on its own account, with no person asked, so a host names
 * `by` and never says the user declined. Only a call the run ended on is listed: a run that
 * worked around a refusal is not waiting on anyone.
 */
export interface HarnessDeclinedCall {
  /** The tool's name. */
  toolName: string;
  /** The file, command or other thing the call touched, or `null`. */
  touches: string | null;
  /** What declined it, in words a person reads ("the run's permission mode"). */
  by: string;
}

/** Runtime validator for {@link HarnessDeclinedCall}. */
const harnessDeclinedCallSchema = z.object({
  toolName: z.string(),
  touches: z.string().nullable(),
  by: z.string(),
});

/** What a caller hands a harness for one run. */
export interface HarnessRunInput {
  /** The instruction to run. */
  prompt: string;
  /**
   * The turn's files, in the order attached, as `FileContent` whose `data` is `fsd-blob:<id>`.
   * The adapter reads their bytes with `readHarnessAttachments`; a type the harness doesn't
   * take refuses the run. Absent or empty: a text turn.
   */
  attachments?: FileContent[];
}

/**
 * Runtime validator for {@link HarnessRunInput}. Unknown keys are dropped, so a smuggled
 * `resumeSessionId` or `cwd` has no effect: those come only through a {@link HarnessResolver}.
 * Not `.strict()`, because callers pass framework metadata in the same object.
 */
export const harnessRunInputSchema = z.object({
  prompt: z.string(),
  // A stored file's reference only: bytes never ride on a run's input.
  attachments: z.array(attachmentReferenceSchema).optional(),
});

/**
 * The identity and status every dispatch can report, even one that never observes a result. A
 * harness that runs to completion returns the fuller {@link HarnessRunHandle}.
 */
export interface HarnessRunEnvelope {
  /** Which harness and door produced this. See {@link HarnessSource}. */
  source: HarnessSource;
  status: HarnessRunStatus;
  /** The harness's own session/run id, when one could be determined. */
  sessionId: string | null;
  /** Human-openable URL for the run, when the harness exposes one. */
  url: string | null;
  /** Epoch millis when the handle was created. */
  dispatchedAt: number;
}

/** Runtime validator for {@link HarnessRunEnvelope}. */
export const harnessRunEnvelopeSchema = z.object({
  source: z.string(),
  status: harnessRunStatusSchema,
  sessionId: z.string().nullable(),
  url: z.string().nullable(),
  dispatchedAt: z.number(),
});

/**
 * What a harness hands back after a run it observed to completion. A field the harness reported
 * nothing for is `null` (`declined` is absent instead); values are never invented.
 */
export interface HarnessRunHandle extends HarnessRunEnvelope {
  /** How the run ended, or `null` while it is unknown. */
  outcome: HarnessRunOutcome | null;
  /** The run's last assistant text, or `null` if it produced none. */
  finalMessage: string | null;
  /** Token usage, or `null` when the harness reported none. */
  usage: HarnessRunUsage | null;
  /** What the run cost and how that was arrived at, or `null` when neither is known. */
  cost: HarnessRunCost | null;
  /** Calls the harness refused itself that the run ended on, so it may be waiting for a go-ahead. Absent means none. */
  declined?: HarnessDeclinedCall[];
}

/**
 * Runtime validator for {@link HarnessRunHandle}. `outcome`, `finalMessage`, `usage` and `cost`
 * default to `null`, so a handle stored before a harness reported them still parses. A harness's
 * extended handle parses too.
 */
export const harnessRunHandleSchema = harnessRunEnvelopeSchema.extend({
  outcome: harnessRunOutcomeSchema.nullable().default(null),
  finalMessage: z.string().nullable().default(null),
  usage: z
    .object({ inputTokens: z.number(), outputTokens: z.number() })
    .nullable()
    .default(null),
  cost: z
    .object({ usd: z.number(), basis: harnessCostBasisSchema })
    .nullable()
    .default(null),
  declined: z.array(harnessDeclinedCallSchema).optional(),
});

/**
 * A block that conforms to the harness contract. Typed over the input and output types, not
 * their schemas, because a real harness returns the neutral handle plus its own extension.
 * Conformance is proved at run time, by the returned handle parsing against
 * {@link harnessRunHandleSchema}.
 */
export type HarnessBlock = BlockDefinition<any, any, HarnessRunInput, HarnessRunHandle> & {
  /**
   * The harness's word that on abort the block returns only after its process has exited, so a
   * host may stop a run and start the next in the same working directory. Absent means no.
   * Stamped on the block the harness factory returns; a block rebuilt from it (`connectInput`,
   * a wrapping sequencer) doesn't carry it.
   */
  readonly stopsOnAbort?: boolean;
  /**
   * The file types the harness takes as `attachments`. Checked by the host before the turn
   * starts (`refuseUnacceptedAttachments`) and by the adapter before its run. Absent means
   * none. Stamped as `stopsOnAbort` is.
   */
  readonly accepts?: AttachmentAccepts;
  /**
   * The {@link HarnessAccess} levels this harness holds with its vendor's own limit, never the
   * prompt. A host runs no harness under a level it doesn't list. Absent means none. Stamped as
   * `stopsOnAbort` is.
   */
  readonly enforcesAccess?: readonly HarnessAccess[];
};

/**
 * The block context a harness feed is handed. Three slots are open because the harness's own
 * options decide them: session state, targets, and mixin namespaces. Every other slot is
 * checked, so scope state reads `unknown` and must be narrowed.
 */
export type HarnessCallbackContext = BlockContext<
  Record<string, unknown>,
  any,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, AnyResourceRef>,
  Record<string, unknown>,
  unknown,
  any,
  any
>;

/**
 * How a host feeds a harness one piece of per-run configuration, such as the working directory
 * or the session to resume. Its answer is trusted, so it comes this way and not on
 * {@link HarnessRunInput}, whose fields a model could set.
 *
 * It is handed the context and never the run's input: a resolver that could see the prompt
 * could pick a directory or a conversation from what the caller sent. A manager's own state is
 * not in the context's type, so a resolver that reads it casts.
 */
export type HarnessResolver<T> = (ctx: HarnessCallbackContext) => T | Promise<T>;

/**
 * How far one run reaches:
 *
 * - `"read-only"`: read the working folder. No writes, no changing commands, no network.
 * - `"contained"`: read and write inside the working folder, by file tool and shell alike, and
 *   write nothing outside it. Not a secrets boundary: what the run can read is the vendor's to say.
 * - `"full"`: wherever the harness's process can reach.
 *
 * Fed through {@link HarnessFeeds}'s `access`, never on {@link HarnessRunInput}, where a model
 * could set it. Fed nothing, a harness runs its own options. Compose a run's level with
 * {@link narrowestAccess}.
 */
export type HarnessAccess = z.infer<typeof harnessAccessSchema>;
/** Runtime validator for {@link HarnessAccess}. */
const harnessAccessSchema = z.enum(["read-only", "contained", "full"]);

/** Every {@link HarnessAccess} level, narrowest first. */
export const HARNESS_ACCESS_LEVELS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

/**
 * The level a run is fed: the narrowest of the place's level and each request beside it. A
 * request never widens, so asking for `"full"` changes nothing. With nothing set the answer is
 * `undefined`, and the harness runs its own options.
 *
 * @param place The level the run's place sets, if any.
 * @param asks Narrower requests; `undefined` and `"full"` change nothing.
 */
export function narrowestAccess(
  place: HarnessAccess | null | undefined,
  ...asks: ReadonlyArray<HarnessAccess | null | undefined>
): HarnessAccess | undefined {
  let level: HarnessAccess | undefined = place ?? undefined;
  for (const ask of asks) {
    if (ask == null || ask === "full") continue;
    if (level === undefined || HARNESS_ACCESS_LEVELS.indexOf(ask) < HARNESS_ACCESS_LEVELS.indexOf(level)) level = ask;
  }
  return level;
}

/**
 * The `access` option a harness value hands its block, as a spread: the fed resolver narrowed
 * to at most the value's `own` level, the fed resolver as it came when there is no `own`, or
 * nothing when neither is set.
 */
export function ownLevelAccess(
  fed: HarnessResolver<HarnessAccess | undefined> | undefined,
  own: HarnessAccess | undefined,
): { access?: HarnessResolver<HarnessAccess | undefined> } {
  if (own !== undefined) return { access: async (ctx) => narrowestAccess(await fed?.(ctx), own) };
  return fed === undefined ? {} : { access: fed };
}

/**
 * Called by a harness the moment its vendor names a session, so the host can persist the id it
 * will later resume. Fires during the run, because a run that dies returns no handle to read
 * the id from.
 */
export type HarnessSessionHook = (
  sessionId: string,
  ctx: HarnessCallbackContext,
) => void | Promise<void>;

/**
 * Why a harness run failed, for the failures a host has to tell apart.
 *
 * - `"unknown-conversation"`: the harness was asked to continue a conversation (`resume`) it
 *   does not know.
 *
 * Carried on the error a harness block throws, as `harnessFailure`, since such a run returns no
 * handle. `null` means unclassified: treat it as an ordinary error.
 */
export type HarnessFailureKind = "unknown-conversation";

/** An error a harness block fails with, carrying its {@link HarnessFailureKind}. */
export interface ClassifiedHarnessError extends Error {
  readonly harnessFailure: HarnessFailureKind | null;
}

const HARNESS_FAILURE_KINDS: ReadonlySet<string> = new Set<HarnessFailureKind>([
  "unknown-conversation",
]);

/** How deep {@link harnessFailureKind} follows `cause`, so a cyclic chain ends. */
const MAX_CAUSE_DEPTH = 8;

/**
 * The {@link HarnessFailureKind} a harness classified an error as, or `null`. Follows `cause`,
 * so it still reads after the error is wrapped. An unknown kind reads as `null`.
 *
 * ```ts
 * catch (err) {
 *   if (harnessFailureKind(err) === "unknown-conversation") showRefused();
 *   else showError(err);
 * }
 * ```
 */
export function harnessFailureKind(error: unknown): HarnessFailureKind | null {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== "object" || current === null) return null;
    const kind = (current as { harnessFailure?: unknown }).harnessFailure;
    if (typeof kind === "string" && HARNESS_FAILURE_KINDS.has(kind)) {
      return kind as HarnessFailureKind;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * One window of a harness's subscription limit, as its vendor reported it. A vendor names a
 * window by length (Codex) or by its own word (Claude Code: `five_hour`). A vendor that sends a
 * fraction has it scaled to a percent; nothing else is derived.
 */
export interface HarnessUsageWindow {
  /** The vendor's id for this window, unique within one reading. */
  id: string;
  /** The vendor's name for the limit this window belongs to, or `null` when it gave none. */
  label: string | null;
  /** The window's length in minutes, or `null` when the vendor didn't say. */
  minutes: number | null;
  /** How much of the window is used, 0 to 100, or `null` when the vendor sent no percent. */
  usedPercent: number | null;
  /**
   * How close the window is to its limit, as the vendor said. `null` when the vendor sends a
   * percent and no level (Codex).
   */
  level: HarnessUsageLevel | null;
  /** When the window resets, in epoch ms, or `null` when the vendor didn't say. */
  resetsAt: number | null;
}

/** How close a {@link HarnessUsageWindow} is to its limit. */
export type HarnessUsageLevel = z.infer<typeof harnessUsageLevelSchema>;
/** Runtime validator for {@link HarnessUsageLevel}. */
const harnessUsageLevelSchema = z.enum(["ok", "warning", "reached"]);

/** Runtime validator for {@link HarnessUsageWindow}. `level` defaults to `null`, so a window stored before it existed still parses. */
export const harnessUsageWindowSchema = z.object({
  id: z.string(),
  label: z.string().nullable().default(null),
  minutes: z.number().nullable().default(null),
  usedPercent: z.number().finite().min(0).max(100).nullable(),
  level: harnessUsageLevelSchema.nullable().default(null),
  resetsAt: z.number().nullable().default(null),
});

/**
 * What one read of a harness's subscription usage found. Only `windows` carries numbers; the
 * other three say why there are none (an API key, nobody signed in, a failed read) and must not
 * be read as zero.
 */
export type HarnessUsageReading =
  | {
      status: "windows";
      /** The vendor's account id, when it named one. Never shown; a store keeps a hash of it. */
      accountId: string | null;
      /** The subscription plan, as the vendor names it, or `null`. */
      plan: string | null;
      windows: HarnessUsageWindow[];
    }
  | { status: "api-key"; reason: string }
  | { status: "signed-out"; reason: string }
  | { status: "unavailable"; reason: string };

/**
 * Read one harness's subscription usage on demand, with no run. Never throws for an expected
 * state without numbers: it returns that state with its reason. `signal` aborts the read.
 */
export type HarnessUsageReader = (options?: { signal?: AbortSignal }) => Promise<HarnessUsageReading>;

/**
 * Whether a harness can run on this machine, as one check found it.
 *
 * Not ready: `reason` is what is wrong and `remedy` what the user does about it. `unanswered`
 * is set when the check got no answer (timed out, stopped, could not start), so nothing is
 * known.
 *
 * Ready: `credential` is what a run will sign in with, and `account` who is signed in. Neither
 * is ever a key or token. Absent means unknown.
 */
export type HarnessReadiness =
  | { ready: true; credential?: HarnessCredential; account?: string }
  | { ready: false; reason: string; remedy?: string; unanswered?: true };

/**
 * What a harness run signs in with: `login`, a person's sign-in to the vendor, or `api-key`, a
 * key it was given.
 */
export type HarnessCredential = "login" | "api-key";

/**
 * Check, with no run, whether a harness can run on this machine. Never throws for an expected
 * state: it returns it with its reason. `signal` aborts the check, which must then end any
 * process it started.
 */
export type HarnessReadinessCheck = (options?: { signal?: AbortSignal }) => Promise<HarnessReadiness>;

/** One model a harness offers, as its package's model-list function reports it. */
export interface HarnessModelInfo {
  /** The id a run takes. Pass it as the block's `model`. */
  id: string;
  /** The harness's name for it, for a person. */
  label: string;
  /** The harness's description of it, when it gave one. */
  description?: string;
  /** Whether the harness runs this model when none is named. A list may mark none. */
  isDefault: boolean;
}

/**
 * A model as a harness takes it: an id, or an id with the settings it runs at (Cursor's
 * variants). The same id with other params is a different model.
 */
export type HarnessModel = string | { readonly id: string; readonly params?: Readonly<Record<string, unknown>> };

/**
 * The id of a {@link HarnessModel}, for a harness whose models take no params; `undefined` for
 * none.
 */
export function harnessModelId(model: HarnessModel | null | undefined): string | undefined {
  if (model === null || model === undefined) return undefined;
  return typeof model === "string" ? model : model.id;
}

/** A {@link HarnessModel} as a user reads it: its id, then its params (`grok-5 (effort high)`). */
export function harnessModelLabel(model: HarnessModel): string {
  if (typeof model === "string") return model;
  const params = Object.entries(model.params ?? {});
  return params.length === 0 ? model.id : `${model.id} (${params.map(([name, value]) => `${name} ${String(value)}`).join(", ")})`;
}

/** What a {@link HarnessModel} is checked against wherever one is stored. */
export const harnessModelSchema: z.ZodType<HarnessModel, z.ZodTypeDef, unknown> = z.union([
  z.string(),
  z.object({ id: z.string(), params: z.record(z.string(), z.unknown()).optional() }),
]);

/**
 * What a harness's model-list function found. The function needs no run and never throws: a
 * list it can't read is `failed` with the reason. `M` is the harness's own extension of a
 * model.
 */
export type HarnessModelList<M extends HarnessModelInfo = HarnessModelInfo> =
  /** The harness's models, its default first when it marks one. */
  | { status: "models"; models: M[] }
  /** No list: the SDK or program missing, an error, no answer in time, or an empty list. `reason` is for a person. */
  | { status: "failed"; reason: string };

/**
 * One usage window a harness heard about during a run. It describes the whole pool the run
 * draws from, not the run's share. The account and the run's start let a host keep one
 * sign-in's windows apart from another's.
 */
export interface HarnessUsageReport {
  /** The harness that heard it, by the name a usage record is kept under (`claude-code`). */
  harness: string;
  window: HarnessUsageWindow;
  /** When the vendor said it, in epoch ms. */
  observedAt: number;
  /** When the run started, in epoch ms. */
  runStartedAt: number;
  /** The vendor's id for the account the run is signed in as, or `null` when it named none. Never shown. */
  accountId: string | null;
}

/**
 * Called by a harness when its vendor reports a usage window during a run, so the host can
 * record it. Awaited, so a write can't land after the run ends, but a throw never fails the
 * run.
 */
export type HarnessUsageHook = (report: HarnessUsageReport, ctx: HarnessCallbackContext) => void | Promise<void>;

/**
 * How a harness run was paid for: `api-key`, billed per token, or `subscription`, drawn from a
 * plan's windows. `null` when the harness can't tell.
 */
export type HarnessBilling = "api-key" | "subscription";

/**
 * What one harness run has spent so far, as its vendor reported it. A count or cost the vendor
 * never sent is `null`, never 0 and never an estimate.
 */
export interface HarnessRunSpend {
  /**
   * The harness's own id for this run. A later report with the same id replaces the earlier
   * one, so report the running total, never an increment. Absent: one settled run of its own,
   * which the engine gives a fresh `settled_…` id.
   */
  runId?: string;
  /** The harness, by the name a usage record is kept under (`claude-code`, `codex`, `cursor`). */
  harness: string;
  /**
   * The model the run uses: the one its vendor named, else the one it was started with. `null`
   * when neither is known. Absent on a report made before this field existed.
   */
  model?: string | null;
  /** Input tokens the vendor reported, or `null` when it reported none (a run killed before its usage arrived). */
  inputTokens: number | null;
  /** Output tokens the vendor reported, or `null` when it reported none. */
  outputTokens: number | null;
  /** The cost the vendor reported, in US dollars, or `null` when it reported none. Never a price-table estimate. */
  costUsd: number | null;
  /** How the run was paid for, or `null` when the harness can't tell. */
  billing: HarnessBilling | null;
  /**
   * The last four characters of the key the run used, never more. `null` or absent when it used
   * a sign-in or the harness can't tell.
   */
  key?: string | null;
}

/**
 * Report a harness run's spend to the running request. `readRequestSpend` and request-end hooks
 * read it; it is not a model call, so `ctx.request.tokenUsage` and an action's token budget
 * never include it.
 *
 * With a `runId`, report as the run goes: at its start (tokens `null`), on each usage event,
 * and from `finally` when it ends. Each report is the run's total so far and replaces the last.
 * Without a `runId`, each call counts as one settled run.
 *
 * @returns `false`, with nothing counted, when the context carries no spend ledger: a
 *   hand-built test context, or a block run outside a request.
 */
export function reportHarnessSpend(ctx: object, spend: HarnessRunSpend): boolean {
  const seam = (ctx as Pick<InternalBlockContext, typeof REQUEST_SPEND_SEAM>)[REQUEST_SPEND_SEAM];
  if (seam == null) return false;
  seam.reportHarnessRun(spend);
  return true;
}

/**
 * Hands one line to a run's turn in flight. `"delivered"` only when the turn has the words;
 * otherwise `"refused"`, and the caller sends the line some other way. Never rejects, and never
 * times out: guessing on a timeout could send the line twice.
 */
export type HarnessSteer = (text: string) => Promise<"delivered" | "refused">;

/**
 * Called by a harness with a {@link HarnessSteer} once its run can take a line in flight, and
 * with `null` once it no longer can, before the block returns on every exit. Some runs never
 * can (a cloud run), and then it is never called.
 */
export type HarnessSteerHook = (steer: HarnessSteer | null, ctx: HarnessCallbackContext) => void;

/**
 * One thing a run did: a completed assistant message, a tool call it started, or a block of
 * reasoning (`thinking`), which carries no text.
 */
export type HarnessActivity =
  | { kind: "message"; text: string }
  | { kind: "tool"; name: string; /** The call's arguments, as the JSON text the vendor sent. */ arguments: string }
  | { kind: "thinking" };

/**
 * Called by a harness with each {@link HarnessActivity} of its run, so the host can say how the
 * run is doing. Not awaited, and a failure never fails the run.
 */
export type HarnessActivityHook = (activity: HarnessActivity, ctx: HarnessCallbackContext) => void;

/**
 * Called by a harness on every event its run sends, of any kind, so a host can tell a working
 * run from a silent one and stop it. A harness that never calls it looks silent. Not awaited,
 * and a throw never fails the run.
 */
export type HarnessEventHook = (ctx: HarnessCallbackContext) => void;

/** One tool call a harness asks about, before it runs. */
export interface HarnessToolApprovalRequest {
  /** The tool's name as the harness calls it (`Bash`, `Edit`, `mcp__<server>__<tool>`). */
  toolName: string;
  /** The call's arguments, as the model issued them. */
  input: unknown;
  /** The harness's abort signal for this one call, when it has one. */
  signal?: AbortSignal;
}

/**
 * What the `onToolApproval` feed answers for one call.
 *
 * - `allow`: the call runs (with `updatedInput`, when given).
 * - `deny`: it doesn't; the model is told `message` and the turn goes on.
 * - `held`: the turn stops, a person decides outside this run, and the session resumes with the
 *   answer.
 */
export type HarnessToolApprovalDecision =
  | { decision: "allow"; updatedInput?: unknown }
  | { decision: "deny"; message?: string }
  | { decision: "held"; message?: string };

/**
 * Called by a harness that can ask about each tool call before it runs (Claude Code). Others
 * ignore it.
 */
export type HarnessToolApprovalHook = (
  request: HarnessToolApprovalRequest,
  ctx: HarnessCallbackContext,
) => HarnessToolApprovalDecision | Promise<HarnessToolApprovalDecision>;

/**
 * What a runner hands a harness when it builds the block for one run or turn: where it works,
 * which conversation it continues, and the hooks it reports through. Shared by task runs and
 * session turns; a field only one of them fills is optional. A harness ignores a hook it cannot
 * call.
 */
export interface HarnessFeeds {
  /** Where this run works. Provisioned by the runner, then handed back. */
  readonly cwd: HarnessResolver<string>;
  /**
   * Which conversation this run continues, or `null` to start fresh. Also `null` after a run
   * whose harness never confirmed a session, so a dead id is asked for once.
   */
  readonly resume: HarnessResolver<string | null>;
  /**
   * Called the moment the vendor names the session. The runner's only writer of that id, and
   * all the next attempt has to resume from when a stopped run returns no handle.
   */
  readonly onSession: HarnessSessionHook;
  /** Called with each subscription usage window the vendor reports during the run. */
  readonly onUsage: HarnessUsageHook;
  /**
   * The working directory's real path once `cwd` has provisioned it, for a limit that names it,
   * such as a sandbox's writable paths.
   */
  readonly worktree: HarnessResolver<string>;
  /**
   * Git directories outside the working directory that git writes when the run commits, fetches
   * or pushes: the worktree's own git dir, its repository's objects, the run's branch folder
   * and one remote's tracking refs. Never its config, hooks or other branches. For a sandbox's
   * writable paths; empty or absent when there are none.
   */
  readonly gitDirs?: HarnessResolver<readonly string[]>;
  /**
   * The model this run uses, in place of the harness's own `model` option. `undefined` keeps
   * that option.
   */
  readonly model?: HarnessResolver<HarnessModel | undefined>;
  /**
   * How far this run reaches, or `undefined` for the harness's own options. Read once per run,
   * a resumed one included; the harness sets its vendor's limit to match. Compose it with
   * {@link narrowestAccess}.
   */
  readonly access?: HarnessResolver<HarnessAccess | undefined>;
  /**
   * Called with a steer while the run can take a line into its turn, and with `null` once it
   * can't.
   */
  readonly onSteerable?: HarnessSteerHook;
  /** Called with each assistant message and tool call of the run. */
  readonly onActivity?: HarnessActivityHook;
  /**
   * Called on every event the run sends, restarting its silence window. A harness that never
   * calls it is stopped once that window passes.
   */
  readonly onEvent?: HarnessEventHook;
  /**
   * Called before each tool call, by a harness that can ask. Present only when the runner is
   * built with `approveTools`. A held call stops the run until a person answers.
   */
  readonly onToolApproval?: HarnessToolApprovalHook;
}

/**
 * One coding harness as a plain value: what a harness package exports and the harness kit's
 * `harnesses` slot holds.
 */
export interface Harness {
  /** The harness's key: what a worker's `harness:` line names, and what readiness rows are keyed by. */
  readonly id: string;
  /** The name a person sees (`Codex`). Defaults to {@link id}. */
  readonly label?: string;
  /** The block one run runs, built from the feeds its runner hands it. */
  readonly agent: (feeds: HarnessFeeds) => HarnessBlock;
  /** Whether this machine can run it, over the environment its runs get. */
  readonly readiness: HarnessReadinessCheck;
  /** The environment variable names a run of it is given, beside the base ones. */
  readonly pass: readonly string[];
  /** How much of its subscription the machine has used, when the harness reports it. */
  readonly usage?: HarnessUsageReader;
  /**
   * The model a run uses when it is fed none. A task that names no model keeps the one it had
   * at its first claim, so a later change here never reaches it. Absent: the harness's own
   * options pick.
   */
  readonly defaultModel?: HarnessModel;
  /** The models it offers, when it can list them. */
  readonly models?: (options?: { signal?: AbortSignal }) => Promise<HarnessModelList>;
  /**
   * The most access any run of this harness gets, whatever its place sets. It only narrows.
   * Absent: no narrowing.
   */
  readonly access?: HarnessAccess;
  /**
   * What a run reads from outside with nothing checking it for attempts to misuse it, each
   * named as the run is told it (`"web search"`). Absent or empty: the run isn't told.
   */
  readonly readsUnchecked?: readonly string[];
}

const harnessFunction = (message: string) =>
  z.custom<(...args: never[]) => unknown>((value) => typeof value === "function", { message });

/** What a `harnesses` slot checks each entry against. */
export const harnessSchema: z.ZodType<Harness, z.ZodTypeDef, unknown> = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1).optional(),
    agent: harnessFunction("a harness's `agent` builds the block a run runs"),
    readiness: harnessFunction("a harness's `readiness` checks whether this machine can run it"),
    pass: z.array(z.string()).readonly(),
    usage: harnessFunction("a harness's `usage` reads its subscription usage").optional(),
    defaultModel: harnessModelSchema.optional(),
    models: harnessFunction("a harness's `models` lists its models").optional(),
    access: harnessAccessSchema.optional(),
    readsUnchecked: z.array(z.string(), { message: "a harness's `readsUnchecked` lists what nothing checks" }).optional(),
  })
  .passthrough() as never;
