/**
 * Type contracts for the in-process Agent SDK path (`./sdk`).
 *
 * Holds the source-specific handle (`ClaudeCodeAgentHandle`) returned by the agent
 * block, a structural subset of the SDK's streamed message shape
 * (`ClaudeCodeSdkMessage`) so this package never type-depends on the optional SDK,
 * the pure translation layer's output union (`TranslatedEvent`), and the
 * option/resolution interfaces shared across the path.
 */
import { z } from "zod";
import type { ClaudeCodeSpawnOptions } from "./process-exit";
import type { BlockContext } from "@flow-state-dev/core/types";
import { harnessRunHandleSchema } from "@flow-state-dev/core/harness";
import type { HarnessRunHandle, HarnessRunOutcome } from "@flow-state-dev/core/harness";
import type { ObservedOutcome } from "@flow-state-dev/core/harness";
import type { ClaudeCodeFileOpKind, ObservedGapKind } from "./work-collections";

/** Terminal result subtype reported by the SDK's `result` message. */
export type ClaudeCodeResultSubtype =
  | "success"
  | "error_max_turns"
  | "error_max_budget_usd"
  | "error_during_execution"
  | "error_max_structured_output_retries";

/**
 * This door's `<package>/<door>` name, the convention every writer of a harness
 * handle's `source` follows.
 */
export const CLAUDE_CODE_SOURCE = "claude-code/sdk" as const;

/**
 * How the SDK's terminal subtype reads in the framework's neutral vocabulary,
 * so no reader downstream branches on an SDK enum. A turn or budget cap is
 * `stopped-at-limit`; every other non-success failed.
 *
 * **Whether a result ARRIVED is passed separately from the subtype**: an
 * unrecognized subtype normalizes to `null`, like no result at all, and
 * `outcome: null` is what a manager reads as "no terminal result arrived".
 * `isError` only changes a `success`.
 */
export function outcomeFromResultSubtype(
  subtype: ClaudeCodeResultSubtype | null,
  terminalResultArrived: boolean,
  isError = false,
): HarnessRunOutcome | null {
  if (!terminalResultArrived) return null;
  switch (subtype) {
    case "success":
      // `is_error` marks a turn that ended on an API error.
      return isError ? "failed" : "finished";
    case "error_max_turns":
    case "error_max_budget_usd":
      return "stopped-at-limit";
    // Includes `null`: an unrecognized subtype is not a success.
    default:
      return "failed";
  }
}

/**
 * Handle for a single in-process Agent SDK run: the neutral harness handle plus
 * Claude's extras. Usage and cost are `null` when the SDK omitted them, never
 * invented.
 */
export interface ClaudeCodeAgentHandle extends HarnessRunHandle {
  source: typeof CLAUDE_CODE_SOURCE;
  status: "running" | "completed" | "errored";
  /** The SDK's terminal `result.subtype`, or `null` if the run never produced one. */
  resultSubtype: ClaudeCodeResultSubtype | null;
  /** Distinct SDK tool names observed during the run, in first-seen order. */
  toolsObserved: string[];
}

/** Runtime validator for {@link ClaudeCodeAgentHandle}. */
export const claudeCodeAgentHandleSchema = harnessRunHandleSchema.extend({
  source: z.literal(CLAUDE_CODE_SOURCE),
  status: z.enum(["running", "completed", "errored"]),
  resultSubtype: z
    .enum([
      "success",
      "error_max_turns",
      "error_max_budget_usd",
      "error_during_execution",
      "error_max_structured_output_retries",
    ])
    .nullable(),
  toolsObserved: z.array(z.string()),
});

/**
 * Structural subset of the SDK's `SDKMessage` union — only the fields this
 * package reads. Declared locally so `./sdk` never statically imports the SDK's
 * types (the SDK is an optional peer dependency). Discriminated by `type`.
 */
export type ClaudeCodeSdkMessage =
  | {
      type: "system";
      subtype?: "init" | "compact_boundary" | string;
      session_id?: string;
      /** On `init`: every MCP server the run connected to, or tried to. */
      mcp_servers?: Array<{ name: string; status?: string }>;
      /** On `init`: the model the run uses, as Claude Code names it. */
      model?: string;
      /** On `init`: the skills the run can use, by name. */
      skills?: string[];
      /** On `api_retry`: the failed call's retry attempt, its limit and the wait before it. */
      attempt?: number;
      max_retries?: number;
      retry_delay_ms?: number;
      /** On `permission_denied`: the call Claude Code refused with no one to ask, and what decided it. */
      tool_name?: string;
      tool_use_id?: string;
      decision_reason_type?: string;
      decision_reason?: string;
      /** On `task_progress`: what a sub-agent is on. */
      description?: string;
      last_tool_name?: string;
      summary?: string;
    }
  | {
      type: "assistant";
      session_id?: string;
      /** The sub-agent container's tool-use id; `null`/absent at the top level. */
      parent_tool_use_id?: string | null;
      message?: {
        /** The model message's id, shared by the messages a parallel tool call splits it into. */
        id?: string;
        /** The model message's token usage, repeated on every assistant message that shares its `id`. */
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number | null;
          cache_creation_input_tokens?: number | null;
        } | null;
        content?: Array<
          | { type: "text"; text: string }
          | { type: "thinking"; thinking: string }
          | { type: "tool_use"; id: string; name: string; input?: unknown }
        >;
      };
    }
  | {
      type: "user";
      session_id?: string;
      parent_tool_use_id?: string | null;
      /**
       * The tool's structured Output (`filePath`, `task.id`, …), a MESSAGE-level
       * sibling of the content blocks, whose `content` is the prose shown to the
       * model. Untyped: its shape is the vendor's, so every read is a probe.
       */
      tool_use_result?: unknown;
      message?: {
        content?: Array<{
          type: "tool_result";
          tool_use_id: string;
          content?: unknown;
          is_error?: boolean;
        }>;
      };
    }
  | {
      type: "stream_event";
      session_id?: string;
      parent_tool_use_id?: string | null;
      event?: {
        type?: string;
        delta?: {
          type?: "text_delta" | "thinking_delta" | "input_json_delta" | string;
          /** Present on a `text_delta` (Anthropic raw-stream contract). */
          text?: string;
          /** Present on a `thinking_delta` — NOT `text`. */
          thinking?: string;
          /** Present on an `input_json_delta` (streamed tool arguments). */
          partial_json?: string;
        };
      };
    }
  | {
      /** Sent when the subscription's limits change; read by `onUsage` (`./usage`), never translated to an item. */
      type: "rate_limit_event";
      session_id?: string;
      rate_limit_info?: unknown;
    }
  | {
      type: "result";
      subtype?: ClaudeCodeResultSubtype | string;
      /** Present only on the `success` result variant. */
      result?: string;
      /** Present only on error-subtype results (replaces `result`). */
      errors?: string[];
      /** The failure flag; on `success` it marks a turn that ended on an API error. */
      is_error?: boolean;
      session_id?: string;
      /** `NonNullableUsage` carries `input_tokens`/`output_tokens` (+ cache). Main agent loop only. */
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number | null;
        cache_creation_input_tokens?: number | null;
      } | null;
      /** The whole query's tokens by model: sub-agents and auxiliary calls included. */
      modelUsage?: Record<
        string,
        { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }
      > | null;
      total_cost_usd?: number | null;
    };

/**
 * A normalized event produced by the pure translation layer. Each variant maps
 * to one or more canonical FSD item emissions in `emit.ts`. The union is the
 * stable contract between `translate.ts` (pure) and `emit.ts` (ctx-driven).
 */
export type TranslatedEvent =
  /** A streamed token of assistant text. `parentCallId` is the owning sub-agent, when set. */
  | { kind: "message_delta"; text: string; parentCallId?: string }
  /** A complete assistant message block (whole-message path). */
  | { kind: "message_complete"; text: string; parentCallId?: string }
  /** A streamed token of reasoning text. */
  | { kind: "reasoning_delta"; text: string; parentCallId?: string }
  /** A complete reasoning block (whole-message path). */
  | { kind: "reasoning_complete"; text: string; parentCallId?: string }
  /** The SDK requested a tool. `callId` correlates with the eventual result. */
  | { kind: "tool_call"; callId: string; name: string; arguments: string; parentCallId?: string }
  /** A tool finished. `callId` correlates with its opening `tool_call`. */
  | {
      kind: "tool_result";
      callId: string;
      output: unknown;
      isError: boolean;
      parentCallId?: string;
    }
  /**
   * Claude Code refused a call itself, with no person asked (its permission
   * mode or a rule). `by` says what decided, never "the user".
   */
  | { kind: "declined"; callId: string; name: string; by: string }
  /** A sub-agent (`Agent`/`Task`) spawned. `callId` is its tool_use id. */
  | { kind: "subagent_open"; callId: string; name: string }
  /** A sub-agent finished. `callId` matches its `subagent_open`. */
  | { kind: "subagent_close"; callId: string; output: unknown; isError: boolean }
  /**
   * The run's file tools touched a path. Emitted twice per mutation: when the
   * call is seen (`pending`) and when its result settles it.
   */
  | {
      kind: "file_op_observed";
      /** The tool call this belongs to: two calls can be open on one path. */
      callId: string;
      /** The path as the run addressed it AT CALL TIME; the recorder keys on it. */
      path: string;
      /**
       * The path the harness reported, when it differs as a raw string. Not a
       * second key: a divergence after canonicalization is recorded as a gap.
       */
      resolvedPath?: string;
      op: ClaudeCodeFileOpKind;
      outcome: ObservedOutcome;
    }
  /**
   * The run's own to-do list moved. `itemId` comes from the create result,
   * never call order. `status` rides a confirmed update only.
   */
  | {
      kind: "plan_item_observed";
      /** The tool call this belongs to. See `file_op_observed`'s `callId`. */
      callId: string;
      itemId: string;
      title?: string;
      status?: string;
      /** The status the harness says the item held BEFORE this move. Authoritative. */
      previousStatus?: string;
      outcome: ObservedOutcome;
    }
  /**
   * A mutation this package RECOGNISED and could not record. A tool never
   * claimed for recording produces none.
   */
  | {
      kind: "work_gap_observed";
      /** Which record this gap stands in for; stored AS `kind`. */
      subject: ObservedGapKind;
      reason: string;
      rawPath?: string;
    }
  /** A transient system/lifecycle notice (init, compaction). */
  | { kind: "status"; message: string }
  /** A terminal error outcome from the SDK result. */
  | { kind: "error"; message: string; code?: string }
  /** The SDK's terminal result, carrying session id, usage, and cost. */
  | {
      kind: "result";
      subtype: ClaudeCodeResultSubtype | null;
      /** The result's `is_error` flag; `false` when the SDK omitted it. */
      isError: boolean;
      finalMessage: string | null;
      sessionId: string | null;
      /** The main agent loop's tokens, cached input (read and written) counted as input. */
      usage: { inputTokens: number; outputTokens: number } | null;
      /** What the whole query spent, cached input included: `modelUsage` summed, else `usage`. */
      spentTokens: { inputTokens: number; outputTokens: number } | null;
      costUsd: number | null;
    };

/** What a {@link ResolveClaudeCodeAgent} returns: the SDK's `query` entry point. */
export interface ResolvedClaudeCodeAgent {
  query: ClaudeCodeQuery;
}

/**
 * The SDK `query()` function shape this package calls. Structural so a scripted
 * fake satisfies it in tests without importing the SDK. Returns an async
 * iterable of {@link ClaudeCodeSdkMessage}.
 */
export type ClaudeCodeQuery = (args: {
  prompt: string | AsyncIterable<unknown>;
  options?: ClaudeCodeQueryOptions;
}) => AsyncIterable<ClaudeCodeSdkMessage>;

/** Options forwarded to the SDK `query()` call. Loosely typed by design. */
export interface ClaudeCodeQueryOptions {
  model?: string;
  /** How hard the run thinks (see `ClaudeCodeAgentOptions.effort`); omitted, Claude Code's own. */
  effort?: ClaudeCodeEffort;
  systemPrompt?: ClaudeCodeSystemPrompt;
  /** The SDK's tool ceiling: only these built-in tools are offered. Set on a read-only run alone. */
  tools?: string[];
  allowedTools?: string[];
  disallowedTools?: string[];
  permissionMode?: string;
  canUseTool?: ClaudeCodeCanUseTool;
  agents?: unknown;
  maxTurns?: number;
  resume?: string;
  includePartialMessages?: boolean;
  /** The directory the run works in (see `ClaudeCodeAgentOptions.cwd`). */
  cwd?: string;
  /** Which filesystem settings the run loads; omitted loads all, `[]` none (see `ClaudeCodeAgentOptions.settingSources`). */
  settingSources?: ClaudeCodeSettingSource[];
  /** Environment variables for the run's own process. */
  env?: Record<string, string | undefined>;
  /** The SDK's sandbox settings, forwarded verbatim; untyped because the SDK is an optional peer. */
  sandbox?: unknown;
  /**
   * The SDK's programmatic hooks, by event: the block's own report of what the
   * run loaded, and a level's mapping (`claudeCodeAccessOptions`). Callbacks,
   * never a settings-file hook; they run with `disableAllHooks` on.
   */
  hooks?: Record<string, unknown[]>;
  /** MCP servers for the run, set only from `mcpTools` (each `{ type: "sdk", name, instance }`). */
  mcpServers?: Record<string, unknown>;
  /** Use only `mcpServers`: no `.mcp.json`, settings-file or plugin servers. */
  strictMcpConfig?: boolean;
  /** Settings above every loaded source: the host's, with `mcpTools`' connector switch merged in. */
  settings?: Record<string, unknown>;
  /** Forwarded to the SDK so an aborted `ctx.signal` stops the run. */
  abortController?: AbortController;
  /** The SDK's process-spawn hook, set so the block can wait for the process to exit on abort. */
  spawnClaudeCodeProcess?: (options: ClaudeCodeSpawnOptions) => unknown;
}

/**
 * The system prompt a run starts from, in the Agent SDK's own shapes.
 *
 * - a string replaces Claude Code's own prompt; `""` starts with none at all
 * - a string array is the same custom prompt, split into blocks
 * - `{ type: "preset", preset: "claude_code" }` is Claude Code's own prompt,
 *   the one the `claude` CLI uses; `append` adds text after it
 *
 * Declared here because the SDK is an optional peer; the preset stays open so
 * a field the SDK adds later passes through.
 */
export type ClaudeCodeSystemPrompt =
  | string
  | string[]
  | {
      type: "preset";
      preset: "claude_code";
      append?: string;
      [field: string]: unknown;
    };

/** An effort level Claude Code thinks at, as the SDK names them. */
export type ClaudeCodeEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** A filesystem settings source the run may load from. */
export type ClaudeCodeSettingSource = "user" | "project" | "local";

/** The SDK's `canUseTool` callback shape (HITL seam target). */
export type ClaudeCodeCanUseTool = (
  toolName: string,
  input: unknown,
  extra: { signal?: AbortSignal; suggestions?: unknown },
) => Promise<ClaudeCodeSdkToolDecision>;

/** A tool-approval decision in the SDK's `canUseTool` vocabulary. */
export type ClaudeCodeSdkToolDecision =
  | { behavior: "allow"; updatedInput: unknown }
  | { behavior: "deny"; message: string; interrupt?: boolean };

/** Host hook resolving the SDK `query` for a block invocation; takes the context loosely. */
export type ResolveClaudeCodeAgent = (
  ctx: BlockContext<any, any, any, any, any, any, any, any, any>,
) => ResolvedClaudeCodeAgent | Promise<ResolvedClaudeCodeAgent>;

/** An approval request handed to {@link ClaudeCodeAgentOptions.onToolApproval}. */
export interface ClaudeCodeToolApprovalRequest {
  toolName: string;
  input: unknown;
  /** The SDK's per-call abort signal, for a host UI to cancel a pending prompt. */
  signal?: AbortSignal;
}

/**
 * A decision returned by {@link ClaudeCodeAgentOptions.onToolApproval}.
 *
 * - `allow` runs the call, with `updatedInput` when given.
 * - `deny` refuses it; the model is told, with `message`, and the turn goes on.
 * - `held` refuses it for now, because a person decides it outside this run
 *   (a harness manager stops the run and resumes its session after the
 *   answer). The call does not run, the turn stops (the SDK's `interrupt`),
 *   and it is recorded as waiting on a person, not as denied.
 */
export type ClaudeCodeToolApprovalDecision =
  | { decision: "allow"; updatedInput?: unknown }
  | { decision: "deny"; message?: string }
  | { decision: "held"; message?: string };
