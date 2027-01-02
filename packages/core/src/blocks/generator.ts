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
  /** History query entries: see `PresetDef.history`. */
  historyEntries: Array<NonNullable<PresetDef["history"]>>;
  /** Tools turned off: see `PresetDef.disabledTools`. */
  disabledToolEntries: Array<NonNullable<PresetDef["disabledTools"]>>;
  tools: GeneratorTool[];
  /** Fence-exempt controls: see `PresetDef.controlTools`. */
  controlTools: GeneratorTool[];
}

/**
 * Which tool buckets a caller will use. A preset's tools may be a costly function or one with
 * effects, so a bucket the caller would discard is not resolved.
 */
interface DynamicMixinCollect {
  tools: boolean;
  controlTools: boolean;
}

/**
 * Context and tool entries from a mixin's active presets, its nested static uses first (a
 * dependency two mixins share counts once). Tool buckets not named in `collect` come back
 * empty.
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
  // Mixin config is resolved at build time, by mergeMixins. A mixin that declares config but is
  // only known at request time would silently lose what it resolves to, so refuse it.
  const base = getBaseMixin(mixin);
  if (base.__configDef) {
    throw new Error(
      `Mixin "${base.name}" declares open config but was reached through a ` +
      `dynamic uses resolver, which is not supported. Use it on a static uses entry.`
    );
  }

  const { contextEntries, historyEntries, tools, controlTools } = surface;
  for (const { name, preset } of resolveActivePresets(mixin)) {
    // Fills resolve when the flow is built, never per run, so a preset carrying hook fills
    // selected here would run nowhere.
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
    // Controls stay in their own bucket so the generator's fence can tell them apart.
    if (collect.controlTools && preset.controlTools) {
      if (Array.isArray(preset.controlTools)) {
        controlTools.push(...preset.controlTools);
      } else {
        controlTools.push(...(await preset.controlTools(ctx)));
      }
    }
  }
}

/**
 * The query the generator's mixins add to its history reads: every `history` entry, static then
 * dynamic, merged in order, later keys winning. `undefined` when none contributes.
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

/**
 * Whether a tool is on for this run: on only when the block's own `disabledTools` and every
 * mixin's leave it on. `named` holds the names to turn off, for the warning about a name no
 * tool has; a name under `except` needs no warning.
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
 * `ctx` with `session.items.history` reading under `query`, the read's own keys on top. Built
 * by prototype so every other property, getters included, still reads the run's context.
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
 * History slot config:
 *
 * - `true`: session history with defaults
 * - `ItemQuery`: session history with options, such as `{ limit: 8 }`
 * - `GeneratorSlot`: a function or static messages
 */
export type GeneratorHistoryConfig<TInput = unknown, TCtx = BlockContext> =
  | true
  | ItemQuery
  | GeneratorSlot<TInput, TCtx>;

export type GeneratorRepairMode = "auto" | "rescue" | "fail";

export interface GeneratorRepairConfig {
  mode?: GeneratorRepairMode;
  maxAttempts?: number;
  /**
   * When deterministic repair can't recover the model's structured output (for example the
   * right data under the wrong field names), make one model call that reshapes it to the
   * schema. Runs only in `auto` mode, where the run would otherwise throw. On by default, using
   * `intent/utility`; `{ model }` picks another.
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
   * Offer no framework tools on the loop's last step, so a model still looking things up
   * answers in text instead of ending on a tool call. Off by default.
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
 * Wraps an AI SDK provider-defined tool, which the provider runs server-side, for a generator's
 * `providerTools`.
 *
 * @example
 * ```ts
 * generator({
 *   providerTools: [
 *     providerTool('webSearch', anthropic.tools.webSearch_20250305({ maxUses: 3 }))
 *   ],
 * })
 * ```
 */
export function providerTool(name: string, tool: unknown): ProviderTool {
  return { __providerTool: true, tool, name } as const;
}

/** Slot entries that are not functions. */
export type GeneratorSlotStatic =
  | string
  | ContextObject
  | Array<ContextObject>
  | Array<GeneratorSlotStatic>;

/** User-slot function that receives the block's own input type, so no cast is needed. */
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
  // Above the derived state and resource params so their defaults can intersect mixin
  // contributions.
  TUses extends readonly UsesEntry[] = readonly [],
  // Each schema's type intersected with the mixins'; the block's own is on the left so its
  // property declaration wins.
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferMixinSessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferMixinSequencerState<TUses>>,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferMixinResources<TUses>>,
  TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
  TMixinFns extends Record<string, Record<string, (...args: any[]) => any>> = InferMixinFns<TUses>,
  // This generator's own state and its immediate parent's.
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TParentStateSchema extends ZodTypeAny | undefined = undefined,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferMixinOwnState<TUses>>,
  TParentState extends object = InferStateFromSchema<TParentStateSchema>,
  // The config this block requires of its flow. Last, so positional usages stay valid.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
  // The context threaded into all callbacks.
  TCtx = BlockContext<
    TRequestState, TSessionState, TUserState, TOrgState,
    TResources, TSequencerState, unknown, TMergedTargetSchemas,
    TMixinFns, TSelfState, TParentState, TFlowConfig
  >,
> extends Omit<
  BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>,
  "execute" | "stateSchema" | "flowConfigSchema"
> {
  /**
   * The config this block requires of whatever flow installs it. Types `ctx.flow.config`, and
   * the flow refuses when its config does not satisfy it. See
   * {@link BlockConfig.flowConfigSchema}.
   */
  flowConfigSchema?: TFlowConfigSchema;

  requestStateSchema?: TRequestStateSchema;
  sessionStateSchema?: TSessionStateSchema;
  userStateSchema?: TUserStateSchema;
  orgStateSchema?: TOrgStateSchema;
  sequencerStateSchema?: TSequencerStateSchema;
  /**
   * This generator's own request-scoped state, read as `ctx.self` in its callbacks. It can
   * accumulate across the tool loop.
   */
  stateSchema?: TStateSchema;
  /** Expected shape of the immediate parent's own state. */
  parentStateSchema?: TParentStateSchema;
  /** Flat resource declaration. See `HandlerConfig.resources`. */
  resources?: TResourceDefs;
  connectInput?: ConnectorFn<unknown, TInput>;
  targetStateSchemas?: TTargetSchemas;
  /**
   * Mixins to install: their resources, state schemas, targets and active presets merge into
   * this block.
   */
  uses?: TUses;
  /**
   * Who sees the conversational items this generator emits. There is no inferred default.
   *
   * - `{ client: true, history: true }`: a user-facing agent.
   * - `{ client: true, history: false }`: observable work, such as a sub-agent.
   * - `{ client: false, history: true }`: private or injected context.
   * - `{ client: false, history: false }`: trace, devtool only.
   * - unset: no message, reasoning, tool-call progress or source items are emitted; a tool call
   *   still records its `tool_output`. Only the generator's typed output reaches other blocks.
   */
  itemVisibility?: ItemVisibility;
  /**
   * Name of the producing agent, stamped on the items this generator emits. Generators that
   * share a name act as one logical agent. Defaults to the block's `name` when `itemVisibility`
   * is set.
   */
  agentName?: string;
  /**
   * The model. Optional when a mixin in `uses` contributes one; the block's own wins.
   * Construction throws when neither names one.
   */
  model?: ResolvableModel<NoInfer<TInput>, TCtx>;
  /**
   * An inline string, a resolver function, an array of those, a prompt file's slot
   * (`pf.prompt`), or a whole {@link PromptFile}. A whole file also fills `name`,
   * `description`, `user`, `caching`, `maxTokens` and `temperature`; a field set here wins.
   */
  prompt: PromptSlot<NoInfer<TInput>, TCtx> | PromptFile;
  context?: GeneratorSlot<NoInfer<TInput>, TCtx>;
  history?: GeneratorHistoryConfig<NoInfer<TInput>, TCtx>;
  /** A function over the block's input, or any non-function slot entry. */
  user?: TypedUserSlotFn<TInput, TCtx> | GeneratorSlotStatic | Array<GeneratorSlotStatic>;
  tools?: GeneratorTool[] | ((input: NoInfer<TInput>, ctx: TCtx) => MaybePromise<GeneratorTool[]>);
  /**
   * Tools to turn off for this run: their names, or `{ except: names }` to turn off every tool
   * but those. Applied last, over everything the model would be offered: `tools`, mixin tools
   * and controls, `providerTools` and `search` (named `web_search`, or `google_search` on
   * Google). A mixin can carry one too; a tool stays on only when every one leaves it on.
   *
   * Read once, when the run starts. A name to turn off that matches no tool logs a warning; one
   * under `except` does not. To let the person choose per session, keep the list in session state:
   * `disabledTools: (_input, ctx) => ctx.session.state.disabledTools ?? []`.
   */
  disabledTools?: (input: NoInfer<TInput>, ctx: TCtx) => DisabledTools;
  /**
   * Provider-native web search: `true` for defaults, or options mapped to the search tool of
   * whichever provider the resolved model has.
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
   * Prompt caching. Defaults to `{ enabled: true, breakpoints: 'auto', ttl: '5m' }`. `auto`
   * places a cache breakpoint after the system prefix on Anthropic and OpenRouter when the
   * prefix is large enough, and turns on the Vercel AI Gateway's own marking. OpenAI, Google
   * and DeepSeek cache implicitly and are left alone. `{ breakpoints: 'manual' }` leaves
   * `cacheControl` placement to your provider options.
   */
  caching?: ResolvableCachingConfig<TInput, TCtx>;
  /**
   * Limits on each model call, in milliseconds: silence before its first output
   * (`firstChunkMs`), between outputs (`chunkMs`), and before an unstreamed call returns
   * (`stepMs`). Each defaults to 4 minutes; `false` sets none.
   *
   * A call that passes a limit fails with an error naming it. A fallback list (`model: ["a",
   * "b"]`) moves to the next model if nothing had been sent yet. Past 5 minutes the provider
   * also needs its own `fetch`, because Node's default one drops a silent call there.
   */
  timeout?: GeneratorModelTimeout | false;
  /** Put tool names and descriptions in the system context (default true). */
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
 * The generator's model for this run, its calls reading the person's files through
 * `withPreparedMessages`, whichever way the model was named.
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
 * What a model string's provider reads as files. `providerOf` classifies against the app's
 * maps; `extractProviderName` is the guess when the hook is absent. A fallback group ignores
 * this and prepares each candidate for its own provider.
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

  // selectModel may also name a preferred provider for this call.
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
 * Turns the history shorthand (`true` or `ItemQuery`) into a slot function; other entries pass
 * through.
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

/**
 * Refuse a resolved tool whose `flowConfigSchema` the running copy's config does not satisfy.
 * Creating a flow copy checks only a static `tools` array: a function-valued slot resolves per
 * call, so its blocks are checked here, before the model is offered them.
 */
function assertToolsSatisfyFlowConfig(blocks: readonly GeneratorTool[], ctx: BlockContext): void {
  const requirements: FlowConfigRequirement[] = [];
  // The whole graph under each tool, deduped by schema, as `collectRequiredFlowConfig` does.
  const seen = new Set<ZodTypeAny>();
  for (const block of walkBlockGraph(blocks as readonly BlockDefinition[])) {
    const schema = (block.config as { flowConfigSchema?: ZodTypeAny } | undefined)?.flowConfigSchema;
    if (schema === undefined || seen.has(schema)) continue;
    seen.add(schema);
    requirements.push({ blockName: block.name, schema });
  }
  if (requirements.length === 0) return;

  // A hand-built context may carry no flow; an unconfigured flow has an empty config.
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
 * Put a tool's `inputSchema` in a form the AI SDK's `asSchema()` accepts. Zod and AI SDK
 * schemas pass through. Raw JSON Schema is wrapped with `jsonSchema()`, or `asSchema()` would
 * take it for a lazy schema and crash with "schema is not a function".
 */
function normalizeToolSchema(inputSchema: unknown): unknown {
  if (inputSchema == null) return inputSchema;
  if (typeof inputSchema !== "object") return inputSchema;
  if ("~standard" in inputSchema) return inputSchema;
  // Already an AI SDK schema, from any compatible version.
  if (AI_SDK_SCHEMA_SYMBOL in inputSchema) return inputSchema;
  return jsonSchema(inputSchema as any);
}

/**
 * Compile tools without `execute`, for `runTools: false`: the model suggests calls and nothing
 * runs them.
 */
function compileToolsForModel(tools: GeneratorTool[]): GeneratorModelTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: normalizeToolSchema(tool.inputSchema) as GeneratorModelTool["parameters"]
  }));
}

/**
 * Compile tools with `execute` wrappers from `buildToolExecutor`, which the AI SDK runs in its
 * own multi-step loop.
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
 * List the tools that have descriptions, for the system context. Names are sanitized
 * (`sanitizeToolName`) to match the ones the model must call, such as `tf_memory_recall` for
 * `tf.memory/recall`.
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
 * Log the candidate that failed schema validation, truncated to
 * `UNPARSEABLE_CANDIDATE_MAX_CHARS`. The full payload is on the request's block_trace item.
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
      // Fix malformed JSON of the right shape: trailing commas, unclosed braces, code fences,
      // trailing prose. Falls through to the raw string when that fails.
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
      // Deterministic repair is exhausted, so try one model call, which can fix renamed keys or
      // wrong nesting. Gated on `auto` explicitly so a new mode can't enable it by accident.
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

/**
 * Ask a model to rewrite a candidate that failed schema validation so that it conforms. Returns
 * the re-parsed value, or `undefined` when that produced nothing usable. Abort-like errors
 * propagate; any other failure is swallowed.
 *
 * Requests plain JSON text, with no `outputSchema`, so it can't re-enter the structured-output
 * failure path. `input` is passed for a `coerce.model` resolver that reads it.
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
      // An aborted request stops the repair call too.
      signal: ctx.signal,
    });

    // A separate model call, so its usage is reported like the primary one's.
    ctx._runtimeHooks?.onGeneratorModelResult?.({
      model: model.modelId,
      usage: result.usage,
      providerMetadata: result.providerMetadata,
      identity: result.resolvedIdentity,
      account: result.account,
    });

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

/** Builds the SourceItem for a model's citation. */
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
 * Rewrites a rejected model call into a legible failure, and rethrows. When the run was
 * cancelled, the message is the root cause instead of the AI Gateway's wrapped "Invalid error
 * response format", and the log is one line. Other errors keep their own message.
 */
function surfaceModelCallError(err: unknown, ctx: BlockContext, blockName: string, progress: ModelCallProgress): never {
  if (isAbortLike(err) && ctx.signal?.aborted) {
    const root = rootCause(err);
    const message = errorText(root);
    // eslint-disable-next-line no-console
    console.warn(`[generator] "${blockName}" model call aborted: ${message}`);
    throw new Error(message, { cause: err });
  }
  // Raise a prompt past the model's window as its own class, so a flow can rescue it, and say
  // whether the first model call had got through. An overflow a nested generator raised inside
  // a tool is past it. Any other error a tool threw is the tool's, whatever it says.
  const firstModelCall = !progress.pastFirstCall;
  if (err instanceof ContextLengthError) {
    throw err.firstModelCall === firstModelCall ? err : new ContextLengthError(err.message, { cause: err, firstModelCall });
  }
  if (progress.toolErrors?.has(err as object) === true) throw err;
  throw contextLengthErrorFrom(err, { firstModelCall }) ?? err;
}

/**
 * Whether a run has got past its first model call: a step came back, a chunk streamed or a tool
 * ran. Answering again after that would repeat something. `toolErrors` holds what its tools
 * threw on the SDK-owned loop, where a tool's error can come out of the model call.
 */
type ModelCallProgress = { pastFirstCall: boolean; toolErrors?: WeakSet<object> };

// ---------------------------------------------------------------------------
// Framework-owned step loop
//
// Used when the resolved model implements `generateStep` / `streamStep`: one model call per
// step, with FSD running the tools between steps through `buildToolExecutor`. Models without
// the step methods (test mocks, third-party adapters) take the SDK-owned multi-step path,
// through the same tool executors.
// ---------------------------------------------------------------------------

/** Per-tool state for the owned loop. */
interface OwnedLoopToolEntry {
  block: GeneratorTool;
  /** Disambiguated model-facing alias (see `computeToolAliases`). */
  alias: string;
  /**
   * Tool as passed to each step call: renamed to `alias`, with no execute, since the model must
   * never run a framework tool.
   */
  modelTool: GeneratorModelTool;
  execute: (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => Promise<ToolResult>;
}

interface OwnedLoopToolset {
  entries: OwnedLoopToolEntry[];
  byName: Map<string, OwnedLoopToolEntry>;
  byAlias: Map<string, OwnedLoopToolEntry>;
  /**
   * Carried for items emitted outside a tool's `execute`, such as a resume's denial
   * `tool_output`, which must not be more visible than an ordinary tool output.
   */
  itemVisibility: ItemVisibility | undefined;
  agentName: string | undefined;
}

/**
 * Compiles the owned loop's toolset. Tools are renamed to their disambiguated alias up front,
 * so names stay stable across steps: re-sanitizing inter-step messages would drop
 * `ensureUniqueAlias` suffixes and mix up colliding names.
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
          // Recorded on `tool_output`, where a resume reads back the alias and the mapped
          // output.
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

/** Maps a model-reported tool name, usually the alias, back to the framework block name. */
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

/**
 * Count one finished step in the request's spend ledger as it ends, so a run that later
 * suspends or fails keeps it. The trace row still gets one aggregate report, marked so the
 * ledger doesn't count it again.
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

/** Sums per-step usage into the run's aggregate, as the SDK does across its own steps. */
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

/**
 * One settled tool call within a step. `call.toolName` is the framework block name; `entry` is
 * absent when the model called an unknown tool.
 */
interface SettledToolCall extends Partial<ToolResult> {
  call: GeneratorModelToolCall;
  entry?: OwnedLoopToolEntry;
  ok: boolean;
  error?: Error;
}

/**
 * Splits a step's tool calls into the ones FSD must run and the ones the provider already ran
 * inside the model call, whose results are in the raw response. The latter also don't keep the
 * loop going. Any other call that resolves to no tool stays in `frameworkCalls`, so the model
 * is told.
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

/**
 * Executes a step's tool calls concurrently and settles all of them before deciding anything.
 * Ordinary tool errors become failed results the model reads.
 *
 * If any sibling suspended, the first suspension in call order is rethrown, once every sibling
 * has recorded its `tool_output`. The other suspensions are not shown to the model; they
 * re-enter their own gate on a later resume.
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
      // A tool that doesn't exist, or that `prepareStep.activeTools` turned off for this step,
      // is reported to the model and not run.
      const inactive =
        entry !== undefined &&
        activeToolNames !== undefined &&
        !activeToolNames.includes(entry.block.name);
      if (entry === undefined || inactive) {
        // Keep `entry` for an inactive tool: its result must reply under the disambiguated
        // alias the model called, and re-sanitizing `call.toolName` would drop an
        // `ensureUniqueAlias` suffix. An unknown tool has no alias; its `call.toolName` is the
        // model's own name.
        return {
          call,
          ...(entry !== undefined ? { entry } : {}),
          ok: false,
          error: new Error(`Model called unknown tool "${call.toolName}"`),
        };
      }
      try {
        // The step number keeps a call id the provider reuses across steps from colliding.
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

  // A mapper that threw is the framework's failure, so fail the run. Checked before any gate:
  // the failure is already recorded, so a sibling's approval could only lead to a resume that
  // fails on it.
  for (const s of settled) {
    if (!s.ok && s.error instanceof ToolModelOutputMapError) {
      throw s.error;
    }
  }
  // Surface exactly one gate, after all siblings have settled.
  for (const s of settled) {
    if (!s.ok && s.error instanceof SuspensionError) {
      throw s.error;
    }
  }
  return settled;
}

/**
 * Builds the messages appended after a tool-calling step: the assistant turn, then tool results
 * the SDK produced, then one result per settled framework call in call order.
 *
 * The assistant turn is the step's raw `responseMessages` when present, because they carry
 * reasoning parts and provider payloads (Anthropic thinking signatures must round-trip) that
 * the normalized fields cannot. Without them, one message is built from the step's text and
 * tool-call parts. Hosted provider results arrive inside the raw assistant message.
 */
function buildOwnedStepMessages(
  step: { text?: string; responseMessages?: unknown[] } | undefined,
  settled: SettledToolCall[]
): unknown[] {
  const aliasFor = (s: SettledToolCall): string =>
    s.entry?.alias ?? sanitizeToolName(s.call.toolName);

  // One result per call: providers refuse a request with two. The SDK writes a result for a
  // framework call whose input fails the tool's schema, and FSD builds its own below, so the
  // raw one is dropped. A call FSD knows no tool for (a `providerTools` entry with its own
  // `execute`) keeps the SDK's result, and FSD's "unknown tool" result is skipped.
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

/**
 * Emits the replay-only `generator_step` artifact for a tool-calling step, before its tools are
 * dispatched. It is the only durable record of the step's assistant turn, so a resume can
 * rebuild it, or recover a crash before any `tool_output`. Step 0 also carries the compiled
 * `prelude`, so a resume reads the original prompt instead of re-resolving slots whose state
 * may have changed.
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

/**
 * Settles the suspending step's tool calls on resume and builds that step's messages:
 * - `completed`: inject the persisted output. Neither the tool nor its mapper runs again.
 * - `failed`: surface the recorded error.
 * - `pending`, `losing`, `missing`: re-enter the tool, whose `ctx.suspend()` returns the
 *   answer. A reject is caught here and recorded as a `completed` denial `tool_output`, so a
 *   later resume sees it resolved. A gate still unanswered suspends again.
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
      output = toolResultOutputForModel(c.output, c.mappedText);
    } else if (c.kind === "failed") {
      output = { type: "error-text", value: failedToolResultText(c.toolName, c.errorMessage ?? "unknown error") };
    } else {
      if (entry === undefined) {
        output = { type: "error-text", value: `Model called unknown tool "${c.toolName}"` };
      } else {
        // A mapper that throws is not the tool's failure: it propagates, as in the live loop.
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
            // Recorded as completed so later cycles treat it as resolved. An expired approval
            // was never answered, so the model is told it is no longer valid, not that a person
            // said no.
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
                // Without a step number this denial would match any step, and could satisfy a
                // later gate that reuses the call id.
                stepNumber: resumeStep.stepNumber,
                // Keep the denial no more visible than the generator's other tool outputs.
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
            // Still pending, or timed out: suspend again or fail the run.
            throw err;
          } else if (ctx.signal?.aborted === true && isAbortLike(err)) {
            // The request was cancelled while the tool ran, which stops the run. As a failed
            // call, the step's later tools would run and the model would be asked again.
            throw err;
          } else {
            // An ordinary tool error after the gate is a failed call, as in the live loop. The
            // executor already recorded it as a failed `tool_output`, so a later resume replays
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

/** Stops the owned loop between steps once the request is aborted. */
function throwIfAborted(ctx: BlockContext): void {
  if (ctx.signal?.aborted === true) {
    const reason = (ctx.signal as { reason?: unknown }).reason;
    if (reason instanceof Error) throw reason;
    const err = new Error("This operation was aborted");
    err.name = "AbortError";
    throw err;
  }
}

/**
 * Applies `prepareStep`'s result for both owned loops: replaced messages carry forward,
 * `activeTools` filters by framework name, and `modelId` applies to this step only.
 */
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
      // A returned override becomes the input of later steps, as in AI SDK 7.
      messages = prep.messages as unknown[];
    }
    if (prep?.activeTools !== undefined) {
      activeToolNames = prep.activeTools;
    }
    if (prep?.modelId !== undefined) {
      // An override model must support this loop's step method, or it is skipped with a
      // warning. Re-resolved by id alone: the block's `preferProvider` does not apply, as in
      // the AI SDK adapter's bridge.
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

/** The model-facing tools for a step call, filtered by active framework names when set. */
function activeStepTools(
  toolset: OwnedLoopToolset,
  activeToolNames: string[] | undefined
): GeneratorModelTool[] | undefined {
  const entries = activeToolNames === undefined
    ? toolset.entries
    : toolset.entries.filter((e) => activeToolNames.includes(e.block.name));
  return entries.length > 0 ? entries.map((e) => e.modelTool) : undefined;
}

/**
 * Resumes an owned loop from the durable log: rebuilds the recorded conversation, settles the
 * suspending step's tool calls, and returns the step number to continue from. Returns
 * `undefined` when there is nothing to resume (no recorded steps, or no pending gate under this
 * generator). `onMessages` receives the rebuilt conversation; `onStep` each rebuilt step's
 * metadata, for `prepareStep` and `stopWhen`.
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

  // The persisted step-0 prelude is the prompt; dynamic slots are not re-resolved.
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
 * The framework-owned non-streaming step loop. Returns a `GeneratorModelResult` shaped like the
 * SDK-owned path's: the final step's structured output and tool calls, aggregate usage,
 * per-step `steps`, and sources from every step.
 *
 * A text turn's `text` joins every step's text as the streaming loop does, so a turn reads the
 * same streamed or not. A structured turn keeps only the final step's text, so chatter before a
 * tool call can't corrupt a JSON answer. On resume, text starts at the resumed step.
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
  /**
   * Leading system-prefix length of the initial `messages`, persisted on step 0 so a resume can
   * slice the prelude.
   */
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

  // If a suspension under one of this loop's tools is pending, rebuild from the durable log and
  // continue from the next step, instead of calling the model again.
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
      onProviderToolStart: ctx._runtimeHooks?.onProviderToolStart,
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
      // Tools run after this step attribute their `tool_output` to the model that issued the
      // calls.
      identity = step.resolvedIdentity;
      ctx._currentModelIdentity = identity;
    }
    usage = addGeneratorUsage(usage, step.usage);
    reportStepSpend(ctx, prep.stepModel, step.usage, step.providerMetadata, step.resolvedIdentity, step.account);
    if (step.sources !== undefined) {
      sources.push(...step.sources);
    }

    const calls = remapStepToolCalls(step.toolCalls, toolset) ?? [];
    const { frameworkCalls } = partitionStepCalls(calls);

    // With `runTools: false` the calls are surfaced and the loop ends, since looping would
    // leave tool calls without results. Otherwise stop only when there are no framework calls
    // and the step is terminal. A provider-only step that finished on "tool-calls" has a
    // deferred result, so its turn is appended and the loop continues, up to maxSteps.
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

    // Recorded before any tool is dispatched, so a crash or a resume never needs to call the
    // model again for this step.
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
 * Creates the emission state shared by the SDK-owned stream and the owned per-step stream. One
 * instance spans the whole run: text from every step accumulates into one assistant message.
 * Also seeds `ctx._currentModelIdentity`, so tools called on the first turn stamp an identity
 * on their `tool_output`.
 */
function createStreamEmissionState(
  model: GeneratorModel,
  ctx: BlockContext,
  blockName: string,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
) {
  const identity = ctx._blockIdentity;
  // The requested model id, refined as chunks report the resolved one.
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
    // Emitted lazily so reasoning and message items keep the stream's order.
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
 * A `step_reset`: the step's model call starts again, so what it streamed is taken back.
 * Message text and open reasoning go back to their length at the step's start, re-placed with
 * `content.added`, which every reader treats as a replacement. Reasoning already closed stays
 * closed. Held citations are dropped.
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
 * Processes one stream chunk: emits message, reasoning, tool_call_progress and source items and
 * updates the emission state. Shared by both streams, so their output is identical.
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
 * The `finishReason` a reply's message carries: the last step's, when it is `length` or
 * `content-filter` and the reply has text. Absent on a normal reply.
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
 * Close the streamed reasoning item. Later reasoning opens a new one: a closed item never takes
 * more deltas.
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

/**
 * Finalization shared by both streaming paths: closes reasoning, completes the message,
 * validates the text against the output schema, and sets the ref-output hint. Returns the
 * parsed output; the caller reports usage.
 */
async function finalizeStreamedMessage(
  s: StreamEmissionState,
  ctx: BlockContext,
  outputSchema: ZodTypeAny,
  blockName: string,
): Promise<unknown> {
  const { emit, itemVisibility, agentName, provenance, ownedBy, taskId } = s;
  // With no text deltas, still emit a message so consumers see a completed assistant turn.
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

  const parsed = parseOutputWithSchema<unknown>(outputSchema, s.accumulated, blockName, "stream");
  if (!parsed.success) {
    logUnparseableCandidate(blockName, s.accumulated, parsed.error, 'stream');
    throw parsed.error;
  }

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

  // When the output is exactly the streamed text, the trace points at the message instead of
  // repeating it. A schema transform can make them differ, and then the value stays inline, as
  // an empty string does.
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

/**
 * Streams one SDK-owned model call, in which the AI SDK runs the tools. Without `itemVisibility`
 * the model still streams, so tools run and record their output and the schema is checked, but the
 * model's own items are not emitted.
 */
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

  for await (const chunk of model.stream!({
    messages,
    tools: compiledTools.length > 0 ? compiledTools : undefined,
    providerTools: providerTools.length > 0 ? providerTools : undefined,
    onProviderToolStart: ctx._runtimeHooks?.onProviderToolStart,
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

/**
 * Remaps a chunk's tool names from their aliases back to framework block names. Returns the
 * original chunk when nothing changes.
 */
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
 * The framework-owned streaming step loop: `runOwnedGenerateLoop`, with each step streamed
 * through `streamStep` and the chunk handler shared with the SDK-owned stream.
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

  // See `applyGeneratorResume`. Rebuilt turns seed the conversation but are not streamed to the
  // client again.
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

    // Read below as this step's own `finish`, not a previous step's.
    s.finalResult = undefined;
    // A step that writes text after earlier text opens with a paragraph break; a tool-only step
    // adds none.
    s.paragraphBreak = s.accumulated.length > 0;
    markStepStart(s);
    try {
      for await (const raw of prep.stepModel.streamStep!({
        messages,
        tools: activeStepTools(toolset, activeToolNames),
        providerTools: providerTools.length > 0 ? providerTools : undefined,
        onProviderToolStart: ctx._runtimeHooks?.onProviderToolStart,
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

    // Widened because the handler mutates `s.finalResult` in the loop, which TS's narrowing
    // misses.
    const stepFinal = (s as { finalResult: GeneratorModelResult | undefined }).finalResult;
    lastFinish = stepFinal;
    usage = addGeneratorUsage(usage, stepFinal?.usage);
    reportStepSpend(ctx, prep.stepModel, stepFinal?.usage, stepFinal?.providerMetadata, s.resolvedIdentity, s.account);

    const calls = stepFinal?.toolCalls ?? [];
    // The same stop rule as `runOwnedGenerateLoop`.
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

    // Recorded before dispatch, as in `runOwnedGenerateLoop`.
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

    // Completed tool_call_progress items, through the handler for `tool_result` chunks.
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

  // One aggregate report for the trace row. Each step already reached the spend ledger.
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
  // The config this block requires of its flow.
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

  // A z.record or non-literal union in a declared output schema fails OpenAI strict mode at the
  // first live call with an opaque error. Throw at definition instead, naming the node.
  if (config.outputSchema !== undefined) {
    assertStrictCompatible(config.outputSchema as ZodTypeAny, `Generator "${String(config.name)}"`);
  }

  const outputSchema = (config.outputSchema ?? z.string()) as ZodTypeAny;
  const normalizedConfig: GeneratorConfig<TInputSchema, TOutputSchema, TInput, TOutput> = {
    ...config,
    outputSchema: outputSchema as TOutputSchema
  } as GeneratorConfig<TInputSchema, TOutputSchema, TInput, TOutput>;

  // A whole PromptFile passed as `prompt` expands into the fields `definePromptFile` produces.
  // Fields the author set win.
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

  // Merge static and dynamic mixin contributions into the context and tools slots.

  const staticContextEntries = mergedSurface?.contextEntries ?? [];
  const staticToolEntries = mergedSurface?.toolEntries ?? [];
  const staticControlToolEntries = mergedSurface?.controlToolEntries ?? [];
  const staticHistoryEntries = mergedSurface?.historyEntries ?? [];
  const hasStaticContext = staticContextEntries.length > 0;
  const hasStaticTools = staticToolEntries.length > 0;
  const hasStaticControlTools = staticControlToolEntries.length > 0;
  const hasDynamic = dynamicUses.length > 0;

  // Model, providerOptions, caching: the block's own wins, then the last mixin's.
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

  // Own state: `resolveMixins` already merged the mixins' with the generator's.
  (normalizedConfig as { stateSchema?: unknown }).stateSchema = effectiveStateSchema;

  // Context: static and dynamic entries follow the user's own.
  if (hasStaticContext || hasDynamic) {
    const userContext = normalizedConfig.context;
    const userArr = userContext === undefined
      ? []
      : Array.isArray(userContext)
        ? userContext
        : [userContext];

    const additions: unknown[] = [...staticContextEntries];

    // One entry resolves every dynamic mixin. It returns an array, so the aggregator can fold
    // object entries into shared XML tags.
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

  // Captured before `tools` can become a resolver below; the definition-time walk reads it off
  // `staticTools`.
  const authoredTools = normalizedConfig.tools;

  // Tools: one async resolver over the user's, the static mixins' and the dynamic mixins'.
  if (hasStaticTools || hasStaticControlTools || hasDynamic) {
    const userTools = normalizedConfig.tools;
    // Declaring `tools:` at all, even `[]`, fences out mixin catalog tools. Omitting it does
    // not, and is how a tool-bearing mixin reaches a block that never mentions tools. Both give
    // an empty `base` below, so they are told apart here.
    const declaresTools = userTools !== undefined;

    (normalizedConfig as any).tools = async (input: unknown, ctx: BlockContext) => {
      const base: GeneratorTool[] = userTools
        ? Array.isArray(userTools) ? userTools : await (userTools as any)(input, ctx)
        : [];

      // Mixin control tools are never fenced: they are usually built inside the mixin and not
      // exported, so a `tools:` list has no way to name them. See `PresetDef.controlTools`.
      const staticControlTools: GeneratorTool[] = hasStaticControlTools
        ? (await Promise.all(
            staticControlToolEntries.map((f) => Array.isArray(f) ? f : f(ctx))
          )).flat()
        : [];

      // Mixin catalog tools are dropped when the block declared `tools:`. One the block also
      // named arrives through `base` already, and a different tool of the same name would throw
      // in `assertUniqueToolNames`.
      const staticTools: GeneratorTool[] = (!declaresTools && hasStaticTools)
        ? (await Promise.all(
            staticToolEntries.map((f) => Array.isArray(f) ? f : f(ctx))
          )).flat()
        : [];

      // Dynamic mixin tools: controls always, catalog tools only without a fence.
      const dynTools: GeneratorTool[] = [];
      const dynControlTools: GeneratorTool[] = [];
      if (hasDynamic) {
        for (const resolver of dynamicUses) {
          for (const mixin of resolver(ctx)) {
            if (!mixinMatchesAgent(mixin, blockItemVisibility)) continue;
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
    // A generator has no child blocks, so its own declarations are all of them.
    ownDeclaredResources: declaredResources,
    resolvedMixins,
    staticTools: walkedTools(authoredTools, staticControlToolEntries, staticToolEntries),
    execute: async (input: TInput, ctx, self) => {
      // The running definition's name: a `.as()` copy shares this closure, so
      // `normalizedConfig.name` would be the original's.
      const blockName = self.name;
      // Construction throws when neither the block nor a mixin gave a model.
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
      const resolvedProviderTools = allProviderTools.filter(isOn);

      const autoDescribe = normalizedConfig.describeTools !== false;
      const resolvedToolBlocks = await resolveTools(normalizedConfig.tools, input, ctx);
      warnOfUnmatchedDisabledTools(blockName, disabledTools, [...resolvedToolBlocks, ...allProviderTools]);
      // Two presets can contribute the same tool instance, which is one tool. Two different
      // blocks with the same name are refused, because the owned loop keys its toolset by name
      // and would run the wrong one. Checked here because the full set is not known earlier.
      // Names that collide only once sanitized (`foo.bar`, `foo/bar`) are fine:
      // `computeToolAliases` separates them.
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
        // `definePromptFile` spreads in `temperature`, which is not a typed GeneratorConfig
        // field. Read from the config so an override after the spread wins.
        temperature: (normalizedConfig as { temperature?: number }).temperature,
        providerOptions: resolvedProviderOpts,
      };
      const contextValues = await resolveSlotValues(normalizedConfig.context, input, ctx);

      if (autoDescribe) {
        const toolDescription = buildToolDescriptionContext(toolBlocks);
        if (toolDescription !== undefined) {
          contextValues.push(toolDescription);
        }
      }

      const historySlot = normalizeHistorySlot(normalizedConfig.history);
      // A mixin's `history` key narrows every read the slot makes.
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

      // Dynamic prompt, context or tools are re-resolved before each step of the tool loop, so
      // the model sees fresh state and the right active tools.
      const hasDynamicPrompt = typeof normalizedConfig.prompt === "function"
        || (Array.isArray(normalizedConfig.prompt) && normalizedConfig.prompt.some((e) => typeof e === "function"));
      const hasDynamicContext = normalizeSlotEntries(normalizedConfig.context).some(
        (entry) => typeof entry === "function" || objectFormHasNestedFunction(entry)
      );
      const hasDynamicTools = typeof normalizedConfig.tools === "function";

      let prepareStepFn: PrepareStepFn | undefined;
      if (hasDynamicPrompt || hasDynamicContext || hasDynamicTools) {
        // On resume the loop starts from the persisted step-0 prelude, so the first slice must
        // use that prelude's prefix length: a dynamic prompt may have changed during the wait.
        const replayLog = (ctx as InternalBlockContext)._replayLog;
        const persistedPrefixCount = replayLog !== undefined
          ? readPersistedPreludePrefixCount(
              replayLog.items() as readonly RuntimeItem[],
              `${ctx.request.identity.id}:${ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH}`,
            )
          : undefined;
        // A returned `messages` override is the input of later steps, so the head of
        // `currentMessages` is whatever this callback last wrote. Slicing by any other length
        // would leak stale context.
        let currentPrefixCount = persistedPrefixCount ?? systemPrefixCount;
        prepareStepFn = async ({ stepNumber, messages: currentMessages, steps: _steps }) => {
          if (stepNumber === 0) {
            // A fresh loop, or a fallback retry re-entering at step 0.
            currentPrefixCount = systemPrefixCount;
            return undefined;
          }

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

          // Replace the system prefix; keep the conversation.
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

      // Without `itemVisibility` the model's own items are not emitted. `agentName` defaults to the
      // block name.
      const itemVisibility = normalizedConfig.itemVisibility;
      const agentName = itemVisibility !== undefined
        ? (normalizedConfig.agentName ?? blockName)
        : undefined;

      // Tools for an SDK-owned model call, built only when that path runs: the owned loops
      // build their own executors with `compileOwnedLoopToolset`. `progress` is marked once a
      // step comes back, a chunk streams or a tool runs.
      const progress: ModelCallProgress = { pastFirstCall: false, toolErrors: new WeakSet() };
      const compileLegacyTools = (): GeneratorModelTool[] =>
        toolBlocks.length > 0
          ? (runTools
              ? compileToolsWithExecute(toolBlocks, ctx, normalizedConfig.flowTools, blockName, itemVisibility, agentName, progress)
              : compileToolsForModel(toolBlocks))
          : [];

      // Stream when the model can and there is something to stream for: items to emit, or tools
      // to run.
      const hasTools = toolBlocks.length > 0 || resolvedProviderTools.length > 0;
      const canStream = (itemVisibility !== undefined || hasTools)
        && isTextOutputSchema(outputSchema)
        && (model.stream !== undefined || model.streamStep !== undefined);

      // Captured for the devtool as the exact messages the model is sent.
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
          // Owned per-step loop when the model supports it, else the SDK-owned stream.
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

      // The requested model id, so tools called before the generate call returns still stamp an
      // identity. Refined below.
      ctx._currentModelIdentity = {
        actual: model.modelId,
      };
      // Owned per-step loop when the model supports it, else one SDK-owned call; both return
      // the same result shape.
      //
      // A text output sends no schema: OpenAI and the AI Gateway reject a response_format root
      // that is not an object. The text is still validated against the output schema below.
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
              onProviderToolStart: ctx._runtimeHooks?.onProviderToolStart,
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
        // The owned loop's steps already reached the spend ledger, so this counts on the trace
        // row only.
        ...(model.generateStep !== undefined ? { countsIn: "trace" as const } : {})
      });

      // Citations from provider-native tools, when this generator emits items.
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

      // The same `tool_call_progress` items the stream produces, built from the finished
      // result. The tools ran during `model.generate()`, so their `tool_output` items come
      // first here: a subscriber must not rely on `in_progress` arriving before them.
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

        // Per-step pairs match each call to its result, in order. Without steps (custom
        // resolvers) only `in_progress` items are emitted.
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

      // Loop state for the repair policy.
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

      // Emit the completed assistant message. Without `itemVisibility`, the block's typed
      // output is the only signal to other blocks.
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

        // The trace points at this message, whose content is `output`, instead of repeating it.
        // An empty string stays inline.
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
 * Every tool block knowable when the generator is built, so the flow's walk can resolve its
 * hook fills and install its resources: the authored array, mixin controls, and mixin catalog
 * tools unless an authored `tools:` fences them out. Tools given as functions are unknowable
 * here.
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
