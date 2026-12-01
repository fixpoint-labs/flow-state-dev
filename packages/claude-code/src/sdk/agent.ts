// FIX-671.
/**
 * `claudeCodeAgent` — handler block running the Claude Code Agent SDK in-process.
 *
 * This is a "Level 2 agent adapter": the SDK owns its own agentic
 * loop and built-in tools; FSD observes, translates, and persists. The block
 * resumes a prior SDK session (via the session provider + persisted
 * `sdkSessionId`), runs `query()` to completion, pipes each streamed message
 * through `translate` → `emit` to produce canonical FSD items, records the new
 * session id, appends the run handle to session state, and returns the handle.
 *
 * HITL degrades to the SDK's own `permissionMode` / `canUseTool`; an optional
 * `onToolApproval` seam adapts onto `canUseTool` and notes its decision via a
 * status item. Sub-agents surface as container items (see `emit.ts`).
 *
 * `detached: true` turns the conversation-state half off — see the option.
 *
 * By default the block also records each pull request the run opens in core's
 * pull-request record (`recordPullRequests`): it declares the collection and
 * starts core's recorder, which reads the run's `Bash` and MCP calls as they
 * settle. It is a session resource, not session state, so `detached: true`
 * still leaves a block a task board dispatches.
 */
import { assertTestedSdkVersion, type InstalledSdkVersionReader } from "@flow-state-dev/core/internal";
import { randomUUID } from "node:crypto";
import { handler } from "@flow-state-dev/core";
import {
  OBSERVED_PULL_REQUESTS,
  formatRunDuration,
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
  translateSdkMessage,
} from "./translate";
import {
  createClaudeCodeWorkRecorder,
  normalizeWorkingDirectory,
  type UpsertableCollection,
  type ClaudeCodeWorkRecorder,
} from "./work-recorder";
import { CLAUDE_CODE_ACCESS, claudeCodeAccessOptions } from "./access";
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
import { applyClaudeCodeAuthPreference, type ClaudeCodeAuthPreference } from "./auth-preference";
import { CLAUDE_CODE_PASS } from "./env-pass";
import { inProcessMcpServer, type ClaudeCodeMcpToolServer, type ClaudeCodeMcpTools } from "./mcp-tools";
import {
  createClaudeCodeSessionProvider,
  type ClaudeCodeSession,
} from "./session";

import { ClaudeCodeAgentRunError, ClaudeCodeAgentAbortedError, isUnknownConversationFailure } from "./errors";
import type { ClaudeCodeSettingSource, ClaudeCodeSystemPrompt } from "./types";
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

/**
 * Claude Code's to-do tools, added to every run's `allowedTools`. Outside its
 * terminal, Claude Code on its current models offers them only when one is
 * named there; without them a run keeps no list and the plan record stays
 * empty. They ask no permission, so naming them allows nothing more.
 */
const TODO_TOOLS = ["TaskCreate", "TaskUpdate", "TaskGet", "TaskList"] as const;

/**
 * Claude Code's search tools, added to `allowedTools` under `bypassPermissions`
 * only. Outside its terminal it offers them only when they are named there.
 * They check paths for permission, so naming them for a host that prompts
 * would approve searches outside the working directory; under
 * `bypassPermissions` every tool is already allowed.
 */
const SEARCH_TOOLS = ["Grep", "Glob"] as const;

// FIX-2519, FIX-2520.
/**
 * What Claude Code reads as a turn's files: images, as image blocks, and
 * PDFs, as document blocks, on the turn's user message. A text-like file
 * reaches it as text after the prompt.
 */
const CLAUDE_CODE_ACCEPTS: AttachmentAccepts = [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_DOCUMENT_TYPES];

/**
 * The query's prompt: the text alone, or, with files, one user message on
 * the SDK's streaming input, the text then each file as a base64 block (an
 * image block, or a document block for a PDF). The input ends after that
 * message, so the run is one turn as with text.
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

/** Options for {@link claudeCodeAgent}. */

/**
 * The Agent SDK's sandbox settings, as this package sees them.
 *
 * An open object, not the SDK's own type: the Agent SDK is an optional peer
 * here, so its types are not imported. The settings are forwarded verbatim,
 * and the SDK validates them.
 */
export type ClaudeCodeSandboxSettings = Record<string, unknown>;

export interface ClaudeCodeAgentOptions {
  /** Host hook resolving the SDK `query`. Default: lazy SDK import. */
  resolveClaudeAgent?: ResolveClaudeCodeAgent;
  /** Session-continuity provider. Default: resume-by-id provider. */
  sessionProvider?: BindingProvider<ClaudeCodeSession>;
  /** Derive the prompt from input/ctx. Default: `input.prompt`. */
  prompt?: (input: { prompt: string }, ctx: HarnessCallbackContext) => string;
  // BP-031.
  /**
   * Which model the run uses: a fixed id, or a resolver called once per
   * invocation, like `cwd` and `resume`, so one block can run a different
   * model for each run (each session of a host, say). Forwarded to the SDK as
   * its `model`, on a fresh run and a resumed one alike.
   *
   * `null`, `""` and `undefined` from the resolver all mean "no model named":
   * the SDK runs Claude Code's own default. The resolver is handed the context
   * alone, never the prompt, for the reason `cwd` is.
   */
  model?: string | HarnessResolver<string | null | undefined>;
  /**
   * The system prompt the run starts from, forwarded to the SDK as given; the
   * shapes are on {@link ClaudeCodeSystemPrompt}. Omitted, the run starts from
   * Claude Code's own prompt, the one the `claude` CLI uses.
   *
   * No prompt makes the agent keep a to-do list. `recordWork`'s plan half fills
   * only when the agent chooses to use its to-do tools, which every run is
   * offered (see `allowedTools`).
   */
  systemPrompt?: ClaudeCodeSystemPrompt;
  /**
   * Tools the run may use without asking, forwarded to the SDK with Claude
   * Code's to-do tools (`TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`)
   * added. Outside its terminal, Claude Code offers those on its current
   * models only when they are named here, and they need no permission, so
   * naming them allows nothing else. Under `bypassPermissions` its search
   * tools (`Grep`, `Glob`) are added too, which Claude Code also offers only
   * when named; in other modes naming them would skip path prompts, so they
   * are left to the host. To keep a run from any of them, list them in
   * `disallowedTools`.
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
   * Optional approval seam. When set, it is adapted onto the SDK `canUseTool`
   * callback: each tool call routes through it, and the decision is noted via a
   * status item. When unset, HITL degrades to the SDK's own `permissionMode`.
   * A tool in `allowedTools` is pre-allowed by the SDK and never reaches it.
   * A `held` decision stops the turn with the call unrun, for a host that
   * waits for a person outside the run (`approveTools` on a harness manager).
   * The run's stop after a held call is that wait, not a failure: the run
   * still throws its signal's reason, but leaves no error item.
   */
  onToolApproval?: (
    req: ClaudeCodeToolApprovalRequest,
    ctx: HarnessCallbackContext,
  ) => ClaudeCodeToolApprovalDecision | Promise<ClaudeCodeToolApprovalDecision>;
  /**
   * Run the agent as **dispatched background work** — the block a task board
   * worker's `dispatcher({ type: "task" })` targets, declared on the flow under
   * `task: { actions }` and run in a child session. Default `false`: an
   * in-session agent that keeps conversation state — the `sdkSessionId` resume
   * handle and the `sdkAgentRuns` log — which is the behaviour every existing
   * caller has.
   *
   * **This is the canonical explanation; everywhere else links here.**
   *
   * `defineFlow` refuses a dispatched entry whose block authors a
   * `sessionStateSchema` (`assertDispatchEntrySupported`), because the block
   * runs in a child session it may share with other rows, where two blocks
   * choosing the same key with different shapes corrupt each other silently.
   *
   * A background job is one run in one child session, so nothing on that path
   * reads the resume handle back and the run log's job belongs to the child
   * session's own item stream. `true` therefore suppresses three things
   * together, and they are one decision rather than three: the **declaration**,
   * the **reads and writes** that go with it (a value written under an
   * undeclared key is not a smaller version of the same behaviour), and the
   * SDK **`resume`** — the session provider is not consulted at all, so a
   * custom provider cannot hand back a saved id that silently resumes a prior
   * conversation.
   *
   * Everything else is identical: the items the run emits, the handle it
   * returns, and how failures surface. The one deliberate consequence is that a
   * second task addressed to the same child session starts the agent fresh, while
   * the child session's own item history continues as normal.
   */
  detached?: boolean;
  /**
   * Record what the run DID, alongside the items that record what it said.
   * Default `false`, which is byte-identical to the behaviour every existing
   * caller has: nothing recorded, no resources declared.
   *
   * **This is the canonical explanation; everywhere else links here.**
   *
   * Set `true` and the block declares three session-scoped resource collections
   * and writes into them as the run goes:
   *
   * - `observed-file-ops` — one entry per path the run's file-writing and
   *   file-editing tools touched: how, when, and how the attempt settled. Not
   *   the contents.
   * - `observed-plan` — one entry per item on the run's own to-do list,
   *   carrying its wording and its current and previous status. Deliberately
   *   NOT the work queue that dispatched the run, so a run that decides to do
   *   five more things cannot start five more jobs by writing a to-do list.
   * - `observed-gaps` — one entry per mutation the recorder recognised and
   *   could not record, so a missing row is never confused with a mutation that
   *   never happened.
   *
   * All three are readable over the resource route that already ships, keyed
   * under the run's own request id so a child session reused across runs answers
   * "what did this run do" rather than "what has this child session ever done".
   *
   * **What the file record is, precisely.** It is a log of the file operations
   * the run's file TOOLS performed, not an index of everything that changed on
   * disk. A run that edits a file through the shell — a `sed -i`, a redirect, a
   * `mv`, a formatter — performs no file-tool call, so nothing is recorded and
   * the file does not appear.
   *
   * Recording never fails the run: anything the recorder cannot handle is
   * skipped, written to `observed-gaps`, and noted as a status item. The gap
   * ROW is the durable half — a status note dedupes on its own message and
   * renders into a latest-wins slot, so two identical skips collapse to one.
   */
  recordWork?: boolean;
  /**
   * Record each pull request the run opens in core's pull-request record
   * (`observed-pull-requests`). Default `true`: the block declares the
   * collection and starts core's recorder. A `gh pr create` or a
   * create-pull-request tool whose result names a pull request is a row; a
   * `gh pr view` is not. `false` declares nothing and records nothing.
   */
  recordPullRequests?: boolean;
  // BP-031.
  /**
   * Which filesystem settings this run loads — `"user"`, `"project"`,
   * `"local"`. Default: unset, which loads all three, exactly as today.
   *
   * **This is the canonical explanation; everywhere else links here.**
   *
   * `"project"` is the load-bearing one: it is what makes the run read
   * `CLAUDE.md` and `.claude/settings.json` **out of its working directory**.
   * When that directory is one the server assembled from an application's own
   * resources, its contents are caller-controllable input, and a run reading
   * configuration out of them means callers configure the agent. Pass
   * `[]` to load none.
   *
   * Left unset by default deliberately: this option is the plumbing, not the
   * policy. Nothing changes for a caller who does not set it.
   */
  settingSources?: ClaudeCodeSettingSource[];
  /**
   * Settings for this run, in Claude Code's `settings.json` shape, handed to
   * the SDK on top of `{ disableAllHooks: true }`. Default: unset, which hands
   * the SDK only that: **every hook off**.
   *
   * They sit above every source `settingSources` loads, so a key here beats
   * the same key in the repository's `.claude/settings.json`. That is why hooks
   * are off by default: a repository's hooks run by themselves and show in no
   * transcript, and a run that loads `"project"` settings (the default loads
   * all three sources) would otherwise run whatever hooks the repository it
   * works in declares. A host that trusts the repository sets
   * `settingSources: ["project"]` to load its `CLAUDE.md` and skills, and the
   * hooks stay off. A host that wants them passes
   * `settings: { disableAllHooks: false }`; a key given here always wins.
   *
   * With `mcpTools` set, the run's settings also carry
   * `disableClaudeAiConnectors: true`, whatever this says: `mcpTools` is the
   * run's whole MCP set. The object is not modified.
   */
  settings?: Record<string, unknown>;
  /**
   * Environment variables for the run's own process. Default: unset, which
   * hands the run only Claude Code's pass list,
   * `harnessEnv({ pass: CLAUDE_CODE_PASS })`, read when each run starts. A
   * server variable outside that list (a database URL, another service's key)
   * never reaches the run, whose model has a shell.
   *
   * Setting it REPLACES the environment rather than adding to it, which is the
   * SDK's own behaviour. To pass more, build your own list:
   * `env: harnessEnv({ pass: [...CLAUDE_CODE_PASS, "MY_VAR"] })`. Name `PATH`
   * in it: the run's shell commands and git are found through it. Passing
   * `process.env` hands the run the server's whole environment.
   *
   * The pass list covers signing in with `ANTHROPIC_API_KEY` or
   * `CLAUDE_CODE_OAUTH_TOKEN` only. A host that signs in any other way adds
   * the names that way reads: `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL`
   * for a gateway, `CLAUDE_CODE_USE_BEDROCK` with its `AWS_*` variables,
   * `CLAUDE_CODE_USE_VERTEX` with its `GOOGLE_*` / `CLOUD_ML_REGION`
   * variables, and `CLAUDE_CONFIG_DIR` for a sign-in stored outside `HOME`.
   */
  env?: Record<string, string | undefined>;
  /**
   * The host's `FSD_CLAUDE_CODE_AUTH` for when the server leaves it unset; an
   * explicit value in the server's environment always wins. Default `api-key`.
   */
  defaultAuth?: ClaudeCodeAuthPreference;
  /**
   * The SDK's sandbox settings, forwarded verbatim. Default: unset — no
   * sandbox, as today.
   *
   * **A value or a resolver**, and the resolver is not a convenience. The
   * settings that confine a run to its own directory name that directory —
   * `filesystem.allowWrite` is a list of paths — and the directory is per run
   * while one flow build serves many. A build-time constant can express
   * "sandboxed" but not "sandboxed to THIS run's workspace", which is the only
   * form of it that contains anything. Same reason `cwd` is a resolver.
   *
   * **The resolver is handed the context alone**, like `cwd` and `resume` and
   * for the sharper version of their reason: these settings are the FENCE, and
   * a fence derived from the prompt is a fence the caller drew. See
   * `HarnessResolver` in `@flow-state-dev/core/types`, which carries the
   * argument once.
   *
   * Loosely typed for the same reason `agents` is: this package treats the
   * Agent SDK as an optional peer, so its types are not imported here. An
   * open object rather than `unknown`, because `unknown | fn` collapses to
   * `unknown` and the resolver form — the one that matters — would then get
   * no contextual typing and its parameter would be an implicit `any`.
   */
  sandbox?:
    | ClaudeCodeSandboxSettings
    | ((ctx: HarnessCallbackContext) => ClaudeCodeSandboxSettings | Promise<ClaudeCodeSandboxSettings>);
  /**
   * Tools this process serves to the run, grouped by server name: a value, or
   * a resolver called once per run with the run's context only (like `cwd`).
   * Default: unset, which hands the SDK exactly today's options.
   *
   * **This is the canonical explanation; everywhere else links here.**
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
   * Capabilities installed on the block this factory returns — the same `uses`
   * slot any other block takes, forwarded to `handler()`.
   *
   * Without it, a caller who wants the agent to carry a capability has to stop
   * using this factory and hand-roll the block. That is the whole reason the
   * slot is here rather than a wrapper around it.
   */
  uses?: UsesSlot;
  /**
   * Ran after this block's execution threw, with the error and the block's own
   * context — the standard block lifecycle hook, forwarded.
   *
   * Reachable only through this option because nothing else can supply it: a
   * capability contributes resources, state and tools, never lifecycle hooks,
   * so anything that has to run when a run FAILS has nowhere else to hook.
   * Releasing something the run was holding is the case that made it
   * necessary.
   *
   * It does not swallow the error; the run still fails.
   */
  onErrored?: (error: Error, ctx: HarnessCallbackContext) => Promise<void> | void;
  // BP-030; BP-031.
  /**
   * The directory this run works in. Default: unset, which is the directory the
   * server process itself is running in — byte for byte what every existing
   * caller has today.
   *
   * **This is the canonical explanation; everywhere else links here.**
   *
   * Set it and the run's file tools address paths inside that directory, and
   * `recordWork`'s index of what the run touched is keyed there too. Those are
   * **two halves of one thing, and doing only the first is the trap**: forward
   * the directory to the SDK without threading it into the record and the index
   * describes a checkout the run never touched — nothing throws, nothing is
   * empty, the rows are simply keyed somewhere else. See
   * `canonicalFilePathKey`, which is where the second half lands.
   *
   * **A resolver, not a constant**, because one flow build serves many runs. It
   * is called once per invocation, before `query`, and is handed the block's
   * context and nothing else.
   *
   * **The prompt is deliberately not reachable from here.** It used to be the
   * resolver's first argument, which undid the paragraph below: the prompt is
   * the one value a caller — or a model holding this block as a tool — controls,
   * so a resolver that could see it could be written to put the run's directory
   * wherever the caller asked. `HarnessResolver` in
   * `@flow-state-dev/core/types` carries the full argument.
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
   * **Reusing a directory across runs is the harder case**, and it is where the
   * sharp edges are. This is the example to copy — the guard is part of it
   * rather than a footnote, because a snippet is what actually gets pasted:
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
   * Five rules, one line each; the **guide carries the derivation** so it lives
   * in one place and three copies cannot drift into contradicting each other:
   *
   * - **Derive, never validate.** A grammar of forbidden shapes is a list
   *   nobody finishes — separators, `..`, Windows' stripped trailing dots,
   *   reserved device names, case folding.
   * - **Bound the output; never truncate to bound it.** Filenames stop at 255
   *   characters and a reversible encoding grows with its input, so a digest is
   *   fixed-width where hex is not. Trimming a reversible encoding instead
   *   would map two long ids onto one directory — the collision the derivation
   *   exists to prevent. The honest cost: distinctness rests on SHA-256 rather
   *   than on arithmetic, and the path stops being readable.
   * - **Hash UTF-16 code units, not UTF-8 bytes.** UTF-8 cannot represent a
   *   lone surrogate, so transcoding through it maps every one of them onto the
   *   replacement character and distinct session ids would share a tree.
   * - **Tag presence; never substitute a stand-in.** A `?? "default"` fallback
   *   merges an un-tenanted host with a tenant named `default`. The tag also
   *   keeps each segment non-empty, since `join` discards an empty one.
   * - **One segment per value, and confirm containment** with `path.relative`
   *   rather than a string prefix, which rejects every valid value on Windows.
   * - **Serialize runs that share a checkout.** Deriving the same directory
   *   twice is the point; two live runs in it is not. Actions run concurrently
   *   by default, so declare `concurrency: "queue"` (or `"reject"`) on the
   *   action — it arbitrates on the session, the same value the checkout is
   *   derived from. It arbitrates DISPATCHES, so it does not cover two
   *   invocations in one dispatch (a model calling this tool twice in one step),
   *   nor two external workers unless their queue adapter supplies a shared
   *   lease backend (`JobQueueAdapter.leaseBackend`). Reuse a checkout for one
   *   agent step per run on a single-instance host, or on workers sharing a
   *   lease backend; derive a fresh directory otherwise.
   *
   * The authenticated tenant is `ctx.session.identity.tenantId`;
   * `ctx.session.identity.id` is deliberately bare, because two tenants can
   * hold one session id. Prefer a key the server assigned over one that
   * arrived with the request — both reach the server from the caller, so the
   * encoding is what makes an untrusted one safe to build a path from.
   *
   * The resolver may be async, for a directory that has to be looked up or
   * provisioned first.
   *
   * **An option, never a field on the block's input** — a correctness
   * constraint rather than a style preference. The same block is exposed as a
   * model-facing tool through the agent capability, so a working directory
   * reachable from the input is one the model can choose. The block's
   * input stays the prompt.
   *
   * It is a working directory, not a boundary: the run can still address paths
   * outside it, and the file record is a log of what its tools did rather than
   * a fence around where they may go.
   */
  cwd?: HarnessResolver<string>;
  // BP-030; BP-031.
  /**
   * Which conversation this background run continues. Default: unset — a fresh
   * session, byte for byte today's `detached: true` behaviour.
   *
   * **Background path only** (`detached: true`), and set it in-session and this
   * factory throws. In-session the block's own conversation state already owns
   * continuity — it reads the last run's id off session state and resumes it —
   * so an explicit id would be a second owner of one decision, and which of the
   * two won would depend on the order two lines happen to run in. Refused at
   * construction rather than resolved and ignored, because a host that asked
   * for a resume and silently did not get one has no way to find out.
   *
   * A resolver, not a value, for the reason {@link ClaudeCodeAgentOptions.cwd}
   * gives: one flow build serves many runs, and the session to continue is
   * per run. It is called once per invocation, before `query`.
   *
   * **`null` and `""` both mean "start fresh"** and reach the SDK as no
   * `resume` at all. That matters more than it reads: a host's state carries
   * `null` on the first attempt, an over-eager `?? ""` produces the other, and
   * an empty `resume` key is a value the SDK is entitled to interpret.
   *
   * Pair it with {@link ClaudeCodeAgentOptions.onSession}. A host that resumes
   * without recording the id the run confirms cannot continue a run that died
   * mid-flight — which is the case resume mostly exists for.
   *
   * An option and never a field on the block's input, for the same reason
   * `cwd` is one: the input schema is model-facing through the agent
   * capability's tool preset, so a session id reachable from it is a session a
   * model could choose to continue.
   */
  resume?: HarnessResolver<string | null | undefined>;
  /**
   * Called the moment the SDK names the session this run is in, so a host can
   * record the id it will later hand back through
   * {@link ClaudeCodeAgentOptions.resume}. Default: unset.
   *
   * **Background path only**, refused in-session for the reason `resume` is:
   * the block already persists the id to session state there, and a second
   * writer racing it is two owners of one field.
   *
   * **It fires DURING the run, before the next streamed message is consumed** —
   * not after it, and not from the returned handle. The distinction is the
   * whole reason the hook exists: a run the host's deadline kills returns no
   * handle at all, and a run that ends in a throw returns none either, so a
   * host that only learned the id at the end has nothing to continue in exactly
   * the case it wanted to. Called once per distinct session id rather than once
   * per message, because every message carries one and the host's write is
   * durable.
   *
   * It is not a place to do work. Whatever it does happens inline on the
   * stream, so a slow hook slows the run and a throwing one fails it.
   */
  onSession?: HarnessSessionHook;
  // FIX-2900, FIX-2997.
  /**
   * How far this run reaches, resolved once per run, a resumed one included.
   * `undefined` (or no resolver) is this block's options as they are. Each
   * level wins over anything these options set (`claudeCodeAccessOptions`).
   * `"read-only"` runs the SDK with its `tools` ceiling at `Read`, `Grep` and
   * `Glob`, in `dontAsk` mode, with no `onToolApproval` seam, no relayed MCP
   * tools and no MCP server but none (`strictMcpConfig`, the account's
   * connectors off), no setting sources and every hook off. `"contained"`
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
   * run started, and the account the run is signed in as (its `accountInfo()`
   * email, asked once at the first event; `null` when it names none). An event
   * that names no window, as on an API key, is not reported.
   *
   * Awaited like `onSession`, so no write lands after the run ends, but **a
   * throw is logged and swallowed**: a usage write never fails the run. Unlike
   * `onSession`, it is allowed in-session too: it owns no part of the
   * conversation, so it races nothing.
   */
  onUsage?: HarnessUsageHook;
  // FIX-2290.
  /**
   * Called with each completed assistant message and each tool call the run
   * starts, so a host can say how the run is doing. Default: unset.
   * Not awaited, and a throw is logged and swallowed.
   */
  onActivity?: HarnessActivityHook;
  // FIX-2794.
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
 * A terminal subtype counts as an errored outcome unless it is exactly
 * `"success"`. `null` here means the SDK reported a subtype this version does
 * not recognize (`normalizeSubtype` only nulls unknown values — `"success"` is
 * always recognized), so it is a failure, not a silent success.
 *
 * `isError` is the result's `is_error` flag: a `"success"` carrying it is the
 * SDK's shape for a turn that ended on an API error, so it errored too.
 */
function isErroredSubtype(subtype: ClaudeCodeResultSubtype | null, isError: boolean): boolean {
  return subtype !== "success" || isError;
}

/**
 * Create an {@link AbortController} that mirrors the block's `ctx.signal`, so an
 * aborted request stops the in-process SDK run. Tolerates an absent signal
 * (returns a live, un-aborted controller). Forwards an already-aborted signal
 * synchronously, and a later abort via a one-shot listener.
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
 * The key namespace for ONE run: `<requestId>/<invocation>`. Core's
 * `harnessRunNamespace`, under the name this package has always exported, so
 * every harness that records into the shared plan record keys its runs the
 * same way.
 */
export const runNamespace: (ctx: BlockContext) => string = harnessRunNamespace;

/**
 * Open a {@link ClaudeCodeWorkRecorder} against the three collections the block declared,
 * or return `null` with a status note when the two records are not on the
 * context.
 *
 * The absent case is real rather than defensive: the declaration and the run
 * are wired at different layers, and a flow that reaches this block without the
 * refs registered would otherwise throw here — killing a coding run over
 * bookkeeping, which is the one thing this feature must never do. A note makes
 * the gap visible; the run continues unrecorded.
 *
 * `observed-gaps` is the one that may be absent without stopping recording: a
 * run whose file and plan records still land is worth having, and the skips
 * degrade to status notes alone. The two records are not optional that way —
 * without them there is nothing to record into.
 *
 * File and gap entries are keyed under {@link runNamespace}, which is what keeps
 * a reused child session's runs apart. Plan rows go under the conversation the
 * SDK confirms (`bindConversation`), so a plan lasts as long as its
 * conversation, and the run's marker points there.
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
    runId: runNamespace(ctx),
    requestId: ctx.request.identity.id,
    files,
    plan,
    ...(planList !== undefined ? { planList } : {}),
    ...(gaps !== undefined ? { gaps } : {}),
    // The second half of the working directory. Absent when no resolver is
    // configured, which keys against this process's directory exactly as before.
    ...(cwd !== undefined ? { cwd } : {}),
    // Non-transient so the note survives into the request record. It is still
    // only a note: `emit.status` dedupes on the message and renders into a
    // latest-wins slot, so the durable record of a skip is the gap ROW.
    onSkipped: (message) => ctx.emit.status(message, { transient: false }),
  });
}

// FIX-1301.
/**
 * Rejects the instant `signal` fires, with a {@link ClaudeCodeAgentAbortedError}
 * holding its reason — abort-like to `@flow-state-dev/core`'s `isAbortLike`
 * whatever the reason — so racing it (via `Promise.race`) against other work settles on THIS
 * signal firing rather than on whatever that other work eventually does
 * (a fired deadline bounds the harness step, not the commands the
 * vendor ran). Already-aborted fires synchronously.
 *
 * Always carries a permanent no-op `.catch`, and `stop()` removes the
 * listener: a signal that fires AFTER the race has already settled on the
 * other side must never surface as an unhandled rejection, and must not fire
 * at all once the caller is done racing against it.
 *
 * Twin of the private `raceAbort` in
 * `packages/engine/src/voice/tts-pipeline.ts` — same listener/reason/
 * already-aborted shape for a different harness. Promote one shared
 * `@flow-state-dev/core` helper once a second harness needs this, not before.
 */
function rejectOnAbort(signal: AbortSignal): { promise: Promise<never>; stop: () => void } {
  let onAbort = () => {};
  const promise = new Promise<never>((_, reject) => {
    onAbort = () =>
      reject(new ClaudeCodeAgentAbortedError(null, signal.reason));
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  promise.catch(() => {});
  return { promise, stop: () => signal.removeEventListener("abort", onAbort) };
}

// FIX-2312.
/**
 * How long an aborted run waits for the agent's process to exit before the
 * block settles. The process keeps writing the session's transcript until it
 * exits, so a run stopped early and resumed straight away would otherwise be
 * told its conversation does not exist. Bounded so a process that never exits
 * cannot hold the block: past it, the block sends the process `SIGKILL` and
 * waits for it to exit, so the block never returns while its
 * process still runs. Off Windows that `SIGKILL`, and the SDK's `SIGTERM`
 * before it, go to the process's whole group, so the commands it started end
 * with it (see `process-exit.ts`).
 *
 * Sized against the SDK's own shutdown: on abort it closes the process's input
 * and gives it 2s to exit before sending `SIGTERM`. A process that exits on
 * its own, or on that signal, lands inside this bound.
 *
 * **What it bounds:** the wait on the vendor — the SDK's stream and the
 * process's exit, together. **What it does not:** the block's own in-flight
 * write (an item persist, or the host's `onSession` hook), awaited to
 * completion after it, because finalizing items past that write leaves them
 * open with nobody to close them.
 *
 * Internal and mutable only as a test seam — not re-exported from the package.
 * Read at abort time, so a test can shorten it for a vendor that never exits.
 */
export const abortExitGrace = { ms: 5_000 };

/**
 * Resolve once `promise` settles (either way) or `ms` elapses, whichever is
 * first. Never rejects, and clears its timer so a settled wait holds no handle.
 */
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

// FIX-1301.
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
 * **A fired `ctx.signal` stops the race against the vendor stream right away**
 * — `query()`'s loop is raced against the signal rather than awaited
 * outright, so the block's deadline is not bounded by whenever the SDK's stream
 * happens to settle. The rejection itself can arrive up to
 * {@link abortExitGrace} later, plus the moment a kill takes: the already-wired
 * `abortController` (below) tells the SDK to stop, and the block then waits,
 * bounded, for the agent's process to exit (observed through the SDK's spawn
 * hook — the SDK's own stream can end first), so the session's transcript is
 * complete before anyone can resume it. A process still running at the bound
 * is sent `SIGKILL` and waited for. Off Windows both signals reach the
 * process's whole group, so a command the agent's process started (a `Bash`
 * tool command) ends with the abort too; one that moved itself into a group of
 * its own is outside that reach. On Windows the signals reach the agent's
 * process alone, and its commands can outlive the abort.
 *
 * See {@link ClaudeCodeAgentOptions.detached} for the background-work mode.
 */
/**
 * The version gate's test seam, keyed by a symbol no public entry exports.
 *
 * It is deliberately not a field on {@link ClaudeCodeAgentOptions}. A host able
 * to substitute its own version reader could answer with a tested version and
 * run an untested wire, which would make the refusal a claim rather than a
 * guarantee. The specs import this symbol from the module directly; a consumer
 * of the package cannot name it, so the only reachable behaviour is the real
 * gate. A host's own check passes a reader to `checkClaudeCodeReadiness`.
 */
export const INTERNAL_CLAUDE_CODE_SDK_VERSION_READER = Symbol("claude-code.internal.readInstalledSdkVersion");

/** The shape the specs pass through the symbol above. */
interface InternalTestSeams {
  [INTERNAL_CLAUDE_CODE_SDK_VERSION_READER]?: InstalledSdkVersionReader;
}

export function claudeCodeAgent(options: ClaudeCodeAgentOptions = {}) {
  // Refused when the block is built: an SDK outside the tested range would
  // run an untested wire and show it as malformed items.
  assertTestedSdkVersion(TESTED_CLAUDE_CODE_SDK, (options as InternalTestSeams)[INTERNAL_CLAUDE_CODE_SDK_VERSION_READER] ?? readInstalledClaudeCodeSdkVersion);
  const {
    resolveClaudeAgent = defaultResolveClaudeCodeAgent,
    sessionProvider = createClaudeCodeSessionProvider(),
    prompt: pickPrompt,
    model,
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
    defaultAuth,
    sandbox,
    mcpTools,
    uses,
    onErrored,
    name = "claude-code-agent",
  } = options;
  const runSettings: Record<string, unknown> = { disableAllHooks: true, ...settings };

  // **Two owners of one decision, refused where a host can still act on it.**
  //
  // In-session this block resumes from its own conversation state and writes
  // the new id back to it. A `resume` resolver beside that is a second answer
  // to "which session", and an `onSession` hook is a second writer of the id —
  // in both cases which one wins depends on the order two lines happen to run
  // in, which is not a thing a host can reason about or a test can pin.
  //
  // At construction rather than at run time, and not silently ignored: a host
  // that asked for a resume and quietly did not get one finds out when a run
  // starts over in a tree it has never seen.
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

  // Declares `stopsOnAbort` (core's harness contract, FIX-2312): when its
  // abort signal fires, the block returns only after its agent process has
  // exited (killed past `abortExitGrace`), so a host may stop this run and
  // start the next in its checkout.
  return Object.assign(handler({
    name,
    description:
      "Run the Claude Code Agent SDK in-process, translating its streamed messages into FSD items.",
    // The contract's own schema, not a local copy of it. The type-level
    // conformance assertion cannot catch input drift — parameter bivariance
    // accepts a block whose input carries extra required fields — so a
    // hand-rolled duplicate here would sit exactly in that blind spot and stay
    // silent if the contract's input ever grows.
    inputSchema: harnessRunInputSchema,
    outputSchema: claudeCodeAgentHandleSchema,
    // Decided HERE rather than at run time, and that is forced: `defineFlow`
    // inspects this static definition (`assertDispatchEntrySupported`) and
    // rejects the dispatch before any `execute` callback receives a context.
    ...(detached ? {} : { sessionStateSchema: claudeCodeSessionStateSchema }),
    // Also static, and for a related reason: `defineFlow` collects declared
    // resources off block definitions at build time. A collection nobody
    // declared is not registered on the flow, so `findResourceConfig` misses and
    // the read route answers 404 — at read time, on a build that succeeded.
    ...(recordWork || recordPullRequests
      ? {
          resources: {
            ...(recordWork ? claudeCodeWorkRecorderResources : {}),
            ...(recordPullRequests ? { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection } : {}),
          },
        }
      : {}),
    ...(uses !== undefined ? { uses } : {}),
    ...(onErrored !== undefined ? { onErrored } : {}),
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

      // With conversation state off, the provider is NOT CONSULTED AT ALL —
      // not merely handed an empty key. Resolving anyway is the hole that
      // hides: a provider whose `resolve("")` returns a saved session would
      // become the SDK's `resume` below, so the run would resume a prior
      // conversation while every declared-schema assertion still passed. The
      // shipped default provider returns nothing for an empty key, which is
      // exactly why nothing would have caught it.
      //
      // Resolve, but intentionally do NOT release per run: the session must
      // survive across requests for resume-by-id to work, so its lifecycle is
      // the host's (cache TTL/eviction or session end), not this block's. The
      // default provider's `release` is a no-op for exactly this reason.
      let session: ClaudeCodeSession = { sdkSessionId: null };
      if (!detached) {
        const priorSessionId = ctx.session.state[CLAUDE_CODE_SESSION_ID_KEY];
        session = await sessionProvider.resolve(
          typeof priorSessionId === "string" ? priorSessionId : "",
        );
      }

      // **No resolver on this block is told the prompt.**
      //
      // It used to be handed to all three, and the reasoning was about keeping
      // them consistent with each other — `cwd` saw what the caller sent while
      // `sandbox` saw what the run runs, so coordinated paths derived from the
      // two could confine a run to a directory it was never given. Consistency
      // was the wrong fix for that: the prompt is the one value a caller or a
      // tool-using model controls, and every one of these three decides where a
      // run writes, what fences it, or which conversation it continues. Handing
      // it to them at all is the BP-031 defect the resolver exists to prevent.
      //
      // So it is not passed. A host cannot derive a directory or a session from
      // the caller's text, because it does not have the caller's text.

      // Resolved ONCE per invocation, before the query and before the recorder
      // is opened, so the directory the SDK is handed and the directory the
      // record is keyed against cannot be two different answers from one
      // resolver.
      const workingDirectory = normalizeWorkingDirectory(
        resolveCwd === undefined ? undefined : await resolveCwd(ctx),
      );

      // Resolved beside the working directory, from the same input, and for
      // the same reason: the paths that confine a run are the paths it works
      // in, and a sandbox resolved at build time cannot name them.
      // **Which conversation this run continues, on the background path only.**
      //
      // Resolved beside the working directory because the two are one
      // instruction — continue THIS run in THIS checkout — and a host that
      // resolved them at different moments could hand the SDK a session that
      // belongs to a different tree.
      //
      // Both spellings of "start fresh" collapse to `undefined` here rather
      // than at the spread below, so there is one place the distinction is
      // made: `null` is what a host's state carries before any run has named a
      // session, `""` is what an over-eager `?? ""` produces, and an empty
      // `resume` key is a value the SDK is entitled to interpret.
      const resumeSessionId =
        detached && resolveResume !== undefined
          ? ((await resolveResume(ctx)) ?? "")
          : "";

      const runModel = (typeof model === "function" ? await model(ctx) : model) || undefined;
      // FIX-2900, FIX-2997: once per run, beside the directory and the session it continues.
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

      // Set once the host held a call for a person's answer. The turn then stops
      // for that wait, by the SDK's interrupt or the host's own stop, and a stop
      // that lands after it is the wait, not a failure: no error item for it.
      let heldACall = false;
      let queryOptions: ClaudeCodeQueryOptions = {
        model: runModel,
        // The one place the default is decided, so every path that reaches the
        // SDK (in-session, detached, resumed, through a capability) gets it.
        // Left absent, the SDK sends an EMPTY custom prompt rather than Claude
        // Code's own, so the run would not start the way the CLI starts it.
        // `undefined` only: `""` is a host asking for that blank start.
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
        // Spread conditionally rather than passed as `undefined`. For
        // `settingSources` the two are different instructions — absent means
        // "load all of them", `[]` means "load none" — and the same care costs
        // nothing for the others.
        ...(settingSources !== undefined ? { settingSources } : {}),
        settings: runSettings,
        // `FSD_CLAUDE_CODE_AUTH` may hold the key back so a sign-in is used.
        env: await applyClaudeCodeAuthPreference(env ?? harnessEnv({ pass: CLAUDE_CODE_PASS }), defaultAuth === undefined ? {} : { defaultPreference: defaultAuth }),
        ...(sandboxSettings !== undefined ? { sandbox: sandboxSettings } : {}),
        // In-session, from the block's own conversation state; detached, from
        // the host's resolver. Never both — construction refused that pairing
        // above, so exactly one of these two is ever a non-empty string.
        ...(session.sdkSessionId ? { resume: session.sdkSessionId } : {}),
        ...(resumeSessionId ? { resume: resumeSessionId } : {}),
        // Not on a read-only run: nothing there needs approving, and it is offered no tool that would.
        ...(onToolApproval && !readOnly
          ? { canUseTool: buildCanUseTool(onToolApproval, ctx, () => (heldACall = true)) }
          : {}),
      };

      const translateState = createTranslateState({
        partialMessages: includePartialMessages,
        // Only this seam can hand the SDK an input other than the one the
        // `tool_use` block showed, so it is the only reason a call-time value
        // might not be what actually executed.
        inputsMayBeRevised: onToolApproval !== undefined,
      });
      const emitState = createEmitState();
      const recorder = recordWork ? openWorkRecorder(ctx, workingDirectory) : null;

      let resultSubtype: ClaudeCodeResultSubtype | null = null;
      // Tracked beside the subtype, not derived from it: `resultSubtype` is
      // `null` both when no terminal result arrived and when one arrived
      // carrying a subtype this package does not recognize. Only this flag
      // tells those apart, and `outcome` depends on the difference.
      let terminalResultArrived = false;
      // The result's `is_error` flag, read beside the subtype: a `success` can
      // still be a failed turn.
      let resultIsError = false;
      let finalMessage: string | null = null;
      let newSessionId: string | null = session.sdkSessionId;
      /**
       * The last id handed to `onSession`, so the hook fires on a CHANGE rather
       * than on every message that carries one.
       *
       * **Starts empty even when we were told to resume an id, deliberately.**
       * Seeding it with the requested id would suppress the hook on exactly the
       * run that resumed successfully — and what the hook reports is not "an id
       * exists" but "the vendor CONFIRMED this run is in this session", which is
       * a different fact from the one the host sent and the only one worth
       * persisting. A host whose durable record is cleared per attempt (the
       * shape a manager has, so a refused resume self-heals) would otherwise
       * record nothing for a run that continued perfectly.
       */
      let announcedSessionId: string | null = null;
      let usage: ClaudeCodeAgentHandle["usage"] = null;
      let spentTokens: ClaudeCodeAgentHandle["usage"] = null;
      let costUsd: number | null = null;
      // The loop's currently-awaited item write, if any — tracked so the
      // abort branch can wait for OUR OWN write to settle (never the vendor
      // stream) before it finalizes `emitState`. See the abort branch below.
      // A ref object rather than a bare `let`: TS over-narrows a `let`
      // reassigned inside the `loop` closure to `null` at the sibling
      // `catch` read site (treating the IIFE's last assignment as settled
      // there, even on the rejection path that skips it) — `.current` on an
      // object isn't tracked that way.
      const inFlightRef: { current: Promise<unknown> | null } = { current: null };
      // The account the run is signed in as, asked of the running query once,
      // at its first usage event, so its windows are bound to it.
      let runAccount: Promise<string | null | undefined> | undefined;
      // How the run is paid for, asked of the running query as it starts and
      // read, without waiting, when the run reports its spend (FIX-2145).
      // `undefined` until the query has started: a run that never started
      // spent nothing and reports nothing.
      let runBilling: { value: HarnessBilling | null } | undefined;
      // What the run has spent so far, reported as it goes (FIX-2288), under
      // one id for the run: its model as Claude Code's init message names it,
      // and each model message's usage, kept once per message id (the SDK
      // repeats it on every assistant message a parallel tool call splits one
      // into). The result's whole-query count replaces the sum at the end.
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
        });
      };

      // The vendor loop, hoisted so the abort branch can wait on it (bounded)
      // after the race below has been lost to the signal.
      let loop: Promise<void> | undefined;

      // Recorder shutdown is STRUCTURAL, not per-path. It used to be written out
      // on the success path and again on the throw path, which made it one more
      // step that anything running before it could skip — and three separate
      // review findings were exactly that: a throwing report hook, an
      // unanswered plan create, and `finalizeOpenItems` rejecting while
      // persisting an incomplete item. Each was a different upstream step
      // preventing the same shutdown from running.
      //
      // One `finally` retires the whole class. It runs on the success path, the
      // SDK-throw path, an abort, and a throw from anything between the loop and
      // the return — and it cannot drift out of sync with a sibling copy,
      // because there isn't one.
      try {
        // Resolved once per run, as late as possible, and raced against the
        // run's signal: an abort stops waiting on a stalled connect, and what
        // the resolver answers after that is closed when it arrives.
        // A read-only run relays no MCP tools: nothing is resolved, so nothing is connected.
        handedTools = readOnly
          ? undefined
          : typeof mcpTools === "function"
            ? await resolveMcpTools(mcpTools, ctx)
            : mcpTools;
        if (handedTools !== undefined) {
          Object.assign(queryOptions, mcpQueryOptions(handedTools, runSettings));
          // With `mcpTools` set, the relayed tools are allowed without asking.
          queryOptions.allowedTools = [
            ...new Set([...(queryOptions.allowedTools ?? []), ...relayedToolNames(handedTools)]),
          ];
          handedServers = new Set(Object.keys(handedTools));
        }
        // The level's limits, over everything the block built (`./access`).
        queryOptions = claudeCodeAccessOptions(level, queryOptions, workingDirectory, () => mcpQueryOptions({}, runSettings));
        try {
          // The loop runs as its own promise so it can be RACED against the
          // block's own signal (FIX-1301) rather than awaited outright — the
          // vendor's stream may not close promptly on abort (LAB-153's POC
          // found the same shape in the Codex CLI), so waiting on it directly
          // would bound the deadline by the vendor instead of by the caller.
          //
          // `ctx.signal.aborted` flips synchronously the instant `abort()` is
          // called — before any microtask runs — so it's already true by the
          // time the `catch` block below runs `finalizeOpenItems`/
          // `recorder.stop()`, with no ordering to reason about. Every
          // iteration checks it before touching
          // `emitState`/`translateState`/`recorder`: those are state the
          // abort branch is about to finalize and tear down, and a vendor
          // stream that keeps yielding buffered messages after the kill would
          // otherwise write into it concurrently — orphaned items with no
          // terminal `item.done`, or a recorder observation landing after
          // `stop()` and never flushed.
          loop = (async () => {
            // Starting Claude Code can take a while on a busy host and the SDK
            // says nothing until it is up, so the person is told it is starting.
            // This covers the gap before `query()` only: the MCP tools set up above
            // run before it. A status records no work, so the recorder is not
            // handed it. The first output from Claude Code clears it.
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
            // One `accountInfo()` answers both how the run is billed and, for
            // usage windows, whose account it is. A failed lookup is asked
            // again on the next window, never read as a different account,
            // and whichever lookup answers first says how the run is billed.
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
              // Capture the SDK session id from any message that carries it (the
              // `system` init message does, well before the terminal result), so an
              // aborted or failed run is still resumable.
              const sid = (message as { session_id?: string }).session_id;
              if (typeof sid === "string" && sid !== "") {
                newSessionId = sid;
                // The plan is the conversation's: key it under the session the
                // SDK confirmed, so the next turn of it updates the same plan.
                // A no-op after the first message names it.
                recorder?.bindConversation(sid);
              }

              // **Tell the host, before this message is translated or the next
              // one is read.**
              //
              // Everything below can throw and the whole loop can be cut off by
              // an abort — which is precisely the run whose id a host most needs,
              // because a killed run returns no handle to read it off. So the
              // hook fires at the first point the id is known and before anything
              // that could prevent it.
              //
              // Guarded on CHANGE rather than on presence: every message carries
              // the session id, and the host's write is durable, so firing per
              // message would put one write per streamed token on the hot path.
              //
              // **Deliberately ABOVE the abort guard below** (LAB-154 × FIX-1301).
              // Capture, announce, THEN bail. The guard exists to stop a buffered
              // post-abort message writing into item/record state the abort branch
              // has torn down; naming the session is the one thing that still has
              // to happen on that path, because a killed run returns no handle and
              // this hook is the only way its id reaches the host. Moving this
              // below the guard compiles, reads clean, and silently kills the case
              // the hook exists for — see the already-fired-signal test in
              // `agent.spec.ts`.
              //
              // Tracked in `inFlightRef` like the item writes for the same reason
              // they are: the loop is ABANDONED on abort, not cancelled, so an
              // untracked hook can land a durable session-id write after the abort
              // branch has finalized. For a manager whose next attempt resumes
              // from that row, a late write is worse than a lost one — it
              // re-persists an id from a run that has already ended. (Which is
              // also why this is not a bare `void onSession(...)`.)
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

              // **A usage window, handed to the host and never failing the run.**
              // Tracked like `onSession`, so it can't land after the run ends.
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
                      console.warn(`[claude-code] recording a usage window failed: ${error instanceof Error ? error.message : String(error)}`);
                    });
                  try {
                    await inFlightRef.current;
                  } finally {
                    inFlightRef.current = null;
                  }
                  if (ctx.signal.aborted) return;
                }
              }

              // **What the run has spent so far** (FIX-2288): its model as the
              // init message names it, before any token, then each model
              // message's usage as it lands.
              if (message.type === "system" && message.subtype === "init") {
                if (typeof message.model === "string" && message.model !== "") spendModel = message.model;
                reportSpend();
              } else if (message.type === "assistant" && message.message?.usage != null) {
                const u = message.message.usage;
                const tokens = {
                  inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
                  outputTokens: u.output_tokens ?? 0,
                };
                const id = message.message.id ?? `unnamed-${unnamedMessages++}`;
                const was = usageByMessage.get(id);
                usageByMessage.set(id, tokens);
                if (was === undefined || was.inputTokens !== tokens.inputTokens || was.outputTokens !== tokens.outputTokens) reportSpend();
              }

              // **Exactly the handed servers.** The init message lists every MCP
              // server the run connected to; one this block didn't hand it came
              // from somewhere the strict flags were meant to keep out.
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

              // **Activity reads the whole message, in either streaming mode.**
              // With partial messages on, the translator hands text on only as
              // deltas, and it turns a sub-agent launch into a container rather
              // than a tool call, so neither would reach the hook from its events.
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
              // DELIVERY IS STRUCTURAL, like shutdown. Translation consumed this
              // whole message and cleared its correlation maps for every call in
              // it, so the events are now the only remaining record of what those
              // calls did. Interleaving delivery with the emission `await` below
              // made every event after the first one conditional on item
              // persistence succeeding: one rejection and the rest were lost with
              // nothing left to reconstruct them from — a settled `TaskCreate`
              // would vanish from `observed-plan` AND `observed-gaps`, because the
              // end-of-run drain finds no open create either.
              //
              // `observe` is synchronous and never throws, so handing it the whole
              // batch first closes the window rather than guarding it. No `await`
              // separates the `ctx.signal.aborted` check above from this line, so
              // nothing can flip it in between.
              for (const event of events) recorder?.observe(event);
              // What the run spent, taken from its result before any event is
              // written: a failed write below must not lose known spend (FIX-2145).
              for (const event of events) {
                if (event.kind !== "result") continue;
                if (event.spentTokens !== null) spentTokens = event.spentTokens;
                if (event.costUsd !== null) costUsd = event.costUsd;
                // The whole query's count replaces the running sum (FIX-2288).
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
              // Partials path: the whole `assistant` message is the turn's close
              // boundary. translate skips its text/thinking (already streamed), so
              // close the open streaming items here before the next turn's deltas.
              if (includePartialMessages && message.type === "assistant") {
                inFlightRef.current = closeStreamingItems(ctx, emitState, name);
                try {
                  await inFlightRef.current;
                } finally {
                  inFlightRef.current = null;
                }
                if (ctx.signal.aborted) return;
              }
            }
          })();
          // If the signal below wins the race, `loop` is abandoned rather than
          // cancelled — it may still be running against the vendor's stream
          // (see the docblock above). The abort branch waits for it only up to
          // `abortExitGrace.ms`, so a rejection from it can still land with
          // nobody racing it, and must never become an unhandled rejection.
          loop.catch(() => {});
          const abortRace = rejectOnAbort(ctx.signal);
          try {
            await Promise.race([loop, abortRace.promise]);
          } finally {
            abortRace.stop();
          }
        } catch (err) {
          // Which racer won decides this branch — `ctx.signal.aborted`,
          // never the caught error's shape. A caller can supply any signal
          // (the conductor's is `AbortSignal.timeout(...)`, whose reason is
          // a `TimeoutError` DOMException; a lease-loss cancel uses a plain
          // `Error`), and `isAbortLike` only recognizes an `AbortError`
          // name/code — so gating on it here missed every other reason
          // shape despite OUR signal having fired and won the race.
          const abortedByOurSignal = ctx.signal.aborted;
          if (abortedByOurSignal && loop !== undefined) {
            // Bounded wait for the process to exit — see `abortExitGrace`. The
            // loop first: once it settles the SDK has spawned if it ever will,
            // so `exited()` is read after it rather than before.
            const deadline = Date.now() + abortExitGrace.ms;
            await settledWithin(loop, deadline - Date.now());
            const exited = agentProcess.exited();
            if (exited !== null) await settledWithin(exited, deadline - Date.now());
            // Past the grace, the process is killed and waited for, so the
            // block never returns while its process still runs (FIX-2312:
            // `stopsOnAbort` promises a host the checkout is free).
            await agentProcess.kill();
          }
          if (abortedByOurSignal && inFlightRef.current) {
            // The abandoned loop can still be mid-`await` on its own
            // `emitTranslatedEvent`/`closeStreamingItems` call when the race
            // above is lost. Waiting for THAT write — never the vendor
            // stream itself — keeps FIX-1301's deadline bound intact while
            // still letting `finalizeOpenItems` below run only once nothing
            // is left writing into `emitState` concurrently with it.
            await inFlightRef.current.catch(() => {});
          }
          await finalizeOpenItems(ctx, emitState, name);
          // Persist the session id even on failure so the next request can resume
          // the conversation the SDK actually created. This is what keeps a
          // session id observed just before an abort (FIX-1301) resumable.
          if (!detached && newSessionId !== null) {
            await ctx.session.patchState(
              CLAUDE_CODE_SESSION_ID_KEY,
              () => newSessionId,
            );
          }
          if (abortedByOurSignal) {
            // A stop, never `ClaudeCodeAgentRunError`: abort-like to core's
            // reader whatever the signal's reason (a deadline's
            // `TimeoutError`, a plain `Error` for a steer), with the reason on
            // it for a caller that wants to know why, and the session to
            // resume. `err` itself may not be this reason (the loop could have
            // already thrown something else in the same tick our signal
            // fired), so read it from the signal directly.
            const reason =
              ctx.signal.reason ?? new DOMException("This operation was aborted.", "AbortError");
            const stopped = new ClaudeCodeAgentAbortedError(newSessionId, ctx.signal.reason);
            // A turn stopped for a held call has its "Waiting on approval"
            // status already; the stop is that wait, so it shows no error.
            if (heldACall) throw stopped;
            await emitTranslatedEvent(
              {
                kind: "error",
                message: reason instanceof Error ? reason.message : String(reason),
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
          // The one failure a host has to tell from every other: the
          // conversation this run asked to continue is unknown to Claude Code.
          // Classified here, in core's vocabulary, so a host never reads the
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

        // Prefer the coalesced/whole assistant text the emitter tracked; fall
        // back to the SDK result's text.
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
          // The SDK reports its own total, so the basis is `reported` whenever
          // there is one at all — this path never derives a number.
          cost: costUsd === null ? null : { usd: costUsd, basis: "reported" },
          resultSubtype,
          toolsObserved: emitState.toolsObserved,
        };

        // Skipped wholesale when conversation state is off — a value written
        // under an undeclared key is a silent corruption. The handle is still
        // RETURNED; that is this block's output, not persisted state.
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
        // What the run spent, into the request, however it ended (FIX-2145):
        // whatever Claude Code had reported by now, replacing the run's
        // earlier reports (FIX-2288). A run stopped before any usage reports
        // one run with nothing counted.
        reportSpend();
        // The last recording window, and anything still in flight. A clean run
        // can still end with a plan create unanswered (`error_max_turns` ends
        // the stream mid-exchange), so this is not a failure-path concern.
        //
        // Wrapped, because a throw HERE would replace the run's real outcome
        // with a bookkeeping error — the precise inversion this feature exists
        // to prevent, and the one place where "watching the work must never
        // break the work" would be violated by the code that enforces it.
        // Neither call is expected to throw; both are proved not to.
        try {
          for (const event of drainUnsettledObservations(translateState)) {
            recorder?.observe(event);
          }
          await recorder?.stop();
        } catch {
          // Deliberately empty: see above.
        }
        await closeMcpTools(handedTools);
      }
    },
  }), { stopsOnAbort: true as const, accepts: CLAUDE_CODE_ACCEPTS, enforcesAccess: CLAUDE_CODE_ACCESS });
}

/**
 * Call a `mcpTools` resolver, racing it against the run's signal. When the
 * signal wins, the run stops waiting and throws the signal's reason, and what
 * the resolver answers later is closed then, so a connection it was still
 * opening isn't left open.
 */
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

// FIX-2145.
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

async function resolveMcpTools(
  resolve: (ctx: HarnessCallbackContext) => ClaudeCodeMcpTools | Promise<ClaudeCodeMcpTools>,
  ctx: HarnessCallbackContext,
): Promise<ClaudeCodeMcpTools> {
  const pending = Promise.resolve().then(() => resolve(ctx));
  const abortRace = rejectOnAbort(ctx.signal);
  try {
    return await Promise.race([pending, abortRace.promise]);
  } catch (err) {
    if (ctx.signal.aborted) void pending.then(closeMcpTools, () => {});
    throw err;
  } finally {
    abortRace.stop();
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
 *
 * `strictMcpConfig` keeps out `.mcp.json`, settings-file and plugin servers;
 * it does not keep out the signed-in account's claude.ai connectors, which
 * `disableClaudeAiConnectors` does, read from the run's settings. That switch
 * is merged into the host's own `settings`, last, so no host value turns the
 * connectors back on.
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
 * `canUseTool` callback. The SDK invokes `canUseTool(toolName, input, extra)`
 * where `extra = { signal, suggestions }`; the `extra.signal` is forwarded to
 * the approval request so a host UI can cancel a pending prompt. Each decision
 * is recorded as a DURABLE, non-colliding status item (auditable: it replays on
 * history reload, and a per-decision sequence number defeats `ctx.emit.status`'s
 * same-string dedupe so repeated approvals of one tool aren't swallowed). A deny
 * continues the run (the SDK surfaces the denial to the model). A held call is
 * recorded as waiting on a person, and stops the turn (`interrupt`) unrun.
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
