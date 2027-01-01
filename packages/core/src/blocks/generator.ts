import { z, type ZodTypeAny } from "zod";
import { OutputValidationError } from "../errors/output-validation-error";
import { isAbortLike, rootCause } from "../errors/abort";
import { ContextLengthError, contextLengthErrorFrom } from "../errors/context-length-error";
import { SuspensionError, SuspensionRejectedError, SuspensionTimeoutError } from "../errors/suspension-error";
import { jsonSchema } from "ai";
import { jsonrepair } from "jsonrepair";
import { zodToJsonSchema } from "zod-to-json-schema";
import { getZodTypeName } from "../helpers/zod-introspect";
import { walkBlockGraph } from "../helpers/block-graph";
import { assertStrictCompatible } from "../models/makeSchemaStrict";
import { isTextOutputSchema } from "../models/output-root";
import { withPreparedMessages } from "../models/prepared-model";
import { assertModelTimeout } from "../errors/model-stall";
import { providerAttachmentAccepts } from "../models/attachment-accepts";
import { attemptUsageOf } from "../models/step-attempt";
import { attemptAccountOf } from "../models/model-account";
import type { AttachmentAccepts } from "../attachments";
import type {
  BlockConfig,
  BlockContext,
  BlockDefinition,
  ConnectorFn,
  InferBlockResources,
  InferFlowConfigFromSchema,
  InferStateFromSchema,
  InternalBlockContext,
  RetryPolicy
} from "../types/block";
import { asRuntime } from "../types/block";
import type { ItemQuery } from "../types/scope";
import type { GeneratorStepItem, ItemVisibility } from "../items/types";
import type { AnyResourceRef } from "../types/resource";
import type { DeclaredResourceEntry } from "../types/block";
import type {
  CachingConfig,
  GeneratorModel,
  GeneratorModelTimeout,
  GeneratorModelResult,
  GeneratorModelSource,
  GeneratorModelStreamChunk,
  GeneratorModelTool,
  GeneratorModelToolCall,
  GeneratorModelUsage,
  GeneratorSearchConfig,
  GeneratorStepResult,
  ModelAccount,
  ModelIdentity,
  PrepareStepFn,
  ProviderTool
} from "../types/model";
import {
  buildAssistantToolCallMessage,
  buildToolResultMessage,
  failedToolResultText,
  toolResultOutputForModel,
  type LLMToolResultOutput,
} from "../models/llm-messages";
import type { ModelSelection } from "../models/selectModel";
import { isModelSelection } from "../models/selectModel";
import type { ProviderPreference } from "../models/types";
import type { ToolsConfig } from "../types/flow";
import type {
  MixinRef,
  InferMixinFns,
  InferMixinOwnState,
  InferMixinResources,
  InferMixinSequencerState,
  InferMixinSessionState,
  MergeTargetSchemas,
  Prettify,
  DisabledTools,
  PresetDef,
  UsesEntry,
} from "../mixin/types";

import { resolveActivePresets, flattenMixins, getBaseMixin, presetFills } from "../mixin/merge";
import type { MaybePromise } from "../schema/common";
import { buildBlock } from "./internal/build-block";
import {
  describeFlowConfigMismatch,
  findFlowConfigMismatch,
  type FlowConfigRequirement,
} from "../helpers/flow-config";
import { sanitizeToolName, computeToolAliases, assertUniqueToolNames } from "../helpers/tool-name";
import { resolveMixins, mixinMatchesAgent } from "./internal/resolve-mixins";
import {
  objectFormHasNestedFunction,
  type ContextObject,
} from "./context-aggregator";
import {
  definePromptFile,
  getPromptFileBrand,
  isPromptFile,
  type PromptFile,
  type PromptFileBrand,
} from "../prompt/prompt-file";
import { getEmitterItemCount, toError } from "./internal/utils";
import type { RuntimeItem } from "../items/internal";
import { ROOT_BLOCK_PATH } from "./internal/block-instance-id";
import {
  reconstructGeneratorResume,
  validateResumableTool,
  readPersistedPreludePrefixCount,
  type GeneratorResumeReconstruction,
  type ResumeStepCall,
} from "./internal/generator-resume";
import {
  assembleMessages,
  buildSystemPrefix,
  asUserMessage,
  type PromptFileConfigMeta,
  type PromptSlot,
} from "./internal/message-assembly";
import { buildToolExecutor, type ToolResult } from "./internal/tool-executor";
import { rejectToolObservers } from "../flow/retired-tool-observers";
import { emitToolOutputAround, ToolModelOutputMapError } from "./internal/emit-tool-output";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";

const DEFAULT_MAX_ITERATIONS = 8;
const DEFAULT_REPAIR_ATTEMPTS = 1;

// ---------------------------------------------------------------------------
// Dynamic mixin helpers — resolve context/tools from runtime-resolved caps
// ---------------------------------------------------------------------------

interface DynamicMixinSurface {
  contextEntries: Array<unknown>;
  // FIX-1613.
  /** History query entries — see `PresetDef.history`. */
  historyEntries: Array<NonNullable<PresetDef["history"]>>;
  /** Tools turned off — see `PresetDef.disabledTools`. */
  disabledToolEntries: Array<NonNullable<PresetDef["disabledTools"]>>;
  tools: GeneratorTool[];
  // FIX-1393.
  /** Fence-exempt controls — see `PresetDef.controlTools`. */
  controlTools: GeneratorTool[];
}

/**
 * Which tool buckets a caller will use. A preset's `tools` or `controlTools`
 * may be a function, so a bucket the caller would discard is not resolved at
 * all: a resolver can be costly or have effects.
 */
interface DynamicMixinCollect {
  tools: boolean;
  controlTools: boolean;
}

/**
 * Extract context and tool entries from a mixin's active presets in a
 * single traversal. Its nested static uses are flattened first
 * (flattenMixins: dependencies first, each once, so a dependency two
 * mixins share counts once, as it does on a static uses entry); then
 * each one's own presets are read, the mixin's last.
 * Only the tool buckets named in `collect` are resolved; the others come back empty.
 */
async function resolveDynamicMixinSurface(
  mixin: MixinRef,
  ctx: BlockContext,
  collect: DynamicMixinCollect,
): Promise<DynamicMixinSurface> {
  const surface: DynamicMixinSurface = { contextEntries: [], historyEntries: [], disabledToolEntries: [], tools: [], controlTools: [] };
  const nested = mixin.uses
    ? flattenMixins(mixin.uses.filter((e): e is MixinRef => typeof e !== "function"))
    : [];
  for (const each of [...nested, mixin]) {
    await collectOwnPresets(each, ctx, collect, surface);
  }
  return surface;
}

/** One mixin's own active presets into `surface`, its nested uses left to the caller. */
async function collectOwnPresets(
  mixin: MixinRef,
  ctx: BlockContext,
  collect: DynamicMixinCollect,
  surface: DynamicMixinSurface,
): Promise<void> {
  // Open config is a build-time transform resolved by mergeMixins. A
  // config-declaring mixin reaching the dynamic `uses` path — returned
  // directly by a dynamic resolver, or nested in a dynamically-resolved
  // mixin's own `uses` — is only known at request time, and this path
  // resolves presets only, so its resolver surface would be silently dropped.
  // Reject it (whether configured via `.with()` or relying on a schema
  // default) with a clear error; v1 supports config on static uses only
  // (FIX-915).
  const base = getBaseMixin(mixin);
  if (base.__configDef) {
    throw new Error(
      `Mixin "${base.name}" declares open config but was reached through a ` +
      `dynamic uses resolver, which is not supported. Use it on a static uses entry.`
    );
  }

  const { contextEntries, historyEntries, tools, controlTools } = surface;
  for (const { name, preset } of resolveActivePresets(mixin)) {
    // Fills resolve when the flow is built, never per run: a hook-carrying
    // preset selected here would run nowhere. Refused by name (epic ER-2).
    if (presetFills(preset)) {
      throw new Error(
        `Mixin "${base.name}" preset "${name}" carries hooks, but was reached through a dynamic uses ` +
        `resolver. Hooks resolve when the flow is built: list the mixin on a static uses entry, or ` +
        `turn the preset off (.with({ ${name}: false })).`
      );
    }
    if (preset.context) {
      const entries = Array.isArray(preset.context) ? preset.context : [preset.context];
      contextEntries.push(...entries);
    }
    if (preset.history !== undefined) {
      historyEntries.push(preset.history);
    }
    if (preset.disabledTools !== undefined) {
      surface.disabledToolEntries.push(preset.disabledTools);
    }
    if (collect.tools && preset.tools) {
      if (Array.isArray(preset.tools)) {
        tools.push(...preset.tools);
      } else {
        tools.push(...(await preset.tools(ctx)));
      }
    }
    // Fence-exempt controls travel the same path but stay in their own bucket
    // so the generator's fence can tell them apart (FIX-1393).
    if (collect.controlTools && preset.controlTools) {
      if (Array.isArray(preset.controlTools)) {
        controlTools.push(...preset.controlTools);
      } else {
        controlTools.push(...(await preset.controlTools(ctx)));
      }
    }
  }
}

// FIX-1613.
/**
 * The query the generator's mixins add to its history reads:
 * every `history` entry, static then dynamic, resolved against this run's
 * context and merged in order, later keys winning. `undefined` when none
 * contributes.
 */
async function resolveMixinHistoryQuery(
  staticEntries: ReadonlyArray<NonNullable<PresetDef["history"]>>,
  dynamicUses: ReadonlyArray<(ctx: BlockContext) => readonly MixinRef[]>,
  blockItemVisibility: ItemVisibility | undefined,
  ctx: BlockContext,
): Promise<ItemQuery | undefined> {
  const entries = [...staticEntries];
  for (const resolver of dynamicUses) {
    for (const mixin of resolver(ctx)) {
      if (!mixinMatchesAgent(mixin, blockItemVisibility)) continue;
      const surface = await resolveDynamicMixinSurface(mixin, ctx, { tools: false, controlTools: false });
      entries.push(...surface.historyEntries);
    }
  }
  if (entries.length === 0) return undefined;
  let query: ItemQuery = {};
  for (const entry of entries) {
    query = { ...query, ...(typeof entry === "function" ? await entry(ctx) : entry) };
  }
  return query;
}

// FIX-2686.
/**
 * Whether a tool is on for this run: when the block's own `disabledTools` and
 * every mixin's, static then dynamic, each leave it on. `named` is what they
 * name to turn off, for the warning about a name no tool has; a name under
 * `except` that no tool has keeps nothing on, and needs none.
 */
async function resolveDisabledTools(
  own: DisabledTools | undefined,
  staticEntries: ReadonlyArray<NonNullable<PresetDef["disabledTools"]>>,
  dynamicUses: ReadonlyArray<(ctx: BlockContext) => readonly MixinRef[]>,
  blockItemVisibility: ItemVisibility | undefined,
  ctx: BlockContext,
): Promise<{ isOn: (tool: { name: string }) => boolean; named: ReadonlySet<string> }> {
  const entries = [...staticEntries];
  for (const resolver of dynamicUses) {
    for (const mixin of resolver(ctx)) {
      if (!mixinMatchesAgent(mixin, blockItemVisibility)) continue;
      const surface = await resolveDynamicMixinSurface(mixin, ctx, { tools: false, controlTools: false });
      entries.push(...surface.disabledToolEntries);
    }
  }
  const named = new Set<string>();
  const kept: ReadonlySet<string>[] = [];
  const all = [...(own === undefined ? [] : [own]), ...(await Promise.all(entries.map((entry) => entry(ctx))))];
  for (const each of all) {
    if ("except" in each) kept.push(new Set(each.except));
    else for (const name of each) named.add(name);
  }
  return { isOn: ({ name }) => !named.has(name) && kept.every((names) => names.has(name)), named };
}

/**
 * `ctx` with `session.items.history` reading under `query`, the read's own keys
 * on top. Built by prototype so every other property, getters included, still
 * reads through to the run's context.
 */
function withHistoryQuery(ctx: BlockContext, query: ItemQuery): BlockContext {
  const session = ctx.session as BlockContext["session"] | undefined;
  if (session?.items === undefined) return ctx;
  const baseItems = session.items;
  const items = Object.create(baseItems) as typeof baseItems;
  Object.defineProperty(items, "history", {
    value: (own?: ItemQuery) => baseItems.history({ ...query, ...own }),
  });
  const narrowedSession = Object.create(session) as typeof session;
  Object.defineProperty(narrowedSession, "items", { value: items });
  const narrowed = Object.create(ctx) as BlockContext;
  Object.defineProperty(narrowed, "session", { value: narrowedSession });
  return narrowed;
}

type ResolvableString<TInput, TCtx = BlockContext> =
  string | ((input: TInput, ctx: TCtx) => MaybePromise<string>);

export type { PromptSlot } from "./internal/message-assembly";
export type ResolvableModel<TInput, TCtx = BlockContext> =
  | string
  | string[]
  | GeneratorModel
  | ((
      input: TInput,
      ctx: TCtx
    ) => MaybePromise<string | string[] | GeneratorModel | ModelSelection>);
export type ResolvableProviderOptions<TInput, TCtx = BlockContext> =
  | Record<string, unknown>
  | ((input: TInput, ctx: TCtx) => MaybePromise<Record<string, unknown> | undefined>);
export type ResolvableCachingConfig<TInput, TCtx = BlockContext> =
  | CachingConfig
  | ((input: TInput, ctx: TCtx) => MaybePromise<CachingConfig | undefined>);

export type GeneratorSlotReference<TInput = unknown, TCtx = BlockContext> = (
  input: TInput,
  ctx: TCtx
) => unknown | Promise<unknown>;

export type { ContextObject } from "./context-aggregator";

export type GeneratorSlotEntry<TInput = unknown, TCtx = BlockContext> =
  | string
  | ContextObject<TInput, TCtx>
  | Array<ContextObject<TInput, TCtx>>
  | GeneratorSlotReference<TInput, TCtx>;

export type GeneratorSlot<TInput = unknown, TCtx = BlockContext> =
  | GeneratorSlotEntry<TInput, TCtx>
  | GeneratorSlotEntry<TInput, TCtx>[];

/**
 * History slot config with shorthands:
 *
 * - `true` — auto-fetch session history with defaults
 * - `ItemQuery` object — auto-fetch with options (e.g. `{ limit: 8 }`)
 * - `GeneratorSlot` — custom function or static messages (full control)
 */
export type GeneratorHistoryConfig<TInput = unknown, TCtx = BlockContext> =
  | true
  | ItemQuery
  | GeneratorSlot<TInput, TCtx>;

export type GeneratorRepairMode = "auto" | "rescue" | "fail";

export interface GeneratorRepairConfig {
  mode?: GeneratorRepairMode;
  maxAttempts?: number;
  // FIX-841.
  /**
   * LLM coercion repair. When the deterministic repair pass can't
   * recover the model's structured output (e.g. it returned the right data
   * under the wrong field names), make one model call that reshapes the raw
   * output to the schema, preserving content. Runs only in `auto` mode and
   * only on the path that would otherwise throw.
   *
   * Default: enabled, using `intent/utility`. Set `false` to disable. Pass
   * `{ model }` to override the coercion model (any `ResolvableModel`, e.g. a
   * concrete model id or a `GeneratorModel` instance).
   */
  coerce?: boolean | { model?: ResolvableModel<unknown, BlockContext> };
}

/** Default model for the LLM coercion repair pass (overridable via `repair.coerce.model`). */
const DEFAULT_COERCION_MODEL = "intent/utility";

export interface GeneratorLoopState<TInput = unknown> {
  iteration: number;
  input: TInput;
  model: string;
  prompt: string;
  messages: unknown[];
  toolResults: GeneratorToolResult[];
  lastCandidate?: unknown;
}

export interface GeneratorLoopConfig<TInput = unknown, TCtx = BlockContext> {
  maxIterations?: number;
  runTools?: boolean;
  /**
   * The loop's last step offers the model no framework tools, so a model
   * still looking things up when its steps run out answers in text with what
   * it found, rather than ending on a tool call with nothing said. Off by
   * default: without it, the last step offers every tool, as the others do.
   */
  answerOnLastStep?: boolean;
}

export interface GeneratorToolResult {
  toolCallId?: string;
  toolName: string;
  input: unknown;
  output?: unknown;
  error?: Error;
}

export type GeneratorTool = BlockDefinition<any, any>;

/** Tools slot accepted by generators and pattern factories — static array or context-aware function. */
export type ToolsSlot = GeneratorTool[] | ((ctx: any) => MaybePromise<GeneratorTool[]>);

/** Instructions slot accepted by pattern factories — static string or context-aware function returning a prompt string. */
export type InstructionsSlot<TInput = unknown> =
  | string
  | ((input: TInput, ctx: any) => MaybePromise<string>);

/**
 * Wraps a Vercel AI SDK provider-defined tool for use in a generator's
 * `providerTools` array. The tool is passed through to the AI SDK without
 * compilation — the provider executes it server-side.
 *
 * @example
 * import { anthropic } from '@ai-sdk/anthropic';
 * import { providerTool } from '@flow-state-dev/core';
 *
 * generator({
 *   providerTools: [
 *     providerTool('webSearch', anthropic.tools.webSearch_20250305({ maxUses: 3 }))
 *   ],
 * })
 */
export function providerTool(name: string, tool: unknown): ProviderTool {
  return { __providerTool: true, tool, name } as const;
}

/** `entry`, telling the run as its own `execute` starts. An entry the provider runs has none, and stays as it is. */
function reportingStart(entry: ProviderTool, ctx: BlockContext): ProviderTool {
  const onStart = ctx._runtimeHooks?.onProviderToolStart;
  const tool = entry.tool as { execute?: unknown } | null | undefined;
  const execute = tool?.execute;
  if (onStart === undefined || typeof execute !== "function") return entry;
  const reporting = (...args: unknown[]) => {
    onStart();
    return execute.apply(tool, args);
  };
  return {
    ...entry,
    // Not a spread: that drops a class's methods, `needsApproval` among them.
    tool: Object.create(Object.getPrototypeOf(tool), {
      ...Object.getOwnPropertyDescriptors(tool),
      execute: { value: reporting, enumerable: true }
    })
  };
}

/**
 * Non-function slot entry forms (strings, objects, arrays).
 */
export type GeneratorSlotStatic =
  | string
  | ContextObject
  | Array<ContextObject>
  | Array<GeneratorSlotStatic>;

/**
 * Typed user-slot function — receives the block's actual TInput.
 * Preferred over GeneratorSlotReference for the `user` slot because it
 * preserves the input type without requiring a cast at the call site.
 */
export type TypedUserSlotFn<TInput, TCtx = BlockContext> = (
  input: TInput,
  ctx: TCtx
) => MaybePromise<unknown>;

export interface GeneratorConfig<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
  // State schemas — optional, default to undefined (no schema declared)
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  // Mixin type inference — declared above the derived state/resource
  // params so their defaults can intersect mixin contributions.
  TUses extends readonly UsesEntry[] = readonly [],
  // Derive-once: evaluate z.infer exactly once per provided schema, then
  // intersect with mixin-declared shapes (block-own on the LEFT of `&`
  // so its property declaration wins on a valid-object collision).
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferMixinSessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferMixinSequencerState<TUses>>,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferMixinResources<TUses>>,
  TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
  TMixinFns extends Record<string, Record<string, (...args: any[]) => any>> = InferMixinFns<TUses>,
  // FIX-914: this generator's own state (`stateSchema`) and its immediate
  // parent's state (`parentStateSchema`).
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TParentStateSchema extends ZodTypeAny | undefined = undefined,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferMixinOwnState<TUses>>,
  TParentState extends object = InferStateFromSchema<TParentStateSchema>,
  // FIX-1331: what this block requires of the flow that installs it
  // (`flowConfigSchema`), and the shape `ctx.flow.config` reads. Appended at
  // the end so existing positional usages stay valid.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
  // Single typed context threaded into all callbacks
  TCtx = BlockContext<
    TRequestState, TSessionState, TUserState, TOrgState,
    TResources, TSequencerState, unknown, TMergedTargetSchemas,
    TMixinFns, TSelfState, TParentState, TFlowConfig
  >,
> extends Omit<
  BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>,
  "execute" | "stateSchema" | "flowConfigSchema"
> {
  // FIX-1331.
  /**
   * What this block requires of whatever flow installs it. Types
   * `ctx.flow.config` off this schema, and makes the flow refuse when it
   * cannot supply a bag that satisfies it. Names no flow, so the block stays
   * portable. See {@link BlockConfig.flowConfigSchema}.
   */
  flowConfigSchema?: TFlowConfigSchema;

  requestStateSchema?: TRequestStateSchema;
  sessionStateSchema?: TSessionStateSchema;
  userStateSchema?: TUserStateSchema;
  orgStateSchema?: TOrgStateSchema;
  sequencerStateSchema?: TSequencerStateSchema;
  // FIX-914.
  /** This generator's own request-scoped state. Exposed via
   *  `ctx.self` in `context`/`prompt`/tool-loop callbacks — a generator can
   *  accumulate across its own tool loop (e.g. what it has loaded so far). */
  stateSchema?: TStateSchema;
  // FIX-914.
  /** Expected shape of the immediate parent's own state. */
  parentStateSchema?: TParentStateSchema;
  // FIX-435.
  /** Flat resource declaration. See `HandlerConfig.resources`. */
  resources?: TResourceDefs;
  connectInput?: ConnectorFn<unknown, TInput>;
  targetStateSchemas?: TTargetSchemas;
  /** Mixins to install. Merges resources, state schemas, targets,
   *  and any active preset surfaces into this block's config. */
  uses?: TUses;
  /**
   * Transport and memory visibility stamped on every conversational item
   * this generator auto-emits.
   *
   * - `{ client: true, history: true }` — user-facing agent (primary).
   * - `{ client: true, history: false }` — observable work (sub-agent).
   * - `{ client: false, history: true }` — private/injected context.
   * - `{ client: false, history: false }` — trace (devtool only).
   * - *unset* (default): **no auto-emission**. Only the generator's typed
   *   `block_trace` output flows to parents via graph edges.
   *
   * There is no position-inferred default — every generator declares its
   * own visibility explicitly. Pattern factories set visibility on their
   * internal generators.
   */
  itemVisibility?: ItemVisibility;
  /**
   * Stable name of the producing agent. Defaults to the block's `name`
   * when `itemVisibility` is set and `agentName` is omitted. Generators
   * that share an `agentName` collaborate (same logical agent across
   * instances); distinct names stay isolated. Items emitted by the
   * generator are stamped with this name.
   */
  agentName?: string;
  /**
   * Model selection. Optional when a mixin in `uses` contributes a
   * model (see `PresetDef.model`); a block-level setting always wins over
   * the mixin's. Missing on both is a runtime error at construction.
   */
  model?: ResolvableModel<NoInfer<TInput>, TCtx>;
  /**
   * Prompt slot. Accepts an inline string, a resolver function, an array of
   * those, a branded PromptFile slot (`pf.prompt`), or a whole
   * {@link PromptFile} (`prompt: loadPromptFile(...)`). Passing the PromptFile
   * directly expands its `user` / `caching` / `maxTokens` / `temperature` /
   * `name` / `description` into this config — any sibling field set explicitly
   * here wins, matching `...definePromptFile(pf), <overrides>`.
   */
  prompt: PromptSlot<NoInfer<TInput>, TCtx> | PromptFile;
  context?: GeneratorSlot<NoInfer<TInput>, TCtx>;
  history?: GeneratorHistoryConfig<NoInfer<TInput>, TCtx>;
  /** Typed user slot: accepts a function over TInput, a static string, or other non-function slot entries. */
  user?: TypedUserSlotFn<TInput, TCtx> | GeneratorSlotStatic | Array<GeneratorSlotStatic>;
  tools?: GeneratorTool[] | ((input: NoInfer<TInput>, ctx: TCtx) => MaybePromise<GeneratorTool[]>);
  /**
   * Tools to turn off for this run: their names, or `{ except: names }` to
   * turn off every tool but those, one a mixin starts bringing later included.
   * Applied last, over everything the
   * model would be offered: `tools`, what mixins bring (their `controlTools`
   * included), `providerTools` and `search` (named `web_search`, or
   * `google_search` on Google). It can only take tools away.
   *
   * A mixin can carry one too (its preset's `disabledTools`): a tool stays on
   * only when every one leaves it on.
   *
   * Read once, when the run starts. A name to turn off that matches no tool
   * turns nothing off and logs a warning. To let whoever opens a session choose, declare the
   * list as session state and read it here:
   * `disabledTools: (_input, ctx) => ctx.session.state.disabledTools ?? []`.
   */
  disabledTools?: (input: NoInfer<TInput>, ctx: TCtx) => DisabledTools;
  /**
   * Enable provider-native web search. When `true`, uses defaults.
   * When an object, maps normalized config to the provider's native search tool.
   * The provider is detected at execution time from the resolved model.
   */
  search?: boolean | GeneratorSearchConfig;
  /** Provider-defined tools passed through to the AI SDK without block compilation. */
  providerTools?: ProviderTool[];
  loop?: GeneratorLoopConfig<TInput, TCtx>;
  maxIterations?: number;
  maxTokens?: number;
  repair?: GeneratorRepairConfig;
  repairOutput?: (
    candidate: unknown,
    error: Error,
    state: GeneratorLoopState<TInput>,
    ctx: TCtx
  ) => MaybePromise<unknown>;
  flowTools?: ToolsConfig;
  retry?: RetryPolicy;
  providerOptions?: ResolvableProviderOptions<TInput, TCtx>;
  /**
   * Prompt caching config. Defaults to `{ enabled: true, breakpoints: 'auto',
   * ttl: '5m' }`. In `auto` mode the adapter places a cache breakpoint at
   * the end of the system prefix on Anthropic-flavored providers (Anthropic,
   * OpenRouter) when the cacheable prefix is large enough to activate, and
   * opts the Vercel AI Gateway into automatic marking (`caching: 'auto'`).
   * Other providers (OpenAI, Google, DeepSeek) cache implicitly and are
   * left untouched. Set `{ enabled: false }` to disable, or
   * `{ breakpoints: 'manual' }` to take full control of `cacheControl`
   * placement via user-supplied provider options.
   */
  caching?: ResolvableCachingConfig<TInput, TCtx>;
  /**
   * Limits on each model call, in milliseconds: how long the model may send
   * nothing before its first output (`firstChunkMs`), between outputs
   * (`chunkMs`), and before an unstreamed call returns (`stepMs`). Each
   * defaults to 4 minutes; a key you set replaces only that key's default.
   * A call that passes a limit fails with an error naming it, and a fallback
   * list (`model: ["a", "b"]`) moves to the next model when the call had sent
   * nothing yet. `false` sets no limits. Past 5 minutes, the provider also
   * needs its own `fetch`: Node's default one drops a silent call there.
   */
  timeout?: GeneratorModelTimeout | false;
  /** When true (default), auto-inject tool name+description pairs into the system context. */
  describeTools?: boolean;
}



async function resolveString<TInput, TCtx extends BlockContext>(
  value: ResolvableString<TInput, TCtx>,
  input: TInput,
  ctx: TCtx
): Promise<string> {
  return typeof value === "function" ? value(input, ctx) : value;
}


async function resolveValueOrFn<T, TInput, TCtx extends BlockContext>(
  value: T | ((input: TInput, ctx: TCtx) => MaybePromise<T | undefined>) | undefined,
  input: TInput,
  ctx: TCtx
): Promise<T | undefined> {
  if (value === undefined) return undefined;
  return typeof value === "function"
    ? (value as (input: TInput, ctx: TCtx) => MaybePromise<T | undefined>)(input, ctx)
    : value;
}

function isGeneratorModel(value: unknown): value is GeneratorModel {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.modelId === "string" &&
    typeof candidate.generate === "function"
  );
}

/**
 * The generator's model for this run, its calls reading the person's files
 * through the run's `prepareMessages` (`withPreparedMessages`), whichever way
 * the model was named.
 */
async function resolveModel<TInput, TCtx extends BlockContext>(
  value: ResolvableModel<TInput, TCtx>,
  input: TInput,
  ctx: TCtx,
  blockName: string
): Promise<{ modelId: string; model: GeneratorModel }> {
  const { modelId, model, accepts } = await resolveModelValue(value, input, ctx, blockName);
  // A fallback group (an intent, a model array) ignores `accepts` and prepares each candidate for its own provider.
  return { modelId, model: withPreparedMessages(model, ctx.resolveModel?.prepareMessages, accepts) };
}

/**
 * What a model string's provider reads as files, for the run's
 * `prepareMessages`. `providerOf` classifies against the app's maps;
 * `extractProviderName` is the guess when the hook is absent. An intent
 * resolves to a fallback group, which ignores this and prepares each of its
 * candidates for that candidate's own provider.
 */
async function attachmentAcceptsOf(ctx: BlockContext, modelStr: string): Promise<AttachmentAccepts> {
  const { extractProviderName } = await import("../models/providerDetection");
  return providerAttachmentAccepts(ctx.resolveModel.providerOf?.(modelStr) ?? extractProviderName(modelStr));
}

async function resolveModelValue<TInput, TCtx extends BlockContext>(
  value: ResolvableModel<TInput, TCtx>,
  input: TInput,
  ctx: TCtx,
  blockName: string
): Promise<{ modelId: string; model: GeneratorModel; accepts?: AttachmentAccepts }> {
  const resolved = typeof value === "function" ? await value(input, ctx) : value;

  // Unwrap structured selection from selectModel into a model value plus
  // optional per-call preferProvider that threads into ctx.resolveModel.
  let modelValue: string | string[] | GeneratorModel;
  let preferProvider: ProviderPreference | undefined;
  if (isModelSelection(resolved)) {
    modelValue = resolved.model;
    preferProvider = resolved.preferProvider;
  } else {
    modelValue = resolved as string | string[] | GeneratorModel;
  }
  const callOptions = preferProvider !== undefined ? { preferProvider } : undefined;

  if (typeof modelValue === "string") {
    return {
      modelId: modelValue,
      model: ctx.resolveModel(modelValue, blockName, callOptions),
      accepts: await attachmentAcceptsOf(ctx, modelValue),
    };
  }

  if (Array.isArray(modelValue)) {
    if (modelValue.length === 0) {
      throw new Error(`Generator "${blockName}" model array cannot be empty`);
    }
    if (ctx.resolveModel.resolveList !== undefined) {
      return { modelId: modelValue[0], model: ctx.resolveModel.resolveList(modelValue, callOptions) };
    }
    const { createFallbackModel } = await import("../models/fallbackModel");
    const { extractProviderName } = await import("../models/providerDetection");
    // providerOf classifies against the app's maps; extractProviderName is the guess when the hook is absent.
    const providerOf = (modelStr: string) =>
      ctx.resolveModel.providerOf?.(modelStr) ?? extractProviderName(modelStr);
    const entries = modelValue.map((modelStr) => ({
      modelId: modelStr,
      model: ctx.resolveModel(modelStr, blockName, callOptions),
      providerName: providerOf(modelStr),
    }));
    const fallback = createFallbackModel({
      groupName: `${blockName}-fallback`,
      models: entries,
      retryPolicy: { maxAttemptsPerModel: 2, baseDelayMs: 1000, maxDelayMs: 10000 },
    });
    return { modelId: modelValue[0], model: fallback };
  }

  if (isGeneratorModel(modelValue)) {
    return {
      modelId: modelValue.modelId,
      model: modelValue,
    };
  }

  throw new Error(
    `Generator "${blockName}" model must resolve to a model id string, string array, or GeneratorModel instance`
  );
}

/**
 * Resolves history shorthand (`true` or `ItemQuery`) into a slot function.
 * Pass-through for function/static slot entries.
 */
function normalizeHistorySlot<TInput, TCtx extends BlockContext>(
  history: GeneratorHistoryConfig<TInput, TCtx> | undefined
): GeneratorSlot<TInput, TCtx> | undefined {
  if (history === undefined) return undefined;
  if (history === true) {
    return ((_input: TInput, ctx: TCtx) =>
      ctx.session.items.history()) as GeneratorSlotReference<TInput, TCtx>;
  }
  if (typeof history !== "function" && !Array.isArray(history) && typeof history === "object") {
    const obj = history as Record<string, unknown>;
    if (!("content" in obj) && !("role" in obj)) {
      const query = history as ItemQuery;
      return ((_input: TInput, ctx: TCtx) =>
        ctx.session.items.history(query)) as GeneratorSlotReference<TInput, TCtx>;
    }
  }
  return history as GeneratorSlot<TInput, TCtx>;
}

function normalizeSlotEntries<TInput, TCtx extends BlockContext>(
  slot: GeneratorSlot<TInput, TCtx> | undefined
): GeneratorSlotEntry<TInput, TCtx>[] {
  if (slot === undefined) {
    return [];
  }

  return Array.isArray(slot) ? slot : [slot];
}

function normalizeToArray(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  if (value === undefined || value === null) {
    return [];
  }

  return [value];
}


export type { PromptFileConfigMeta } from "./internal/message-assembly";


async function resolveSlotValues<TInput, TCtx extends BlockContext>(
  slot: GeneratorSlot<TInput, TCtx> | undefined,
  input: TInput,
  ctx: TCtx
): Promise<unknown[]> {
  const values: unknown[] = [];

  for (const entry of normalizeSlotEntries(slot)) {
    const resolved = typeof entry === "function" ? await entry(input, ctx) : entry;
    values.push(...normalizeToArray(resolved));
  }

  return values;
}

async function resolveTools<TInput, TCtx extends BlockContext>(
  tools:
    | GeneratorTool[]
    | ((input: TInput, ctx: TCtx) => MaybePromise<GeneratorTool[]>)
    | undefined,
  input: TInput,
  ctx: TCtx
): Promise<GeneratorTool[]> {
  if (tools === undefined) {
    return [];
  }

  const resolved = typeof tools === "function" ? await tools(input, ctx) : tools;
  const blocks = Array.isArray(resolved) ? resolved : [];
  assertToolsSatisfyFlowConfig(blocks, ctx);
  return blocks;
}

// FIX-1331.
/**
 * Refuse a resolved tool whose `flowConfigSchema` the running copy's bag does
 * not satisfy.
 *
 * `defineFlow`'s walk takes a generator's STATIC `tools` array, so a tool it
 * declares is checked at the mint and this is a no-op for it. A
 * function-valued slot resolves per call against runtime values that do not
 * exist at definition time, so its blocks are invisible to that walk — and
 * without this they would run against a bag they declared they cannot accept,
 * which is the same fail-quiet the mint-time check exists to remove.
 *
 * Here rather than at tool INVOCATION because the model should never be
 * offered a tool that cannot run: this fires before the tool list reaches it.
 * A tool declaring nothing costs one property read.
 */
function assertToolsSatisfyFlowConfig(blocks: readonly GeneratorTool[], ctx: BlockContext): void {
  const requirements: FlowConfigRequirement[] = [];
  // The whole graph under each tool, and deduped by schema reference — both as
  // the mint's `collectRequiredFlowConfig` does, so the two paths agree.
  const seen = new Set<ZodTypeAny>();
  for (const block of walkBlockGraph(blocks as readonly BlockDefinition[])) {
    const schema = (block.config as { flowConfigSchema?: ZodTypeAny } | undefined)?.flowConfigSchema;
    if (schema === undefined || seen.has(schema)) continue;
    seen.add(schema);
    requirements.push({ blockName: block.name, schema });
  }
  if (requirements.length === 0) return;

  // A hand-built context may carry no flow at all; an unconfigured flow reads
  // the empty bag, which is what a mint would have checked against.
  const bag = (ctx.flow?.config ?? {}) as Record<string, unknown>;
  const mismatch = findFlowConfigMismatch(bag, requirements);
  if (mismatch !== undefined) {
    throw new Error(
      describeFlowConfigMismatch("A generator resolved a tool whose flow", mismatch)
    );
  }
}

const AI_SDK_SCHEMA_SYMBOL = Symbol.for("vercel.ai.schema");

/**
 * Normalize a tool's `inputSchema` into a form the AI SDK's `asSchema()` can
 * consume. Zod schemas carry `~standard`, AI-SDK Schema wrappers carry the
 * `vercel.ai.schema` symbol — both are already handled by `asSchema`. Anything
 * else (raw JSON Schema objects, MCP tool definitions that were unwrapped
 * somewhere upstream) gets wrapped via `jsonSchema()` so it doesn't fall into
 * the LazySchema `schema()` fallback and crash with "schema is not a function".
 */
function normalizeToolSchema(inputSchema: unknown): unknown {
  if (inputSchema == null) return inputSchema;
  if (typeof inputSchema !== "object") return inputSchema;
  // Zod and other Standard Schemas — AI SDK detects and handles these.
  if ("~standard" in inputSchema) return inputSchema;
  // Already an AI SDK Schema wrapper (from any compatible package version).
  if (AI_SDK_SCHEMA_SYMBOL in inputSchema) return inputSchema;
  // Raw JSON Schema object — wrap so AI SDK recognizes it as a Schema.
  return jsonSchema(inputSchema as any);
}

/**
 * Compile tools WITHOUT execute functions. Used when `runTools: false` — the
 * model will suggest tool calls, but the AI SDK won't auto-execute them.
 */
function compileToolsForModel(tools: GeneratorTool[]): GeneratorModelTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: normalizeToolSchema(tool.inputSchema) as GeneratorModelTool["parameters"]
  }));
}

/**
 * Compile tools WITH execute wrappers. Each tool's `run()` is wrapped
 * via `buildToolExecutor` (cache/retry/status-guard/observer/scope/envelope).
 * The AI SDK auto-executes these during its multi-step loop.
 */
function compileToolsWithExecute(
  tools: GeneratorTool[],
  ctx: BlockContext,
  flowTools: ToolsConfig | undefined,
  generatorBlockName: string,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
  progress?: ModelCallProgress,
): GeneratorModelTool[] {
  const statusGuard = { active: 0, saved: "" };
  return tools.map((tool) => {
    const modelOutputMapper = asRuntime(tool)._modelOutputMapper;
    const execute = buildToolExecutor(
      tool,
      { flowTools, generatorBlockName, itemVisibility, agentName, statusGuard, progress, ...(modelOutputMapper !== undefined ? { mapModelOutput: modelOutputMapper } : {}) },
      ctx,
    );
    return {
      name: tool.name,
      description: tool.description,
      parameters: normalizeToolSchema(tool.inputSchema) as GeneratorModelTool["parameters"],
      ...(modelOutputMapper !== undefined
        ? {
            toModelOutput: async (output: unknown) =>
              modelOutputMapper(output as never, ctx),
          }
        : {}),
      execute: async (args, options) => {
        try {
          return (await execute(args, options)).output;
        } catch (err) {
          if (typeof err === "object" && err !== null) progress?.toolErrors?.add(err);
          throw err;
        }
      },
    };
  });
}


/**
 * Build a context string listing available tools by name and description.
 * Returns undefined if no tools have descriptions.
 *
 * Names are sanitized to the same alias the model receives in the tools
 * dict (see `sanitizeToolName`). This keeps the listing the model reads
 * in its prompt consistent with the name it must call — e.g. a framework
 * tool block named `tf.memory/recall` is listed as `tf_memory_recall`.
 */
function buildToolDescriptionContext(tools: GeneratorTool[]): string | undefined {
  const described = tools.filter((t) => t.description);
  if (described.length === 0) {
    return undefined;
  }

  const lines = described.map((t) => `- ${sanitizeToolName(t.name)}: ${t.description}`);
  return `<tools>\n${lines.join("\n")}</tools>`;
}


function parseOutputWithSchema<TOutput>(
  schema: ZodTypeAny,
  candidate: unknown,
  blockName: string,
  phase: "final" | "stream" = "final"
): { success: true; output: TOutput } | {
  success: false;
  error: OutputValidationError;
} {
  const parsed = schema.safeParse(candidate);
  if (parsed.success) {
    return { success: true, output: parsed.data as TOutput };
  }

  const issue = parsed.error.issues[0];
  const issuePath = issue?.path?.join(".") ?? "";
  const issueMessage = issue?.message ?? "schema validation failed";
  const suffix = issuePath.length > 0 ? ` at "${issuePath}"` : "";
  const rawOutput =
    typeof candidate === "string" ? candidate : JSON.stringify(candidate, null, 2);
  const error = new OutputValidationError(
    `Generator "${blockName}" output validation failed${suffix}: ${issueMessage}`,
    { rawOutput, issues: parsed.error.issues, phase },
    parsed.error
  );
  return { success: false, error };
}

/** Cap dumped candidates so a runaway model output doesn't flood logs. */
const UNPARSEABLE_CANDIDATE_MAX_CHARS = 2000;

/**
 * Log the candidate that failed final schema validation so operators can
 * inspect what the model actually returned. Truncates at
 * `UNPARSEABLE_CANDIDATE_MAX_CHARS` to keep stderr legible — full payloads
 * can still be recovered from the request's block_trace item.
 */
function logUnparseableCandidate(
  blockName: string,
  candidate: unknown,
  error: Error,
  source: 'generate' | 'stream'
): void {
  let dump: string;
  if (typeof candidate === 'string') {
    dump = candidate;
  } else {
    try {
      dump = JSON.stringify(candidate);
    } catch {
      dump = String(candidate);
    }
  }
  if (dump.length > UNPARSEABLE_CANDIDATE_MAX_CHARS) {
    dump = `${dump.slice(0, UNPARSEABLE_CANDIDATE_MAX_CHARS)}… [truncated, total ${dump.length} chars]`;
  }
  console.warn(
    `[generator:${source}] "${blockName}" output failed schema validation: ${error.message}\n` +
    `[generator:${source}] candidate (${typeof candidate === 'string' ? 'string' : 'non-string'}): ${dump}`,
  );
}

/** Say which `disabledTools` names match nothing this run could offer: a misspelled one leaves its tool on. */
function warnOfUnmatchedDisabledTools(blockName: string, disabled: ReadonlySet<string>, tools: readonly { name: string }[]): void {
  const names = new Set(tools.map((tool) => tool.name));
  const unmatched = [...disabled].filter((name) => !names.has(name));
  if (unmatched.length === 0) return;
  console.warn(`[generator] "${blockName}" disabledTools names no tool it has: ${unmatched.map((name) => `"${name}"`).join(", ")}. Nothing was turned off for it.`);
}

async function attemptDefaultRepair(candidate: unknown): Promise<unknown> {
  if (typeof candidate === "string") {
    try {
      return JSON.parse(candidate);
    } catch {
      // Structural repair (FIX-841): fix malformed-but-right-shape JSON —
      // trailing commas, unclosed braces/strings, code fences, trailing prose.
      // Deterministic, no model call. Falls through to the raw string when even
      // jsonrepair can't produce parseable JSON (e.g. a renamed-key payload,
      // which is left for LLM coercion).
      try {
        return JSON.parse(jsonrepair(candidate));
      } catch {
        return candidate;
      }
    }
  }

  if (typeof candidate === "object" && candidate !== null && "output" in candidate) {
    return (candidate as { output: unknown }).output;
  }

  return candidate;
}

async function applyRepairPolicy<TInput, TOutput>(
  config: { repair?: GeneratorRepairConfig; repairOutput?: (candidate: unknown, error: Error, state: GeneratorLoopState<TInput>, ctx: BlockContext) => MaybePromise<unknown> },
  outputSchema: ZodTypeAny,
  candidate: unknown,
  state: GeneratorLoopState<TInput>,
  ctx: BlockContext,
  blockName: string
): Promise<TOutput> {
  const mode = config.repair?.mode ?? "auto";
  const maxAttempts = Math.max(0, config.repair?.maxAttempts ?? DEFAULT_REPAIR_ATTEMPTS);

  let currentCandidate = candidate;
  let currentAttempt = 0;

  while (true) {
    const parsed = parseOutputWithSchema<TOutput>(outputSchema, currentCandidate, blockName, "final");
    if (parsed.success) {
      return parsed.output;
    }

    if (mode === "fail" || mode === "rescue") {
      logUnparseableCandidate(blockName, currentCandidate, parsed.error, 'generate');
      throw parsed.error;
    }

    if (currentAttempt >= maxAttempts) {
      // Deterministic repair is exhausted. Last resort (FIX-841): one LLM
      // coercion pass that reshapes the raw output to the schema, preserving
      // content. Recovers semantic mismatches (renamed keys, wrong nesting)
      // that no deterministic step can. Gated on `auto` mode explicitly (not
      // just relying on `fail`/`rescue` having thrown earlier) so a future
      // mode can't silently enable it.
      if (mode === "auto" && config.repair?.coerce !== false) {
        const coerced = await attemptCoercionRepair(
          currentCandidate,
          outputSchema,
          parsed.error,
          config.repair?.coerce,
          state.input,
          ctx,
          blockName
        );
        if (coerced !== undefined) {
          const reparsed = parseOutputWithSchema<TOutput>(outputSchema, coerced, blockName, "final");
          if (reparsed.success) {
            return reparsed.output;
          }
        }
      }
      logUnparseableCandidate(blockName, currentCandidate, parsed.error, 'generate');
      throw parsed.error;
    }

    if (config.repairOutput !== undefined) {
      currentCandidate = await config.repairOutput(currentCandidate, parsed.error, state, ctx);
    } else {
      currentCandidate = await attemptDefaultRepair(currentCandidate);
    }

    currentAttempt += 1;
  }
}

// FIX-841.
/**
 * LLM coercion repair. Asks a model to rewrite a candidate that
 * failed schema validation into one that conforms, preserving the original
 * content. Returns the (deterministically re-parsed) coerced value, or
 * `undefined` when coercion couldn't produce anything usable — in which case
 * the caller throws the original validation error.
 *
 * The model defaults to `intent/utility` (overridable via `repair.coerce.model`)
 * so repair routes through the app's cheap utility tier, independent of the
 * primary model that produced the bad output. The block's `input` is threaded
 * through so an input-driven `coerce.model` resolver sees the same input the
 * primary model did. The call requests plain JSON text (no `outputSchema`) so
 * it can't re-enter the structured-output failure path. Abort-like errors
 * propagate; any other failure is swallowed (best-effort).
 */
async function attemptCoercionRepair(
  candidate: unknown,
  schema: ZodTypeAny,
  error: Error,
  coerce: boolean | { model?: ResolvableModel<unknown, BlockContext> } | undefined,
  input: unknown,
  ctx: BlockContext,
  blockName: string
): Promise<unknown | undefined> {
  try {
    const repairModel: ResolvableModel<unknown, BlockContext> =
      typeof coerce === "object" && coerce.model !== undefined
        ? coerce.model
        : DEFAULT_COERCION_MODEL;
    const { model } = await resolveModel(repairModel, input, ctx, `${blockName}-repair`);

    const targetSchema = JSON.stringify(zodToJsonSchema(schema));
    const raw = typeof candidate === "string" ? candidate : JSON.stringify(candidate);

    const result = await model.generate({
      messages: [
        {
          role: "system",
          content:
            "You are a JSON repair function. The previous output did not match the required JSON schema. " +
            "Rewrite it as a single JSON object that strictly matches the schema, preserving all original " +
            "content and intent. Map renamed fields to the schema's field names. Do not invent data. " +
            "Output only the JSON.",
        },
        {
          role: "user",
          content: `Schema:\n${targetSchema}\n\nValidation error:\n${error.message}\n\nOutput to fix:\n${raw}`,
        },
      ],
      // Propagate cancellation so an aborted parent request stops the repair
      // call instead of burning `intent/utility` tokens to completion.
      signal: ctx.signal,
    });

    // The coercion is a separate model invocation; report its usage to the same
    // hook the primary generation uses so its tokens are visible to billing and
    // observability rather than silently dropped.
    ctx._runtimeHooks?.onGeneratorModelResult?.({
      model: model.modelId,
      usage: result.usage,
      providerMetadata: result.providerMetadata,
      identity: result.resolvedIdentity,
      account: result.account,
    });

    // The coercion call returns plain text; run it through the deterministic
    // repair (JSON.parse / jsonrepair / unwrap) before the caller re-validates.
    return await attemptDefaultRepair(result.text);
  } catch (err) {
    if (isAbortLike(err)) throw err;
    console.warn(
      `[generator:repair] "${blockName}" coercion repair failed: ${errorText(err)}`
    );
    return undefined;
  }
}


function resolveGenerationCandidate(result: GeneratorModelResult): unknown {
  if (result.structuredOutput !== undefined) {
    return result.structuredOutput;
  }

  return result.text;
}


function resolveMaxIterations(config: { loop?: GeneratorLoopConfig<unknown>; maxIterations?: number }): number {
  const configured = config.loop?.maxIterations ?? config.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  return Math.max(1, configured);
}

/**
 * Builds a SourceItem from a GeneratorModelSource for emission into the
 * item stream. Used by both streaming and non-streaming paths. Visibility
 * is derived at consumption time by `resolveItemVisibility()` from the
 * structural default for `source`; this function only stamps identity.
 */
function buildSourceItem(
  source: GeneratorModelSource,
  ctx: BlockContext,
  provenance: { blockName: string; blockInstanceId: string; phase: "main" | "sideChain" },
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
  model: ModelIdentity | undefined
) {
  return {
    id: `item_source_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    type: "source" as const,
    status: "completed" as const,
    requestId: ctx.request.identity.id,
    itemIndex: getEmitterItemCount(ctx.response),
    provenance,
    ts: Date.now(),
    ownedBy: ctx._blockIdentity?.ownedBy,
    taskId: ctx._blockIdentity?.taskId,
    itemVisibility,
    agentName,
    sourceType: "url" as const,
    sourceId: source.id,
    url: source.url,
    title: source.title,
    providerMetadata: source.providerMetadata,
    model
  };
}

/**
 * Executes a streaming text generation: emits item.added, content.added,
 * content.delta per chunk, content.done, and item.done events.
 *
 * Supports multi-step tool loops — the AI SDK drives tool execution via
 * `execute` closures on compiled tools, and this function streams all text
 * deltas to the client as they arrive.
 *
 * When `itemVisibility` is undefined, the generator produces no auto-emitted
 * items: the model still streams (so tool `execute` closures fire and
 * schema validation runs), but reasoning, messages, tool-call progress,
 * and source items are all suppressed.
 */
// FIX-663.
/**
 * Rewrites a rejected model call into a legible failure. When the
 * error is abort-like and this block's signal aborted (explicit user
 * cancellation propagated to a background `.sideChain()` task, or a foreground
 * `/abort`), surface the unwrapped root-cause text instead of the AI
 * Gateway's doubly-wrapped "Invalid error response format" noise, and log
 * concisely rather than dumping the wrap chain. The error is still thrown so
 * the existing `block_trace` failure surface fires unchanged — only its
 * message gets clearer. Genuine non-abort errors pass through untouched.
 */
function surfaceModelCallError(err: unknown, ctx: BlockContext, blockName: string, progress: ModelCallProgress): never {
  if (isAbortLike(err) && ctx.signal?.aborted) {
    const root = rootCause(err);
    const message = errorText(root);
    // eslint-disable-next-line no-console
    console.warn(`[generator] "${blockName}" model call aborted: ${message}`);
    throw new Error(message, { cause: err });
  }
  // A prompt past the model's window is raised here as its class, so a flow
  // can rescue it (FIX-2174), saying whether this generator had got past its
  // first model call. One a nested generator raised inside a tool is past it.
  // Any other error a tool threw is the tool's, whatever it says.
  const firstModelCall = !progress.pastFirstCall;
  if (err instanceof ContextLengthError) {
    throw err.firstModelCall === firstModelCall ? err : new ContextLengthError(err.message, { cause: err, firstModelCall });
  }
  if (progress.toolErrors?.has(err as object) === true) throw err;
  throw contextLengthErrorFrom(err, { firstModelCall }) ?? err;
}

/**
 * Whether a generator's run has got past its first model call: a step came
 * back, a chunk streamed or a tool ran. An overflow before that repeats
 * nothing when answered again; one after it would. `toolErrors` holds what
 * its tools threw on the SDK-owned loop, where a tool's error can come out
 * of the model call: those are not the model's.
 */
type ModelCallProgress = { pastFirstCall: boolean; toolErrors?: WeakSet<object> };

// ---------------------------------------------------------------------------
// Framework-owned step loop (FIX-814 PR2)
//
// When the resolved model implements the single-step contract
// (`generateStep` / `streamStep`), the generator drives the multi-step tool
// loop itself: one model call per step, framework tools executed by FSD
// between steps via the same `buildToolExecutor` closures the SDK path
// attaches (cache/retry/emission/scope behavior identical), inter-step
// messages built from the shared `llm-messages` builders. Models without
// the step methods run the legacy SDK-owned multi-step path unchanged —
// that path is the compatibility surface for hand-rolled test mocks, the
// public `mockGenerator`, and third-party adapters.
// ---------------------------------------------------------------------------

/** Per-tool state for the owned loop: model-facing alias, the model tool
 * (no execute — the model must never run framework tools), and the framework
 * executor closure. */
interface OwnedLoopToolEntry {
  block: GeneratorTool;
  /** Disambiguated model-facing alias (see `computeToolAliases`). */
  alias: string;
  /** Tool as passed to each step call — pre-renamed to `alias`, no execute. */
  modelTool: GeneratorModelTool;
  execute: (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => Promise<ToolResult>;
}

interface OwnedLoopToolset {
  entries: OwnedLoopToolEntry[];
  byName: Map<string, OwnedLoopToolEntry>;
  byAlias: Map<string, OwnedLoopToolEntry>;
  /** The generator's item visibility, carried so items emitted OUTSIDE a tool's
   * `execute` closure — e.g. the resume reject path's denial `tool_output` —
   * inherit the same visibility as ordinary tool outputs (a `history:false`
   * generator's denial must not leak into history/the model conversation). */
  itemVisibility: ItemVisibility | undefined;
  agentName: string | undefined;
}

/**
 * Compiles the owned loop's toolset. Tools passed to step calls are
 * pre-renamed to their disambiguated alias so the adapter's own alias pass
 * is a no-op and the tool dictionary is stable across steps — bare
 * re-sanitization of inter-step messages would drop `ensureUniqueAlias`
 * suffixes and mis-correlate colliding names.
 */
function compileOwnedLoopToolset(
  tools: GeneratorTool[],
  ctx: BlockContext,
  flowTools: ToolsConfig | undefined,
  generatorBlockName: string,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
): OwnedLoopToolset {
  const aliases = computeToolAliases(tools.map((t) => t.name));
  const statusGuard = { active: 0, saved: "" };
  const entries = tools.map((tool): OwnedLoopToolEntry => {
    const alias = aliases.get(tool.name)!;
    const mapModelOutput = asRuntime(tool)._modelOutputMapper as
      | ((output: unknown, ctx: BlockContext) => string | Promise<string>)
      | undefined;
    return {
      block: tool,
      alias,
      modelTool: {
        name: alias,
        description: tool.description,
        parameters: normalizeToolSchema(tool.inputSchema) as GeneratorModelTool["parameters"],
      },
      execute: buildToolExecutor(
        tool,
        {
          flowTools,
          generatorBlockName,
          itemVisibility,
          agentName,
          statusGuard,
          // Record the real disambiguated alias and apply the mapper once at
          // settle time so `tool_output` carries the exact alias + persisted
          // `modelOutput` resume reconstruction reads back (FIX-814).
          alias,
          ...(mapModelOutput !== undefined ? { mapModelOutput } : {}),
        },
        ctx,
      ),
    };
  });
  return {
    entries,
    byName: new Map(entries.map((e) => [e.block.name, e] as const)),
    byAlias: new Map(entries.map((e) => [e.alias, e] as const)),
    itemVisibility,
    agentName,
  };
}

/** Maps a model-reported tool name (usually the alias, since step tools are
 * pre-renamed) back to the framework block name for items and step metadata. */
function frameworkToolName(name: string, toolset: OwnedLoopToolset): string {
  return toolset.byAlias.get(name)?.block.name ?? name;
}

/** Remaps a step result's tool calls to framework names. */
function remapStepToolCalls(
  calls: GeneratorModelToolCall[] | undefined,
  toolset: OwnedLoopToolset
): GeneratorModelToolCall[] | undefined {
  if (calls === undefined) return undefined;
  return calls.map((call) => ({ ...call, toolName: frameworkToolName(call.toolName, toolset) }));
}

// FIX-2145.
/**
 * Count one finished step of a framework-owned loop in the request's spend
 * ledger, as the step ends: a run that later suspends for an
 * approval or fails keeps the steps it finished. The trace row still gets the
 * run's one aggregate report, marked so the ledger doesn't count it again.
 */
function reportStepSpend(
  ctx: BlockContext,
  stepModel: GeneratorModel,
  usage: GeneratorModelUsage | undefined,
  providerMetadata: GeneratorModelResult["providerMetadata"],
  identity: ModelIdentity | undefined,
  account: ModelAccount | undefined,
): void {
  if (usage === undefined) return;
  ctx._runtimeHooks?.onGeneratorModelResult?.({
    model: stepModel.modelId,
    usage,
    providerMetadata,
    identity,
    account,
    countsIn: "ledger",
  });
}

/** Sums per-step usage into the run aggregate the legacy SDK-owned path
 * reports (the SDK accumulates usage across internal steps the same way). */
function addGeneratorUsage(
  total: GeneratorModelUsage | undefined,
  step: GeneratorModelUsage | undefined
): GeneratorModelUsage | undefined {
  if (step === undefined) return total;
  if (total === undefined) return { ...step };
  const out: GeneratorModelUsage = {
    promptTokens: total.promptTokens + step.promptTokens,
    completionTokens: total.completionTokens + step.completionTokens,
    totalTokens: total.totalTokens + step.totalTokens,
  };
  if (total.cacheCreationInputTokens !== undefined || step.cacheCreationInputTokens !== undefined) {
    out.cacheCreationInputTokens =
      (total.cacheCreationInputTokens ?? 0) + (step.cacheCreationInputTokens ?? 0);
  }
  if (total.cacheReadInputTokens !== undefined || step.cacheReadInputTokens !== undefined) {
    out.cacheReadInputTokens =
      (total.cacheReadInputTokens ?? 0) + (step.cacheReadInputTokens ?? 0);
  }
  return out;
}

/** One settled framework tool call within a step. `call.toolName` carries the
 * framework block name; `entry` is absent when the model called an unknown tool. */
interface SettledToolCall extends Partial<ToolResult> {
  call: GeneratorModelToolCall;
  entry?: OwnedLoopToolEntry;
  ok: boolean;
  error?: Error;
}

/**
 * Partitions a step's tool calls into the ones FSD must run and the ones it
 * must NOT. Provider-executed calls (web search / other `providerTools`) ran
 * server-side inside the model call — their results are already in the raw
 * response — so FSD skips them; they are also excluded from the
 * loop-continuation decision (a step whose only calls are provider-executed
 * is terminal from FSD's view). A NON-provider-executed call that resolves
 * to no framework tool is a genuine hallucinated unknown tool and stays in
 * `frameworkCalls` so it surfaces the model-visible error.
 */
function partitionStepCalls(
  calls: GeneratorModelToolCall[]
): { frameworkCalls: GeneratorModelToolCall[]; providerCalls: GeneratorModelToolCall[] } {
  const frameworkCalls: GeneratorModelToolCall[] = [];
  const providerCalls: GeneratorModelToolCall[] = [];
  for (const call of calls) {
    if (call.providerExecuted === true) providerCalls.push(call);
    else frameworkCalls.push(call);
  }
  return { frameworkCalls, providerCalls };
}

// FIX-814.
/**
 * Executes a step's tool calls CONCURRENTLY (matching the SDK's same-step
 * behavior) and settles ALL siblings before deciding anything. Ordinary tool
 * errors become model-visible failed results, exactly like the SDK-owned loop
 * produced (the failed `tool_output` item is emitted inside
 * `emitToolOutputAround`).
 *
 * Suspension propagation: a tool that calls `ctx.suspend()` throws a
 * `SuspensionError`. All siblings still settle first — completed siblings'
 * `tool_output`s are recorded, and every suspending sibling has emitted its
 * `SUSPENSION`-coded failed `tool_output` — then, if any sibling suspended,
 * exactly ONE gate is surfaced: the first suspension in call order is
 * re-thrown up to `runAction` (first-suspension-wins). The losing concurrent
 * suspensions are NOT surfaced to the model; they re-enter their own gate on a
 * later resume cycle (identified by the `SUSPENSION` discriminator).
 */
async function executeOwnedStepToolCalls(
  calls: GeneratorModelToolCall[],
  toolset: OwnedLoopToolset,
  activeToolNames: string[] | undefined,
  stepNumber: number
): Promise<SettledToolCall[]> {
  const settled = await Promise.all(
    calls.map(async (call): Promise<SettledToolCall> => {
      const entry = toolset.byName.get(call.toolName) ?? toolset.byAlias.get(call.toolName);
      // A call that resolves to no tool (hallucinated) OR to a tool the step
      // deactivated via `prepareStep.activeTools` is surfaced as a
      // model-visible unknown-tool error and NOT executed — matching the
      // legacy SDK path, which only advertised the active tools to the model
      // and rejected calls outside that set.
      const inactive =
        entry !== undefined &&
        activeToolNames !== undefined &&
        !activeToolNames.includes(entry.block.name);
      if (entry === undefined || inactive) {
        // Keep `entry` in the INACTIVE case: the tool exists in the toolset
        // (just deactivated this step), so the error tool-result must reply
        // under the tool's disambiguated alias — the one the model called.
        // `call.toolName` is already remapped to the framework name, so
        // re-sanitizing it would drop an `ensureUniqueAlias` suffix and
        // mis-correlate colliding tools (`foo.bar`/`foo/bar`). A genuinely
        // unknown tool (entry === undefined) has no alias; there `call.toolName`
        // is the model's original name (remap is a no-op for names not in the
        // toolset) so `sanitizeToolName` of it is already model-facing.
        return {
          call,
          ...(entry !== undefined ? { entry } : {}),
          ok: false,
          error: new Error(`Model called unknown tool "${call.toolName}"`),
        };
      }
      try {
        // Fold the step index into the tool's path disambiguator (FIX-814) so
        // a provider that reuses a call id across steps can't collide.
        const result = await entry.execute(call.args, {
          toolCallId: call.toolCallId,
          stepNumber,
        });
        return { call, entry, ok: true, ...result };
      } catch (err) {
        return { call, entry, ok: false, error: toError(err) };
      }
    })
  );

  // A mapper that threw is the framework's failure, not the tool's: fail the
  // run rather than tell the model the call failed. Checked before any gate:
  // the failure is already recorded, so a sibling's approval could only lead
  // to a resume that fails on it.
  for (const s of settled) {
    if (!s.ok && s.error instanceof ToolModelOutputMapError) {
      throw s.error;
    }
  }
  // First-suspension-wins: after ALL siblings settle, surface exactly one gate.
  for (const s of settled) {
    if (!s.ok && s.error instanceof SuspensionError) {
      throw s.error;
    }
  }
  return settled;
}

/**
 * Builds the messages appended after a tool-calling step.
 *
 * Assistant turn — live-fidelity first: when the step result carries RAW
 * `responseMessages` (the AI SDK adapter populates them from the step's
 * `response.messages`), their assistant messages are appended as-is. That
 * preserves reasoning/thinking parts and provider-specific payloads (e.g.
 * Anthropic thinking signatures, which MUST round-trip in the assistant
 * turn of a tool loop) that the normalized step fields cannot carry; the
 * raw messages already use the model-facing aliases since the loop
 * pre-renames its tools. When `responseMessages` is absent (step-capable
 * non-AI-SDK models, mocks), falls back to ONE constructed assistant
 * message carrying ALL of the step's tool-call parts plus the step's text.
 *
 * Raw `role:"tool"` messages are not carried verbatim. Their result parts
 * for FRAMEWORK calls are stripped: the SDK writes one for a framework call
 * whose input fails the tool's schema, and FSD builds its own result for
 * every settled framework call, so keeping both would send two results for
 * one call. Results for calls FSD has no tool for stay (a `providerTools`
 * entry with its own `execute`, or a tool name that doesn't exist), and FSD
 * skips its "unknown tool" result for them.
 * Server-executed provider results (e.g. a hosted web search) arrive in the
 * raw assistant message, not a tool message, and ride along with it.
 *
 * FRAMEWORK tool results are FSD-constructed: one tool-result message per
 * settled framework call in call order, payloads mirroring what the AI SDK
 * feeds the model (the text `mapModelOutput` gave, errors as
 * `error-text`). Ordering stays provider-valid: assistant turn (all
 * tool-call parts) → SDK-run tool results (from raw) → framework results
 * (FSD).
 */
function buildOwnedStepMessages(
  step: { text?: string; responseMessages?: unknown[] } | undefined,
  settled: SettledToolCall[]
): unknown[] {
  const aliasFor = (s: SettledToolCall): string =>
    s.entry?.alias ?? sanitizeToolName(s.call.toolName);

  // Carry the raw turn forward (assistant messages as-is, tool messages minus
  // framework results, in the SDK's own ordering) when present. This keeps
  // reasoning/thinking parts and provider-executed tool results intact.
  //
  // One result per call: two results for one call is a request providers
  // refuse. A raw result for a framework tool FSD knows is dropped, since FSD
  // builds that result below (the SDK writes one when a framework call's input
  // fails the tool's schema). A call FSD knows no tool for keeps the SDK's
  // result when there is one: a `providerTools` entry with its own `execute`
  // is run by the SDK, not FSD, so FSD's "unknown tool" result is skipped.
  const frameworkIds = new Set(
    settled.filter((s) => s.entry !== undefined).map((s) => s.call.toolCallId)
  );
  const rawResultIds = new Set<string>();
  const rawTurn = (step?.responseMessages ?? []).flatMap((m) => {
    if (typeof m !== "object" || m === null) return [];
    const message = m as { role?: unknown; content?: unknown };
    if (message.role === "assistant") return [m];
    if (message.role !== "tool" || !Array.isArray(message.content)) return [];
    const content = message.content.filter((part) => {
      const id = (part as { toolCallId?: unknown }).toolCallId;
      return !(typeof id === "string" && frameworkIds.has(id));
    });
    for (const part of content) {
      const id = (part as { toolCallId?: unknown }).toolCallId;
      if (typeof id === "string") rawResultIds.add(id);
    }
    if (content.length === 0) return [];
    return content.length === message.content.length ? [m] : [{ ...message, content }];
  });

  const messages: unknown[] = rawTurn.length > 0
    ? [...rawTurn]
    : [
        buildAssistantToolCallMessage(
          settled.map((s) => ({
            toolCallId: s.call.toolCallId,
            toolName: aliasFor(s),
            input: s.call.args,
          })),
          step?.text
        ),
      ];

  for (const s of settled) {
    if (s.entry === undefined && rawResultIds.has(s.call.toolCallId)) continue;
    const output: LLMToolResultOutput = s.ok
      ? toolResultOutputForModel(s.output, s.modelText)
      : { type: "error-text", value: s.error?.message ?? "unknown error" };
    messages.push(
      buildToolResultMessage(
        { toolCallId: s.call.toolCallId, toolName: aliasFor(s) },
        output
      )
    );
  }

  return messages;
}

// FIX-814.
/**
 * Emits the replay-only `generator_step` artifact for a tool-calling step,
 * BEFORE the loop dispatches that step's tools. Keyed by the
 * generator's logical path + `stepNumber` and accumulating (one per step), it
 * is the only durable record of the step's assistant turn: the buffered
 * pre-tool text and the full framework tool-call array (ids/names/aliases/args)
 * so resume can rebuild one assistant message per step and recover a crash
 * before any `tool_output.item.added`. Step 0 additionally carries the compiled
 * `prelude` so resume reads the original prompt/context instead of re-resolving
 * dynamic slots that may have observed drifted state during the approval wait.
 */
async function emitGeneratorStep(
  ctx: BlockContext,
  stepNumber: number,
  text: string | undefined,
  calls: GeneratorModelToolCall[],
  toolset: OwnedLoopToolset,
  prelude: unknown[] | undefined,
  systemPrefixCount: number | undefined,
): Promise<void> {
  const identity = ctx._blockIdentity;
  const blockInstanceId = identity?.blockInstanceId ?? identity?.blockName ?? "generator";
  const itemId = `item_generator_step_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const item: GeneratorStepItem = {
    id: itemId,
    type: "generator_step",
    status: "completed",
    requestId: ctx.request.identity.id,
    itemIndex: getEmitterItemCount(ctx.response),
    provenance: {
      blockName: identity?.blockName ?? "generator",
      blockInstanceId,
      parentBlockInstanceId: identity?.parentBlockInstanceId,
      phase: identity?.phase ?? "main",
    },
    ts: Date.now(),
    ownedBy: identity?.ownedBy,
    taskId: identity?.taskId,
    blockInstanceId,
    stepNumber,
    ...(text !== undefined && text.length > 0 ? { text } : {}),
    toolCalls: calls.map((c) => ({
      toolCallId: c.toolCallId,
      toolName: c.toolName,
      alias: toolset.byName.get(c.toolName)?.alias ?? sanitizeToolName(c.toolName),
      arguments: c.args,
    })),
    ...(stepNumber === 0 && prelude !== undefined ? { prelude } : {}),
    ...(stepNumber === 0 && systemPrefixCount !== undefined ? { systemPrefixCount } : {}),
  };
  await ctx.response.emit({ type: "item.added", item });
  await ctx.response.emit({ type: "item.done", item });
}

// FIX-814.
/**
 * Re-runs (or injects) the suspending step's tool calls on resume,
 * building that step's assistant + tool-result messages. Per-call:
 *  - `completed` → inject the persisted `modelOutput` (never re-run, never
 *    recompute a mapper);
 *  - `failed` → surface the recorded model-visible error;
 *  - `pending`/`losing`/`missing` → re-enter the tool. The pending gate's
 *    `ctx.suspend()` returns the resume payload and the tool produces its real
 *    result; a reject throws `SuspensionRejectedError`, caught HERE (not in
 *    `emitToolOutputAround`'s generic catch) and converted to a `completed`
 *    denial `tool_output` so a later resume cycle sees it resolved rather than
 *    re-entering it; a still-unresolved gate re-throws `SuspensionError` to
 *    suspend again.
 * Returns the messages to append and a `GeneratorStepResult` for loop metadata.
 */
async function runResumeStep(
  resumeStep: { stepNumber: number; text?: string; calls: ResumeStepCall[] },
  toolset: OwnedLoopToolset,
  ctx: BlockContext,
  blockName: string,
): Promise<{ messages: unknown[]; stepResult: GeneratorStepResult }> {
  const resultMessages: unknown[] = [];
  const toolResults: Array<{ toolCallId: string; toolName: string; result: unknown }> = [];

  const assistant = buildAssistantToolCallMessage(
    resumeStep.calls.map((c) => ({
      toolCallId: c.toolCallId,
      toolName: c.alias,
      input: c.arguments,
    })),
    resumeStep.text
  );

  for (const c of resumeStep.calls) {
    const entry = toolset.byName.get(c.toolName) ?? toolset.byAlias.get(c.alias);
    let output: LLMToolResultOutput;
    if (c.kind === "completed") {
      // Rebuild the exact live envelope from the raw output + persisted mapped
      // text — no re-run, no mapper recompute.
      output = toolResultOutputForModel(c.output, c.mappedText);
    } else if (c.kind === "failed") {
      output = { type: "error-text", value: failedToolResultText(c.toolName, c.errorMessage ?? "unknown error") };
    } else {
      // pending / losing / missing → re-enter the tool body.
      if (entry === undefined) {
        output = { type: "error-text", value: `Model called unknown tool "${c.toolName}"` };
      } else {
        // A mapper that throws is not the tool's failure: the executor records
        // it and rethrows, and it propagates below as it does in the live loop.
        const ran = await entry
          .execute(c.arguments, {
            toolCallId: c.toolCallId,
            stepNumber: resumeStep.stepNumber,
          })
          .then((result) => ({ ok: true as const, ...result }), (err: unknown) => ({ ok: false as const, err }));
        if (ran.ok) {
          output = toolResultOutputForModel(ran.output, ran.modelText);
          toolResults.push({ toolCallId: c.toolCallId, toolName: c.toolName, result: ran.output });
        } else {
          const err = ran.err;
          if (err instanceof SuspensionRejectedError) {
            // Denial: emit a COMPLETED tool_output so later cycles treat it as
            // resolved (not a re-enterable failed gate), and surface the denial
            // to the model.
            // An approval that expired was never answered: tell the model it
            // is no longer valid rather than that a person said no.
            const denial = err.expired
              ? {
                  denied: true,
                  expired: true,
                  reason: "The approval for this tool call expired and is no longer valid. The tool was not run."
                }
              : { denied: true, reason: err.message };
            await emitToolOutputAround(
              entry.block,
              ctx,
              c.arguments,
              {
                callId: c.toolCallId,
                generatorBlock: blockName,
                alias: entry.alias,
                // Carry this step's index so the denial keys by step like every
                // other tool_output — else `pickToolOutput` (which treats an
                // unstepped output as matching any step) could let this denial
                // satisfy a LATER pending gate that reuses the same call id.
                stepNumber: resumeStep.stepNumber,
                // Inherit the generator's visibility/attribution so a denial
                // for a `history:false` (or client-hidden) generator is not
                // more visible than its ordinary tool outputs (Greptile P1).
                ...(toolset.itemVisibility !== undefined
                  ? { itemVisibility: toolset.itemVisibility }
                  : {}),
                ...(toolset.agentName !== undefined ? { agentName: toolset.agentName } : {}),
              },
              async () => denial,
            );
            output = toolResultOutputForModel(denial);
          } else if (
            err instanceof SuspensionError ||
            err instanceof SuspensionTimeoutError ||
            err instanceof ToolModelOutputMapError
          ) {
            // Still pending (or timed out): control flow, so it propagates to
            // re-suspend / fail the run.
            throw err;
          } else if (ctx.signal?.aborted === true && isAbortLike(err)) {
            // The request was cancelled while the tool ran: that stops the
            // run. Handed to the model as a failed call, the step's later
            // tools would run and the model would be asked again.
            throw err;
          } else {
            // An ordinary tool error after the gate (the tool's own refusal on
            // re-entry) is a failed tool call, as it is in the live loop: the
            // model is told, and the run goes on. The tool executor already
            // recorded it as a failed `tool_output`, so a later resume replays
            // the same text.
            const message = errorText(err);
            output = { type: "error-text", value: failedToolResultText(c.toolName, message) };
          }
        }
      }
    }
    resultMessages.push(
      buildToolResultMessage({ toolCallId: c.toolCallId, toolName: c.alias }, output)
    );
  }

  return {
    messages: [assistant, ...resultMessages],
    stepResult: {
      text: resumeStep.text,
      toolCalls: resumeStep.calls.map((c) => ({
        toolCallId: c.toolCallId,
        toolName: c.toolName,
        args: c.arguments,
      })),
      toolResults,
    },
  };
}

/** Throws promptly when the request signal already aborted, so the owned
 * loop stops between steps instead of issuing another model call. */
function throwIfAborted(ctx: BlockContext): void {
  if (ctx.signal?.aborted === true) {
    const reason = (ctx.signal as { reason?: unknown }).reason;
    if (reason instanceof Error) throw reason;
    const err = new Error("This operation was aborted");
    err.name = "AbortError";
    throw err;
  }
}

/** Shared per-step preamble for both owned loops: applies the generator's
 * `prepareStep` result FSD-side (message replacement carries forward,
 * `activeTools` filters the toolset by framework name, `modelId` re-resolves
 * through `ctx.resolveModel` for this step only). */
async function applyOwnedPrepareStep(params: {
  prepareStep: PrepareStepFn | undefined;
  stepNumber: number;
  messages: unknown[];
  steps: GeneratorStepResult[];
  activeToolNames: string[] | undefined;
  model: GeneratorModel;
  /** Which step method the calling loop needs on a `modelId`-override model. */
  requires: "generateStep" | "streamStep";
  ctx: BlockContext;
  blockName: string;
}): Promise<{
  messages: unknown[];
  activeToolNames: string[] | undefined;
  stepModel: GeneratorModel;
}> {
  const { prepareStep, stepNumber, steps, ctx, blockName } = params;
  let { messages, activeToolNames } = params;
  let stepModel = params.model;
  if (prepareStep !== undefined) {
    const prep = await prepareStep({ stepNumber, messages, steps });
    if (prep?.messages !== undefined) {
      // AI SDK 7 carry-forward semantics: a returned override becomes the
      // input of later steps (the loop keeps appending onto it).
      messages = prep.messages as unknown[];
    }
    if (prep?.activeTools !== undefined) {
      activeToolNames = prep.activeTools;
    }
    if (prep?.modelId !== undefined) {
      // Mirrors the AI SDK adapter's prepareStep bridge, which re-resolves a
      // returned modelId for that step only. Requires the resolved model to
      // support this loop's step method; otherwise the override is skipped
      // with a warning. Like the SDK bridge, this re-resolves by id alone —
      // any block-level `preferProvider` call option is intentionally not
      // threaded through a per-step model switch.
      const resolved = withPreparedMessages(
        ctx.resolveModel(prep.modelId, blockName),
        ctx.resolveModel?.prepareMessages,
        await attachmentAcceptsOf(ctx, prep.modelId)
      );
      if (resolved[params.requires] !== undefined) {
        stepModel = resolved;
      } else {
        // eslint-disable-next-line no-console
        console.warn(
          `[generator] "${blockName}" prepareStep modelId "${prep.modelId}" resolved to a model without ${params.requires}; keeping the current model for this step`
        );
      }
    }
  }
  return { messages, activeToolNames, stepModel };
}

/** Filters the toolset by the active framework tool names (when set) and
 * returns the model-facing tool array for a step call. */
function activeStepTools(
  toolset: OwnedLoopToolset,
  activeToolNames: string[] | undefined
): GeneratorModelTool[] | undefined {
  const entries = activeToolNames === undefined
    ? toolset.entries
    : toolset.entries.filter((e) => activeToolNames.includes(e.block.name));
  return entries.length > 0 ? entries.map((e) => e.modelTool) : undefined;
}

// FIX-814.
/**
 * Drives the generator resume pre-phase for an owned loop. Reads the
 * durable log off `ctx._replayLog`, reconstructs the recorded conversation
 * (visibility-agnostic), re-runs/injects the suspending step's tool calls, and
 * reports the step number the live loop should continue from. Returns
 * `undefined` when this is not a generator-tool resume (no recorded step
 * artifacts, or no pending gate under this generator) — the loop then runs
 * fresh from step 0. `onMessages` receives the rebuilt conversation to seed the
 * loop's `messages`; `onStep` receives each reconstructed/re-run step's
 * metadata for `prepareStep`/`stopWhen` continuity.
 */
async function applyGeneratorResume(args: {
  ctx: BlockContext;
  blockName: string;
  toolset: OwnedLoopToolset;
  onMessages: (messages: unknown[]) => void;
  onStep: (step: GeneratorStepResult) => void;
}): Promise<number | undefined> {
  const { ctx, blockName, toolset, onMessages, onStep } = args;
  const replayLog = (ctx as InternalBlockContext)._replayLog;
  if (replayLog === undefined) return undefined;

  const generatorPath = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
  const requestId = ctx.request.identity.id;
  const generatorLogicalId = `${requestId}:${generatorPath}`;

  const reconstruction: GeneratorResumeReconstruction | undefined = reconstructGeneratorResume({
    items: replayLog.items() as readonly RuntimeItem[],
    requestId,
    generatorLogicalId,
    generatorToolBasePath: generatorPath,
    pendingBlockLogicalId: replayLog.pendingSuspension()?.blockLogicalId,
  });
  if (reconstruction === undefined) return undefined;

  // Seed the conversation. The persisted step-0 prelude is the authoritative
  // prompt/context (dynamic slots are NOT re-resolved).
  const seeded = [...reconstruction.messages];

  for (const s of reconstruction.priorSteps) onStep(s);

  if (reconstruction.resumeStep === undefined) {
    onMessages(seeded);
    return reconstruction.priorSteps.length;
  }

  const rs = reconstruction.resumeStep;
  const pendingCall = rs.calls.find((c) => c.kind === "pending");
  if (pendingCall !== undefined) {
    const resolvedNames = new Set(toolset.entries.map((e) => e.block.name));
    validateResumableTool(
      blockName,
      pendingCall.toolName,
      resolvedNames,
    );
  }

  const { messages: stepMessages, stepResult } = await runResumeStep(rs, toolset, ctx, blockName);
  onMessages([...seeded, ...stepMessages]);
  onStep(stepResult);
  return rs.stepNumber + 1;
}

/**
 * The framework-owned NON-STREAMING step loop. Behavior-preserving stand-in
 * for the single `model.generate({ maxSteps })` call: drives up to
 * `maxSteps` single-step calls, executes framework tools between steps, and
 * returns a `GeneratorModelResult` shaped like the SDK-owned path's result
 * (final-step structuredOutput/toolCalls, aggregate usage, per-step `steps`,
 * sources accumulated across steps) so the caller's downstream
 * handling — candidate resolution, usage hook, source emission,
 * `tool_call_progress` synthesis, repair, final message emission — runs
 * unchanged. A text turn's `text` is every step's text joined the way the
 * streaming twin joins it (a blank line before a step that writes text after
 * earlier text), so the same turn returns the same text streamed or not.
 * Steps rebuilt on resume only seed the conversation, as in the streaming
 * twin, so a resumed turn's text starts at its resumed step. A
 * structured turn never streams and keeps the final step's text, so chatter
 * before a tool call can't corrupt a JSON answer carried as text.
 */
async function runOwnedGenerateLoop(params: {
  model: GeneratorModel;
  messages: unknown[];
  toolBlocks: GeneratorTool[];
  providerTools: ProviderTool[];
  outputSchema: ZodTypeAny | undefined;
  maxTokens: number | undefined;
  maxSteps: number;
  runTools: boolean;
  flowTools: ToolsConfig | undefined;
  blockName: string;
  ctx: BlockContext;
  itemVisibility: ItemVisibility | undefined;
  agentName: string | undefined;
  prepareStep: PrepareStepFn | undefined;
  providerOptions: Record<string, unknown> | undefined;
  caching: CachingConfig | undefined;
  timeout: GeneratorModelTimeout | false | undefined;
  /** Leading system-prefix length of the initial `messages`, persisted on the
   * step-0 artifact so resume can slice the persisted prelude correctly. */
  systemPrefixCount: number | undefined;
  progress: ModelCallProgress;
}): Promise<GeneratorModelResult> {
  const { model, ctx, blockName } = params;
  const toolset = compileOwnedLoopToolset(
    params.toolBlocks,
    ctx,
    params.flowTools,
    blockName,
    params.itemVisibility,
    params.agentName,
  );

  let messages = params.messages;
  const initialPrelude = params.messages;
  const steps: GeneratorStepResult[] = [];
  const sources: GeneratorModelSource[] = [];
  let usage: GeneratorModelUsage | undefined;
  let last: GeneratorModelResult | undefined;
  let identity: ModelIdentity | undefined;
  let activeToolNames: string[] | undefined;
  let text = "";

  // Resume pre-phase (FIX-814): if this generator's owned loop recorded steps
  // on a prior run and a suspension under one of its tools is pending, rebuild
  // the conversation from the durable log instead of re-calling the model for
  // recorded steps, then re-run/inject the suspending step's tool calls and
  // continue from the next step.
  let startStepNumber = 0;
  const resumeStartStep = await applyGeneratorResume({
    ctx,
    blockName,
    toolset,
    onMessages: (m) => { messages = m; },
    onStep: (s) => { steps.push(s); },
  });
  if (resumeStartStep !== undefined) {
    startStepNumber = resumeStartStep;
  }
  // A resumed run's earlier steps and their tools already ran.
  if (startStepNumber > 0) params.progress.pastFirstCall = true;

  for (let stepNumber = startStepNumber; stepNumber < params.maxSteps; stepNumber += 1) {
    throwIfAborted(ctx);
    const prep = await applyOwnedPrepareStep({
      prepareStep: params.prepareStep,
      stepNumber,
      messages,
      steps,
      activeToolNames,
      model,
      requires: "generateStep",
      ctx,
      blockName,
    });
    messages = prep.messages;
    activeToolNames = prep.activeToolNames;

    const step = await prep.stepModel.generateStep!({
      messages,
      tools: activeStepTools(toolset, activeToolNames),
      providerTools: params.providerTools.length > 0 ? params.providerTools : undefined,
      outputSchema: params.outputSchema,
      maxTokens: params.maxTokens,
      signal: ctx.signal,
      providerOptions: params.providerOptions,
      caching: params.caching,
      timeout: params.timeout,
    });
    params.progress.pastFirstCall = true;

    last = step;
    if (params.outputSchema === undefined && step.text) {
      text += text.length > 0 ? `\n\n${step.text}` : step.text;
    }
    if (step.resolvedIdentity !== undefined) {
      // Per-step identity stamping: tools executed after this step attribute
      // their `tool_output` to the model that actually issued the calls.
      identity = step.resolvedIdentity;
      ctx._currentModelIdentity = identity;
    }
    usage = addGeneratorUsage(usage, step.usage);
    reportStepSpend(ctx, prep.stepModel, step.usage, step.providerMetadata, step.resolvedIdentity, step.account);
    if (step.sources !== undefined) {
      sources.push(...step.sources);
    }

    const calls = remapStepToolCalls(step.toolCalls, toolset) ?? [];
    // Provider-executed calls (web search etc.) ran server-side and are not
    // FSD's to run; only framework calls gate execution.
    const { frameworkCalls } = partitionStepCalls(calls);

    // `loop.runTools: false` surfaces the calls and TERMINATES unconditionally
    // (no tool-result messages are ever produced when tools aren't run, so
    // looping would feed an orphaned tool turn).
    // Otherwise, break only when there are no framework calls to run AND the
    // step is TERMINAL. A provider-only step with `finishReason: "tool-calls"`
    // (a DEFERRED provider tool whose result isn't ready this turn) is NOT
    // terminal — fall through so its raw assistant turn (carrying the provider
    // call+result via responseMessages) is appended and the loop continues,
    // matching the SDK-owned loop. maxSteps still bounds it.
    const isTerminalStep = step.finishReason !== "tool-calls";
    if (!params.runTools || (frameworkCalls.length === 0 && isTerminalStep)) {
      steps.push({
        text: step.text,
        toolCalls: calls.length > 0 ? calls : undefined,
        finishReason: step.finishReason,
        usage: step.usage,
      });
      break;
    }

    // Persist the step's tool-call metadata + buffered text BEFORE dispatching
    // any tool (FIX-814), so a crash between the model step returning and tool
    // dispatch — and any later resume — is recoverable without re-calling the
    // model. Step 0 also carries the compiled prelude.
    await emitGeneratorStep(
      ctx,
      stepNumber,
      step.text,
      frameworkCalls,
      toolset,
      stepNumber === 0 ? initialPrelude : undefined,
      stepNumber === 0 ? params.systemPrefixCount : undefined,
    );

    const settled = await executeOwnedStepToolCalls(frameworkCalls, toolset, activeToolNames, stepNumber);
    messages = [...messages, ...buildOwnedStepMessages(step, settled)];
    steps.push({
      text: step.text,
      toolCalls: calls,
      toolResults: settled
        .filter((s) => s.ok)
        .map((s) => ({
          toolCallId: s.call.toolCallId,
          toolName: s.call.toolName,
          result: s.output,
        })),
      finishReason: step.finishReason,
      usage: step.usage,
    });
  }

  return {
    text: text.length > 0 ? text : last?.text,
    structuredOutput: last?.structuredOutput,
    toolCalls: remapStepToolCalls(last?.toolCalls, toolset),
    finishReason: last?.finishReason,
    usage,
    providerMetadata: last?.providerMetadata,
    steps: steps.length > 0 ? steps : undefined,
    sources: sources.length > 0 ? sources : undefined,
    resolvedIdentity: identity,
  };
}

/**
 * Creates the mutable emission state shared by the legacy single-call stream
 * and the framework-owned per-step stream. One state instance spans the
 * WHOLE run (all steps): text deltas accumulate into a single assistant
 * message item, reasoning/message items are emitted lazily in stream order,
 * and the resolved model identity refines as chunks report it. Seeding also
 * primes `ctx._currentModelIdentity` so tools called on the very first turn
 * still stamp an identity on their `tool_output` items.
 */
function createStreamEmissionState(
  model: GeneratorModel,
  ctx: BlockContext,
  blockName: string,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
) {
  const identity = ctx._blockIdentity;
  // Resolved model identity stamped on each emitted item and propagated to
  // BlockTraceItem.model via onGeneratorModelResult. Initialized from the
  // first chunk that carries it; refined on the `finish` chunk. The pre-
  // chunk seed lets a tool called on the very first AI SDK turn still stamp
  // an identity on its `tool_output` item.
  const resolvedIdentity: ModelIdentity | undefined = { actual: model.modelId };
  ctx._currentModelIdentity = resolvedIdentity;
  return {
    emit: itemVisibility !== undefined,
    itemId: `item_msg_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    contentPartIndex: 0,
    provenance: {
      blockName: identity?.blockName ?? blockName,
      blockInstanceId: identity?.blockInstanceId ?? blockName,
      parentBlockInstanceId: identity?.parentBlockInstanceId,
      phase: identity?.phase ?? ("main" as const)
    },
    ownedBy: identity?.ownedBy,
    taskId: identity?.taskId,
    itemVisibility,
    agentName,
    // Reasoning and message items are emitted lazily so their order in the
    // item list matches the natural stream order (reasoning before text).
    reasoningItemId: `item_reasoning_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    reasoningContentIndex: 0,
    /** The reasoning item is emitted and not yet closed. */
    reasoningOpen: false,
    reasoningAccumulated: "",
    messageItem: null as Record<string, unknown> | null,
    messageEmitted: false,
    accumulated: "",
    /** The step's first text delta opens with a paragraph break (set per step by the owned loop). */
    paragraphBreak: false,
    /** The step's citations, held until its `finish` so a withdrawn attempt's never show. */
    heldSources: [] as GeneratorModelSource[],
    /** What the step had shown when it began: a `step_reset` rewinds to it. */
    stepStart: { textLength: 0, paragraphBreak: false, reasoningLength: 0 },
    resolvedIdentity,
    /** The account of the model that sent the last chunk. */
    account: undefined as ModelAccount | undefined,
    finalResult: undefined as GeneratorModelResult | undefined,
  };
}

type StreamEmissionState = ReturnType<typeof createStreamEmissionState>;

/** Records what the step has shown as it begins, for {@link rewindToStepStart}. */
function markStepStart(s: StreamEmissionState): void {
  s.heldSources = [];
  s.stepStart = {
    textLength: s.accumulated.length,
    paragraphBreak: s.paragraphBreak,
    reasoningLength: s.reasoningAccumulated.length,
  };
}

/**
 * A `step_reset`: the step's model call starts again, so what it
 * streamed so far is taken back. The message text goes back to its length at
 * the step's start, re-placed on the same part with `content.added` (every
 * reader replaces the part); the paragraph break is armed again; open
 * reasoning rewinds the same way, while reasoning the attempt finished stays
 * finished (closing it armed a new item for the next reasoning); held
 * citations are dropped. Nothing to re-place when the step had shown no text.
 */
async function rewindToStepStart(s: StreamEmissionState, ctx: BlockContext): Promise<void> {
  const start = s.stepStart;
  s.heldSources = [];
  s.paragraphBreak = start.paragraphBreak;
  if (s.accumulated.length !== start.textLength) {
    s.accumulated = s.accumulated.slice(0, start.textLength);
    if (s.emit && s.messageEmitted) {
      await ctx.response.emit({
        type: "content.added",
        itemId: s.itemId,
        contentIndex: s.contentPartIndex,
        content: { type: "output_text", text: s.accumulated }
      });
    }
  }
  if (s.reasoningOpen) {
    if (s.reasoningAccumulated.length !== start.reasoningLength) {
      s.reasoningAccumulated = s.reasoningAccumulated.slice(0, start.reasoningLength);
      await ctx.response.emit({
        type: "content.added",
        itemId: s.reasoningItemId,
        contentIndex: s.reasoningContentIndex,
        content: { type: "reasoning_text", text: s.reasoningAccumulated }
      });
    }
  }
}

/**
 * Processes one framework stream chunk: emits the incremental
 * message/reasoning/tool_call_progress/source items and updates the shared
 * emission state. Extracted verbatim from the legacy streaming loop so the
 * SDK-owned single-call stream and the framework-owned per-step stream share
 * identical wire behavior.
 */
async function handleGeneratorStreamChunk(
  chunk: GeneratorModelStreamChunk,
  s: StreamEmissionState,
  ctx: BlockContext,
): Promise<void> {
  const { emit, itemVisibility, agentName, provenance, ownedBy, taskId } = s;
  if (chunk.resolvedIdentity !== undefined) {
    s.resolvedIdentity = chunk.resolvedIdentity;
    ctx._currentModelIdentity = s.resolvedIdentity;
  }
  if (chunk.account !== undefined) s.account = chunk.account;
  if (chunk.type === "reasoning_delta" && chunk.reasoningDelta !== undefined) {
    if (emit) {
      if (!s.reasoningOpen) {
        s.reasoningOpen = true;
        const reasoningItem = {
          id: s.reasoningItemId,
          type: "reasoning" as const,
          status: "in_progress" as const,
          transient: false,
          requestId: ctx.request.identity.id,
          itemIndex: getEmitterItemCount(ctx.response),
          provenance,
          ts: Date.now(),
          ownedBy,
          taskId,
          itemVisibility,
          agentName,
          model: s.resolvedIdentity,
          summary: [{ type: "reasoning_text" as const, text: "" }]
        };
        await ctx.response.emit({ type: "item.added", item: reasoningItem });
        await ctx.response.emit({
          type: "content.added",
          itemId: s.reasoningItemId,
          contentIndex: s.reasoningContentIndex,
          content: { type: "reasoning_text", text: "" }
        });
      }
      s.reasoningAccumulated += chunk.reasoningDelta;
      await ctx.response.emit({
        type: "content.delta",
        itemId: s.reasoningItemId,
        contentIndex: s.reasoningContentIndex,
        delta: chunk.reasoningDelta
      });
    }
  } else if (chunk.type === "text_delta" && chunk.textDelta !== undefined) {
    if (emit && s.reasoningOpen) await closeStreamedReasoning(s, ctx);
    if (!s.messageEmitted) {
      if (emit) {
        s.messageItem = {
          id: s.itemId,
          type: "message" as const,
          role: "assistant" as const,
          status: "in_progress" as const,
          transient: false,
          requestId: ctx.request.identity.id,
          itemIndex: getEmitterItemCount(ctx.response),
          provenance,
          ts: Date.now(),
          ownedBy,
          taskId,
          itemVisibility,
          agentName,
          model: s.resolvedIdentity,
          content: [{ type: "output_text" as const, text: "" }]
        };
        await ctx.response.emit({ type: "item.added", item: s.messageItem });
        await ctx.response.emit({
          type: "content.added",
          itemId: s.itemId,
          contentIndex: s.contentPartIndex,
          content: { type: "output_text", text: "" }
        });
      }
      s.messageEmitted = true;
    }
    s.accumulated += chunk.textDelta;
    if (emit) {
      await ctx.response.emit({
        type: "content.delta",
        itemId: s.itemId,
        contentIndex: s.contentPartIndex,
        delta: chunk.textDelta
      });
    }
  } else if (chunk.type === "tool_call_delta" && chunk.toolCallDelta !== undefined) {
    if (emit) {
      const delta = chunk.toolCallDelta;
      const toolCallItem = {
        id: `item_toolcall_${delta.toolCallId}`,
        type: "tool_call_progress" as const,
        status: "in_progress" as const,
        transient: true,
        requestId: ctx.request.identity.id,
        itemIndex: getEmitterItemCount(ctx.response),
        provenance,
        ts: Date.now(),
        ownedBy,
        taskId,
        itemVisibility,
        agentName,
        model: s.resolvedIdentity,
        toolCallId: delta.toolCallId,
        toolName: delta.toolName,
        argsDelta: delta.argsDelta
      };
      await ctx.response.emit({ type: "item.added", item: toolCallItem });
      await ctx.response.emit({ type: "item.done", item: toolCallItem });
    }
  } else if (chunk.type === "tool_result" && chunk.toolResult !== undefined) {
    if (emit) {
      const tr = chunk.toolResult;
      const toolResultItem = {
        id: `item_toolresult_${tr.toolCallId}`,
        type: "tool_call_progress" as const,
        status: "completed" as const,
        transient: true,
        requestId: ctx.request.identity.id,
        itemIndex: getEmitterItemCount(ctx.response),
        provenance,
        ts: Date.now(),
        ownedBy,
        taskId,
        itemVisibility,
        agentName,
        model: s.resolvedIdentity,
        toolCallId: tr.toolCallId,
        toolName: tr.toolName,
        result: tr.result
      };
      await ctx.response.emit({ type: "item.added", item: toolResultItem });
      await ctx.response.emit({ type: "item.done", item: toolResultItem });
    }
  } else if (chunk.type === "source_url" && chunk.source !== undefined) {
    if (emit) s.heldSources.push(chunk.source);
  } else if (chunk.type === "step_reset") {
    await rewindToStepStart(s, ctx);
  } else if (chunk.type === "finish") {
    for (const source of s.heldSources) {
      const sourceItem = buildSourceItem(source, ctx, provenance, itemVisibility, agentName, s.resolvedIdentity);
      await ctx.response.emit({ type: "item.added", item: sourceItem });
      await ctx.response.emit({ type: "item.done", item: sourceItem });
    }
    s.heldSources = [];
    s.finalResult = chunk.fullResult;
    if (s.finalResult?.resolvedIdentity !== undefined) {
      s.resolvedIdentity = s.finalResult.resolvedIdentity;
    }
  }
}

/**
 * The `finishReason` a reply's message carries: its last step's finish when
 * that is `length` or `content-filter` and the reply has text, so a reply the
 * model stopped short says so. Absent on a normal reply.
 */
function replyFinishReason(
  finishReason: string | undefined,
  text: string
): { finishReason?: "length" | "content-filter" } {
  return text.length > 0 && (finishReason === "length" || finishReason === "content-filter")
    ? { finishReason }
    : {};
}

/**
 * Close the streamed reasoning item: `content.done` with its text, then
 * `item.done` as completed. Later reasoning (a later step's, or a restarted
 * attempt's) opens a new item: a closed one never takes more deltas.
 */
async function closeStreamedReasoning(s: StreamEmissionState, ctx: BlockContext): Promise<void> {
  const { itemVisibility, agentName, provenance, ownedBy, taskId } = s;
  s.reasoningOpen = false;
  await ctx.response.emit({
    type: "content.done",
    itemId: s.reasoningItemId,
    contentIndex: s.reasoningContentIndex,
    content: { type: "reasoning_text", text: s.reasoningAccumulated }
  });
  await ctx.response.emit({
    type: "item.done",
    item: {
      id: s.reasoningItemId,
      type: "reasoning" as const,
      status: "completed" as const,
      transient: false,
      requestId: ctx.request.identity.id,
      itemIndex: getEmitterItemCount(ctx.response),
      provenance,
      ts: Date.now(),
      ownedBy,
      taskId,
      itemVisibility,
      agentName,
      model: s.resolvedIdentity,
      summary: [{ type: "reasoning_text" as const, text: s.reasoningAccumulated }]
    }
  });
  s.reasoningItemId = `item_reasoning_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  s.reasoningAccumulated = "";
}

// FIX-480.
/**
 * Post-stream finalization shared by both streaming paths: closes out
 * reasoning, emits the message envelope when no text arrived, validates the
 * accumulated text against the output schema, emits `content.done` +
 * `item.done`, and installs the ref-output hint. Returns the parsed
 * output; the caller reports usage via `onGeneratorModelResult` (legacy
 * passes the final result's usage, the owned loop its per-step aggregate).
 */
async function finalizeStreamedMessage(
  s: StreamEmissionState,
  ctx: BlockContext,
  outputSchema: ZodTypeAny,
  blockName: string,
): Promise<unknown> {
  const { emit, itemVisibility, agentName, provenance, ownedBy, taskId } = s;
  // If no text deltas arrived, still finalize reasoning and emit a message
  // envelope so downstream consumers see a completed assistant turn.
  if (emit && s.reasoningOpen) await closeStreamedReasoning(s, ctx);
  if (!s.messageEmitted) {
    if (emit) {
      s.messageItem = {
        id: s.itemId,
        type: "message" as const,
        role: "assistant" as const,
        status: "in_progress" as const,
        transient: false,
        requestId: ctx.request.identity.id,
        itemIndex: getEmitterItemCount(ctx.response),
        provenance,
        ts: Date.now(),
        ownedBy,
        taskId,
        itemVisibility,
        agentName,
        model: s.resolvedIdentity,
        content: [{ type: "output_text" as const, text: "" }]
      };
      await ctx.response.emit({ type: "item.added", item: s.messageItem });
      await ctx.response.emit({
        type: "content.added",
        itemId: s.itemId,
        contentIndex: s.contentPartIndex,
        content: { type: "output_text", text: "" }
      });
    }
    s.messageEmitted = true;
  }

  // Validate output through the schema
  const parsed = parseOutputWithSchema<unknown>(outputSchema, s.accumulated, blockName, "stream");
  if (!parsed.success) {
    logUnparseableCandidate(blockName, s.accumulated, parsed.error, 'stream');
    throw parsed.error;
  }

  // Emit content.done and completed item (only when identity is declared).
  if (emit && s.messageItem) {
    await ctx.response.emit({
      type: "content.done",
      itemId: s.itemId,
      contentIndex: s.contentPartIndex,
      content: { type: "output_text", text: s.accumulated }
    });
    const completedItem = {
      ...s.messageItem,
      status: "completed" as const,
      model: s.resolvedIdentity,
      ...replyFinishReason(s.finalResult?.finishReason, s.accumulated),
      content: [{ type: "output_text" as const, text: s.accumulated }]
    };
    await ctx.response.emit({ type: "item.done", item: completedItem });
  }

  // FIX-480 §3.2: when this generator's logical output IS the streamed
  // text, emit a `block_trace.output { kind: "ref", sourceItemId: <messageId> }`
  // instead of inlining the same string. The `parsed.output === accumulated`
  // check guards against post-validation transforms (e.g.
  // `z.string().transform(s => s.trim())`) where the returned value
  // diverges from what was streamed; in that case we fall back to inline.
  // Skip empty strings — a ref to an empty message resolves to "" too,
  // but inline is cheaper and avoids a dangling-looking pointer.
  if (
    emit &&
    s.messageItem !== null &&
    isTextOutputSchema(outputSchema) &&
    typeof parsed.output === "string" &&
    parsed.output.length > 0 &&
    parsed.output === s.accumulated
  ) {
    ctx._blockOutputHint = { kind: "ref", sourceItemId: s.itemId };
  }

  return parsed.output;
}

async function executeStreamingGeneration<TInput, TOutput>(
  model: GeneratorModel,
  messages: unknown[],
  compiledTools: GeneratorModelTool[],
  providerTools: ProviderTool[],
  config: GeneratorConfig<any, any, TInput, TOutput>,
  outputSchema: ZodTypeAny,
  blockName: string,
  maxSteps: number,
  ctx: BlockContext,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
  progress: ModelCallProgress,
  prepareStep?: PrepareStepFn,
  resolvedProviderOpts?: Record<string, unknown>,
  resolvedCaching?: CachingConfig
): Promise<TOutput> {
  const s = createStreamEmissionState(model, ctx, blockName, itemVisibility, agentName);

  // Stream text deltas (tool calls are handled internally by the AI SDK)
  for await (const chunk of model.stream!({
    messages,
    tools: compiledTools.length > 0 ? compiledTools : undefined,
    providerTools: providerTools.length > 0 ? providerTools : undefined,
    maxTokens: config.maxTokens,
    signal: ctx.signal,
    maxSteps,
    providerOptions: resolvedProviderOpts,
    caching: resolvedCaching,
    timeout: config.timeout,
    prepareStep
  })) {
    await handleGeneratorStreamChunk(chunk, s, ctx);
    progress.pastFirstCall = true;
  }

  const output = await finalizeStreamedMessage(s, ctx, outputSchema, blockName);

  ctx._runtimeHooks?.onGeneratorModelResult?.({
    model: model.modelId,
    usage: s.finalResult?.usage,
    providerMetadata: s.finalResult?.providerMetadata,
    identity: s.resolvedIdentity,
    account: s.account
  });

  return output as TOutput;
}

/** Remaps a chunk's model-facing tool names (the pre-renamed aliases) back
 * to framework block names so emitted `tool_call_progress` items match the
 * legacy stream's shape. Returns the original chunk when nothing changes. */
function remapChunkToolNames(
  chunk: GeneratorModelStreamChunk,
  toolset: OwnedLoopToolset
): GeneratorModelStreamChunk {
  if (chunk.type === "tool_call_delta" && chunk.toolCallDelta !== undefined) {
    const mapped = frameworkToolName(chunk.toolCallDelta.toolName, toolset);
    if (mapped === chunk.toolCallDelta.toolName) return chunk;
    return { ...chunk, toolCallDelta: { ...chunk.toolCallDelta, toolName: mapped } };
  }
  if (chunk.type === "tool_result" && chunk.toolResult !== undefined) {
    const mapped = frameworkToolName(chunk.toolResult.toolName, toolset);
    if (mapped === chunk.toolResult.toolName) return chunk;
    return { ...chunk, toolResult: { ...chunk.toolResult, toolName: mapped } };
  }
  if (chunk.type === "tool_input_start" && chunk.toolInput !== undefined) {
    const mapped = frameworkToolName(chunk.toolInput.toolName, toolset);
    if (mapped === chunk.toolInput.toolName) return chunk;
    return { ...chunk, toolInput: { ...chunk.toolInput, toolName: mapped } };
  }
  if (chunk.type === "finish" && chunk.fullResult?.toolCalls !== undefined) {
    return {
      ...chunk,
      fullResult: {
        ...chunk.fullResult,
        toolCalls: remapStepToolCalls(chunk.fullResult.toolCalls, toolset),
      },
    };
  }
  return chunk;
}

/**
 * The framework-owned STREAMING step loop. Same loop structure as
 * `runOwnedGenerateLoop`, but each step streams through `streamStep` and
 * forwards its chunks through the SHARED chunk handler, so the wire behavior
 * (incremental message/reasoning emission, tool_call_progress, sources) is
 * identical to the legacy single-call stream — only the loop boundary moves
 * to FSD. After FSD runs a step's tools, the completed `tool_call_progress`
 * items are synthesized through the same handler the legacy `tool_result`
 * chunks flow through.
 */
async function executeOwnedStreamingGeneration<TInput, TOutput>(
  model: GeneratorModel,
  initialMessages: unknown[],
  toolBlocks: GeneratorTool[],
  providerTools: ProviderTool[],
  config: GeneratorConfig<any, any, TInput, TOutput>,
  outputSchema: ZodTypeAny,
  blockName: string,
  maxSteps: number,
  runTools: boolean,
  ctx: BlockContext,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
  progress: ModelCallProgress,
  prepareStep?: PrepareStepFn,
  resolvedProviderOpts?: Record<string, unknown>,
  resolvedCaching?: CachingConfig,
  systemPrefixCount?: number,
): Promise<TOutput> {
  const s = createStreamEmissionState(model, ctx, blockName, itemVisibility, agentName);
  const toolset = compileOwnedLoopToolset(
    toolBlocks,
    ctx,
    config.flowTools,
    blockName,
    itemVisibility,
    agentName,
  );

  let messages = initialMessages;
  const initialPrelude = initialMessages;
  const steps: GeneratorStepResult[] = [];
  let usage: GeneratorModelUsage | undefined;
  let lastFinish: GeneratorModelResult | undefined;
  let activeToolNames: string[] | undefined;

  // Resume pre-phase (FIX-814) — see `applyGeneratorResume` / the non-streaming
  // twin. Streaming re-emission of the reconstructed turns onto the wire is
  // out of scope for this change: reconstructed prior turns seed the model
  // conversation but are not re-streamed to the client.
  let startStepNumber = 0;
  const resumeStartStep = await applyGeneratorResume({
    ctx,
    blockName,
    toolset,
    onMessages: (m) => { messages = m; },
    onStep: (st) => { steps.push(st); },
  });
  if (resumeStartStep !== undefined) startStepNumber = resumeStartStep;
  // A resumed run's earlier steps and their tools already ran.
  if (startStepNumber > 0) progress.pastFirstCall = true;

  for (let stepNumber = startStepNumber; stepNumber < maxSteps; stepNumber += 1) {
    throwIfAborted(ctx);
    const prep = await applyOwnedPrepareStep({
      prepareStep,
      stepNumber,
      messages,
      steps,
      activeToolNames,
      model,
      requires: "streamStep",
      ctx,
      blockName,
    });
    messages = prep.messages;
    activeToolNames = prep.activeToolNames;

    // Reset so this step's `finish` chunk is what we read below, not a
    // previous step's.
    s.finalResult = undefined;
    // A step that writes text after earlier text opens with a paragraph
    // break. A tool-only step never consumes this, so it adds no break.
    // A `step_reset` arms it again (`rewindToStepStart`).
    s.paragraphBreak = s.accumulated.length > 0;
    markStepStart(s);
    try {
      for await (const raw of prep.stepModel.streamStep!({
        messages,
        tools: activeStepTools(toolset, activeToolNames),
        providerTools: providerTools.length > 0 ? providerTools : undefined,
        maxTokens: config.maxTokens,
        signal: ctx.signal,
        providerOptions: resolvedProviderOpts,
        caching: resolvedCaching,
        timeout: config.timeout,
      })) {
        let chunk = remapChunkToolNames(raw, toolset);
        if (chunk.type === "step_reset") {
          // The withdrawn attempt still spent what it reported.
          usage = addGeneratorUsage(usage, chunk.usage);
          reportStepSpend(ctx, prep.stepModel, chunk.usage, undefined, s.resolvedIdentity, chunk.account ?? s.account);
        }
        if (s.paragraphBreak && chunk.type === "text_delta" && chunk.textDelta) {
          s.paragraphBreak = false;
          chunk = { ...chunk, textDelta: `\n\n${chunk.textDelta}` };
        }
        await handleGeneratorStreamChunk(chunk, s, ctx);
        progress.pastFirstCall = true;
      }
    } catch (err) {
      // A step whose last attempt failed after reporting usage spent it too.
      reportStepSpend(ctx, prep.stepModel, attemptUsageOf(err), undefined, s.resolvedIdentity, attemptAccountOf(err) ?? s.account);
      throw err;
    }

    // Widened read: the handler mutates `s.finalResult` inside the loop, so
    // TS's narrowing from the reset above must not stick.
    const stepFinal = (s as { finalResult: GeneratorModelResult | undefined }).finalResult;
    lastFinish = stepFinal;
    usage = addGeneratorUsage(usage, stepFinal?.usage);
    reportStepSpend(ctx, prep.stepModel, stepFinal?.usage, stepFinal?.providerMetadata, s.resolvedIdentity, s.account);

    const calls = stepFinal?.toolCalls ?? [];
    // Provider-executed calls (web search etc.) ran server-side and are not
    // FSD's to run; only framework calls gate execution. Break only when
    // `!runTools` (unconditional) or there are no framework calls AND the step
    // is TERMINAL — a deferred provider-only step (`finishReason: "tool-calls"`)
    // falls through so its raw turn is carried and the loop continues (bounded
    // by maxSteps). See the non-streaming twin for the full rationale.
    const { frameworkCalls } = partitionStepCalls(calls);
    const isTerminalStep = stepFinal?.finishReason !== "tool-calls";
    if (!runTools || (frameworkCalls.length === 0 && isTerminalStep)) {
      steps.push({
        text: stepFinal?.text,
        toolCalls: calls.length > 0 ? calls : undefined,
        finishReason: stepFinal?.finishReason,
        usage: stepFinal?.usage,
      });
      break;
    }

    // Persist the step's tool-call metadata + buffered text BEFORE dispatch
    // (FIX-814) — same rationale as the non-streaming twin.
    await emitGeneratorStep(
      ctx,
      stepNumber,
      stepFinal?.text,
      frameworkCalls,
      toolset,
      stepNumber === 0 ? initialPrelude : undefined,
      stepNumber === 0 ? systemPrefixCount : undefined,
    );

    const settled = await executeOwnedStepToolCalls(frameworkCalls, toolset, activeToolNames, stepNumber);

    // Completed tool_call_progress items for successful calls, synthesized
    // through the same handler the legacy stream's `tool_result` chunks use.
    for (const st of settled) {
      if (!st.ok) continue;
      await handleGeneratorStreamChunk(
        {
          type: "tool_result",
          toolResult: {
            toolCallId: st.call.toolCallId,
            toolName: st.call.toolName,
            result: st.output,
          },
        },
        s,
        ctx,
      );
    }

    messages = [...messages, ...buildOwnedStepMessages(stepFinal, settled)];
    steps.push({
      text: stepFinal?.text,
      toolCalls: calls,
      toolResults: settled
        .filter((st) => st.ok)
        .map((st) => ({
          toolCallId: st.call.toolCallId,
          toolName: st.call.toolName,
          result: st.output,
        })),
      finishReason: stepFinal?.finishReason,
      usage: stepFinal?.usage,
    });
  }

  const output = await finalizeStreamedMessage(s, ctx, outputSchema, blockName);

  // ONE aggregate usage report for the whole run, matching the legacy
  // path's single report (the SDK accumulates usage across its internal
  // steps the same way). The trace row's: each step already reached the
  // request's spend ledger as it ended.
  ctx._runtimeHooks?.onGeneratorModelResult?.({
    model: model.modelId,
    usage,
    providerMetadata: lastFinish?.providerMetadata,
    identity: s.resolvedIdentity,
    countsIn: "trace"
  });

  return output as TOutput;
}

export function generator<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  TUses extends readonly UsesEntry[] = readonly [],
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferMixinSessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferMixinSequencerState<TUses>>,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferMixinResources<TUses>>,
  TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
  TMixinFns extends Record<string, Record<string, (...args: any[]) => any>> = InferMixinFns<TUses>,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TParentStateSchema extends ZodTypeAny | undefined = undefined,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferMixinOwnState<TUses>>,
  TParentState extends object = InferStateFromSchema<TParentStateSchema>,
  // FIX-1331: what this block requires of the flow that installs it
  // (`flowConfigSchema`), and the shape `ctx.flow.config` reads.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
  TCtx = BlockContext<
    TRequestState, TSessionState, TUserState, TOrgState,
    TResources, TSequencerState, unknown, TMergedTargetSchemas,
    TMixinFns, TSelfState, TParentState, TFlowConfig
  >,
>(
  config: GeneratorConfig<
    TInputSchema, TOutputSchema, TInput, TOutput,
    TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema,
    TResourceDefs, TTargetSchemas, TUses,
    TRequestState, TSessionState, TUserState, TOrgState, TSequencerState,
    TResources, TMergedTargetSchemas, TMixinFns, TStateSchema, TParentStateSchema, TSelfState, TParentState,
    TFlowConfigSchema, TFlowConfig, TCtx
  >
): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
  rejectToolObservers(config.flowTools, `Generator "${String(config.name)}"`, "flowTools");
  assertModelTimeout(config.timeout, `Generator "${String(config.name)}"`);
  const { declaredResources, resolvedMixins, mergedSurface, dynamicUses, stateSchema: effectiveStateSchema } = resolveMixins(config, "generator");
  const blockItemVisibility = config.itemVisibility;

  // Eager strict-mode guard: a reachable z.record / non-literal union in the
  // declared output schema fails OpenAI strict mode at the first live call with
  // an opaque error. Throw here, at definition, naming the offending node
  // instead. Only runs when the author declared an outputSchema — the z.string()
  // default and other text/primitive outputs are always strict-safe. See BP-016.
  if (config.outputSchema !== undefined) {
    assertStrictCompatible(config.outputSchema as ZodTypeAny, `Generator "${String(config.name)}"`);
  }

  const outputSchema = (config.outputSchema ?? z.string()) as ZodTypeAny;
  const normalizedConfig: GeneratorConfig<TInputSchema, TOutputSchema, TInput, TOutput> = {
    ...config,
    outputSchema: outputSchema as TOutputSchema
  } as GeneratorConfig<TInputSchema, TOutputSchema, TInput, TOutput>;

  // A whole PromptFile passed as `prompt` (`prompt: loadPromptFile(...)`)
  // expands into the same spreadable fields `definePromptFile` produces. Any
  // sibling field the author set explicitly wins, matching the spread form
  // `...definePromptFile(pf), <overrides>`. After this, `prompt` is the bare
  // branded slot the rest of the generator already understands.
  if (isPromptFile(config.prompt)) {
    const expanded = definePromptFile(config.prompt);
    const target = normalizedConfig as unknown as Record<string, unknown>;
    const authored = config as unknown as Record<string, unknown>;
    for (const key of ["name", "description", "user", "caching", "maxTokens", "temperature"] as const) {
      if (expanded[key] !== undefined && authored[key] === undefined) {
        target[key] = expanded[key];
      }
    }
    target.prompt = expanded.prompt;
  }

  // -----------------------------------------------------------------------
  // Merge all mixin contributions (static + dynamic) into the
  // generator's context and tools slots in a single pass. No layered
  // wrapping — each slot is set exactly once.
  // -----------------------------------------------------------------------

  const staticContextEntries = mergedSurface?.contextEntries ?? [];
  const staticToolEntries = mergedSurface?.toolEntries ?? [];
  const staticControlToolEntries = mergedSurface?.controlToolEntries ?? [];
  const staticHistoryEntries = mergedSurface?.historyEntries ?? [];
  const hasStaticContext = staticContextEntries.length > 0;
  const hasStaticTools = staticToolEntries.length > 0;
  const hasStaticControlTools = staticControlToolEntries.length > 0;
  const hasDynamic = dynamicUses.length > 0;

  // -- Singletons (model, providerOptions, caching): block-level wins over
  // mixin; among mixins, last-wins (handled in mergeSurfaceInto).
  if (normalizedConfig.model === undefined && mergedSurface?.model !== undefined) {
    (normalizedConfig as { model?: unknown }).model = mergedSurface.model;
  }
  if (normalizedConfig.model === undefined) {
    throw new Error(
      `Generator "${String(normalizedConfig.name)}" requires a model. ` +
      `Set one on the block or via a mixin that contributes \`model\`.`,
    );
  }
  if (normalizedConfig.providerOptions === undefined && mergedSurface?.providerOptions !== undefined) {
    (normalizedConfig as { providerOptions?: unknown }).providerOptions = mergedSurface.providerOptions;
  }
  if (normalizedConfig.caching === undefined && mergedSurface?.caching !== undefined) {
    (normalizedConfig as { caching?: unknown }).caching = mergedSurface.caching;
  }

  // -- Own state (FIX-914 PR2): a mixin can contribute to this
  // generator's own state (`ctx.self`); `resolveMixins` already merged
  // it with the generator's own `stateSchema` declaration.
  (normalizedConfig as { stateSchema?: unknown }).stateSchema = effectiveStateSchema;

  // -- Context: append static + dynamic entries to the user's context array
  if (hasStaticContext || hasDynamic) {
    const userContext = normalizedConfig.context;
    const userArr = userContext === undefined
      ? []
      : Array.isArray(userContext)
        ? userContext
        : [userContext];

    const additions: unknown[] = [...staticContextEntries];

    // Dynamic context: a single entry that resolves all dynamic mixins.
    // Uses resolveDynamicMixinSurface for a single-pass traversal. Returns an
    // array of resolved values (strings + object-form entries) so the
    // aggregator can fold object contributions into shared XML tags rather
    // than collapsing them to flat strings.
    if (hasDynamic) {
      additions.push(async (input: unknown, ctx: BlockContext) => {
        const resolved: unknown[] = [];
        for (const resolver of dynamicUses) {
          for (const mixin of resolver(ctx)) {
            if (!mixinMatchesAgent(mixin, blockItemVisibility)) continue;
            const surface = await resolveDynamicMixinSurface(mixin, ctx, {
              tools: false,
              controlTools: false,
            });
            for (const entry of surface.contextEntries) {
              const v = typeof entry === "function"
                ? await (entry as (i: unknown, c: BlockContext) => unknown)(input, ctx)
                : entry;
              if (v != null && v !== "") resolved.push(v);
            }
          }
        }
        return resolved.length > 0 ? resolved : null;
      });
    }

    (normalizedConfig as any).context = [...userArr, ...additions];
  }

  // The authored array, captured before the rewrite below can turn `tools`
  // into a resolver: the definition-time walk reads it off `staticTools`,
  // with the tools a statically installed mixin contributes as an array.
  const authoredTools = normalizedConfig.tools;

  // -- Tools: single async resolver combining user tools + static caps + dynamic caps
  if (hasStaticTools || hasStaticControlTools || hasDynamic) {
    const userTools = normalizedConfig.tools;
    // THE FENCE (FIX-1393). Declaring `tools:` at all is what raises it — NOT
    // the list being non-empty. `tools: []` says "no tools"; omitting the slot
    // says nothing about tools, which is how every tool-bearing mixin
    // reaches a block that never mentions tools. Both produce an empty `base`
    // below, so the two cases can only be told apart here, from the
    // declaration itself.
    const declaresTools = userTools !== undefined;

    (normalizedConfig as any).tools = async (input: unknown, ctx: BlockContext) => {
      // 1. User-declared tools (static array or function of input+ctx)
      const base: GeneratorTool[] = userTools
        ? Array.isArray(userTools) ? userTools : await (userTools as any)(input, ctx)
        : [];

      // 2. Mixin CONTROL tools — never fenced. The block composing the
      // mixin IS the declaration, and a control is typically built inside
      // the mixin and never exported, so there is no name a `tools:` list
      // could use to let it back in. See `PresetDef.controlTools`.
      const staticControlTools: GeneratorTool[] = hasStaticControlTools
        ? (await Promise.all(
            staticControlToolEntries.map((f) => Array.isArray(f) ? f : f(ctx))
          )).flat()
        : [];

      // 3. Mixin CATALOG tools — fenced. When the block declared `tools:`,
      // these are dropped rather than name-intersected with it. Intersecting
      // would be dead code: a mixin tool the block also named arrives
      // through `base` already (that is what naming it means), so the filtered
      // remainder is either an identical instance the later identity dedupe
      // strips, or a same-name different instance that `assertUniqueToolNames`
      // rejects. Dropping says the same thing without turning that second case
      // into a throw. Credit to #1855 for showing the intersection was inert.
      const staticTools: GeneratorTool[] = (!declaresTools && hasStaticTools)
        ? (await Promise.all(
            staticToolEntries.map((f) => Array.isArray(f) ? f : f(ctx))
          )).flat()
        : [];

      // 4. Dynamic mixin tools (single-pass via resolveDynamicMixinSurface).
      // Controls always; catalog tools only behind an unraised fence. Both
      // buckets are collected in the same traversal — a dynamic resolver may
      // contribute either kind, and skipping the walk entirely would also skip
      // the controls.
      const dynTools: GeneratorTool[] = [];
      const dynControlTools: GeneratorTool[] = [];
      if (hasDynamic) {
        for (const resolver of dynamicUses) {
          for (const mixin of resolver(ctx)) {
            if (!mixinMatchesAgent(mixin, blockItemVisibility)) continue;
            // Behind a raised fence the catalog tools would be dropped, so
            // they are not resolved at all.
            const surface = await resolveDynamicMixinSurface(mixin, ctx, {
              tools: !declaresTools,
              controlTools: true,
            });
            dynControlTools.push(...surface.controlTools);
            dynTools.push(...surface.tools);
          }
        }
      }

      return [...base, ...staticControlTools, ...dynControlTools, ...staticTools, ...dynTools];
    };
  }

  const definition = buildBlock<TInputSchema, TOutputSchema, TInput, TOutput>({
    kind: "generator",
    config: normalizedConfig as unknown as BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>,
    declaredResources,
    // A generator is a leaf — its OWN declarations equal its bubble-up set
    // (own `resources` + mixin-injected resources, no descendants).
    ownDeclaredResources: declaredResources,
    resolvedMixins,
    staticTools: walkedTools(authoredTools, staticControlToolEntries, staticToolEntries),
    execute: async (input: TInput, ctx, self) => {
      // The running definition's name, read once: a `.as()` copy shares this
      // closure, so the authored `normalizedConfig.name` would be the
      // original's. Everything below (default agent name, tool attribution,
      // errors) derives from this.
      const blockName = self.name;
      // model is guaranteed non-undefined at this point — the construction-
      // time check above throws if neither the block nor any mixin
      // contributed a model.
      const { modelId, model } = await resolveModel(
        normalizedConfig.model as ResolvableModel<TInput, BlockContext>,
        input,
        ctx,
        blockName
      );

      const resolvedProviderOpts = await resolveValueOrFn<Record<string, unknown>, TInput, BlockContext>(
        normalizedConfig.providerOptions,
        input,
        ctx
      );

      const resolvedCaching = await resolveValueOrFn<CachingConfig, TInput, BlockContext>(
        normalizedConfig.caching,
        input,
        ctx
      );

      // Resolve provider-native tools (search + explicit providerTools).
      const allProviderTools: ProviderTool[] = [
        ...(normalizedConfig.providerTools ?? [])
      ];
      if (normalizedConfig.search) {
        const searchConfig = normalizedConfig.search === true ? {} : normalizedConfig.search;
        const searchTool = model.resolveSearchTool?.(searchConfig);
        if (searchTool) {
          allProviderTools.push({ __providerTool: true, ...searchTool });
        }
      }
      const { isOn, named: disabledTools } = await resolveDisabledTools(
        await resolveValueOrFn<DisabledTools, TInput, BlockContext>(normalizedConfig.disabledTools, input, ctx),
        mergedSurface?.disabledToolEntries ?? [],
        dynamicUses,
        blockItemVisibility,
        ctx
      );
      const resolvedProviderTools = allProviderTools.filter(isOn).map((tool) => reportingStart(tool, ctx));

      const autoDescribe = normalizedConfig.describeTools !== false;
      const resolvedToolBlocks = await resolveTools(normalizedConfig.tools, input, ctx);
      warnOfUnmatchedDisabledTools(blockName, disabledTools, [...resolvedToolBlocks, ...allProviderTools]);
      // Dedupe by object identity first: mixin presets can contribute the
      // SAME tool instance twice (e.g. a tool present in both a skills catalog
      // and a feature-flag preset), which is harmless — it's one tool. Only
      // then reject exact-duplicate NAMES across DISTINCT blocks: the
      // framework-owned loop keys its toolset by name/alias, so two different
      // blocks sharing a `.name` would collapse to one entry and run the wrong
      // tool. Checked here — the earliest point the full resolved set (user +
      // mixin + dynamic tools) is known; generator tools are
      // resolver-driven, so unlike the router's static routes this can't be a
      // pure construction-time check. Sanitization-collisions (`foo.bar` vs
      // `foo/bar`) are NOT rejected — `computeToolAliases` disambiguates those.
      const seenToolRefs = new Set<GeneratorTool>();
      const toolBlocks: GeneratorTool[] = [];
      for (const t of resolvedToolBlocks.filter(isOn)) {
        if (seenToolRefs.has(t)) continue;
        seenToolRefs.add(t);
        toolBlocks.push(t);
      }
      assertUniqueToolNames(toolBlocks.map((t) => t.name), `Generator "${blockName}"`);

      const promptFileBrand = getPromptFileBrand(normalizedConfig.prompt);
      const configMeta: PromptFileConfigMeta = {
        model: modelId,
        intent: promptFileBrand?.frontmatter.intent as string | undefined,
        tools: toolBlocks.map((t) => t.name),
        caching: resolvedCaching,
        maxTokens: normalizedConfig.maxTokens,
        // Read from the resolved config (not frontmatter) so a `temperature`
        // override placed after `...definePromptFile(pf)` wins, matching how
        // `maxTokens` and `prompt` overrides behave. `temperature` is not a
        // typed GeneratorConfig field today; `definePromptFile` spreads it in.
        temperature: (normalizedConfig as { temperature?: number }).temperature,
        providerOptions: resolvedProviderOpts,
      };
      const contextValues = await resolveSlotValues(normalizedConfig.context, input, ctx);

      // Auto-describe: inject tool name+description pairs into context.
      if (autoDescribe) {
        const toolDescription = buildToolDescriptionContext(toolBlocks);
        if (toolDescription !== undefined) {
          contextValues.push(toolDescription);
        }
      }

      const historySlot = normalizeHistorySlot(normalizedConfig.history);
      // A mixin's `history` key narrows every read the slot makes (FIX-1613).
      const mixinHistoryQuery = historySlot === undefined
        ? undefined
        : await resolveMixinHistoryQuery(staticHistoryEntries, dynamicUses, blockItemVisibility, ctx);
      const historyValues = await resolveSlotValues(
        historySlot,
        input,
        mixinHistoryQuery === undefined ? ctx : withHistoryQuery(ctx, mixinHistoryQuery),
      );

      const userBrand = getPromptFileBrand(normalizedConfig.user);
      const {
        messages,
        systemPrefixCount,
        promptText: prompt,
        userValues,
      } = await assembleMessages(
        {
          promptValue: normalizedConfig.prompt as Exclude<typeof normalizedConfig.prompt, PromptFile>,
          promptFileBrand,
          contextValues,
          historyValues,
          resolveUserValues: async (cv) =>
            userBrand?.hasUserBlock && cv !== undefined
              ? [await userBrand.renderUser({ input, ctx, config: cv })].filter(
                  (v): v is string => v != null,
                )
              : resolveSlotValues(normalizedConfig.user as GeneratorSlot | undefined, input, ctx),
          configMeta,
          input,
        },
        ctx,
      );

      // Build prepareStep callback when prompt, context, or tools contain
      // dynamic (function-typed) entries. The AI SDK calls this before each
      // step of the multi-step tool loop, letting us re-resolve dynamic
      // slots so the LLM sees fresh state and the correct active tools.
      const hasDynamicPrompt = typeof normalizedConfig.prompt === "function"
        || (Array.isArray(normalizedConfig.prompt) && normalizedConfig.prompt.some((e) => typeof e === "function"));
      const hasDynamicContext = normalizeSlotEntries(normalizedConfig.context).some(
        (entry) => typeof entry === "function" || objectFormHasNestedFunction(entry)
      );
      const hasDynamicTools = typeof normalizedConfig.tools === "function";

      let prepareStepFn: PrepareStepFn | undefined;
      if (hasDynamicPrompt || hasDynamicContext || hasDynamicTools) {
        // On resume the loop seeds `messages` from the PERSISTED step-0 prelude
        // and starts past step 0, so `prepareStep`'s first slice must use that
        // prelude's persisted prefix length — not the freshly-assembled
        // `systemPrefixCount`, which a dynamic prompt/context could have changed
        // during the approval wait (FIX-814). Falls back to the fresh count on a
        // normal (non-resume) run.
        const replayLog = (ctx as InternalBlockContext)._replayLog;
        const persistedPrefixCount = replayLog !== undefined
          ? readPersistedPreludePrefixCount(
              replayLog.items() as readonly RuntimeItem[],
              `${ctx.request.identity.id}:${ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH}`,
            )
          : undefined;
        // AI SDK 7 carry-forward: a returned `messages` override becomes the
        // input of later steps, so the prefix at the head of `currentMessages`
        // is whatever this callback last returned — not the assembly-time
        // prefix. Track the length of the prefix we last wrote so every step
        // slices off exactly that prefix; slicing by `systemPrefixCount` would
        // leak stale context whenever the fresh prefix length differs.
        let currentPrefixCount = persistedPrefixCount ?? systemPrefixCount;
        prepareStepFn = async ({ stepNumber, messages: currentMessages, steps: _steps }) => {
          if (stepNumber === 0) {
            // Fresh loop (also after a fallback retry re-enters at step 0):
            // the input messages carry the assembly-time prefix.
            currentPrefixCount = systemPrefixCount;
            return undefined;
          }

          // Re-resolve tools when dynamic so we can update activeTools and
          // rebuild tool descriptions to match the current step's tool set.
          let activeTools: string[] | undefined;
          let freshToolDescription: string | undefined;
          if (hasDynamicTools) {
            const freshTools = (await resolveTools(normalizedConfig.tools, input, ctx)).filter(isOn);
            activeTools = freshTools.map((t) => t.name);
            if (autoDescribe) {
              freshToolDescription = buildToolDescriptionContext(freshTools);
            }
          } else if (autoDescribe) {
            freshToolDescription = buildToolDescriptionContext(toolBlocks);
          }

          const freshContext = await resolveSlotValues(normalizedConfig.context, input, ctx);
          if (freshToolDescription !== undefined) {
            freshContext.push(freshToolDescription);
          }

          const { messages: freshSystemPrefix } = await buildSystemPrefix(
            normalizedConfig.prompt as Exclude<typeof normalizedConfig.prompt, PromptFile>,
            promptFileBrand,
            freshContext,
            input,
            ctx,
            configMeta
          );

          // Replace the system prefix with fresh values; keep conversation
          // messages (history, user, accumulated tool calls/results).
          const conversationMessages = currentMessages.slice(currentPrefixCount);
          currentPrefixCount = freshSystemPrefix.length;
          return {
            messages: [...freshSystemPrefix, ...conversationMessages],
            activeTools
          };
        };
      }

      const runTools = normalizedConfig.loop?.runTools !== false;
      const maxSteps = resolveMaxIterations(normalizedConfig);
      if (normalizedConfig.loop?.answerOnLastStep === true && runTools && maxSteps > 1) {
        // The last step answers: no framework tools, after whatever the
        // dynamic-slot rebuild above returns for it.
        const rebuild = prepareStepFn;
        prepareStepFn = async (args) => {
          const prep = await rebuild?.(args);
          return args.stepNumber === maxSteps - 1 ? { ...(prep ?? {}), activeTools: [] } : prep;
        };
      }

      // Visibility: generators without `itemVisibility` produce no auto-emitted
      // items (only block_trace output via graph edges). When set, `agentName`
      // defaults to the block name so collaborating generators can be
      // given a shared name explicitly.
      const itemVisibility = normalizedConfig.itemVisibility;
      const agentName = itemVisibility !== undefined
        ? (normalizedConfig.agentName ?? blockName)
        : undefined;

      // Compile tools for a LEGACY (SDK-owned) model call: with execute
      // wrappers (AI SDK auto-runs them) or without (model suggests calls but
      // doesn't execute them). The framework-owned loops never use these —
      // they build their own executors via `compileOwnedLoopToolset` — so
      // this is computed lazily at the two legacy call sites only, avoiding
      // per-tool `buildToolExecutor` closures on every owned-path generation
      // (the real AI-SDK adapter always takes the owned path). `hasTools`
      // gates on the raw block/provider-tool counts (1:1 with what would be
      // compiled), so streaming/emission decisions are unaffected.
      // Marked once a step comes back, a chunk streams or a tool runs, so an
      // overflow says whether answering again would repeat anything.
      const progress: ModelCallProgress = { pastFirstCall: false, toolErrors: new WeakSet() };
      const compileLegacyTools = (): GeneratorModelTool[] =>
        toolBlocks.length > 0
          ? (runTools
              ? compileToolsWithExecute(toolBlocks, ctx, normalizedConfig.flowTools, blockName, itemVisibility, agentName, progress)
              : compileToolsForModel(toolBlocks))
          : [];

      // Streaming path: text output + model supports streaming (SDK-owned
      // `stream` or the framework-owned per-step `streamStep`). We stream
      // whenever tools are present (so tool `execute` closures fire) or
      // whenever identity is set (so text deltas flow to the client).
      // Identity-less, tool-less generators fall through to non-streaming
      // and skip message emission entirely.
      const hasTools = toolBlocks.length > 0 || resolvedProviderTools.length > 0;
      const canStream = (itemVisibility !== undefined || hasTools)
        && isTextOutputSchema(outputSchema)
        && (model.stream !== undefined || model.streamStep !== undefined);

      // Emit debug capture for devtool inspection before the LLM call. Use
      // the same combined-system-message assembly the model sees so the
      // devtool view matches the real prompt rather than a flat join.
      // `user` and `history` are captured post-`asUserMessage` wrapping so
      // the devtool sees the exact message shapes sent to the model.
      const debugPrompt = messages.slice(0, systemPrefixCount)
        .map((m) => (m && typeof m === "object" && "content" in m
          ? String((m as { content: unknown }).content ?? "")
          : ""))
        .filter((s) => s.length > 0)
        .join("\n\n");
      const debugUserMessages = userValues.map(asUserMessage);
      ctx._runtimeHooks?.onBlockTraceCapture?.(
        {
          phase: "generator",
          data: {
            generator: {
              model: modelId,
              prompt: debugPrompt,
              tools: toolBlocks.map((t) => t.name),
              user: debugUserMessages,
              history: historyValues,
              ...(promptFileBrand
                ? {
                    templateSource: promptFileBrand.rawText,
                    templateFrontmatter: promptFileBrand.frontmatter,
                  }
                : {}),
            },
          },
        },
        ctx
      );

      if (canStream) {
        try {
          // Framework-owned per-step loop when the model is step-capable;
          // legacy SDK-owned multi-step stream otherwise (compatibility path
          // for mocks and third-party adapters without `streamStep`).
          if (model.streamStep !== undefined) {
            return await executeOwnedStreamingGeneration(
              model,
              messages,
              toolBlocks,
              resolvedProviderTools,
              normalizedConfig,
              outputSchema,
              blockName,
              maxSteps,
              runTools,
              ctx,
              itemVisibility,
              agentName,
              progress,
              prepareStepFn,
              resolvedProviderOpts,
              resolvedCaching,
              systemPrefixCount
            );
          }
          return await executeStreamingGeneration(
            model,
            messages,
            compileLegacyTools(),
            resolvedProviderTools,
            normalizedConfig,
            outputSchema,
            blockName,
            maxSteps,
            ctx,
            itemVisibility,
            agentName,
            progress,
            prepareStepFn,
            resolvedProviderOpts,
            resolvedCaching
          );
        } catch (err) {
          surfaceModelCallError(err, ctx, blockName, progress);
        }
      }

      // Prime `_currentModelIdentity` with the requested model id so tools
      // called inside the AI SDK's multi-step loop (before the generate call
      // returns and `resolvedIdentity` is known) still stamp an identity on
      // their `tool_output` items. Refined to the resolved identity below.
      ctx._currentModelIdentity = {
        actual: model.modelId,
      };
      // Non-streaming. Step-capable models run the framework-owned per-step
      // loop (`runOwnedGenerateLoop`); models without `generateStep` run the
      // legacy path — a single call where the model handles the multi-step
      // loop via maxSteps (compatibility path for mocks and third-party
      // adapters). Both produce the same GeneratorModelResult shape, so all
      // downstream handling is shared.
      //
      // A ZodString output ("text" generators, including the z.string() default)
      // can't be a structured-output root: OpenAI and the AI Gateway require the
      // response_format root to be `type: "object"` and reject `type: "string"`.
      // The streaming path above already omits the schema and returns plain text;
      // mirror that here so the non-streaming path builds the same valid request.
      // Object schemas still flow through as structured output. Downstream,
      // resolveGenerationCandidate falls back to result.text, and the block
      // re-validates it against the real (z.string()) outputSchema.
      const generateOutputSchema = isTextOutputSchema(outputSchema) ? undefined : outputSchema;
      let generation: GeneratorModelResult;
      try {
        generation = model.generateStep !== undefined
          ? await runOwnedGenerateLoop({
              model,
              messages,
              toolBlocks,
              providerTools: resolvedProviderTools,
              outputSchema: generateOutputSchema,
              maxTokens: normalizedConfig.maxTokens,
              maxSteps,
              runTools,
              flowTools: normalizedConfig.flowTools,
              blockName,
              ctx,
              itemVisibility,
              agentName,
              prepareStep: prepareStepFn,
              providerOptions: resolvedProviderOpts,
              caching: resolvedCaching,
              timeout: normalizedConfig.timeout,
              systemPrefixCount,
              progress,
            })
          : await (async () => {
              const legacyTools = compileLegacyTools();
              return model.generate({
              messages,
              tools: legacyTools.length > 0 ? legacyTools : undefined,
              providerTools: resolvedProviderTools.length > 0 ? resolvedProviderTools : undefined,
              outputSchema: generateOutputSchema,
              maxTokens: normalizedConfig.maxTokens,
              signal: ctx.signal,
              maxSteps,
              providerOptions: resolvedProviderOpts,
              caching: resolvedCaching,
              timeout: normalizedConfig.timeout,
              prepareStep: prepareStepFn
            });
            })();
      } catch (err) {
        surfaceModelCallError(err, ctx, blockName, progress);
      }

      const candidate = resolveGenerationCandidate(generation);
      const nonStreamingIdentity = generation.resolvedIdentity;
      if (nonStreamingIdentity !== undefined) {
        ctx._currentModelIdentity = nonStreamingIdentity;
      }
      ctx._runtimeHooks?.onGeneratorModelResult?.({
        model: model.modelId,
        usage: generation.usage,
        providerMetadata: generation.providerMetadata,
        identity: nonStreamingIdentity,
        account: generation.account,
        // The owned loop's total is the trace row's: its steps already
        // reached the request's spend ledger. The legacy single call counts here.
        ...(model.generateStep !== undefined ? { countsIn: "trace" as const } : {})
      });

      // Emit source items from provider-native tools (e.g., web search).
      // Only when the generator has a declared identity.
      if (itemVisibility !== undefined && generation.sources !== undefined && generation.sources.length > 0) {
        const sourceIdentity = ctx._blockIdentity;
        const sourceProv = {
          blockName: sourceIdentity?.blockName ?? blockName,
          blockInstanceId: sourceIdentity?.blockInstanceId ?? blockName,
          parentBlockInstanceId: sourceIdentity?.parentBlockInstanceId,
          phase: sourceIdentity?.phase ?? ("main" as const)
        };
        for (const source of generation.sources) {
          const sourceItem = buildSourceItem(source, ctx, sourceProv, itemVisibility, agentName, nonStreamingIdentity);
          await ctx.response.emit({ type: "item.added", item: sourceItem });
          await ctx.response.emit({ type: "item.done", item: sourceItem });
        }
      }

      // FIX-661: emit `tool_call_progress` items for tool calls that happened
      // inside the model's internal multi-step loop. Streaming providers
      // produce these via the chunk stream above; non-streaming providers
      // return them on the generation result and we synthesise the same
      // items here so observability is independent of transport. Mirrors the
      // streaming branch's emission shape (lines 1518-1562).
      //
      // Ordering caveat: on the streaming branch the interleave is
      // `tool_call_progress { in_progress }` → `tool_output` (durable, from
      // `emitToolOutputAround` inside the AI SDK's tool loop) →
      // `tool_call_progress { completed }`. Here the tool runs *during*
      // `model.generate()`, so any `tool_output` items have already been
      // emitted by the time this block runs. Subscribers that key UI state
      // off the `in_progress` transient must tolerate the durable
      // `tool_output` arriving first on non-streaming providers.
      if (itemVisibility !== undefined) {
        const toolIdentity = ctx._blockIdentity;
        const toolProvenance = {
          blockName: toolIdentity?.blockName ?? blockName,
          blockInstanceId: toolIdentity?.blockInstanceId ?? blockName,
          parentBlockInstanceId: toolIdentity?.parentBlockInstanceId,
          phase: toolIdentity?.phase ?? ("main" as const)
        };
        const toolOwnedBy = toolIdentity?.ownedBy;
        const toolTaskId = toolIdentity?.taskId;

        // Prefer per-step pairing when available — preserves call ordering and
        // matches each call to its result. Fall back to top-level toolCalls
        // when steps are absent (custom resolvers, older provider shapes); in
        // that case only `in_progress` items emit (no result to pair).
        const stepCalls = generation.steps?.flatMap((s) => s.toolCalls ?? []) ?? [];
        const stepResults = generation.steps?.flatMap((s) => s.toolResults ?? []) ?? [];
        const sourceCalls = stepCalls.length > 0 ? stepCalls : (generation.toolCalls ?? []);
        const resultByCallId = new Map(stepResults.map((r) => [r.toolCallId, r] as const));

        for (const call of sourceCalls) {
          const inProgressItem = {
            id: `item_toolcall_${call.toolCallId}`,
            type: "tool_call_progress" as const,
            status: "in_progress" as const,
            transient: true,
            requestId: ctx.request.identity.id,
            itemIndex: getEmitterItemCount(ctx.response),
            provenance: toolProvenance,
            ts: Date.now(),
            ownedBy: toolOwnedBy,
            taskId: toolTaskId,
            itemVisibility,
            agentName,
            model: nonStreamingIdentity,
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            argsDelta: JSON.stringify(call.args ?? {})
          };
          await ctx.response.emit({ type: "item.added", item: inProgressItem });
          await ctx.response.emit({ type: "item.done", item: inProgressItem });

          const result = resultByCallId.get(call.toolCallId);
          if (result !== undefined) {
            const completedItem = {
              id: `item_toolresult_${call.toolCallId}`,
              type: "tool_call_progress" as const,
              status: "completed" as const,
              transient: true,
              requestId: ctx.request.identity.id,
              itemIndex: getEmitterItemCount(ctx.response),
              provenance: toolProvenance,
              ts: Date.now(),
              ownedBy: toolOwnedBy,
              taskId: toolTaskId,
              itemVisibility,
              agentName,
              model: nonStreamingIdentity,
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              result: result.result
            };
            await ctx.response.emit({ type: "item.added", item: completedItem });
            await ctx.response.emit({ type: "item.done", item: completedItem });
          }
        }
      }

      if (candidate === undefined) {
        throw new Error(`Generator "${blockName}" did not produce output after ${maxSteps} step(s)`);
      }

      // Build a loop state for the repair policy (iteration 0, post-hoc)
      const state: GeneratorLoopState<TInput> = {
        iteration: 0,
        input,
        model: model.modelId,
        prompt,
        messages,
        toolResults: [],
        lastCandidate: candidate
      };

      const output = await applyRepairPolicy<TInput, TOutput>(
        normalizedConfig, outputSchema, candidate, state, ctx, blockName
      );

      // Emit a completed assistant message when the generator has identity
      // and produced text output. Identity-less generators skip emission —
      // their typed `block_trace` output is the only signal to downstream blocks.
      if (itemVisibility !== undefined && isTextOutputSchema(outputSchema) && typeof output === "string") {
        const itemId = `item_msg_${Date.now()}_${Math.random().toString(16).slice(2)}`;
        const outputIdentity = ctx._blockIdentity;
        const provenance = {
          blockName: outputIdentity?.blockName ?? blockName,
          blockInstanceId: outputIdentity?.blockInstanceId ?? blockName,
          parentBlockInstanceId: outputIdentity?.parentBlockInstanceId,
          phase: outputIdentity?.phase ?? ("main" as const)
        };
        const nsOwnedBy = outputIdentity?.ownedBy;
        const nsTaskId = outputIdentity?.taskId;
        const messageItem = {
          id: itemId,
          type: "message" as const,
          role: "assistant" as const,
          status: "completed" as const,
          transient: false,
          requestId: ctx.request.identity.id,
          itemIndex: getEmitterItemCount(ctx.response),
          provenance,
          ts: Date.now(),
          ownedBy: nsOwnedBy,
          taskId: nsTaskId,
          itemVisibility,
          agentName,
          model: nonStreamingIdentity,
          ...replyFinishReason(generation.finishReason, output),
          content: [{ type: "output_text" as const, text: output }]
        };
        await ctx.response.emit({ type: "item.added", item: messageItem });
        await ctx.response.emit({ type: "item.done", item: messageItem });

        // FIX-480 §3.2: emit `block_trace.output` as a ref to this message
        // instead of an inline copy of the same text. The message's
        // content equals `output` by construction (built from `output`
        // above), so no defensive equality check is needed here. Skip
        // empty strings to keep block_trace.output inline for the trivial case.
        if (output.length > 0) {
          ctx._blockOutputHint = { kind: "ref", sourceItemId: itemId };
        }
      }

      return output;
    }
  });

  return definition;
}

/**
 * Every tool block knowable when the generator is built, for the flow's walk:
 * the authored array, the mixin control tools given as arrays, and the
 * mixin catalog tools given as arrays unless an authored `tools:` fences
 * them out (as the run-time resolver does). A mixin tool given as a
 * function of the context is unknowable here, as an authored function is.
 * Walked so a mixin's tool resolves its hook fills and installs its
 * resources like any child.
 */
function walkedTools(
  authored: unknown,
  controlEntries: readonly unknown[],
  catalogEntries: readonly unknown[]
): GeneratorTool[] | undefined {
  const arrays = (entries: readonly unknown[]) =>
    entries.flatMap((entry) => (Array.isArray(entry) ? (entry as GeneratorTool[]) : []));
  const tools = [
    ...(Array.isArray(authored) ? (authored as GeneratorTool[]) : []),
    ...arrays(controlEntries),
    ...(authored === undefined ? arrays(catalogEntries) : [])
  ];
  return tools.length > 0 || Array.isArray(authored) ? tools : undefined;
}
