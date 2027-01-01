// LAB-152; BP-031; FIX-2145, FIX-2288.
/**
 * The coding-harness contract.
 *
 * A *harness* is a coding agent driven as a block: you hand it a prompt, it
 * runs to completion in its own agentic loop, and it hands back a handle
 * describing the run. `@flow-state-dev/claude-code` ships one; a second lives
 * in its own package. This module is the neutral shape they agree on, so a
 * harness author — and a manager that drives any harness — programs against a
 * contract rather than against one vendor's internals.
 *
 * It lives in core because every harness package already depends on core, and
 * because a block declares a *runtime* schema for its output, which the
 * zero-dependency `contracts` layer cannot carry.
 *
 * This file owns:
 *
 * - {@link HarnessRunInput} / {@link harnessRunInputSchema} — what a caller
 *   hands a harness per run. The prompt and the turn's files, and nothing
 *   else: everything that decides *where* a run writes or *which*
 *   conversation it continues is harness configuration fed through a trusted
 *   channel, never a field on a schema a model tool can see. How a harness
 *   reads the files is `./harness-attachments.ts`.
 * - {@link HarnessRunEnvelope} / {@link harnessRunEnvelopeSchema} — the
 *   identity-and-status core every dispatch produces, including one-way doors
 *   that never report a result.
 * - {@link HarnessRunHandle} / {@link harnessRunHandleSchema} — the envelope
 *   plus what a run that observes itself to completion reports back.
 * - {@link HarnessBlock} — the conformance alias.
 * - {@link HarnessResolver} and {@link HarnessSessionHook} — the signatures a
 *   host feeds per-run configuration through.
 * - {@link HarnessAccess} — how far one run reaches, `"read-only"`,
 *   `"contained"` or `"full"`, fed per run and held by a harness that lists
 *   the level in `enforcesAccess`.
 * - {@link HarnessFailureKind} / {@link harnessFailureKind} — the neutral
 *   classification a harness puts on the error it fails with.
 * - {@link HarnessUsageWindow} / {@link harnessUsageWindowSchema},
 *   {@link HarnessUsageReading}, {@link HarnessUsageReader},
 *   {@link HarnessUsageReport} and {@link HarnessUsageHook} — a
 *   subscription's usage windows as a vendor reports them, and the on-demand
 *   read a host registers per harness.
 * - {@link HarnessReadiness}, {@link HarnessCredential} and
 *   {@link HarnessReadinessCheck} — whether a harness can run on this machine
 *   and what it signs in with, and the check a host registers per harness.
 * - {@link HarnessModelInfo} and {@link HarnessModelList} — the models a
 *   harness offers, as each package's model-list function answers;
 *   {@link HarnessModel} / {@link harnessModelSchema}, one model as a run takes it.
 * - {@link HarnessRunSpend}, {@link HarnessBilling} and
 *   {@link reportHarnessSpend} — what one run spent, reported into the
 *   running request as the run goes and when it ends.
 * - {@link HarnessSteer} and {@link HarnessSteerHook} — how a run that can take
 *   a line into its turn in flight offers that to the host.
 *
 * Nothing in core imports a harness package, and nothing here names a vendor
 * notion. A harness's own extras (an SDK's result enum, the tools it observed)
 * belong on that harness's extension of these shapes, never here.
 *
 * **Abort is not a field.** A conforming harness forwards the block's own
 * `ctx.signal` into whatever cancels its run, and a cancelled run surfaces as a
 * throw — not as a handle status. No code here enforces that. Whether that
 * abort waits for the run's process is the harness's to declare, on the block
 * ({@link HarnessBlock}'s `stopsOnAbort`).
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
 * Which harness, and which of its doors, produced a handle.
 *
 * A plain string so a harness we do not ship can name itself — but every writer
 * of the field owes the `<package>/<door>` convention (`claude-code/sdk`,
 * `codex/sdk`). The rule, not the type, is what keeps the values comparable
 * when something later checks that a run came from the harness it dispatched. Nothing branches on the value today.
 */
export type HarnessSource = string;

/**
 * Lifecycle status of a run.
 *
 * A fire-and-forget door only ever reports `"dispatched"`; a harness that
 * observes its run reaches `"completed"` or `"errored"`.
 */
export type HarnessRunStatus = z.infer<typeof harnessRunStatusSchema>;
/** Runtime validator for {@link HarnessRunStatus}. */
const harnessRunStatusSchema = z.enum(["dispatched", "running", "completed", "errored"]);

/**
 * How a run ended, in framework vocabulary — `null` until known.
 *
 * Three ways and no more: it finished, it was stopped by a limit (turns,
 * budget, time), or it failed. A vendor's own richer reason stays on the
 * vendor's extension, so no framework code ever branches on a vendor string.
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
 * Whether a cost came from the harness or from us.
 *
 * `"reported"` — the harness gave the number. `"estimated"` — we derived it,
 * because the harness reports no cost at all. Carried so a report can never
 * show a precision the harness never gave.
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
 * Price a run's token usage from core's model table, or `null`: absent, never
 * zero, when there is no usage, no model, or no priced row for the model (the
 * estimator alone would answer `0` there). The basis is always `"estimated"`.
 */
export function estimateHarnessCost(usage: ModelUsageEntry | null, model: string | undefined): HarnessRunCost | null {
  if (usage === null || model === undefined || model === "") return null;
  if (findModelEntry(model)?.pricing === undefined) return null;
  return { usd: modelPricingEstimator().estimate(usage, model), basis: "estimated" };
}

/**
 * A tool call the harness refused on its own account, with no person asked.
 *
 * Not a person's "no": a permission mode or rule decided, so a host names
 * `by` and never says the user declined. Only a call the run ended on is
 * listed (no later call ran), since a run that worked around a refusal is not
 * waiting on anyone.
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
  // FIX-2519.
  /**
   * The turn's files, in reference form (`FileContent` whose `data` is
   * `fsd-blob:<id>`), in the order attached. The adapter reads their bytes
   * (`readHarnessAttachments`) and hands them on in its SDK's form; a type
   * the harness doesn't take refuses the run. Absent or empty: a text turn.
   */
  attachments?: FileContent[];
}

// BP-031.
/**
 * Runtime validator for {@link HarnessRunInput}.
 *
 * Strips unknown keys rather than rejecting them, deliberately: a smuggled
 * field (`resumeSessionId`, a `cwd`) is dropped instead of honoured, which is
 * all a trusted source needs here — resume and working directory reach a harness
 * through the caller-fed {@link HarnessResolver}, never through block input.
 * `.strict()` would fail louder, at the cost of breaking callers that pass
 * framework metadata through the same object.
 */
export const harnessRunInputSchema = z.object({
  prompt: z.string(),
  // A stored file's reference only: bytes never ride on a run's input.
  attachments: z.array(attachmentReferenceSchema).optional(),
});

/**
 * The identity and status of a run — what *every* dispatch can report, whether
 * or not it ever observes a result.
 *
 * A one-way door (dispatch into a cloud queue and return) stops here; a harness
 * that runs to completion returns the fuller {@link HarnessRunHandle}.
 */
export interface HarnessRunEnvelope {
  /** Which harness and door produced this — see {@link HarnessSource}. */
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
 * What a harness hands back after a run it observed to completion.
 *
 * Every field is one any harness can fill honestly — that is the bar for
 * belonging here. The four beyond the envelope are `null` when the harness
 * reported nothing; values are never invented.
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
 * Runtime validator for {@link HarnessRunHandle}.
 *
 * The four post-envelope fields default to `null` so a handle persisted before
 * a harness reported them still parses. The declared shape carries no
 * vendor field; a harness's extended handle still parses against it, because
 * the contract's job is to say what any reader may rely on — not to reject what
 * a vendor added beside it.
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
 * A block that conforms to the harness contract.
 *
 * Deliberately typed over the input and output *types*, not their schemas: a
 * real harness returns the neutral handle **plus** its own extension, and the
 * schema-typed spelling rejects every one of them. This is the same shape
 * `TaskWorker` uses, and for the same reason.
 *
 * An alias over `any, any` proves less than it looks like it does. The real
 * conformance proof is a runtime one — the handle a harness returns parsing
 * against {@link harnessRunHandleSchema}; asserting assignability here is the
 * cheap half. This is a type, not an installation point: nothing in the
 * framework asks for a `HarnessBlock` slot.
 */
export type HarnessBlock = BlockDefinition<any, any, HarnessRunInput, HarnessRunHandle> & {
  // FIX-2312.
  /**
   * The harness's own word that when its abort signal fires, the block
   * returns only after its process has exited, so a host may stop a run and
   * start the next one in the same working directory. A host that
   * drives harnesses, such as harness-manager, reads it unless it was told
   * otherwise. Absent means no. Stamped on the block the harness factory
   * returns, so a block rebuilt from it (`connectInput`, a wrapping sequencer)
   * doesn't carry it.
   */
  readonly stopsOnAbort?: boolean;
  // FIX-2519.
  /**
   * The file types the harness takes on {@link HarnessRunInput}'s
   * `attachments`. A host checks a turn's files against it before the turn
   * starts (`refuseUnacceptedAttachments`), and the adapter again before its
   * run. Absent means it takes no files. Stamped on the block the factory
   * returns, as `stopsOnAbort` is.
   */
  readonly accepts?: AttachmentAccepts;
  // FIX-2900, FIX-2997.
  /**
   * The {@link HarnessAccess} levels this harness holds with its vendor's own
   * limit, never the prompt, when its run is fed one (through
   * {@link HarnessFeeds}'s `access`). A host reads it before the run and runs
   * no harness under a level it doesn't list (`includes(level)`). Absent means
   * none. Stamped on the block the factory returns, as `stopsOnAbort` is.
   */
  readonly enforcesAccess?: readonly HarnessAccess[];
};

/**
 * The block context a harness feed is handed — **loose in three slots and
 * checked in every other one.**
 *
 * A feed's body is ordinary code a host writes against a context, so the
 * context is the only thing keeping it honest. Declaring the whole thing `any`
 * makes every read off it `any` too: `ctx.user.state.typo.deeper` type-checks
 * as whatever the reader asked for, and so does a scope-state field nobody ever
 * declared. That is not a small loss, because the one caller these exist for —
 * a manager resolving a checkout path and a session id per attempt — reads
 * exactly those slots.
 *
 * The three that stay open are the three a HARNESS's own configuration decides,
 * so pinning them would break a feed because of an option set beside it:
 *
 * - **session state**, present or absent depending on whether the harness runs
 *   detached;
 * - **targets** and **mixin namespaces**, both derived from the harness
 *   block's `uses`.
 *
 * Everything else takes its default, so scope state reads `unknown` and has to
 * be narrowed deliberately. Contravariance is what makes the rest safe to pin:
 * a harness calls a feed with its OWN, narrower context, and the three open
 * slots are precisely the ones a harness narrows.
 *
 * This is the same reasoning `@flow-state-dev/claude-code` already reached for
 * its own option callbacks; the two are one alias now rather than two copies
 * that have to stay identical for a harness to be able to call a feed at all.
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

// BP-031.
/**
 * How a host feeds a harness one piece of per-run configuration.
 *
 * The working directory a run writes in, and the session it resumes, arrive
 * this way rather than on {@link HarnessRunInput} — the input schema is
 * model-facing through a block's mixin tool preset, so a field there is a
 * field a model could set. A resolver's answer is trusted.
 *
 * **It is handed the context and NOTHING ELSE, and that is the guarantee rather
 * than a convenience.** An earlier shape passed the run's input alongside the
 * context, which quietly undid the whole argument above: the prompt is the one
 * value a caller — or a tool-using model holding the block — controls, and a
 * resolver that can see it can be written, in ordinary-looking code, to pick the
 * directory a run writes in or the conversation it continues *from what the
 * caller sent*. That is the trust defect the resolver exists to prevent,
 * reintroduced through the resolver.
 *
 * Documentation could not close it. A guarantee a caller violates by writing
 * plain code is not a guarantee, so the parameter is gone: a host cannot derive
 * a session id from the prompt because it does not have the prompt. Everything a
 * resolver legitimately needs — who this run belongs to, which attempt it is,
 * where its state lives — is a fact about the RUN and reaches it through `ctx`.
 *
 * Declared here, with the contract, because a harness package and a manager
 * package both name this signature and land independently.
 *
 * **A manager's own state is not reachable from the type**, deliberately: the
 * harness block carries the framework's default sequencer state, so a resolver
 * that reads the manager's shape casts to it. The manager owns that shape and
 * the harness never learns it, which is the whole point of the channel — the
 * cast is the honest spelling of that split rather than a hole in it.
 */
export type HarnessResolver<T> = (ctx: HarnessCallbackContext) => T | Promise<T>;

// FIX-2900, FIX-2997.
/**
 * How far one run reaches, as its place sets it and a host may narrow it:
 *
 * - `"read-only"`: read the working folder and nothing else. No file write,
 *   no command that changes anything, no network.
 * - `"contained"`: read and write inside the working folder, through the file
 *   tool and the shell alike, and write nothing outside it. Not a secrets
 *   boundary: what the run can read is the vendor's to say.
 * - `"full"`: wherever the harness's process can reach.
 *
 * A harness lists the levels it holds with its vendor's own limit in
 * `enforcesAccess`, and is fed one level or nothing; nothing is its own
 * options, unchanged. Compose a run's level with {@link narrowestAccess}.
 *
 * Fed through {@link HarnessFeeds}'s `access`, never on {@link HarnessRunInput}:
 * a model could set a field there.
 */
export type HarnessAccess = z.infer<typeof harnessAccessSchema>;
/** Runtime validator for {@link HarnessAccess}. */
const harnessAccessSchema = z.enum(["read-only", "contained", "full"]);

// FIX-2997.
/** Every {@link HarnessAccess} level, narrowest first. */
export const HARNESS_ACCESS_LEVELS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

// FIX-2997.
/**
 * The level a run is fed: the place's level, narrowed by each request beside it
 * (a harness value's own level, a turn's). The narrowest wins, `read-only`
 * below `contained` below `full`. A request only narrows: a request for `"full"`
 * narrows nothing, so only the place names `full`. Unset inputs are ignored,
 * and with nothing set the answer is `undefined`: feed the harness nothing,
 * and it runs its own options.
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
 * The `access` option a harness value hands its block, as a spread: the fed
 * resolver narrowed to at most the value's `own` level ({@link narrowestAccess},
 * which never widens), or the fed resolver as it came when there is no `own`,
 * or nothing when neither is set.
 */
export function ownLevelAccess(
  fed: HarnessResolver<HarnessAccess | undefined> | undefined,
  own: HarnessAccess | undefined,
): { access?: HarnessResolver<HarnessAccess | undefined> } {
  if (own !== undefined) return { access: async (ctx) => narrowestAccess(await fed?.(ctx), own) };
  return fed === undefined ? {} : { access: fed };
}

/**
 * Called by a harness the moment its vendor names a session, so the host can
 * persist the id it will later resume through a {@link HarnessResolver}.
 *
 * Fires during the run, not after it: a run that dies mid-flight has still
 * named its session, and a host that only learned the id from the returned
 * handle would have nothing to resume.
 */
export type HarnessSessionHook = (
  sessionId: string,
  ctx: HarnessCallbackContext,
) => void | Promise<void>;

/**
 * Why a harness run failed, in framework vocabulary, for the failures a host
 * has to tell apart. One kind today:
 *
 * - `"unknown-conversation"`: the harness was asked to continue a
 *   conversation (`resume`) and reported that it does not know it.
 *
 * Carried on the **error** a harness block fails with, as its
 * `harnessFailure` field, never on the handle: a refused continuation ends the
 * run before there is a handle to return. Each harness package sets it for its
 * own vendor's failure, so a host reads the classification and never a
 * vendor's message. A failure a harness has not classified reads as `null`,
 * which a host treats as an ordinary error.
 */
export type HarnessFailureKind = "unknown-conversation";

/** An error a harness block fails with, carrying its {@link HarnessFailureKind}. */
export interface ClassifiedHarnessError extends Error {
  readonly harnessFailure: HarnessFailureKind | null;
}

const HARNESS_FAILURE_KINDS: ReadonlySet<string> = new Set<HarnessFailureKind>([
  "unknown-conversation",
]);

/** How deep {@link harnessFailureKind} follows `cause`. Bounds a cyclic chain. */
const MAX_CAUSE_DEPTH = 8;

/**
 * The {@link HarnessFailureKind} a harness classified an error as, or `null`.
 *
 * Follows `cause`, so the classification still reads after the framework or a
 * host wraps the harness's error. A value that is not a known kind reads as
 * `null`, so a host's branch on the result stays exhaustive.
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
 * One window of a harness's subscription limit, as its vendor reported it: how
 * much of it is used, how close to its limit it is, and when it resets.
 *
 * A vendor names a window by its length (Codex: 300 minutes, 10 080 minutes),
 * by its own word for it (Claude Code: `five_hour`), or both. `minutes` and
 * `id` carry what was said. `usedPercent` is 0 to 100; a vendor that sends a
 * fraction has it scaled by 100, and nothing else is derived. A vendor that
 * sends no percent leaves it `null`, never 0, and says how close the window
 * is through `level` instead.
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
   * How close the window is to its limit, as the vendor said: `ok` (under its
   * warning line), `warning` (near the limit) or `reached`. `null` when the
   * vendor sends a percent and no level (Codex).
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
 * What one read of a harness's subscription usage found.
 *
 * Only `windows` carries a number. The other three say why there is none, in
 * words a person can be shown: the harness runs on an API key (no
 * subscription limit), nobody is signed in, or the read could not be made.
 * None of them is ever read as zero.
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
 * Read one harness's subscription usage on demand, with no run.
 *
 * A host hands one per harness to whatever holds the usage record, which
 * calls it when someone asks for a fresh number. A reader never throws for an
 * expected no-number state; it returns that state with its reason. `signal`
 * aborts a read the caller stopped waiting for.
 */
export type HarnessUsageReader = (options?: { signal?: AbortSignal }) => Promise<HarnessUsageReading>;

/**
 * Whether a harness can run on this machine, as one check found it.
 *
 * `ready: false` carries `reason`, what is wrong, and `remedy`, what the user
 * does about it, as two sentences so a chip can show the remedy alone.
 * `unanswered` is set when the check got no answer (it timed out, was stopped,
 * or could not start), so nothing is known either way; such a row usually has
 * no remedy, since there is nothing to fix yet.
 *
 * `ready: true` carries `credential`, what a run will sign in with, when the
 * harness can tell, and for a login `account`, who is signed in (an email or
 * a plan name) when the harness reports it. Neither is ever a key or token
 * value. Absent means unknown, not "none".
 */
export type HarnessReadiness =
  | { ready: true; credential?: HarnessCredential; account?: string }
  | { ready: false; reason: string; remedy?: string; unanswered?: true };

/**
 * What a harness run signs in with: `login`, a person's sign-in to the
 * vendor (a subscription or account login), or `api-key`, a key it was given.
 */
export type HarnessCredential = "login" | "api-key";

/**
 * Check, with no run, whether a harness can run on this machine: its SDK, its
 * sign-in or key. A host hands one per harness to whatever keeps the answer.
 * A check never throws for an expected state; it returns it with its reason.
 * `signal` aborts a check the caller stopped waiting for: a check that starts a
 * process ends it then, or the process outlives the caller's timeout.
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
  /**
   * Whether this is the model the harness runs when none is named. A list
   * may mark none: a vendor whose catalog names no default.
   */
  isDefault: boolean;
}

// FIX-2878.
/**
 * A model as a harness takes it: an id, or an id with the settings it runs at
 * (Cursor runs one model at several variants, each a set of `params`). Two
 * values with the same id and other params are different models.
 */
export type HarnessModel = string | { readonly id: string; readonly params?: Readonly<Record<string, unknown>> };

/**
 * The id of a {@link HarnessModel}, for a harness whose models take no params
 * (a selection's params are another harness's notion); `undefined` for none.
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
 * What a harness's model-list function found (`listClaudeCodeModels`,
 * `listCodexModels`, `listCursorModels`). The function asks with no run and
 * never throws: a list it can't read is `failed` with the reason. `M` is the
 * harness's own extension of a model, where it has one (Cursor's variants).
 */
export type HarnessModelList<M extends HarnessModelInfo = HarnessModelInfo> =
  /** The harness's models, its default first when it marks one. */
  | { status: "models"; models: M[] }
  /** No list: the SDK or program missing, an error, no answer in time, or an empty list. `reason` is for a person. */
  | { status: "failed"; reason: string };

/**
 * One window a harness heard about during a run: what a {@link HarnessUsageHook}
 * is handed.
 *
 * A run reports the pool it draws from, not its own share, and only the
 * window its vendor named. The account and the run's start let a host keep
 * one account's windows apart from another's: a run that started before a
 * look found no subscription belongs to the old sign-in.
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
 * Called by a harness when its vendor reports a usage window during a run, so
 * the host can record it. The twin of {@link HarnessSessionHook}.
 *
 * A harness awaits it, so a write can't land after the run ends, but a throw
 * never fails the run: usage is a reading, not part of the work.
 */
export type HarnessUsageHook = (report: HarnessUsageReport, ctx: HarnessCallbackContext) => void | Promise<void>;

// FIX-2145.
/**
 * How a harness run was paid for, as the harness knows it from its own
 * sign-in: `api-key`, billed per token; `subscription`, drawn from
 * a plan's windows. `null` when the harness can't tell.
 */
export type HarnessBilling = "api-key" | "subscription";

// FIX-2145; FIX-2288.
/**
 * What one harness run has spent, as its harness reports it: at
 * the run's start, on each usage event its vendor sends, and when the run
 * ends, however it ends. Only what the vendor reported: a token
 * count or a cost the vendor never sent is `null`, never 0 and never an
 * estimate.
 */
export interface HarnessRunSpend {
  // FIX-2288.
  /**
   * The harness's own id for this run. A later report with the same
   * id replaces the earlier one, so a harness reports its running total, never
   * an increment. Absent: the report is one settled run of its own, and the
   * engine names it (a fresh `settled_…` id) as it counts it, so what a reader
   * reads back, and what a continuation recovers from the log, carries that id.
   */
  runId?: string;
  /** The harness, by the name a usage record is kept under (`claude-code`, `codex`, `cursor`). */
  harness: string;
  // FIX-2288.
  /**
   * The model the run uses, as the harness knows it: the one its
   * vendor named, else the one the run was started with. `null` when neither
   * is known (the vendor picked its default and never said which). Absent on
   * a report made before it existed.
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
  // FIX-3430.
  /** The last four characters of the key the run used, or `null` (or absent) when it used a sign-in or the harness can't tell. Never more of it. */
  key?: string | null;
}

// FIX-2145; FIX-2288.
/**
 * Report a harness run's spend to the running request. It is
 * counted in the request's spend, which request-end hooks are handed and
 * `readRequestSpend` reads; it is not a model call, so `ctx.request.tokenUsage`
 * and an action's token budget never see it.
 *
 * **A later report for the same run replaces the earlier one**.
 * With a `runId`, a harness reports as its run goes: at its start (its model,
 * tokens `null`), on each usage event its vendor sends (the run's total so
 * far), and from its `finally` when the run ends however it ends (the final
 * total). Each report carries the whole run so far, never an increment, and
 * the run counts once. Without a `runId`, each call is one settled run, which
 * the engine gives an id of its own.
 *
 * @returns `false` when the context carries no spend ledger: a hand-built
 *   test context, or a block run outside a request. Nothing is counted then.
 */
export function reportHarnessSpend(ctx: object, spend: HarnessRunSpend): boolean {
  const seam = (ctx as Pick<InternalBlockContext, typeof REQUEST_SPEND_SEAM>)[REQUEST_SPEND_SEAM];
  if (seam == null) return false;
  seam.reportHarnessRun(spend);
  return true;
}

/**
 * Hands one line to a run's turn in flight. Resolves `"delivered"` only when
 * the turn has the words; anything less (the run refused, the turn ended, the
 * call threw) is `"refused"`, and the caller sends the line some other way.
 *
 * It never rejects. It waits for the vendor's own answer rather than a timer:
 * a timeout cannot tell a refusal from a delivery, and guessing would send the
 * line twice.
 */
export type HarnessSteer = (text: string) => Promise<"delivered" | "refused">;

/**
 * Called by a harness while its run can take a line in flight, with the
 * {@link HarnessSteer} that does it, and again with `null` once it no longer
 * can, before the block returns, on every exit.
 *
 * A fact about one run, not about the harness: a harness that can steer still
 * has runs that can't (a cloud run, a turn not yet started). A harness that
 * never steers simply never calls it. The twin of {@link HarnessSessionHook}.
 */
export type HarnessSteerHook = (steer: HarnessSteer | null, ctx: HarnessCallbackContext) => void;

// FIX-2290.
/**
 * One thing a run did, as a {@link HarnessActivityHook} is handed it:
 * a completed assistant message, a tool call it started, or a whole block of
 * reasoning (`thinking`), in the shapes a harness's translator already
 * produces. Thinking carries no text: a host says only that the run is
 * thinking, never what the model reasoned.
 */
export type HarnessActivity =
  | { kind: "message"; text: string }
  | { kind: "tool"; name: string; /** The call's arguments, as the JSON text the vendor sent. */ arguments: string }
  | { kind: "thinking" };

/**
 * Called by a harness with each {@link HarnessActivity} of its run, so the host
 * can say how the run is doing (harness-manager keeps the task's status note
 * from it). Not awaited, and a throw or a rejection never fails the run: like
 * usage, it is a reading, not part of the work. A harness that reports none
 * never calls it.
 */
export type HarnessActivityHook = (activity: HarnessActivity, ctx: HarnessCallbackContext) => void;

// FIX-2794.
/**
 * Called by a harness on every event its run sends, of any kind: output, a
 * message delta, a tool call starting or its result. It carries nothing but
 * the fact that the run is still sending, so a host can tell a run that is
 * working from one that has gone silent (harness-manager stops a run that has
 * sent nothing for its idle window). Not awaited, and a throw never fails the
 * run. A harness that never calls it looks silent to such a host.
 */
export type HarnessEventHook = (ctx: HarnessCallbackContext) => void;

// FIX-2928.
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
 * - `deny`: it doesn't, the model is told with `message`, and the turn goes on.
 * - `held`: it doesn't run now, and the turn stops: a person decides it
 *   outside this run, and the session resumes with the answer.
 */
export type HarnessToolApprovalDecision =
  | { decision: "allow"; updatedInput?: unknown }
  | { decision: "deny"; message?: string }
  | { decision: "held"; message?: string };

/**
 * The `onToolApproval` feed: called by a harness that can ask about each tool
 * call before it runs (Claude Code). A harness that can't ignores it.
 */
export type HarnessToolApprovalHook = (
  request: HarnessToolApprovalRequest,
  ctx: HarnessCallbackContext,
) => HarnessToolApprovalDecision | Promise<HarnessToolApprovalDecision>;

/**
 * The feeds a runner hands a harness when it builds the block one run or turn
 * runs: where it works, which conversation it continues, and the hooks it
 * reports through.
 *
 * One type for every runner: a task run (the harness manager) and a session
 * turn (the session flow) both build it. A field only one of them fills is
 * optional and says so. A harness ignores a hook it cannot call.
 *
 * Why `onSession` and not only `cwd` and `resume`: a harness stopped on a
 * deadline returns no handle at all, so unless it hands the session id to
 * runner-owned durable state the moment its vendor names it, the next attempt
 * has nothing to resume.
 */
export interface HarnessFeeds {
  /** Where this run works. Provisioned by the runner, then handed back. */
  readonly cwd: HarnessResolver<string>;
  /**
   * Which conversation this run continues, or `null` to start fresh: the
   * first attempt or turn, and any after one whose harness never confirmed a
   * session, so a dead id is asked for once rather than forever.
   */
  readonly resume: HarnessResolver<string | null>;
  /** Called the moment the vendor names the session. The runner's only writer of that id. */
  readonly onSession: HarnessSessionHook;
  /**
   * Called with each subscription usage window the vendor reports during the
   * run, writing it into the run owner's usage record. A harness that reports
   * no usage ignores it.
   */
  readonly onUsage: HarnessUsageHook;
  /**
   * Where the run's working directory is, for a fence that names it (a
   * sandbox's writable paths). Its real path once `cwd` has provisioned it.
   */
  readonly worktree: HarnessResolver<string>;
  // FIX-2878.
  /**
   * The git directories outside the working directory that git writes when
   * the run commits, fetches or pushes there: a worktree checkout's own git
   * dir, its repository's objects, the run's branch folder and one remote's
   * tracking refs; never its config, hooks or other branches. For a sandbox
   * that names what a run may write; empty, or absent, when there are none to
   * add. Filled by the task runner, its talk turn, and the session runner when
   * its workspace names them.
   */
  readonly gitDirs?: HarnessResolver<readonly string[]>;
  /**
   * The model this run uses, or `undefined` for the harness's own options.
   * Filled by the session runner (the session's pick) and by the task runner
   * (the model the task's first claim froze). A harness hands it to its
   * vendor in place of its own `model` option.
   */
  readonly model?: HarnessResolver<HarnessModel | undefined>;
  // FIX-2900, FIX-2997.
  /**
   * How far this run reaches ({@link HarnessAccess}), or `undefined` for the
   * harness's own options, unchanged. A harness reads it once per run, a
   * resumed one included, and sets its vendor's limit for the level it is
   * handed. Filled by a runner from {@link narrowestAccess} over the place's
   * level and its own asks; absent is `undefined`.
   */
  readonly access?: HarnessResolver<HarnessAccess | undefined>;
  /**
   * Called by a harness whose run can take a line into its turn in flight,
   * with the steer that does it, and with `null` once it can't. Both runners
   * fill it; optional so a host wrapping the feeds in a slot of its own keeps
   * compiling.
   */
  readonly onSteerable?: HarnessSteerHook;
  /**
   * Called with each assistant message and tool call of the run. Filled by
   * the task runner, which keeps the task's status note from it.
   */
  readonly onActivity?: HarnessActivityHook;
  /**
   * Called on every event the run sends: each one starts the run's silence
   * window again (and, on a task run, marks its checkout lock live). A harness
   * that never calls it is stopped once that window has passed.
   */
  readonly onEvent?: HarnessEventHook;
  /**
   * Called by a harness that asks about each tool call before it runs. Handed
   * only when the runner is built with `approveTools`; absent otherwise. A
   * held call stops the run, waits for a person, and the conversation resumes
   * with the answer.
   */
  readonly onToolApproval?: HarnessToolApprovalHook;
}

/**
 * One coding harness, as a plain value: what a harness package (Claude Code,
 * Codex, Cursor, one of your own) exports and the harness kit's `harnesses`
 * slot holds. A scripted stand-in under the same `id` is a harness value too.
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
  // FIX-2878.
  /**
   * The model a run of it uses when it is fed none: what a task that names no
   * model freezes at its first claim, so a later change to it never reaches a
   * task already claimed. Absent: the harness's own options pick, and a task
   * freezes no model.
   */
  readonly defaultModel?: HarnessModel;
  /** The models it offers, when it can list them. */
  readonly models?: (options?: { signal?: AbortSignal }) => Promise<HarnessModelList>;
  // FIX-2997.
  /**
   * The value's own level ({@link HarnessAccess}): every run of it is narrowed
   * to at most this, whatever its place sets. A runner composes it with
   * {@link narrowestAccess}; it never widens a place. Absent: no narrowing.
   */
  readonly access?: HarnessAccess;
  // FIX-3452, FIX-3453.
  /**
   * What a run of it reads from outside by itself with nothing checking it for attempts to misuse
   * it, each named as the run is told it (`"web search"`). A runner says so at the start of its
   * task. Absent or empty: it isn't told.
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
