/**
 * Type contracts for `@flow-state-dev/codex`.
 *
 * Three groups live here:
 *
 * - The **handle** this package returns — the framework's neutral
 *   {@link HarnessRunHandle} plus the two things only Codex reports (its full
 *   usage breakdown, and the message of a turn the model failed).
 * - A **local declaration of the SDK's wire** — the `ThreadEvent` union and the
 *   `ThreadItem` kinds `codex exec --experimental-json` emits. Declared here
 *   rather than imported so this package never type-depends on the optional
 *   peer, exactly as `claude-code/sdk/types.ts` does for the Agent SDK. The
 *   declarations mirror `@openai/codex-sdk` {@link TESTED_CODEX_SDK}; the
 *   version gate is what keeps them true (see `./codex-client`).
 * - The **seam types** the block calls the SDK through, so a scripted client
 *   satisfies them in tests with no subprocess.
 *
 * Nothing Codex-specific leaves this package: the manager reads the neutral
 * fields (tenet 4).
 */
import { z } from "zod";
import { harnessRunHandleSchema } from "@flow-state-dev/core/harness";
import type { TestedSdk } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { HarnessRunHandle } from "@flow-state-dev/core/harness";

// LAB-152.
/**
 * This harness's `<package>/<door>` name — the convention every writer of a
 * harness handle's `source` owes. The suffix names the door we drive
 * Codex through, and this package has exactly one: OpenAI's own SDK.
 */
export const CODEX_SOURCE = "codex/sdk" as const;

/**
 * The `@openai/codex-sdk` this package is tested against: its `peerDependencies`
 * range, one version wide. Its wire can change in any release, so a new
 * version is a tested bump of ours. `codexAgent` refuses to build against
 * another, and the readiness check says so first (core's SDK gate).
 */
export const TESTED_CODEX_SDK: TestedSdk = { harness: "Codex", sdk: "@openai/codex-sdk", range: "0.180.0" };

/**
 * Codex's full token breakdown for a turn.
 *
 * The neutral handle carries only `inputTokens`/`outputTokens`, which is what
 * every harness can fill honestly. The rest rides here so a consumer that wants
 * to price a run differently — or read what the cache actually saved — has the
 * raw numbers rather than our derivation of them.
 *
 * `reasoningOutputTokens` is a SUBSET of `outputTokens`, as OpenAI's usage
 * reports it. Adding the two would double-count the reasoning.
 */
export interface CodexRunUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

// LAB-152.
/**
 * Handle for a single Codex run.
 *
 * The neutral harness handle plus Codex's own extras. `status` never reaches
 * `"dispatched"`/`"running"`: this door observes its run to completion or
 * throws, so a returned handle is always terminal.
 *
 * `outcome` is `"finished"` on a completed turn and `"failed"` on a failed one.
 * Codex reports no turn or budget cap, so `"stopped-at-limit"` is never
 * produced here — a run stopped by the CALLER's deadline is a throw, not a
 * handle (the harness abort contract).
 */
export interface CodexAgentHandle extends HarnessRunHandle {
  source: typeof CODEX_SOURCE;
  status: "completed" | "errored";
  /** Codex's own usage breakdown, or `null` when no `turn.completed` arrived. */
  codexUsage: CodexRunUsage | null;
  /** The message from a `turn.failed` event, or `null` when the turn did not fail. */
  failureMessage: string | null;
}

/**
 * Runtime validator for {@link CodexAgentHandle}.
 *
 * The extension's own two fields are required: a handle without them is
 * refused, never filled in.
 */
export const codexAgentHandleSchema = harnessRunHandleSchema.extend({
  source: z.literal(CODEX_SOURCE),
  status: z.enum(["completed", "errored"]),
  codexUsage: z
    .object({
      inputTokens: z.number(),
      cachedInputTokens: z.number(),
      cacheWriteInputTokens: z.number(),
      outputTokens: z.number(),
      reasoningOutputTokens: z.number(),
    })
    .nullable(),
  failureMessage: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// The SDK's wire, declared locally
// ---------------------------------------------------------------------------

/** A file the run's patch touched, and how. */
export interface CodexFileUpdateChange {
  path: string;
  kind: "add" | "delete" | "update";
}

/**
 * One item in a Codex thread.
 *
 * Eight kinds on the tested wire. Every field this package READS is optional
 * or guarded at the point of use even inside a kind we recognise: the version
 * gate holds the boundary, but a vendor moving a field WITHIN an event it still
 * calls `item.completed` would otherwise crash translation on a wire the gate
 * had already approved.
 */
export type CodexThreadItem =
  | { id: string; type: "agent_message"; text: string }
  | { id: string; type: "reasoning"; text: string }
  | {
      id: string;
      type: "command_execution";
      command: string;
      aggregated_output: string;
      exit_code?: number;
      status: "in_progress" | "completed" | "failed";
    }
  | {
      id: string;
      type: "file_change";
      changes: CodexFileUpdateChange[];
      status: "completed" | "failed";
    }
  | {
      id: string;
      type: "mcp_tool_call";
      server: string;
      tool: string;
      arguments: unknown;
      result?: unknown;
      error?: { message: string };
      status: "in_progress" | "completed" | "failed";
    }
  | { id: string; type: "web_search"; query: string }
  | { id: string; type: "todo_list"; items: Array<{ text: string; completed: boolean }> }
  | { id: string; type: "error"; message: string }
  // Anything the tested wire gains that this package does not know. Kept in the
  // union so translation has a branch to fall into rather than a cast: the
  // wire is experimental and drifts.
  | { id: string; type: string };

/** Codex's per-turn token report, in the wire's own snake_case spelling. */
export interface CodexWireUsage {
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
}

/** A top-level JSONL event from `codex exec --experimental-json`. */
export type CodexThreadEvent =
  | { type: "thread.started"; thread_id: string }
  | { type: "turn.started" }
  | { type: "turn.completed"; usage: CodexWireUsage }
  | { type: "turn.failed"; error: { message: string } }
  | { type: "item.started"; item: CodexThreadItem }
  | { type: "item.updated"; item: CodexThreadItem }
  | { type: "item.completed"; item: CodexThreadItem }
  | { type: "error"; message: string }
  // Same reason as the item union's open branch.
  | { type: string };

// ---------------------------------------------------------------------------
// Forwarded option groups
// ---------------------------------------------------------------------------

// BP-031.
/** How hard a Codex run thinks, as the SDK names the levels. */
export type CodexEffort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent";

/**
 * The SDK's `ThreadOptions`, forwarded verbatim and typed locally.
 *
 * `workingDirectory` is deliberately ABSENT: the `cwd` resolver owns it, and
 * passing one here is refused when the block is built rather than merged
 * (one owner). The refusal is a runtime check, because a caller
 * spreading an untyped bag would otherwise slip past the type.
 */
export interface CodexThreadOptions {
  model?: string;
  threadSource?: string;
  sandboxMode?: "read-only" | "workspace-write" | "danger-full-access";
  skipGitRepoCheck?: boolean;
  modelReasoningEffort?: CodexEffort;
  networkAccessEnabled?: boolean;
  webSearchMode?: "disabled" | "cached" | "live";
  webSearchEnabled?: boolean;
  approvalPolicy?: "never" | "on-request" | "on-failure" | "untrusted";
  additionalDirectories?: string[];
}

/**
 * The SDK's `CodexOptions`, forwarded verbatim to the client constructor.
 *
 * Leave `env` unset and the CLI process inherits the server's **entire**
 * `process.env`, every secret in it included but the keys for direct model
 * calls (core's `DIRECT_API_KEY_NAMES`), which no value here hands over. Setting it REPLACES that
 * environment rather than adding to it — the SDK's own rule. To pass only
 * named variables, use `harnessEnv` from `@flow-state-dev/core/harness`, exactly as
 * for the Claude Code adapter's `env`.
 */
export interface CodexClientOptions {
  codexPathOverride?: string;
  baseUrl?: string;
  apiKey?: string;
  config?: Record<string, unknown>;
  configOverrides?: string[];
  env?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// The resolver seam
// ---------------------------------------------------------------------------

/**
 * A turn's input, as the SDK's `Input` takes it: the prompt alone, or the
 * prompt and the paths of the turn's images.
 */
export type CodexTurnInput = string | Array<{ type: "text"; text: string } | { type: "local_image"; path: string }>;

/** The subset of the SDK's `Thread` this package drives. */
export interface CodexThreadLike {
  /** Populated once the first turn names the thread; `null` before that. */
  readonly id: string | null;
  runStreamed(
    input: CodexTurnInput,
    turnOptions?: { signal?: AbortSignal },
  ): Promise<{ events: AsyncIterable<CodexThreadEvent> }>;
}

/** The subset of the SDK's `Codex` client this package drives. */
export interface ResolvedCodexClient {
  startThread(options?: CodexThreadOptions & { workingDirectory?: string }): CodexThreadLike;
  resumeThread(
    id: string,
    options?: CodexThreadOptions & { workingDirectory?: string },
  ): CodexThreadLike;
}

/** What one run asks of its client, laid over the client's own options. */
export type CodexRunClientOptions = Pick<CodexClientOptions, "config" | "configOverrides" | "env">;

/**
 * Host hook resolving the Codex client for a block invocation.
 *
 * Accepts the block context loosely so a fully parameterized `execute` context
 * passes without a cast — the same reason `ResolveClaudeCodeAgent` does.
 */
export type ResolveCodexClient = (
  ctx: BlockContext<any, any, any, any, any, any, any, any, any>,
  // FIX-2997.
  /**
   * What this run asks of the client, when it asks anything: its level's
   * config laid over the client's own (a contained run's /tmp exclusion), or
   * the run's own raw `--config` overrides added after the client's (the
   * block's `runConfig`, such as a permission profile; the hook `outsideText`
   * adds, with the address it calls in `env`). Hand it to
   * `createDefaultResolveCodexClient`: a client built any other way gets no
   * run. Absent, the client as it is.
   */
  overrides?: CodexRunClientOptions,
) => ResolvedCodexClient | Promise<ResolvedCodexClient>;

// ---------------------------------------------------------------------------
// The pure translation layer's output
// ---------------------------------------------------------------------------

/**
 * What `translate` turns one wire event into: a description of what to emit,
 * with no side effects and no vendor vocabulary past this point.
 *
 * `thread_started` is not an emission — it carries the id to the host's session
 * hook — but it rides the same union so the block's loop has one shape to walk.
 * `status` is the in-flight line; `notice` is a warning kept in the record.
 * `stream_error` is the stream's own `error` event: shown as the in-flight
 * line, and the run's failure only when no terminal turn event follows.
 */
export type CodexTranslatedEvent =
  | { kind: "thread_started"; threadId: string }
  | { kind: "message"; text: string }
  | { kind: "reasoning"; text: string }
  | { kind: "tool_call"; callId: string; name: string; arguments: string }
  | {
      kind: "tool_result";
      callId: string;
      name: string;
      arguments: string;
      output: unknown;
      isError: boolean;
    }
  | { kind: "status"; message: string }
  | { kind: "stream_error"; message: string }
  | { kind: "notice"; message: string }
  | { kind: "error"; message: string; code?: string; details?: Record<string, unknown> }
  | { kind: "turn_completed"; usage: CodexRunUsage | null }
  | { kind: "turn_failed"; message: string }
  | { kind: "plan_list"; items: Array<{ title: string | null; status: string | null }> };
