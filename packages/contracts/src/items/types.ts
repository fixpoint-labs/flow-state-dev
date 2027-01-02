import type { Content } from "./content";
import type { ModelIdentity } from "../types/model-identity";
import type { ResumeAction, SuspensionReason, SuspensionStatus, SuspendForUserKind } from "../types/suspension";

export type { ModelIdentity };

export type ItemStatus = "in_progress" | "completed" | "incomplete" | "failed";

/** Whether an item is sent to the client, and whether it enters model history. */
export type ItemVisibility = {
  client: boolean;
  history: boolean;
};

export type ItemProvenance = {
  blockName: string;
  blockDefinitionId?: string;
  blockInstanceId: string;
  parentBlockInstanceId?: string;
  phase: "main" | "sideChain";
  stepIndex?: number;
  sideChainGroupId?: string;
  attempt?: number;
};

export type OutputItemBase = {
  /**
   * Stable identity for the item: usually a fresh random id. Some are derived, such as a keyed
   * data item's (see {@link DataItem.key}) or a tool-call progress item's.
   */
  id: string;
  type: string;
  status: ItemStatus;
  /**
   * When true, the item reaches live SSE consumers but is never persisted to the session log or
   * replayed on reload.
   */
  transient?: boolean;
  requestId: string;
  itemIndex: number;
  provenance: ItemProvenance;
  ts: number;
  /**
   * The `blockInstanceId` of the sequencer or router whose container scope this item was
   * emitted inside, if any.
   */
  ownedBy?: string;
  /**
   * The task this item was emitted under, so concurrent workers attribute correctly. Set when
   * the emitting scope is constructed: from the nearest enclosing scope marked via
   * `ctx._markTaskScope`, or else the action's `taskOf`. Undefined when neither names a task.
   */
  taskId?: string;
  /**
   * Who sees this item. Conversational items (`message`, `reasoning`, `tool_output`) carry it
   * from the producing generator; structural items ignore it and use fixed per-type defaults.
   *
   * - `{ client: true, history: true }`: a normal conversational turn; the default when unset.
   * - `{ client: true, history: false }`: observable work, such as sub-agent output.
   * - `{ client: false, history: true }`: private or injected context.
   * - `{ client: false, history: false }`: trace, devtool only.
   */
  itemVisibility?: ItemVisibility;
  /**
   * Name of the producing agent. Defaults to the generator's block `name` when `itemVisibility`
   * is set. Generators that share a name act as one logical agent.
   */
  agentName?: string;
};

/**
 * How a block's output is recorded. Whether it is `inline` or `structure` follows from how the
 * block was built, not from comparing values at run time.
 *
 * - `inline`: new content, from generators, handlers and transforms (`.map`, `connectOutput`).
 * - `structure`: a container of nested values, from `.stepAll`, `.parallel` and `.forEach`.
 * - `omitted`: a value left out of the record. See {@link OmittedValue}.
 */
export type BlockValue<T = unknown> =
  | { kind: "inline"; value: T }
  | { kind: "structure"; shape: StructureShape }
  | OmittedValue;

/**
 * What the record holds in place of a value it left out: a block output or tool result over the
 * server's `maxRecordedValueBytes` (256 KiB by default) once serialized, or one that cannot be
 * serialized. The run itself keeps the real value; the log, the stream and later prompts see
 * this. A resume that would need the value fails with `RECORDED_VALUE_OMITTED`.
 */
export type OmittedValue = {
  kind: "omitted";
  /** Serialized UTF-8 size in bytes, or `null` when the value could not be serialized. */
  bytes: number | null;
  /** The first 512 characters of the serialized value. */
  preview: string;
};

/**
 * {@link BlockValue} plus the internal `ref` case: the output is another item's content
 * unchanged, as from `.step`, `.sideChain`, `.tap`, routers and `.rescue`. A `ref` always
 * points at an item that bears content, never at another ref: the executor flattens as it
 * emits.
 */
export type BlockValueInternal<T = unknown> =
  | { kind: "inline"; value: T }
  | { kind: "ref"; sourceItemId: string }
  | { kind: "structure"; shape: StructureShape }
  | OmittedValue;

/**
 * Shape of a `structure` BlockValue. Entries use the internal type because they may contain
 * refs.
 */
export type StructureShape =
  | { container: "array"; entries: BlockValueInternal<unknown>[] }
  | { container: "object"; entries: Record<string, BlockValueInternal<unknown>> };

/**
 * One resource-load record for a block dispatch, or for the request's entry block when the flow
 * or action loaded it. Trace-only. Repeated cache hits are combined through `count`.
 */
export type ResourceLoadRecord = {
  /** The storage key, or the prefix (e.g. `"files/"`) for a collection list or count. */
  storageKey: string;
  scope: "session" | "user" | "org";
  /** Which load path produced this record. */
  source: "flow-eager" | "action-eager" | "block-eager" | "lazy";
  /** Wall time of the store round-trip in ms, summed across combined records. */
  durationMs: number;
  /** true = served from the in-memory cache; false = real store fetch. */
  cacheHit: boolean;
  /** The collection method that triggered a read. Absent for preloads. */
  accessor?: "get" | "getOptional" | "list" | "count";
  /** Number of identical records collapsed into this one (default 1). */
  count: number;
  /** Raw `.md` source when this resource's content is template-rendered. */
  templateSource?: string;
};

/**
 * One question as recorded on an evaluator's `block_trace` row: its type, its instructions, and
 * its options (choice), levels (score) or true/false descriptions (boolean).
 */
export type EvaluatorTraceQuestion = {
  type: "choice" | "score" | "boolean";
  instructions: unknown;
  criteria?: unknown;
};

/**
 * The record of one block's execution. Emitted at block start as `in_progress` and updated in
 * place, under one id, as the connected input, model details, output, error and timing become
 * known. `input.source` says where the raw input came from; `input.connected` is set only when
 * `connectInput` changed it. Streamed but not persisted for a `transient` block.
 */
export type BlockTraceItem = OutputItemBase & {
  type: "block_trace";
  blockName: string;
  blockKind: "generator" | "evaluator" | "handler" | "sequencer" | "router";
  blockInstanceId: string;
  status: "in_progress" | "completed" | "failed" | "planned";
  /**
   * Resolved identity of the model that ran, for generator and evaluator blocks, where
   * `generator.model` and `modelUsage.model` hold the requested string. Set even when the
   * generator emits no items. Absent when it errored before a model call returned.
   */
  model?: ModelIdentity;
  input?: {
    source: BlockValueInternal<unknown>;
    connected?: unknown;
  };
  output?: BlockValueInternal<unknown>;
  generator?: {
    model: string;
    tools: string[];
    prompt: string;
    user?: unknown[];
    history?: unknown[];
    /** Raw `.md` source, when the prompt came from a PromptFile. */
    templateSource?: string;
    /** Parsed, validated frontmatter, when the prompt came from a PromptFile. */
    templateFrontmatter?: Record<string, unknown>;
  };
  /**
   * What an evaluator block asked: the requested model (`provider/modelId` for a model
   * instance) and the questions, keyed by id. Absent for other kinds.
   */
  evaluator?: {
    model: string;
    questions: Record<string, EvaluatorTraceQuestion>;
  };
  modelUsage?: {
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    providerMetadata?: Record<string, Record<string, unknown>>;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
  };
  /**
   * The harness runs this block settled, each as its harness reported it. Only on a completed
   * block. A continuation replays the block without re-running it, and counts that spend from
   * here.
   */
  harnessSpend?: Array<{
    harness: string;
    inputTokens: number | null;
    outputTokens: number | null;
    costUsd: number | null;
    billing: "api-key" | "subscription" | null;
  }>;
  /**
   * Resource loads from this block's dispatch: eager preloads and reads inside `execute()`. The
   * request's entry block also carries the flow's and action's own. Present only when trace
   * observability is on and something loaded.
   */
  resourceLoads?: ResourceLoadRecord[];
  /**
   * Keys this block declares at build time (`ownDeclaredResources`), to compare with what
   * loaded. Present only when trace observability is on.
   */
  declaredResources?: string[];
  startedAt?: number;
  completedAt?: number;
  duration?: number;
  /**
   * `true` when the block threw and a `.rescue()` handler produced its output. Recorded even
   * with trace observability off, so a resume keeps `ctx.wasRescued()` unchanged.
   */
  rescued?: true;
  /**
   * `true` on the smaller completion record written when trace observability is off: identity,
   * output, `rescued`, and `modelUsage` without provider metadata, so a continuation still
   * counts what the block spent.
   */
  lean?: true;
  error?: {
    message: string;
    code?: string;
    /**
     * Structured detail attached at failure time: `rawOutput`, `issues` and `phase` for a
     * generator's output-validation failure, or an author's `FlowError.details` verbatim.
     */
    details?: Record<string, unknown>;
  };
};

/** Tool result emitted when a block executes as a tool within a generator. */
export type ToolOutputItem = OutputItemBase & {
  type: "tool_output";
  blockName: string;
  output: unknown;
  /**
   * What the tool's `mapModelOutput` gave the model, computed once when the tool settled. A
   * resume reads it back instead of running the mapper again, whose result could have changed.
   * Absent when the tool has no mapper, on the SDK-owned tool path, and on older items; read
   * `output` then.
   */
  modelOutput?: unknown;
  /**
   * Set instead of `output` and `modelOutput` when either was over the record limit or could
   * not be serialized. `bytes` is the larger of the two.
   */
  outputOmitted?: OmittedValue;
  /** Resolved identity of the generator that invoked this tool. */
  model?: ModelIdentity;
  toolCall: {
    callId: string;
    /** Framework block name, e.g. `tf.memory/recall`. For display and observability. */
    name: string;
    /**
     * The sanitized name the model called, e.g. `tf_memory_recall`, which satisfies provider
     * name patterns. History replay uses it as `toolName`; absent on older items, where replay
     * uses `sanitizeToolName(name)`.
     */
    alias?: string;
    arguments: string;
    generatorBlock: string;
    /**
     * Model step this call belongs to in the generator's owned tool loop. Keeps a provider call
     * id reused across steps distinct on resume. Absent for `.asTool()` calls and older items,
     * which match by call id only.
     */
    stepNumber?: number;
  };
  /** Present when the tool execution failed (status will be "failed"). */
  error?: {
    message: string;
    /**
     * `"SUSPENSION"` when the tool called `ctx.suspend()`: a resume re-enters its gate. Any
     * other failure stays an error the model reads, and carries the thrown error's own `code`
     * when it has one.
     */
    code?: string;
    /** Structured detail, shaped as `BlockTraceItem.error.details`. */
    details?: Record<string, unknown>;
  };
  /** True when this result came from the tool-result cache instead of a run of the tool. */
  cached?: boolean;
  /** Age of the cached entry in ms. Set only when `cached` is true. */
  cacheAgeMs?: number;
  /**
   * The task whose tool call filled this cache entry, when another task in the same Task Board
   * run reused it.
   */
  sourceTask?: { collectionId: string; taskId: string };
};

export type RouterDecisionItem = OutputItemBase & {
  type: "router_decision";
  routerName: string;
  selectedRoute: string;
};

export type MessageItem = OutputItemBase & {
  type: "message";
  role: "assistant" | "user" | "system" | "developer" | "tool";
  /**
   * Resolved identity of the generator model that produced this message. Absent on a handler's
   * message.
   */
  model?: ModelIdentity;
  /**
   * Why the model stopped a reply that may not be whole: `"length"` when it reached
   * `maxTokens`, `"content-filter"` when the provider's filter stopped it. Absent on a normal
   * reply and on a handler's message, and never sent to a model.
   */
  finishReason?: "length" | "content-filter";
  /**
   * Message content parts. While streaming, each `content.delta` grows `text` in place, so
   * `response.getItems()` shows the latest text; the final `item.done` payload supersedes it.
   * An aborted stream may leave a partial last token in the persisted text.
   */
  content: Content[];
  /**
   * Structured data attached with `ctx.emit.message(text, { metadata })` or returned by an
   * action's `userMessage`, for a client to read instead of parsing `content`. Opaque to the
   * engine and never sent to a model; the emitting package owns its keys. Absent on every
   * generator-emitted message.
   */
  metadata?: Record<string, unknown>;
};

export type ReasoningItem = OutputItemBase & {
  type: "reasoning";
  /** Resolved identity of the generator model that produced this reasoning. */
  model?: ModelIdentity;
  /** Reasoning summary parts, streamed the same way as {@link MessageItem.content}. */
  summary: Content[];
};

/**
 * Structured content at this point in the conversation, emitted with `ctx.emit.data(dataType,
 * value)`. Code reads it back by `dataType`; a client draws it only when it registers a
 * renderer for that `dataType`.
 *
 * Reaches the client and not model history by default; `itemVisibility` overrides that.
 */
export type DataItem = OutputItemBase & {
  type: "data";
  /** What kind of record this is, e.g. `"task-change"`. Readers match on it. */
  dataType: string;
  /** The record. Replaced wholesale, never merged, on a keyed re-emission. */
  value: Record<string, unknown>;
  /**
   * Stable identity chosen by the caller; the item's `id` derives from it. Keyed emissions upsert:
   * the persisted record holds one entry per `(requestId, key)` and `value` is replaced, not
   * merged. The SSE event log still appends each emission.
   */
  key?: string;
};

/**
 * Visual grouping emitted by sequencers and routers that declare a `container` config:
 * `item.added` as the scope opens, `item.updated` with status and timing as it closes, then
 * `item.done`.
 */
export type ContainerItem = OutputItemBase & {
  type: "container";
  blockName: string;
  component?: string;
  label?: string;
  metadata?: Record<string, unknown>;
  /** Wall-clock time the sequencer/router scope opened. */
  startedAt?: number;
  /** Wall-clock time the scope closed (success or failure). */
  completedAt?: number;
  /** `completedAt - startedAt`, in ms. */
  duration?: number;
  /** Set on failure with the throwing error's message. */
  error?: { message: string };
};

export type StatusItem = OutputItemBase & {
  type: "status";
  message: string;
  detail?: unknown;
  /** When false, the client may send new actions even though the stream is still open. */
  blocked?: boolean;
  /** Number of background work tasks still running. */
  sideChainTasks?: number;
};

/**
 * Shared base for `state_change` and `resource_change`, which clients use as cues to refetch.
 * Not a member of `OutputItem`. Each leaf narrows the fields here, since an intersection can
 * narrow but not widen.
 */
export type InvalidationItem = OutputItemBase & {
  scope: "request" | "session" | "user" | "org" | "block_instance";
  delta?: unknown;
  version?: number;
};

export type StateChangeItem = InvalidationItem & {
  type: "state_change";
  blockInstanceId?: string;
  operation: "patch" | "set" | "increment" | "push" | "delete_key" | "atomic";
  path?: string;
  version: number; // re-declared: required for state changes
};

export type ResourceChangeItem = InvalidationItem & {
  type: "resource_change";
  // Narrowed: resource changes never carry block_instance scope.
  scope: "request" | "session" | "user" | "org";
  resourcePath: string;
  changeType: "created" | "updated" | "deleted";
};

export type ErrorItem = OutputItemBase & {
  type: "error";
  message: string;
  code?: string;
  /**
   * Structured detail attached at failure time, shaped as `block_trace.error.details`. May
   * carry `cause` (the serialized cause chain), or the fetch tool's `httpStatus`,
   * `responseBody` and `errorType`.
   */
  details?: Record<string, unknown>;
};

/** Source reference emitted by provider-native tools (e.g., web search). */
export type SourceItem = OutputItemBase & {
  type: "source";
  sourceType: "url";
  sourceId: string;
  url: string;
  title?: string;
  providerMetadata?: Record<string, Record<string, unknown>>;
  /** Resolved identity of the generator model that produced this source. */
  model?: ModelIdentity;
};

/**
 * Full state snapshot at a step boundary, for the devtool and for durable checkpoints. Later
 * emissions with the same `key` update the entry in place. The owning block is in `provenance`.
 */
export type StateSnapshotItem = OutputItemBase & {
  type: "state_snapshot";
  /** The sequencer's `blockInstanceId`. */
  key: string;
  stepName: string;
  stepIndex: number;
  state: unknown;
  /** Monotonic write counter for this sequencer instance. */
  version: number;
  /**
   * When true, also written to `stores.checkpoints`, which a resume reads. Otherwise
   * stream-only.
   */
  durable: boolean;
  /**
   * The sequencer's final emission (success, error or cancellation): its checkpoint is deleted
   * rather than written.
   */
  terminal?: boolean;
  /**
   * The wait this snapshot was written for, holding the state as it stood there. Absent on
   * step-boundary snapshots.
   */
  suspensionId?: string;
};

/**
 * Replay-only record of one tool-calling step of a generator's owned loop, written before its
 * tools are dispatched, one per step. It is the only durable record of the step's assistant
 * turn, so a resume can rebuild it, or recover a crash before any `tool_output`, without
 * calling the model again.
 *
 * Trace visibility: it never reaches a client or model history. `collapseToCanonicalLog` keeps
 * it, so it survives across resumes.
 */
export type GeneratorStepItem = OutputItemBase & {
  type: "generator_step";
  /** The generator block's logical instance id (`${requestId}:${path}:${attempt}`). */
  blockInstanceId: string;
  /** 0-based index of this model step within the generator's owned loop. */
  stepNumber: number;
  /** The step's buffered pre-tool assistant text/reasoning, when any. */
  text?: string;
  /** The step's full requested tool-call array, in call order. */
  toolCalls: Array<{
    toolCallId: string;
    /** Framework block name of the called tool. */
    toolName: string;
    /** Model-facing disambiguated alias the tool was compiled under. */
    alias: string;
    /** Parsed call arguments as issued by the model. */
    arguments: unknown;
  }>;
  /**
   * The compiled initial messages, on step 0 only. A resume reads them instead of re-running
   * resolvers whose state may have changed.
   */
  prelude?: unknown[];
  /**
   * The number of leading system-prefix messages in `prelude`, on step 0 only. A resume's
   * `prepareStep` slices by this length, because a freshly assembled prefix can differ.
   */
  systemPrefixCount?: number;
};

/**
 * Emitted when a block calls ctx.suspend() in a durable action, with what a client needs to
 * render a resume UI. Client-visible, not in model history, and persisted.
 */
export type SuspensionItem = OutputItemBase & {
  type: "suspension";
  suspensionId: string;
  suspensionStatus: SuspensionStatus;
  reason: SuspensionReason;
  /**
   * What `ctx.suspendForUser` asked for. Absent on a raw `ctx.suspend` and on older items, so
   * read it with `suspendForUserKindOf`, which falls back to the reason.
   */
  kind?: SuspendForUserKind;
  /** When the suspension stops waiting (ms epoch). Absent when it has no deadline. */
  expiresAt?: number;
  /**
   * Short heading; `message` is then its body, and may be markdown. When absent, head the
   * suspension with `message`.
   */
  title?: string;
  message: string;
  data?: Record<string, unknown>;
  resumeSchema?: Record<string, unknown>;
  render?: { component: string; props?: Record<string, unknown> };
  resumeData?: unknown;
  /**
   * Resolution actions this suspension permits (e.g. `["submit", "skip"]`). Renderers show a
   * control only for an action listed here.
   */
  allow: ResumeAction[];
  /**
   * The block that suspended, since the item's own provenance is the runtime's. A resume
   * matches the `ctx.suspend()` call to it.
   */
  blockInstanceId?: string;
};

/**
 * Emitted right after the {@link SuspensionItem} it resolves, when the same request continues.
 * Client-visible, not in model history, and persisted.
 *
 * `resumeData` is the payload `ctx.suspend()` returns. Clients can see it, so don't put secrets
 * there.
 */
export type SuspensionResumeItem = OutputItemBase & {
  type: "suspension_resume";
  /** The suspension this continuation resolves. */
  suspensionId: string;
  /** How the suspension was resolved. Reuses the suspension status vocabulary. */
  resolution: SuspensionStatus;
  /** Identity that resolved the suspension (the resume endpoint's `resumedBy`). */
  resolvedBy?: string;
  /** The typed payload injected on resume — what `ctx.suspend()` returns. */
  resumeData?: unknown;
  /** When the suspension was resolved (ms epoch). */
  resolvedAt: number;
};

/**
 * Emitted when a durable action re-enters after a crash mid-execution. Marks where the prior
 * log ends and the live re-run begins. No suspension is involved. Client-visible, not in model
 * history, and persisted.
 */
export type ContinuationItem = OutputItemBase & {
  type: "continuation";
  /** Why re-entry happened. */
  trigger: "recovery";
  /**
   * Items already in the log at re-entry, including any partial rows, not only replayed
   * outputs.
   */
  priorItemCount: number;
  /** Logical block path where live execution resumed (the in-flight block re-run). */
  resumedAtPath?: string;
  continuedAt: number;
};

export type OutputItem =
  | MessageItem
  | ReasoningItem
  | ToolOutputItem
  | DataItem
  | ContainerItem
  | SourceItem
  | StatusItem
  | ErrorItem
  | StateChangeItem
  | ResourceChangeItem
  | SuspensionItem
  | SuspensionResumeItem
  | ContinuationItem;
