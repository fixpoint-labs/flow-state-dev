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
 * Phase tag for {@link BlockContext._runtimeHooks.onBlockTraceCapture}. Each
 * value drives a distinct emission pattern on the unified `block_trace` item:
 *
 * - `added` — fired at block start, before `connectInput`. Constructs the
 *   item with `status: "in_progress"` and the input source descriptor.
 * - `input` — fired after `connectInput`, only when the connector actually
 *   transformed the raw value. Patches `input.connected`.
 * - `generator` — fired post-config-resolution for generator blocks. Patches
 *   `generator: { model, tools, prompt, user?, history? }`. Last write wins
 *   on chained model calls (multi-step tool loops).
 * - `evaluator` — fired by evaluator blocks once the question set is known,
 *   before model resolution. Patches `evaluator: { model, questions }`.
 * - `output` — fired at completion. Patches `output`, `status`, `completedAt`,
 *   `duration`, `error?`, `modelUsage?`. Triggers item.done after the patch.
 */
export type BlockTraceCapturePhase = "added" | "input" | "generator" | "evaluator" | "output";

/**
 * Payload variant for one phase of {@link BlockContext._runtimeHooks.onBlockTraceCapture}.
 * Untyped on the hook surface (consumers branch on `phase`) to keep the
 * runtime call site simple. The server-side handler reads the matching subset
 * of fields per phase. See {@link BlockTraceCapturePhase} for the per-phase
 * contract.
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
    // FIX-2145.
    /** `output` phase: the harness runs the block settled. */
    harnessSpend?: BlockTraceItem["harnessSpend"];
    model?: BlockTraceItem["model"];
    /**
     * Accessor keys the block declares at build time (`ownDeclaredResources`),
     * stamped at the `added` phase so the server can surface declared-vs-loaded
     * resource observability. Carried on the payload the same way
     * `status`/`input` are.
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
   * Structural path locator for deterministic instance IDs. Format is a
   * slash-delimited sequence of `{op}[{index}]` segments rooted at `root`
   * (e.g. `root/step[0]/iter[2]`). Propagated to the child's
   * `_blockIdentity.blockPath` so nested blocks can derive their own paths.
   */
  path?: string;
  /**
   * Execution phase for this scope. Inherited by nested scopes when not
   * explicitly overridden.
   */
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
   * Snapshot of the items emitted to this response so far, in stream order.
   * Used by sequencer ops (e.g. `.waitForCondition`) to evaluate predicates
   * over already-flushed items before subscribing for future ones. Every
   * non-transient and in-progress item is included; of the done transient
   * items, only the most recent `maxBufferSize` (default 10,000) are retained.
   */
  getItems(): readonly RuntimeItem[];
  /**
   * O(1) next-`itemIndex` cursor for this response: its starting index plus
   * every item it has tracked, including done transient items `getItems()`
   * no longer retains, so it never moves backwards or reissues an index. Used on
   * the per-emit hot path to assign sequential `itemIndex` values.
   */
  getItemCount(): number;
  /**
   * Subscribe to subsequent item lifecycle transitions on this response.
   * `kind` distinguishes the underlying mutation: `"added"` for a freshly
   * emitted item, `"updated"` for an in-place mutation, `"done"` for a
   * terminal status. Returns an unsubscribe function — callers must invoke
   * it to release the listener (typically inside a `finally`).
   *
   * When `options.filter` is provided, the listener fires only for items
   * the filter returns true for. The filter is evaluated per-event,
   * per-listener; non-matching events skip the listener invocation
   * entirely. Use `filter` to reduce wake-cost when many subscribers share
   * an emitter and most events are uninteresting to most subscribers.
   *
   * Filter exceptions are caught at the emitter boundary, logged via a
   * `response.subscribeToItems.filter_threw` debug event, and the listener
   * STILL FIRES (fail-open). A filter that throws is a caller bug; treating
   * the throw as "skip" would silently mask the bug and surface only as a
   * `.waitForCondition` timeout. Filters MUST be cheap and SHOULD NOT throw.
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
 * Instance-level settings, read inside blocks via `ctx.settings`.
 *
 * Empty by default and framework-provided — users declaration-merge their
 * own keys in their project, exactly as Vite's `ImportMetaEnv` works:
 *
 * ```ts
 * declare module "@flow-state-dev/core" {
 *   interface FlowStateSettings {
 *     sandbox: { type: "local" | "vercel" | "memory" };
 *   }
 * }
 * ```
 *
 * The runtime value is supplied by `createFlowState({ settings })` and threaded
 * onto every `BlockContext`. The `FlowState<TSettings>` generic and this
 * interface are kept in sync by the same declaration merge.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FlowStateSettings {}

// FIX-1331 decision 4.
/**
 * The one member of the running flow instance a block may read: the copy's
 * create-time config bag.
 *
 * A block context deliberately does not carry the flow instance. Reaching the
 * whole instance would put a block's hands on the action, task and internal
 * maps, and every claim and dispatch gate built onto them could then be
 * stepped around. So the boundary is a *shape* rather than an absence — this
 * view names `config` and nothing else, and the type-test in
 * `test/block-context-boundary.type-test.ts` keeps the rest closed.
 *
 * Named once and referred to by `BlockContext`, the block builders and that
 * type-test, so widening the boundary later is one edit in one place.
 *
 * **This is a compile-time contract, not runtime enforcement.** The engine
 * builds one context object carrying the whole `FlowInstance` under `flow`;
 * only the public type is narrowed. So a block that casts — `(ctx as any).flow.actions`
 * — reaches every member this view leaves out, and nothing stops it at run
 * time. That is the accepted shape: a block author
 * already owns the process their flow runs in, so the boundary exists to
 * prevent the accident and the drift, not the determined author.
 *
 * It is a real guardrail rather than decoration — reaching past it takes a
 * deliberate cast that shows up in review, and the type-test fails CI if the
 * declared surface widens by accident. Just do not cite it as proof that a
 * block *cannot* reach the flow's action, task or internal maps.
 */
export type FlowContextView<
  TConfig extends object = Readonly<Record<string, unknown>>
> = {
  /**
   * The settings this copy of the flow was created with — parsed against the
   * flow's `configSchema` and frozen at the mint. `{}` for a flow that
   * declares none. Shallowly frozen: a nested object is not deep-frozen.
   */
  readonly config: TConfig;
};

/**
 * A block's view of the config bag: the shape it declared with
 * `flowConfigSchema`, or an open read-only record for a block that declared
 * nothing — the honest type for a block that never said what it wanted.
 */
export type InferFlowConfigFromSchema<TSchema extends ZodTypeAny | undefined> =
  TSchema extends ZodTypeAny
    ? z.infer<TSchema> extends object
      // `Readonly` at the top level and no deeper, matching the runtime freeze
      // exactly (see `FlowContextView.config`). Without it an assignment
      // type-checks and then throws, which is the worst of both.
      ? Readonly<z.infer<TSchema>>
      : Readonly<Record<string, unknown>>
    : Readonly<Record<string, unknown>>;

/**
 * One model result as `onGeneratorModelResult` reports it.
 */
export interface GeneratorModelResultPayload {
  model: string;
  usage?: GeneratorModelUsage;
  providerMetadata?: GeneratorModelResult["providerMetadata"];
  /** Resolved identity of the model that produced this result. */
  identity?: ModelIdentity;
  /** The account the call was paid from. Counted in the request's spend ledger, never put on a trace row. */
  account?: ModelAccount;
  // FIX-2145.
  /**
   * Where this report counts. Absent: both on the reporting
   * block's trace row and in the request's spend ledger, as one model
   * call. `"ledger"`: the ledger only. A finished step of a multi-step
   * run, counted when the step ends so a run that later suspends or fails
   * keeps it. `"trace"`: the trace row only. A multi-step run's
   * aggregate, whose steps the ledger already counted. A capture that
   * records the row ignores `"ledger"` reports and forwards every report.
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
  // FIX-2457: the default is the open target map, so a helper typed plain
  // `BlockContext` accepts a block whatever targets it declared. A block says
  // "no targets" explicitly: its factory passes `undefined`, which reads as a
  // closed `Record<string, never>`.
  TTargets extends Record<string, ZodTypeAny> | undefined = Record<string, ZodTypeAny>,
  // Derive-once: mixin helper namespaces from the `uses` array
  TMixinFns extends Record<string, Record<string, (...args: any[]) => any>> = {},
  // FIX-914: own state (from this block's `stateSchema`) and the immediate
  // parent's state (from this block's `parentStateSchema`). Appended at the
  // end (rather than interleaved) so existing positional `BlockContext<...>`
  // usages stay valid.
  TSelfState extends object = Record<string, unknown>,
  TParentState extends object = Record<string, unknown>,
  // FIX-1331: the flow copy's create-time config bag, typed from THIS block's
  // `flowConfigSchema`. Appended at the end, like the two above, so existing
  // positional `BlockContext<...>` usages stay valid.
  TFlowConfig extends object = Readonly<Record<string, unknown>>,
> {
  request: RequestScopeHandle<TRequestState>;
  session: SessionScopeHandle<TSessionState>;
  user: UserScopeHandle<TUserState>;
  org?: OrgScopeHandle<TOrgState>;
  sequencer?: StateRef<TSequencerState>;

  /**
   * This block's own request-scoped state, if it declared `stateSchema`.
   * Undefined when the block declares no own state. Namespaced by the block
   * itself, so a field can be named freely with no cross-block collision
   * worry. Read anywhere; write is meaningful for blocks with an `execute`
   * (handlers, sequencer callbacks) — generators read it in config functions.
   *
   * Routers should treat `ctx.self` as read-only in their selector: a durable
   * router's `execute` re-runs on resume (see `execution-and-errors.md`'s
   * suspendable-router purity contract), so a preceding `.tap(handler)` should
   * perform the write instead.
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

  // FIX-2625 D1.
  /**
   * In a view's run, the change it may answer for and the call that answers
   * for just those rows (`ctx.view.partial`). Absent outside a view.
   */
  view?: import("./view").ViewRunContext;

  // FIX-1331.
  /**
   * The flow copy this block is running in, narrowed to its create-time
   * config bag — `ctx.flow.config` and nothing else.
   *
   * `ctx.settings` is the whole process, one shape for every flow in it;
   * this is the per-copy sibling: two registered copies of one definition
   * read different values here. Fixed when the copy was created and frozen
   * for its life — anything a block would WRITE belongs in instance-isolated
   * state, not here.
   *
   * Typed from this block's own `flowConfigSchema`, which also makes the flow
   * refuse when it cannot supply what the block declared. A block that
   * declares nothing reads an open read-only record and parses for itself.
   */
  flow: FlowContextView<TFlowConfig>;

  /**
   * Flat resource registry — every resource declared by this block, the
   * flow it lives in, or any mixin it uses, accessible by its accessor
   * key. The resource's intrinsic `scope` (set on `defineResource`) routes
   * reads/writes to the right storage layer; consumers don't need to know
   * which scope a resource lives in. Replaces the legacy per-scope
   * `ctx.session.resources.*` / `ctx.user.resources.*` / `ctx.org.resources.*`
   * accessors.
   */
  resources: import("./resource").ResourceRegistry<TResources>;

  // FIX-914.
  /**
   * The immediate parent block in the execution chain, if any.
   * Provides the parent's name, kind, and the input it was called with.
   * Useful when a nested block (e.g. a step inside a sequencer, a tool block
   * inside a generator, or a route inside a router) needs the original input
   * that triggered its parent.
   *
   * When this block declares `parentStateSchema` and the parent has its own
   * `stateSchema`, `ctx.parent` also carries the parent's state operations
   * — a child writes its owner's state without naming it (e.g. a
   * generator's activation tool writing `ctx.parent.pushState(...)`). Absent
   * (guard with `?.`) when the parent declares no own state.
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
   * The flow's token counter: `defineFlow({ tokenCounter })`, else core's
   * `estimateTokenCounter`. The same counter the engine packs history with,
   * so a block that budgets tokens counts them the way the flow does. Absent
   * outside an engine run (a mock context); fall back to `estimateTokenCounter`.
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
   * Returns whether `target` — a prior block in the current sequencer scope —
   * recovered an error through its own `.rescue()` handler during its
   * execution. The flag is set on the block that owns the `.rescue()` (e.g. a
   * sub-sequencer wrapping a risky step), so query that block, not the inner
   * step that threw. `target` is a block name or definition (resolved via
   * `block.name`).
   *
   * Scope and resolution match `getBlockResult`: only blocks that ran as prior
   * siblings in the current sequencer run are visible, and under `.loopBack`
   * the most recent (current-iteration) run of a named block is consulted.
   *
   * Returns `false` when the block ran without rescuing, was never dispatched
   * (e.g. skipped by `.stepIf`), is not found in the current scope, or when
   * called outside a sequencer. Never throws.
   */
  wasRescued(target: string | BlockDefinition<any, any>): boolean;

  targets: InferTargetStatesFromSchemas<TTargets>;

  /** Mixin helper functions, keyed by mixin name.
   *  Each mixin's fns(ctx) runs once at block entry; a nested block keeps the names an ancestor already built. */
  fns: TMixinFns;

  /**
   * Namespaced emission API for client-visible items.
   *
   * `ctx.emit.trace.*` is reserved for framework auto-emitters of the four
   * trace item types and rarely called by user code.
   */
  emit: {
    /**
     * Emit a chat message item.
     *
     * Defaults to `transient: false` (persisted) regardless of the producing
     * block's `transient` flag. Pass `{ transient: true }` to opt in to a
     * stream-only message.
     *
     * See `apps/docs/docs/streaming/emitting-items.md` for the
     * transient × key matrix.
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
     * Emit a data item: structured content at this point in the conversation.
     * Code reads it back by `dataType`; a client draws it only when it
     * registers a renderer for that `dataType` (generative UI is a dataType
     * with a renderer).
     *
     * Defaults to `transient: false` (persisted). Reaches the client and not
     * model history unless `itemVisibility` says otherwise; an enclosing
     * generator's visibility is not inherited.
     *
     * A stable `key` gives the keyed-snapshot (upsert) semantics: one entry
     * per `(requestId, key)`, `value` replaced on each emission. See
     * `apps/docs/docs/streaming/emitting-items.md` for the transient × key
     * matrix.
     */
    data: (
      dataType: string,
      value: Record<string, unknown>,
      options?: EmitDataOptions
    ) => void;
    /**
     * Update the request-scoped status slot. Rendered by clients as a single
     * in-flight indicator ("what is happening right now").
     *
     * - `message` as a string (including `""`) sets the slot; dedupe suppresses
     *   re-emission when the value is unchanged.
     * - `message` as `undefined` preserves the slot value — useful when updating
     *   only `blocked` / `sideChainTasks` signals.
     *
     * Defaults to `transient: true` (live-only) — statuses are naturally
     * ephemeral. Pass `{ transient: false }` to persist a status item.
     */
    status: (
      message: string | undefined,
      options?: { blocked?: boolean; sideChainTasks?: number; transient?: boolean }
    ) => void;
    /** @internal — used by framework auto-emitters; user code rarely calls these. */
    trace: {
      blockTrace: (item: BlockTraceItem) => void;
      routerDecision: (item: RouterDecisionItem) => void;
      stateSnapshot: (item: StateSnapshotItem) => void;
    };
  };

  /**
   * Runtime metadata for the current request. Available during server-side
   * execution; undefined in test harnesses or static analysis contexts.
   * Blocks can use this to access client-supplied metadata (e.g., voice
   * settings) passed through `sendAction`.
   */
  requestRuntime?: {
    metadata?: Record<string, unknown>;
    /** When the request started, in epoch ms: the same value on every attempt, resume and replay of it. */
    startedAtMs?: number;
  };

  // FIX-402.
  /**
   * 0-indexed retry attempt for the currently-executing block. Starts at 0
   * for the initial invocation and increments per retry. Handlers can use
   * this to drive idempotent behavior (see `runOnce`).
   */
  attempt?: number;

  /**
   * Stable idempotency key for the currently-executing block. Derived from
   * `${requestId}:${blockPath}` and intentionally excludes `attempt` so the
   * value is identical across retries of the same logical step within a
   * request. Suitable for passing directly to external APIs that accept an
   * idempotency key (e.g. Stripe's `Idempotency-Key` header).
   *
   * Cross-request de-dup is out of scope: `retryRequest` creates a new
   * request ID and therefore a new key. Use a user-controlled external key
   * if cross-request idempotency is required.
   */
  idempotencyKey?: string;

  /**
   * Execute `fn` once per `(requestId, userKey)` and memoize the result on
   * the request store. Subsequent calls — whether triggered by a block
   * retry or a re-entry within the same request — return the persisted
   * value without re-executing `fn`. The user-supplied `key` is the
   * dedup unit, namespaced under the current request.
   *
   * Concurrent in-process calls with the same key share a single inflight
   * promise so the wrapped side effect cannot fire twice in a race.
   *
   * Scope is per-request: a fresh `requestId` (including the one created by
   * a `retryRequest` recovery dispatch) starts with an empty key space.
   * Results must be JSON-serializable; non-serializable values throw.
   */
  runOnce?<T>(key: string, fn: () => Promise<T>): Promise<T>;

  /**
   * Suspend execution and wait for external input. On first call, throws
   * a SuspensionError that the sequencer catches at the step boundary. On
   * resume, returns the resume data instead of throwing.
   *
   * Only callable inside a block that runs within a durable sequencer.
   * Throws if called outside a durable context.
   */
  suspend?(options: import("../errors/suspension-error").SuspendOptions): Promise<unknown>;

  // FIX-2129.
  /**
   * Stop the request until the user answers: an approval, a review or an
   * input. Returns the answer, or `{ cancelled: true }` when the
   * task was cancelled while it waited; at a review's or an input's deadline
   * it throws `SuspensionTimeoutError`, and an approval reads as a no. A stop
   * with no `deadline` takes the host's setting for a user's stop, else waits
   * until answered, stopped or cancelled. Needs durable execution, as
   * `suspend` does. See `types/suspend-for-user.ts`.
   */
  suspendForUser: import("./suspend-for-user").SuspendForUser;

  /**
   * Manually save a checkpoint at the current execution point. Normally
   * checkpoints are automatic at sequencer step boundaries; this is for
   * blocks that perform expensive work within a single step and want
   * finer-grained recovery.
   *
   * Only available in durable contexts.
   */
  saveCheckpoint?(): Promise<void>;

  /**
   * @internal Run the fills the flow resolved for one of `owner`'s own
   * lifecycle points (`blockCompleted`, `blockErrored`), through the engine's
   * one list runner, as children at `path`. Absent in a hand-built context,
   * where no flow resolved any fill.
   */
  _runHook?(owner: BlockDefinition<any, any>, declaration: HookDeclaration, value: unknown, path: string): Promise<void>;

  /**
   * @internal The fills the flow resolved for the hook block `block`, in
   * order, and the name of the block that places it. Refuses a hook block the
   * build walk never reached. Absent in a hand-built context, where no flow
   * resolved any fill, so a hook block there runs none.
   */
  _hookFills?(block: BlockDefinition<any, any>): { readonly fills: readonly BlockDefinition<any, any>[]; readonly placedBy?: string };

  /** @internal Write one `warn` for a failed fill to the request's logger. Absent where there is none. */
  _reportHookFill?(context: Record<string, unknown>): void;

  /** @internal Server-side instrumentation hooks. Not part of the public API. */
  _runtimeHooks?: {
    onBlockStart?: (blockName: string, blockKind: string, input: unknown, transient?: boolean) => void;
    onBlockComplete?: (blockName: string, blockKind: string, output: unknown, durationMs: number, transient?: boolean) => void;
    onBlockError?: (blockName: string, blockKind: string, error: unknown, durationMs: number, transient?: boolean, ctx?: BlockContext) => void;
    // FIX-814.
    /**
     * Fired when a router selects a route, before the branch dispatches. May
     * return a promise that resolves once the `router_decision` trace item has
     * landed in the response log — the router awaits it so a suspension inside
     * the chosen branch can never persist before its decision anchor.
     */
    onRouteSelected?: (routerName: string, selectedBlockName: string, blockInstanceId?: string) => void | Promise<void>;
    onGeneratorModelResult?: (payload: GeneratorModelResultPayload) => void;
    /**
     * Fired as the AI SDK starts a `providerTools` entry it runs itself, inside
     * the model call. A tool FSD runs emits its `tool_output` at that point;
     * this one writes nothing until the step ends.
     */
    onProviderToolStart?: () => void;
    /**
     * Unified block-lifecycle capture hook. Fires four phases per block:
     * `added` (at start), `input` (post-connectInput, only on transform),
     * `generator` (post-resolve), and `output` (at completion). The hook
     * receives the firing block's context so it can read `_blockIdentity`
     * to self-identify — required because a single hook closure handles
     * nested blocks that each have distinct identities. See
     * {@link BlockTraceCapturePayload} for the per-phase data contract.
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
     * Id of the active task for this scope, resolved from the nearest
     * enclosing scope marked via `_markTaskScope`. Stamped onto every item
     * this scope emits as `OutputItem.taskId`.
     */
    taskId?: string;
    /** Execution phase — "sideChain" for side-chain scopes, "main" otherwise. */
    phase?: "main" | "sideChain";
    /**
     * Structural path to this block within the request's execution tree.
     * Used by runtime helpers to derive deterministic instance IDs for
     * nested children. See ExecutionParent.path for format.
     */
    blockPath?: string;
    /** 0-indexed retry attempt for this block's execution. */
    attempt?: number;
    // FIX-478; FIX-586.
    /**
     * Mirror of the originating block's `transient` flag. Used by the
     * runtime's auto-emission hooks (e.g. `onBlockTraceCapture`) to inherit
     * the flag onto bookkeeping items so they stream live but skip
     * persistence. Required for the single-slot status contract.
     */
    transient?: boolean;
  };

  // FIX-1005.
  /**
   * @internal Runtime hook that executes nested blocks with parent-chain
   * metadata. The optional `signalOverride` sets the `ctx.signal` of the
   * child scope (and, transitively, every descendant scope that doesn't
   * supply its own override). The sequencer DSL threads
   * `_requestSideChainSignal` here at `.sideChain()` dispatch so background
   * task trees see the background signal instead of the request signal.
   * When omitted, the child inherits the current parent ctx's `signal`.
   *
   * `sideChainSignalOverride` does the same for the signal a
   * subtree's BACKGROUND dispatches read. It needs its own channel rather than
   * being derived from `signalOverride`, because the two carry deliberately
   * different things: `signalOverride` includes the transport signal, and
   * side-chain work exists precisely to outlive that. It also cannot be passed
   * by spreading `_requestSideChainSignal` onto a copy of the context — this
   * function is a closure bound to the context it was built for, so it reads
   * that context's field and never the copy's.
   */
  _withExecutionScope?<TValue>(
    parent: ExecutionParent,
    execute: (ctx: BlockContext) => Promise<TValue>,
    signalOverride?: AbortSignal,
    sideChainSignalOverride?: AbortSignal
  ): Promise<TValue>;

  // FIX-811.
  /**
   * @internal Resume replay. Register a completed sibling entry for a
   * block whose output was injected from the ReplayLog instead of re-run. The
   * core `executeBlock` replay short-circuit calls this before returning the
   * cached output so a later sibling's `ctx.getBlockOutput(replayedBlock)`
   * resolves. Trace-free and scope-free: it neither runs the body nor emits a
   * trace (the prior run's trace is canonical). `rescued` carries the recorded
   * `.rescue()` outcome so `ctx.wasRescued()` reads the same after a resume.
   * No-op in unit contexts that don't provide it.
   */
  _registerReplayedChild?(parent: ExecutionParent, output: unknown, rescued?: boolean): void;

  // FIX-811.
  /**
   * @internal Reserve the next synchronous `itemIndex` for a runtime-emitted
   * item. Shares the per-run item-index counter that block traces and
   * other server-emitted items use, so runtime items (e.g. `suspension_resume`)
   * interleave correctly with block items instead of running a parallel counter.
   * On a same-request continuation the counter is seeded from the prior log's
   * length, so reserved indices continue after the pre-suspension history. No-op
   * fallback in unit contexts that don't provide it.
   */
  _reserveItemIndex?(): number;

  // FIX-963.
  /**
   * @internal Emit a data item and AWAIT its delivery.
   *
   * `ctx.emit.data` returns `void` and discards both emitter promises, so a
   * rejection there is unobservable — fine for a record whose loss costs a
   * render. It is not fine for a record whose loss must fail the caller (a
   * routing decision, a report that something failed): a report that can be
   * dropped in silence is not a report.
   *
   * So this variant resolves only once the item has been added and completed,
   * and it **rejects rather than swallowing**. A caller that needs the emission
   * to have happened awaits this one; everything else uses `ctx.emit.data`.
   *
   * Absent in a hand-built context. A caller whose correctness depends on the
   * guarantee must treat absence as a failure rather than falling back to the
   * fire-and-forget emitter, which would silently give up exactly the property
   * it reached for this seam to get.
   */
  _emitDataAwaited?(
    dataType: string,
    value: Record<string, unknown>,
    options?: EmitDataOptions
  ): Promise<void>;

  /**
   * @internal Emit a message item and AWAIT its delivery: the message twin of
   * {@link _emitDataAwaited}, settling once the item has been added and
   * completed and rejecting rather than swallowing. Absent in a hand-built
   * context; a caller that depends on it treats absence as a failure.
   * `role` defaults to `assistant`; `user` records input the flow received
   * from someone else, such as another worker's message.
   */
  _emitMessageAwaited?(
    text: string,
    options?: EmitMessageOptions & { role?: "user" | "assistant" }
  ): Promise<void>;

  /**
   * @internal Resolve once every item this request has completed so far is
   * written to the request store (`flushItems` on the request's id). An item
   * emitted with an awaited emitter is completed when that emitter settles, so
   * awaiting the emitter, then this, is the barrier for "the item is stored"
   * before a write that says it was. Absent in a hand-built context.
   */
  _flushItems?(): Promise<void>;

  // FIX-688 Waves 2 & 3.
  /**
   * @internal Top up the per-scope resource caches with an action's or block's
   * declared resources at dispatch time. Loads only the
   * eager entries not already cached; with `loadLazySingles: true` (per-block
   * dispatch) it additionally loads `prefetchMode: 'lazy'` single resources so
   * their `.state` stays synchronous inside `execute()`. Lazy collections are
   * never loaded here — their async accessor fetches on demand. Concurrent
   * loads of the same key/prefix are single-flight deduped. No-op in mock/unit
   * contexts that do not provide it.
   */
  _loadDeclaredResources?(
    declared: DeclaredResources | undefined,
    options: { loadLazySingles: boolean }
  ): Promise<void>;

  /**
   * @internal Mark the nearest enclosing sequencer scope as belonging to a
   * task. Every item emitted by this scope and its descendants (constructed
   * after the mark) inherits the task id as `OutputItem.taskId`. The
   * task-board worker body calls this once per claimed task so a worker's
   * emissions attribute to the task it is running — correct under concurrent
   * fan-out and across sequential `loopBack` turns, where execution paths
   * collide but each turn is a fresh scope. Pass `null` to clear. No-op when
   * the runtime does not provide it (mock contexts).
   */
  _markTaskScope?(taskId: string | null): void;

  /**
   * @internal Read the current value of the request-scoped status slot.
   * Used by the generator's tool-call dispatch to snapshot/restore the slot
   * around a tool round so a tool's `activeStatusMessage` does not linger
   * past the tool's lifetime.
   */
  _peekStatus?(): string;

  // FIX-413.
  /**
   * @internal Hint written by a sequencer/router's execute right before
   * returning to describe the BlockValue kind its `block_trace.output` should
   * carry. Emitters wrap the returned output as `inline` when no
   * hint is set (the default for generators, handlers, and transforms).
   */
  _blockOutputHint?: BlockOutputHint;

  /**
   * @internal Hint stashed by a sequencer/router on the scoped child context
   * just before invoking a child block. Describes the BlockValue source the
   * child's `input.source` should carry on its emitted `block_trace` item.
   * `ref` for previous-step / fan-in branches that already have an item;
   * `inline` for sequencer-head literals; `structure` for aggregator inputs.
   */
  _blockInputHint?: BlockValueInternal<unknown>;

  /**
   * @internal Set by the sequencer runtime when a `.rescue()` handler recovers
   * a thrown error. Read by `_withExecutionScope` post-execution to stamp the
   * block's sibling-registry result (`result.rescued`), which `wasRescued`
   * later consults. Not part of the public API.
   */
  _didRescue?: boolean;

  /**
   * @internal Per-request side-chain pool. Set by the server's request
   * executor; absent in unit-test contexts. Sequencer DSL pushes here from
   * `.sideChain()` / `.sideChainIf()` / `.forEachSideChain()`. The request executor
   * drains the pool to quiescence before terminal status, on every terminal
   * path. When absent (unit tests), sequencer DSL falls back to
   * per-sequencer auto-await.
   */
  _requestSideChainPool?: import("../execution/request-side-chain-pool").RequestSideChainPool;

  // FIX-663.
  /**
   * @internal Background-work abort signal. Set by the server's request
   * executor; absent in unit-test contexts. Fires ONLY when the request is
   * explicitly aborted (e.g. POST `/abort`, `session.abortRequest()`), NOT
   * on transport-level events like client disconnect, SSE close, or tab
   * refresh. The sequencer DSL substitutes this for `ctx.signal` when
   * dispatching `.sideChain()` / `.sideChainIf()` / `.forEachSideChain()` tasks so
   * background generators survive transport teardown.
   *
   * In unit-test contexts where this is absent, `.sideChain()` falls back to the
   * parent's `ctx.signal`.
   */
  _requestSideChainSignal?: AbortSignal;

  // FIX-406 6H.
  /**
   * @internal Effective tracing verbosity for this request.
   * Set by the runtime from `createFlowApiRouter({ tracingLevel })`; read by
   * sequencers to gate non-durable observability snapshots. Absent → the
   * sequencer falls back to `resolveTracingLevel()` (env / observability).
   */
  _tracingLevel?: TracingLevel;

  // FIX-610.
  /**
   * @internal Per-request single-flight map for cacheable tool calls.
   * Keys are the cache keys produced by `buildCacheKey`; values
   * are the in-flight promises so concurrent calls within the same request
   * share one upstream execution. Lazily created by
   * `wrapToolExecuteWithCache` on the first cacheable tool call. Scope is
   * per-request — concurrent calls across different requests each execute.
   */
  _toolInFlight?: Map<string, Promise<unknown>>;

  /**
   * @internal Resolved identity of the model currently producing this block's
   * output. Written by the generator block during execute; read by the tool
   * executor. Not part of the public surface.
   */
  _currentModelIdentity?: ModelIdentity;
}

/**
 * The context the engine builds: the public {@link BlockContext} plus the
 * runtime's wiring, which a handler body never reaches by name.
 *
 * Exported from `@flow-state-dev/core/internal` only, for our own packages. A
 * framework package holding a public `ctx` reads these members through the
 * seam readers (`requestHostOf`, `requireRequestHost`, `dispatchThroughSeam`,
 * `onRequestEnded`, `reportHarnessSpend`, `publishBoardChange`,
 * `requestResumeOf`), each of which takes any context and answers for a
 * hand-built one that carries none.
 */
export interface InternalBlockContext extends BlockContext {
  // FIX-999.
  /**
   * The one declared seam through which a mixin reaches facilities only the
   * runtime can provide — starting a detached child request, settling the row
   * this request was dispatched for, asking whether dispatched work is still
   * running.
   *
   * Framework-facing, not an app-author surface: there is nothing to declare to
   * get one. A host built through the shipped entry points supplies it.
   *
   * Optional in the *type* so a hand-built test context still type-checks; not
   * optional in *deployment* — a host that executes requests without one fails at
   * construction. Read it with `requestHostOf(ctx)`, `undefined` when none is
   * wired, or `requireRequestHost(ctx)`, which throws by name when it is absent
   * rather than failing as `undefined is not a function`.
   *
   * What crosses is behaviour, never handles: no verb takes an identity or a
   * session id, and nothing here names a store or a flow. That is the whole point
   * — reaching the runtime used to require casting this context to a shape
   * TypeScript said it did not have.
   */
  requestHost?: RequestHost;

  /** The running flow's `tools.defaults`, for the tool calls of every generator in it. */
  _flowToolDefaults?: ToolsConfig["defaults"];

  /**
   * The runtime's dispatch operation, attached under a symbol key so
   * it is not a named member any handler body reaches. Read only by
   * `dispatchThroughSeam`, which `dispatcher()` and the task board's dispatch
   * call — the blocks that carry a `DispatchAddress`. See `types/dispatch.ts`.
   */
  [DISPATCH_SEAM]?: DispatchSeam;

  // FIX-2077.
  /**
   * The running request's request-end registry, under a
   * symbol key. Read only by `onRequestEnded`, which a framework package calls
   * to run after the request's last drain. See `types/request-end.ts`.
   */
  [REQUEST_END_SEAM]?: RequestEndSeam;

  // FIX-2145.
  /**
   * The running request's spend ledger, under a symbol
   * key. Read only by `reportHarnessSpend`, which a harness calls when a run
   * ends. See `types/request-end.ts`.
   */
  [REQUEST_SPEND_SEAM]?: RequestSpendSeam;

  // FIX-2519.
  /**
   * The request's file reader, the engine's one resolver bound to the
   * request's conversation, under a symbol key. Read only by
   * `readHarnessAttachments`. See `types/harness-attachments.ts`.
   */
  [ATTACHMENT_SEAM]?: AttachmentSeam;

  // FIX-2522.
  /**
   * The request's file keeper: copies of files into the running person's own
   * scope, under a symbol key. Read only by `keepAttachmentsForUser`. See
   * `types/user-attachment-seam.ts`.
   */
  [USER_ATTACHMENT_SEAM]?: UserAttachmentSeam;

  /**
   * The running request's board-notice seam, under a
   * symbol key. Read only by `publishBoardChange`, which the task
   * collection's change adapter calls. See `types/board-notice.ts`.
   */
  [BOARD_NOTICE_SEAM]?: BoardNoticeSeam;

  // FIX-2625.
  /**
   * A view run's board-read seam, under a symbol key. Read only by
   * `recordBoardRead`, which the task collection calls where it is built.
   * See `types/board-notice.ts`.
   */
  [BOARD_READ_SEAM]?: BoardReadSeam;

  // FIX-2129.
  /**
   * How the running request resumed, under a symbol key.
   * Read only by `requestResumeOf`. See `types/request-resume.ts`.
   */
  [REQUEST_RESUME_SEAM]?: () => RequestResume | undefined;

  // FIX-811.
  /**
   * The resume read model, assigned by the engine on a replayed request and
   * inherited by every nested scope. `executeBlock` injects a completed
   * block's logged output from it instead of re-running the block.
   */
  _replayLog?: ReplayLog;

  /**
   * The restored checkpoint for a re-entered durable sequencer, assigned by the
   * engine on resume and inherited by nested scopes. Only the sequencer it
   * names restores it.
   */
  _resumeState?: SequencerResumeState;

  /**
   * One-shot input hint a sequencer stashes on a child's context right before
   * dispatching it; the child's execution reads and clears it.
   */
  _pendingChildInputHint?: BlockValueInternal<unknown>;
}

// FIX-811.
/**
 * Resume state carried on `ctx._resumeState` so a re-entered durable
 * sequencer restores its accumulator state from the saved checkpoint before
 * running children. Step skipping is per-logical-path through `_replayLog`,
 * so this carries only the state restore.
 */
type SequencerResumeState = {
  state?: Record<string, unknown>;
  /**
   * The durable sequencer whose checkpoint `state` is: the one that caught
   * the suspension, nested or not. Only that sequencer restores it. Absent:
   * the root sequencer's, the only one that sees it.
   */
  blockInstanceId?: string;
  /** The wait the checkpoint was taken at (`SequencerCheckpoint.suspensionId`). */
  suspensionId?: string;
  // FIX-2444.
  /**
   * The state the restore produced (the checkpoint over schema defaults), set
   * by the owning sequencer when it restores. The engine resets the restored
   * state to this when a replay reaches its logged gate.
   */
  restored?: Record<string, unknown>;
};

// FIX-413.
/**
 * Hint communicated from a block's `execute` out to the block_trace emitter.
 * One of:
 * - unset / `kind: "inline"` — wrap the returned output as `{ kind: "inline", value: output }`.
 * - `kind: "ref"` — emit `{ kind: "ref", sourceItemId }`; executor flattens
 *   one hop if the target is itself a ref.
 * - `kind: "structure"` — emit `{ kind: "structure", shape }` directly.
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
   * Fills for the hook blocks this block places (`.tap(h.block)`, a
   * `h.handler()` step): hook name to the blocks that fill it, in order. A
   * fill for a hook this block places nowhere is refused as the flow is built.
   *
   * Every block also has two lifecycle points of its own:
   * `blockCompleted`, with the block's output once it passes its schema (a
   * fill that throws fails the block), and `blockErrored`, with the error when
   * the block throws anything but a suspension (a fill that throws is reported
   * on the request's logger).
   */
  hooks?: HookFillsConfig;
  container?: {
    component?: string;
    label?: string | ((input: TInput) => string);
    metadata?: Record<string, unknown> | ((input: TInput) => Record<string, unknown>);
  };
  connectInput?: ConnectorFn<unknown, TInput>;
  /**
   * Active status message for this block — declarative sugar for
   * `ctx.emit.status()` at block start. A static string is emitted once when
   * the block enters execution; a function receives `(input, ctx)` and its
   * return value is emitted. Use direct `ctx.emit.status()` only when a block
   * needs to update status mid-execution (e.g. per-file progress).
   */
  activeStatusMessage?: string | ((input: TInput, ctx: BlockContext) => string);

  execute?: (input: TInput, ctx: BlockContext) => Promise<TOutput> | TOutput;
  validateChunk?: (input: TInput, ctx: BlockContext) => Promise<ChunkValidation> | ChunkValidation;

  retry?: RetryPolicy;

  // FIX-742.
  /**
   * Per-block rescue handlers. When this block's execution throws a
   * non-`SuspensionError`, the first handler whose `when` matches runs with the
   * block's own scoped context — so it can read sequencer state — and its
   * output replaces the throw, letting the enclosing chain / fan-out continue.
   * Set via `block.rescue([...])`. Sequencers handle their own chain-level
   * rescue in the operation loop and do not use this field.
   */
  rescue?: RescueHandlerSpec[];

  // FIX-1331.
  /**
   * What this block requires of whatever flow installs it: a Zod
   * schema the flow's create-time config bag must satisfy.
   *
   * The block names no flow, so it stays portable — the requirement bubbles
   * up through `defineFlow`'s block walk and the FLOW refuses if it cannot
   * meet it: at definition time when the flow declares no `configSchema` at
   * all, and at the mint of each copy whose bag does not parse against this
   * schema. It also types `ctx.flow.config`.
   *
   * Distinct from `defineFlow({ configSchema })`, which declares what the bag
   * IS and parses and freezes it. The two coexist; neither replaces the other,
   * and they buy different things: that one is the bag, this one is block
   * portability. The generic plumbing this slot needs on every block kind is the
   * price of the second — see `FlowDefinition.configSchema` for the split.
   *
   * Declared on every block kind — a sequencer's connectors and taps read
   * `ctx.flow.config` like anything else.
   */
  flowConfigSchema?: ZodTypeAny;

  // FIX-610.
  /**
   * Opt-in tool-result memoization. When set, and when this
   * block is installed as a tool on a generator, the framework caches the
   * tool's output keyed on `(toolName, canonicalize(args), scope)` and
   * serves repeat calls from the cache. Errors are never cached. Identical
   * concurrent calls within a request are coalesced (single-flight).
   *
   * Pass `true` for cache-everything defaults, or an object to tune TTL
   * and scope.
   *
   * No effect when the block is used outside a generator's tool slot.
   */
  cacheable?: BlockCacheableConfig | true;
}

// FIX-610.
/**
 * Per-tool memoization config. See {@link BlockConfig.cacheable}.
 *
 * Cache writes happen after the tool returns successfully. Errors are
 * never cached. Within a request, identical concurrent calls share one
 * in-flight execution (single-flight). Cross-request concurrent calls
 * each execute; last writer wins for the cache entry.
 */
export interface BlockCacheableConfig {
  /**
   * TTL in milliseconds. Omit to use the cache's default (board-level or
   * the framework default of 5 minutes). `0` disables caching and
   * emits a dev-mode warning.
   */
  ttl?: number;

  /**
   * Cache scope, controlling how widely a cached entry is reused:
   *
   * - `"run"` (default): one Task Board run. Entries are dropped when
   *   the outer board exits.
   * - `"request"`: the lifetime of the current request.
   * - `"session"`: persists across requests within a session. Carries
   *   the most leakage risk — only use when arguments unambiguously
   *   identify the tenant.
   */
  scope?: "run" | "request" | "session";
}

export type DeclaredResourceEntry =
  | DefinedResource
  | DefinedResourceCollection<JsonObject>;

/**
 * Flat resource declaration: accessor key → resource definition. The
 * resource's intrinsic `scope` (and `flowIsolation`) determines its storage
 * placement; the accessor key is what consumers reach for via
 * `ctx.resources.<key>`. The two are independent — multiple accessor keys
 * can point at the same `(scope, ref)` only if the storage keys do not
 * collide (see flow-build collision detection).
 */
export type DeclaredResources = Record<string, DeclaredResourceEntry>;

// BP-011; FIX-503.
/**
 * Public block surface — what user code holds and passes around.
 *
 * Deliberately omits the dispatch entry point. Substrate code (executor,
 * sequencer, router, generator tool loop, CLI) sees the runtime view via
 * `BlockRuntime` and uses `asRuntime()` to recover it at the boundary.
 * Removing `run` from the public type makes `block.run(input, ctx)` from
 * inside a handler's `execute` a TypeScript error — handlers never call blocks, enforced at the
 * type system instead of at convention.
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
  // FIX-688.
  /**
   * This block's OWN declared resources: its own `resources` config
   * plus its own mixin-injected resources, EXCLUDING resources that bubble
   * up from descendant/child blocks. Where `declaredResources` is the bubble-up
   * (this block + all descendants), `ownDeclaredResources` is the strict subset
   * this block itself contributes. For leaf blocks (handler/generator) the two
   * are identical; for composites (sequencer/router) it omits children's
   * declarations so the block-dispatch prefetch hook can load only this block's
   * own declarations without re-loading children's.
   */
  ownDeclaredResources?: DeclaredResources;
  /**
   * Every block this block statically composes: a sequencer's step/tap/branch
   * children and its chain-level rescue handlers, a router's routes, a rescue
   * handler installed on any block.
   *
   * Exists so the block graph is **walkable at definition time**. A
   * `SequencerOperation` is `{name, run}` — the child it dispatches is captured
   * inside a closure and retained nowhere else — so before this field the
   * sequencer edge was opaque and a traversal from an action root could not see
   * past the first `.step()`. Since a task board's drain *is* a sequencer, that
   * made "every reachable detached board resolves to a binding" not merely
   * unchecked but uncomputable. `defineFlow` walks this to assert it.
   *
   * Retained for structure only — nothing executes through it. Dispatch still
   * runs the operation closures.
   */
  childBlocks?: readonly BlockDefinition<any, any>[];
  /**
   * @internal The hook this block places, when it is a hook block (`h.block`
   * or `h.handler()`). `defineFlow` registers the hook and resolves this
   * placement's fills from the block that places it.
   */
  hookPlacement?: HookPlacementInfo;
  /**
   * @internal The fills this block's mixins carry, from the active
   * presets of what its own `uses` lists, in `uses` order. The fill resolver
   * reads them after the block's own `hooks` config.
   */
  mixinHooks?: readonly import("../mixin/merge").MixinHookFills[];
  /**
   * @internal The names of the points this block's config and mixins
   * fill, computed once when it is built. A block lifecycle point is raised
   * only when it is here.
   */
  filledPoints?: ReadonlySet<string>;
  /**
   * @internal The block whose resolved fills this definition raises with,
   * when it is an adapted copy of it (`.connectInput()`, `.connectOutput()`,
   * `.rescue()`, `.mapModelOutput()`): a router may select such a copy at run
   * time, which no build walk saw. Absent on a block that is its own owner,
   * including an `.as()` copy, which is a block of its own.
   */
  hookOwner?: BlockDefinition<any, any>;
  /**
   * A generator's authored static `tools` array, kept for the definition-time
   * walk. `generator()` rewrites `config.tools` into one async resolver when a
   * mixin contributes tools, which hides the authored array from a walk
   * that reads `config.tools`; this field keeps the tool edge walkable either
   * way. Absent when `tools` was omitted or authored as a function.
   *
   * Retained for structure only — the model is offered what `config.tools`
   * resolves to.
   */
  staticTools?: readonly BlockDefinition<any, any>[];
  /**
   * The address this block dispatches to, when it is a dispatcher.
   *
   * Stamped by `dispatcher()` (and by the task board on its dispatch block)
   * and carried across every rebuild path, so `defineFlow` can walk the graph
   * and refuse an address that resolves no entry, and a board can read which
   * of its assignees dispatch without running anything. `undefined` on every block
   * that dispatches nothing, which is every block that computes.
   */
  dispatch?: DispatchAddress;

  connectInput<TFrom>(mapper: ConnectorFn<TFrom, TInput>): BlockDefinition<ZodTypeAny, TOutputSchema>;
  connectOutput<TTo>(
    mapper: (output: TOutput, ctx: BlockContext) => TTo | Promise<TTo>
  ): BlockDefinition<TInputSchema, ZodTypeAny>;
  /**
   * Declare a separate, model-visible representation of this block's output
   * for use when the block is installed as a tool on a generator. The mapper
   * runs when the tool call completes, and its string is what the model reads
   * for that call on its next step. The string is recorded on the call's
   * `tool_output` item, and a resume or a later turn's history reads it there.
   *
   * The structured `TOutput` continues to flow through the block graph
   * unchanged: a `tool_output` item's `output`, downstream sequencer steps,
   * the devtool and tests all see the original value. Both `TInputSchema` and
   * `TOutputSchema` are preserved.
   *
   * The mapper is a property of the block definition. When the block is used
   * as a regular sequencer step (not via `tools: [...]`), the mapper is
   * silently inert.
   *
   * The mapper runs once per call. Only a model that runs its own tool loop
   * (one with no `generateStep` or `streamStep`) asks for the string again.
   */
  mapModelOutput(
    mapper: (output: TOutput, ctx: BlockContext) => string | Promise<string>
  ): BlockDefinition<TInputSchema, TOutputSchema>;

  /**
   * Wrap this block so that, when executed inside a sequencer step, it emits
   * a `tool_output` item with the same envelope and lifecycle the AI SDK
   * tool-loop wrapper produces inside generators. The wrapped block runs
   * normally and returns its typed output unchanged.
   *
   * Use this when a tool has been moved out of an LLM-driven loop into a
   * deterministic prefetch (e.g. inside a `.parallel({...})` step) and the
   * transcript should keep showing it as a tool pill.
   *
   * Attribution (`itemVisibility`, `agentName`) is supplied via opts; when omitted
   * the fields are not stamped on the emitted item.
   */
  asTool(
    opts?: AsToolOpts
  ): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;

  /**
   * Return a copy of this block under a new name, a new description, or both.
   * Everything else is the same block: schemas, connectors, resources,
   * mixins, rescue handlers and the model-output mapper ride the copy.
   *
   * The new name is the copy's only name: the model calls it by that name,
   * and its items, trace rows, errors and resume points carry it. The original
   * block is not changed. An omitted option keeps the original's value; a
   * blank name is refused when the copy is built.
   *
   * Unlike {@link asTool}, `.as()` adds nothing at run time — no wrapper and
   * no extra `tool_output`. The two stack: `block.as({ name }).asTool()` shows
   * a tool pill under the new name, while `block.asTool().as({ name })`
   * renames only the wrapper and the pill keeps the original name.
   *
   * Returns a plain block definition, so on a sequencer finish adding steps
   * first and rename last.
   *
   * Known limitation: a copy of a `dispatcher()` block still names its
   * dispatches and dispatch refusals with the original name.
   */
  as(options: BlockAsOptions): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;

  /**
   * Return a copy of this block that recovers from its own failures. If the
   * block throws a non-`SuspensionError`, the first handler whose `when` matches
   * runs — receiving the thrown error, with the same scoped context the block
   * executed in (so it can read sequencer state) — and its output is returned in
   * place of the throw. The enclosing sequencer chain, `forEach` fan-out,
   * `parallel` branch, or `router` route therefore continues to the next step.
   * `ctx.wasRescued(block)` reports `true` afterwards.
   *
   * Available on every block kind. A leaf step recovers and the chain
   * continues; a whole sequencer recovers as a unit (the steps after the failure
   * have already unwound) — the same behavior as `SequencerDefinition.rescue()`,
   * which is the chain-level spelling.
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

// BP-011; FIX-503.
/**
 * Internal substrate view of a block. Adds the `run` dispatch
 * entry point that the runtime uses to actually execute a block. Recovered
 * from a public `BlockDefinition` via `asRuntime()` at substrate boundaries.
 *
 * Not part of the public API surface — `run` is invisible on `BlockDefinition`,
 * so user code can't call `block.run(...)` without first laundering through
 * `asRuntime()`. That deliberate friction is the firewall against handlers calling blocks: anyone who
 * reaches for `asRuntime` inside a handler is signing their name on the
 * deviation. There is no runtime guard.
 *
 * @internal
 */
export interface BlockRuntime<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> extends BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
  /** @internal — dispatch entry point used by the substrate. */
  run(input: TInput, ctx: BlockContext): Promise<TOutput>;
  /**
   * @internal — mapper installed via `mapModelOutput`. Read by the generator
   * tool bridge (`compileToolsWithExecute`) and forwarded as `toModelOutput`
   * on the resulting `GeneratorModelTool`. Absent on blocks that never call
   * `mapModelOutput`.
   */
  _modelOutputMapper?: (output: TOutput, ctx: BlockContext) => string | Promise<string>;
}

/**
 * Substrate-only helper that recovers the runtime view of a block. Pure
 * type-level cast — every `BlockDefinition` produced by `buildBlock`
 * carries the `run` method at runtime. Substrate (executor, sequencer,
 * router, generator tool loop, CLI block runner) uses this at the call
 * boundary.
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
 * The task scope an emitted item carries, read off the runtime identity
 * (`ctx._blockIdentity`): the task the item belongs to and the container that
 * owns it. Each key is present only when the identity defines it
 * (`!== undefined`, so an empty string is kept); an absent key is omitted, not
 * set to `undefined`. Harness emitters spread or stamp what this returns; it
 * decides nothing about which owner wins when an emitter has its own nesting.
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

/**
 * Derive-once utility for block-level state schemas.
 * When a Zod schema is provided, infer the value type. When absent (undefined), fall back
 * to Record<string, unknown> so that ctx.session.state etc. remain loosely typed.
 */
export type InferStateFromSchema<T> =
  T extends ZodTypeAny ? z.infer<T> : Record<string, unknown>;

/**
 * Derive-once utility for block-level resource schemas.
 * Given a Zod object schema like `z.object({ artifacts: artifactStateSchema })`,
 * produces a typed resource handle map: `{ artifacts: ResourceRef<ArtifactState> }`.
 * When absent (undefined), falls back to the untyped default.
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

/**
 * Combined resource inference: prefers DefinedResource-based definitions
 * when available, otherwise falls back to schema-based inference.
 */
export type InferBlockResources<TSchemas, TDefs> =
  TDefs extends Record<string, DeclaredResourceEntry>
    ? InferResourcesFromDefinitions<TDefs>
    : InferResourcesFromSchemas<TSchemas>;

/**
 * Derive typed state handles from block-level target state schemas.
 * Each declared target name maps to `StateRef<z.infer<schema>> | undefined`.
 */
export type InferTargetStatesFromSchemas<TSchemas> =
  TSchemas extends Record<string, ZodTypeAny>
    ? Record<string, ZodTypeAny> extends TSchemas
      // The open map (`BlockContext`'s default): any name, an untyped handle.
      ? Record<string, StateRef | undefined>
      : { [K in keyof TSchemas]: StateRef<z.infer<TSchemas[K]>> | undefined }
    : Record<string, never>;

/**
 * @internal What a hook block places: its hook, and whether it is the default
 * placement (`h.block`), which applies the default rules (one answer, one
 * failure rule per fill count), or a `.handler()`, which decides.
 */
export type HookPlacementInfo = {
  readonly hook: HookPoint;
  readonly isDefault: boolean;
};
