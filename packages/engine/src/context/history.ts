/**
 * History assembly for the execution context runtime.
 *
 * Owns LLM history construction (prior-request expansion, turn-aware limiting,
 * token-budget packing), session item views (all/client/history/selectForContext),
 * and the journal entry builder. All functions are pure or fully parameterized —
 * no closure over createExecutionContext-local state.
 */

import type {
  HistoryTurn,
  HistoryTurnQuery,
  ItemQuery,
  JournalEntry,
  JournalEntryInput,
  LLMMessage,
  MessageLimit,
  SessionItem,
  SessionItemViews,
  TokenCounter,
} from "@flow-state-dev/core/types";
import type {
  Content,
  FileContent,
  DataItem,
  ItemVisibility,
  MessageItem,
  OutputItem,
  ToolOutputItem,
} from "@flow-state-dev/core/items";
import { collapseToCanonicalLog, resolveItemVisibility } from "@flow-state-dev/core/items";
import type { RuntimeItem } from "@flow-state-dev/core/internal";
import { sanitizeToolName } from "@flow-state-dev/core/helpers";
import {
  buildAssistantToolCallMessage,
  buildToolResultMessage,
  failedToolResultText,
} from "@flow-state-dev/core/models";
import type { RequestRecord } from "../stores/types";
import { budgetHistoryFiles } from "./history-files";

/**
 * Set of item types that enter LLM context.
 * `tool_output` is the dedicated tool-result type. A `data` item enters only
 * when its emitter opted it into history (`resolveItemVisibility`).
 */
export const LLM_AUDIENCE_TYPES = new Set([
  "message",
  "reasoning",
  "tool_output",
  "data"
]);

// FIX-1772.
/**
 * The one line a later turn sees for a tool result the record left out:
 * the tool and the size, never the placeholder object, so the model
 * doesn't mistake a preview for the result.
 */
function omittedToolResultText(toolName: string, bytes: number | null): string {
  const size = bytes === null ? "a value that could not be serialized" : `${bytes} bytes`;
  return `[The result of ${toolName} (${size}) was too large to keep in the conversation history.]`;
}

/** A user line's file as the history carries it: the reference and what names it, nothing else. */
function fileReference(file: FileContent): FileContent {
  return {
    type: "file",
    mediaType: file.mediaType,
    data: file.data,
    ...(file.filename !== undefined ? { filename: file.filename } : {})
  };
}

// FIX-413.
/**
 * Converts a persisted OutputItem into an LLM-ready message.
 *
 * A user line with files becomes one message whose content is a text part,
 * then a `file` part per file in reference form. Those parts are not yet what
 * a model takes: `loadLLMHistory` budgets them, and the model call reads
 * their bytes (`resolveHistoryFiles`, the run's `prepareMessages`).
 *
 * Items with `history: false` (resolved via `resolveItemVisibility`) are
 * excluded. Returns an empty array for item types that don't map to
 * conversation messages (status, state_change, resource_change, etc.).
 *
 * `allItems` is used to resolve `block_output` BlockValue refs back to their
 * source items; pass the same list you're iterating over.
 */
export function itemToLLMMessages(item: RuntimeItem, allItems: readonly RuntimeItem[]): LLMMessage[] {
  if (!resolveItemVisibility(item).history) {
    return [];
  }

  if (item.type === "message") {
    const msg = item as MessageItem;
    const text = (msg.content ?? [])
      .filter((c) => c.type === "output_text")
      .map((c) => (c as { text: string }).text)
      .join("");

    // A person's files ride on their line, after the text, in reference form;
    // `loadLLMHistory` budgets them and reads their bytes (`history-files.ts`).
    const files =
      msg.role === "user"
        ? (msg.content ?? []).filter((c): c is FileContent => c.type === "file").map(fileReference)
        : [];

    if (files.length > 0) {
      return [{ role: msg.role, content: [...(text.length > 0 ? [{ type: "text", text }] : []), ...files] }];
    }

    if (text.length === 0) {
      return [];
    }

    return [{ role: msg.role, content: text }];
  }

  if (item.type === "reasoning") {
    const summary = (item as { summary: Content[] }).summary ?? [];
    const text = summary
      .filter((c) => c.type === "output_text" || c.type === "reasoning_text")
      .map((c) => (c as { text: string }).text)
      .join("");

    return text.length > 0
      ? [{ role: "assistant", content: text }]
      : [];
  }

  if (item.type === "tool_output") {
    const bto = item as ToolOutputItem;
    // What the model was told when the tool ran: its `mapModelOutput` text, else its output.
    const told = bto.modelOutput ?? bto.output;
    const resultText = bto.status === "failed" && bto.error
      ? failedToolResultText(bto.toolCall.name, bto.error.message)
      : bto.outputOmitted !== undefined
        ? omittedToolResultText(bto.toolCall.name, bto.outputOmitted.bytes)
        : typeof told === "string"
          ? told
          : JSON.stringify(told);

    let input: Record<string, unknown> = {};
    try { input = JSON.parse(bto.toolCall.arguments); } catch { /* use empty */ }
    // Replay uses the model-facing alias the LLM saw, not the framework
    // block name. Items written before the `alias` field existed fall back
    // to deriving it from `name`; once those have aged out, the fallback can
    // be removed.
    //
    // The call/result pair is built via the shared visibility-agnostic
    // builders in `@flow-state-dev/core/models` — the same mapping the
    // framework-owned generator step loop uses for its live inter-step
    // messages. This wrapper keeps the history-visibility gate (above) and
    // the replay-specific text shaping; only the message construction is
    // shared. History always replays results as a `text` payload (failed
    // calls included), the shape persisted sessions were built against.
    const replayName = bto.toolCall.alias ?? sanitizeToolName(bto.toolCall.name);
    const call = { toolCallId: bto.toolCall.callId, toolName: replayName };
    return [
      buildAssistantToolCallMessage([{ ...call, input }]),
      buildToolResultMessage(call, { type: "text", value: resultText })
    ];
  }

  if (item.type === "data") {
    // A record its emitter opted into history: one assistant line naming the
    // record's type, then its value as JSON. Assistant, as a handler-emitted
    // message is: the flow recorded it, nobody said it to the flow.
    const data = item as DataItem;
    return [{ role: "assistant", content: `[${data.dataType}] ${JSON.stringify(data.value)}` }];
  }

  return [];
}

/**
 * Trims orphaned tool messages from the start/end of a sliced message array.
 * AI SDK v6 requires assistant tool-call messages to be immediately followed
 * by their matching tool-result messages. When a numeric or token-based limit
 * slices mid-pair, the orphaned message causes models to produce empty output
 * (AI_NoOutputGeneratedError). This function:
 *  - Drops leading `tool` role messages (orphaned results without their call)
 *  - Drops trailing `assistant` messages that contain only tool-call parts
 *    (orphaned calls without their result)
 */
function trimOrphanedToolMessages(messages: LLMMessage[]): LLMMessage[] {
  let start = 0;
  let end = messages.length;

  // Trim leading orphaned tool-result messages
  while (start < end && messages[start]!.role === "tool") {
    start++;
  }

  // Trim trailing orphaned assistant tool-call messages
  while (end > start) {
    const last = messages[end - 1]!;
    if (last.role !== "assistant" || !Array.isArray(last.content)) break;
    const isToolCallOnly = last.content.every(
      (part: any) => part.type === "tool-call"
    );
    if (!isToolCallOnly) break;
    end--;
  }

  if (start === 0 && end === messages.length) return messages;
  return messages.slice(start, end);
}

/**
 * Expands the items of a single RequestRecord into LLM-ready messages.
 *
 * Applies, in order: the canonical-log collapse, a stable sort by
 * `(ts, itemIndex)`, the transient filter, the allowed-item-types filter,
 * and `itemToLLMMessages` per item.
 *
 * The collapse keeps a tool call that waited on an approval from replaying
 * its wait: raw, a later turn shows the model the approval's question as the
 * call's error, then the same call again, which it reads as a retry.
 *
 * `itemToLLMMessages` internally applies `resolveItemVisibility` so
 * sub-agent and trace items are dropped here as well.
 *
 * `allowedRoles`, when set, drops any produced LLM message whose role is
 * not in the allowlist.
 *
 * Ordering: this expands and sorts items per request, not globally, and
 * `priorRequests` is sorted by `startedAtMs`, so history reads turn by turn
 * in the order the turns started. Prior requests usually have
 * non-overlapping `(ts, itemIndex)` ranges, and then this equals a global
 * sort. An interrupted turn whose dead host overlapped a sibling is the
 * exception: its items stay together, in its start order, rather than
 * interleaving with the sibling's.
 */
export function expandRequestToMessages(
  items: readonly RuntimeItem[],
  allowedTypes: Set<string>,
  allowedRoles: Set<"user" | "assistant" | "system" | "developer" | "tool"> | undefined,
): LLMMessage[] {
  const sorted = collapseToCanonicalLog(items).sort((a, b) => {
    const tsDiff = a.ts - b.ts;
    return tsDiff !== 0 ? tsDiff : a.itemIndex - b.itemIndex;
  });

  const out: LLMMessage[] = [];
  for (const item of sorted) {
    if (item.transient === true) continue;
    if (!allowedTypes.has(item.type)) continue;

    const llmMessages = itemToLLMMessages(item, sorted);
    for (const llmMessage of llmMessages) {
      if (
        allowedRoles !== undefined &&
        !allowedRoles.has(
          llmMessage.role as "user" | "assistant" | "system" | "developer" | "tool"
        )
      ) {
        continue;
      }
      out.push(llmMessage);
    }
  }
  return out;
}

export type SelectedTurn = { messages: LLMMessage[] };

/**
 * Selects which prior requests participate in history given the limit,
 * returning each selected turn's pre-expanded `LLMMessage[]` so callers
 * can assemble the final array without re-expanding.
 *
 * Turn-based (bare `number` or `{ turns: N }`): returns the last N
 * prior turns (completed or interrupted requests). Guards `Array.prototype.slice(-0)` — which
 * returns the whole array — by explicitly returning `[]` for N <= 0.
 *
 * Token-based (`{ tokens: T }`): walks `priorRequests` from the end,
 * expanding each candidate to its LLM messages and counting tokens. A
 * candidate is accepted whole if it fits the remaining budget; otherwise
 * walking stops (turns are never split). If the first (most recent) prior
 * turn alone exceeds the budget, it is accepted anyway — returning an
 * empty history when a single oversized turn exists hides more context
 * than it saves.
 *
 * `undefined` limit returns all prior requests.
 */
export async function selectRequestsByLimit(
  priorRequests: RequestRecord[],
  limit: MessageLimit | undefined,
  tokenCounter: TokenCounter,
  resolveModelId: () => string,
  allowedTypes: Set<string>,
  allowedRoles: Set<"user" | "assistant" | "system" | "developer" | "tool"> | undefined,
): Promise<SelectedTurn[]> {
  const expand = (request: RequestRecord): SelectedTurn => ({
    messages: expandRequestToMessages(
      request.items ?? [],
      allowedTypes,
      allowedRoles,
    ),
  });

  if (limit === undefined) {
    return priorRequests.map(expand);
  }

  // Turn-based: bare number or { turns: N }
  if (typeof limit === "number" || "turns" in limit) {
    const turns = typeof limit === "number" ? limit : limit.turns;
    if (turns <= 0) return [];
    return priorRequests.slice(-turns).map(expand);
  }

  // Token-based: pack whole turns from the end, never split. Each
  // candidate is expanded exactly once and the expansion is reused in
  // the final assembly — no double-expansion.
  const budget = limit.tokens;
  const model = resolveModelId();
  const selected: SelectedTurn[] = [];
  let runningTokens = 0;

  for (let i = priorRequests.length - 1; i >= 0; i--) {
    const turn = expand(priorRequests[i]!);
    const candidateTokens = turn.messages.length === 0
      ? 0
      : await tokenCounter.countMessages(turn.messages, model);

    if (selected.length === 0) {
      // Most-recent-turn exception: always include the latest prior turn
      // even if it alone exceeds the budget.
      selected.unshift(turn);
      runningTokens = candidateTokens;
      continue;
    }

    if (runningTokens + candidateTokens > budget) {
      break;
    }

    selected.unshift(turn);
    runningTokens += candidateTokens;
  }

  return selected;
}

/**
 * Loads conversation history from prior settled requests in this session
 * (completed, or interrupted with only their settled items),
 * converts to LLM-ready messages, and applies turn-aware limiting.
 *
 * `limit` is interpreted as a count of conversational turns, where one
 * `RequestRecord` is one turn. Tool-call/result messages within a retained
 * turn are carried full-fidelity and do not decrement the budget. This
 * fixes the original failure mode where a tool-heavy turn could fully
 * consume an `N`-message window and evict the prior user message.
 *
 * Token-based limits are turn-aligned: whole turns are packed from the
 * end and never split. The most recent prior turn is always included
 * (even if alone over budget). See `selectRequestsByLimit`.
 *
 * Live items from the current (in-flight) request are appended regardless
 * of limit — this preserves the retry-after-mid-turn-failure scenario where
 * the user's "try again" must see the in-flight tool state. A query with
 * `includeInFlight: false` leaves them out and returns prior turns only.
 *
 * Empty-of-LLM-content turns (turns whose items are all sub-agent or
 * non-LLM types) still count against `{ turns: N }` but contribute zero
 * messages. This keeps the slice logic at the request level and matches
 * the spec's documented v1 behavior.
 *
 * Optionally includes items from the current in-flight request via
 * `readLiveItems` so that blocks like `sessionTitleGenerator` running as
 * side-chain work can see the current request's output.
 */
export async function loadLLMHistory(
  priorRequests: RequestRecord[],
  tokenCounter: TokenCounter,
  resolveModelId: () => string,
  query?: ItemQuery,
  readLiveItems?: () => RuntimeItem[],
  readStartedAtMs?: (requestId: string) => Promise<number | undefined>
): Promise<LLMMessage[]> {
  const allowedTypes = query?.itemTypes
    ? new Set(query.itemTypes)
    : LLM_AUDIENCE_TYPES;
  const allowedRoles = query?.roles ? new Set(query.roles) : undefined;

  const selectedTurns = await selectRequestsByLimit(
    await afterRequest(priorRequests, query?.afterRequestId, readStartedAtMs),
    query?.limit,
    tokenCounter,
    resolveModelId,
    allowedTypes,
    allowedRoles,
  );

  const messages: LLMMessage[] = [];
  for (const turn of selectedTurns) {
    messages.push(...turn.messages);
  }
  const earlier = messages.length;

  // Live items from the in-flight request are included regardless of limit
  // unless the caller opts out. This is the retry/resume guarantee.
  if (readLiveItems !== undefined && query?.includeInFlight !== false) {
    messages.push(
      ...expandRequestToMessages(readLiveItems(), allowedTypes, allowedRoles)
    );
  }

  // Defense-in-depth: with turn-aligned slicing orphans should be
  // structurally unreachable in normal operation, but keep the trim for
  // edge data states (e.g., a request whose items begin mid-tool-pair).
  // A person's files stay references here, budgeted (D1): the bytes are read
  // only at the model call (`resolveHistoryFiles`), so nothing that records
  // this history records them.
  // An earlier turn's documents are named rather than sent where the query
  // says so (FIX-2636 D2). The trim's leading drop shifts where they end.
  let leading = 0;
  while (leading < messages.length && messages[leading]!.role === "tool") leading++;
  return budgetHistoryFiles(trimOrphanedToolMessages(messages), {
    earlierDocuments: query?.earlierDocuments,
    earlier: earlier - leading
  });
}

/**
 * Oldest first by start time, ties by id: the reverse of the store's
 * newest-first listing (`list-order.ts`), so a turn keeps its place among
 * same-millisecond siblings whether it comes from the window or the open-turn
 * read, settled or not. A history summary's mark is a position in this order.
 */
export function compareTurnsOldestFirst(aStartedAtMs: number, aId: string, bStartedAtMs: number, bId: string): number {
  if (aStartedAtMs !== bStartedAtMs) return aStartedAtMs - bStartedAtMs;
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

/**
 * The turns after `requestId`, for `history({ afterRequestId })`, by start
 * time then id (`compareTurnsOldestFirst`). The named turn is read by id, so
 * it need not be in the window: one older than the window leaves the turns
 * whole, and one newer than it (a summary another request moved past every
 * turn this request loaded) leaves none. A turn that cannot be read leaves
 * the turns whole.
 */
async function afterRequest(
  priorRequests: RequestRecord[],
  requestId: string | undefined,
  readStartedAtMs?: (requestId: string) => Promise<number | undefined>
): Promise<RequestRecord[]> {
  if (requestId === undefined) return priorRequests;
  const markStartedAtMs = priorRequests.find((r) => r.id === requestId)?.startedAtMs ?? (await readStartedAtMs?.(requestId));
  if (markStartedAtMs === undefined) return priorRequests;
  return priorRequests.filter((r) => compareTurnsOldestFirst(r.startedAtMs, r.id, markStartedAtMs, requestId) > 0);
}

/**
 * Converts an OutputItem (from the response emitter) to a SessionItem
 * so it can be included in the all() view alongside historical items.
 */
export function outputItemToSessionItem(item: RuntimeItem): SessionItem {
  // Extract readable content for the payload based on item type.
  // Message items get their text extracted; other items pass through.
  let payload: unknown;
  if (item.type === "message") {
    const msg = item as MessageItem;
    const texts = msg.content
      .filter((c: Content) => c.type === "output_text")
      .map((c) => (c as { type: "output_text"; text: string }).text);
    payload = texts.length > 0 ? texts.join("") : msg.content;
  } else {
    payload = (item as Record<string, unknown>).output ?? item;
  }

  return {
    id: item.id,
    type: item.type,
    status: item.status,
    transient: item.transient,
    requestId: item.requestId,
    itemIndex: item.itemIndex,
    payload,
    ts: item.ts,
    itemVisibility: item.itemVisibility,
    agentName: item.agentName,
    ...(item.type === "message" ? { role: (item as MessageItem).role } : {}),
  };
}

/**
 * Applies `itemVisibility` / `agentName` filters from a SessionItem query.
 * Returns true if the item passes the filter (or no filter applies).
 */
function matchesIdentityFilter(
  item: SessionItem,
  query: ItemQuery | undefined,
): boolean {
  if (query?.itemVisibility !== undefined) {
    const resolved = resolveItemVisibility(item as unknown as OutputItem);
    if (resolved.client !== query.itemVisibility.client ||
        resolved.history !== query.itemVisibility.history) {
      return false;
    }
  }
  if (query?.agentName !== undefined) {
    const allowed = Array.isArray(query.agentName)
      ? new Set(query.agentName)
      : new Set([query.agentName]);
    if (item.agentName === undefined || !allowed.has(item.agentName)) {
      return false;
    }
  }
  return true;
}

function normalizeLimit(
  valuesLength: number,
  limit: MessageLimit | undefined
): number {
  if (limit === undefined) {
    return valuesLength;
  }

  if (typeof limit === "number") {
    return Math.max(0, Math.min(valuesLength, limit));
  }

  if ("turns" in limit) {
    return Math.max(0, Math.min(valuesLength, limit.turns));
  }

  return Math.max(0, Math.min(valuesLength, limit.tokens));
}

function listByQuery<TValue>(
  values: TValue[],
  query: { limit?: MessageLimit } | undefined
): TValue[] {
  const max = normalizeLimit(values.length, query?.limit);
  if (max >= values.length) {
    return [...values];
  }

  return values.slice(Math.max(0, values.length - max));
}

export function createSessionItemViews(
  priorItems: SessionItem[],
  priorRequests: RequestRecord[],
  options: {
    tokenCounter: TokenCounter;
    resolveModelId: () => string;
    readLiveItems?: () => RuntimeItem[];
    /** Backs `turns()`; it reads beyond the loaded window, so the context supplies it. */
    readTurns?: (query?: HistoryTurnQuery) => Promise<HistoryTurn[]>;
    /**
     * When a turn of this session started, by id, for `afterRequestId`: settled
     * or not, in the window or not, the running request included.
     */
    readStartedAtMs?: (requestId: string) => Promise<number | undefined>;
  }
): SessionItemViews {
  // Compute once — priorItems is immutable for the request lifetime.
  const priorIds = new Set(priorItems.map((i) => i.id));

  const select = (
    query: ItemQuery | undefined,
    audienceTypes?: Set<string>,
    clientOnly?: boolean
  ): SessionItem[] => {
    const includeTransient = query?.includeTransient === true;
    const itemTypeFilter = query?.itemTypes
      ? new Set(query.itemTypes)
      : undefined;

    // Merge prior request items (loaded eagerly at context creation) with
    // live items from the current request's response emitter, unless the
    // caller asked for prior items only.
    const liveItems = query?.includeInFlight === false ? [] : options.readLiveItems?.() ?? [];
    const liveSessionItems = liveItems.map(outputItemToSessionItem);
    const deduplicatedLive = liveSessionItems.filter((i) => !priorIds.has(i.id));
    const allItems = [...priorItems, ...deduplicatedLive];

    const filtered = allItems.filter((item) => {
      if (!includeTransient && item.transient === true) {
        return false;
      }

      // Visibility-based audience filtering: client view uses resolveItemVisibility.
      if (clientOnly && !resolveItemVisibility(item as unknown as OutputItem).client) {
        return false;
      }

      // Type-based audience filtering when provided (for LLM audience).
      if (audienceTypes !== undefined && !audienceTypes.has(item.type)) {
        return false;
      }

      // Explicit item type filter from query.
      if (itemTypeFilter !== undefined && !itemTypeFilter.has(item.type)) {
        return false;
      }

      // Identity filters (itemVisibility, agentName) — honored by all views.
      if (!matchesIdentityFilter(item, query)) {
        return false;
      }

      return true;
    });

    return listByQuery(filtered, { limit: query?.limit });
  };

  return {
    all: (query) => select(query),
    client: (query) => select(query, undefined, true),
    history: (query) =>
      loadLLMHistory(
        priorRequests,
        options.tokenCounter,
        options.resolveModelId,
        query,
        options.readLiveItems,
        options.readStartedAtMs
      ),
    selectForContext: (query) => select(query),
    turns: (query) => options.readTurns?.(query) ?? Promise.resolve([]),
  };
}

export function buildJournalEntry(entry: JournalEntryInput): JournalEntry {
  return {
    id: `journal_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    ts: Date.now(),
    ...entry
  };
}
