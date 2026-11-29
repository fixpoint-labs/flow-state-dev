// BP-031.
/**
 * `cursorAgent` — handler block running Cursor's coding agent through the
 * Cursor SDK's local runtime.
 *
 * The block starts (or resumes) a Cursor agent in a directory the HOST
 * resolved, sends one prompt, mirrors what the run says and does into the item
 * stream, and returns the framework's neutral harness handle plus Cursor's own
 * extras.
 *
 * Two things are configuration and never block input — the directory a run
 * writes in and the conversation it continues — because this block is exposed
 * to models as a tool through its capability, and a field on the input is a
 * field a model can set. Both arrive through resolvers the host writes.
 * The write side of the second one is `onSession`: the moment the SDK opens an
 * agent, the id goes to the host's durable state, BEFORE the prompt is sent. A
 * cancelled run returns no handle, so the hook is the only carrier that survives
 * exactly the deadline it exists for.
 *
 * `onSteerable` is the one channel the other way during a run: once a local
 * run is sent, the block offers the host Cursor's `run.steer`, so a line can
 * join the turn in flight, and withdraws it before returning.
 *
 * The run's outcome comes from `run.wait()` and from nowhere else. Cursor
 * reports its terminal result there rather than on the stream, so a `status`
 * message saying `FINISHED` is a note and nothing more. That is the difference
 * from Codex, whose translator has to decide how a turn ended from the last
 * event that arrived.
 *
 * Two opt-in options change what the block touches, and both are off by
 * default: `recordPlan` writes Cursor's confirmed to-do list into core's plan
 * record, and `env` runs Cursor's runtime in a child process with only that
 * environment (`./child-runtime`). One record is on by default:
 * `recordPullRequests` writes each pull request the run opens into core's
 * pull-request record. It is a session resource, not session state, so a task
 * board still dispatches the block.
 */
import { assertTestedSdkVersion, type InstalledSdkVersionReader } from "@flow-state-dev/core/internal";
import { handler } from "@flow-state-dev/core";
import {
  OBSERVED_PLAN,
  OBSERVED_PLAN_LIST,
  OBSERVED_PULL_REQUESTS,
  formatRunDuration,
  harnessConversationNamespace,
  harnessRunInputSchema,
  harnessRunNamespace,
  observedPlanCollection,
  observedPlanListCollection,
  observedPullRequestsCollection,
  promptWithTurnText,
  readHarnessTurnFiles,
  recordPullRequests as startPullRequestRecorder,
  replacePlanList,
  reportHarnessActivity,
  reportHarnessEvent,
  type PlanListCollection,
  reportHarnessSpend,
} from "@flow-state-dev/core/harness";
import { ATTACHMENT_IMAGE_TYPES, type AttachmentAccepts } from "@flow-state-dev/core/attachments";
import { randomUUID } from "node:crypto";
import type { DeclaredResourceEntry } from "@flow-state-dev/core/types";
import type {
  HarnessAccess,
  HarnessActivityHook,
  HarnessEventHook,
  HarnessCallbackContext,
  HarnessResolver,
  HarnessRunOutcome,
  HarnessSessionHook,
  HarnessSteer,
  HarnessSteerHook,
  PlanListItem,
} from "@flow-state-dev/core/harness";
import type { UsesSlot } from "@flow-state-dev/core";
import {
  createDefaultResolveCursorClient,
  readInstalledCursorSdkVersion,
} from "./cursor-client";
import { createChildProcessResolveCursorClient } from "./child-runtime";
import { closeOpenText, createEmitState, emitTranslatedEvent, finalizeOpenItems } from "./emit";
import { addUsage, normalizeUsage, translateCursorMessage } from "./translate";
import { estimateCursorCost } from "./cost";
import { cursorWorkingDirectory } from "./workspace-alias";
import {
  CursorAgentAbortedError,
  CursorAgentConfigError,
  CursorAgentRunError,
  CursorSdkNotInstalledError,
  isActiveRunFailure,
  isUnknownAgentFailure,
} from "./errors";
import {
  TESTED_CURSOR_SDK,
  CURSOR_SOURCE,
  cursorAgentHandleSchema,
  type CursorAgentHandle,
  type CursorAgentLike,
  type CursorCreateOptions,
  type CursorModelSelection,
  type CursorRunLike,
  type CursorRunResult,
  type CursorRunUsage,
  type CursorSendOptions,
  type CursorUserMessage,
  type ResolveCursorClient,
  type ResolvedCursorClient,
} from "./types";

/** A model named by id, or by id and settings. */
type ModelChoice = string | CursorModelSelection;

/** The selection a model option names, or `undefined` for "none named" (`null`, `undefined`, an empty id). */
function selectionOf(choice: ModelChoice | null | undefined): CursorModelSelection | undefined {
  if (choice === null || choice === undefined) return undefined;
  const selection = typeof choice === "string" ? { id: choice } : choice;
  return selection.id === "" ? undefined : selection;
}

/** The name Cursor's spend is kept under. */
const CURSOR_HARNESS = "cursor";

// FIX-2519.
/** What Cursor reads as a turn's files: images, sent as base64 with the prompt. A document reaches it as its text, after the prompt. */
const CURSOR_ACCEPTS: AttachmentAccepts = ATTACHMENT_IMAGE_TYPES;

/** Options for {@link cursorAgent}. */
export interface CursorAgentOptions {
  // BP-031.
  /**
   * Where the run works. Called once per invocation, before anything is
   * created, and its answer becomes the agent's `local.cwd`.
   *
   * **A resolver, never a field on the block's input** — a correctness
   * constraint, not a style preference. The same block is a model-facing tool
   * through the capability, so a directory reachable from the input is one the
   * model could choose. Omit it and the SDK picks its own default,
   * which is almost never what a host wants.
   */
  cwd?: HarnessResolver<string>;
  /**
   * Which conversation to continue. Called once per invocation; `null`, `""`
   * and `undefined` all mean "start a fresh agent".
   *
   * Same fence as `cwd`, and the same reason: a session id on the input is a
   * model resuming any conversation it has seen into the current checkout.
   */
  resume?: HarnessResolver<string | null | undefined>;
  // LAB-152 §9.
  /**
   * The write side of {@link resume}: called once, with the agent id, the
   * moment the SDK opens one — and before the prompt is sent.
   *
   * This is the only carrier that survives a cancelled run. A throw returns no
   * handle and a status item is transient by contract, so a host
   * whose deadline fired would otherwise have nothing to resume from. The hook
   * fires on a successful `create` / `resume` and on nothing else, which is why
   * a REFUSED resume never reaches it: the SDK throws instead of opening an
   * agent, so no dead id is ever written back over a good one.
   */
  onSession?: HarnessSessionHook;
  // FIX-2900.
  /**
   * What this run may do, resolved once per run, before the agent is created
   * or resumed. Absent, or `"full"`, is {@link agent} and {@link send} as
   * they are. `"read-only"` offers the agent reading tools only (`read`,
   * `grep`, `glob`, `ls`, `semSearch`, `readLints`, `readTodos`, an allowlist,
   * so a tool Cursor adds later is not offered), with no MCP server, custom
   * tool or subagent and no settings loaded from the checkout, over anything
   * those options set. The block declares `enforcesReadOnly` for it. A
   * Cursor that refuses one of those tool names fails the run; it never falls
   * back to full.
   */
  access?: HarnessResolver<HarnessAccess>;
  /**
   * Offered Cursor's `run.steer` once the prompt is sent, on a run that has
   * one (a local run), so the host can hand a line to the turn in flight; then
   * `null` before the block returns, on every exit. Never called for a run
   * that can't steer.
   *
   * The steer answers `"delivered"` only for Cursor's `complete_delivered`;
   * `revert_to_followup`, a throw, or a line sent after the offer was
   * withdrawn are `"refused"`, and the host sends the line its own way. A turn
   * that ends with an answer still owed waits for it before the block returns,
   * with no timer; only a run stopped from outside (its deadline) leaves one
   * unanswered.
   */
  onSteerable?: HarnessSteerHook;
  // FIX-2290.
  /**
   * Called with each tool call the run starts, so a host can say
   * how the run is doing. Not awaited, and a throw is logged and swallowed.
   * Assistant text is not reported: Cursor streams it in pieces, and a piece
   * is not a line a person can read.
   */
  onActivity?: HarnessActivityHook;
  // FIX-2794.
  /**
   * Called on every event the run sends, of any kind, so a host can tell a
   * working run from a silent one. Not awaited, and a throw is logged and
   * swallowed.
   */
  onEvent?: HarnessEventHook;
  /**
   * Which model the run uses: a fixed id, or a resolver called once per
   * invocation, like `cwd` and `resume`, so one block can run a different
   * model for each run. It becomes the agent's `model` on `Agent.create` and
   * `Agent.resume` alike, and the cost-estimate fallback.
   *
   * A model with settings (a Grok's effort) is named as `{ id, params }`: the
   * resolver may return one per run, and a fixed one is the same value for
   * every run (the same as `agent.model`).
   *
   * `null`, `""` and `undefined` from the resolver all mean "no model named",
   * and Cursor's SDK refuses a local agent with none, so name one here or on
   * `agent.model`. Setting this beside `agent.model` or `send.model` is
   * refused when the block is built: one owner per value.
   */
  model?: string | CursorModelSelection | HarnessResolver<string | CursorModelSelection | null | undefined>;
  /**
   * The SDK's agent options, forwarded verbatim to `Agent.create` /
   * `Agent.resume` (model, api key, mode, tools, MCP servers, the rest of
   * `local` besides `cwd`).
   *
   * `model` here is also the cost-estimate fallback — used when the run's own
   * `system` message does not name the model that ran. Cursor's SDK refuses to
   * create a local agent without one, so this is not optional in practice.
   *
   * An `agentId`, a `cloud` bag, or a `local.cwd` in this group is refused when
   * the block is built: each has exactly one owner (`resume`, "this version is
   * local-only", and `cwd`).
   */
  agent?: CursorCreateOptions;
  /**
   * The SDK's send options, forwarded verbatim to `agent.send`. A `cloud` bag
   * here is refused for the same reason it is refused on {@link agent}.
   */
  send?: CursorSendOptions;
  /**
   * Record Cursor's to-do list in the run's plan record, core's
   * `observed-plan` collection, with its `observed-plan-list` marker. Default
   * `false`.
   *
   * On, the block declares both collections and, each time Cursor confirms an
   * update to its list, writes the whole list it confirmed through core's
   * `replacePlanList`: a row per place, Cursor's own status words, under the
   * agent's conversation namespace (`harnessConversationNamespace(agentId)`),
   * so a later run of the same agent keeps the list until Cursor changes it.
   * Each run also leaves a pointer to that namespace under its own. The update
   * Cursor sent is never written; it can name only part of the list. A list
   * that cannot be stored in full marks the conversation's marker incomplete
   * and the run carries on.
   *
   * Off, the block writes no plan.
   */
  recordPlan?: boolean;
  /**
   * Record each pull request the run opens in core's pull-request record
   * (`observed-pull-requests`). Default `true`: the block declares the
   * collection and starts the request's recorder (core's
   * `recordPullRequests`), which reads Cursor's shell calls as they settle. A
   * `gh pr create` whose result names a pull request is a row; a `gh pr view`
   * is not. `false` declares nothing and records nothing.
   */
  recordPullRequests?: boolean;
  /**
   * The environment Cursor's runtime sees, and all of it. Default: unset,
   * which runs the runtime in this process, where every command Cursor runs
   * inherits the server's whole `process.env`.
   *
   * Set, the block runs Cursor's local runtime in a separate Node process
   * whose environment is exactly this, nothing inherited, so the commands
   * Cursor runs start with only these variables. Cursor's SDK has no
   * environment option of its own and copies its process's environment into
   * every shell it starts, so the process is the only lever.
   *
   * Not a security boundary. The process runs as the same OS user as the
   * server, and on Linux a command can read any same-user process's
   * environment through `/proc/<pid>/environ`, the server's included. Use a
   * separate user or a container when that matters. Build it with
   * core's `harnessEnv({ pass: [...] })`. Name `PATH` (the run's shell commands
   * are found through it) and `HOME` (Cursor keeps its agents and its stored
   * login under it, so a resumed agent is found only with the same `HOME`), and
   * `CURSOR_API_KEY` unless `agent.apiKey` carries the key.
   *
   * A process that cannot start, or that dies, fails the run with the reason.
   * It never falls back to this process. Because the options cross a process
   * boundary, a function anywhere in `agent` or `send` (`onStep`, `onDelta`,
   * custom tools) is refused when the block is built, and so is a custom
   * `resolveCursorClient`, which would bypass the separate process.
   */
  env?: Record<string, string>;
  /**
   * Host hook resolving the Cursor client. Default: lazy SDK import, or the
   * child process when {@link CursorAgentOptions.env} is set. Not allowed
   * together with `env`.
   */
  resolveCursorClient?: ResolveCursorClient;
  /** Capabilities forwarded to the underlying handler. */
  uses?: UsesSlot;
  /** Block name. Default `"cursor-agent"`. */
  name?: string;
}

/**
 * The version gate's test seam, keyed by a symbol this module does not export
 * from the package root.
 *
 * It is deliberately not a field on {@link CursorAgentOptions}. A host able to
 * substitute its own version reader could answer with the tested version and run
 * an unvalidated wire — which would make the exact-version refusal, one of the
 * three things this package promises, a claim rather than a guarantee. The specs
 * import this symbol from the module directly; a consumer of the package cannot
 * name it, so the only reachable behaviour is the real gate.
 */
export const INTERNAL_CURSOR_SDK_VERSION_READER = Symbol("cursor.internal.readInstalledSdkVersion");

/**
 * The module the `env` child process loads the SDK from, keyed
 * by a symbol for the same reason as {@link INTERNAL_CURSOR_SDK_VERSION_READER}: the
 * specs point the child at a scripted SDK, and no host can.
 */
export const INTERNAL_CHILD_SDK_MODULE = Symbol("cursor.internal.childSdkModule");

/** The shape the specs pass through the symbols above. */
interface InternalTestSeams {
  [INTERNAL_CURSOR_SDK_VERSION_READER]?: InstalledSdkVersionReader;
  [INTERNAL_CHILD_SDK_MODULE]?: string;
}

/**
 * The plan record's two collections, declared on the block when `recordPlan`
 * is on. Declared statically because `defineFlow` collects resources off block
 * definitions at build time; a collection nobody declared is never registered.
 */
const planRecordResources: Record<string, DeclaredResourceEntry> = {
  [OBSERVED_PLAN]: observedPlanCollection,
  [OBSERVED_PLAN_LIST]: observedPlanListCollection,
};

/** The pull-request record's collection, declared when `recordPullRequests` is on. */
const pullRequestResources: Record<string, DeclaredResourceEntry> = {
  [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection,
};

/** Writes one confirmed list into this invocation's plan record. */
type PlanWriter = (items: PlanListItem[]) => Promise<void>;

/**
 * Facts accumulated while the stream is being read. `wait()` later overwrites
 * whatever it is authoritative for; these are the fallbacks for a run whose
 * `wait` is unsupported or whose result carries no usage / model of its own.
 */
interface MirrorFacts {
  usage: CursorRunUsage | null;
  model: string | undefined;
}

/** What {@link settleRun} learned from the SDK's terminal record. */
interface SettledRun {
  outcome: HarnessRunOutcome | null;
  usage: CursorRunUsage | null;
  model: string | undefined;
  failureMessage: string | null;
  resultText: string | null;
}

// BP-031.
/**
 * Refuse a forwarded option group carrying something the block owns.
 *
 * A runtime check rather than a type-level one because the types this package
 * declares for the two groups already omit these keys — so the only way one
 * arrives is a caller spreading an untyped bag, which is exactly the case a
 * type cannot catch and the case that matters.
 *
 * `agent.local.cwd` is nested. Checking the group as a flat bag would miss it,
 * and a host that put the directory there expecting it to be forwarded would
 * silently lose to the resolver — the worse of the two bugs, because the run
 * would work in a different directory than the one they named.
 */
function assertNoOwnedKeys(agent: CursorCreateOptions | undefined, send: CursorSendOptions | undefined): void {
  if (agent !== undefined) {
    const bag = agent as Record<string, unknown>;
    if ("agentId" in bag) {
      throw new CursorAgentConfigError(
        "cursorAgent: `agent.agentId` is not forwarded — the `resume` resolver owns which conversation a run continues. Remove it from `agent`.",
      );
    }
    if ("cloud" in bag) {
      throw new CursorAgentConfigError(
        "cursorAgent: `agent.cloud` is not forwarded — this version drives Cursor's local runtime only. Remove it from `agent`.",
      );
    }
    const local = bag.local as Record<string, unknown> | undefined;
    if (local !== undefined && "cwd" in local) {
      throw new CursorAgentConfigError(
        "cursorAgent: `agent.local.cwd` is not forwarded — the `cwd` resolver owns where a run works. Remove it from `agent.local`.",
      );
    }
  }
  if (send !== undefined && "cloud" in (send as Record<string, unknown>)) {
    throw new CursorAgentConfigError(
      "cursorAgent: `send.cloud` is not forwarded — this version drives Cursor's local runtime only. Remove it from `send`.",
    );
  }
}

/**
 * Refuse what cannot cross into the `env` child process.
 *
 * Options reach the child as data, so a function in either group would be
 * dropped or fail to send at run time; refusing it here names it at wiring
 * time instead. A custom client resolver is refused because it would bypass
 * the child process entirely, and with it the narrowed environment.
 */
function assertFenceable(
  agent: CursorCreateOptions | undefined,
  send: CursorSendOptions | undefined,
  resolveCursorClient: ResolveCursorClient | undefined,
): void {
  if (resolveCursorClient !== undefined) {
    throw new CursorAgentConfigError(
      "cursorAgent: `env` and `resolveCursorClient` cannot be set together — `env` runs Cursor's runtime in a child process the package starts, and a custom client would run outside it. Drop one.",
    );
  }
  const walk = (value: unknown, path: string): void => {
    if (typeof value === "function") {
      throw new CursorAgentConfigError(
        `cursorAgent: \`${path}\` is a function, and with \`env\` set the options cross into Cursor's runtime process as data. Remove it, or leave \`env\` unset.`,
      );
    }
    if (value !== null && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
    }
  };
  walk(agent, "agent");
  walk(send, "send");
}

/**
 * Build the Cursor harness block.
 *
 * Refuses to build against an installed `@cursor/sdk` that is not the tested
 * version, and against an option group carrying an agent id, a cloud bag, or a
 * working directory. Both are configuration errors a host sees at wiring time.
 */
export function cursorAgent(options: CursorAgentOptions = {}) {
  const {
    cwd: resolveCwd,
    resume: resolveResume,
    onSession,
    onSteerable,
    onActivity,
    onEvent,
    access: resolveAccess,
    model,
    agent: agentOptions,
    send: sendOptions,
    recordPlan = false,
    recordPullRequests = true,
    env,
    uses,
    name = "cursor-agent",
  } = options;

  assertTestedSdkVersion(
    TESTED_CURSOR_SDK,
    (options as InternalTestSeams)[INTERNAL_CURSOR_SDK_VERSION_READER] ?? readInstalledCursorSdkVersion,
  );
  assertNoOwnedKeys(agentOptions, sendOptions);
  if (model !== undefined && (agentOptions?.model !== undefined || sendOptions?.model !== undefined)) {
    throw new CursorAgentConfigError(
      `cursorAgent: \`model\` and \`${agentOptions?.model !== undefined ? "agent" : "send"}.model\` cannot be set together — each names the model a run uses. Drop one.`,
    );
  }
  if (env !== undefined) assertFenceable(agentOptions, sendOptions, options.resolveCursorClient);
  const resolveCursorClient =
    env !== undefined
      ? createChildProcessResolveCursorClient({
          env: ownStrings(env),
          sdkModule: (options as InternalTestSeams)[INTERNAL_CHILD_SDK_MODULE],
        })
      : (options.resolveCursorClient ?? createDefaultResolveCursorClient());

  // Declares `accepts` (core's harness contract): the image types a turn may
  // carry, read by a host before it starts the turn.
  return Object.assign(handler({
    name,
    description:
      "Run Cursor's coding agent through the Cursor SDK, mirroring its streamed items into FSD items.",
    // The contract's own schema, not a local copy: a hand-rolled duplicate
    // would sit in the type-level conformance assertion's blind spot
    // (parameter bivariance accepts extra required input fields) and stay
    // silent if the contract's input ever grew.
    inputSchema: harnessRunInputSchema,
    outputSchema: cursorAgentHandleSchema,
    // Session resources, never session state, which task boards refuse.
    ...(recordPlan || recordPullRequests
      ? {
          resources: {
            ...(recordPlan ? planRecordResources : {}),
            ...(recordPullRequests ? pullRequestResources : {}),
          },
        }
      : {}),
    ...(uses !== undefined ? { uses } : {}),
    execute: async (input, ctx: HarnessCallbackContext): Promise<CursorAgentHandle> => {
      const prompt = input.prompt?.trim();
      if (!prompt) {
        throw new CursorAgentRunError("cursorAgent requires a non-empty prompt.");
      }
      // A deadline that has already fired must not start a runtime it will
      // immediately have to kill.
      if (ctx.signal?.aborted) throw new CursorAgentAbortedError(null, ctx.signal.reason);
      // A file Cursor can't take refuses the run before a runtime starts, and
      // every file is read before one does: a file that can't be read stops
      // the turn rather than running it without the file.
      // A document goes as its text after the prompt: the SDK takes no documents (FIX-2520 D1).
      const turnFiles = await readHarnessTurnFiles("Cursor", ctx, CURSOR_ACCEPTS, input.attachments);
      const text = promptWithTurnText(prompt, turnFiles);
      const message =
        turnFiles.files.length === 0
          ? text
          : { text, images: turnFiles.files.map((file) => ({ data: file.base64(), mimeType: file.mediaType })) };
      if (recordPullRequests) startPullRequestRecorder(ctx);

      const emitState = createEmitState();
      let writePlan: PlanWriter | null = null;
      const dispatchedAt = Date.now();
      let agent: CursorAgentLike | null = null;
      let steering: SteerOffer | null = null;
      let sessionId: string | null = null;
      let runModel: CursorModelSelection | undefined;
      const spendRunId = `cursor:${randomUUID()}`;
      // What the run has spent so far, kept as it streams so a run that is
      // stopped or fails still reports the turns it finished (FIX-2145).
      // `undefined` until a run was sent: nothing was spent before.
      let spent: RunSpent | undefined;
      // Set once this invocation holds the agent's claim; called on every exit.
      let releaseClaim: (() => void) | null = null;

      try {
        // Resolved once, before the agent is opened, beside its directory and conversation.
        runModel = selectionOf(typeof model === "function" ? await model(ctx) : model);
        // FIX-2900: resolved beside them; on read-only, the reading-tools allowlist wins over the host's options.
        const readOnly = resolveAccess !== undefined && (await resolveAccess(ctx)) === "read-only";
        agent = await openAgent({
          ctx,
          resolveCwd,
          resolveResume,
          onSession,
          agentOptions: runModel === undefined ? agentOptions : { ...agentOptions, model: runModel },
          readOnly,
          resolveCursorClient,
        });
        sessionId = agent.agentId;
        // Opened once the agent is known: the plan is the agent's conversation's.
        if (recordPlan) writePlan = await openPlanWriter(ctx, agent.agentId);
        // An already-fired deadline must not start a run it will immediately
        // have to cancel — the resolvers, the client, create/resume and
        // `onSession` all await before this, and a signal that is already
        // aborted never fires `abort` again.
        if (ctx.signal?.aborted) throw new CursorAgentAbortedError(agent.agentId, ctx.signal.reason);
        // One run at a time per agent: wait out this process's own run on it
        // first, so Cursor never refuses a turn for a run that is ours.
        releaseClaim = await claimAgent(agent.agentId, ctx);
        const run = await sendReleasingOrphan(agent, message, readOnly ? readOnlySendOptions(sendOptions) : sendOptions, ctx);
        // Reported from here on as the run goes (FIX-2288), under one id for
        // the run: its configured model and no tokens at once, then each
        // finished turn's running total, then the settled total.
        const runSpent: RunSpent = {
          usage: null,
          model: runModel?.id ?? agentOptions?.model?.id ?? null,
          report: () => reportCursorSpend(ctx, spendRunId, runSpent),
        };
        spent = runSpent;
        runSpent.report();
        steering = offerSteer(run, ctx, onSteerable);
        const mirrored = await mirrorRun(run, ctx, emitState, name, writePlan, spent, onActivity, onEvent);
        const settled = await settleRun(run, mirrored, ctx.signal);
        runSpent.usage = settled.usage;
        // The settled model wins over the configured or streamed one, as on the handle.
        if (settled.model !== undefined) runSpent.model = settled.model;
        if (steering !== null) {
          steering.withdraw();
          await steering.answered(ctx.signal);
        }
        // A call still `running` when the stream closed has no result coming,
        // and an `error` or `cancelled` wait is an OUTCOME this block returns
        // rather than a throw — so the `catch` below never sees it. Left open,
        // the tool item would read in_progress under a handle that says the
        // run is over.
        await finalizeOpenItems(ctx, emitState, name);
        return buildHandle({
          sessionId,
          dispatchedAt,
          settled,
          finalMessage: emitState.finalMessage,
          configuredModel: runModel?.id ?? agentOptions?.model?.id,
          name,
          ctx,
        });
      } catch (err) {
        await finalizeOpenItems(ctx, emitState, name);
        const failure = toRunFailure(err, sessionId);
        await emitTranslatedEvent(
          { kind: "error", message: failure.message, code: failure.code },
          ctx,
          emitState,
          name,
        );
        throw failure;
      } finally {
        steering?.withdraw();
        // What the run spent, into the request, however it ended (FIX-2145):
        // tokens only, cached prompt tokens counted as input. Cursor's cost is
        // an estimate and its billing unknown.
        spent?.report();
        closeQuietly(agent);
        // After the close: the next turn on the agent starts once this run's runtime is let go.
        releaseClaim?.();
      }
    },
  }), { accepts: CURSOR_ACCEPTS, enforcesReadOnly: true as const });
}

/**
 * The agents this process has a run on, each with a promise that settles when
 * its invocation lets the agent go. Cursor's local store lets an agent hold
 * one run at a time, so a second turn on an agent here waits for the first
 * instead of being refused for it.
 */
const claimedAgents = new Map<string, Promise<void>>();

/**
 * Wait until no other invocation in this process holds `agentId`, then hold
 * it. The claim is taken synchronously after the last wait, so two waiters
 * never both get through. The wait is raced against the block's signal: a
 * stopped turn stops waiting and leaves the live run alone.
 */
async function claimAgent(agentId: string, ctx: HarnessCallbackContext): Promise<() => void> {
  let said = false;
  for (let held = claimedAgents.get(agentId); held !== undefined; held = claimedAgents.get(agentId)) {
    if (!said) {
      ctx.emit.status(`Cursor agent ${agentId} is finishing a run; this turn starts when it ends.`);
      said = true;
    }
    const deadline = abortRace(ctx.signal);
    try {
      await Promise.race([held, deadline.promise]);
    } finally {
      deadline.dispose();
    }
  }
  let release: () => void = () => {};
  const claim = new Promise<void>((resolve) => {
    release = resolve;
  });
  claimedAgents.set(agentId, claim);
  return () => {
    if (claimedAgents.get(agentId) === claim) claimedAgents.delete(agentId);
    release();
  };
}

/**
 * Send the turn. When Cursor refuses it for a run still in progress on the
 * agent, that run is not one of ours (this invocation holds the agent's claim
 * in this process): it is a run whose runtime is gone, most often cut by a
 * server restart, which Cursor's local store records as running until someone
 * cancels it. Release it and send once more. A refusal that can't be cleared
 * fails the turn once, saying so, rather than leaving every later turn on the
 * agent to fail the same way.
 */
async function sendReleasingOrphan(
  agent: CursorAgentLike,
  message: string | CursorUserMessage,
  sendOptions: CursorSendOptions | undefined,
  ctx: HarnessCallbackContext,
): Promise<CursorRunLike> {
  try {
    return await agent.send(message, sendOptions);
  } catch (err) {
    if (!isActiveRunFailure(err)) throw err;
    if (agent.releaseActiveRun === undefined) throw agentBusy(agent.agentId, err);
    try {
      await agent.releaseActiveRun();
    } catch (releaseErr) {
      throw agentBusy(agent.agentId, releaseErr);
    }
    ctx.emit.status(
      `Cursor agent ${agent.agentId} still recorded a run in progress from a runtime that is gone. ` +
        "It was cancelled, and this turn is sent again.",
      { transient: false },
    );
    try {
      return await agent.send(message, sendOptions);
    } catch (again) {
      if (isActiveRunFailure(again)) throw agentBusy(agent.agentId, again);
      throw again;
    }
  }
}

/** The failure for an agent Cursor still holds a run on that this block couldn't release. */
function agentBusy(agentId: string, err: unknown): CursorAgentRunError {
  const reason = err instanceof Error ? err.message : String(err);
  return new CursorAgentRunError(
    `Cursor agent ${agentId} still has a run in progress, and it could not be released: ${reason}`,
    { cause: reason },
    err,
  );
}

// FIX-2145, FIX-2288.
/** What a run has spent so far, and how to report it. */
interface RunSpent {
  usage: CursorRunUsage | null;
  /** The model the run uses: the configured one, then the one the stream names. */
  model: string | null;
  report(): void;
}

/**
 * Report a run's spend so far: tokens only, cached prompt tokens counted as
 * input. Cursor's cost is an estimate and its billing unknown. Each report
 * replaces the run's last.
 */
function reportCursorSpend(ctx: HarnessCallbackContext, runId: string, spent: RunSpent): void {
  const usage = spent.usage;
  reportHarnessSpend(ctx, {
    runId,
    harness: CURSOR_HARNESS,
    model: spent.model,
    inputTokens: usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : null,
    outputTokens: usage?.outputTokens ?? null,
    costUsd: null,
    billing: null,
  });
}

/** A run's live steer while the host holds it. */
interface SteerOffer {
  /** Stop taking lines and tell the host. Idempotent. */
  withdraw(): void;
  /** Wait for every line already handed over to have Cursor's answer, or for the deadline. */
  answered(signal: AbortSignal | undefined): Promise<void>;
}

/**
 * Offer `run.steer` to the host, when there is a host to offer it to and the
 * run has one. Not gated on `supports`: the SDK's probe knows no `"steer"`
 * operation and answers `false` for it on every run (1.0.40). A run whose
 * steer can't take a line answers "send it as a follow-up", which is `refused`.
 */
function offerSteer(
  run: CursorRunLike,
  ctx: HarnessCallbackContext,
  onSteerable: HarnessSteerHook | undefined,
): SteerOffer | null {
  if (onSteerable === undefined || typeof run.steer !== "function") return null;
  const runSteer = run.steer.bind(run);
  const pending = new Set<Promise<unknown>>();
  let open = true;
  const steer: HarnessSteer = (text) => {
    if (!open) return Promise.resolve("refused");
    const answer = Promise.resolve()
      .then(() => runSteer(text))
      .then(
        (outcome) => (outcome === "complete_delivered" ? ("delivered" as const) : ("refused" as const)),
        () => "refused" as const,
      );
    pending.add(answer);
    void answer.finally(() => pending.delete(answer));
    return answer;
  };
  onSteerable(steer, ctx);
  return {
    withdraw() {
      if (!open) return;
      open = false;
      onSteerable(null, ctx);
    },
    async answered(signal) {
      if (pending.size === 0) return;
      const deadline = abortRace(signal);
      try {
        await Promise.race([Promise.all([...pending]), deadline.promise]);
      } finally {
        deadline.dispose();
      }
    },
  };
}

// BP-031.
/**
 * Open (or resume) the agent, fire {@link CursorAgentOptions.onSession}, and
 * hand the live agent back. The prompt is not sent here — the hook must run
 * first, or a cancelled send would leave the host with nothing to resume.
 *
 * Both resolvers run once, before anything is created, so the directory the
 * SDK is handed and the agent it continues cannot be two different answers
 * from one resolver.
 *
 * Neither is handed the run's input, and that is the contract's guarantee
 * rather than an omission here: the prompt is the one thing a model controls,
 * so a directory or a session id derived from it is a decision made from
 * caller-controllable input. The resolver signature takes the
 * context alone, which makes that unavailable rather than merely discouraged.
 */
async function openAgent(args: {
  ctx: HarnessCallbackContext;
  resolveCwd: HarnessResolver<string> | undefined;
  resolveResume: HarnessResolver<string | null | undefined> | undefined;
  onSession: HarnessSessionHook | undefined;
  agentOptions: CursorCreateOptions | undefined;
  readOnly: boolean;
  resolveCursorClient: ResolveCursorClient;
}): Promise<CursorAgentLike> {
  const workingDirectory = args.resolveCwd === undefined ? undefined : await args.resolveCwd(args.ctx);
  const resumeIdRaw = args.resolveResume === undefined ? null : await args.resolveResume(args.ctx);
  // `""` is treated as `null`: a host reading an unset field out of its own
  // state should get a fresh agent, not a resume of the empty id.
  const resumeId = resumeIdRaw === undefined || resumeIdRaw === "" ? null : resumeIdRaw;

  const client = await args.resolveCursorClient(args.ctx);
  // A deep directory reaches the SDK through a short link: Cursor names its
  // state directory after the whole path, and a long one does not fit.
  const sdkDirectory = workingDirectory === undefined ? undefined : await cursorWorkingDirectory(workingDirectory);
  const createOptions = mergeCreateOptions(args.agentOptions, sdkDirectory, args.readOnly);
  const agent =
    resumeId === null ? await client.create(createOptions) : await resumeAgent(client, resumeId, createOptions);

  try {
    await args.onSession?.(agent.agentId, args.ctx);
  } catch (err) {
    // The hook is the host's. A throw must not leak the runtime it just opened
    // — the outer `finally` will close again, and `closeQuietly` is idempotent
    // enough for that, but closing here means a hook that throws during a
    // long-lived host does not wait for the rest of `execute` to unwind.
    closeQuietly(agent);
    throw err;
  }
  args.ctx.emit.status(`Cursor agent ${agent.agentId}`);
  return agent;
}

/**
 * Resume `agentId`, classifying Cursor's refusal in core's vocabulary.
 *
 * Only a throw from `resume` itself is asked whether it is a refusal: the
 * agent is confirmed the moment `resume` returns, so any later failure is an
 * error on an agent Cursor did know. Every other throw passes through as it
 * was, for `toRunFailure` to wrap.
 */
async function resumeAgent(
  client: ResolvedCursorClient,
  agentId: string,
  createOptions: CursorCreateOptions & { local?: { cwd?: string } },
): Promise<CursorAgentLike> {
  try {
    return await client.resume(agentId, createOptions);
  } catch (err) {
    if (!isUnknownAgentFailure(err)) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new CursorAgentRunError(
      `Cursor did not continue agent ${agentId}: ${reason}`,
      { cause: reason },
      err,
      "unknown-conversation",
    );
  }
}

/**
 * The plan writer for this invocation, or `null` when the flow has not
 * registered the plan record's collections.
 *
 * The rows and their marker go under the agent's conversation namespace, so
 * every turn of one agent updates one plan, and a new agent starts with none.
 * The run's own marker gets a pointer to it, written here, before any turn's
 * list: a turn that never touches its to-do list still leads a reader to the
 * plan. Missing collections are a wiring gap a status note names; a write that
 * fails is a status note too. The run goes on unrecorded rather than failing
 * over bookkeeping.
 */
async function openPlanWriter(ctx: HarnessCallbackContext, agentId: string): Promise<PlanWriter | null> {
  const plan = ctx.resources?.[OBSERVED_PLAN] as PlanListCollection | undefined;
  const marker = ctx.resources?.[OBSERVED_PLAN_LIST] as PlanListCollection | undefined;
  if (typeof plan?.upsert !== "function" || typeof marker?.upsert !== "function") {
    ctx.emit.status(
      `Cursor agent is not recording this run's plan: the "${OBSERVED_PLAN}" and ` +
        `"${OBSERVED_PLAN_LIST}" collections are not registered on this flow.`,
      { transient: false },
    );
    return null;
  }
  const namespace = harnessConversationNamespace(agentId);
  const requestId = ctx.request.identity.id;
  try {
    await marker.upsert(harnessRunNamespace(ctx), { conversation: namespace });
  } catch (err) {
    ctx.emit.status(
      `Cursor's plan pointer was not recorded: ${err instanceof Error ? err.message : String(err)}`,
      { transient: false },
    );
  }
  return async (items) => {
    const written = await replacePlanList(plan, marker, namespace, items, { requestId });
    if (written.status === "incomplete") {
      ctx.emit.status(`Cursor's plan was not recorded in full: ${written.reason}`, { transient: false });
    }
  };
}

/** The entries of `env` that are strings, in a fresh object nothing else holds. */
function ownStrings(env: Record<string, string>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") copy[key] = value;
  }
  return copy;
}

/**
 * The SDK's create/resume options, with the resolved directory folded into
 * `local.cwd` and nothing else invented.
 *
 * Spreading `agentOptions` first and then replacing `local` is what keeps a
 * host's `local.dirs` (and the rest of that bag) intact while still giving
 * `cwd` exactly one owner.
 */
function mergeCreateOptions(
  agentOptions: CursorCreateOptions | undefined,
  workingDirectory: string | undefined,
  readOnly: boolean,
): CursorCreateOptions & { local?: { cwd?: string } } {
  const local = {
    ...(agentOptions?.local ?? {}),
    ...(workingDirectory !== undefined ? { cwd: workingDirectory } : {}),
  };
  const hasLocal = workingDirectory !== undefined || agentOptions?.local !== undefined;
  const merged = {
    ...(agentOptions ?? {}),
    ...(hasLocal ? { local } : {}),
  };
  if (!readOnly) return merged;
  // FIX-2900: a read-only run, on create and on resume alike (Cursor keeps none of these on the agent).
  const { agents: _agents, ...rest } = merged;
  const { customTools: _customTools, ...readOnlyLocal } = local;
  return { ...rest, tools: [...READ_ONLY_TOOLS], mcpServers: {}, local: { ...readOnlyLocal, settingSources: [] } };
}

// FIX-2900.
/**
 * The tools a read-only run is offered: reading ones only. An allowlist, so a
 * tool Cursor adds later is not offered; without `mcp`, no MCP tool is either.
 */
const READ_ONLY_TOOLS = ["read", "grep", "glob", "ls", "semSearch", "readLints", "readTodos"];

// FIX-2900.
/** A read-only run's send options: the host's, without the MCP servers or custom tools a send can add. */
function readOnlySendOptions(sendOptions: CursorSendOptions | undefined): CursorSendOptions | undefined {
  if (sendOptions === undefined) return undefined;
  const { mcpServers: _mcpServers, local, ...rest } = sendOptions;
  const { customTools: _customTools, ...sendLocal } = local ?? {};
  return { ...rest, ...(local === undefined ? {} : { local: sendLocal }) };
}

/**
 * Drain `run.stream()`, racing each `next()` against the block's own signal.
 * The usage summed so far is also kept on `spent` as each turn reports it, so
 * the caller can report it when the run is stopped mid-way.
 *
 * The SDK is still told about cancel via {@link cancelQuietly} when the race
 * loses or the stream throws — that is what stops the local runtime — even
 * though the block does not rely on the SDK's rejection to stop waiting. Both
 * halves are needed: racing without cancelling leaves the runtime running
 * after the block has walked away, and cancelling without racing leaves the
 * block hanging on a stream the deadline already gave up on.
 *
 * Usage and the model id are collected here as facts about the RUN, not as
 * emissions. `emitTranslatedEvent` no-ops those two kinds; the handle reads
 * them off the same translated event.
 */
async function mirrorRun(
  run: CursorRunLike,
  ctx: HarnessCallbackContext,
  emitState: ReturnType<typeof createEmitState>,
  blockName: string,
  writePlan: PlanWriter | null,
  spent: RunSpent,
  onActivity: HarnessActivityHook | undefined,
  onEvent: HarnessEventHook | undefined,
): Promise<MirrorFacts> {
  const stream = run.stream();
  const iterator = stream[Symbol.asyncIterator]();
  const deadline = abortRace(ctx.signal);
  let usage: CursorRunUsage | null = null;
  let model: string | undefined;
  try {
    for (;;) {
      const pending = iterator.next();
      // The losing side of a race still settles, and nothing is awaiting it
      // any more. When the deadline wins, the runtime is cancelled moments
      // later and this rejects — unhandled, which can take a host's process
      // down over a cancel that worked. Claiming the rejection here does not
      // hide it from the `await` below: a promise may have any number of
      // reactions, and the one that matters still sees it.
      pending.catch(() => {});
      const next = await Promise.race([pending, deadline.promise]);
      if (next.done === true) break;
      reportHarnessEvent(onEvent, ctx);
      for (const event of translateCursorMessage(next.value)) {
        if (event.kind === "run_usage") {
          usage = addUsage(usage, event.usage);
          spent.usage = usage;
          // A finished turn: the run's total so far (FIX-2288).
          spent.report();
        } else if (event.kind === "model") {
          model = event.model;
          spent.model = event.model;
          // The model the run named, on the task before its first turn's tokens (FIX-2288).
          spent.report();
        } else if (event.kind === "plan_list") {
          // Written in stream order, so the record ends equal to the last list
          // Cursor confirmed. An empty list is still a write: it is what tells
          // "the plan is empty" from "no plan recorded".
          // Awaited on purpose: a write left in flight could land after the next list's.
          await writePlan?.(event.items);
        }
        if (event.kind === "tool_call" || event.kind === "reasoning") reportHarnessActivity(onActivity, event, ctx);
        await emitTranslatedEvent(event, ctx, emitState, blockName);
      }
    }
    // The last text has no event after it to close it; the handle reads
    // `finalMessage` as soon as the stream is done.
    await closeOpenText(ctx, emitState);
    return { usage, model };
  } catch (err) {
    await cancelQuietly(run);
    throw err;
  } finally {
    deadline.dispose();
    // Tell the stream nobody is reading it any more. On the normal path the
    // generator is already done and this is a no-op; on the abort and throw
    // paths it is what lets the SDK release the reader instead of holding it
    // for a consumer that has gone.
    void iterator.return?.().catch(() => {});
  }
}

// LAB-152's contract.
/**
 * Read the run's outcome from `run.wait()` — the sole authority.
 *
 * A stream `status` of `FINISHED` was already mirrored as a note and must not
 * decide this. `wait` is what the SDK documents as the terminal record, and it
 * arrives once. A second source here would let a stream that ends early
 * disagree with the SDK about how the run finished.
 *
 * `supports("wait") === false` is the scripted-double escape and the one
 * honest answer when the SDK cannot settle: `outcome` stays `null` — "we do
 * not know how it ended" — rather than `failed`. A manager settles runs on
 * that difference. Absent `supports` means every
 * operation is assumed supported, which is what a scripted double that does
 * implement `wait` wants.
 *
 * `wait()`'s usage is cumulative and therefore replaces the stream-summed
 * figure when present; its model id is the one the run actually used, so it
 * wins over the init-message id the stream already named.
 *
 * Raced against the block's own signal for the same reason the stream is: the
 * race {@link mirrorRun} armed is disposed once the stream closes, and `wait()`
 * is a second vendor await the deadline has to bound. A terminal lookup that
 * hangs past the caller's deadline would otherwise hold the block, and its
 * cleanup, for as long as the SDK liked.
 */
async function settleRun(
  run: CursorRunLike,
  mirrored: MirrorFacts,
  signal: AbortSignal | undefined,
): Promise<SettledRun> {
  if (run.supports?.("wait") === false) {
    return {
      outcome: null,
      usage: mirrored.usage,
      model: mirrored.model,
      failureMessage: null,
      resultText: null,
    };
  }

  const deadline = abortRace(signal);
  const pending = run.wait();
  // Same as the stream race: the losing side still settles once the runtime
  // is cancelled, and nothing is awaiting it then.
  pending.catch(() => {});
  let result: CursorRunResult;
  try {
    result = await Promise.race([pending, deadline.promise]);
  } catch (err) {
    await cancelQuietly(run);
    throw err;
  } finally {
    deadline.dispose();
  }
  const status = typeof result.status === "string" ? result.status.trim().toLowerCase() : "unknown";
  const outcome: HarnessRunOutcome = status === "finished" ? "finished" : "failed";
  const waitUsage = result.usage === undefined ? null : normalizeUsage(result.usage);
  const waitModel = typeof result.model?.id === "string" && result.model.id !== "" ? result.model.id : undefined;
  const failureMessage =
    outcome === "failed" ? (typeof result.error?.message === "string" ? result.error.message : null) : null;

  return {
    outcome,
    usage: waitUsage ?? mirrored.usage,
    model: waitModel ?? mirrored.model,
    failureMessage,
    resultText: typeof result.result === "string" && result.result !== "" ? result.result : null,
  };
}

/**
 * Assemble the handle. `outcome` is the fact; `status` follows it. A run that
 * produced no terminal wait result did not complete, so it reads `errored`
 * with `outcome: null` — "we do not know how it ended", not "it failed".
 *
 * `sessionId` is the agent id. That is the thing `resume` takes: a Cursor
 * agent is the durable conversation, and each `send` is one run inside it.
 *
 * Cost is priced against the model the run actually used, falling back to the
 * one configured on `model` or `agent.model`. Cursor's own ids are mostly unpriced in
 * core's table today, so most runs report `null` — see the README.
 */
function buildHandle(args: {
  sessionId: string | null;
  dispatchedAt: number;
  settled: SettledRun;
  finalMessage: string | null;
  configuredModel: string | undefined;
  name: string;
  ctx: HarnessCallbackContext;
}): CursorAgentHandle {
  const { settled } = args;
  const model = settled.model ?? args.configuredModel;
  const handle: CursorAgentHandle = {
    source: CURSOR_SOURCE,
    status: settled.outcome === "finished" ? "completed" : "errored",
    sessionId: args.sessionId,
    url: null,
    dispatchedAt: args.dispatchedAt,
    outcome: settled.outcome,
    finalMessage: args.finalMessage ?? settled.resultText,
    usage:
      settled.usage === null
        ? null
        : {
            // Cursor's `inputTokens` leaves out what the cache read or wrote;
            // the handle reports the whole prompt, as `reportCursorSpend` does.
            inputTokens: settled.usage.inputTokens + settled.usage.cacheReadTokens + settled.usage.cacheWriteTokens,
            outputTokens: settled.usage.outputTokens,
          },
    cost: estimateCursorCost(settled.usage, model),
    cursorUsage: settled.usage,
    failureMessage: settled.failureMessage,
  };

  args.ctx.emit.status(
    settled.outcome === "finished"
      ? `Cursor run completed in ${formatRunDuration(Date.now() - args.dispatchedAt)}.`
      : `Cursor run errored (${settled.failureMessage ?? "no terminal wait result"}).`,
    { transient: false },
  );

  return handle;
}

/**
 * The error a failed run should throw, given whatever the stream threw.
 *
 * Re-wrapping everything loses two things that matter. A caller branches on the
 * error CLASS — an abort is a deadline the caller set, a missing SDK is a
 * configuration mistake, and neither is "the run failed" — and `(err as Error)
 * .message` on a value that is not an `Error` is `undefined`, so a string throw
 * from the vendor produced the message "Cursor run failed: undefined" at exactly
 * the moment an operator needed it to say something.
 *
 * So: our own classes pass through, and a foreign throw is wrapped with its
 * original kept on the native `cause` chain rather than flattened to a string.
 */
function toRunFailure(err: unknown, sessionId: string | null): CursorAgentError {
  // Re-minted rather than passed through: the abort raised inside the race
  // knows no agent id, and the id is the whole point of the error — it is what
  // lets a manager resume the run its own deadline killed.
  if (err instanceof CursorAgentAbortedError) return new CursorAgentAbortedError(sessionId, err.reason);
  // Already ours. Wrapping again buries the class under a second
  // "Cursor run failed:" prefix and tells a caller nothing new.
  if (err instanceof CursorSdkNotInstalledError) return err;
  if (err instanceof CursorAgentRunError) return err;
  const reason = err instanceof Error ? err.message : String(err);
  return new CursorAgentRunError(`Cursor run failed: ${reason}`, { cause: reason }, err);
}

/** Any of this package's errors that a failed run can end as. */
type CursorAgentError = CursorAgentAbortedError | CursorAgentRunError | CursorSdkNotInstalledError;

/**
 * Release the local runtime. A close that throws must not hide the run's own
 * outcome, and a missing `close` is a scripted double that has nothing to
 * release — both are quiet.
 */
function closeQuietly(agent: CursorAgentLike | null): void {
  if (agent === null) return;
  try {
    agent.close?.();
  } catch {
    // Swallow: the run's throw or handle is the thing the caller asked for.
  }
}

/** How long a cancel gets to settle before the block stops waiting on it. */
const CANCEL_GRACE_MS = 5_000;

/**
 * Best-effort cancel so a deadline or a thrown stream does not leave the
 * local runtime running after the block has walked away.
 *
 * Bounded: a wedged runtime may never answer, and the block's `finally` closes
 * the agent only once this returns. Closing is what ends a runtime that will
 * not stop on its own, so an unbounded wait here would keep it alive forever.
 */
async function cancelQuietly(run: CursorRunLike): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const cancelled = Promise.resolve(run.cancel());
    // Claimed so a cancel that rejects after the grace has run out is not unhandled.
    cancelled.catch(() => {});
    await Promise.race([
      cancelled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CANCEL_GRACE_MS);
      }),
    ]);
  } catch {
    // Same: cancel is in service of the throw, not a second outcome.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A promise that rejects with {@link CursorAgentAbortedError} the moment
 * `signal` fires, and a `dispose` that removes the listener.
 *
 * `dispose` is not tidiness. A request-scoped signal outlives every block under
 * it, so a listener left behind accumulates one per run; and the losing side of
 * the race stays pending forever, which Node reports as an unhandled rejection
 * once nothing is awaiting it.
 */
function abortRace(signal: AbortSignal | undefined): {
  promise: Promise<never>;
  dispose: () => void;
} {
  if (signal === undefined) {
    return { promise: new Promise<never>(() => {}), dispose: () => {} };
  }
  // An AbortSignal that is ALREADY aborted never fires `abort` again, so a
  // listener on its own would wait forever. That is not a hypothetical window:
  // the two resolvers, the SDK import, create/resume, `onSession` and `send`
  // all await before this is armed, and a deadline landing anywhere in there
  // would leave the block waiting on the vendor's stream — the exact hang the
  // race exists to prevent, arrived at by the one path the race did not cover.
  if (signal.aborted) {
    const rejected = Promise.reject(new CursorAgentAbortedError(null, signal.reason));
    rejected.catch(() => {});
    return { promise: rejected, dispose: () => {} };
  }
  let onAbort: () => void = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new CursorAgentAbortedError(null, signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  // Claimed here so the loser of the race is never an unhandled rejection. The
  // real handling is at the `await`, which sees the same rejection.
  promise.catch(() => {});
  return { promise, dispose: () => signal.removeEventListener("abort", onAbort) };
}
