/**
 * A scripted harness for the slot: no model, no network, no vendor SDK.
 *
 * It records the two things a check grades — the prompt it was handed and the
 * directory it was told to work in — optionally does some real work in that
 * directory, and returns a handle that parses against core's neutral contract.
 * A host's model-free checks put it where a coding agent would go, so a
 * change that hard-codes a harness inside a coding flow breaks the check, not
 * just a test.
 *
 * Its slot takes the manager's {@link HarnessFeeds}, plus an optional
 * `mcpTools` feed a host relays MCP servers through. The stub takes no relayed
 * tools: handed one, it says in the run's session which servers it runs
 * without. Given `toolCalls`, it makes them as a coding run does, asking
 * through `onToolApproval` when the manager hands it (`approveTools`). It
 * lists every level in `enforcesAccess`, and a run the `access` feed makes
 * `read-only` does nothing in its checkout. It fences nothing itself: under
 * `contained` its `duringRun` is the check's, and writes where it writes.
 */

import { handler } from "@flow-state-dev/core";
import {
  HARNESS_ACCESS_LEVELS,
  harnessRunHandleSchema,
  harnessRunInputSchema,
  reportHarnessEvent,
  reportHarnessSpend,
} from "@flow-state-dev/core/harness";
import type { CapabilityRef } from "@flow-state-dev/core";
import type {
  HarnessAccess,
  HarnessBlock,
  HarnessCallbackContext,
  HarnessFeeds,
  HarnessModel,
  HarnessRunOutcome,
  HarnessRunStatus,
} from "@flow-state-dev/core/harness";
import { TOOL_NOT_ALLOWED } from "./tool-approval";

/** One run the stub was asked to perform, exactly as it arrived. */
export interface StubRun {
  /** The prompt the manager built. */
  prompt: string;
  /** The directory the `cwd` feed resolved for this attempt. */
  cwd: string;
  /** The session id the `resume` feed offered, or null on a cold attempt. */
  resume: string | null;
  /**
   * The session id this run named through `onSession`. Set on every run the
   * stub makes; optional so a host's own `StubRun` (a fixture) needs none.
   */
  session?: string;
  // FIX-2900.
  /** What the runner's `access` feed answered, or `undefined` when it handed none. */
  access?: HarnessAccess;
  // FIX-2878.
  /** What the runner's `model` feed answered, or `undefined` when it handed none or it named none. */
  model?: HarnessModel;
}

/**
 * One tool call the scripted run makes (`toolCalls`). Handed
 * `onToolApproval` (a manager with `approveTools`), the run asks about it
 * first: allowed, it runs; denied, it doesn't, and the run goes on; held, the
 * run stops there unrun and waits to be stopped, as Claude Code's does. A
 * resumed run makes a held call again, as a model told to does. Without the
 * feed every call runs unasked, as under blanket permissions.
 */
export interface StubToolCall {
  toolName: string;
  input: unknown;
  /** What the call does when it runs: write a marker file, say. */
  run?: (run: StubRun) => void | Promise<void>;
}

/** What became of one scripted tool call, in the order the run made them. */
export interface StubToolCallRecord {
  /** Which run made it, as an index into `runs`. */
  run: number;
  toolName: string;
  input: unknown;
  /** `unasked`: no approval feed was handed, and it ran. */
  decision: "allow" | "deny" | "held" | "unasked";
  /** When the run made it (epoch ms). */
  at: number;
}

export interface HarnessStubOptions {
  /**
   * What the run "did" in its checkout, if anything.
   *
   * A check's point is often that the directory is real: the honest way to
   * show a run was given its own checkout is to have it write there and then
   * read the result out of git. Absent means a run that produced nothing —
   * which is what a check's red half needs.
   */
  duringRun?: (run: StubRun) => void | Promise<void>;
  /**
   * The handle's `status`. `"completed"` is a verdict the manager reads as a
   * clean finish; `"errored"` is a failed attempt.
   */
  status?: HarnessRunStatus;
  /**
   * The handle's `outcome` word.
   *
   * Note what this does **not** do on its own: the manager reads `status` for
   * success and then asks the mode's done check, so the outcome word is
   * recorded rather than decisive.
   */
  outcome?: HarnessRunOutcome | null;
  /**
   * Anything the run wants to say: its final message, the answer an answer
   * task's output carries. Recorded on the row, and becomes retry feedback.
   * A function reads it off the run after `duringRun`, so a run can answer
   * with what it found in its working folder.
   */
  finalMessage?: string | null | ((run: StubRun) => string | null);
  /** The handle's `status` per run, overriding {@link status}. */
  statusOf?: (run: StubRun) => HarnessRunStatus;
  /** The handle's `outcome` word per run, overriding {@link outcome}. */
  outcomeOf?: (run: StubRun) => HarnessRunOutcome | null;
  /**
   * Lines the run says as it works, each emitted as a message in the run's own
   * session before `duringRun`. Absent means a run that says nothing, which is
   * what a model-free check grades. A host someone watches passes them, so the
   * task's Session has steps to show.
   */
  steps?: readonly string[];
  /**
   * How long the run pauses before each of its `steps`, so a user watching
   * the run's session sees them arrive. Abortable: an interrupt ends the wait.
   * Default 0.
   */
  stepEveryMs?: number;
  /**
   * The capabilities `mcpTools.named` reads through, held only when the slot
   * is handed `mcpTools`: workforce's `projectWorkspaceCapability`, for its
   * `projectMcpTools`.
   */
  mcpUses?: readonly CapabilityRef[];
  /**
   * Tool calls the run makes after its `steps` and before `duringRun` (see
   * {@link StubToolCall}). Given, the stub declares `stopsOnAbort`: a held
   * call waits for the step's stop, and the run ends with it.
   */
  toolCalls?: readonly StubToolCall[];
  /**
   * What each run reports it spent, from its `finally` as a harness does: a
   * run stopped on a held call reports too. Its run id is the run's session.
   * Absent, the run reports nothing.
   */
  spend?: { inputTokens: number; outputTokens: number; costUsd: number | null };
  // FIX-2900, FIX-2997.
  /**
   * The levels the stub lists in `enforcesAccess`. Default all three. A run
   * fed `read-only`, listed, makes none of its `toolCalls` and skips
   * `duringRun`, so it changes nothing in its checkout. A list without a
   * level is a harness that can't hold it: a host runs no stub under it.
   */
  enforcesAccess?: readonly HarnessAccess[];
}

/** The part of a host's MCP relay the stub asks: which servers a run's project names. */
export interface HarnessStubMcpTools {
  named(ctx: HarnessCallbackContext): Promise<readonly string[]>;
}

/** Wait `ms`, or reject as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("aborted"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    // Removed when the timer wins, so a paced run leaves no listener per step.
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The slot, plus the log of what each run was handed. */
export interface HarnessStub {
  /** Every run, in order. Empty means the harness was never reached. */
  runs: StubRun[];
  /** Every scripted tool call and what became of it, in order. */
  toolCalls: StubToolCallRecord[];
  /** The factory to hand `harnessManager({ harness })`. */
  slot: (feeds: HarnessFeeds & { mcpTools?: HarnessStubMcpTools }) => HarnessBlock;
}

/**
 * Build a scripted harness.
 *
 * @param options What the run does in its checkout and what it reports back.
 * @returns The slot to install, and the log of what it was handed.
 */
export function harnessStub(options: HarnessStubOptions = {}): HarnessStub {
  const runs: StubRun[] = [];
  const toolCalls: StubToolCallRecord[] = [];
  const enforcesAccess: readonly HarnessAccess[] = options.enforcesAccess ?? HARNESS_ACCESS_LEVELS;
  let sessions = 0;
  // Where each coding session is in the script, by session id: a held call is
  // made again by the run that resumes that session; a cold run starts over.
  type ScriptProgress = { nextCall: number; heldLast: boolean };
  const progressBy = new Map<string, ScriptProgress>();

  return {
    runs,
    toolCalls,
    slot: ({ cwd, resume, onSession, mcpTools, onToolApproval, onEvent, access, model }) => {
      const block = handler({
        name: "harness-stub",
        inputSchema: harnessRunInputSchema,
        outputSchema: harnessRunHandleSchema,
        // What `named` reads through, only when the host relays MCP servers.
        ...(mcpTools === undefined || options.mcpUses === undefined ? {} : { uses: [...options.mcpUses] }),
        execute: async (input, ctx) => {
          sessions += 1;
          const session = `sess_stub_${sessions}`;
          const runAccess = await access?.(ctx);
          const runModel = await model?.(ctx);
          const run: StubRun = {
            prompt: input.prompt,
            cwd: await cwd(ctx),
            resume: await resume(ctx),
            session,
            ...(runAccess !== undefined ? { access: runAccess } : {}),
            ...(runModel !== undefined ? { model: runModel } : {}),
          };
          // A read-only run changes nothing: no scripted call, no work in the checkout.
          const readOnly = runAccess === "read-only" && enforcesAccess.includes("read-only");
          runs.push(run);
          try {

            // A conforming harness names its session the moment it has one, so
            // the manager can resume it after a kill. The stub does the same
            // rather than skipping it: `onSession` is the write side of the
            // resume feed, and a stub that never called it would leave that half
            // of the contract unexercised in the one check that runs model-free.
            await onSession(session, ctx);

            // The scripted run takes no relayed tools: a project that names MCP
            // servers runs without them here, and its session says so.
            const unrelayed = mcpTools === undefined ? [] : await mcpTools.named(ctx);
            if (unrelayed.length > 0) {
              ctx.emit.status(
                `This run goes without MCP servers ${unrelayed.join(", ")}: the scripted coder takes no relayed tools.`,
                { transient: false },
              );
            }

            for (const step of options.steps ?? []) {
              if ((options.stepEveryMs ?? 0) > 0) await pause(options.stepEveryMs!, ctx.signal);
              ctx.emit.message(step);
              // Each step is an event the run sent, as a real harness's output is.
              reportHarnessEvent(onEvent, ctx);
            }
            // A cold run is a new coding session (another task, or a fresh attempt): it makes every scripted call from the top.
            const progress = (run.resume === null ? undefined : progressBy.get(run.resume)) ?? { nextCall: 0, heldLast: false };
            progressBy.set(session, progress);
            // Told the call it stopped on was not allowed, the run goes on without it, as a model does.
            if (progress.heldLast && input.prompt.includes(TOOL_NOT_ALLOWED)) progress.nextCall += 1;
            progress.heldLast = false;
            for (; !readOnly && progress.nextCall < (options.toolCalls ?? []).length; progress.nextCall += 1) {
              const call = options.toolCalls![progress.nextCall]!;
              const record = (decision: StubToolCallRecord["decision"]) =>
                toolCalls.push({ run: runs.length - 1, toolName: call.toolName, input: call.input, decision, at: Date.now() });
              if (onToolApproval === undefined) {
                record("unasked");
                await call.run?.(run);
                continue;
              }
              const decision = await onToolApproval({ toolName: call.toolName, input: call.input, signal: ctx.signal }, ctx);
              record(decision.decision);
              if (decision.decision === "allow") await call.run?.(run);
              if (decision.decision === "held") {
                progress.heldLast = true;
                // Unrun, and the run waits for its stop, as Claude Code's turn does.
                // The longest timer there is: the stop (or the run's deadline) ends it.
                await pause(2 ** 31 - 1, ctx.signal);
              }
            }
            if (!readOnly) await options.duringRun?.(run);

            return {
              source: "harness-manager/stub",
              status: options.statusOf?.(run) ?? options.status ?? ("completed" as const),
              sessionId: `sess_stub_${sessions}`,
              url: null,
              dispatchedAt: Date.now(),
              outcome:
                options.outcomeOf !== undefined
                  ? options.outcomeOf(run)
                  : options.outcome === undefined
                    ? ("finished" as const)
                    : options.outcome,
              finalMessage:
                typeof options.finalMessage === "function" ? options.finalMessage(run) : (options.finalMessage ?? null),
              usage: null,
              cost: null,
            };
          } finally {
            if (options.spend !== undefined) {
              reportHarnessSpend(ctx, { runId: session, harness: "stub", model: "stub-model", billing: "api-key", ...options.spend });
            }
          }
        },
      });
      return Object.assign(
        block,
        // A held call waits for the stop, and the run ends with it: the stop waits for nothing more.
        options.toolCalls === undefined ? {} : { stopsOnAbort: true },
        enforcesAccess.length === 0 ? {} : { enforcesAccess },
      );
    },
  };
}
