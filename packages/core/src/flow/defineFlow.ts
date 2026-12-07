// FIX-435; FIX-431.
/**
 * defineFlow — assembles a flow definition into a callable factory.
 *
 * Resources are intrinsic to their definition (`scope`,
 * `flowIsolation`) and live in a single flat `flow.resources` map. Block
 * declarations bubble up via `declaredResources` and are merged into that
 * flat map; `(scope, ref, flowIsolation)` collisions are surfaced at
 * build time. Conflict detection across flows still lives in the cross-flow
 * schema registry path.
 */
import { AUTHORED_TOOLS, generator, type GeneratorConfig } from "../blocks/generator";
import { mergeDeclaredResources } from "../blocks/internal/build-block";
import { isBlockDefinition } from "../blocks/internal/utils";
import { isViewDefinition } from "./defineView";
import type { AuthenticationConfig } from "../types/auth";
import type { BlockDefinition, DeclaredResourceEntry, DeclaredResources } from "../types/block";
import {
  addressEntries,
  describeAction,
  taskBindingOf,
  type TaskBinding,
  type InternalEntry,
  type TaskEntry
} from "../types/dispatch";
import type {
  FlowCardinality,
  ActionConfig,
  ActionEntry,
  NormalizedActions,
  FlowDefinition,
  FlowInstance,
  FlowInstanceOptions,
  FlowType,
  McpConfig,
  OrgConfig,
  RequestConfig,
  ScopeClientConfig,
  SessionConfig,
  ToolsConfig,
  TypedEntries,
  UserConfig,
} from "../types/flow";
import type { ResourceScope } from "../types/resource";
import type { ViewDefinition } from "../types/view";
import { isDefinedResourceCollection } from "../types/resource-collection";
import { isCollectionConfig, resourceStorageKeys } from "../types/storage-identity";
import { matchesPattern, patternsOverlap } from "../types/collection-patterns";
import { validateSchedulesConfig, type ScheduleConfig, type SchedulesConfig } from "../types/schedules";
import { validateConcurrencyConfig } from "../types/concurrency";
import { validateWebhookConfig, type WebhookConfig, type WebhookEventBinding } from "../types/webhooks";
import { hasZodObjectCatchall, introspectStateKeys, isZodObject } from "../helpers/zod-introspect";
import { walkBlockGraph } from "../helpers/block-graph";
import { isRequestPointFill, resolveHookFills } from "../hooks/resolve";
import { kitFillsOf } from "../hooks/kit-fills";
import {
  ENTRY_POINTS,
  REQUEST_POINTS,
  assertLifecycleHooks,
  refuseRetiredEntryFields,
  refuseRetiredRequestFields,
  resolveLifecycleFills,
  type EntryHooksConfig,
  type RequestHooksConfig
} from "../hooks/lifecycle";
import { warnOnceDev } from "../helpers/deprecation";
import { mergeFlowScopeStateSchemas } from "./scope-state-schemas";
import {
  describeFlowConfigIssues,
  describeFlowConfigMismatch,
  findFlowConfigMismatch,
  flowConfigIssuesOf,
  flowConfigMismatchIssues,
  FlowConfigRefusalError,
  type FlowConfigRequirement,
} from "../helpers/flow-config";
import type { ZodError, ZodObject, ZodRawShape, ZodTypeAny } from "zod";

type ScopeKind = keyof NonNullable<FlowInstance["scopeStateSchemas"]>;

type ScopeWithClient = {
  stateSchema?: unknown;
  client?: ScopeClientConfig;
};

/**
 * Validate a scope's `client` config. Throws on a `derived` key, which was
 * removed (a view replaces it), or an `expose` key that isn't on the scope
 * state schema.
 *
 * Validation only — nothing is rewritten, so the merged config the caller
 * already holds is the one the instance carries.
 */
function validateScopeClientConfig(
  flowKind: string,
  scope: ScopeKind,
  config: ScopeWithClient | undefined
): void {
  if (config === undefined) return;

  const client = config.client;
  if (client === undefined) return;

  // Refused by name, not ignored: a flow written for `derived` would otherwise
  // define cleanly and its values would never reach the client (BP-034).
  if (Object.hasOwn(client, "derived")) {
    throw new Error(
      `Flow "${flowKind}" ${scope}.client declares "derived", which was removed. Declare a view instead: ` +
      `views: { name: defineView({ scope: "${scope}", block }) } in defineFlow, read with useView or client.view.`
    );
  }

  const exposeNames = client.expose ?? [];

  if (exposeNames.length > 0) {
    const knownKeys = introspectStateKeys(config.stateSchema);
    if (knownKeys !== undefined) {
      const unknown = exposeNames.filter((n) => !knownKeys.has(n));
      if (unknown.length > 0) {
        const valid = [...knownKeys].sort().join(", ") || "(none)";
        throw new Error(
          `Flow "${flowKind}" ${scope}.client.expose names key(s) not on ${scope}.stateSchema: ` +
          `${unknown.join(", ")}. Valid keys: ${valid}.`
        );
      }
    }
  }
}

type AnyActions = Record<string, ActionConfig>;

/**
 * An entry in the object form: a bare block becomes `{ block }`, an object is
 * returned as is. `normalizeFlowConfig` runs every entry map through this, so
 * every reader after it sees only `{ block, ... }`.
 */
function toEntry<TEntry extends { block: BlockDefinition }>(
  value: TEntry | BlockDefinition
): TEntry {
  return (isBlockDefinition(value) ? { block: value } : value) as TEntry;
}

/** Each entry of a map through {@link toEntry}. */
function toEntries<TEntry extends { block: BlockDefinition }>(
  entries: Record<string, TEntry | BlockDefinition>
): Record<string, TEntry> {
  const result: Record<string, TEntry> = {};
  for (const [name, value] of Object.entries(entries)) result[name] = toEntry<TEntry>(value);
  return result;
}

/**
 * The entry with its description resolved: its own, else its block's. Resolved
 * once here so MCP, the devtool and validation all read the same value.
 */
function withResolvedDescription<TEntry extends { block: BlockDefinition; description?: string }>(
  entry: TEntry
): TEntry {
  if (entry.description !== undefined) return entry;
  const description = (entry.block as BlockDefinition | undefined)?.description;
  return description === undefined ? entry : { ...entry, description };
}

type AnySession = SessionConfig | undefined;
type AnyRequest = RequestConfig | undefined;
type AnyUser = UserConfig | undefined;
type AnyOrg = OrgConfig | undefined;

type AnyResources = Record<string, DeclaredResourceEntry> | undefined;

// `ZodTypeAny` in the config slot rather than the `undefined` default: these
// aliases are what the normalization functions read, and a definition whose
// `configSchema` typed as `undefined` could not be read at all.
type AnyFlowDefinition = FlowDefinition<
  Record<string, ActionEntry>, AnySession, AnyRequest, AnyUser, AnyOrg,
  Record<string, DeclaredResourceEntry>, ZodTypeAny
>;
type AnyFlowInstanceOptions = FlowInstanceOptions<
  AnyActions, AnySession, AnyRequest, AnyUser, AnyOrg,
  Record<string, DeclaredResourceEntry>, ZodTypeAny
>;

/** The definition-only options {@link rejectDefinitionOnlyOptions} refuses. */
const DEFINITION_ONLY_INSTANCE_OPTIONS = [
  "resourceVisibility",
  "webhooks",
  "schedules",
  "mcp",
  "internal",
  "task",
  "reads",
  "views",
] as const;

/**
 * Normalize a definition's `cardinality`, refusing anything that is not one of
 * the two policies. Omitted means singleton — the shape every flow written
 * before the option existed has.
 */
function normalizeCardinality(flowKind: string, value: unknown): FlowCardinality {
  if (value === undefined) return "singleton";
  if (value === "singleton" || value === "collection") return value;
  throw new Error(
    `Flow "${flowKind}" declares cardinality ${JSON.stringify(value)}; expected "singleton" or "collection".`
  );
}

/**
 * Instance cardinality is the definition's identity policy, so an instance
 * option cannot change it. Refused by name rather than folded into
 * {@link rejectDefinitionOnlyOptions}: that guard's message explains why a
 * per-instance transport config was never applied, and that is not the story
 * here — a per-instance cardinality would let one hand-built singleton give a
 * collection kind a bare-kind address.
 */
function rejectInstanceCardinality(value: object | undefined, flowKind: string): void {
  if (value !== undefined && Object.hasOwn(value, "cardinality")) {
    throw new Error(
      `Flow "${flowKind}" instance options set "cardinality", which is not an instance option. ` +
      `Cardinality is the definition's identity policy; declare it on defineFlow(...) instead.`
    );
  }
}

/**
 * One spelling for the user requirement: `authentication.requireUser`. The
 * top-level field is refused by name, on the definition and on a copy, so a
 * flow that still sets it fails at build time instead of running on a
 * setting nobody reads.
 */
function rejectTopLevelRequireUser(value: object | undefined, flowKind: string): void {
  if (value !== undefined && Object.hasOwn(value, "requireUser")) {
    throw new Error(
      `Flow "${flowKind}" sets top-level "requireUser", which is not a flow option. ` +
      `Set "authentication: { requireUser }" instead, or leave it out: a flow requires a user by default.`
    );
  }
}

/**
 * A copy supplies config VALUES; the shape they are parsed against belongs to
 * the definition. Refused by name rather than folded into
 * {@link rejectDefinitionOnlyOptions}: that guard's message explains why a
 * per-instance transport config was never applied, and that is not the story
 * here — a per-instance schema would let one copy widen what copies may carry.
 */
function rejectInstanceConfigSchema(value: object | undefined, flowKind: string): void {
  if (value !== undefined && Object.hasOwn(value, "configSchema")) {
    throw new Error(
      `Flow "${flowKind}" instance options set "configSchema", which is not an instance option. ` +
      `The definition declares what a copy may carry; the copy supplies the values as "config". ` +
      `Declare "configSchema" on defineFlow(...) instead.`
    );
  }
}

/**
 * What every flow that declares no `configSchema` reads, and what a blueprint
 * falls back to. One shared frozen object: a block reads a value rather than
 * `undefined`, and nothing can write to it.
 */
const EMPTY_FLOW_CONFIG: Readonly<Record<string, unknown>> = Object.freeze({});

/**
 * The flow's declared `configSchema`, closed so an undeclared key is an error.
 *
 * A plain `z.object(...).parse()` DROPS a key nobody declared, so a config
 * bag with a typo'd knob would parse clean and the copy would run on a default —
 * precisely what the declared-or-refused rule promises will not happen, and
 * TypeScript's excess-property check never sees a bag loaded from a file.
 * Closing it inside the framework rather than asking authors to write
 * `.strict()` is deliberate: an author cannot leave the door open by
 * forgetting, and `.passthrough()` would be meaningless here anyway.
 *
 * Requires a real `ZodObject`: closing keys needs one, and the introspection
 * helper is a bare type-name check that does not unwrap. So a `.refine()`, a
 * discriminated union or an intersection is refused where it is declared —
 * cross-field validation of a bag belongs in the block that reads it.
 */
function closeConfigSchema(flowKind: string, schema: ZodTypeAny): ZodTypeAny {
  if (!isZodObject(schema)) {
    throw new Error(
      `Flow "${flowKind}" declares a configSchema that is not an object schema. ` +
      `It must be a plain \`z.object({ ... })\` — not a union, an intersection, or an object ` +
      `wrapped in .refine()/.superRefine(), because undeclared keys are closed off before the bag ` +
      `is parsed. A rule spanning two settings belongs in the block that reads them.`
    );
  }
  // `.strict()` does NOT close a schema that carries a `.catchall(...)`: zod
  // consults the catchall first and only falls back to strip/strict/passthrough
  // when it is the default `ZodNever`. So a catchall would accept AND KEEP
  // every undeclared key — the silent-default failure closing the schema
  // exists to prevent. Refused rather than cleared: `.strict()` closes a door
  // an author left at the default, but a catchall is a door they opened
  // deliberately, and silently reversing it would make their schema mean
  // something they did not write.
  if (hasZodObjectCatchall(schema)) {
    throw new Error(
      `Flow "${flowKind}" declares a configSchema with a catchall. A config bag is a closed set of ` +
      `declared keys — an undeclared one must refuse, and a catchall accepts and keeps it. Declare ` +
      `every setting in the object's shape, or move the open-ended data into one declared key whose ` +
      `own schema is a record.`
    );
  }
  return (schema as unknown as ZodObject<ZodRawShape>).strict();
}

/**
 * The config bag for ONE minted copy: parsed against the flow's declared
 * schema, checked against every block that declared a requirement, frozen.
 *
 * Lives on the mint half of the factory path (beside `resolveInstanceId`) and
 * never on the blueprint half, for the reason the id split already exists: a
 * schema with a required field would otherwise throw when the flow is
 * DEFINED, before its author could supply a bag.
 *
 * Frozen shallowly. A nested object inside the bag is not deep-frozen; a
 * nested mutation succeeds and is visible to every later block in the
 * process. Documented as a limitation, not defended against.
 */
function normalizeInstanceConfig(
  definition: AnyFlowDefinition,
  options: AnyFlowInstanceOptions | undefined,
  flowKind: string,
  instanceId: string,
  required: readonly FlowConfigRequirement[]
): Readonly<Record<string, unknown>> {
  const declared = definition.configSchema;
  const supplied = (options as { config?: unknown } | undefined)?.config;

  let parsed: Record<string, unknown>;
  if (supplied !== undefined) {
    if (declared === undefined) {
      throw new FlowConfigRefusalError(
        `Flow "${flowKind}" instance "${instanceId}" was created with a config bag, but the flow ` +
        `declares no configSchema. A copy may only carry settings the definition declared — add ` +
        `\`configSchema: z.object({ ... })\` to defineFlow(...), or drop the bag.`,
        [{ path: [], code: "no_config_schema", message: "the flow declares no configSchema" }]
      );
    }
    const result = closeConfigSchema(flowKind, declared).safeParse(supplied);
    if (!result.success) {
      throw new FlowConfigRefusalError(
        `Flow "${flowKind}" instance "${instanceId}" has an invalid config bag: ` +
        `${describeFlowConfigIssues(result.error)}.`,
        flowConfigIssuesOf(result.error)
      );
    }
    parsed = result.data as Record<string, unknown>;
  } else if (declared !== undefined) {
    // Omitting the bag is not a way around the schema: `{}` is parsed, so
    // defaults apply and a required field refuses here rather than surfacing
    // as an agent that quietly ran on the wrong model.
    const result = closeConfigSchema(flowKind, declared).safeParse({});
    if (!result.success) {
      throw new FlowConfigRefusalError(
        `Flow "${flowKind}" instance "${instanceId}" was created without a config bag, and the ` +
        `flow's configSchema cannot be satisfied by an empty one: ` +
        `${describeFlowConfigIssues(result.error)}. Call the factory with { config: { ... } }.`,
        flowConfigIssuesOf(result.error)
      );
    }
    parsed = result.data as Record<string, unknown>;
  } else {
    return EMPTY_FLOW_CONFIG;
  }

  const mismatch = findFlowConfigMismatch(parsed, required);
  if (mismatch !== undefined) {
    throw new FlowConfigRefusalError(
      describeFlowConfigMismatch(`Flow "${flowKind}" instance "${instanceId}"`, mismatch),
      flowConfigMismatchIssues(mismatch)
    );
  }
  return Object.freeze(parsed);
}

/**
 * What the reachable blocks require of whatever flow installs them.
 *
 * Collected off `walkBlockGraph`'s closure — the same walk the dispatch-address
 * refusal and resource collection read, tool edge included — rather than off
 * the action roots. A plain tool block that reads `ctx.flow.config` has no
 * action root of its own, so collecting off the roots would silently skip it.
 *
 * Deduped by schema REFERENCE, the way `mergeDeclaredResources` dedupes by
 * `defineResource()` reference: one shared schema across ten blocks is one
 * entry. A list, never a merge — two blocks declaring contradictory schemas
 * are both parsed against the same bag, so nothing silently reconciles them.
 *
 * The one refusal that is decidable here: a block requires config and the flow
 * declares no schema at all, so nothing could ever satisfy it.
 */
function collectRequiredFlowConfig(
  flowKind: string,
  reachable: readonly BlockDefinition[],
  hasConfigSchema: boolean
): readonly FlowConfigRequirement[] {
  const collected: FlowConfigRequirement[] = [];
  const seen = new Set<ZodTypeAny>();
  for (const block of reachable) {
    const schema = (block.config as { flowConfigSchema?: ZodTypeAny }).flowConfigSchema;
    if (schema === undefined) continue;
    if (!hasConfigSchema) {
      throw new Error(
        `Flow "${flowKind}" reaches block "${block.name}", which requires flow config, but the flow ` +
        `declares no configSchema. Add \`configSchema: z.object({ ... })\` to defineFlow(...) declaring ` +
        `the settings this block reads, or install the block on a flow that declares them.`
      );
    }
    if (seen.has(schema)) continue;
    seen.add(schema);
    collected.push({ blockName: block.name, schema });
  }
  return collected;
}

/**
 * The instance id for one factory call.
 *
 * A singleton defaults its id to its effective kind, and may still carry a
 * supplied one for direct, unregistered execution (an eval label such as
 * `myFlow({ id: "eval" })` handed straight to `testFlow`). The registry, not
 * the factory, refuses that mismatch at admission — the factory has no way to
 * know whether the instance will ever be registered.
 *
 * A collection member has no default: its id is its only address, so an
 * omitted or empty one is a configuration error here, never a minted
 * placeholder.
 */
function resolveInstanceId(
  flowKind: string,
  cardinality: FlowCardinality,
  suppliedId: unknown
): string {
  if (suppliedId !== undefined && (typeof suppliedId !== "string" || suppliedId.length === 0)) {
    throw new Error(
      `Flow "${flowKind}" instance id must be a non-empty string; received ${JSON.stringify(suppliedId)}.`
    );
  }
  if (cardinality === "collection") {
    if (suppliedId === undefined) {
      throw new Error(
        `Flow "${flowKind}" has cardinality "collection", so every instance needs an explicit id: ` +
        `call the flow factory with { id: "<instance-id>" }.`
      );
    }
    return suppliedId;
  }
  return suppliedId ?? flowKind;
}

// FIX-1048.
/**
 * Reject transport configs that are declared on the flow DEFINITION only.
 *
 * Passing one as an instance option used to type-check and then do nothing at
 * all — the instance carried the definition's values either way, so
 * `flow({ webhooks })` looked configured and was not. They are gone
 * from {@link FlowInstanceOptions}, so a TypeScript caller now fails to compile;
 * this guard is the runtime half, for the caller who reaches past the types
 * (plain JS, or an `as any` cast): fail loudly rather than accept-and-ignore.
 *
 * Being definition-only is also what makes the transport validation in
 * `createFlowInstance` complete rather than partial: `validateWebhookConfig` /
 * `validateSchedulesConfig` read `definition.*` rather
 * than a merge, and with no instance-side source left there is no config that
 * could slip past them.
 */
function rejectDefinitionOnlyOptions(value: object | undefined, flowKind: string): void {
  if (value === undefined) return;

  for (const key of DEFINITION_ONLY_INSTANCE_OPTIONS) {
    if (Object.hasOwn(value, key)) {
      throw new Error(
        `Flow "${flowKind}" instance options set "${key}", which is not an instance option. ` +
        `Per-instance ${DEFINITION_ONLY_INSTANCE_OPTIONS.join("/")} were never applied — the instance ` +
        `always used the definition's. Declare "${key}" on defineFlow(...) instead.`
      );
    }
  }
}

function mergeToolsConfig(base: ToolsConfig | undefined, override: ToolsConfig | undefined): ToolsConfig | undefined {
  if (base === undefined && override === undefined) {
    return undefined;
  }

  const defaults =
    base?.defaults === undefined
      ? override?.defaults
      : override?.defaults === undefined
        ? base.defaults
        : {
            ...base.defaults,
            ...override.defaults
          };

  return {
    defaults,
    onToolStarted: override?.onToolStarted ?? base?.onToolStarted,
    onToolCompleted: override?.onToolCompleted ?? base?.onToolCompleted,
    onToolErrored: override?.onToolErrored ?? base?.onToolErrored
  };
}

function mergeConfig<TConfig extends object | undefined>(base: TConfig, override: TConfig): TConfig {
  if (base === undefined) {
    return override;
  }

  if (override === undefined) {
    return base;
  }

  return {
    ...base,
    ...override
  } as TConfig;
}

function withFlowTools(
  block: BlockDefinition,
  flowTools: ToolsConfig | undefined
): BlockDefinition {
  if (flowTools === undefined || block.kind !== "generator") {
    return block;
  }

  const generatorConfig = block.config as unknown as GeneratorConfig;
  const mergedTools = mergeToolsConfig(flowTools, generatorConfig.flowTools);
  // Hand back the authored slot, not the built `tools` or `staticTools`: when
  // `uses` is present the built slot is a resolver (capabilities would apply
  // twice), and `staticTools` is the walk list, which also holds capability
  // tools and drops an authored function.
  const rebuilt = generator({
    ...generatorConfig,
    tools: Object.hasOwn(generatorConfig, AUTHORED_TOOLS)
      ? (generatorConfig as unknown as Record<symbol, GeneratorConfig["tools"]>)[AUTHORED_TOOLS]
      : generatorConfig.tools,
    flowTools: mergedTools
  });

  // Carry definition-only metadata across the rebuild (FIX-982).
  //
  // `declaredResources` needs no forwarding here and is a misleading guide:
  // `generator()` recomputes it from the config it is handed, so it survives on
  // its own. Bindings have no config half — a board reaches a generator only by
  // way of a rescue handler, and that lands on the built definition. Rebuilding
  // without carrying them means a flow silently loses a route the moment it
  // declares `tools`, and only for the boards behind a generator's failure path.
  return rebuilt;
}

/**
 * Apply flow-level `tools` to each block of an `internal` or `task` entry map,
 * the same way `mergeActions` does for caller actions. A no-op when the flow
 * declares no tools or no entries.
 */
function withFlowToolsEntries<TEntry extends InternalEntry | TaskEntry>(
  entries: Record<string, TEntry> | undefined,
  flowTools: ToolsConfig | undefined
): Record<string, TEntry> | undefined {
  if (entries === undefined || flowTools === undefined) return entries;
  const result: Record<string, TEntry> = {};
  for (const [name, entry] of Object.entries(entries)) {
    result[name] = { ...entry, block: withFlowTools(entry.block, flowTools) };
  }
  return result;
}

/**
 * Warn, once per flow kind and action and in dev only, about each caller
 * action whose block is a generator with no `itemVisibility`: it emits no
 * items, so a chat mounted on it renders nothing. A warning, not a throw: a
 * headless generator action is legitimate, and `itemVisibility` gets no
 * position-inferred default (`docs/architecture/generator-identity.md`). Only
 * `actions`: internal, task, webhook and schedule entries have no chat.
 *
 * Only a generator that IS the action's block is checked. A sequencer whose
 * generator steps are all silent is not warned, since a handler step can emit
 * and silence can't be proved statically: no warning does not mean the action
 * renders.
 */
function warnSilentGeneratorActions(kind: string, actions: AnyActions): void {
  for (const [name, action] of Object.entries(actions)) {
    const block = action.block as BlockDefinition | undefined;
    if (block?.kind !== "generator") continue;
    if ((block.config as { itemVisibility?: unknown }).itemVisibility !== undefined) continue;
    warnOnceDev(
      `core/silent-generator-action/${kind}/${name}`,
      `Flow "${kind}" action "${name}" runs generator "${block.name}" with no \`itemVisibility\`, ` +
        `so it emits no items and a chat on this action renders nothing. Set ` +
        `\`itemVisibility: { client: true, history: true }\` to show its reply in chat, or ` +
        `\`itemVisibility: { client: false, history: false }\` to keep it headless on purpose.`
    );
  }
}

function mergeActions(
  baseActions: Record<string, ActionEntry>,
  overrideActions: AnyFlowInstanceOptions["actions"],
  flowTools: ToolsConfig | undefined
): AnyActions {
  // `?? {}`: a definition built without `actions` (some hosts mint one) spread
  // to an empty map before entries were normalized, and still does.
  const merged: AnyActions = toEntries<ActionConfig>(baseActions ?? {});

  if (overrideActions !== undefined) {
    for (const [actionName, overrideAction] of Object.entries(overrideActions)) {
      if (overrideAction === undefined) {
        continue;
      }

      const override = toEntry<ActionConfig>(overrideAction);
      const existing = merged[actionName];
      merged[actionName] =
        existing === undefined
          ? override
          : {
              ...existing,
              ...override
            };
    }
  }

  // The description resolves after the merge, so an override that swaps the
  // block takes the new block's description when no description was written.
  // A description the definition or the override wrote stays: it is the
  // author's wording, whichever block runs.
  for (const [actionName, action] of Object.entries(merged)) {
    merged[actionName] = withResolvedDescription({
      ...action,
      block: withFlowTools(action.block, flowTools)
    });
  }

  return merged;
}

/**
 * Apply the flow's `tools` config to every webhook handler block, mirroring
 * `mergeActions` for caller actions. A webhook binding is an action in webhook
 * form, so a generator handler must see the flow-level `tools` (tool
 * timeout/concurrency/retry defaults, `onToolStarted`/`onToolCompleted`
 * observers) exactly as it would as a caller action. `withFlowTools` only
 * rewrites a root generator block (a no-op otherwise), so non-generator
 * handlers pass through. Returns the input unchanged when the flow declares no
 * webhooks or no flow-level tools — those flows are wholly unaffected (same
 * object identity). Assumes `validateWebhookConfig` already ran, so every
 * binding has a real `block`.
 */
function withFlowToolsWebhooks(
  webhooks: WebhookConfig | undefined,
  flowTools: ToolsConfig | undefined
): WebhookConfig | undefined {
  if (webhooks === undefined || flowTools === undefined) return webhooks;
  const result: WebhookConfig = {};
  for (const [provider, sub] of Object.entries(webhooks)) {
    // A service route runs no handler block of the flow's own.
    if (sub.on === undefined) {
      result[provider] = sub;
      continue;
    }
    const on: Record<string, WebhookEventBinding> = {};
    for (const [eventKey, binding] of Object.entries(sub.on)) {
      on[eventKey] = { ...binding, block: withFlowTools(binding.block, flowTools) };
    }
    result[provider] = { ...sub, on };
  }
  return result;
}

/**
 * Apply the flow's `tools` config to every static schedule handler block,
 * mirroring `withFlowToolsWebhooks`. Dynamic schedules (`resolve`) produce
 * their block at dispatch time and are not rewritten here — consistent with
 * the dynamic path's other limitations. No-op when the flow declares no static
 * schedules or no tools. Assumes `validateSchedulesConfig` already ran.
 */
function withFlowToolsSchedules(
  schedules: SchedulesConfig | undefined,
  flowTools: ToolsConfig | undefined
): SchedulesConfig | undefined {
  if (schedules?.static === undefined || flowTools === undefined) return schedules;
  const staticEntries: Record<string, ScheduleConfig> = {};
  for (const [id, schedule] of Object.entries(schedules.static)) {
    staticEntries[id] = { ...schedule, block: withFlowTools(schedule.block, flowTools) };
  }
  return { ...schedules, static: staticEntries };
}

/**
 * Every executable block the flow declares: each caller-addressed action's
 * block plus each event-addressed binding's handler block (webhook, static
 * schedule). Every event binding is an action in transport form,
 * carrying its handler inline, so its block must participate in resource
 * aggregation exactly like a `flow.actions` block — otherwise event-declared
 * resources never prefetch. Dynamic schedule blocks are produced at dispatch
 * time and cannot
 * be walked here.
 */
/**
 * Every block one `ActionCore` statically declares: the root, plus the
 * `actionErrored` fills `runAction` executes alongside it.
 *
 * The fills are collected for the same reason the root is. They run as real
 * blocks in the request, so whatever they declare — resources, detached
 * worker bindings — is as load-bearing as the root's. A board mounted
 * under `actionErrored` is a board this flow has to be able to route to, and a
 * resource it needs is one the registry has to install.
 */
function actionCoreBlocks(core: {
  block: BlockDefinition;
  hooks?: EntryHooksConfig;
}): BlockDefinition[] {
  return [core.block, ...(core.hooks?.actionErrored ?? [])];
}

/** An entry that carries an `ActionCore`: its block, and its lifecycle fills. */
type AnyActionCore = { block: BlockDefinition; hooks?: EntryHooksConfig };

/**
 * Every entry that carries an `ActionCore`, with the label an error names it
 * by: caller actions, internal and task entries, webhook bindings and static
 * schedules. The one enumeration the walk, the lifecycle checks and the
 * lifecycle fills read.
 */
function* actionCores(
  actions: AnyActions,
  internal: Record<string, InternalEntry> | undefined,
  tasks: Record<string, TaskEntry> | undefined,
  webhooks: WebhookConfig | undefined,
  schedules: SchedulesConfig | undefined
): Generator<readonly [string, AnyActionCore]> {
  for (const [name, entry] of Object.entries(actions)) yield [`action "${name}"`, entry as AnyActionCore];
  for (const [name, entry] of Object.entries(internal ?? {})) yield [`internal entry "${name}"`, entry as AnyActionCore];
  for (const [name, entry] of Object.entries(tasks ?? {})) yield [`task entry "${name}"`, entry as AnyActionCore];
  for (const [source, sub] of Object.entries(webhooks ?? {})) {
    for (const [event, binding] of Object.entries(sub.on ?? {})) yield [`webhook "${source}" event "${event}"`, binding as AnyActionCore];
  }
  for (const [id, schedule] of Object.entries(schedules?.static ?? {})) yield [`schedule "${id}"`, schedule as AnyActionCore];
}

/**
 * Check every lifecycle `hooks` map the flow sets, and refuse each retired
 * lifecycle field by name: `request.on*` and an entry's `onCompleted` /
 * `onErrored` are hooks now, each a list of blocks.
 */
function validateLifecycleHooks(
  kind: string,
  request: unknown,
  cores: Iterable<readonly [string, unknown]>
): void {
  refuseRetiredRequestFields(`Flow "${kind}": request`, request);
  assertLifecycleHooks(`Flow "${kind}": request`, "request", (request as { hooks?: unknown } | undefined)?.hooks, REQUEST_POINTS);
  for (const [label, entry] of cores) {
    refuseRetiredEntryFields(`Flow "${kind}": ${label}`, entry);
    assertLifecycleHooks(`Flow "${kind}": ${label}`, label, (entry as { hooks?: unknown } | undefined)?.hooks, ENTRY_POINTS);
  }
}

/**
 * Every statically-declared block in the flow.
 *
 * Five entry families all carry the shared `ActionCore` (caller actions,
 * internal and task entries, and the webhook and static schedule
 * bindings), so each contributes its root and its observers. The flow-level
 * `request` hooks are blocks too, and are declared once for the whole flow
 * rather than per entry.
 *
 * Dynamic schedules (`schedules.resolve`) are deliberately absent: their blocks
 * do not exist until a resolver runs, so there is nothing to collect at
 * definition time.
 */
function actionBlocks(
  actions: AnyActions,
  internal: Record<string, InternalEntry> | undefined,
  tasks: Record<string, TaskEntry> | undefined,
  webhooks: WebhookConfig | undefined,
  schedules: SchedulesConfig | undefined,
  request?: { hooks?: RequestHooksConfig }
): BlockDefinition[] {
  const blocks: BlockDefinition[] = [];
  for (const [, core] of actionCores(actions, internal, tasks, webhooks, schedules)) blocks.push(...actionCoreBlocks(core));
  blocks.push(...(request?.hooks?.requestStarted ?? []), ...(request?.hooks?.requestFinished ?? []));
  return blocks;
}

/**
 * Collect declaredResources from every block reachable from the flow's action
 * blocks (caller + webhook + static schedule), composition and a generator's
 * static `tools` edge alike, and merge them together. Returns the union
 * of all block-declared resources. Same accessor key + same `defineResource()`
 * reference deduplicates; different references at the same accessor key throw
 * at this layer.
 */
function collectBlockResources(
  blocks: readonly BlockDefinition[]
): DeclaredResources | undefined {
  let collected: DeclaredResources | undefined;
  for (const block of blocks) {
    collected = mergeDeclaredResources(collected, block.declaredResources);
  }
  return collected;
}

/**
 * Read the entries of one typed map (`flow.internal` / `flow.task`), refusing
 * the flat sibling shape by name.
 *
 * The design settled the nesting — entries live under the type so a per-type
 * setting has a home beside them — and an earlier cut carried them as flat
 * maps. A flat map here would otherwise read as "no entries" and every
 * dispatch to it would be refused at run time, one row at a time.
 */
function typedEntries<TEntry extends { block: BlockDefinition }>(
  kind: string,
  type: "internal" | "task",
  value: TypedEntries<TEntry | BlockDefinition> | undefined
): Record<string, TEntry> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || typeof value.actions !== "object" || value.actions === null) {
    throw new Error(
      `Flow "${kind}" declares "${type}" without an \`actions\` map. Entries of a type are ` +
        `nested under it: \`${type}: { actions: { name: block } }\`.`
    );
  }
  return toEntries<TEntry>(value.actions);
}

// FIX-2623; BP-034.
/**
 * A flow's `reads` is removed: views replace it. Refused by name, so a flow
 * written for it fails at definition rather than defining cleanly and serving
 * nothing at the route it used to.
 */
function rejectReads(kind: string, definition: object): void {
  if (Object.hasOwn(definition, "reads")) {
    throw new Error(
      `Flow "${kind}" declares "reads", which was removed. Declare each as a view instead: ` +
        `views: { name: defineView({ scope: "session", block }) } in defineFlow, read with useView or client.view.`
    );
  }
}

// FIX-2623.
/**
 * Validate the flow's `views` at definition time: each is a view
 * `defineView` returned, so a bare block or a hand-written object fails here
 * by name rather than when a screen calls it.
 */
function validateViews(
  kind: string,
  declared: Record<string, ViewDefinition> | undefined
): Record<string, ViewDefinition> | undefined {
  if (declared === undefined) return undefined;
  if (typeof declared !== "object" || declared === null) {
    throw new Error(`Flow "${kind}" declares "views" that is not a map of name to a view.`);
  }
  for (const [name, view] of Object.entries(declared)) {
    if (!isViewDefinition(view)) {
      throw new Error(`Flow "${kind}" view "${name}" is not a view. Declare it with \`defineView({ scope, block })\`.`);
    }
  }
  return { ...declared };
}

/**
 * Validate the `internal` and `task` entry maps at definition time.
 *
 * One refusal, by name: an entry with no block cannot be dispatched to, and the
 * failure would otherwise surface as a property read on `undefined` inside the
 * runtime. Whether a task entry is reached through a board's claim gate is the
 * walk's question (`resolveDispatchTargets`), not the map's.
 */
function validateEntryMaps(
  kind: string,
  internal: Record<string, InternalEntry> | undefined,
  tasks: Record<string, TaskEntry> | undefined
): void {
  for (const [name, entry] of Object.entries(internal ?? {})) {
    if (typeof entry?.block?.name !== "string") {
      throw new Error(
        `Flow "${kind}" internal entry "${name}" has no block. An internal entry is ` +
          `\`{ block, ...policy }\`, the same shape as an action.`
      );
    }
    validateConcurrencyConfig(`Flow "${kind}" internal entry "${name}"`, entry.concurrency);
  }
  for (const [name, entry] of Object.entries(tasks ?? {})) {
    if (typeof entry?.block?.name !== "string") {
      throw new Error(
        `Flow "${kind}" task entry "${name}" has no block. A task entry is ` +
          `\`{ block, ...policy }\`, the same shape as an action.`
      );
    }
    validateConcurrencyConfig(`Flow "${kind}" task entry "${name}"`, entry.concurrency);
  }
}

/**
 * Resolve every dispatcher reachable from this flow's declared blocks against
 * the entries the flow declares, and put each task entry behind the claim gate
 * of the board that dispatches to it.
 *
 * This is the definition-time half of the no-fallback rule. A dispatcher's
 * address is static — `(type, action)` on the block definition — so the check
 * is a lookup, not an inference: `internal:"wake"` must be
 * `flow.internal.actions.wake`; `task:"implement"` must be
 * `flow.task.actions.implement`. Caught here, the author sees the block and the
 * address; caught at run time, a claimed row would be dispatched to nothing and
 * wait out its lease.
 *
 * The one address this walk cannot answer is a **cross-flow** one
 * (`flowKind` on `internal` or `task`): it names an entry on a flow registered
 * independently of this one, and a `defineFlow` holding one flow's maps has
 * nothing to look it up in. Those are skipped here and resolved by the seam,
 * against the flows the running process registered — still one keyed lookup
 * with no fallback, still a refusal by name, just one layer later.
 *
 * A task entry is declared as a plain block, and a `task` dispatch may only
 * ever reach it through its board's gate — the row re-read, the claim verified,
 * the task scope marked, the ticket re-minted. The board cannot install that
 * gate itself, because the flow owns the entry, so it binds the gate onto the
 * dispatch it holds for the assignee (`bindTaskDispatcher`) and this walk applies
 * it: the returned map carries `gate(entry)` in place of each entry a board
 * addresses. A task dispatcher no board holds, an entry no board addresses, and
 * two boards addressing one entry are each refused by name — every one of them
 * is a worker that could run against a row nothing verified.
 *
 * Reads the reachable closure {@link walkBlockGraph} builds, taking the tool
 * edge, because a dispatcher is reachable only through
 * composition, a rescue handler or a tool edge, and the seam is reachable only
 * from blocks that carry an address — `dispatcher()` and the board's dispatch
 * both stamp one, and nothing on `ctx` lets a handler body dispatch without it.
 */
function resolveDispatchTargets(
  kind: string,
  reachable: readonly BlockDefinition[],
  internal: Record<string, InternalEntry> | undefined,
  tasks: Record<string, TaskEntry> | undefined
): Record<string, TaskEntry> | undefined {
  const gated: Record<string, TaskEntry> = {};
  // Keyed on the gate the board bound, not on its `boardId` string: two
  // `taskBoard()` instances can spell the same `boardId` over different
  // ledgers, and only one of their gates can front the entry.
  const gatedBy = new Map<string, TaskBinding>();
  // Entries some dispatcher dispatches to under a policy that shares one child across
  // rows (`per-worker`, a `key`, or a per-row `by`). Two rows dispatched into one session
  // interleave their writes under the `allow` default, so these default to
  // `queue` unless the author chose a policy. A `per-task` dispatcher lands every row
  // in a session of its own and keeps the flow default.
  const sharedChild = new Set<string>();

  for (const block of reachable) {
    const address = block.dispatch;
    if (address === undefined) continue;
    const label = `${address.type}:${describeAction(address)}`;

    // A board that hands rows out is heard back on an internal entry of the
    // flow that holds it (FIX-2078), whichever flow its rows run on.
    const requires = address.type === "task" ? taskBindingOf(block)?.requiresInternal : undefined;
    for (const needed of requires ?? []) {
      if (internal !== undefined && Object.hasOwn(internal, needed)) continue;
      throw new Error(
        `Flow "${kind}" holds board "${taskBindingOf(block)!.boardId}", which hands tasks out through ` +
          `block "${block.name}", but the flow declares no \`${needed}\` entry, so it would never hear ` +
          `how a task it handed out ended. Add \`internal: { actions: { ${needed}: taskSettledEntry({ block }) } }\` ` +
          `(from @flow-state-dev/orchestration).`
      );
    }

    // A cross-flow address names an entry on a flow this `defineFlow` does
    // not hold — `internal` or `task`. Skipped rather than guessed: the seam
    // resolves it against the flows the process actually registered and
    // refuses by name — `flow-not-found` or `no-entry`.
    if (address.flowKind !== undefined) continue;

    if (address.type === "internal") {
      if (internal !== undefined && Object.hasOwn(internal, address.action)) continue;
      throw new Error(
        `Flow "${kind}" reaches block "${block.name}", which dispatches to ${label}, but the ` +
          `flow declares no such entry. Add \`internal: { actions: { ${address.action}: { block } } }\` ` +
          `to the flow, or point the dispatcher at an entry it declares. A dispatch never resolves ` +
          `another type's map, so this dispatch could not run.`
      );
    }

    if (address.type === "task") {
      // An entry chosen per row reaches every name it lists, so each one is
      // checked and gated exactly as a string `action` is.
      for (const action of addressEntries(address)) {
        const entry = tasks !== undefined && Object.hasOwn(tasks, action) ? tasks[action] : undefined;
        // A board that hands rows to an entry's own gate (FIX-2082) reaches
        // the entry only where the flow declares it: a flow without it files
        // no such row, and a dispatch to it is refused `no-entry`.
        if (entry === undefined && taskBindingOf(block)?.viaEntrySource === true) continue;
        if (entry === undefined) {
          throw new Error(
            `Flow "${kind}" reaches block "${block.name}", which dispatches to task:"${action}", but the ` +
              `flow declares no such task entry. Add \`task: { actions: { ${action}: { block } } }\` ` +
              `to the flow — the block that runs each task this dispatcher dispatches.`
          );
        }
        const binding = taskBindingOf(block);
        if (binding === undefined) {
          throw new Error(
            `Flow "${kind}" reaches block "${block.name}", which dispatches to ${label}, but no ` +
              `task board holds it. A task dispatcher belongs to a board: put it under a board's ` +
              `\`workers\`, which is the only place a claim on a durable task is minted.`
          );
        }
        const holder = gatedBy.get(action);
        if (holder !== undefined && holder.gate !== binding.gate) {
          throw new Error(
            holder.boardId === binding.boardId
              ? `Flow "${kind}" task entry "${action}" is dispatched to by two boards ` +
                  `that both declare boardId "${binding.boardId}". A boardId names one board and ` +
                  `one ledger; give the second board its own boardId and its own entry.`
              : `Flow "${kind}" task entry "${action}" is dispatched to by two boards, ` +
                  `"${holder.boardId}" and "${binding.boardId}". One entry settles against one ` +
                  `ledger; declare a second entry for the second board.`
          );
        }
        // The board hands this entry its rows through the entry's own gate.
        if (entry.from !== undefined && binding.viaEntrySource === true) continue;
        if (entry.from !== undefined) {
          throw new Error(
            `Flow "${kind}" task entry "${action}" declares where it takes tasks from ` +
              `(\`from\`), and board "${binding.boardId}" in the same flow also dispatches to it. ` +
              `One entry runs behind one gate; drop \`from\`, or declare a second entry for the board.`
          );
        }
        if (holder === undefined) {
          gatedBy.set(action, binding);
          gated[action] = { ...binding.gate(entry, action), gatedBy: binding };
        }
        if (address.session !== "per-task") sharedChild.add(action);
      }
      continue;
    }

    throw new Error(
      `Flow "${kind}" reaches block "${block.name}", which dispatches type ` +
        `"${String((address as { type: string }).type)}". A block may dispatch only the types ` +
        `whose trust it can supply — "internal" and "task".`
    );
  }

  if (tasks === undefined) return undefined;
  for (const target of sharedChild) {
    const entry = gated[target];
    if (entry !== undefined && entry.concurrency === undefined) {
      gated[target] = { ...entry, concurrency: "queue" };
    }
  }
  for (const [name, entry] of Object.entries(tasks)) {
    if (gatedBy.has(name)) continue;
    // An entry that names its own source is gated by it: reached from other
    // flows, it reads each task off the ledger the dispatch names.
    // Its senders are other flows, so this walk never sees their session
    // policy: queue it unless the entry chose, as a shared-child entry is, so
    // tasks that land in one child session never interleave.
    if (entry.from !== undefined) {
      const fromGated = { ...entry.from.gate(entry, name), gatedBy: entry.from };
      gated[name] = fromGated.concurrency === undefined ? { ...fromGated, concurrency: "queue" } : fromGated;
      continue;
    }
    throw new Error(
      `Flow "${kind}" declares task entry "${name}", but no task board reachable from the ` +
        `flow dispatches to it. Only a board can dispatch a task — it mints the claim the entry ` +
        `runs under — so an entry without one could never be reached. Add a ` +
        `\`dispatcher({ action: "${name}", session })\` to the \`workers\` of a board the flow ` +
        `reaches, declare where the entry takes tasks from (\`from\`), or remove the entry.`
    );
  }
  return gated;
}

/**
 * Effective storage tuple for a resource installed in a given flow.
 *
 * - `scope` comes from the resource definition.
 * - `ref` is the cell the engine writes: a collection's `pattern` (collections
 *   recognised structurally, as the engine does — any `ref` on one is never
 *   read), otherwise the single resource's canonical key from
 *   `resourceStorageKeys` (`ref`, else the first accessor its definition
 *   appears under). Both come from `types/storage-identity.ts`, the rule the
 *   persistence path uses, so this check cannot key a declaration somewhere
 *   it is never written.
 * - `flowIsolation` defaults to `false`; flow-level `isolateUserState` /
 *   `isolateOrgState` flags promote unset user/org-scoped resources to
 *   isolated. Resource-level declarations always win.
 * - `flowKind` participates only when the effective `flowIsolation` is true.
 */
function effectiveStorageTuple(
  entry: DeclaredResourceEntry,
  accessorKey: string,
  storageKeys: Record<string, string>,
  flowKind: string,
  flowIsolateUserState: boolean,
  flowIsolateOrgState: boolean
): { scope: ResourceScope; ref: string; flowIsolation: boolean; flowKind?: string } {
  const scope = entry.scope as ResourceScope;
  const ref = isCollectionConfig(entry)
    ? entry.pattern
    : storageKeys[accessorKey] ?? accessorKey;

  let flowIsolation = entry.flowIsolation === true;
  if (entry.flowIsolation === undefined) {
    if (scope === "user" && flowIsolateUserState) flowIsolation = true;
    if (scope === "org" && flowIsolateOrgState) flowIsolation = true;
  }

  return {
    scope,
    ref,
    flowIsolation,
    flowKind: flowIsolation ? flowKind : undefined
  };
}

function tupleKey(t: { scope: ResourceScope; ref: string; flowIsolation: boolean; flowKind?: string }): string {
  // JSON-encoded tuple avoids false collisions where adjacent fields could
  // otherwise concatenate ambiguously (e.g. ref="x" + flowIsolation=true +
  // flowKind="y0" colliding with ref="x1y" + flowIsolation=false).
  return JSON.stringify([t.scope, t.ref, t.flowIsolation, t.flowKind ?? null]);
}

/**
 * Validate the flat resource set on a flow at build time. Detects:
 *   - Distinct accessor keys pointing at the same effective storage key
 *     (always a hard error — would silently share storage).
 *   - `flowIsolation: true` on a session-scoped resource (semantically
 *     meaningless; almost certainly a confused author).
 *   - `sharedToLineage: true` outside session scope (same reason: user and
 *     org scope already span every session in a lineage).
 *
 * Same-accessor-key collisions are caught at the `mergeDeclaredResources`
 * layer; this layer only inspects effective tuples.
 */
function validateFlowResources(
  resources: DeclaredResources,
  flowKind: string,
  flowIsolateUserState: boolean,
  flowIsolateOrgState: boolean
): void {
  const seen = new Map<string, { accessor: string; entry: DeclaredResourceEntry }>();
  const storageKeys = resourceStorageKeys(resources);

  for (const [accessor, entry] of Object.entries(resources)) {
    if (accessor === "at") {
      throw new Error(
        `Resource accessor "at" in flow "${flowKind}" is reserved: \`ctx.resources.at({ session })\` names another session. ` +
        `Pick another accessor key.`
      );
    }
    if (accessor === "acrossSessions") {
      throw new Error(
        `Resource accessor "acrossSessions" in flow "${flowKind}" is reserved: \`ctx.resources.acrossSessions()\` reads ` +
        `across the owner's sessions. Pick another accessor key.`
      );
    }

    if (entry.scope === undefined) {
      throw new Error(
        `Resource "${accessor}" declared in flow "${flowKind}" has no intrinsic scope. ` +
        `Set scope: "session" | "user" | "org" via defineResource().`
      );
    }

    if (entry.flowIsolation === true && entry.scope === "session") {
      throw new Error(
        `Resource "${accessor}" in flow "${flowKind}" sets flowIsolation: true on a ` +
        `session-scoped resource. Sessions are intrinsically flow-bound — drop the flag.`
      );
    }

    if (entry.sharedToLineage === true && entry.scope !== "session") {
      throw new Error(
        `Resource "${accessor}" in flow "${flowKind}" sets sharedToLineage: true on a ` +
        `${entry.scope}-scoped resource. That scope already spans every session in a ` +
        `lineage — drop the flag.`
      );
    }

    const tuple = effectiveStorageTuple(
      entry,
      accessor,
      storageKeys,
      flowKind,
      flowIsolateUserState,
      flowIsolateOrgState
    );
    const key = tupleKey(tuple);
    const prior = seen.get(key);
    if (prior !== undefined && prior.entry !== entry) {
      throw new Error(
        `Resource collision in flow "${flowKind}": accessor keys "${prior.accessor}" and ` +
        `"${accessor}" resolve to the same effective storage key (` +
        `scope=${tuple.scope}, ref=${tuple.ref}, flowIsolation=${tuple.flowIsolation}` +
        (tuple.flowKind === undefined ? "" : `, flowKind=${tuple.flowKind}`) +
        `). Pick distinct refs (patterns, for collections) or flowIsolation settings.`
      );
    }
    seen.set(key, { accessor, entry });
  }

  validateWakeEntryOverlap(resources, flowKind);
}

/**
 * Two session collections whose patterns some key matches both must not name
 * different `wakeEntry`s: a write from another session at that key would wake
 * one of the two, picked by declaration order. Nor may a waking single
 * resource sit at a key a waking collection matches with a different entry: a
 * write there wakes the single's entry, never the collection's.
 */
function validateWakeEntryOverlap(resources: DeclaredResources, flowKind: string): void {
  const waking: Array<{ accessor: string; pattern: string; wakeEntry: string }> = [];
  const storageKeys = resourceStorageKeys(resources);
  const wakingSingles: Array<{ accessor: string; key: string; wakeEntry: string }> = [];
  for (const [accessor, entry] of Object.entries(resources)) {
    if (entry === undefined || isCollectionConfig(entry) || entry.scope !== "session" || entry.wakeEntry === undefined) continue;
    wakingSingles.push({ accessor, key: storageKeys[accessor] ?? accessor, wakeEntry: entry.wakeEntry });
  }
  for (const [accessor, entry] of Object.entries(resources)) {
    if (!isCollectionConfig(entry) || entry.scope !== "session" || entry.wakeEntry === undefined) continue;
    for (const prior of waking) {
      if (prior.wakeEntry !== entry.wakeEntry && patternsOverlap(prior.pattern, entry.pattern)) {
        throw new Error(
          `Resource collections "${prior.accessor}" (${prior.pattern}) and "${accessor}" (${entry.pattern}) in flow ` +
          `"${flowKind}" overlap and wake different entries ("${prior.wakeEntry}" and "${entry.wakeEntry}"): a key both ` +
          `match would wake only one. Narrow a pattern or name the same wakeEntry.`
        );
      }
    }
    waking.push({ accessor, pattern: entry.pattern, wakeEntry: entry.wakeEntry });
  }
  for (const single of wakingSingles) {
    const collection = waking.find((c) => c.wakeEntry !== single.wakeEntry && matchesPattern(c.pattern, single.key));
    if (collection === undefined) continue;
    throw new Error(
      `Resource "${single.accessor}" (${single.key}) and "${collection.accessor}" (${collection.pattern}) in flow ` +
      `"${flowKind}" overlap and wake different entries ("${single.wakeEntry}" and "${collection.wakeEntry}"): a write at ` +
      `that key wakes only the resource's. Move the resource's key or name the same wakeEntry.`
    );
  }
}

/**
 * Merge block-declared resources with the flow's own `resources` map.
 *
 * A flow-level entry may repeat a block's accessor only with the block's own
 * `defineResource()` reference — the same rule `mergeDeclaredResources`
 * applies between two blocks. A different definition under that name would
 * otherwise win the merge silently, sending the block's reads and writes to a
 * resource it never declared, with wrong data as the only symptom.
 */
function mergeFlowResourceMap(
  flowResources: AnyResources,
  blockResources: DeclaredResources | undefined,
  flowKind: string
): DeclaredResources | undefined {
  if (flowResources === undefined && blockResources === undefined) return undefined;
  if (flowResources === undefined) return { ...blockResources };
  if (blockResources === undefined) return { ...flowResources };

  // Any different reference under a block's accessor is refused. A
  // `sharedToLineage` mismatch gets its own message (FIX-1068), because it
  // silently changes WHERE a resource stores. `sharedToLineage` decides whether a
  // session-scoped resource resolves against the running session or against the
  // lineage, and a block that declared it — a task board binding its ledger, for
  // instance — built its durability on that answer. Overriding the flag through
  // an accessor-name collision leaves the block claiming rows in one place while
  // the work that must read them looks in another: a parent claims a task in its
  // own session and the child session resolves an empty ledger, which is a silent
  // loop rather than an error. Refused by name, so the author can see which two
  // declarations disagree.
  for (const [accessor, blockEntry] of Object.entries(blockResources)) {
    // Own keys only: `constructor` or `toString` would otherwise read off the
    // prototype and refuse two disjoint maps.
    if (!Object.hasOwn(flowResources, accessor)) continue;
    const flowEntry = (flowResources as DeclaredResources)[accessor];
    if (flowEntry === undefined || flowEntry === blockEntry) continue;
    const blockShared = (blockEntry as { sharedToLineage?: boolean }).sharedToLineage === true;
    const flowShared = (flowEntry as { sharedToLineage?: boolean }).sharedToLineage === true;
    // A lineage mismatch gets the sharper message below; any other difference
    // is the generic reference conflict.
    if (blockShared === flowShared) {
      throw new Error(
        `Resource conflict in flow "${flowKind}": "${accessor}" is declared at flow level ` +
          `with a different defineResource() reference than a block declares. Use the ` +
          `block's reference, or pick a distinct accessor key.`
      );
    }
    throw new Error(
      `Resource "${accessor}" in flow "${flowKind}": the flow-level declaration sets ` +
        `sharedToLineage: ${flowShared}, but a block declared the same accessor with ` +
        `sharedToLineage: ${blockShared}. Letting the flow's declaration win would ` +
        `move the resource between the running session and the lineage without the ` +
        `block knowing — a task board that dispatches would claim tasks in one place while its ` +
        `child session reads an empty ledger and loops. Make the two agree, or give one a ` +
        `distinct accessor name.`
    );
  }

  // Block resources first, then the flow's own entries (shared keys hold the same reference).
  return { ...blockResources, ...flowResources };
}

/**
 * `requireUser: false` is a build-time opt-out from the framework's user-
 * scope identity. Flows that opt out must not declare any user-scope state,
 * `client` projection, or resources — otherwise the runtime would have
 * nowhere to route the read/write. We catch the conflict at registration so
 * authors see one clear error at startup rather than a confusing runtime
 * failure on the first request.
 */
function validateRequireUserFalseConsistency(
  flowKind: string,
  user: UserConfig | undefined,
  resources: DeclaredResources | undefined
): void {
  if (user?.stateSchema !== undefined) {
    throw new Error(
      `Flow "${flowKind}" sets authentication.requireUser: false but declares user.stateSchema. ` +
      `Drop the user-scope state or set authentication.requireUser: true.`
    );
  }
  const userClient = user?.client;
  const userHasClient = userClient !== undefined && (userClient.expose?.length ?? 0) > 0;
  if (userHasClient) {
    throw new Error(
      `Flow "${flowKind}" sets authentication.requireUser: false but declares user.client. ` +
      `Drop user.client or set authentication.requireUser: true.`
    );
  }
  if (resources !== undefined) {
    for (const [accessor, entry] of Object.entries(resources)) {
      if (entry.scope === "user") {
        throw new Error(
          `Flow "${flowKind}" sets authentication.requireUser: false but the resource "${accessor}" ` +
          `is scope: "user". Drop the user-scope resource or set authentication.requireUser: true.`
        );
      }
    }
  }
}

/**
 * Combine `definition.authentication` with an instance override. Field-level
 * merge — instance values win on each individual key but unset keys fall
 * through to the definition. Returns `undefined` only when neither side is
 * set so we don't materialize empty config objects on every flow.
 */
function mergeAuthentication(
  base: AuthenticationConfig | undefined,
  override: AuthenticationConfig | undefined
): AuthenticationConfig | undefined {
  if (base === undefined && override === undefined) return undefined;
  if (base === undefined) return { ...override };
  if (override === undefined) return { ...base };
  return {
    resolvePrincipal: override.resolvePrincipal ?? base.resolvePrincipal,
    defaultUserId: override.defaultUserId ?? base.defaultUserId,
    requireUser: override.requireUser ?? base.requireUser
  };
}

/**
 * When `mcp.enabled === true`, every action that will be exposed via the
 * MCP adapter must carry a non-empty `description`, its own or its block's. The MCP package
 * converts actions into LLM-facing tools; an empty description ships an
 * unusable tool. Catching the omission at registration is preferable to
 * discovering it when an MCP client connects.
 *
 * Per-action exclusion is set on the action itself via
 * `action.mcp.enabled: false`.
 */
function validateMcpConfig(
  flowKind: string,
  mcp: McpConfig | undefined,
  actions: AnyActions
): void {
  if (mcp?.enabled !== true) return;

  for (const [actionName, action] of Object.entries(actions)) {
    if (action.mcp?.enabled === false) continue;

    // `description` is already resolved: the action's own, else its block's.
    if (typeof action.description !== "string" || action.description.trim().length === 0) {
      throw new Error(
        `Flow "${flowKind}" exposes action "${actionName}" via MCP but the action has no ` +
        `description, and neither does its block "${action.block.name}". Give the block a ` +
        `description, or set actions.${actionName}.description when the tool needs wording ` +
        `of its own. It becomes the LLM-facing MCP tool description.`
      );
    }
  }
}

/**
 * Everything a flow instance carries except its address.
 *
 * Split from {@link createFlowInstance} so a definition can be described
 * without being instantiated: `defineFlow` reads this once to populate the
 * callable blueprint's metadata (`actions`, `resources`, `requiresConfig`, …),
 * and a collection definition has no id to instantiate with at that point.
 * Putting the collection-id requirement here would make every collection
 * definition fail before its author could supply an id.
 */
type NormalizedFlowConfig = Omit<
  FlowInstance<AnyActions, AnySession, AnyRequest, AnyUser, AnyOrg>,
  "id" | "config"
> & {
  /**
   * Build-time only: what the reachable blocks require of the bag. Read by
   * both halves below and then dropped: it is derived from the definition,
   * identical for every copy, and read nowhere after the mint has parsed the
   * bag against it, so it does not ride onto the published instance shape.
   */
  requiredFlowConfig: readonly FlowConfigRequirement[];
};

function createFlowInstance(
  definition: AnyFlowDefinition,
  options: AnyFlowInstanceOptions | undefined
): FlowInstance<AnyActions, AnySession, AnyRequest, AnyUser, AnyOrg> {
  const normalized = normalizeFlowConfig(definition, options);
  // Config is per-copy and supplied at the mint, exactly like the id — so it
  // is normalized HERE and never in the blueprint half. See
  // `NormalizedFlowConfig`'s note: a required field parsed at definition time
  // would make every configured definition fail before its author could
  // supply a bag.
  const id = resolveInstanceId(normalized.kind, normalized.cardinality, options?.id);
  // Destructured off rather than spread through: once the bag has been parsed
  // against it, nothing reads it again, and an instance is a published shape.
  const { requiredFlowConfig, ...instanceFields } = normalized;
  return {
    id,
    config: normalizeInstanceConfig(definition, options, normalized.kind, id, requiredFlowConfig),
    ...instanceFields,
    // Copied off the mint options rather than the normalized definition: a
    // blueprint has no plane, and two copies of one kind can be pinned to
    // different organizations.
    ...(options?.ownerPin !== undefined ? { ownerPin: options.ownerPin } : {}),
  };
}

function normalizeFlowConfig(
  definition: AnyFlowDefinition,
  options: AnyFlowInstanceOptions | undefined
): NormalizedFlowConfig {
  rejectTopLevelRequireUser(definition, definition.kind);
  rejectTopLevelRequireUser(options, definition.kind);
  rejectDefinitionOnlyOptions(options, definition.kind);
  rejectInstanceCardinality(options, definition.kind);
  rejectInstanceConfigSchema(options, definition.kind);
  const cardinality = normalizeCardinality(definition.kind, definition.cardinality);

  const authentication = mergeAuthentication(
    definition.authentication,
    options?.authentication
  );

  const requireUser = authentication?.requireUser ?? true;

  const tools = mergeToolsConfig(definition.tools, options?.tools);
  const kind = options?.kind ?? definition.kind;
  const actions = mergeActions(definition.actions, options?.actions, tools);
  warnSilentGeneratorActions(kind, actions);

  const session = mergeConfig(definition.session, options?.session);
  const user = mergeConfig(definition.user, options?.user);
  const org = mergeConfig(definition.org, options?.org);

  validateScopeClientConfig(kind, "session", session as ScopeWithClient | undefined);
  validateScopeClientConfig(kind, "user", user as ScopeWithClient | undefined);
  validateScopeClientConfig(kind, "org", org as ScopeWithClient | undefined);

  const isolateUserState = options?.isolateUserState ?? definition.isolateUserState ?? false;
  const isolateOrgState = options?.isolateOrgState ?? definition.isolateOrgState ?? false;

  // Validate transport configs before any aggregation walks their blocks: an
  // event binding's handler block participates in resource
  // collection, so a malformed binding must be rejected here with a clear
  // message rather than crashing the aggregation (or the tools wrap below).
  //
  // Reading `definition.*` rather than a merge is complete, not a gap — see
  // `rejectDefinitionOnlyOptions`.
  validateWebhookConfig(kind, definition.webhooks);
  validateSchedulesConfig(kind, definition.schedules);

  // Apply flow-level `tools` to each event handler block the same way
  // `mergeActions` does for caller actions, so an event generator handler runs
  // identically to its caller-action twin. Runs after validation (which
  // guarantees a real `block`); a no-op when the flow declares no tools.
  const webhooks = withFlowToolsWebhooks(definition.webhooks, tools);
  const schedules = withFlowToolsSchedules(definition.schedules, tools);

  // The two entry maps a caller cannot name. Validated before any aggregation
  // walks their blocks, like the transport maps above; both get the flow's
  // `tools` like a caller action does. A task entry is then put behind its
  // board's claim gate by the address walk below, so the map the instance
  // carries is not the map the author wrote.
  const declaredInternal = typedEntries(kind, "internal", definition.internal);
  const declaredTaskEntries = typedEntries(kind, "task", definition.task);
  validateEntryMaps(kind, declaredInternal, declaredTaskEntries);
  const internal = withFlowToolsEntries(declaredInternal, tools);
  const declaredTasks = withFlowToolsEntries(declaredTaskEntries, tools);
  rejectReads(kind, definition);
  // A view's block is a root like an action's: its resources register on the
  // flow, and a dispatcher it reaches is checked. It never dispatches (its
  // context refuses), but an unknown address is still a definition error.
  const views = validateViews(kind, definition.views);
  const viewBlocks = Object.values(views ?? {}).map((view) => view.block);

  // Enumerated once by `actionBlocks` and walked by one `walkBlockGraph`, so
  // no collector can see a different edge set (three hand-rolled walks was how
  // a lifecycle observer's board could reach `runAction` while being invisible
  // to the dispatch-target walk). The walk runs twice, from two roots: the
  // entries as authored (dispatch targets, required flow config), then the
  // entries after the task map is rebuilt behind its claim gates (resources).
  // Merged before collection, not after: `FlowInstanceOptions` can replace a
  // `request` lifecycle observer, and the instance returned below runs the
  // merged one. Collecting from `definition.*` would read the blocks the flow was
  // authored with rather than the blocks it will execute — missing an override's
  // declarations, and keeping a replaced block's.
  // `hooks` merges per point: a copy that fills one point keeps the base's others.
  const requestOverride = options?.request as { hooks?: RequestHooksConfig } | undefined;
  const requestMerged = mergeConfig(
    definition.request,
    requestOverride?.hooks === undefined
      ? options?.request
      : ({
          ...requestOverride,
          hooks: { ...(definition.request as { hooks?: RequestHooksConfig } | undefined)?.hooks, ...requestOverride.hooks }
        } as typeof definition.request)
  );
  validateLifecycleHooks(
    kind,
    requestMerged,
    actionCores(actions, declaredInternal, declaredTaskEntries, definition.webhooks, definition.schedules)
  );
  // The request and action lifecycle fills, resolved here; the runtime reads
  // only this. Off the entries as authored: a task entry rebuilt behind its
  // claim gate spreads the entry, so it carries the same `hooks` object.
  // A kit's fills ride the session config it hands the flow (`kitFillsOf`):
  // its request-point fills join the lifecycle fills, the rest the resolver
  // below, each after the flow's own. Their blocks are roots of the walk, so
  // their resources install.
  const kitFills = kitFillsOf(kind, session);
  const kitRequestFills = kitFills.filter((fill) => isRequestPointFill(kind, fill));
  const kitBlockFills = kitFills.filter((fill) => !kitRequestFills.includes(fill));
  const kitFillBlocks = kitFills.map((fill) => fill.block);
  const lifecycleFills = resolveLifecycleFills(
    requestMerged as { hooks?: RequestHooksConfig } | undefined,
    actionCores(actions, declaredInternal, declaredTaskEntries, webhooks, schedules),
    kitRequestFills
  );

  // The address check runs over the reachable closure of every entry as
  // authored: every dispatcher the flow can reach — through composition, a
  // rescue handler, or a tool edge — must name an entry the flow declares. It
  // also produces the task map the instance carries: each task entry rebuilt
  // behind the claim gate of the board whose dispatch addresses it. The roots
  // below are then collected from THAT map, so the gate's own declarations
  // (the board's ledger) count.
  const reachable = walkBlockGraph([
    ...actionBlocks(actions, internal, declaredTasks, webhooks, schedules, requestMerged),
    ...viewBlocks,
    ...kitFillBlocks
  ]);

  const task = resolveDispatchTargets(kind, reachable, internal, declaredTasks);

  // Off the walk, not off the action roots below: a block that reads
  // `ctx.flow.config` may reach the flow only as a generator's static tool,
  // and would be invisible to a root-based collection.
  const requiredFlowConfig = collectRequiredFlowConfig(
    kind,
    reachable,
    definition.configSchema !== undefined
  );

  const declaredBlocks = [
    ...actionBlocks(actions, internal, task, webhooks, schedules, requestMerged),
    ...viewBlocks,
    ...kitFillBlocks
  ];

  // Resources are collected off the same walk, taken from `declaredBlocks`
  // (the rebuilt task map, so a board's claim gate and its ledger count).
  // Composition already bubbles a child's declarations into its parent; the
  // walk adds the one edge that does not bubble — a generator's static
  // `tools` array — so a block reached only as a tool still lands its
  // resources on `ctx.resources` (FIX-1578). A block reachable both ways is
  // merged twice under the same `defineResource()` reference, which dedupes.
  const declaredReachable = walkBlockGraph(declaredBlocks);
  const blockResources = collectBlockResources(declaredReachable);
  // Off the same walk: every scope-state declaration the flow reaches, merged
  // into the schema each scope's reads fill defaults from. Refuses here, at
  // definition, when two of them disagree on a field.
  const scopeStateSchemas = mergeFlowScopeStateSchemas(kind, { session, user, org }, declaredReachable);
  // Off the same walk: every hook the flow reaches, registered by identity,
  // and each declaration's fills in order. Refuses here, at definition, a
  // second hook with one name and a fill on a block that does not declare it.
  const hookFills = resolveHookFills(kind, declaredReachable, kitBlockFills);
  const flowOwnResources = options?.resources ?? definition.resources;
  // Accessor keys declared in the flow's OWN `resources` map, captured before
  // block-tree/capability resources bubble up and merge in (FIX-688). The
  // block-dispatch prefetch hook uses this to distinguish flow-level
  // declarations (no per-block load trigger) from block-level ones.
  const flowLevelResourceKeys: ReadonlySet<string> = new Set(
    Object.keys(flowOwnResources ?? {})
  );
  // A lazy single resource has no per-block load trigger at flow level — its
  // load can only be driven by the block that declares it. Reject it here so
  // the misconfiguration surfaces at build time, not as a silently-never-loaded
  // resource at runtime. Lazy collections are allowed at flow level.
  for (const [key, entry] of Object.entries(flowOwnResources ?? {})) {
    if (
      !isDefinedResourceCollection(entry) &&
      (entry as { prefetchMode?: string }).prefetchMode === "lazy"
    ) {
      throw new Error(
        `Single-resource '${key}' declared at flow level cannot be prefetchMode: 'lazy' — flow-level declarations have no per-block load trigger. Declare it on the specific block that needs it, or use prefetchMode: 'eager'.`
      );
    }
  }
  const mergedResources = mergeFlowResourceMap(flowOwnResources, blockResources, kind);

  if (mergedResources !== undefined) {
    validateFlowResources(mergedResources, kind, isolateUserState, isolateOrgState);
  }

  if (!requireUser) {
    validateRequireUserFalseConsistency(kind, user, mergedResources);
  }

  const mcp = definition.mcp;
  validateMcpConfig(kind, mcp, actions);

  // Reject reserved/unknown concurrency policies at definition time, the same
  // way schedules reject a reserved `onOverlap`. Validate the flow-level
  // default (merged with any instance override) and every per-action override.
  // `actions` is already the merged map, so per-action overrides supplied via
  // `options.actions` are covered by the loop.
  validateConcurrencyConfig(`Flow "${kind}" request default`, requestMerged?.concurrency);
  for (const [actionName, action] of Object.entries(actions)) {
    validateConcurrencyConfig(`Flow "${kind}" action "${actionName}"`, action.concurrency);
  }


  return {
    kind,
    ...(definition.description !== undefined ? { description: definition.description } : {}),
    cardinality,
    requireUser,
    requiredFlowConfig,
    authentication,
    actions,
    ...(internal !== undefined ? { internal: { actions: internal } } : {}),
    ...(task !== undefined ? { task: { actions: task } } : {}),
    ...(views !== undefined ? { views } : {}),
    session,
    request: requestMerged,
    user,
    org,
    resources: mergedResources,
    flowLevelResourceKeys,
    tools,
    voice: options?.voice ?? definition.voice,
    mcp,
    webhooks,
    schedules,
    ...(definition.resourceVisibility !== undefined ? { resourceVisibility: definition.resourceVisibility } : {}),
    tokenCounter: options?.tokenCounter ?? definition.tokenCounter,
    costEstimator: options?.costEstimator ?? definition.costEstimator,
    isolateUserState,
    isolateOrgState,
    scopeStateSchemas,
    hookFills,
    lifecycleFills
  };
}

export function defineFlow<
  const TActions extends Record<string, ActionEntry>,
  const TSession extends SessionConfig | undefined = SessionConfig | undefined,
  const TRequest extends RequestConfig | undefined = RequestConfig | undefined,
  const TUser extends UserConfig | undefined = UserConfig | undefined,
  const TOrg extends OrgConfig | undefined = OrgConfig | undefined,
  const TResources extends Record<string, DeclaredResourceEntry> = Record<string, DeclaredResourceEntry>,
  TConfigSchema extends ZodTypeAny | undefined = undefined
>(
  definition: FlowDefinition<TActions, TSession, TRequest, TUser, TOrg, TResources, TConfigSchema>
): FlowType<NormalizedActions<TActions>, TSession, TRequest, TUser, TOrg, TResources, TConfigSchema> {
  const normalizedDefinition: AnyFlowDefinition = {
    ...definition
  };

  const flowFactory = ((options?: AnyFlowInstanceOptions) =>
    createFlowInstance(normalizedDefinition, options)) as FlowType<
    NormalizedActions<TActions>,
    TSession,
    TRequest,
    TUser,
    TOrg,
    TResources,
    TConfigSchema
  >;

  // The blueprint's metadata, read off the normalized config rather than a
  // minted instance: a collection definition is describable — its actions,
  // resources and policy are all known — without any instance existing yet.
  const baseInstance = normalizeFlowConfig(normalizedDefinition, undefined);

  // The blueprint's bag, from ONE probe of the declared schema against `{}` —
  // the same value a bagless mint gets, so a blueprint and `flow()` never
  // diverge. On failure it falls back to the frozen empty object and says so
  // through `requiresConfig` rather than throwing: a required field is
  // supplied at the mint, and throwing here would make the definition itself
  // unwritable.
  //
  // The probe runs the block check too, so there is one rule and not two:
  // "could this flow run with the bag it would have if nobody supplied one?"
  const configSchema = normalizedDefinition.configSchema;
  const probe = configSchema === undefined
    ? undefined
    : closeConfigSchema(normalizedDefinition.kind, configSchema).safeParse({});
  const probedConfig =
    probe !== undefined && probe.success
      ? Object.freeze(probe.data as Record<string, unknown>)
      : EMPTY_FLOW_CONFIG;
  const requiresConfig =
    (probe !== undefined && !probe.success) ||
    findFlowConfigMismatch(
      probedConfig as Record<string, unknown>,
      baseInstance.requiredFlowConfig
    ) !== undefined;

  return Object.assign(flowFactory, {
    kind: normalizedDefinition.kind,
    cardinality: baseInstance.cardinality,
    requireUser: baseInstance.requireUser,
    config: probedConfig,
    requiresConfig,
    authentication: baseInstance.authentication,
    actions: baseInstance.actions as NormalizedActions<TActions>,
    // Mirrored for the same reason `requiresConfig` is: this blueprint is read
    // directly, and a missing map reads as an absent feature rather than as an
    // unmirrored one.
    ...(baseInstance.internal !== undefined ? { internal: baseInstance.internal } : {}),
    ...(baseInstance.task !== undefined ? { task: baseInstance.task } : {}),
    ...(baseInstance.views !== undefined ? { views: baseInstance.views } : {}),
    session: baseInstance.session as TSession,
    request: baseInstance.request as TRequest,
    user: baseInstance.user as TUser,
    org: baseInstance.org as TOrg,
    resources: baseInstance.resources as TResources | undefined,
    tools: baseInstance.tools,
    voice: baseInstance.voice,
    mcp: baseInstance.mcp,
    webhooks: baseInstance.webhooks,
    schedules: baseInstance.schedules,
    ...(baseInstance.resourceVisibility !== undefined ? { resourceVisibility: baseInstance.resourceVisibility } : {}),
    tokenCounter: baseInstance.tokenCounter,
    costEstimator: baseInstance.costEstimator,
    isolateUserState: baseInstance.isolateUserState,
    isolateOrgState: baseInstance.isolateOrgState,
    flowLevelResourceKeys: baseInstance.flowLevelResourceKeys,
    // Mirrored so a blueprint the registry admits in place of an instance
    // fills its blocks' defaults like a minted copy does.
    scopeStateSchemas: baseInstance.scopeStateSchemas,
    ...(baseInstance.hookFills !== undefined ? { hookFills: baseInstance.hookFills } : {}),
    ...(baseInstance.lifecycleFills !== undefined ? { lifecycleFills: baseInstance.lifecycleFills } : {})
  });
}
