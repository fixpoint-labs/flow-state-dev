import { z, type ZodTypeAny } from "zod";
import type {
  BlockContext,
  BlockDefinition,
  ConnectorFn,
  InferStateFromSchema,
  RescueHandlerSpec
} from "../types/block";
import type { UsesEntry } from "../capability/types";
import type { HookDefinition, HookDeclarationOptions, HookFillsConfig } from "../hooks/define-hook";
import type { StepOptions } from "./internal/arg-shapes";

export type { StepOptions, StepOutcome } from "./internal/arg-shapes";

// FIX-914.
/**
 * Shorthand for a `BlockContext` whose `sequencer.state` slot is typed from
 * a sequencer-level `stateSchema`. Other generics fall back to the same
 * defaults `BlockContext` itself uses (`Record<string, unknown>` for state
 * slots, `unknown` for parent input, etc.) so non-sequencer accesses still
 * surface typos as type errors instead of silently passing under `any`.
 *
 * The sequencer's own DSL callbacks (`.step`/`.tap`/`.loopBack`'s
 * `when`, etc.) run AS the sequencer's own scope, so `ctx.self` mirrors
 * `ctx.sequencer` here — both typed from the same `TStateSchema`. (A
 * sequencer's `ctx.parent` — its own enclosing block's state — isn't typed
 * here; it falls back to `BlockContext`'s untyped default, same as before
 * this addressing mode existed.)
 */
export type SequencerCtx<
  TStateSchema extends ZodTypeAny | undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
> =
  BlockContext<
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, import("../types/resource").AnyResourceRef>,
    InferStateFromSchema<TStateSchema>,
    unknown,
    undefined,
    {},
    InferStateFromSchema<TStateSchema>,
    Record<string, unknown>,
    import("../types/block").InferFlowConfigFromSchema<TFlowConfigSchema>
  >;

export type ParallelStep<TCurrent> =
  | BlockDefinition<any, any>
  | {
      connector: ConnectorFn<TCurrent, unknown>;
      block: BlockDefinition<any, any>;
    };

export type ParallelStepOutput<TStep> = TStep extends { outputSchema: { _output: infer V } }
  ? V
  : TStep extends { block: { outputSchema: { _output: infer V } } }
    ? V
    : never;

export type BranchStep<
  TInput,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
> = readonly [
  connector: ConnectorFn<TInput, any>,
  condition: (input: any, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
  block: BlockDefinition<any, any>
];

export type BranchStepOutput<TStep> = TStep extends readonly [
  ConnectorFn<any, any>,
  (input: any, ctx: any) => boolean | Promise<boolean>,
  { outputSchema: { _output: infer V } }
]
  ? V
  : never;

export type SideChainResult = {
  name: string;
  status: "fulfilled" | "rejected";
  value?: unknown;
  reason?: Error;
};

/** Extracts the config parameter type from a block factory function. */
export type FactoryConfig<TFactory> = TFactory extends (config: infer C) => any ? C : never;

/**
 * Transforms a factory's config for inline use in a sequencer chain.
 * - Omits inputSchema (auto-injected from previous step's outputSchema)
 * - Makes name optional (auto-generated if omitted)
 * - Overrides execute to receive TInput (the chain's current output type)
 */
export type InlineConfig<
  TFactory,
  TInput,
  TOutputSchema extends ZodTypeAny,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TOutput = z.infer<TOutputSchema>,
> = Omit<FactoryConfig<TFactory>, "inputSchema" | "name" | "outputSchema" | "execute"> & {
  name?: string;
  outputSchema: TOutputSchema;
  execute?: (input: TInput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => TOutput | Promise<TOutput>;
};

/**
 * Inline config for tap (output discarded, outputSchema optional).
 */
export type InlineTapConfig<
  TFactory,
  TInput,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
> = Omit<FactoryConfig<TFactory>, "inputSchema" | "name" | "outputSchema" | "execute"> & {
  name?: string;
  outputSchema?: ZodTypeAny;
  execute?: (input: TInput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => unknown | Promise<unknown>;
};

/** Factory function type — matches handler(), generator(), router(). */
export type InlineBlockFactory = (config: any) => BlockDefinition<any, any>;

/**
 * Trailing options for `.forEach()`.
 *
 * `blocks` declares the blocks a per-item **factory** can produce. A factory
 * builds its block only when the iteration runs, so on its own it leaves
 * nothing for `defineFlow` to walk — a dispatcher composed inside it would
 * escape the definition-time address check, and its declarations would not
 * bubble. Declared blocks are children of the step on exactly the terms the
 * block-shaped call's element block is: walked for reachability, merged for
 * resources. Redundant with a block-shaped call, which
 * already knows its element.
 */
export type IterationOptions = {
  maxConcurrency?: number;
  blocks?: readonly BlockDefinition<any, any>[];
};

/** Trailing options for `.forEachSideChain()`; `blocks` as on {@link IterationOptions}. */
export type SideChainIterationOptions = {
  concurrency?: number;
  blocks?: readonly BlockDefinition<any, any>[];
};

/**
 * Sequencer DSL definition. Types flow through the chain via schema inference:
 * - TInput/TOutput are runtime value types (e.g., `number`, `string`)
 * - Types are inferred from Zod schemas on BlockDefinition via `z.infer<>`
 * - Connectors and conditions receive properly typed values from the previous step
 *
 * The sequencer extends BlockDefinition<any, any> at the boundary for structural compatibility.
 */
export interface SequencerDefinition<
  TInput,
  TOutput,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
> extends BlockDefinition<any, any> {
  // step(block) — infer output from block's output schema
  step<TOutSchema extends ZodTypeAny>(
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // step(block, options) — per-step dispatch options (FIX-1005)
  step<TOutSchema extends ZodTypeAny>(
    block: BlockDefinition<any, TOutSchema>,
    options: StepOptions
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // step(factory, inlineConfig) — inline block definition
  step<TFactory extends InlineBlockFactory, TOutputSchema extends ZodTypeAny>(
    factory: TFactory,
    config: InlineConfig<TFactory, TOutput, TOutputSchema, TStateSchema, TFlowConfigSchema>
  ): SequencerDefinition<TInput, z.infer<TOutputSchema>, TStateSchema, TFlowConfigSchema>;
  // step(connector, block) — connector transforms, block output inferred
  step<TStepIn, TOutSchema extends ZodTypeAny>(
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // step(connector, block, options) — both
  step<TStepIn, TOutSchema extends ZodTypeAny>(
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>,
    options: StepOptions
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;

  // stepIf(condition, block) — conditional, union of current | block output
  stepIf<TOutSchema extends ZodTypeAny>(
    condition: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, TOutput | z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // stepIf(condition, block, options) — per-step dispatch options (FIX-1005)
  stepIf<TOutSchema extends ZodTypeAny>(
    condition: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    block: BlockDefinition<any, TOutSchema>,
    options: StepOptions
  ): SequencerDefinition<TInput, TOutput | z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // stepIf(condition, factory, inlineConfig) — conditional inline
  stepIf<TFactory extends InlineBlockFactory, TOutputSchema extends ZodTypeAny>(
    condition: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    factory: TFactory,
    config: InlineConfig<TFactory, TOutput, TOutputSchema, TStateSchema, TFlowConfigSchema>
  ): SequencerDefinition<TInput, TOutput | z.infer<TOutputSchema>, TStateSchema, TFlowConfigSchema>;
  // stepIf(condition, connector, block) — conditional with connector
  stepIf<TStepIn, TOutSchema extends ZodTypeAny>(
    condition: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, TOutput | z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  // stepIf(condition, connector, block, options) — both
  stepIf<TStepIn, TOutSchema extends ZodTypeAny>(
    condition: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>,
    options: StepOptions
  ): SequencerDefinition<TInput, TOutput | z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;

  map<TNext>(
    mapper: (input: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => TNext | Promise<TNext>
  ): SequencerDefinition<TInput, TNext, TStateSchema, TFlowConfigSchema>;

  parallel<TSteps extends Record<string, ParallelStep<TOutput>>>(
    steps: TSteps,
    options?: { maxConcurrency?: number }
  ): SequencerDefinition<TInput, { [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }, TStateSchema, TFlowConfigSchema>;

  // forEach(block) — infer element output from block's output schema
  forEach<TOutSchema extends ZodTypeAny>(
    blockOrFactory:
      | BlockDefinition<any, TOutSchema>
      | ((item: TOutput extends readonly (infer TItem)[] ? TItem : unknown, index: number, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => BlockDefinition<any, TOutSchema>),
    options?: IterationOptions
  ): SequencerDefinition<TInput, z.infer<TOutSchema>[], TStateSchema, TFlowConfigSchema>;
  // forEach(connector, block) — connector provides items, block output inferred
  forEach<TStepIn, TOutSchema extends ZodTypeAny>(
    connector: ConnectorFn<TOutput, TStepIn[]>,
    blockOrFactory:
      | BlockDefinition<any, TOutSchema>
      | ((item: TStepIn, index: number, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => BlockDefinition<any, TOutSchema>),
    options?: IterationOptions
  ): SequencerDefinition<TInput, z.infer<TOutSchema>[], TStateSchema, TFlowConfigSchema>;

  // forEachSideChain(block) — fire-and-forget fan-out, dispatches each iteration as side-chain work
  forEachSideChain(
    blockOrFactory:
      | BlockDefinition<any, any>
      | ((item: TOutput extends readonly (infer TItem)[] ? TItem : unknown, index: number, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => BlockDefinition<any, any>),
    options?: SideChainIterationOptions
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  // forEachSideChain(connector, block) — connector provides items, each dispatched as side-chain work
  forEachSideChain<TStepIn>(
    connector: ConnectorFn<TOutput, TStepIn[]>,
    blockOrFactory:
      | BlockDefinition<any, any>
      | ((item: TStepIn, index: number, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => BlockDefinition<any, any>),
    options?: SideChainIterationOptions
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  // doUntil — loop block output inferred from schema
  doUntil<TOutSchema extends ZodTypeAny>(
    condition: (value: z.infer<TOutSchema> | TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  doUntil<TStepIn, TOutSchema extends ZodTypeAny>(
    condition: (value: z.infer<TOutSchema> | TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;

  // doWhile — loop block output inferred from schema
  doWhile<TOutSchema extends ZodTypeAny>(
    condition: (value: z.infer<TOutSchema> | TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;
  doWhile<TStepIn, TOutSchema extends ZodTypeAny>(
    condition: (value: z.infer<TOutSchema> | TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, TOutSchema>
  ): SequencerDefinition<TInput, z.infer<TOutSchema>, TStateSchema, TFlowConfigSchema>;

  loopBack(
    targetStepName: string,
    options: {
      when?: (value: unknown, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>;
      maxIterations: number;
    }
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  /**
   * Declare a point here and raise it with the running value: the blocks the
   * flow fills it with run as taps (their output is dropped, the value passes
   * on). Fill it from this sequencer's `hooks` config. `options` fix how it
   * runs: `alongside` runs the fills as side-chain work; `rescue` is
   * `"report"` or `.rescue()`'s handlers. Left out, the step waits for each
   * fill in order and a failure fails the step.
   */
  hook(hook: HookDefinition, options?: HookDeclarationOptions): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  sideChain(block: BlockDefinition<any, any>, options?: { name?: string }): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  sideChain<TStepIn>(
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, any>,
    options?: { name?: string }
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  /**
   * Conditional variant of `.sideChain()` — dispatches a fire-and-forget sidechain
   * only when the condition is truthy. Complete no-op when falsy (no items, no trace).
   *
   * The condition is evaluated once per execution before dispatching. The
   * function form receives the running step value first and the
   * `BlockContext` second — matching `.stepIf` and `.tapIf` — so authors can
   * gate dispatch on either the upstream output or live session/request
   * state.
   */
  sideChainIf(
    condition:
      | boolean
      | ((value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>),
    block: BlockDefinition<any, any>,
    options?: { name?: string }
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  sideChainIf<TStepIn>(
    condition:
      | boolean
      | ((value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>),
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, any>,
    options?: { name?: string }
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  waitForSideChain(options?: {
    failOnError?: boolean;
    timeoutMs?: number;
  }): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  tap(
    blockOrFn:
      | BlockDefinition<any, any>
      | ((value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => void | Promise<void>)
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  tap<TFactory extends InlineBlockFactory>(
    factory: TFactory,
    config: InlineTapConfig<TFactory, TOutput, TStateSchema, TFlowConfigSchema>
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  tap<TStepIn>(
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, any>
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  tapIf(
    condition: (value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    blockOrFn:
      | BlockDefinition<any, any>
      | ((value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => void | Promise<void>)
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
  tapIf<TStepIn>(
    condition: (value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    connector: ConnectorFn<TOutput, TStepIn>,
    block: BlockDefinition<any, any>
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  rescue(handlers: RescueHandlerSpec[]): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  branch<TBranches extends Record<string, BranchStep<TOutput, TStateSchema, TFlowConfigSchema>>>(
    branches: TBranches
  ): SequencerDefinition<TInput, BranchStepOutput<TBranches[keyof TBranches]>, TStateSchema, TFlowConfigSchema>;

  /** Run an array of blocks concurrently with the same input, collect all results as an ordered array. Like Promise.all. */
  stepAll<TSteps extends Array<ParallelStep<TOutput>>>(
    steps: [...TSteps],
    options?: { maxConcurrency?: number }
  ): SequencerDefinition<TInput, { [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }, TStateSchema, TFlowConfigSchema>;

  /** Try blocks sequentially in order. Return the first successful result; skip remaining blocks. Throws AggregateError if all fail. */
  stepAny(
    blocks: BlockDefinition<any, any>[]
  ): SequencerDefinition<TInput, unknown, TStateSchema, TFlowConfigSchema>;

  /** Run blocks concurrently, return the first successful result, abort the rest. Throws AggregateError if all fail. */
  race(
    blocks: BlockDefinition<any, any>[],
    options?: { maxConcurrency?: number }
  ): SequencerDefinition<TInput, unknown, TStateSchema, TFlowConfigSchema>;

  /**
   * Suspend the chain until `predicate` over the request's item stream
   * returns true, or until `timeoutMs` elapses (whichever comes first).
   *
   * Evaluation: once synchronously at entry against the items already
   * emitted on the response (no subscription if it returns true). That
   * entry check sees what `getItems()` retains: every non-transient item,
   * but only the most recent `maxBufferSize` (default 10,000) done
   * transient ones, such as `resource_change`. Otherwise
   * the runtime subscribes to subsequent item lifecycle events and re-runs
   * the predicate on each — exactly once per event. On timeout or parent
   * abort the subscription is torn down.
   *
   * Output: `{ timedOut: false }` when the predicate became true,
   * `{ timedOut: true }` when the timer fired first. Parent abort also
   * resolves with `{ timedOut: false }` — `timedOut` is strictly a timer
   * signal, not a cancellation signal. Callers that need to distinguish
   * "condition met" from "request cancelled" should check `ctx.signal.aborted`
   * on the next step (the sequencer kernel also short-circuits between steps
   * on an aborted signal). If the predicate itself throws the error
   * propagates after teardown.
   *
   * `wakeOn` is an optional cheap pre-filter on item events. When provided,
   * the predicate is only re-evaluated for items the filter matches. Use
   * to reduce wake-cost in high-fanout patterns (e.g. a task-board worker
   * that only cares about `task-change` items, not `resource_change` churn
   * from sibling workers). The filter does NOT affect the initial on-entry
   * predicate evaluation; that always runs once before any subscription.
   */
  waitForCondition(
    predicate: (items: readonly import("../items/types").OutputItem[]) => boolean,
    options: {
      timeoutMs: number;
      wakeOn?: (
        item: import("../items/types").OutputItem,
        kind: "added" | "updated" | "done"
      ) => boolean;
    }
  ): SequencerDefinition<TInput, { timedOut: boolean }, TStateSchema, TFlowConfigSchema>;

  /** Exit the sequencer chain early if condition returns true. Current value becomes the sequencer output. */
  exitIf(
    condition: (value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  /**
   * Throw an error if `condition` returns true — a guard primitive for
   * halting the chain when an invariant fails. The error is supplied as
   * either a static `Error` or a factory `(value, ctx) => Error` so the
   * message can carry runtime context. Pairs with `.rescue([{ when: [...] }])`
   * when a typed early-stop pattern is wanted.
   */
  throwIf(
    condition: (value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => boolean | Promise<boolean>,
    error: Error | ((value: TOutput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => Error | Promise<Error>)
  ): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;

  /**
   * Build-time conformance check between the sequencer's declared `outputSchema`
   * (from config) and the chain's tracked schema (inferred from the final step).
   * Throws `SequencerSchemaMismatchError` when structurally incompatible. No-op
   * when either schema is undefined.
   *
   * Conservative — checks top-level kind, object key sets, array element kinds,
   * and one level of object-value kinds. Does NOT verify deep schema equivalence,
   * refinements, brands, or union-variant shapes.
   *
   * Returns `void`. Call as a terminal assertion (typically at end of build or
   * in a setup test) — DSL operations added after `.validate()` are NOT covered
   * by the check.
   */
  validate(): void;

  // connectInput — native override returns SequencerDefinition (not a wrapper block)
  connectInput<TFrom>(
    mapper: ConnectorFn<TFrom, TInput>
  ): SequencerDefinition<TFrom, TOutput, TStateSchema, TFlowConfigSchema>;
}

export type SequencerConfig<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
> = {
  name: string;
  // FIX-1331.
  /**
   * What this sequencer requires of whatever flow installs it.
   * Types `ctx.flow.config` in every DSL callback — connectors, taps,
   * conditions — and makes the flow refuse when it cannot supply a bag that
   * satisfies it. See {@link BlockConfig.flowConfigSchema}.
   */
  flowConfigSchema?: TFlowConfigSchema;
  description?: string;
  transient?: boolean;
  // FIX-401; FIX-141.
  /**
   * When true (default), the sequencer's state is checkpointed to
   * `stores.checkpoints` at every step boundary. The Phase 2 resume runtime
   * reads the latest checkpoint to pick up after an interrupted
   * request. Set `false` to opt out — typically for tests or single-shot
   * ephemeral sequencers where persistence is unwanted overhead.
   *
   * Latest-only semantics: storage is constant per sequencer regardless of
   * step count. See `SequencerCheckpoint`.
   */
  durable?: boolean;
  inputSchema?: TInputSchema;
  outputSchema?: ZodTypeAny;
  // FIX-914.
  /** This sequencer's own request-scoped state (an alias: also exposed
   *  as `ctx.self` within its own DSL callbacks, in addition to `ctx.sequencer`). */
  stateSchema?: TStateSchema;
  /** Capabilities to install. Merges resources, state schemas, targets,
   *  and any active preset surfaces into this sequencer's config. */
  uses?: readonly UsesEntry[];
  /**
   * Fills for the points this sequencer declares with `.hook()`: hook name to
   * the blocks that fill it, in order.
   */
  hooks?: HookFillsConfig;
  /**
   * Active status message for this sequencer — declarative sugar for
   * `ctx.emit.status()` at sequencer start. A static string is emitted once
   * when the sequencer enters execution; a function receives `(input, ctx)`
   * and its return value is emitted.
   */
  activeStatusMessage?: string | ((input: TInput, ctx: SequencerCtx<TStateSchema, TFlowConfigSchema>) => string);
  container?: {
    component?: string;
    label?: string | ((input: TInput) => string);
    metadata?: Record<string, unknown> | ((input: TInput) => Record<string, unknown>);
  };
};

export type SequencerSideChainTask = {
  name: string;
  promise: Promise<SideChainResult>;
};

export type SequencerRuntimeState = {
  stepHistory: string[];
  loopCounts: Map<string, number>;
  /**
   * Per-sequencer fallback work list. Populated only when the request-scoped
   * side-chain pool is absent (unit-test contexts without `_requestSideChainPool`). When
   * a pool is present, sequencer DSL pushes tasks onto the pool tagged with
   * `scopeId`, and this list stays empty.
   */
  pendingSideChainTasks: SequencerSideChainTask[];
  stateVersion: number;
  /**
   * Per-sequencer-instance scope ID. `.sideChain()` / `.sideChainIf()` /
   * `.forEachSideChain()` tag pool tasks with this id so `.waitForSideChain()`
   * drains only the calling sequencer's contributions to the pool.
   */
  scopeId: string;
  /**
   * The sequencer definition running this chain. A `.hook()` step raises its
   * point as this block, so the engine finds the fills the flow resolved for it.
   */
  owner?: BlockDefinition<any, any>;
  // FIX-573 §3.3.
  /**
   * Path of the most recently invoked child block within this sequencer. Used
   * by subsequent ops to compute the `input.source` ref for the next child.
   * Undefined before the first child runs (sequencer head)
   * and for ops that don't dispatch a child (`.map`, `.exitIf`, etc.).
   */
  lastChildPath?: string;
  // FIX-573 §3.3.
  /**
   * Running BlockValue descriptor for the sequencer's value as it would feed
   * into the next op. Mirrors the running output descriptor at
   * sequencer level, but expressed as a `BlockValueInternal` source so it can
   * be stamped directly onto the next child's `input.source`. Aggregator ops
   * (`.parallel`, `.stepAll`, `.forEach`) write a `structure` here so the
   * downstream sequential op stamps a structure-shaped input rather than a
   * single ref.
   */
  lastChildInputHint?: import("../items/types").BlockValueInternal<unknown>;
  // FIX-643.
  /**
   * Active `loopBack` generation for child path construction. 0
   * (the default) on the first pass and after a loop exits, so child paths are
   * unchanged for non-looping code. Each `loopBack` jump bumps it to the next
   * value of `loopJumps`, so steps re-executed in pass N get a `loop[N]`
   * parent-path prefix and a distinct `blockInstanceId` per pass, even when two
   * `loopBack`s target the same step.
   */
  activeLoopGeneration: number;
  /** Jumps taken by any `loopBack` in this sequencer run; the source of each pass's generation. */
  loopJumps: number;
  /**
   * The generation each `loopBack` (by step index) last jumped into, while
   * that pass is still open. A loop that exits inside a later loop's pass
   * returns to that pass's generation rather than to 0, so the steps after it
   * never reuse a path from an earlier pass (which a resume's replay log would
   * answer with that earlier pass's output).
   */
  openLoopPasses: Map<number, number>;
};
