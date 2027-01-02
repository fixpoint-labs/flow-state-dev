/**
 * `claudeCodeAgent` — handler block running the Claude Code Agent SDK in-process.
 *
 * The SDK owns its agentic loop and built-in tools; FSD observes, translates,
 * and persists. The block resumes a prior SDK session, runs `query()` to
 * completion, pipes each streamed message through `translate` → `emit` into
 * FSD items, records the new session id and run handle, and returns the handle.
 */
import { assertTestedSdkVersion, keyEnding, type InstalledSdkVersionReader } from "@flow-state-dev/core/internal";
import { randomUUID } from "node:crypto";
import { handler, type utility } from "@flow-state-dev/core";
import {
  OBSERVED_PULL_REQUESTS,
  formatRunDuration,
  harnessAbortRace,
  harnessRunInputSchema,
  harnessRunNamespace,
  observedPullRequestsCollection,
  promptWithTurnText,
  readHarnessTurnFiles,
  recordPullRequests as startPullRequestRecorder,
  reportHarnessActivity,
  reportHarnessEvent,
  reportHarnessSpend,
  type HarnessAttachmentBytes,
  type HarnessBilling,
} from "@flow-state-dev/core/harness";
import {
  ATTACHMENT_DOCUMENT_TYPES,
  ATTACHMENT_IMAGE_TYPES,
  attachmentKind,
  type AttachmentAccepts,
} from "@flow-state-dev/core/attachments";
import type { BlockContext } from "@flow-state-dev/core/types";
import type {
  HarnessAccess,
  HarnessActivityHook,
  HarnessEventHook,
  HarnessCallbackContext,
  HarnessResolver,
  HarnessSessionHook,
  HarnessUsageHook,
} from "@flow-state-dev/core/harness";
import type { UsesSlot } from "@flow-state-dev/core";
import type { HookFillsConfig } from "@flow-state-dev/core/hooks";
import { z } from "zod";
import {
  closeStreamingItems,
  createEmitState,
  emitTranslatedEvent,
  finalizeOpenItems,
} from "./emit";
import {
  createTranslateState,
  drainUnsettledObservations,
  tokensOf,
  translateSdkMessage,
} from "./translate";
import {
  createClaudeCodeWorkRecorder,
  normalizeWorkingDirectory,
  type UpsertableCollection,
  type ClaudeCodeWorkRecorder,
} from "./work-recorder";
import { CLAUDE_CODE_ACCESS, claudeCodeAccessOptions } from "./access";
import { CLAUDE_CODE_LOADED } from "./loaded";
import { openLoadedReport } from "./loaded-report";
import { outsideTextHooks } from "./outside-text";
import { harnessEnv, OBSERVED_PLAN, OBSERVED_PLAN_LIST } from "@flow-state-dev/core/harness";
import {
  CLAUDE_CODE_FILE_OPS,
  CLAUDE_CODE_GAPS,
  claudeCodeWorkRecorderResources,
} from "./work-collections";
import { defaultResolveClaudeCodeAgent, readInstalledClaudeCodeSdkVersion, TESTED_CLAUDE_CODE_SDK } from "./sdk-client";
import { CLAUDE_CODE_HARNESS, usageWindowOf } from "./usage";
import { trackProcess } from "./process-exit";
import { isClaudeCodeKeySource } from "./account-query";
import { claudeCodeRunEnv } from "./run-env";
import { CLAUDE_CODE_PASS } from "./env-pass";
import { inProcessMcpServer, type ClaudeCodeMcpToolServer, type ClaudeCodeMcpTools } from "./mcp-tools";
import {
  createClaudeCodeSessionProvider,
  type ClaudeCodeSession,
} from "./session";

import { ClaudeCodeAgentRunError, ClaudeCodeAgentAbortedError, isUnknownConversationFailure } from "./errors";
import type { ClaudeCodeEffort, ClaudeCodeSettingSource, ClaudeCodeSystemPrompt } from "./types";
import {
  CLAUDE_CODE_SOURCE,
  outcomeFromResultSubtype,
  claudeCodeAgentHandleSchema,
  type ClaudeCodeQueryOptions,
  type ResolveClaudeCodeAgent,
  type ClaudeCodeAgentHandle,
  type ClaudeCodeCanUseTool,
  type ClaudeCodeResultSubtype,
  type ClaudeCodeToolApprovalDecision,
  type ClaudeCodeToolApprovalRequest,
} from "./types";
import type { BindingProvider } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * Claude Code's to-do tools, added to every run's `allowedTools`: outside its
 * terminal it offers them only when named, and without them the plan record
 * stays empty. They ask no permission, so naming them allows nothing more.
 */
const TODO_TOOLS = ["TaskCreate", "TaskUpdate", "TaskGet", "TaskList"] as const;

/**
 * Claude Code's search tools, added under `bypassPermissions` only. They check
 * paths for permission, so naming them for a host that prompts would approve
 * searches outside the working directory.
 */
const SEARCH_TOOLS = ["Grep", "Glob"] as const;

/** A turn's files Claude Code reads as blocks: images and PDFs. Text-like files go after the prompt. */
const CLAUDE_CODE_ACCEPTS: AttachmentAccepts = [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_DOCUMENT_TYPES];

/**
 * The query's prompt: the text alone, or, with files, one user message on the
 * SDK's streaming input carrying the text then each file as a base64 block.
 */
function queryPrompt(text: string, files: ReadonlyArray<HarnessAttachmentBytes>): string | AsyncIterable<unknown> {
  if (files.length === 0) return text;
  const message = {
    type: "user" as const,
    message: {
      role: "user" as const,
      content: [
        { type: "text" as const, text },
        ...files.map((file) => ({
          type: attachmentKind(file.mediaType) === "image" ? ("image" as const) : ("document" as const),
          source: { type: "base64" as const, media_type: file.mediaType, data: file.base64() },
        })),
      ],
    },
    parent_tool_use_id: null,
  };
  return (async function* () {
    yield message;
  })();
}

/** The live status from the moment a run starts until Claude Code says anything. */
const STARTING_STATUS = "Starting Claude Code…";

/** Session-state key holding the SDK session id to resume across requests. */
export const CLAUDE_CODE_SESSION_ID_KEY = "sdkSessionId" as const;
/** Session-state key under which run handles accumulate. */
export const CLAUDE_CODE_AGENT_RUNS_KEY = "sdkAgentRuns" as const;

/** Session-state schema the agent block declares, reads, and appends to. */
export const claudeCodeSessionStateSchema = z.object({
  [CLAUDE_CODE_SESSION_ID_KEY]: z.string().nullable().default(null),
  [CLAUDE_CODE_AGENT_RUNS_KEY]: z.array(claudeCodeAgentHandleSchema).default([]),
});

/**
 * The Agent SDK's sandbox settings, forwarded verbatim for the SDK to validate.
 * An open object because the SDK is an optional peer and its types are not imported.
 */
export type ClaudeCodeSandboxSettings = Record<string, unknown>;

/** Options for {@link claudeCodeAgent}. */
export interface ClaudeCodeAgentOptions {
  /** Host hook resolving the SDK `query`. Default: lazy SDK import. */
  resolveClaudeAgent?: ResolveClaudeCodeAgent;
  /** Session-continuity provider. Default: resume-by-id provider. */
  sessionProvider?: BindingProvider<ClaudeCodeSession>;
  /** Derive the prompt from input/ctx. Default: `input.prompt`. */
  prompt?: (input: { prompt: string }, ctx: HarnessCallbackContext) => string;
  /**
   * Which model the run uses: a fixed id, or a resolver called once per
   * invocation with the context alone (like `cwd`). Forwarded to the SDK on a
   * fresh run and a resumed one alike. `null`, `""` and `undefined` all mean
   * Claude Code's own default.
   */
  model?: string | HarnessResolver<string | null | undefined>;
  /**
   * How hard the run thinks: a fixed level, or a resolver called once per
   * invocation with the context alone (like `model`). `null` and `undefined`
   * mean Claude Code's own. Claude Code lowers a level the model can't take
   * to one it can; the level it applied is the one the run reports on the
   * `claude-code-loaded` line.
   */
  effort?: ClaudeCodeEffort | HarnessResolver<ClaudeCodeEffort | null | undefined>;
  /**
   * The system prompt the run starts from, forwarded as given (shapes on
   * {@link ClaudeCodeSystemPrompt}). Omitted, the run starts from Claude Code's
   * own prompt, the one the `claude` CLI uses. No prompt makes the agent keep a
   * to-do list, so `recordWork`'s plan half fills only when it chooses to.
   */
  systemPrompt?: ClaudeCodeSystemPrompt;
  /**
   * Tools the run may use without asking, forwarded with Claude Code's to-do
   * tools added, and its search tools (`Grep`, `Glob`) under
   * `bypassPermissions` (see `TODO_TOOLS`, `SEARCH_TOOLS`). To keep a run from
   * any of them, list them in `disallowedTools`.
   */
  allowedTools?: string[];
  /** Disallowed tool names forwarded to the SDK. */
  disallowedTools?: string[];
  /** Permission mode forwarded to the SDK (HITL default behavior). */
  permissionMode?: string;
  /** Sub-agent definitions forwarded to the SDK `agents` option. */
  agents?: unknown;
  /** Max turns forwarded to the SDK. */
  maxTurns?: number;
  /** Whether to request partial-message deltas. Default: true. */
  includePartialMessages?: boolean;
  /**
   * Optional approval seam, adapted onto the SDK's `canUseTool`: each tool call
   * routes through it and the decision is noted as a status item. Unset, the
   * SDK's own `permissionMode` decides. A tool in `allowedTools` never reaches
   * it. A `held` decision stops the turn with the call unrun, for a host that
   * waits for a person outside the run; that stop still throws the signal's
   * reason but leaves no error item.
   */
  onToolApproval?: (
    req: ClaudeCodeToolApprovalRequest,
    ctx: HarnessCallbackContext,
  ) => ClaudeCodeToolApprovalDecision | Promise<ClaudeCodeToolApprovalDecision>;
  /**
   * Run the agent as **dispatched background work**: the block a task board
   * worker's `dispatcher({ type: "task" })` targets, run in a child session.
   * Default `false`: an in-session agent that keeps conversation state (the
   * `sdkSessionId` resume handle and the `sdkAgentRuns` log).
   *
   * `defineFlow` refuses a dispatched entry whose block authors a
   * `sessionStateSchema`, because the child session may be shared and two
   * blocks choosing one key with different shapes corrupt each other silently.
   * So `true` drops three things as one decision: the state **declaration**,
   * its **reads and writes**, and the SDK **`resume`** (the session provider is
   * not consulted at all, so a custom provider cannot silently resume a prior
   * conversation).
   *
   * Everything else is identical: items, handle, and failures. A second task
   * addressed to the same child session starts the agent fresh.
   */
  detached?: boolean;
  /**
   * Record what the run DID, alongside the items that record what it said.
   * Default `false`: nothing recorded, no resources declared.
   *
   * Set `true` and the block declares three session-scoped collections and
   * writes into them as the run goes, keyed under the run so a reused child
   * session answers "what did this run do":
   *
   * - `observed-file-ops` — one entry per path the run's file tools wrote or
   *   edited: how, when, and how the attempt settled. Not the contents.
   * - `observed-plan` — one entry per item on the run's own to-do list.
   *   Deliberately NOT the work queue that dispatched the run, so writing a
   *   to-do list cannot start more jobs.
   * - `observed-gaps` — one entry per mutation the recorder recognised and
   *   could not record, so a missing entry is never confused with no mutation.
   *
   * The file record logs what the run's file TOOLS did, not everything that
   * changed on disk: an edit through the shell (`sed -i`, a redirect, `mv`)
   * records nothing.
   *
   * Recording never fails the run: what the recorder cannot handle is
   * skipped, written to `observed-gaps`, and noted as a status item.
   */
  recordWork?: boolean;
  /**
   * Record each pull request the run opens in core's pull-request record
   * (`observed-pull-requests`). Default `true`. A `gh pr create` or a
   * create-pull-request tool whose result names a pull request is recorded; a
   * `gh pr view` is not. `false` declares nothing and records nothing.
   */
  recordPullRequests?: boolean;
  /**
   * Which filesystem settings this run loads — `"user"`, `"project"`,
   * `"local"`. Default: unset, which loads all three; `[]` loads none.
   *
   * `"project"` makes the run read `CLAUDE.md` and `.claude/settings.json`
   * **out of its working directory**. When the server assembled that directory
   * from an application's resources, its contents are caller-controllable, and
   * loading them lets callers configure the agent.
   */
  settingSources?: ClaudeCodeSettingSource[];
  /**
   * Settings for this run, in Claude Code's `settings.json` shape, handed to
   * the SDK on top of `{ disableAllHooks: true }`. Default: **every hook off**.
   *
   * They beat every source `settingSources` loads. Hooks are off by default
   * because a repository's hooks run by themselves and show in no transcript.
   * A host that trusts the repository can load its `CLAUDE.md` and skills with
   * `settingSources: ["project"]` and the hooks stay off; to turn them on, pass
   * `settings: { disableAllHooks: false }`.
   *
   * With `mcpTools` set, the run's settings also carry
   * `disableClaudeAiConnectors: true`, whatever this says. The object is not modified.
   */
  settings?: Record<string, unknown>;
  /**
   * Environment variables for the run's own process. Default: unset, which
   * hands the run only `harnessEnv({ pass: CLAUDE_CODE_PASS })`, read when
   * each run starts, so no other server variable reaches a model with a shell.
   *
   * Setting it REPLACES the environment, as the SDK does. To pass more:
   * `env: harnessEnv({ pass: [...CLAUDE_CODE_PASS, "MY_VAR"] })`, keeping
   * `PATH` in it. Passing `process.env` hands over the whole environment,
   * less the keys for direct model calls (core's `DIRECT_API_KEY_NAMES`): no
   * value here gives a run one of those.
   *
   * The pass list covers signing in with `CLAUDE_CODE_API_KEY` or
   * `CLAUDE_CODE_OAUTH_TOKEN` only. A host that signs in any other way adds
   * the names that way reads: `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL`
   * for a gateway, `CLAUDE_CODE_USE_BEDROCK` with its `AWS_*` variables,
   * `CLAUDE_CODE_USE_VERTEX` with its `GOOGLE_*` / `CLOUD_ML_REGION`
   * variables, and `CLAUDE_CONFIG_DIR` for a sign-in stored outside `HOME`.
   */
  env?: Record<string, string | undefined>;
  /**
   * The SDK's sandbox settings, forwarded verbatim. Default: unset, no sandbox.
   *
   * **A value or a resolver.** Settings that confine a run name its directory
   * (`filesystem.allowWrite`), and the directory is per run, so only a
   * resolver can say "sandboxed to THIS run's workspace". It is handed the
   * context alone: these settings are the fence, and a fence derived from the
   * prompt is one the caller drew (see `HarnessResolver`).
   *
   * An open object rather than `unknown`, because `unknown | fn` collapses to
   * `unknown` and the resolver's parameter would be an implicit `any`.
   */
  sandbox?:
    | ClaudeCodeSandboxSettings
    | ((ctx: HarnessCallbackContext) => ClaudeCodeSandboxSettings | Promise<ClaudeCodeSandboxSettings>);
  /**
   * Tools this process serves to the run, grouped by server name: a value, or
   * a resolver called once per run with the run's context only (like `cwd`).
   * Default: unset.
   *
   * Each entry becomes an MCP server inside this process, named by its key;
   * the run calls its tools as `mcp__<server>__<tool>`. A tool is a name, a
   * description, a JSON Schema for its input and a `call` function, so the
   * option can't carry an address or headers: where a tool's work happens and
   * what credential it uses stay with the host.
   *
   * Set, even to `{}`, it is the run's whole MCP set: `strictMcpConfig` keeps
   * out servers from `.mcp.json`, settings files and plugins, and
   * `disableClaudeAiConnectors` keeps out the signed-in account's claude.ai
   * connectors. If the run still reports a server it wasn't handed, a status
   * item says so. The tools are allowed without asking; name one in
   * `disallowedTools` to keep it out. Each server's `close` is called when the
   * run ends, however it ends, and once when several servers share it. An
   * abort while the resolver is still connecting stops the wait; what it
   * answers afterwards is closed.
   */
  mcpTools?:
    | ClaudeCodeMcpTools
    | ((ctx: HarnessCallbackContext) => ClaudeCodeMcpTools | Promise<ClaudeCodeMcpTools>);
  /**
   * Tools the host vouches change nothing outside the run (a read of an
   * outside service on a credential the host holds), served like `mcpTools`
   * to a `read-only` run only, which drops every other tool. The host is the
   * judge of "reads only"; nothing here checks a tool's effect. Any other run
   * has a shell and is handed `mcpTools` alone. The host owns these: a
   * server's `close` is never called, since the host may serve them to the
   * next run. Absent: a read-only run has the three reading tools and nothing
   * else.
   */
  readTools?: ClaudeCodeMcpTools;
  /** Mixins installed on the block, forwarded to `handler()`'s `uses`. */
  uses?: UsesSlot;
  /**
   * Fills for this block's lifecycle points, forwarded to the block's own
   * `hooks`: `blockErrored` runs after execution threw (never for a
   * suspension), `blockCompleted` after it returned. This is the place to
   * release something a failed run held; the run still fails.
   */
  hooks?: HookFillsConfig;
  // FIX-3452.
  /**
   * The check (`utility.outsideTextCheck`) on what the run's own tools read
   * from outside: its web tools, every MCP tool, and a shell command running
   * `gh`, `curl` or `wget`. A text likely trying to misuse the run is read with
   * a warning beside it, and shows in the conversation. Nothing is held.
   * Absent: nothing the run reads is checked.
   */
  outsideText?: utility.OutsideTextCheck;
  /**
   * The directory this run works in. Default: unset, the server process's own
   * directory.
   *
   * The run's file tools address paths inside it, and `recordWork`'s index is
   * keyed there too: **two halves of one value**. Forwarding the directory to
   * the SDK without threading it into the record indexes a checkout the run
   * never touched (see `canonicalFilePathKey`).
   *
   * **A resolver, not a constant**, because one flow build serves many runs.
   * It is called once per invocation, before `query`, with the block's context
   * alone. **The prompt is deliberately not reachable**: it is the one value a
   * caller or a tool-using model controls, so a resolver that saw it could put
   * the directory wherever the caller asked (see `HarnessResolver`).
   *
   * ```ts
   * import { mkdir, mkdtemp } from "node:fs/promises";
   * import { join } from "node:path";
   *
   * const CHECKOUT_ROOT = "/var/agent-checkouts";
   *
   * claudeCodeAgent({
   *   // A fresh directory per run, created by the server. No caller input
   *   // reaches the path.
   *   cwd: async () => {
   *     // `mkdtemp` creates the leaf, not the parent, and fails ENOENT if the
   *     // root is missing — which on a fresh machine it is.
   *     await mkdir(CHECKOUT_ROOT, { recursive: true });
   *     return mkdtemp(join(CHECKOUT_ROOT, "run-"));
   *   },
   *   // A per-run directory needs a per-run conversation: by default the SDK
   *   // is handed a `resume` handle from the last run in this session, which
   *   // would resume it inside a tree that has nothing to do with it.
   *   detached: true,
   * })
   * ```
   *
   * **Reusing a directory across runs** is the harder case; copy the guard too:
   *
   * ```ts
   * import { createHash } from "node:crypto";
   * import { mkdir } from "node:fs/promises";
   * import { isAbsolute, join, relative } from "node:path";
   *
   * function segment(value: string | undefined): string {
   *   return value === undefined
   *     ? "0"
   *     : `1${createHash("sha256")
   *         .update(Buffer.from(value, "utf16le"))
   *         .digest("hex")}`;
   * }
   *
   * function checkoutFor(tenantId: string | undefined, key: string): string {
   *   const dir = join(CHECKOUT_ROOT, segment(tenantId), segment(key));
   *   const rel = relative(CHECKOUT_ROOT, dir);
   *   if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
   *     throw new Error(`refusing a checkout outside ${CHECKOUT_ROOT}`);
   *   }
   *   return dir;
   * }
   *
   * claudeCodeAgent({
   *   cwd: async (ctx) => {
   *     const dir = checkoutFor(
   *       ctx.session.identity.tenantId,
   *       ctx.session.identity.id,
   *     );
   *     await mkdir(dir, { recursive: true });
   *     return dir;
   *   },
   * })
   * ```
   *
   * The rules (the guide carries the derivation):
   *
   * - **Derive, never validate**: a list of forbidden shapes is never finished.
   * - **Bound the output with a digest; never truncate**, which would map two
   *   long ids onto one directory.
   * - **Hash UTF-16 code units, not UTF-8 bytes**: UTF-8 maps every lone
   *   surrogate onto one replacement character.
   * - **Tag presence; never substitute a stand-in**: `?? "default"` merges an
   *   un-tenanted host with a tenant named `default`.
   * - **One segment per value, and confirm containment** with `path.relative`,
   *   not a string prefix.
   * - **Serialize runs that share a checkout** with `concurrency: "queue"` (or
   *   `"reject"`) on the action. It arbitrates dispatches, not two invocations
   *   in one dispatch, nor external workers without a shared lease backend
   *   (`JobQueueAdapter.leaseBackend`); otherwise derive a fresh directory.
   *
   * `ctx.session.identity.id` is bare because two tenants can hold one session
   * id, so pair it with `tenantId`.
   *
   * **An option, never a field on the block's input**: the block is also a
   * model-facing tool, so a directory reachable from the input is one the model
   * can choose.
   *
   * A working directory, not a boundary: the run can still address paths
   * outside it.
   */
  cwd?: HarnessResolver<string>;
  /**
   * Which conversation this background run continues. Default: unset, a fresh
   * session.
   *
   * **Background path only** (`detached: true`); set in-session, this factory
   * throws. In-session the block's own state already owns continuity, so an
   * explicit id would be a second owner of one decision, and a resume silently
   * ignored is one a host cannot detect.
   *
   * A resolver, called once per invocation before `query`, for the reason
   * {@link ClaudeCodeAgentOptions.cwd} is. **`null` and `""` both mean "start
   * fresh"** and reach the SDK as no `resume` at all.
   *
   * Pair it with {@link ClaudeCodeAgentOptions.onSession}: without recording
   * the id the run confirms, a host cannot continue a run that died mid-flight.
   * An option, never an input field, for the reason `cwd` is.
   */
  resume?: HarnessResolver<string | null | undefined>;
  /**
   * Called the moment the SDK names the session this run is in, so a host can
   * record the id it will later hand back through
   * {@link ClaudeCodeAgentOptions.resume}. Default: unset. **Background path
   * only**, for the reason `resume` is.
   *
   * **It fires DURING the run, before the next streamed message is consumed**:
   * a run killed by a deadline or ending in a throw returns no handle, and
   * that is the run a host most needs to continue. Called once per distinct
   * session id. It runs inline on the stream, so a slow hook slows the run and
   * a throwing one fails it.
   */
  onSession?: HarnessSessionHook;
  /**
   * How far this run reaches, resolved once per run, a resumed one included.
   * `undefined` (or no resolver) is this block's options as they are. Each
   * level wins over anything these options set (`claudeCodeAccessOptions`).
   * `"read-only"` runs the SDK with its `tools` ceiling at `Read`, `Grep` and
   * `Glob`, in `dontAsk` mode, with no `onToolApproval` seam, no `mcpTools`
   * and no MCP server but the host's vouched `readTools`, if any
   * (`strictMcpConfig`, the account's connectors off), no setting sources and
   * every hook off. `"contained"`
   * runs in the containment sandbox on the working directory alone, failing
   * rather than unsandboxed, with no relocation tool, no setting sources and a
   * hook that refuses a file tool's write outside the directory; it needs
   * `cwd`. `"full"` runs with no sandbox. The block lists all three in
   * `enforcesAccess`.
   */
  access?: HarnessResolver<HarnessAccess | undefined>;
  /**
   * Called with each subscription usage window Claude Code reports during the
   * run (its `rate_limit_event`), so a host can record how much of the
   * subscription is left. Default: unset, and the events are dropped.
   *
   * The report names `claude-code`, the window, when it was observed, when the
   * run started, and the run's account email (`null` when it names none). An
   * event that names no window, as on an API key, is not reported.
   *
   * Awaited, so no write lands after the run ends, but **a throw is logged and
   * swallowed**. Allowed in-session too: it owns no part of the conversation.
   */
  onUsage?: HarnessUsageHook;
  /**
   * Called with each completed assistant message and each tool call the run
   * starts, so a host can say how the run is doing. Default: unset.
   * Not awaited, and a throw is logged and swallowed.
   */
  onActivity?: HarnessActivityHook;
  /**
   * Called on every event the run sends, of any kind, so a host can tell a
   * working run from a silent one. Not awaited, and a throw is logged and
   * swallowed.
   */
  onEvent?: HarnessEventHook;
  /** Block name. Default `"claude-code-agent"`. */
  name?: string;
}

/**
 * A terminal subtype is errored unless it is exactly `"success"`; `null` (a
 * subtype this version does not recognize) is a failure, not a silent success.
 * A `"success"` with `is_error` is a turn that ended on an API error.
 */
function isErroredSubtype(subtype: ClaudeCodeResultSubtype | null, isError: boolean): boolean {
  return subtype !== "success" || isError;
}

/**
 * An {@link AbortController} mirroring `ctx.signal`, so an aborted request
 * stops the SDK run. An absent signal yields a live controller; an
 * already-aborted one is forwarded synchronously.
 */
export function forwardSignalToController(
  signal: AbortSignal | undefined,
): AbortController {
  const controller = new AbortController();
  if (signal?.aborted) {
    controller.abort();
  } else {
    signal?.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller;
}

/**
 * Open a {@link ClaudeCodeWorkRecorder} against the collections the block
 * declared, or return `null` with a status note when the file and plan
 * collections are not on the context. That case is real (declaration and run
 * are wired at different layers), and throwing would kill a coding run over
 * bookkeeping. A missing `observed-gaps` only degrades skips to status notes.
 *
 * File and gap entries are keyed under {@link harnessRunNamespace}; plan
 * entries go under the conversation the SDK confirms (`bindConversation`).
 */
function openWorkRecorder(ctx: BlockContext, cwd?: string): ClaudeCodeWorkRecorder | null {
  const upsertable = (accessor: string): UpsertableCollection | undefined => {
    const ref = ctx.resources?.[accessor] as UpsertableCollection | undefined;
    return typeof ref?.upsert === "function" ? ref : undefined;
  };
  const files = upsertable(CLAUDE_CODE_FILE_OPS);
  const plan = upsertable(OBSERVED_PLAN);
  const gaps = upsertable(CLAUDE_CODE_GAPS);
  const planList = upsertable(OBSERVED_PLAN_LIST);
  if (files === undefined || plan === undefined) {
    ctx.emit.status(
      `Claude Code agent is not recording this run's work: the "${CLAUDE_CODE_FILE_OPS}" and ` +
        `"${OBSERVED_PLAN}" collections are not registered on this flow.`,
      { transient: false },
    );
    return null;
  }
  return createClaudeCodeWorkRecorder({
    runId: harnessRunNamespace(ctx),
    requestId: ctx.request.identity.id,
    files,
    plan,
    ...(planList !== undefined ? { planList } : {}),
    ...(gaps !== undefined ? { gaps } : {}),
    // The second half of the working directory (see `cwd`).
    ...(cwd !== undefined ? { cwd } : {}),
    // Non-transient so the note survives into the request record.
    onSkipped: (message) => ctx.emit.status(message, { transient: false }),
  });
}

/**
 * How long an aborted run waits for the agent's process to exit before the
 * block settles. The process writes the session's transcript until it exits,
 * so a run resumed straight after an early stop would otherwise be told its
 * conversation does not exist. Past the bound the process is sent `SIGKILL`
 * and waited for, so the block never returns while it still runs; off Windows
 * the signals reach its whole group (see `process-exit.ts`).
 *
 * Sized against the SDK's shutdown, which gives the process 2s before
 * `SIGTERM`. It bounds the wait on the vendor (stream and exit), not the
 * block's own in-flight write, which is awaited after it so no item is left
 * open.
 *
 * Mutable only as a test seam; not re-exported. Read at abort time.
 */
export const abortExitGrace = { ms: 5_000 };

/** Resolve once `promise` settles or `ms` elapses. Never rejects; clears its timer. */
async function settledWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise.then(
        () => {},
        () => {},
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The version gate's test seam, keyed by a symbol no public entry exports.
 * Not an option: a host able to substitute the version reader could run an
 * untested wire, so a consumer can reach only the real gate. A host's own
 * check passes a reader to `checkClaudeCodeReadiness`.
 */
export const INTERNAL_CLAUDE_CODE_SDK_VERSION_READER = Symbol("claude-code.internal.readInstalledSdkVersion");

/** The shape the specs pass through the symbol above. */
interface InternalTestSeams {
  [INTERNAL_CLAUDE_CODE_SDK_VERSION_READER]?: InstalledSdkVersionReader;
}

/**
 * Create the in-process Agent SDK handler block.
 *
 * On success it appends an {@link ClaudeCodeAgentHandle} to
 * `ctx.session.state.sdkAgentRuns`, persists the new `sdkSessionId`, emits a
 * final status item, and returns the handle. An empty prompt throws before
 * `query` is called. A terminal SDK error subtype is an outcome (handle with
 * `status:"errored"` + an error item), not a throw; an SDK throw mid-stream is
 * wrapped in {@link ClaudeCodeAgentRunError}, surfaced as an error item, and
 * rethrown.
 *
 * **A fired `ctx.signal` stops the race against the vendor stream right away.**
 * The rejection can arrive up to {@link abortExitGrace} later, while the block
 * waits for the agent's process to exit so the session's transcript is
 * complete before anyone resumes it. Off Windows the stop reaches the
 * process's whole group, so a `Bash` tool command ends with it; on Windows
 * those commands can outlive the abort.
 *
 * See {@link ClaudeCodeAgentOptions.detached} for the background-work mode.
 */
export function claudeCodeAgent(options: ClaudeCodeAgentOptions = {}) {
  // Refused when the block is built: an SDK outside the tested range would
  // run an untested wire and show it as malformed items.
  assertTestedSdkVersion(TESTED_CLAUDE_CODE_SDK, (options as InternalTestSeams)[INTERNAL_CLAUDE_CODE_SDK_VERSION_READER] ?? readInstalledClaudeCodeSdkVersion);
  const {
    resolveClaudeAgent = defaultResolveClaudeCodeAgent,
    sessionProvider = createClaudeCodeSessionProvider(),
    prompt: pickPrompt,
    model,
    effort,
    systemPrompt,
    allowedTools,
    disallowedTools,
    permissionMode,
    agents,
    maxTurns,
    includePartialMessages = true,
    onToolApproval,
    detached = false,
    recordWork = false,
    recordPullRequests = true,
    cwd: resolveCwd,
    resume: resolveResume,
    onSession,
    onUsage,
    onActivity,
    onEvent,
    access: resolveAccess,
    settingSources,
    settings,
    env,
    sandbox,
    mcpTools,
    readTools,
    uses,
    hooks,
    outsideText,
    name = "claude-code-agent",
  } = options;
  // The old failure callback, refused by name: a caller attaches blocks now.
  if ((options as { onErrored?: unknown }).onErrored !== undefined) {
    throw new Error(
      "claudeCodeAgent: `onErrored` was removed. Use `hooks: { blockErrored: [block] }`: a list of blocks that run when the run throws.",
    );
  }
  const runSettings: Record<string, unknown> = { disableAllHooks: true, ...settings };

  // In-session, the block's own state owns which session a run continues, so
  // `resume` or `onSession` would be a second owner racing it. Refused at
  // construction, where a host can still act on it, never silently ignored.
  const inSessionOnly = [
    ...(resolveResume !== undefined ? ["resume"] : []),
    ...(onSession !== undefined ? ["onSession"] : []),
  ];
  if (!detached && inSessionOnly.length > 0) {
    throw new Error(
      `claudeCodeAgent: ${inSessionOnly.map((o) => `\`${o}\``).join(" and ")} ` +
        `${inSessionOnly.length === 1 ? "is" : "are"} background-path only, and this ` +
        `block is in-session (\`detached\` is ${detached === false ? "false" : "unset"}). ` +
        `In-session the block's own conversation state already owns continuity — it ` +
        `resumes the last run's session and records the new id — so these would be a ` +
        `second owner of that decision racing the first. Set \`detached: true\` to run ` +
        `this as background work, or drop ${inSessionOnly.length === 1 ? "the option" : "both options"}.`,
    );
  }

  // Declares `stopsOnAbort` (core's harness contract): on abort the block
  // returns only after its agent process has exited, so a host may start the
  // next run in its checkout.
  return Object.assign(handler({
    name,
    description:
      "Run the Claude Code Agent SDK in-process, translating its streamed messages into FSD items.",
    // The contract's own schema, not a copy: parameter bivariance means the
    // type-level conformance check cannot catch a drifted input.
    inputSchema: harnessRunInputSchema,
    outputSchema: claudeCodeAgentHandleSchema,
    // Static, because `defineFlow` inspects the definition to refuse a
    // dispatch before any `execute` runs.
    ...(detached ? {} : { sessionStateSchema: claudeCodeSessionStateSchema }),
    // Static too: `defineFlow` collects resources at build time, and an
    // undeclared collection 404s on read.
    ...(recordWork || recordPullRequests
      ? {
          resources: {
            ...(recordWork ? claudeCodeWorkRecorderResources : {}),
            ...(recordPullRequests ? { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection } : {}),
          },
        }
      : {}),
    ...(uses !== undefined ? { uses } : {}),
    ...(hooks !== undefined ? { hooks } : {}),
    execute: async (input, ctx): Promise<ClaudeCodeAgentHandle> => {
      const promptText = (
        pickPrompt ? pickPrompt(input, ctx) : input.prompt
      )?.trim();
      if (!promptText) {
        throw new ClaudeCodeAgentRunError(
          "claudeCodeAgent requires a non-empty prompt.",
        );
      }
      // A file Claude Code can't take refuses the run before anything starts,
      // and every file is read before the query is: a file that can't be read
      // stops the turn rather than running it without the file.
      const turnFiles = await readHarnessTurnFiles("Claude Code", ctx, CLAUDE_CODE_ACCEPTS, input.attachments);
      if (recordPullRequests) startPullRequestRecorder(ctx);

      // Detached, the provider is NOT CONSULTED AT ALL: one whose `resolve("")`
      // returned a saved session would silently resume a prior conversation.
      //
      // Not released per run: the session must survive across requests for
      // resume-by-id, so its lifecycle is the host's.
      let session: ClaudeCodeSession = { sdkSessionId: null };
      if (!detached) {
        const priorSessionId = ctx.session.state[CLAUDE_CODE_SESSION_ID_KEY];
        session = await sessionProvider.resolve(
          typeof priorSessionId === "string" ? priorSessionId : "",
        );
      }

      // **No resolver on this block is told the prompt**: each decides where a
      // run writes, what fences it, or which conversation it continues, and the
      // prompt is caller-controlled.

      // Resolved ONCE, before the query and the recorder, so the SDK and the
      // record cannot get two different directories.
      const workingDirectory = normalizeWorkingDirectory(
        resolveCwd === undefined ? undefined : await resolveCwd(ctx),
      );

      // Background path only, resolved beside the directory: continue THIS run
      // in THIS checkout. `null` and `""` both collapse to "start fresh" here.
      const resumeSessionId =
        detached && resolveResume !== undefined
          ? ((await resolveResume(ctx)) ?? "")
          : "";

      const runModel = (typeof model === "function" ? await model(ctx) : model) || undefined;
      const runEffort = (typeof effort === "function" ? await effort(ctx) : effort) || undefined;
      // Once per run, beside the directory and the session it continues.
      const level = resolveAccess === undefined ? undefined : await resolveAccess(ctx);
      const readOnly = level === "read-only";

      const sandboxSettings =
        typeof sandbox === "function"
          ? await (sandbox as (c: HarnessCallbackContext) => unknown)(ctx)
          : sandbox;

      const resolved = await resolveClaudeAgent(ctx);
      // The handed servers, resolved inside the `try` below so its `finally`
      // closes what opened however setup or the run ends.
      let handedTools: ClaudeCodeMcpTools | undefined;
      let handedServers: Set<string> | undefined;
      const dispatchedAt = Date.now();
      const abortController = forwardSignalToController(ctx.signal);
      // Holds the real process so an abort can wait for it to exit — the
      // SDK's stream ends ~2s into its shutdown whether or not it has.
      const agentProcess = trackProcess();

      // Set once the host held a call for a person's answer; a stop after it
      // is that wait, not a failure, so it leaves no error item.
      let heldACall = false;
      // Calls Claude Code refused itself that nothing has run after, and each call's arguments to name what it touched.
      const declined: Array<{ callId: string; toolName: string; touches: string | null; by: string }> = [];
      const calledWith = new Map<string, string>();
      let queryOptions: ClaudeCodeQueryOptions = {
        model: runModel,
        ...(runEffort === undefined ? {} : { effort: runEffort }),
        // Left absent, the SDK sends an EMPTY custom prompt rather than Claude
        // Code's own. `undefined` only: `""` is a host asking for a blank start.
        systemPrompt: systemPrompt ?? { type: "preset", preset: "claude_code" },
        // Added to the host's list: see `TODO_TOOLS` and `SEARCH_TOOLS`.
        allowedTools: [
          ...new Set([
            ...(allowedTools ?? []),
            ...TODO_TOOLS,
            ...(permissionMode === "bypassPermissions" ? SEARCH_TOOLS : []),
          ]),
        ],
        disallowedTools,
        permissionMode,
        agents,
        maxTurns,
        includePartialMessages,
        abortController,
        spawnClaudeCodeProcess: agentProcess.spawn,
        ...(workingDirectory !== undefined ? { cwd: workingDirectory } : {}),
        // Absent means "load all", `[]` means "load none".
        ...(settingSources !== undefined ? { settingSources } : {}),
        settings: runSettings,
        // Its own key or sign-in: no key for direct model calls gets past here.
        env: claudeCodeRunEnv(env ?? harnessEnv({ pass: CLAUDE_CODE_PASS })),
        ...(sandboxSettings !== undefined ? { sandbox: sandboxSettings } : {}),
        // In-session from the block's state, detached from the host's resolver;
        // construction refused both at once.
        ...(session.sdkSessionId ? { resume: session.sdkSessionId } : {}),
        ...(resumeSessionId ? { resume: resumeSessionId } : {}),
        // Not on a read-only run: nothing there needs approving, and it is offered no tool that would.
        ...(onToolApproval && !readOnly
          ? { canUseTool: buildCanUseTool(onToolApproval, ctx, () => (heldACall = true)) }
          : {}),
      };

      // What the run loaded, as it reports it: one keyed line for the run (`./loaded`).
      const loadedKey = `${CLAUDE_CODE_LOADED}:${randomUUID()}`;
      const loadedReport = openLoadedReport((value) => {
        if (!ctx.signal.aborted) ctx.emit.data(CLAUDE_CODE_LOADED, { ...value }, { key: loadedKey });
      }, runEffort);
      queryOptions.hooks = { ...loadedReport.hooks, ...(outsideText === undefined ? {} : outsideTextHooks(outsideText, ctx)) };

      const translateState = createTranslateState({
        partialMessages: includePartialMessages,
        // Only this seam can revise a tool's input before it runs.
        inputsMayBeRevised: onToolApproval !== undefined,
      });
      const emitState = createEmitState();
      const recorder = recordWork ? openWorkRecorder(ctx, workingDirectory) : null;

      let resultSubtype: ClaudeCodeResultSubtype | null = null;
      // Not derivable from `resultSubtype`, which is `null` both with no result
      // and with an unrecognized subtype; `outcome` needs the difference.
      let terminalResultArrived = false;
      // A `success` with `is_error` is still a failed turn.
      let resultIsError = false;
      let finalMessage: string | null = null;
      let newSessionId: string | null = session.sdkSessionId;
      /**
       * The last id handed to `onSession`, so the hook fires on a CHANGE.
       * **Starts empty even on a resume**: the hook reports that the vendor
       * CONFIRMED the session, and a host that clears its record per attempt
       * would otherwise record nothing for a run that resumed fine.
       */
      let announcedSessionId: string | null = null;
      let usage: ClaudeCodeAgentHandle["usage"] = null;
      let spentTokens: ClaudeCodeAgentHandle["usage"] = null;
      let costUsd: number | null = null;
      // The loop's in-flight write, so the abort branch can wait for OUR write
      // (never the vendor stream) before finalizing `emitState`. A ref object
      // because TS over-narrows a `let` reassigned inside the closure.
      const inFlightRef: { current: Promise<unknown> | null } = { current: null };
      // The run's account, asked once at its first usage event.
      let runAccount: Promise<string | null | undefined> | undefined;
      // How the run is paid for; `undefined` until the query starts, so a run
      // that never started reports no spend.
      let runBilling: { value: HarnessBilling | null } | undefined;
      // Spend reported as it goes, under one id: usage kept once per message id
      // (a parallel tool call repeats it), replaced at the end by the result's
      // whole-query count.
      const spendRunId = `claude-code:${randomUUID()}`;
      let spendModel: string | null = runModel ?? null;
      const usageByMessage = new Map<string, { inputTokens: number; outputTokens: number }>();
      let unnamedMessages = 0;
      const reportSpend = () => {
        if (runBilling === undefined) return;
        // Set inside the stream's callbacks, which narrowing can't see.
        const whole = spentTokens as ClaudeCodeAgentHandle["usage"];
        let sum: ClaudeCodeAgentHandle["usage"] = null;
        for (const tokens of usageByMessage.values()) {
          sum = { inputTokens: (sum === null ? 0 : sum.inputTokens) + tokens.inputTokens, outputTokens: (sum === null ? 0 : sum.outputTokens) + tokens.outputTokens };
        }
        const spent = whole ?? sum;
        reportHarnessSpend(ctx, {
          runId: spendRunId,
          harness: CLAUDE_CODE_HARNESS,
          model: spendModel,
          inputTokens: spent?.inputTokens ?? null,
          outputTokens: spent?.outputTokens ?? null,
          costUsd,
          billing: runBilling.value,
          key: runBilling.value === "api-key" ? keyEnding(queryOptions.env?.ANTHROPIC_API_KEY) : null,
        });
      };

      // The vendor loop, hoisted so the abort branch can wait on it (bounded)
      // after the race below has been lost to the signal.
      let loop: Promise<void> | undefined;

      // Recorder shutdown is STRUCTURAL: one `finally` runs on success, SDK
      // throw, abort, and any throw before the return, so nothing can skip it.
      try {
        // Resolved late and raced against the signal (`resolveMcpTools`). A
        // read-only run relays none of `mcpTools`: its set is the host's vouched
        // `readTools`, or empty, built here once.
        handedTools = readOnly ? (readTools ?? {}) : typeof mcpTools === "function" ? await resolveMcpTools(mcpTools, ctx) : mcpTools;
        if (handedTools !== undefined) {
          Object.assign(queryOptions, mcpQueryOptions(handedTools, runSettings));
          // With `mcpTools` set, the relayed tools are allowed without asking.
          queryOptions.allowedTools = [
            ...new Set([...(queryOptions.allowedTools ?? []), ...relayedToolNames(handedTools)]),
          ];
          handedServers = new Set(Object.keys(handedTools));
        }
        // The level's limits, over everything the block built (`./access`).
        queryOptions = claudeCodeAccessOptions(level, queryOptions, workingDirectory, relayedToolNames(readTools ?? {}));
        try {
          // The loop is RACED against the block's signal, not awaited: the
          // vendor's stream may not close promptly on abort, which would bound
          // the deadline by the vendor instead of the caller.
          //
          // `ctx.signal.aborted` flips synchronously on `abort()`. Every
          // iteration checks it before touching `emitState`, `translateState`
          // or `recorder`, which the abort branch finalizes: a stream still
          // yielding buffered messages would otherwise write into them
          // concurrently.
          loop = (async () => {
            // The SDK says nothing until Claude Code is up, so the person is
            // told it is starting. Not recorded; the first output clears it.
            if (!ctx.signal.aborted) {
              translateState.quietStatus = true;
              inFlightRef.current = emitTranslatedEvent({ kind: "status", message: STARTING_STATUS }, ctx, emitState, name);
              try {
                await inFlightRef.current;
              } finally {
                inFlightRef.current = null;
              }
            }
            const running = resolved.query({
              prompt: queryPrompt(promptWithTurnText(promptText, turnFiles), turnFiles.files),
              options: queryOptions,
            });
            // One `accountInfo()` answers both billing and whose account a usage
            // window is. A failed lookup is asked again, never read as a
            // different account.
            const billing: { value: HarnessBilling | null } = { value: null };
            runBilling = billing;
            const lookUpAccount = () =>
              accountInfoOf(running).then((info) => {
                if (info !== undefined && billing.value === null) billing.value = billingFrom(info);
                return info;
              });
            let accountLookup: Promise<AccountInfo | undefined> | undefined = lookUpAccount();
            for await (const message of running) {
              // Every message the SDK sends, partial ones included, says the run is still working.
              reportHarnessEvent(onEvent, ctx);
              // Captured from any message (init carries it early), so an aborted
              // or failed run is still resumable.
              const sid = (message as { session_id?: string }).session_id;
              if (typeof sid === "string" && sid !== "") {
                newSessionId = sid;
                // The plan is the conversation's; a no-op once bound.
                recorder?.bindConversation(sid);
              }

              // **Tell the host before anything below can throw or abort**: a
              // killed run returns no handle, so this hook is the only way its id
              // reaches the host. Fired on CHANGE, not per message.
              //
              // **Deliberately ABOVE the abort guard below**: capture, announce,
              // THEN bail (see the already-fired-signal test in `agent.spec.ts`).
              //
              // Tracked in `inFlightRef` because the loop is abandoned on abort,
              // not cancelled: an untracked write could land after the abort
              // branch finalized and re-persist an id from an ended run.
              if (
                onSession !== undefined &&
                newSessionId !== null &&
                newSessionId !== announcedSessionId
              ) {
                announcedSessionId = newSessionId;
                inFlightRef.current = Promise.resolve(onSession(newSessionId, ctx));
                try {
                  await inFlightRef.current;
                } finally {
                  inFlightRef.current = null;
                }
              }

              if (ctx.signal.aborted) return;

              // A usage window: tracked like `onSession`, never failing the run.
              if (onUsage !== undefined && message.type === "rate_limit_event") {
                const window = usageWindowOf(message.rate_limit_info);
                if (window !== null) {
                  const observedAt = Date.now();
                  runAccount ??= (accountLookup ??= lookUpAccount()).then(emailFrom);
                  inFlightRef.current = runAccount
                    .then((accountId) => {
                      // Whose window this is isn't known: drop it rather than guess, and ask again on the next event.
                      if (accountId === undefined) {
                        runAccount = undefined;
                        accountLookup = undefined;
                        return;
                      }
                      return onUsage({ harness: CLAUDE_CODE_HARNESS, window, observedAt, runStartedAt: dispatchedAt, accountId }, ctx);
                    })
                    .catch((error: unknown) => {
                      console.warn(`[claude-code] recording a usage window failed: ${errorText(error)}`);
                    });
                  try {
                    await inFlightRef.current;
                  } finally {
                    inFlightRef.current = null;
                  }
                  if (ctx.signal.aborted) return;
                }
              }

              // On init: what the run loaded, asked of the run once (`./loaded-report`),
              // and the spend's model. Spend so far then follows each message's usage.
              if (message.type === "system" && message.subtype === "init") {
                await loadedReport.init(message, running);
                if (ctx.signal.aborted) return;
                if (typeof message.model === "string" && message.model !== "") spendModel = message.model;
                reportSpend();
              } else if (message.type === "assistant" && message.message?.usage != null) {
                const tokens = tokensOf(message.message.usage);
                const id = message.message.id ?? `unnamed-${unnamedMessages++}`;
                const was = usageByMessage.get(id);
                usageByMessage.set(id, tokens);
                if (was === undefined || was.inputTokens !== tokens.inputTokens || was.outputTokens !== tokens.outputTokens) reportSpend();
              }

              // A server in init this block didn't hand the run got past the strict flags.
              if (handedServers !== undefined && message.type === "system" && message.subtype === "init") {
                for (const server of message.mcp_servers ?? []) {
                  if (handedServers.has(server.name)) continue;
                  ctx.emit.status(
                    `MCP server "${server.name}" was offered to this run, though the host handed it only ` +
                      `${handedServers.size === 0 ? "no servers" : [...handedServers].map((n) => `"${n}"`).join(", ")}.`,
                    { transient: false },
                  );
                }
              }

              // Activity reads the whole message: translated events carry text
              // only as deltas and sub-agents as containers.
              if (onActivity !== undefined && message.type === "assistant") {
                for (const block of message.message?.content ?? []) {
                  if (block.type === "text") {
                    reportHarnessActivity(onActivity, { kind: "message", text: block.text }, ctx);
                  } else if (block.type === "tool_use") {
                    reportHarnessActivity(onActivity, { kind: "tool_call", name: block.name, arguments: JSON.stringify(block.input ?? {}) }, ctx);
                  } else if (block.type === "thinking") {
                    reportHarnessActivity(onActivity, { kind: "reasoning_complete", text: block.thinking }, ctx);
                  }
                }
              }

              const events = translateSdkMessage(message, translateState);
              // The whole batch goes to the recorder BEFORE any emission `await`:
              // translation cleared its correlation maps, so these events are the
              // only record left, and a failed item write must not lose the rest.
              // `observe` is synchronous and never throws, and no `await`
              // separates it from the abort check above.
              for (const event of events) recorder?.observe(event);
              for (const event of events) {
                // A refused call the run then went past is worked around; only one it ended on is waiting.
                if (event.kind === "tool_call") {
                  calledWith.set(event.callId, event.arguments);
                  if (declined.length > 0 && !declined.some((d) => d.callId === event.callId)) declined.length = 0;
                } else if (event.kind === "declined") {
                  declined.push({ callId: event.callId, toolName: event.name, touches: touchedBy(calledWith.get(event.callId)), by: event.by });
                }
              }
              // Spend first, so a failed write below cannot lose it.
              for (const event of events) {
                if (event.kind !== "result") continue;
                if (event.spentTokens !== null) spentTokens = event.spentTokens;
                if (event.costUsd !== null) costUsd = event.costUsd;
                // The whole query's count replaces the running sum.
                reportSpend();
              }
              for (const event of events) {
                if (ctx.signal.aborted) return;
                inFlightRef.current = emitTranslatedEvent(event, ctx, emitState, name);
                try {
                  await inFlightRef.current;
                } finally {
                  inFlightRef.current = null;
                }
                if (ctx.signal.aborted) return;
                if (event.kind === "result") {
                  terminalResultArrived = true;
                  resultSubtype = event.subtype;
                  resultIsError = event.isError;
                  if (event.sessionId !== null) newSessionId = event.sessionId;
                  if (event.finalMessage !== null)
                    finalMessage = event.finalMessage;
                  if (event.usage !== null) usage = event.usage;
                }
              }
              if (ctx.signal.aborted) return;
              // With partials, the whole `assistant` message closes the turn's
              // streaming items before the next turn's deltas.
              if (includePartialMessages && message.type === "assistant") {
                inFlightRef.current = closeStreamingItems(ctx, emitState);
                try {
                  await inFlightRef.current;
                } finally {
                  inFlightRef.current = null;
                }
                if (ctx.signal.aborted) return;
              }
            }
          })();
          // An abandoned `loop` can still reject with nobody awaiting it.
          loop.catch(() => {});
          const abortRace = harnessAbortRace(ctx.signal, (reason) => new ClaudeCodeAgentAbortedError(null, reason));
          try {
            await Promise.race([loop, abortRace.promise]);
          } finally {
            abortRace.dispose();
          }
        } catch (err) {
          // Decided by `ctx.signal.aborted`, never the error's shape: a signal's
          // reason can be a `TimeoutError` or a plain `Error`, which
          // `isAbortLike` does not recognize.
          const abortedByOurSignal = ctx.signal.aborted;
          if (abortedByOurSignal && loop !== undefined) {
            // Bounded wait (`abortExitGrace`). The loop first: once it settles
            // the SDK has spawned if it ever will, so `exited()` is read after.
            const deadline = Date.now() + abortExitGrace.ms;
            await settledWithin(loop, deadline - Date.now());
            const exited = agentProcess.exited();
            if (exited !== null) await settledWithin(exited, deadline - Date.now());
            // `stopsOnAbort` promises the checkout is free: kill and wait.
            await agentProcess.kill();
          }
          if (abortedByOurSignal && inFlightRef.current) {
            // The abandoned loop may be mid-write. Waiting for THAT write, never
            // the vendor stream, keeps the deadline bound and lets
            // `finalizeOpenItems` run with nothing else writing `emitState`.
            await inFlightRef.current.catch(() => {});
          }
          await finalizeOpenItems(ctx, emitState, name);
          // Persisted even on failure, so the next request can resume it.
          if (!detached && newSessionId !== null) {
            await ctx.session.patchState(
              CLAUDE_CODE_SESSION_ID_KEY,
              () => newSessionId,
            );
          }
          if (abortedByOurSignal) {
            // A stop, never `ClaudeCodeAgentRunError`: abort-like whatever the
            // signal's reason. Read from the signal, since `err` may be
            // something the loop threw in the same tick.
            const reason =
              ctx.signal.reason ?? new DOMException("This operation was aborted.", "AbortError");
            const stopped = new ClaudeCodeAgentAbortedError(newSessionId, ctx.signal.reason);
            // A turn stopped for a held call has its "Waiting on approval"
            // status already; the stop is that wait, so it shows no error.
            if (heldACall) throw stopped;
            await emitTranslatedEvent(
              {
                kind: "error",
                message: errorText(reason),
                code: "ABORT_ERR",
              },
              ctx,
              emitState,
              name,
            );
            throw stopped;
          }
          // The SDK's own exit errors carry the process's stderr only when the
          // SDK spawned it; this block does, so it carries the tail instead.
          const stderrTail = agentProcess.stderrTail();
          // An unknown conversation, classified here so a host never reads the
          // vendor's message.
          const askedToResume = resumeSessionId || session.sdkSessionId || "";
          const wrapped = new ClaudeCodeAgentRunError(
            `Claude Code agent run failed: ${(err as Error).message}` +
              (stderrTail === "" ? "" : `\n${stderrTail}`),
            { cause: (err as Error).message },
            isUnknownConversationFailure(askedToResume, (err as Error).message ?? "", stderrTail)
              ? "unknown-conversation"
              : null,
          );
          await emitTranslatedEvent(
            { kind: "error", message: wrapped.message, code: wrapped.code },
            ctx,
            emitState,
            name,
          );
          throw wrapped;
        }

        await finalizeOpenItems(ctx, emitState, name);

        finalMessage = emitState.finalMessage ?? finalMessage;

        const errored = isErroredSubtype(resultSubtype, resultIsError);
        const handle: ClaudeCodeAgentHandle = {
          source: CLAUDE_CODE_SOURCE,
          status: errored ? "errored" : "completed",
          sessionId: newSessionId,
          url: null,
          dispatchedAt,
          outcome: outcomeFromResultSubtype(resultSubtype, terminalResultArrived, resultIsError),
          finalMessage,
          usage,
          // The SDK's own total; this path never derives a number.
          cost: costUsd === null ? null : { usd: costUsd, basis: "reported" },
          resultSubtype,
          toolsObserved: emitState.toolsObserved,
          ...(declined.length > 0 ? { declined: declined.map(({ toolName, touches, by }) => ({ toolName, touches, by })) } : {}),
        };

        // Detached, nothing is written under the undeclared keys; the handle
        // is still returned.
        if (!detached) {
          if (newSessionId !== null) {
            await ctx.session.patchState(
              CLAUDE_CODE_SESSION_ID_KEY,
              () => newSessionId,
            );
          }
          await ctx.session.patchState(CLAUDE_CODE_AGENT_RUNS_KEY, (prev) => [
            ...(prev ?? []),
            handle,
          ]);
        }

        ctx.emit.status(
          errored
            ? `Claude Code agent run errored (${
                resultSubtype === "success" ? "is_error" : (resultSubtype ?? "unknown subtype")
              }).`
            : `Claude Code agent run completed in ${formatRunDuration(Date.now() - dispatchedAt)}.`,
          { transient: false },
        );

        return handle;
      } finally {
        // What the run spent, however it ended, replacing earlier reports.
        reportSpend();
        // The last recording window. A clean run can still end with a plan
        // create unanswered (`error_max_turns`). Wrapped: a throw here would
        // replace the run's real outcome with a bookkeeping error.
        try {
          for (const event of drainUnsettledObservations(translateState)) {
            recorder?.observe(event);
          }
          await recorder?.stop();
        } catch {
          // Deliberately empty: see above.
        }
        // The host's `readTools` are its own, and it may serve them to the next run: never closed here.
        if (!readOnly) await closeMcpTools(handedTools);
      }
    },
  }), { stopsOnAbort: true as const, accepts: CLAUDE_CODE_ACCEPTS, enforcesAccess: CLAUDE_CODE_ACCESS });
}

/** The file, command or pattern a call's JSON arguments name, or `null`. */
function touchedBy(argumentsJson: string | undefined): string | null {
  if (argumentsJson === undefined) return null;
  try {
    const input = JSON.parse(argumentsJson) as Record<string, unknown>;
    for (const key of ["file_path", "path", "command", "pattern", "url"]) {
      const value = input[key];
      if (typeof value === "string" && value !== "") return value;
    }
  } catch {
    // Arguments that aren't JSON name nothing.
  }
  return null;
}

/** What a running query's `accountInfo()` answers, as far as a run reads it. */
type AccountInfo = Record<string, unknown>;

/**
 * Ask a running query which account it runs as. `undefined` when it can't be
 * asked, fails, or doesn't answer in time. Asks the query the run already
 * holds, so no second process starts and no credential file is read.
 */
async function accountInfoOf(running: unknown): Promise<AccountInfo | undefined> {
  const ask = (running as { accountInfo?: () => Promise<AccountInfo> }).accountInfo;
  if (typeof ask !== "function") return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ask.call(running),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ACCOUNT_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** How long a run waits for its own query to name its account. */
const ACCOUNT_TIMEOUT_MS = 5_000;

/**
 * How a run is paid for, from its account: `api-key` when it names
 * an API key source, `subscription` when it names a token source or a
 * signed-in plan, `null` when it names neither.
 */
function billingFrom(info: AccountInfo): HarnessBilling | null {
  const named = (value: unknown) => typeof value === "string" && value !== "" && value !== "none";
  if (isClaudeCodeKeySource(info.apiKeySource)) return "api-key";
  // "Claude API" is the no-plan label, not a sign-in (as `probeClaudeCodeAccount` reads it);
  // an apiKeySource left here (`oauth`) is a sign-in.
  if (named(info.apiKeySource) || named(info.tokenSource) || named(info.email) || (named(info.subscriptionType) && info.subscriptionType !== "Claude API")) {
    return "subscription";
  }
  return null;
}

/**
 * The email of the account a run is signed in as, `null` when it names none
 * (an OAuth token), or `undefined` when it wasn't read, so a failed lookup
 * never reads as an account change.
 */
function emailFrom(info: AccountInfo | undefined): string | null | undefined {
  if (info === undefined) return undefined;
  return typeof info.email === "string" && info.email !== "" ? info.email : null;
}

/**
 * Call a `mcpTools` resolver, racing it against the run's signal. When the
 * signal wins, the run throws the signal's reason, and what the resolver
 * answers later is closed, so a connection it was opening isn't left open.
 */
async function resolveMcpTools(
  resolve: (ctx: HarnessCallbackContext) => ClaudeCodeMcpTools | Promise<ClaudeCodeMcpTools>,
  ctx: HarnessCallbackContext,
): Promise<ClaudeCodeMcpTools> {
  const pending = Promise.resolve().then(() => resolve(ctx));
  const abortRace = harnessAbortRace(ctx.signal, (reason) => new ClaudeCodeAgentAbortedError(null, reason));
  try {
    return await Promise.race([pending, abortRace.promise]);
  } catch (err) {
    if (ctx.signal.aborted) void pending.then(closeMcpTools, () => {});
    throw err;
  } finally {
    abortRace.dispose();
  }
}

/**
 * Close the handed servers' connections. Each `close` is called once, even
 * when several servers share one (a host that opens them through one
 * manager), and each on its own, so one that throws neither hides the run's
 * outcome nor keeps another open.
 */
async function closeMcpTools(tools: ClaudeCodeMcpTools | undefined): Promise<void> {
  const closes = new Map<NonNullable<ClaudeCodeMcpToolServer["close"]>, ClaudeCodeMcpToolServer>();
  for (const server of Object.values(tools ?? {})) {
    if (server.close !== undefined && !closes.has(server.close)) closes.set(server.close, server);
  }
  await Promise.allSettled([...closes].map(async ([close, server]) => close.call(server)));
}

/**
 * The SDK options `mcpTools` sets: each server in-process, nothing else.
 * `strictMcpConfig` keeps out `.mcp.json`, settings-file and plugin servers;
 * `disableClaudeAiConnectors`, merged last over the host's settings, keeps
 * out the account's claude.ai connectors.
 */
function mcpQueryOptions(
  tools: ClaudeCodeMcpTools,
  hostSettings: Record<string, unknown> | undefined,
): Pick<ClaudeCodeQueryOptions, "mcpServers" | "strictMcpConfig" | "settings"> {
  return {
    mcpServers: Object.fromEntries(
      Object.entries(tools).map(([server, entry]) => [
        server,
        { type: "sdk", name: server, instance: inProcessMcpServer(server, entry.tools) },
      ]),
    ),
    strictMcpConfig: true,
    settings: { ...hostSettings, disableClaudeAiConnectors: true },
  };
}

/** Every relayed tool by the name the run calls it: `mcp__<server>__<tool>`. */
function relayedToolNames(tools: ClaudeCodeMcpTools): string[] {
  return Object.entries(tools).flatMap(([server, entry]) =>
    entry.tools.map((tool) => `mcp__${server}__${tool.name}`),
  );
}

/**
 * Adapt an {@link ClaudeCodeAgentOptions.onToolApproval} seam onto the SDK's
 * `canUseTool`, forwarding `extra.signal` so a host UI can cancel a pending
 * prompt. Each decision is a durable status item numbered per decision, so
 * `ctx.emit.status`'s same-string dedupe cannot swallow a repeat. A deny
 * continues the run; a held call stops the turn (`interrupt`) unrun.
 */
function buildCanUseTool(
  onToolApproval: NonNullable<ClaudeCodeAgentOptions["onToolApproval"]>,
  ctx: BlockContext,
  onHeld: () => void,
): ClaudeCodeCanUseTool {
  let decisionSeq = 0;
  return async (toolName, toolInput, extra) => {
    const decision = await onToolApproval(
      { toolName, input: toolInput, signal: extra?.signal },
      ctx,
    );
    const seq = ++decisionSeq;
    if (decision.decision === "allow") {
      ctx.emit.status(`Approved tool: ${toolName} (#${seq}).`, {
        transient: false,
      });
      return {
        behavior: "allow",
        updatedInput: decision.updatedInput ?? toolInput,
      };
    }
    if (decision.decision === "held") {
      // Not a deny: the call waits on a person outside this run. It must not
      // run, and the turn stops rather than going on without it.
      onHeld();
      ctx.emit.status(`Waiting on approval: ${toolName} (#${seq}).`, {
        transient: false,
      });
      return {
        behavior: "deny",
        message: decision.message ?? `Tool ${toolName} is waiting for a person's approval.`,
        interrupt: true,
      };
    }
    ctx.emit.status(`Denied tool: ${toolName} (#${seq}).`, {
      transient: false,
    });
    return {
      behavior: "deny",
      message: decision.message ?? `Tool ${toolName} was denied.`,
    };
  };
}
