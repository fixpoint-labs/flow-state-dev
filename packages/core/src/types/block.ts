import { z, type ZodTypeAny } from "zod";
import type {
  OrgScopeHandle,
  RequestScopeHandle,
  SessionScopeHandle,
  UserScopeHandle
} from "./scope";
import type { AnyResourceRef, DefinedResource, ResourceRef } from "./resource";
import type { DefinedResourceCollection, ResourceCollectionRef } from "./resource-collection";
import type { ProjectedResourceCollectionRef } from "./projected-resource-collection";
import type { ScopeStateOps } from "./state";
import type { ScopeType } from "./scope";
import type { ModelResolver } from "./model";
import type { TokenCounter } from "./tokens";
import type { RequestHost } from "./request-host";
import type { ToolsConfig } from "./flow";
import type { DispatchAddress, DispatchSeam } from "./dispatch";
import { DISPATCH_SEAM } from "./dispatch";
import type { RequestEndSeam, RequestSpendSeam } from "./request-end";
import { REQUEST_END_SEAM, REQUEST_SPEND_SEAM } from "./request-end";
import { ATTACHMENT_SEAM, type AttachmentSeam } from "./attachment-seam";
import { USER_ATTACHMENT_SEAM, type UserAttachmentSeam } from "./user-attachment-seam";
import { REQUEST_RESUME_SEAM, type RequestResume } from "./request-resume";
import { BOARD_NOTICE_SEAM, BOARD_READ_SEAM, type BoardNoticeSeam, type BoardReadSeam } from "./board-notice";
import type { TracingLevel } from "../helpers/tracing-level";
import type { ReplayLog } from "../blocks/internal/replay-log";
import type { HookDeclaration, HookFillsConfig, HookPoint } from "../hooks/define-hook";
import type { Content } from "../items/content";
import type {
  ItemVisibility,
  BlockValueInternal,
  StructureShape,
  BlockTraceItem,
  OutputItem,
  RouterDecisionItem,
  StateSnapshotItem
} from "../items/types";
import type { RuntimeItem } from "../items/internal";
import type { JsonObject } from "../schema/common";
import type { GeneratorModelResult, GeneratorModelUsage, ModelAccount, ModelIdentity } from "./model";

/**
 * The five block kinds. `handler` runs code, `generator` asks a model to write,
 * `evaluator` asks an evaluation model typed questions, and `sequencer` and
 * `router` compose other blocks.
 */
export type BlockKind = "handler" | "generator" | "evaluator" | "sequencer" | "router";

/**
 * Phase tag for {@link BlockContext._runtimeHooks.onBlockTraceCapture}. Each patches the
 * block's one `block_trace` item:
 *
 * - `added`: at block start, before `connectInput`. Creates the item as `in_progress` with its
 *   input source.
 * - `input`: after `connectInput`, only when the connector changed the value.
 * - `generator`: once a generator's config is resolved. Last write wins across chained model
 *   calls.
 * - `evaluator`: once the question set is known, before the model is resolved.
 * - `output`: at completion. Patches the result, then triggers item.done.
 */
export type BlockTraceCapturePhase = "added" | "input" | "generator" | "evaluator" | "output";

/**
 * Payload for one phase of {@link BlockContext._runtimeHooks.onBlockTraceCapture}. The handler
 * reads the fields {@link BlockTraceCapturePhase} lists for that phase.
 */
export type BlockTraceCapturePayload = {
  phase: BlockTraceCapturePhase;
  data: {
    status?: BlockTraceItem["status"];
    blockName?: string;
    blockKind?: BlockTraceItem["blockKind"];
    blockInstanceId?: string;
    input?: { source: import("../items/types").BlockValueInternal<unknown>; connected?: unknown };
    output?: import("../items/types").BlockValueInternal<unknown>;
    generator?: BlockTraceItem["generator"];
    evaluator?: BlockTraceItem["evaluator"];
    modelUsage?: BlockTraceItem["modelUsage"];
    /** `output` phase: the harness runs the block settled. */
    harnessSpend?: BlockTraceItem["harnessSpend"];
    model?: BlockTraceItem["model"];
    /**
     * Accessor keys the block declares at build time (`ownDeclaredResources`), stamped at the
     * `added` phase so declared and loaded resources can be compared.
     */
    declaredResources?: string[];
    startedAt?: number;
    completedAt?: number;
    duration?: number;
    /** `output` phase: the block's output came from a `.rescue()` handler. */
    rescued?: true;
    error?: { message: string; code?: string };
  };
};

export type ExecutionParent = {
  name: string;
  kind: BlockKind;
  instanceId: string;
  parentInstanceId?: string;
  transient?: boolean;
  stateSchema?: ZodTypeAny;
  /** The input value passed to this block when it was executed — what its children read as `ctx.parent.input`. */
  input?: unknown;
  /**
   * Structural path for deterministic instance ids: slash-delimited `{op}[{index}]` segments
   * rooted at `root`, such as `root/step[0]/iter[2]`. Becomes the child's
   * `_blockIdentity.blockPath`.
   */
  path?: string;
  /** Execution phase. Nested scopes inherit it unless they set their own. */
  phase?: "main" | "sideChain";
  container?: {
    component?: string;
    label?: string;
    metadata?: Record<string, unknown>;
  };
};

/** What `ctx.emit.message` takes beside the message's text or content. */
export type EmitMessageOptions = {
  itemVisibility?: ItemVisibility;
  agentName?: string;
  transient?: boolean;
  /**
   * Structured data the message item carries as `metadata`, for a client to
   * read instead of parsing the text. Opaque to the engine and never sent to a
   * model; the emitting package owns its keys and exports their reader.
   */
  metadata?: Record<string, unknown>;
};

/** What `ctx.emit.data` takes beside the record's `dataType` and `value`. */
export type EmitDataOptions = {
  /** Stable identity for the keyed-snapshot pattern. See {@link DataItem.key}. */
  key?: string;
  /**
   * Who the item reaches. Absent means the data default: the client, not
   * model history. Not inherited from an enclosing generator.
   */
  itemVisibility?: ItemVisibility;
  agentName?: string;
  /** Defaults to `false` (persisted). */
  transient?: boolean;
};

export interface ResponseEmitterHandle {
  emit(event: unknown): void | Promise<void>;
  /**
   * The items emitted to this response so far, in stream order. Every non-transient and
   * in-progress item is included; of the done transient items, only the most recent
   * `maxBufferSize` (default 10,000) are retained.
   */
  getItems(): readonly RuntimeItem[];
  /**
   * O(1) next `itemIndex` for this response: its starting index plus every item it has tracked,
   * including done transient items `getItems()` no longer retains, so it never moves backwards
   * or reissues an index.
   */
  getItemCount(): number;
  /**
   * Subscribe to later item transitions: `"added"` for a new item, `"updated"` for an in-place
   * mutation, `"done"` for a terminal status. Returns an unsubscribe function, which callers
   * must invoke.
   *
   * With `options.filter`, the listener fires only for items the filter accepts. The filter
   * runs per event per listener, so it must be cheap. A filter that throws is logged
   * (`response.subscribeToItems.filter_threw`) and the listener still fires, so the bug is not
   * hidden as a `.waitForCondition` timeout.
   */
  subscribeToItems(
    listener: (item: RuntimeItem, kind: "added" | "updated" | "done") => void,
    options?: {
      filter?: (item: RuntimeItem, kind: "added" | "updated" | "done") => boolean;
    }
  ): () => void;
}

export type StateRef<TState extends object = Record<string, unknown>> = {
  name: string;
  instanceId: string;
  state: Readonly<TState>;
  /** The input value that was passed to this sequencer when it was executed. */
  input: unknown;
} & Pick<
  ScopeStateOps<TState>,
  | "patchState"
  | "setState"
  | "incState"
  | "pushState"
  | "setStateRecord"
  | "deleteStateRecord"
  | "atomicState"
>;



export type BlockResult<TOutput> =
  | { status: "not_started" }
  | { status: "running" }
  | { status: "completed"; output: TOutput }
  | { status: "failed"; error: Error };

/**
 * Instance-level settings, read inside blocks via `ctx.settings` and supplied by
 * `createFlowState({ settings })`. Empty by default; declare your own keys by declaration
 * merging:
 *
 * ```ts
 * declare module "@flow-state-dev/core" {
 *   interface FlowStateSettings {
 *     sandbox: { type: "local" | "vercel" | "memory" };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FlowStateSettings {}

/**
 * The one member of the running flow instance a block may read: the copy's create-time config
 * bag. Exposing the whole instance would let a block step around the claim and dispatch gates
 * built on the action and task maps.
 *
 * A compile-time contract only: the engine's context object carries the whole `FlowInstance`
 * under `flow`, so a cast still reaches it. `test/block-context-boundary.type-test.ts` fails if
 * the declared surface widens.
 */
export type FlowContextView<
  TConfig extends object = Readonly<Record<string, unknown>>
> = {
  /**
   * The settings this copy of the flow was created with, parsed against the flow's
   * `configSchema`. `{}` for a flow that declares none. Frozen shallowly: a nested object is
   * not.
   */
  readonly config: TConfig;
};

/**
 * A block's view of the config bag: the shape it declared with `flowConfigSchema`, or an open
 * read-only record when it declared nothing.
 */
export type InferFlowConfigFromSchema<TSchema extends ZodTypeAny | undefined> =
  TSchema extends ZodTypeAny
    ? z.infer<TSchema> extends object
      // `Readonly` at the top level only, matching the runtime's shallow freeze.
      ? Readonly<z.infer<TSchema>>
      : Readonly<Record<string, unknown>>
    : Readonly<Record<string, unknown>>;

/** One model result as `onGeneratorModelResult` reports it. */
export interface GeneratorModelResultPayload {
  model: string;
  usage?: GeneratorModelUsage;
  providerMetadata?: GeneratorModelResult["providerMetadata"];
  /** Resolved identity of the model that produced this result. */
  identity?: ModelIdentity;
  /** The account the call was paid from. Counted in the spend ledger, never put on a trace row. */
  account?: ModelAccount;
  /**
   * Where this report counts. Absent: on the block's trace row and in the request's spend
   * ledger, as one model call. `"ledger"`: the ledger only, for a finished step of a multi-step
   * run, so a run that later suspends or fails keeps it. `"trace"`: the trace row only, for a
   * multi-step run's aggregate. A capture that records the row ignores `"ledger"` reports and
   * forwards every report.
   */
  countsIn?: "ledger" | "trace";
}

export interface BlockContext<
  TRequestState extends object = Record<string, unknown>,
  TSessionState extends object = Record<string, unknown>,
  TUserState extends object = Record<string, unknown>,
  TOrgState extends object = Record<string, unknown>,
  TResources extends Record<string, AnyResourceRef> = Record<string, AnyResourceRef>,
  TSequencerState extends object = Record<string, unknown>,
  TParentInput = unknown,
  // The default is the open target map, so a helper typed plain `BlockContext` accepts a block
  // whatever targets it declared. A block with no targets passes `undefined`, which reads as a
  // closed `Record<string, never>`.
  TTargets extends Record<string, ZodTypeAny> | undefined = Record<string, ZodTypeAny>,
  // Mixin helper namespaces, from the `uses` array.
  TMixinFns extends Record<string, Record<string, (...args: any[]) => any>> = {},
  // This block's own state (`stateSchema`) and its immediate parent's (`parentStateSchema`).
  // Last, like `TFlowConfig`, so positional `BlockContext<...>` usages stay valid.
  TSelfState extends object = Record<string, unknown>,
  TParentState extends object = Record<string, unknown>,
  // The config bag, typed from this block's `flowConfigSchema`.
  TFlowConfig extends object = Readonly<Record<string, unknown>>,
> {
  request: RequestScopeHandle<TRequestState>;
  session: SessionScopeHandle<TSessionState>;
  user: UserScopeHandle<TUserState>;
  org?: OrgScopeHandle<TOrgState>;
  sequencer?: StateRef<TSequencerState>;

  /**
   * This block's own request-scoped state, if it declared `stateSchema`. Namespaced by block,
   * so field names cannot collide across blocks.
   *
   * A router should only read it: a durable router's `execute` re-runs on resume, so write from
   * a preceding `.tap(handler)` instead.
   */
  self?: StateRef<TSelfState>;

  /**
   * Instance-level settings declared on `createFlowState({ settings })`.
   * Read-only. Typed via declaration merging into {@link FlowStateSettings}.
   */
  settings: FlowStateSettings;

  /**
   * The app's data root, `<working root>/.flow-state/data/<app>/`, as its host
   * named it (`createFlowState({ dataRoot })`), or the working directory's
   * `app` folder when it named none. Read-only. Absent only where no engine
   * built the context (a test harness): a block then falls back to
   * `flowStateDataPath(process.cwd(), "app")` from `@flow-state-dev/core/flow-state-dir`.
   */
  readonly dataRoot?: string;

  /**
   * In a view's run, the change it may answer for and the call that answers for just those rows
   * (`ctx.view.partial`). Absent outside a view.
   */
  view?: import("./view").ViewRunContext;

  /**
   * The running flow copy's create-time config bag, `ctx.flow.config`, and nothing else. Two
   * registered copies of one definition read different values here, where `ctx.settings` is one
   * shape for the whole process. Frozen for the copy's life: state a block writes belongs in
   * instance-isolated state.
   *
   * Typed from this block's own `flowConfigSchema`, which also makes the flow refuse when it
   * cannot supply what the block declared.
   */
  flow: FlowContextView<TFlowConfig>;

  /**
   * Every resource declared by this block, its flow, or a mixin it uses, by accessor key. Each
   * resource's own `scope` decides where reads and writes go.
   */
  resources: import("./resource").ResourceRegistry<TResources>;

  /**
   * The immediate parent block, if any: its name, kind, and the input it was called with.
   *
   * When this block declares `parentStateSchema` and the parent has a `stateSchema`, it also
   * carries the parent's state operations, such as `ctx.parent.pushState(...)`. They are absent
   * (guard with `?.`) when the parent declares no state.
   */
  parent?: {
    name: string;
    kind: BlockKind;
    input: TParentInput;
  } & Partial<StateRef<TParentState>>;

  response: ResponseEmitterHandle;
  signal: AbortSignal;
  resolveModel: ModelResolver;

  /**
   * The flow's token counter, the one the engine packs history with: `defineFlow({ tokenCounter
   * })`, else `estimateTokenCounter`. Absent outside an engine run; fall back to
   * `estimateTokenCounter`.
   */
  tokenCounter?: TokenCounter;

  getTarget<TState extends object = Record<string, unknown>>(
    name: string
  ): StateRef<TState> | undefined;

  getBlockOutput<TBlock extends BlockDefinition>(
    block: TBlock
  ): BlockOutput<TBlock> | undefined;

  getBlockResult<TBlock extends BlockDefinition>(
    block: TBlock
  ): BlockResult<BlockOutput<TBlock>>;

  /**
   * Whether `target`, a prior sibling in the current sequencer run, recovered an error through
   * its own `.rescue()` handler. Query the block that owns the `.rescue()`, not the inner step
   * that threw. Under `.loopBack` the most recent run of the block is read.
   *
   * Returns `false` when the block did not rescue, never ran, is not in the current scope, or
   * when called outside a sequencer. Never throws.
   */
  wasRescued(target: string | BlockDefinition<any, any>): boolean;

  targets: InferTargetStatesFromSchemas<TTargets>;

  /**
   * Mixin helper functions, keyed by mixin name. Each mixin's fns(ctx) runs once at block
   * entry; a nested block keeps the names an ancestor already built.
   */
  fns: TMixinFns;

  /** Emits client-visible items. */
  emit: {
    /**
     * Emit a chat message item. Persisted by default, whatever the block's own `transient` flag
     * says; `{ transient: true }` makes it stream-only.
     */
    message: {
      (
        text: string,
        options?: EmitMessageOptions
      ): void;
      (
        content: Content[],
        options?: EmitMessageOptions
      ): void;
    };
    /**
     * Emit a data item: structured content at this point in the conversation. Code reads it
     * back by `dataType`; a client draws it only when it registers a renderer for that
     * `dataType`.
     *
     * Persisted by default. Reaches the client and not model history unless `itemVisibility`
     * says otherwise; an enclosing generator's visibility is not inherited.
     *
     * A stable `key` upserts: one entry per `(requestId, key)`, `value` replaced on each
     * emission.
     */
    data: (
      dataType: string,
      value: Record<string, unknown>,
      options?: EmitDataOptions
    ) => void;
    /**
     * Update the request's single status slot, which clients render as one in-flight indicator.
     * A string (including `""`) sets it; an unchanged value is not re-emitted. `undefined`
     * keeps the current value, to update only `blocked` or `sideChainTasks`.
     *
     * Live-only by default; `{ transient: false }` persists the item.
     */
    status: (
      message: string | undefined,
      options?: { blocked?: boolean; sideChainTasks?: number; transient?: boolean }
    ) => void;
    /** @internal Used by framework auto-emitters. */
    trace: {
      blockTrace: (item: BlockTraceItem) => void;
      routerDecision: (item: RouterDecisionItem) => void;
      stateSnapshot: (item: StateSnapshotItem) => void;
    };
  };

  /**
   * Runtime metadata for the current request, such as client-supplied `metadata` passed through
   * `sendAction`. Undefined in test harnesses.
   */
  requestRuntime?: {
    metadata?: Record<string, unknown>;
    /** When the request started, in epoch ms: the same value on every attempt, resume and replay of it. */
    startedAtMs?: number;
  };

  /** 0-indexed retry attempt for the currently-executing block. */
  attempt?: number;

  /**
   * Stable idempotency key for the currently-executing block, `${requestId}:${blockPath}`:
   * identical across retries of the same step within a request, so it can be passed to an
   * external API that accepts one. `retryRequest` creates a new request id and so a new key.
   */
  idempotencyKey?: string;

  /**
   * Run `fn` once per `(requestId, key)` and memoize its result on the request store. Later
   * calls, from a retry or a re-entry in the same request, return the stored value; concurrent
   * in-process calls with the same key share one promise. A new request, including one from
   * `retryRequest`, starts empty. Throws when the result is not JSON-serializable.
   */
  runOnce?<T>(key: string, fn: () => Promise<T>): Promise<T>;

  /**
   * Suspend execution and wait for external input. On first call, throws a SuspensionError that
   * the sequencer catches at the step boundary; on resume, returns the resume data. Throws
   * outside a durable sequencer.
   */
  suspend?(options: import("../errors/suspension-error").SuspendOptions): Promise<unknown>;

  /**
   * Stop the request until the user answers: an approval, a review or an input. Returns the
   * answer, or `{ cancelled: true }` when the task was cancelled while it waited. At its
   * deadline a review or an input throws `SuspensionTimeoutError`, and an approval reads as a
   * no. With no `deadline` it takes the host's setting for a user's stop, else waits until
   * answered, stopped or cancelled. Needs durable execution, as `suspend` does.
   */
  suspendForUser: import("./suspend-for-user").SuspendForUser;

  /**
   * Save a checkpoint now. Checkpoints are automatic at sequencer step boundaries; use this for
   * finer-grained recovery within one expensive step. Only available in durable contexts.
   */
  saveCheckpoint?(): Promise<void>;

  /**
   * @internal Run the fills the flow resolved for one of `owner`'s own lifecycle points
   *   (`blockCompleted`, `blockErrored`), as children at `path`. Absent in a hand-built
   *   context, where no flow resolved any fill.
   */
  _runHook?(owner: BlockDefinition<any, any>, declaration: HookDeclaration, value: unknown, path: string): Promise<void>;

  /**
   * @internal The fills the flow resolved for the hook block `block`, in order, and the name of
   *   the block that places it. Refuses a hook block the build walk never reached. Absent in a
   *   hand-built context, so a hook block there runs none.
   */
  _hookFills?(block: BlockDefinition<any, any>): { readonly fills: readonly BlockDefinition<any, any>[]; readonly placedBy?: string };

  /** @internal Write one `warn` for a failed fill to the request's logger. Absent where there is none. */
  _reportHookFill?(context: Record<string, unknown>): void;

  /** @internal Server-side instrumentation hooks. */
  _runtimeHooks?: {
    onBlockStart?: (blockName: string, blockKind: string, input: unknown, transient?: boolean) => void;
    onBlockComplete?: (blockName: string, blockKind: string, output: unknown, durationMs: number, transient?: boolean) => void;
    onBlockError?: (blockName: string, blockKind: string, error: unknown, durationMs: number, transient?: boolean, ctx?: BlockContext) => void;
    /**
     * Fired when a router selects a route, before the branch dispatches. The router awaits the
     * returned promise, so a suspension inside the branch can never persist before its
     * `router_decision` trace item.
     */
    onRouteSelected?: (routerName: string, selectedBlockName: string, blockInstanceId?: string) => void | Promise<void>;
    onGeneratorModelResult?: (payload: GeneratorModelResultPayload) => void;
    /**
     * Fired as the AI SDK starts a `providerTools` entry it runs itself, inside the model call.
     * Such a tool writes no item until the step ends.
     */
    onProviderToolStart?: () => void;
    /**
     * Fires at each {@link BlockTraceCapturePhase} the block goes through: `input`, `generator` and
     * `evaluator` are conditional, so never wait for all of them. Receives the firing block's
     * context because one hook closure serves nested blocks, which it tells apart by
     * `_blockIdentity`.
     */
    onBlockTraceCapture?: (payload: BlockTraceCapturePayload, ctx: BlockContext) => void;
  };

  /** @internal Current block's identity within the execution chain. */
  _blockIdentity?: {
    blockName: string;
    blockKind?: BlockKind;
    blockInstanceId: string;
    parentBlockInstanceId?: string;
    ownedBy?: string;
    /**
     * The active task for this scope, from the nearest enclosing scope marked via
     * `_markTaskScope`. Stamped onto every item this scope emits as `OutputItem.taskId`.
     */
    taskId?: string;
    /** "sideChain" for side-chain scopes, "main" otherwise. */
    phase?: "main" | "sideChain";
    /**
     * Structural path to this block, used to derive children's instance ids. See
     * ExecutionParent.path for the format.
     */
    blockPath?: string;
    /** 0-indexed retry attempt for this block's execution. */
    attempt?: number;
    /**
     * The originating block's `transient` flag. Auto-emission hooks copy it onto bookkeeping
     * items, so they stream live but are not persisted.
     */
    transient?: boolean;
  };

  /**
   * @internal Runs a nested block with parent-chain metadata. `signalOverride` sets
   *   `ctx.signal` for the child scope and its descendants; omitted, they inherit the parent's.
   *   `.sideChain()` passes `_requestSideChainSignal` here.
   *
   * `sideChainSignalOverride` sets the signal the subtree's background dispatches read. It is
   * separate because `signalOverride` includes the transport signal, which side-chain work must
   * outlive. It cannot be passed on a copy of the context: this closure reads the context it
   * was built for.
   */
  _withExecutionScope?<TValue>(
    parent: ExecutionParent,
    execute: (ctx: BlockContext) => Promise<TValue>,
    signalOverride?: AbortSignal,
    sideChainSignalOverride?: AbortSignal
  ): Promise<TValue>;

  /**
   * @internal Register a completed sibling for a block whose output was replayed from the
   *   ReplayLog instead of re-run, so a later sibling's `ctx.getBlockOutput(replayedBlock)`
   *   resolves. Neither runs the body nor emits a trace. `rescued` carries the recorded
   *   `.rescue()` outcome for `ctx.wasRescued()`. Absent in unit contexts.
   */
  _registerReplayedChild?(parent: ExecutionParent, output: unknown, rescued?: boolean): void;

  /**
   * @internal Reserve the next `itemIndex` for a runtime-emitted item, such as
   *   `suspension_resume`. Shares the per-run counter with every other server-emitted item,
   *   seeded from the prior log's length on a same-request continuation. Absent in unit
   *   contexts.
   */
  _reserveItemIndex?(): number;

  /**
   * @internal Emit a data item and await its delivery. Resolves once the item has been added
   *   and completed, and rejects on failure, where `ctx.emit.data` drops it unseen. For a
   *   record whose loss must fail the caller, such as a routing decision.
   *
   * Absent in a hand-built context. A caller that depends on the guarantee must treat absence
   * as a failure, not fall back to `ctx.emit.data`.
   */
  _emitDataAwaited?(
    dataType: string,
    value: Record<string, unknown>,
    options?: EmitDataOptions
  ): Promise<void>;

  /**
   * @internal The message twin of {@link _emitDataAwaited}, with the same guarantee and the
   *   same rule for absence. `role` defaults to `assistant`; `user` records input the flow
   *   received from someone else, such as another worker's message.
   */
  _emitMessageAwaited?(
    text: string,
    options?: EmitMessageOptions & { role?: "user" | "assistant" }
  ): Promise<void>;

  /**
   * @internal Resolve once every item this request has completed so far is written to the
   *   request store. Await an awaited emitter, then this, before a write that says the item is
   *   stored. Absent in a hand-built context.
   */
  _flushItems?(): Promise<void>;

  /**
   * @internal Load an action's or block's declared resources into the per-scope caches at
   *   dispatch. Loads only eager entries not already cached; `loadLazySingles: true` (per-block
   *   dispatch) also loads `prefetchMode: 'lazy'` single resources, so their `.state` is
   *   synchronous inside `execute()`. Lazy collections are never loaded here. Concurrent loads
   *   of one key are single-flight. Absent in unit contexts.
   */
  _loadDeclaredResources?(
    declared: DeclaredResources | undefined,
    options: { loadLazySingles: boolean }
  ): Promise<void>;

  /**
   * @internal Mark the nearest enclosing sequencer scope as belonging to a task, so every item
   *   emitted by descendant scopes constructed after the mark carries the task id. The scope's own
   *   items don't, so mark before building the scopes that do the work. The task-board worker calls
   *   this once per claimed task; marking the scope stays correct under concurrent fan-out and
   *   `loopBack`, where execution paths collide. `null` clears it. Absent in mock contexts.
   */
  _markTaskScope?(taskId: string | null): void;

  /**
   * @internal The current value of the request's status slot. Generator tool dispatch snapshots
   *   and restores it around a tool round, so a tool's `activeStatusMessage` does not outlive
   *   the tool.
   */
  _peekStatus?(): string;

  /**
   * @internal Written by a sequencer's or router's execute right before returning: the
   *   BlockValue kind its `block_trace.output` should carry. Unset means `inline`.
   */
  _blockOutputHint?: BlockOutputHint;

  /**
   * @internal Set by a sequencer or router on a child's context just before invoking it: the
   *   BlockValue for the child's `block_trace` `input.source`. `ref` for a previous step or
   *   fan-in branch that already has an item, `inline` for sequencer-head literals, `structure`
   *   for aggregator inputs.
   */
  _blockInputHint?: BlockValueInternal<unknown>;

  /**
   * @internal Set when a `.rescue()` handler recovers a thrown error. `_withExecutionScope`
   *   stamps it on the block's sibling result, which `wasRescued` reads.
   */
  _didRescue?: boolean;

  /**
   * @internal Per-request pool for `.sideChain()`, `.sideChainIf()` and `.forEachSideChain()`
   *   work. The request executor drains it before every terminal status. Absent in unit tests,
   *   where the sequencer awaits its own side chains.
   */
  _requestSideChainPool?: import("../execution/request-side-chain-pool").RequestSideChainPool;

  /**
   * @internal Background-work abort signal, used in place of `ctx.signal` for side-chain work.
   *   Fires only when the request is explicitly aborted, not on client disconnect or SSE close,
   *   so background generators survive transport teardown. Absent in unit tests, where
   *   `.sideChain()` uses the parent's `ctx.signal`.
   */
  _requestSideChainSignal?: AbortSignal;

  /**
   * @internal Effective tracing verbosity, from `createFlowApiRouter({ tracingLevel })`. Gates
   *   the sequencer's non-durable observability snapshots. Absent, the sequencer uses
   *   `resolveTracingLevel()`.
   */
  _tracingLevel?: TracingLevel;

  /**
   * @internal Per-request single-flight map for cacheable tool calls, from `buildCacheKey` key
   *   to in-flight promise. Created by `wrapToolExecuteWithCache` on the first cacheable call.
   */
  _toolInFlight?: Map<string, Promise<unknown>>;

  /**
   * @internal Resolved identity of the model currently producing this block's output. Written
   *   by the generator block, read by the tool executor.
   */
  _currentModelIdentity?: ModelIdentity;
}

/**
 * The context the engine builds: the public {@link BlockContext} plus the runtime's wiring.
 * Exported from `@flow-state-dev/core/internal` only. A framework package holding a public
 * `ctx` reads these members through the seam readers (such as `requestHostOf`,
 * `dispatchThroughSeam`, `onRequestEnded`), which also accept a hand-built context that carries
 * none.
 */
export interface InternalBlockContext extends BlockContext {
  /**
   * The seam through which a mixin reaches what only the runtime can provide: starting a
   * detached child request, settling the row this request was dispatched for, asking whether
   * dispatched work still runs. Names no store, and takes no identity: a session id a verb
   * accepts is checked to be the running principal's.
   *
   * Optional so a hand-built test context type-checks; a host that executes requests without
   * one fails at construction. Read it with `requestHostOf(ctx)`, or `requireRequestHost(ctx)`,
   * which throws by name when it is absent.
   */
  requestHost?: RequestHost;

  /** The running flow's `tools.defaults`, for the tool calls of every generator in it. */
  _flowToolDefaults?: ToolsConfig["defaults"];

  /**
   * The runtime's dispatch operation. This and the seams below sit under symbol keys, so no
   * handler body reaches them by name. Read only by `dispatchThroughSeam`.
   */
  [DISPATCH_SEAM]?: DispatchSeam;

  /** The request-end registry. Read only by `onRequestEnded`. */
  [REQUEST_END_SEAM]?: RequestEndSeam;

  /** The request's spend ledger. Read only by `reportHarnessSpend`. */
  [REQUEST_SPEND_SEAM]?: RequestSpendSeam;

  /**
   * The request's file reader, bound to its conversation. Read only by
   * `readHarnessAttachments`.
   */
  [ATTACHMENT_SEAM]?: AttachmentSeam;

  /** Copies files into the running person's own scope. Read only by `keepAttachmentsForUser`. */
  [USER_ATTACHMENT_SEAM]?: UserAttachmentSeam;

  /** The request's board-notice seam. Read only by `publishBoardChange`. */
  [BOARD_NOTICE_SEAM]?: BoardNoticeSeam;

  /** A view run's board-read seam. Read only by `recordBoardRead`. */
  [BOARD_READ_SEAM]?: BoardReadSeam;

  /** How the running request resumed. Read only by `requestResumeOf`. */
  [REQUEST_RESUME_SEAM]?: () => RequestResume | undefined;

  /**
   * The resume read model, inherited by every nested scope. `executeBlock` injects a completed
   * block's logged output from it instead of re-running the block.
   */
  _replayLog?: ReplayLog;

  /**
   * The restored checkpoint for a re-entered durable sequencer, inherited by nested scopes.
   * Only the sequencer it names restores it.
   */
  _resumeState?: SequencerResumeState;

  /**
   * One-shot input hint a sequencer sets on a child's context before dispatching it; the child
   * reads and clears it.
   */
  _pendingChildInputHint?: BlockValueInternal<unknown>;
}

/**
 * State a re-entered durable sequencer restores from its checkpoint before running children.
 * Step skipping is not here: it is per logical path, through `_replayLog`.
 */
type SequencerResumeState = {
  state?: Record<string, unknown>;
  /**
   * The durable sequencer that caught the suspension, and the only one that restores `state`.
   * Absent: the root sequencer.
   */
  blockInstanceId?: string;
  /** The wait the checkpoint was taken at (`SequencerCheckpoint.suspensionId`). */
  suspensionId?: string;
  /**
   * The state the restore produced (the checkpoint over schema defaults). The engine resets the
   * restored state to this when a replay reaches its logged gate.
   */
  restored?: Record<string, unknown>;
};

/**
 * How the trace emitter should record a block's output:
 * - unset or `inline`: wrap the returned output.
 * - `ref`: point at `sourceItemId`; one hop is flattened if that item is itself a ref.
 * - `structure`: emit `shape` directly.
 */
export type BlockOutputHint =
  | { kind: "inline" }
  | { kind: "ref"; sourceItemId: string }
  | { kind: "structure"; shape: StructureShape };

export type ConnectorFn<TFrom, TTo> = (
  input: TFrom,
  ctx: BlockContext
) => TTo | Promise<TTo>;

export interface RetryPolicy {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryableErrors?: Array<new (...args: any[]) => Error>;
}

export interface ChunkValidation {
  action: "allow" | "replace" | "drop" | "abort";
  replacement?: unknown;
  reason?: string;
}

export interface BlockConfig<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> {
  name: string;
  description?: string;
  transient?: boolean;
  inputSchema?: TInputSchema;
  outputSchema?: TOutputSchema;
  stateSchema?: ZodTypeAny;
  /**
   * Fills for the hook blocks this block places (`.tap(h.block)`, a `h.handler()` step): hook
   * name to the blocks that fill it, in order. A fill for a hook this block places nowhere is
   * refused as the flow is built.
   *
   * Every block also has two lifecycle points: `blockCompleted`, with the validated output (a
   * fill that throws fails the block), and `blockErrored`, with any error but a suspension (a
   * fill that throws is reported on the request's logger).
   */
  hooks?: HookFillsConfig;
  container?: {
    component?: string;
    label?: string | ((input: TInput) => string);
    metadata?: Record<string, unknown> | ((input: TInput) => Record<string, unknown>);
  };
  connectInput?: ConnectorFn<unknown, TInput>;
  /**
   * Status message emitted once when the block starts. A function receives `(input, ctx)`. Use
   * `ctx.emit.status()` directly to update status mid-execution.
   */
  activeStatusMessage?: string | ((input: TInput, ctx: BlockContext) => string);

  execute?: (input: TInput, ctx: BlockContext) => Promise<TOutput> | TOutput;
  validateChunk?: (input: TInput, ctx: BlockContext) => Promise<ChunkValidation> | ChunkValidation;

  retry?: RetryPolicy;

  /**
   * Rescue handlers, set via `block.rescue([...])`. When the block throws anything but a
   * `SuspensionError`, the first handler whose `when` matches runs in the block's own scope and
   * its output replaces the throw. Sequencers handle their own chain-level rescue and do not
   * use this field.
   */
  rescue?: RescueHandlerSpec[];

  /**
   * A Zod schema the config bag of any flow that installs this block must satisfy; it also
   * types `ctx.flow.config`. `defineFlow` refuses a flow that declares no `configSchema`, and
   * creating a copy refuses a bag that does not parse.
   *
   * Distinct from `defineFlow({ configSchema })`, which declares, parses and freezes the bag
   * itself.
   */
  flowConfigSchema?: ZodTypeAny;

  /**
   * Opt-in tool-result caching, for a block installed as a tool on a generator; no effect
   * elsewhere. Keyed on `(toolName, canonicalize(args), scope)`. Errors are never cached, and
   * identical concurrent calls within a request share one execution. `true` takes the defaults;
   * an object sets TTL and scope.
   */
  cacheable?: BlockCacheableConfig | true;
}

/**
 * Per-tool caching config. See {@link BlockConfig.cacheable}. Concurrent calls in different
 * requests each execute, and the last writer wins.
 */
export interface BlockCacheableConfig {
  /**
   * TTL in milliseconds. Omitted, the cache's own default (board-level, else 5 minutes). `0`
   * disables caching and emits a dev-mode warning.
   */
  ttl?: number;

  /**
   * How widely a cached entry is reused:
   *
   * - `"run"` (default): one Task Board run.
   * - `"request"`: the current request.
   * - `"session"`: across requests in a session. Use only when the arguments identify the
   *   tenant, or entries can leak between tenants.
   */
  scope?: "run" | "request" | "session";
}

export type DeclaredResourceEntry =
  | DefinedResource
  | DefinedResourceCollection<JsonObject>;

/**
 * Accessor key → resource definition. Consumers read `ctx.resources.<key>`; the resource's own
 * `scope` and `flowIsolation` decide where it is stored. Storage keys that collide are refused
 * at flow build.
 */
export type DeclaredResources = Record<string, DeclaredResourceEntry>;

/**
 * A block as user code holds it. Omits the `run` entry point, which only `BlockRuntime`
 * carries, so calling a block from inside a handler's `execute` is a type error.
 */
export interface BlockDefinition<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> {
  kind: BlockKind;
  name: string;
  description?: string;
  transient: boolean;
  inputSchema: TInputSchema;
  outputSchema: TOutputSchema;
  config: BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>;
  declaredResources?: DeclaredResources;
  /**
   * The resources this block itself contributes (its `resources` config and its own mixins),
   * where `declaredResources` also includes its descendants'. Lets the dispatch prefetch load a
   * composite's own declarations without re-loading its children's.
   */
  ownDeclaredResources?: DeclaredResources;
  /**
   * Every block this block statically composes: a sequencer's step, tap and branch children and
   * chain-level rescue handlers, a router's routes, a rescue handler on any block. `defineFlow`
   * walks it, because a `SequencerOperation` holds its child only inside a closure. Nothing
   * executes through it.
   */
  childBlocks?: readonly BlockDefinition<any, any>[];
  /** @internal The hook this block places, when it is a hook block (`h.block` or `h.handler()`). */
  hookPlacement?: HookPlacementInfo;
  /**
   * @internal The fills this block's mixins carry, from the active presets in `uses`, in order.
   *   Read after the block's own `hooks` config.
   */
  mixinHooks?: readonly import("../mixin/merge").MixinHookFills[];
  /**
   * @internal The points this block's config and mixins fill, computed when it is built. A
   *   block lifecycle point is raised only when it is here.
   */
  filledPoints?: ReadonlySet<string>;
  /**
   * @internal The block whose resolved fills this definition raises with, when it is an adapted
   *   copy of it (`.connectInput()`, `.connectOutput()`, `.rescue()`, `.mapModelOutput()`),
   *   which a router may select at run time without any build walk seeing it. Absent on a block
   *   that is its own owner, including an `.as()` copy.
   */
  hookOwner?: BlockDefinition<any, any>;
  /**
   * A generator's authored static `tools` array, kept for the definition-time walk, because
   * `generator()` may rewrite `config.tools` into a resolver. Absent when `tools` was omitted
   * or is a function. The model is offered what `config.tools` resolves to, not this.
   */
  staticTools?: readonly BlockDefinition<any, any>[];
  /**
   * The address this block dispatches to, when it is a dispatcher. `defineFlow` refuses one
   * that resolves to no entry, and a board reads it to tell which assignees dispatch. Every
   * copy of the block carries it.
   */
  dispatch?: DispatchAddress;

  connectInput<TFrom>(mapper: ConnectorFn<TFrom, TInput>): BlockDefinition<ZodTypeAny, TOutputSchema>;
  connectOutput<TTo>(
    mapper: (output: TOutput, ctx: BlockContext) => TTo | Promise<TTo>
  ): BlockDefinition<TInputSchema, ZodTypeAny>;
  /**
   * Set the string a model reads for this block's output when the block is a generator's tool.
   * The structured output is unchanged everywhere else: the `tool_output` item's `output`,
   * downstream steps, the devtool and tests. No effect when the block runs as a sequencer step.
   *
   * The mapper runs once per call and its string is recorded on the call's `tool_output` item,
   * where a resume or a later turn's history reads it. Only a model that runs its own tool loop
   * (no `generateStep` or `streamStep`) asks for the string again.
   */
  mapModelOutput(
    mapper: (output: TOutput, ctx: BlockContext) => string | Promise<string>
  ): BlockDefinition<TInputSchema, TOutputSchema>;

  /**
   * Wrap this block so that, as a sequencer step, it also emits a `tool_output` item like the
   * one a generator's tool call produces. Use it when a tool moved out of a model loop into a
   * fixed step and the transcript should keep showing it as a tool call. The output is
   * unchanged.
   *
   * `itemVisibility` and `agentName` are stamped on the item only when given.
   */
  asTool(
    opts?: AsToolOpts
  ): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;

  /**
   * Return a copy of this block under a new name, a new description, or both. The copy's items,
   * trace rows, errors, resume points and the name a model calls it by all use the new name;
   * everything else carries over. A blank name is refused when the copy is built. The original
   * is unchanged.
   *
   * Stacks with {@link asTool}: `block.as({ name }).asTool()` shows the new name, while
   * `block.asTool().as({ name })` renames only the wrapper. Returns a plain block definition,
   * so on a sequencer add steps first and rename last.
   *
   * Known limitation: a copy of a `dispatcher()` block still names its dispatches and dispatch
   * refusals with the original name.
   */
  as(options: BlockAsOptions): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;

  /**
   * Return a copy of this block that recovers from its own failures. When it throws anything
   * but a `SuspensionError`, the first handler whose `when` matches receives the error, in the
   * block's own scope, and its output is returned in place of the throw, so the enclosing
   * chain, `forEach`, `parallel` branch or route continues. `ctx.wasRescued(block)` then
   * reports `true`.
   *
   * A sequencer recovers as a unit: the steps after the failure do not run.
   */
  rescue(handlers: RescueHandlerSpec[]): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;
}

/** Options for {@link BlockDefinition.as}. */
export type BlockAsOptions = {
  /** The copy's name — what the model calls and what items and traces show. Omitted, the original's. */
  name?: string;
  /** What the model reads about the copy. Omitted, the original's. */
  description?: string;
};

/** Options for {@link BlockDefinition.asTool}. */
export type AsToolOpts = {
  /** Stamped on the emitted `tool_output`; controls grouping under the parent agent's card. */
  itemVisibility?: ItemVisibility;
  agentName?: string;
};

/**
 * A block with its `run` entry point, which the runtime executes it through. Recovered from a
 * `BlockDefinition` via `asRuntime()`. Handlers must not use it: nothing guards against it at
 * run time.
 *
 * @internal
 */
export interface BlockRuntime<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> extends BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
  /** @internal Runs the block. */
  run(input: TInput, ctx: BlockContext): Promise<TOutput>;
  /**
   * @internal The mapper installed via `mapModelOutput`. `compileToolsWithExecute` forwards it
   *   as `toModelOutput` on the tool.
   */
  _modelOutputMapper?: (output: TOutput, ctx: BlockContext) => string | Promise<string>;
}

/**
 * Recover the runtime view of a block. A type-level cast: every block `buildBlock` produces
 * carries `run`.
 *
 * @internal
 */
export function asRuntime<
  TInputSchema extends ZodTypeAny,
  TOutputSchema extends ZodTypeAny,
  TInput,
  TOutput,
>(
  block: BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>
): BlockRuntime<TInputSchema, TOutputSchema, TInput, TOutput> {
  return block as BlockRuntime<TInputSchema, TOutputSchema, TInput, TOutput>;
}

/**
 * The task and container an emitted item belongs to, read off `ctx._blockIdentity`. A key the
 * identity does not define is omitted; an empty string is kept.
 *
 * @internal
 */
export function itemScope(ctx: Pick<BlockContext, "_blockIdentity">): {
  taskId?: string;
  ownedBy?: string;
} {
  const identity = ctx._blockIdentity;
  return {
    ...(identity?.taskId !== undefined ? { taskId: identity.taskId } : {}),
    ...(identity?.ownedBy !== undefined ? { ownedBy: identity.ownedBy } : {}),
  };
}

export interface RescueHandlerSpec {
  when?: Array<new (...args: any[]) => Error>;
  block: BlockDefinition<any, any>;
}

/** Extract the inferred input value type from a BlockDefinition. */
export type BlockInput<T> = T extends { inputSchema: { _output: infer V } } ? V : never;

/** Extract the inferred output value type from a BlockDefinition. */
export type BlockOutput<T> = T extends { outputSchema: { _output: infer V } } ? V : never;

/** The value type of a state schema, or `Record<string, unknown>` when there is none. */
export type InferStateFromSchema<T> =
  T extends ZodTypeAny ? z.infer<T> : Record<string, unknown>;

/**
 * Resource handles from a Zod object schema: `z.object({ artifacts: artifactStateSchema })`
 * gives `{ artifacts: ResourceRef<ArtifactState> }`. Untyped handles when there is no schema.
 */
export type InferResourcesFromSchemas<T> =
  T extends ZodTypeAny
    ? { [K in keyof z.infer<T>]: ResourceRef<z.infer<T>[K]> }
    : Record<string, ResourceRef<any>>;

// The projected branch must come first because it is also a defined collection.
type ResourceRefFromDefinition<T> =
  [T] extends [DefinedResourceCollection<infer S> & { projected: true }] ? ProjectedResourceCollectionRef<S>
    : [T] extends [DefinedResourceCollection<infer S> & { scope: infer TScope extends ScopeType }] ? ResourceCollectionRef<S, TScope>
    : [T] extends [DefinedResource<infer S>] ? ResourceRef<S>
    : ResourceRef<JsonObject>;

/** Derive each resource handle from its declaration, preserving optional entries. */
export type InferResourcesFromDefinitions<T> =
  T extends Record<string, DeclaredResourceEntry>
    ? { [K in keyof T]: ResourceRefFromDefinition<Exclude<T[K], undefined>> }
    : Record<string, ResourceRef<any>>;

/** Resource handles from definitions when given, otherwise from schemas. */
export type InferBlockResources<TSchemas, TDefs> =
  TDefs extends Record<string, DeclaredResourceEntry>
    ? InferResourcesFromDefinitions<TDefs>
    : InferResourcesFromSchemas<TSchemas>;

/**
 * State handles for a block's declared targets: each name maps to `StateRef<z.infer<schema>> |
 * undefined`.
 */
export type InferTargetStatesFromSchemas<TSchemas> =
  TSchemas extends Record<string, ZodTypeAny>
    ? Record<string, ZodTypeAny> extends TSchemas
      // The open map (`BlockContext`'s default): any name, an untyped handle.
      ? Record<string, StateRef | undefined>
      : { [K in keyof TSchemas]: StateRef<z.infer<TSchemas[K]>> | undefined }
    : Record<string, never>;

/**
 * @internal What a hook block places: its hook, and whether it is the default placement
 *   (`h.block`), which applies the default rules (one answer, one failure rule per fill count),
 *   or a `.handler()`, which decides.
 */
export type HookPlacementInfo = {
  readonly hook: HookPoint;
  readonly isDefault: boolean;
};
