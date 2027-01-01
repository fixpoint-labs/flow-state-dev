/**
 * Pure translation layer: SDK message → canonical `TranslatedEvent[]`.
 *
 * Free of `ctx`, the SDK and I/O: it mutates only the {@link TranslateState}
 * passed in and returns the events a message implies, which `emit.ts` turns
 * into items. Handles whole messages and, with `includePartialMessages`,
 * `stream_event` deltas.
 */
import type { ClaudeCodeSdkMessage, ClaudeCodeResultSubtype, TranslatedEvent } from "./types";
import type { ClaudeCodeFileOpKind } from "./work-collections";

/** The SDK tool names that denote a sub-agent spawn (alias pair). */
const SUBAGENT_TOOL_NAMES = new Set(["Agent", "Task"]);

/**
 * THE VENDOR MAPPING: every tool name this package understands lives here and
 * nowhere else, so a vendor rename breaks one site. A tool not listed records
 * nothing by design; add a name once a real run is seen using it.
 */
const FILE_MUTATION_TOOLS = new Map<string, ClaudeCodeFileOpKind>([
  ["Write", "created"],
  ["Edit", "edited"],
]);

/**
 * The kind a file tool's structured output reports. The tool name is only a
 * guess: `Write` to an existing path is an edit. `Edit`'s output carries no
 * `type`, so the call-time kind stays the fallback.
 */
const FILE_OUTPUT_KINDS = new Map<string, ClaudeCodeFileOpKind>([
  ["create", "created"],
  ["update", "edited"],
]);

/**
 * The to-do surface: per-item `TaskCreate`/`TaskUpdate` with ids, NOT the
 * whole-list `TodoWrite` the vendor's `sdk-tools.d.ts` still declares, which
 * the shipped binary does not offer.
 */
const PLAN_CREATE_TOOL = "TaskCreate";
const PLAN_UPDATE_TOOL = "TaskUpdate";

/**
 * THE RULE FOR EVERYTHING BELOW: **the record reflects what the harness
 * confirms happened, not what the agent asked for.** The call is a request and
 * the result a report; they diverge when an approval seam revises the input or
 * the harness resolves a path. Per field: prefer the result, fall back to the
 * call.
 *
 * **The exceptions are KEYS.** A key is fixed when the call is seen, so
 * re-keying at settlement would write a second entry beside a phantom
 * `pending`. The file path and plan item id keep their call-time value, and a
 * result naming a different one is recorded as a GAP.
 */

/** Whether a thinking block or delta carries text worth showing. */
function hasThinkingText(text: string): boolean {
  return text.trim() !== "";
}

/** Read a string field off an untyped tool input/output. `null` when absent. */
function readString(source: unknown, field: string): string | null {
  if (typeof source !== "object" || source === null) return null;
  const value = (source as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Read a boolean field off an untyped tool output. `null` when absent. */
function readBool(source: unknown, field: string): boolean | null {
  if (typeof source !== "object" || source === null) return null;
  const value = (source as Record<string, unknown>)[field];
  return typeof value === "boolean" ? value : null;
}

/**
 * Read a nested string off an untyped tool output (`{ a: { b: "…" } }`).
 * `null` when any hop is absent or the wrong shape.
 */
function readNestedString(source: unknown, outer: string, inner: string): string | null {
  if (typeof source !== "object" || source === null) return null;
  return readString((source as Record<string, unknown>)[outer], inner);
}

/**
 * Which fields the harness says it applied (`updatedFields`). `null` when
 * absent reads as "no opinion", not "applied nothing".
 */
function readAppliedFields(structured: unknown): ReadonlySet<string> | null {
  if (typeof structured !== "object" || structured === null) return null;
  const value = (structured as Record<string, unknown>).updatedFields;
  if (!Array.isArray(value)) return null;
  return new Set(value.filter((v): v is string => typeof v === "string"));
}

/** The created item's id from the create Output (`{ task: { id } }`), string or number. */
function readCreatedItemId(structured: unknown): string | null {
  if (typeof structured !== "object" || structured === null) return null;
  const task = (structured as { task?: unknown }).task;
  if (typeof task !== "object" || task === null) return null;
  const id = (task as { id?: unknown }).id;
  if (typeof id === "string" && id.length > 0) return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

/** A tool result's `content` as text: a string, or an array of text blocks; else empty. */
function resultProse(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "object" && part !== null ? readString(part, "text") : null))
      .filter((text): text is string => text !== null)
      .join(" ");
  }
  return "";
}

/**
 * Recover a created item's id from the result prose ("Task #5 created
 * successfully: …") when the structured Output is absent. Not dead code: the
 * structured id was seen on one pinned version only, and this vendor has
 * renamed its to-do surface between versions. Keep it.
 */
function recoverItemIdFromProse(content: unknown): string | null {
  const match = /task\s*#\s*([A-Za-z0-9_.-]+)/i.exec(resultProse(content));
  return match?.[1] ?? null;
}

/**
 * Mutable bookkeeping carried across a single run's messages. Created once per
 * run via {@link createTranslateState} and threaded through every
 * {@link translateSdkMessage} call.
 */
export interface TranslateState {
  /** Tool-use ids currently open (emitted `tool_call`, awaiting result). */
  readonly openTools: Set<string>;
  /** Sub-agent tool-use ids currently open (`Agent`/`Task`). */
  readonly openSubagents: Set<string>;
  /**
   * Whether the SDK is emitting partial-message deltas (`includePartialMessages`).
   * When true, text/thinking already stream as deltas, so the subsequent whole
   * `assistant` message must NOT re-emit them — it only closes the open items.
   */
  readonly partialMessages: boolean;
  /**
   * Whether a tool's input can differ from the call we saw: only with an
   * `onToolApproval` seam, whose `updatedInput` can revise it. Without one the
   * call-time input is what ran, so where the harness confirms a field CHANGED
   * without saying to what (`updatedFields`), the requested value is the answer.
   */
  readonly inputsMayBeRevised: boolean;
  /**
   * Whether the live status line describes a quiet stretch (the run starting, a
   * retry, a compaction) that the next output from Claude Code ends. The
   * request's status slot holds its latest value for the whole run, so a line
   * left behind would sit beside the answer that follows.
   */
  quietStatus: boolean;
  /** File mutations whose call was seen, awaiting the result that settles them. */
  readonly openFileOps: Map<string, { path: string; op: ClaudeCodeFileOpKind }>;
  /**
   * Plan creates whose call was seen. Nothing is emitted at call time: the id
   * exists only once the harness answers, and ids are not positional.
   */
  readonly openPlanCreates: Map<string, { title: string | null }>;
  /** Plan updates whose call was seen, awaiting confirmation or rejection. */
  readonly openPlanUpdates: Map<
    string,
    { itemId: string; status: string | null; title: string | null }
  >;
}

/** Options controlling how messages are interpreted across a run. */
export interface TranslateStateOptions {
  /** Mirrors the SDK's `includePartialMessages`. Default `true`. */
  partialMessages?: boolean;
  /** See {@link TranslateState.inputsMayBeRevised}. Default `false`. */
  inputsMayBeRevised?: boolean;
}

/** Create a fresh, empty {@link TranslateState} for one run. */
export function createTranslateState(options: TranslateStateOptions = {}): TranslateState {
  return {
    openTools: new Set<string>(),
    openSubagents: new Set<string>(),
    partialMessages: options.partialMessages ?? true,
    inputsMayBeRevised: options.inputsMayBeRevised ?? false,
    quietStatus: false,
    openFileOps: new Map<string, { path: string; op: ClaudeCodeFileOpKind }>(),
    openPlanCreates: new Map<string, { title: string | null }>(),
    openPlanUpdates: new Map<
      string,
      { itemId: string; status: string | null; title: string | null }
    >(),
  };
}

/** Normalize the SDK's terminal subtype string to a known value or `null`. */
function normalizeSubtype(raw: string | undefined): ClaudeCodeResultSubtype | null {
  switch (raw) {
    case "success":
    case "error_max_turns":
    case "error_max_budget_usd":
    case "error_during_execution":
    case "error_max_structured_output_retries":
      return raw;
    default:
      return null;
  }
}

/** Serialize a tool input to a stable JSON argument string (never throws). */
function stringifyArgs(input: unknown): string {
  if (input === undefined) return "{}";
  try {
    return JSON.stringify(input ?? {});
  } catch {
    return "{}";
  }
}

/**
 * Plan creates still in flight when the stream ended, as durable gaps. Called
 * once after the loop, on success and throw alike.
 *
 * A file op or plan update already recorded `pending` at call time; a create
 * has no id to key under, so without this an interrupted create would be
 * indistinguishable from a run that never planned.
 */
export function drainUnsettledObservations(state: TranslateState): TranslatedEvent[] {
  const events: TranslatedEvent[] = [];
  for (const [, create] of state.openPlanCreates) {
    events.push({
      kind: "work_gap_observed",
      subject: "plan",
      reason:
        `a plan item was being created when the run ended, so it never got an id to be ` +
        `recorded under${create.title !== null ? ` ("${create.title}")` : ""}`,
    });
  }
  state.openPlanCreates.clear();
  return events;
}

/**
 * Translate one SDK message into zero or more {@link TranslatedEvent}s,
 * mutating `state` to track open tools and sub-agents. Pure aside from that
 * mutation: no `ctx`, no SDK, no I/O.
 */
export function translateSdkMessage(
  msg: ClaudeCodeSdkMessage,
  state: TranslateState,
): TranslatedEvent[] {
  const events = translateByType(msg, state);
  // The first output after a quiet stretch ends its line. A `system` message is
  // not output: `init` and the like arrive while the run is still starting.
  if (state.quietStatus && msg.type !== "system") {
    state.quietStatus = false;
    return [{ kind: "status", message: "" }, ...events];
  }
  return events;
}

function translateByType(msg: ClaudeCodeSdkMessage, state: TranslateState): TranslatedEvent[] {
  switch (msg.type) {
    case "system":
      return translateSystem(msg, state);
    case "assistant":
      return translateAssistant(msg, state);
    case "user":
      return translateUser(msg, state);
    case "stream_event":
      return translateStreamEvent(msg);
    case "result":
      return translateResult(msg);
    default:
      return [];
  }
}

/** The longest live status a tool call can set; a longer one is cut with an ellipsis. */
const MAX_STATUS_LENGTH = 120;

/**
 * What a tool call tells the person while it runs: for Bash, the call's own
 * `description` (its one-line statement of intent), else `Using <tool>…`, the
 * line the framework's own tool loop emits. `description` is a domain field on
 * many other tools (an issue body, a page), so it is read by tool name, not by
 * field name, and the line is bounded either way.
 */
function toolStatus(name: string, input: unknown): string {
  const intent = name === "Bash" ? readString(input, "description")?.trim() : undefined;
  return clipStatus(intent || `Using ${name}…`);
}

/** A live status line, cut to {@link MAX_STATUS_LENGTH}. */
function clipStatus(text: string): string {
  return text.length > MAX_STATUS_LENGTH ? `${text.slice(0, MAX_STATUS_LENGTH - 1)}…` : text;
}

/**
 * Who refused a call Claude Code declined with no one asked, in words a person
 * reads. Its own refusal text says "the user doesn't want this", which is
 * never who decided here: a mode or a rule did.
 */
export function declinedBy(type: string | undefined, reason: string | undefined): string {
  const who =
    type === "rule"
      ? "a permission rule"
      : type === "classifier"
        ? "Claude Code's automatic permission check"
        : type === "asyncAgent"
          ? "a background agent, which has no one to ask"
          : "the run's permission mode, with no one asked";
  return reason === undefined || reason.trim() === "" ? who : `${who} (${reason.trim()})`;
}

/**
 * `system` messages that tell the person what a quiet stretch is:
 * - `compact_boundary` → a transient notice.
 * - `api_retry` → the failed call is being retried, with the attempt and wait.
 * - `task_progress` → what a sub-agent is on: its own summary, else its
 *   description and the last tool it used.
 *
 * `init` says nothing: the session id reaches the host through `onSession`, and
 * a "session started" line only read as stale once the run was working.
 */
function translateSystem(msg: Extract<ClaudeCodeSdkMessage, { type: "system" }>, state: TranslateState): TranslatedEvent[] {
  if (msg.subtype === "compact_boundary") {
    state.quietStatus = true;
    return [{ kind: "status", message: "Claude Code agent compacted its context" }];
  }
  if (msg.subtype === "api_retry") {
    const { attempt, max_retries: max, retry_delay_ms: delay } = msg;
    if (typeof attempt !== "number" || typeof max !== "number") return [];
    const wait = typeof delay === "number" ? `, in ${Math.ceil(delay / 1000)} s` : "";
    state.quietStatus = true;
    return [{ kind: "status", message: `Claude Code is retrying a failed API call (attempt ${attempt} of ${max}${wait})…` }];
  }
  if (msg.subtype === "permission_denied") {
    if (typeof msg.tool_name !== "string" || typeof msg.tool_use_id !== "string") return [];
    return [{ kind: "declined", callId: msg.tool_use_id, name: msg.tool_name, by: declinedBy(msg.decision_reason_type, msg.decision_reason) }];
  }
  if (msg.subtype === "task_progress") {
    const summary = readString(msg, "summary")?.trim();
    const description = readString(msg, "description")?.trim();
    const tool = readString(msg, "last_tool_name");
    if (summary) return [{ kind: "status", message: clipStatus(summary) }];
    if (description) return [{ kind: "status", message: clipStatus(tool === null ? description : `${description} (${tool})`) }];
  }
  return [];
}

/**
 * `assistant` whole-message → one event per content block. With partials on,
 * text and thinking already streamed as deltas, so only tool and sub-agent
 * events are emitted. `parent_tool_use_id` is threaded on so `emit.ts` can
 * nest a sub-agent's events.
 */
function translateAssistant(
  msg: Extract<ClaudeCodeSdkMessage, { type: "assistant" }>,
  state: TranslateState,
): TranslatedEvent[] {
  const events: TranslatedEvent[] = [];
  const parentCallId = msg.parent_tool_use_id ?? undefined;
  const withParent = parentCallId ? { parentCallId } : {};
  for (const block of msg.message?.content ?? []) {
    if (block.type === "text") {
      if (state.partialMessages) continue;
      events.push({ kind: "message_complete", text: block.text, ...withParent });
    } else if (block.type === "thinking") {
      if (state.partialMessages) continue;
      // The SDK can withhold thinking text; an empty item would split the tool
      // calls around it into separate groups.
      if (!hasThinkingText(block.thinking)) continue;
      events.push({ kind: "reasoning_complete", text: block.thinking, ...withParent });
    } else if (block.type === "tool_use") {
      if (SUBAGENT_TOOL_NAMES.has(block.name)) {
        state.openSubagents.add(block.id);
        events.push({ kind: "subagent_open", callId: block.id, name: block.name });
      } else {
        state.openTools.add(block.id);
        events.push({
          kind: "tool_call",
          callId: block.id,
          name: block.name,
          arguments: stringifyArgs(block.input),
          ...withParent,
        });
        events.push({ kind: "status", message: toolStatus(block.name, block.input) });
        observeToolCall(block, state, events);
      }
    }
  }
  return events;
}

/**
 * A tool call the work recorder cares about: remember what settles it, and emit
 * the attempt. Recorded at CALL time so a killed run, whose result never
 * arrives, keeps its record.
 *
 * A recognised call with nothing to key on emits `work_gap_observed`, so a
 * reader can tell "could not key this" from "the record lost a write". A tool
 * we never claimed to record stays silent.
 */
function observeToolCall(
  block: { id: string; name: string; input?: unknown },
  state: TranslateState,
  events: TranslatedEvent[],
): void {
  const fileOp = FILE_MUTATION_TOOLS.get(block.name);
  if (fileOp !== undefined) {
    const path = readString(block.input, "file_path");
    if (path === null) {
      events.push({
        kind: "work_gap_observed",
        subject: "file",
        reason: "a file mutation arrived with no path to record it under",
      });
      return;
    }
    state.openFileOps.set(block.id, { path, op: fileOp });
    events.push({
      kind: "file_op_observed",
      callId: block.id,
      path,
      op: fileOp,
      outcome: "pending",
    });
    return;
  }
  if (block.name === PLAN_CREATE_TOOL) {
    state.openPlanCreates.set(block.id, { title: readString(block.input, "subject") });
    return;
  }
  if (block.name === PLAN_UPDATE_TOOL) {
    const itemId = readString(block.input, "taskId");
    if (itemId === null) {
      events.push({
        kind: "work_gap_observed",
        subject: "plan",
        reason: "a plan update arrived naming no item",
      });
      return;
    }
    // An update can re-word the item as well as move it; both are optional.
    state.openPlanUpdates.set(block.id, {
      itemId,
      status: readString(block.input, "status"),
      title: readString(block.input, "subject"),
    });
    // Attempted, not applied: the harness may still refuse the transition.
    events.push({ kind: "plan_item_observed", callId: block.id, itemId, outcome: "pending" });
  }
}

/**
 * Settle a recorder-relevant tool call from its result.
 *
 * `structured` is the message-level `tool_use_result` when it can be attributed
 * to THIS call (see {@link translateUser}). Degrades rather than throws.
 * Returns whether the recorder tracks this call.
 */
function observeToolResult(
  callId: string,
  content: unknown,
  isError: boolean,
  structured: unknown,
  state: TranslateState,
  events: TranslatedEvent[],
): boolean {
  const fileOp = state.openFileOps.get(callId);
  if (fileOp !== undefined) {
    state.openFileOps.delete(callId);
    // Settled under the CALL-TIME path (the key). The harness's path rides
    // along so the recorder compares the two after canonicalization and gaps
    // a real divergence.
    const resolved = readString(structured, "filePath");
    // With an approval seam the executed path may differ, so a result naming
    // no path cannot be attributed, whether it succeeded or failed: the
    // attempt stays `pending` and a gap says why.
    if (resolved === null && state.inputsMayBeRevised) {
      events.push({
        kind: "work_gap_observed",
        subject: "file",
        reason:
          `a file mutation ${isError ? "failed" : "settled"} without the harness naming the ` +
          `path it wrote, and an approval seam may have revised what was asked for, so the ` +
          `attempt could not be confirmed against any path`,
        rawPath: fileOp.path,
      });
      return true;
    }
    // The harness's reported kind, else the call-time one (always on a failure).
    const reportedKind = isError
      ? undefined
      : FILE_OUTPUT_KINDS.get(readString(structured, "type") ?? "");
    events.push({
      kind: "file_op_observed",
      callId,
      path: fileOp.path,
      op: reportedKind ?? fileOp.op,
      outcome: isError ? "failed" : "applied",
      ...(resolved !== null && resolved !== fileOp.path ? { resolvedPath: resolved } : {}),
    });
    return true;
  }

  const create = state.openPlanCreates.get(callId);
  if (create !== undefined) {
    state.openPlanCreates.delete(callId);
    if (isError) return true; // a create that failed created nothing to record
    const itemId = readCreatedItemId(structured) ?? recoverItemIdFromProse(content);
    if (itemId === null) {
      // Created but unaddressable: a gap, not an absence.
      events.push({
        kind: "work_gap_observed",
        subject: "plan",
        reason: "a plan item was created and its id could not be read from the result",
      });
      return true;
    }
    // The subject the harness CREATED, else the one the run asked for.
    const title = readNestedString(structured, "task", "subject") ?? create.title;
    events.push({
      kind: "plan_item_observed",
      callId,
      itemId,
      ...(title !== null ? { title } : {}),
      outcome: "applied",
    });
    return true;
  }

  const update = state.openPlanUpdates.get(callId);
  if (update !== undefined) {
    state.openPlanUpdates.delete(callId);
    // WHICH ITEM the result is about is settled before WHAT happened, and
    // above the refusal branch: a refusal pinned to the wrong item is the
    // same corruption as a success pinned there.
    const reportedId = readString(structured, "taskId");
    if (reportedId !== null && reportedId !== update.itemId) {
      // THE GAP IS THE WHOLE RECORD: settling would write another item's
      // confirmed fields onto this one. The attempt stays `pending`.
      events.push({
        kind: "work_gap_observed",
        subject: "plan",
        reason:
          `a plan update was attempted on item ${update.itemId} and the harness reported ` +
          `${isError || readBool(structured, "success") === false ? "refusing" : "updating"} ` +
          `${reportedId} instead, so nothing was settled for either`,
      });
      return true;
    }

    // A refusal arrives as a tool error or IN BAND as `success: false`.
    if (isError || readBool(structured, "success") === false) {
      // Neither status nor wording: the harness refused the move.
      events.push({
        kind: "plan_item_observed",
        callId,
        itemId: update.itemId,
        outcome: "failed",
      });
      return true;
    }

    // `statusChange.from` is the only source for the PRIOR status on a first
    // move: the create result carries no status.
    const movedFrom = readNestedString(structured, "statusChange", "from");
    const movedTo = readNestedString(structured, "statusChange", "to");
    const applied = readAppliedFields(structured);
    /**
     * `updatedFields` says THAT a field changed, never to WHAT; with a revisable
     * input the requested value is not the confirmed one.
     */
    const changedButUnreadable = (field: string): boolean =>
      state.inputsMayBeRevised && applied?.has(field) === true;

    // No opinion: the requested status. Explicitly not applied: none.
    const status =
      movedTo ??
      (applied?.has("status") === false || changedButUnreadable("status")
        ? null
        : update.status);
    const title =
      applied?.has("subject") === false || changedButUnreadable("subject")
        ? null
        : update.title;

    // The stored value is now known stale; the gap stops a reader trusting it.
    const unreadable = [
      ...(changedButUnreadable("subject") ? ["its wording"] : []),
      ...(movedTo === null && changedButUnreadable("status") ? ["its status"] : []),
    ];
    if (unreadable.length > 0) {
      events.push({
        kind: "work_gap_observed",
        subject: "plan",
        reason:
          `the harness changed ${unreadable.join(" and ")} on plan item ${update.itemId} ` +
          `without reporting the new value, and an approval seam may have revised what was ` +
          `asked for, so the recorded item is out of date`,
      });
    }

    events.push({
      kind: "plan_item_observed",
      callId,
      itemId: update.itemId,
      ...(title !== null ? { title } : {}),
      ...(status !== null ? { status } : {}),
      ...(movedFrom !== null ? { previousStatus: movedFrom } : {}),
      outcome: "applied",
    });
    return true;
  }

  return false;
}

/**
 * `user` tool_result content → tool_result/subagent_close events, correlated
 * by tool_use id to the open tool or sub-agent that produced it.
 */
function translateUser(
  msg: Extract<ClaudeCodeSdkMessage, { type: "user" }>,
  state: TranslateState,
): TranslatedEvent[] {
  const events: TranslatedEvent[] = [];
  const parentCallId = msg.parent_tool_use_id ?? undefined;
  const withParent = parentCallId ? { parentCallId } : {};
  const blocks = msg.message?.content ?? [];
  // `tool_use_result` sits on the MESSAGE, so it is attributable only when the
  // message carries exactly one result.
  const resultCount = blocks.filter((b) => b.type === "tool_result").length;
  const attributable = resultCount === 1;
  const structured = attributable ? msg.tool_use_result : undefined;
  // A confirmation that existed and was discarded must reach the record, or
  // call-time fallbacks look confirmed.
  const discardedConfirmation = !attributable && msg.tool_use_result !== undefined;
  let settledRecordedWork = false;
  for (const block of blocks) {
    if (block.type !== "tool_result") continue;
    const callId = block.tool_use_id;
    const isError = block.is_error === true;
    if (state.openSubagents.has(callId)) {
      state.openSubagents.delete(callId);
      events.push({ kind: "subagent_close", callId, output: block.content, isError });
    } else {
      state.openTools.delete(callId);
      events.push({ kind: "tool_result", callId, output: block.content, isError, ...withParent });
      if (observeToolResult(callId, block.content, isError, structured, state, events)) {
        settledRecordedWork = true;
      }
    }
  }
  // A tool's status line clears once the last open tool or sub-agent settles.
  if (blocks.some((b) => b.type === "tool_result") && state.openTools.size === 0 && state.openSubagents.size === 0) {
    events.push({ kind: "status", message: "" });
  }
  // Only when recorded work settled from it.
  if (discardedConfirmation && settledRecordedWork) {
    events.push({
      kind: "work_gap_observed",
      subject: "run",
      reason:
        `${resultCount} tool results arrived in one message carrying a single structured ` +
        `result, so it could not be attributed to any of them — the settlements in that ` +
        `message fell back to what the run asked for`,
    });
  }
  return events;
}

/**
 * `stream_event` partial deltas → message/reasoning delta events. Only
 * `content_block_delta` with a text/thinking delta carries renderable text;
 * `input_json_delta` (streamed tool arguments) is intentionally ignored — the
 * whole `tool_use` block in the eventual `assistant` message is authoritative.
 */
function translateStreamEvent(
  msg: Extract<ClaudeCodeSdkMessage, { type: "stream_event" }>,
): TranslatedEvent[] {
  const event = msg.event;
  if (event?.type !== "content_block_delta" || event.delta === undefined) return [];
  const delta = event.delta;
  // Sub-agent inner content streams as partial deltas carrying the spawning
  // Task/Agent tool-use id, so the emitter can nest these under its container.
  const parentCallId = msg.parent_tool_use_id ?? undefined;
  if (delta.type === "text_delta" && typeof delta.text === "string") {
    return [{ kind: "message_delta", text: delta.text, ...(parentCallId ? { parentCallId } : {}) }];
  }
  // Thinking deltas carry the token on `delta.thinking`, not `delta.text`.
  if (delta.type === "thinking_delta" && typeof delta.thinking === "string" && hasThinkingText(delta.thinking)) {
    return [{ kind: "reasoning_delta", text: delta.thinking, ...(parentCallId ? { parentCallId } : {}) }];
  }
  return [];
}

/** `result` terminal message → an optional error notice plus a result event. */
function translateResult(msg: Extract<ClaudeCodeSdkMessage, { type: "result" }>): TranslatedEvent[] {
  const rawSubtype = msg.subtype;
  const subtype = normalizeSubtype(rawSubtype);
  const usage =
    msg.usage && (msg.usage.input_tokens !== undefined || msg.usage.output_tokens !== undefined)
      ? tokensOf(msg.usage)
      : null;
  const costUsd = typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : null;
  const spentTokens = spentTokensOf(msg);

  // Success results carry `result`; error-subtype results carry `errors[]` and
  // have no `result`. Coalesce to the best detail available, else a generic.
  const errorsText =
    msg.errors && msg.errors.length > 0 ? msg.errors.join("; ") : undefined;

  const isError = msg.is_error === true;
  const events: TranslatedEvent[] = [];
  // Keyed off the RAW subtype, so an unrecognized one (normalized to `null`)
  // is still an error. A "success" flagged `is_error` is a turn that ended on
  // an API error.
  if (rawSubtype !== "success" || isError) {
    const reason = rawSubtype === "success" ? "is_error" : rawSubtype;
    events.push({
      kind: "error",
      message: msg.result ?? errorsText ?? `Claude Code agent run failed (${reason ?? "unknown subtype"}).`,
      code: reason ?? "unknown",
    });
  }
  events.push({
    kind: "result",
    subtype,
    isError,
    finalMessage:
      typeof msg.result === "string" ? msg.result : (errorsText ?? null),
    sessionId: msg.session_id ?? null,
    usage,
    spentTokens,
    costUsd,
  });
  return events;
}

/**
 * What a whole query spent, cached input counted as input. The
 * result's `usage` is the main agent loop only, so `modelUsage` (every model
 * the query called, sub-agents included) is read when it is there.
 */
function spentTokensOf(
  msg: Extract<ClaudeCodeSdkMessage, { type: "result" }>,
): { inputTokens: number; outputTokens: number } | null {
  const models = msg.modelUsage ? Object.values(msg.modelUsage) : [];
  if (models.length > 0) {
    let inputTokens = 0;
    let outputTokens = 0;
    for (const model of models) {
      inputTokens += (model.inputTokens ?? 0) + (model.cacheReadInputTokens ?? 0) + (model.cacheCreationInputTokens ?? 0);
      outputTokens += model.outputTokens ?? 0;
    }
    return { inputTokens, outputTokens };
  }
  const usage = msg.usage;
  if (!usage || (usage.input_tokens === undefined && usage.output_tokens === undefined)) return null;
  return tokensOf(usage);
}

/**
 * An SDK usage block's tokens. Cached input counts as input: `input_tokens`
 * alone is only the uncached part, so a run that hit the prompt cache would
 * report a fraction of what it read while `total_cost_usd` charged for all of it.
 */
export function tokensOf(usage: {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): { inputTokens: number; outputTokens: number } {
  return {
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens ?? 0,
  };
}
