/**
 * The worker factory: a worker record becomes one addressable, configured copy of
 * a flow the app already defined. The worker flows are checked against the worker
 * contract first (`worker-flow-contract.ts`), and any problem refuses the whole
 * call. Every record's settings then meet its flow's closed `configSchema`, which
 * is the only gatekeeper: a flow that cannot take them refuses at boot instead of
 * hiring a worker that silently lost a setting.
 */

import type {
  ActionConfig,
  BlockDefinition,
  DeclaredResourceEntry,
  FlowInstance,
  FlowType,
  OrgConfig,
  RequestConfig,
  SessionConfig,
  UserConfig
} from "@flow-state-dev/core/types";
import type { DeclaredResources } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { ZodTypeAny } from "zod";
import {
  INSTRUCTIONS_KEY,
  PACKAGES_KEY,
  REFUSED_PERSONA_KEY,
  REFUSED_PERSONA_KEY_MESSAGE,
  REFUSED_WORKER_ID_KEY_MESSAGE,
  REFUSED_WORKER_PACKAGES_KEY_MESSAGE,
  REFUSED_WORKER_SKILLS_KEY_MESSAGE,
  REFUSED_WORKER_TOOLS_KEY_MESSAGE,
  REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE,
  WORKER_ID_KEY,
  WORKER_PACKAGES_KEY,
  WORKER_SKILLS_KEY,
  WORKER_TOOLS_KEY,
  TEAM_INSTRUCTIONS_KEY,
  colocatedResourceMessage,
  oneNameMessage,
  type WorkerManifest
} from "./manifest";
import { AGENT_FLOW, defineAgentWorkerFlow } from "./agent-worker-flow";
import { readDeclaredFlow } from "./declared-flow";
import {
  WORKER_RESOURCES_KEY,
  parseWorkerResources,
  resolveWorkerResources,
  verifyWorkerNarrowing,
  type WorkerResourceGrant
} from "./worker-resources";
import {
  WORKER_REFERENCES_KEY,
  applyReferenceWall,
  verifyWorkerReferenceWall
} from "./worker-references";
import { heldPackageProblems, resolveHeldPackages } from "./worker-packages";
import { CONTRACT_KEYS, undeclaredSettings, workerFlowProblems } from "./worker-flow-contract";
import { isWorkerFlowBuilder, needsProjectRemoved, retiredSetting, type RetiredSetting, type WorkerFlowBuilder } from "./workers/worker-flow";
import { builtInRolesOf, type WorkerRole } from "./worker-roles";

/**
 * The keys the factory itself reads. Everything else is the worker's settings.
 * `name` and `userSession` are for the app to read off the roster. `resources`,
 * `references` and `packages` tell this step what to mint the worker with, so a
 * flow that declares a setting of one of those names never receives it.
 */
const RESERVED_KEYS = [
  "flow",
  "description",
  "name",
  "userSession",
  WORKER_RESOURCES_KEY,
  WORKER_REFERENCES_KEY,
  PACKAGES_KEY
] as const;

/**
 * The stock `agent` flow, built once for the life of the module. An app replaces
 * it with `workerFlows: { agent: defineAgentWorkerFlow({ ... }) }`.
 */
const builtInAgentWorkerFlow = defineAgentWorkerFlow() as unknown as AnyFlowType;

/**
 * One entry of {@link HireOptions.workerFlows}: a flow, a flow with options, or a
 * `workerFlow(...)` builder the installation builds on itself.
 *
 * - `standardOnly` keeps the flow for the workers the app's files declare.
 * - `roles` is what the flow does beside taking a user's message: `contributor`,
 *   `manager` or `coordinator` ({@link WorkerRole}). The hire checks each role's
 *   entries, and refuses a role's entry on a flow that doesn't declare the role.
 *   Omitted, a built-in flow declares its own and any other has none.
 * - `showSettings` names the only settings whose values a user sees on `roster()`.
 * - `retiredSettings` names settings the flow no longer takes: a stored worker
 *   that set one reads without it, and a hire or an edit naming one is refused.
 */
export type WorkerFlowEntry =
  | AnyFlowType
  | {
      flow: AnyFlowType;
      standardOnly?: boolean;
      roles?: readonly WorkerRole[];
      showSettings?: readonly string[];
      retiredSettings?: readonly (string | RetiredSetting)[];
    }
  | WorkerFlowBuilder;

/** One worker flow as a hire resolves a `flow:` against it. */
export type ResolvedWorkerFlow = {
  flow: AnyFlowType;
  standardOnly: boolean;
  roles: readonly WorkerRole[];
  showSettings: readonly string[];
  retiredSettings: readonly RetiredSetting[];
};

/**
 * The worker flows a hire resolves a `flow:` against: the app's map over the
 * built-in `agent`, so the app's own `agent` wins. Unchecked: run
 * {@link checkWorkerFlows} before any worker runs.
 */
export function resolveWorkerFlows(
  workerFlows: HireOptions["workerFlows"]
): Record<string, ResolvedWorkerFlow> {
  const all: Record<string, WorkerFlowEntry> = { [AGENT_FLOW]: builtInAgentWorkerFlow, ...workerFlows };
  const resolved: Record<string, ResolvedWorkerFlow> = {};
  for (const [name, entry] of Object.entries(all)) {
    // A removed option is refused by name, never ignored.
    if (typeof entry === "object" && entry !== null && Object.hasOwn(entry, "needsProject")) throw needsProjectRemoved(`Worker flow "${name}"`);
    if (isWorkerFlowBuilder(entry)) {
      throw new Error(
        `Worker flow "${name}" is a workerFlow(...) builder, which is built on an installation: ` +
          `pass it to createWorkerInstallation({ workerFlows }).`
      );
    }
    resolved[name] =
      typeof entry === "function"
        ? { flow: entry, standardOnly: false, roles: builtInRolesOf(entry) ?? [], showSettings: [], retiredSettings: [] }
        : {
            flow: entry.flow,
            standardOnly: entry.standardOnly === true,
            roles: entry.roles ?? builtInRolesOf(entry.flow) ?? [],
            showSettings: [...(entry.showSettings ?? [])],
            retiredSettings: (entry.retiredSettings ?? []).map(retiredSetting)
          };
  }
  return resolved;
}

/**
 * Each flow's contract problems, by the name, roles and shown settings it was
 * registered under, so a flow is checked once per registration however many
 * hires resolve against it.
 */
const contractVerdicts = new WeakMap<object, Map<string, readonly string[]>>();

function contractProblemsOf(name: string, { flow, roles, showSettings }: ResolvedWorkerFlow): readonly string[] {
  let byRegistration = contractVerdicts.get(flow);
  if (byRegistration === undefined) {
    byRegistration = new Map();
    contractVerdicts.set(flow, byRegistration);
  }
  const key = JSON.stringify([name, roles, showSettings]);
  let problems = byRegistration.get(key);
  if (problems === undefined) {
    problems = [...workerFlowProblems(name, flow as never, roles), ...showSettingsProblems(name, flow, showSettings)];
    byRegistration.set(key, problems);
  }
  return problems;
}

/**
 * Why a flow's `showSettings` can't stand. A shown value reaches a browser, so
 * only a setting the flow itself declares may be shown.
 */
function showSettingsProblems(name: string, flow: AnyFlowType, showSettings: readonly string[]): string[] {
  const problems: string[] = [];
  const own: string[] = [];
  for (const key of showSettings) {
    if (CONTRACT_KEYS.includes(key)) {
      problems.push(`worker flow "${name}" shows "${key}", but "${key}" is part of every worker's configuration, not a setting the flow owns`);
    } else if ((RESERVED_KEYS as readonly string[]).includes(key) || key === REFUSED_PERSONA_KEY) {
      problems.push(`worker flow "${name}" shows "${key}", but "${key}" is read by the hire and never reaches a flow as a setting`);
    } else {
      own.push(key);
    }
  }
  for (const key of undeclaredSettings(flow as never, own)) {
    problems.push(`worker flow "${name}" shows "${key}", but "${key}" is not a setting flow "${name}" declares in its configSchema`);
  }
  return problems;
}

/** Refuse unless every worker flow meets the contract, naming every problem with every flow in one error. */
export function checkWorkerFlows(flows: Record<string, ResolvedWorkerFlow>): void {
  const refused: string[] = [];
  const problems: string[] = [];
  for (const name of Object.keys(flows).sort()) {
    const found = contractProblemsOf(name, flows[name]!);
    if (found.length === 0) continue;
    refused.push(name);
    problems.push(...found);
  }
  if (problems.length === 0) return;
  throw new Error(
    `hireWorkforce refused ${refused.length} worker flow${refused.length === 1 ? "" : "s"} ` +
      `(${refused.map((name) => `"${name}"`).join(", ")}); nothing was hired:\n  - ${problems.join("\n  - ")}`
  );
}

function availableFlows(flowNames: readonly string[]): string {
  return flowNames.length > 0 ? flowNames.map((k) => `"${k}"`).join(", ") : "(none)";
}

function missingFlowReason(flow: string, available: string): string {
  return `names flow "${flow}", which is not in the worker flows passed to hireWorkforce. Worker flows passed: ${available}`;
}

/**
 * Why a hired worker can't run on `flow`: the app keeps it for
 * the workers its files define. `defaulted` when the worker named no flow and
 * `agent` is the default it fell to.
 */
export function standardOnlyReason(flow: string, defaulted: boolean): string {
  return (
    `${defaulted ? `names no flow, so it runs on "${flow}"` : `names flow "${flow}"`}, which this ` +
    `app keeps for declared workers, the ones its WORKER.md files define. A hired worker can't run ` +
    `on it`
  );
}

function hireRefusalMessage(refused: number, total: number, problems: readonly string[]): string {
  return (
    `hireWorkforce refused ${refused} of ${total} worker${total === 1 ? "" : "s"}; ` +
    `nothing was hired:\n  - ${problems.join("\n  - ")}`
  );
}

/**
 * The reasons a one-worker mint refused `workerId` for, without the header or the
 * worker's name that {@link hireRefusalMessage} puts in front.
 *
 * @param error What the hire threw.
 * @param workerId The one worker it was given.
 * @returns The reasons, or the whole message when it isn't a hire refusal.
 */
export function hireRefusalReasons(error: unknown, workerId: string): string[] {
  const message = errorText(error);
  const [head, ...lines] = message.split("\n  - ");
  if (!head?.startsWith("hireWorkforce refused") || lines.length === 0) return [message];
  const prefix = `worker "${workerId}" — `;
  return lines.map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line));
}

export interface HireOptions {
  /**
   * The app's worker flows, by name: `defineFlow(...)` results, or
   * `{ flow, standardOnly: true }` for a flow kept for the workers the app's
   * WORKER.md files define. A record's `flow` names one.
   *
   * Every flow, the built-in `agent` included, is checked against the worker
   * contract before any worker is hired (`workerFlowProblems`), and one problem
   * refuses the whole call. Optional: `agent` is always available, and a flow
   * passed under `agent` replaces it for every worker.
   */
  workerFlows?: Record<string, WorkerFlowEntry>;

  /**
   * The blocks each worker's own folders register, keyed by worker id and then by
   * block name: `fsdev gen`'s `workerBlocks` export. Registering a block makes its
   * name resolvable, ahead of the app's catalog; only the worker's `tools:` lets it
   * call one.
   *
   * A block here may use a store the flow has but not declare one, because a flow's
   * resources are shared by every worker of it ({@link colocatedResourceMessage}).
   */
  workerBlocks?: Record<string, Record<string, BlockDefinition<any, any>>>;

  /**
   * The blocks each package carries, keyed by the package's address and then by
   * block name: `fsdev gen`'s `packageBlocks` export. They reach only the workers
   * that hold the package, never a worker flow's catalog. A holder with no `tools:`
   * line can call every block in it; one with a `tools:` line can call the ones it
   * lists. Omitted, a held package brings its instructions and no tools.
   */
  packageBlocks?: Record<string, Record<string, BlockDefinition<any, any>>>;


  /**
   * The documents this app declared, keyed by ref: the map
   * `resourcesFromDocs(documents)` returns. A worker's `resources:` grant narrows
   * only the entries of its flow's map that this names, and leaves boards and stores
   * alone. The app names them because guessing a document from an entry's shape
   * would make a permission rest on a heuristic.
   *
   * Call `resourcesFromDocs` once and give the worker flow the same map: a second
   * call makes new definitions, which are refused as a different resource.
   *
   * Read only for a worker that declares `resources:`, which is refused when this
   * is absent.
   */
  documents?: DeclaredResources;

  /**
   * The references this app declared, keyed by ref: the map
   * `referencesFromDocs(references)` returns. A worker reaches the references at or
   * above its place in the tree and no others, whether or not it declares
   * `references:`, which can only narrow that further.
   *
   * Call `referencesFromDocs` once and give the worker flow the same map: a second
   * call makes new definitions, so a reference exposed under another key goes
   * unnoticed and the check on the built worker is skipped.
   *
   * Absent, no wall applies, and a worker flow that holds a reference is refused. A
   * ref in both this map and {@link HireOptions.documents} is refused.
   */
  references?: DeclaredResources;
}

/** The type arguments every `FlowOf` shares: any actions, scopes and resources. */
type WideFlowType<TConfigSchema extends ZodTypeAny | undefined> = FlowType<
  Record<string, ActionConfig>,
  SessionConfig | undefined,
  RequestConfig | undefined,
  UserConfig | undefined,
  OrgConfig | undefined,
  Record<string, DeclaredResourceEntry>,
  TConfigSchema
>;

/**
 * A flow whose settings schema is `TConfigSchema`, whatever it declares elsewhere.
 *
 * The call signature is re-declared as a method so it is checked bivariantly:
 * under `strictFunctionTypes`, a flow that declares a session takes narrower
 * options than the wide ones, and `defineFlow(...)` itself would not be accepted.
 * `Omit<…, never>` keeps the properties and drops the original call signature,
 * which an intersection with `WideFlowType` would keep. `bivariantCall` is a
 * type-only name.
 */
type FlowOf<TConfigSchema extends ZodTypeAny | undefined> = Omit<WideFlowType<TConfigSchema>, never> &
  {
    bivariantCall(
      options?: Parameters<WideFlowType<TConfigSchema>>[0]
    ): ReturnType<WideFlowType<TConfigSchema>>;
  }["bivariantCall"];

/**
 * A flow that declares settings, or one that declares none. Do not collapse the
 * union: the settings schema sits in an invariant position, so neither half
 * accepts the other's flows. Bare `FlowType` pins `TConfigSchema` to `undefined`
 * and rejects a configured flow; `FlowOf<ZodTypeAny>` alone rejects one with no
 * settings.
 */
type AnyFlowType = FlowOf<ZodTypeAny> | FlowOf<undefined>;

/**
 * The one unsound cast: a flow's bag type belongs to its definition, while a
 * roster's settings are data of unknown shape. The flow's `configSchema` checks
 * them at the mint, per worker.
 */
function minter(
  flow: AnyFlowType
): (options: {
  id: string;
  config?: Record<string, unknown>;
  resources?: DeclaredResources;
}) => FlowInstance {
  return flow as unknown as (options: {
    id: string;
    config?: Record<string, unknown>;
    resources?: DeclaredResources;
  }) => FlowInstance;
}

function settingsOf(manifest: WorkerManifest): Record<string, unknown> {
  const settings: Record<string, unknown> = { ...manifest.declared };
  for (const key of RESERVED_KEYS) delete settings[key];
  return settings;
}

/**
 * Every reason one worker's own block registry cannot be used. Checks the whole
 * registry, not just the names the worker declared, so a broken one is refused
 * whichever blocks `tools:` names.
 */
function workerBlockProblems(registry: Record<string, BlockDefinition<any, any>>): string[] {
  const problems: string[] = [];
  for (const [key, block] of Object.entries(registry)) {
    const blockName = (block as { name?: unknown }).name;
    if (typeof blockName === "string" && blockName !== key) {
      problems.push(oneNameMessage(key, blockName, "This worker's own folder"));
    }
    const declared = (block as { declaredResources?: Record<string, unknown> }).declaredResources;
    const accessors = declared === undefined ? [] : Object.keys(declared);
    if (accessors.length > 0) problems.push(colocatedResourceMessage(key, accessors));
  }
  return problems;
}

/**
 * Split a worker's declared tool names by where each one resolved. The worker's
 * registry answers before the app's catalog: a name found there becomes a live
 * block, and the rest stay names, which the worker flow checks against its catalog.
 * A `tools:` that is not an array of strings is returned as written, for the
 * flow's schema to refuse.
 */
function resolveDeclaredTools(
  declared: unknown,
  registry: Record<string, BlockDefinition<any, any>>
): { catalogNames: unknown; workerTools: Array<BlockDefinition<any, any>> } {
  if (!Array.isArray(declared) || declared.some((name) => typeof name !== "string")) {
    return { catalogNames: declared, workerTools: [] };
  }
  const catalogNames: string[] = [];
  const workerTools: Array<BlockDefinition<any, any>> = [];
  for (const name of declared as string[]) {
    if (Object.hasOwn(registry, name)) workerTools.push(registry[name]!);
    else catalogNames.push(name);
  }
  return { catalogNames, workerTools };
}

/**
 * Build the configured flow copy each worker record runs as, without registering
 * any: what a worker's configuration is checked against when it is saved and on
 * every turn (`createWorkerInstallation`).
 *
 * @param manifests The roster, from the loader or hand-built.
 * @param options See {@link HireOptions}.
 * @returns One `FlowInstance` per record, ordered by id. Not for registering.
 * @throws If a worker flow misses the contract (naming every problem with
 *   every flow), or if any record cannot be hired (naming every bad worker).
 */
export function mintWorkers(
  manifests: WorkerManifest[],
  options: HireOptions = {}
): FlowInstance[] {
  const flows = resolveWorkerFlows(options.workerFlows);

  // Before any record: a flow that misses the contract refuses the call even for an empty roster.
  checkWorkerFlows(flows);

  // Checked here as well as at the loader, which a hand-built catalog never
  // passes. Thrown, not collected: it is the app's wiring, not one worker's file.
  const bothFlows = Object.keys(options.references ?? {}).filter((ref) =>
    Object.hasOwn(options.documents ?? {}, ref)
  );
  if (bothFlows.length > 0) {
    throw new Error(
      `hireWorkforce was given ${bothFlows.map((ref) => `"${ref}"`).join(", ")} as both a ` +
        `document and a reference. One ref is one accessor, and the two behave differently — a ` +
        `reference is read from its file and sealed, a document seeds a resource and then evolves — ` +
        `so whichever won would be a coin flip. Keep one: leave the file in \`resources/\`, or ` +
        `move it to \`references/\`.`
    );
  }

  const available = availableFlows(Object.keys(flows));

  const ordered = [...manifests].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const workers: FlowInstance[] = [];
  const problems: string[] = [];
  // Counted apart from `problems`: one worker can contribute several reasons.
  const refusedWorkers = new Set<string>();
  const seen = new Set<string>();
  const workerBlocks = options.workerBlocks ?? {};
  const packageBlocks = options.packageBlocks ?? {};

  for (const manifest of ordered) {
    const refuse = (reason: string): void => {
      problems.push(`worker "${manifest.id}" — ${reason}`);
      refusedWorkers.add(manifest.id);
    };

    // Caught here as well as at the registry, so it is reported with the other roster problems.
    if (seen.has(manifest.id)) {
      refuse("declared twice in this roster; a worker's id is its address and must be unique");
      continue;
    }
    seen.add(manifest.id);

    const settings = settingsOf(manifest);

    // The keys this step imposes, and `persona`, are refused here as well as in the
    // loader, which a hand-built roster never passes. Left alone, a flow whose
    // `configSchema` declares the key would accept an authored value with no error.
    if (Object.hasOwn(settings, REFUSED_PERSONA_KEY)) {
      refuse(REFUSED_PERSONA_KEY_MESSAGE);
      continue;
    }

    if (Object.hasOwn(settings, WORKER_SKILLS_KEY)) {
      refuse(REFUSED_WORKER_SKILLS_KEY_MESSAGE);
      continue;
    }

    if (Object.hasOwn(settings, TEAM_INSTRUCTIONS_KEY)) {
      refuse(REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE);
      continue;
    }

    if (Object.hasOwn(settings, WORKER_TOOLS_KEY)) {
      refuse(REFUSED_WORKER_TOOLS_KEY_MESSAGE);
      continue;
    }

    if (Object.hasOwn(settings, WORKER_PACKAGES_KEY)) {
      refuse(REFUSED_WORKER_PACKAGES_KEY_MESSAGE);
      continue;
    }

    // An authored `workerId` would let a worker sign what it files or posts as another worker.
    if (Object.hasOwn(settings, WORKER_ID_KEY)) {
      refuse(REFUSED_WORKER_ID_KEY_MESSAGE);
      continue;
    }

    // Whitespace is not instructions. Handing it over as an empty setting would
    // refuse every worker with no body whose flow doesn't declare `instructions`.
    if (manifest.body.trim().length > 0) {
      if (Object.hasOwn(settings, INSTRUCTIONS_KEY)) {
        refuse(
          `declares "${INSTRUCTIONS_KEY}" in its frontmatter and carries a body — two sources for ` +
            `one setting, and there is no precedence rule. Remove one: a worker's instructions are ` +
            `handed to its flow as "${INSTRUCTIONS_KEY}".`
        );
        continue;
      }
      settings[INSTRUCTIONS_KEY] = manifest.body;
    }

    const declaredFlow = readDeclaredFlow(manifest.declared, AGENT_FLOW);

    if ("refused" in declaredFlow && declaredFlow.refused === "blank") {
      // Whitespace is a mistake, so it is refused rather than read as "use the default".
      refuse("declares an empty `flow:`, which names no worker flow. Remove the key to hire on the built-in `agent` worker flow, or name a worker flow you passed");
      continue;
    }

    if ("refused" in declaredFlow) {
      // `flow:`, `flow: null`, or a value that is no string: refused too, not defaulted.
      refuse(
        `declares \`flow:\` as ${JSON.stringify(declaredFlow.value)}, which names no worker flow. ` +
          "Remove the key to hire on the built-in `agent` worker flow, or name a worker flow you passed"
      );
      continue;
    }

    // Absent (no `flow` key at all) has already resolved to the built-in.
    const flow = declaredFlow.kind;

    // `hasOwn`, because `flow` is author-supplied and `flows["constructor"]` would resolve off the prototype.
    const entry = Object.hasOwn(flows, flow) ? flows[flow] : undefined;
    if (entry === undefined) {
      refuse(missingFlowReason(flow, available));
      continue;
    }

    const factory = entry.flow;

    // Imposed on every record, empty or not. Checking first whether the flow
    // declares the key would hire a worker whose skills are silently dropped.
    settings[WORKER_SKILLS_KEY] = manifest.skills ?? [];

    // Imposed on every record: the flow's id is kept off the block context, so
    // this is how a block inside the worker knows which worker it runs in.
    settings[WORKER_ID_KEY] = manifest.id;

    // Only when the record carries them: a team that wrote nothing and a team
    // with no file both mean the worker is told nothing extra, and `""` would be
    // a value the flow sees. Whitespace is checked for hand-built rosters.
    if (
      typeof manifest.teamInstructions === "string" &&
      manifest.teamInstructions.trim().length > 0
    ) {
      settings[TEAM_INSTRUCTIONS_KEY] = manifest.teamInstructions;
    }

    // The worker's own block registry, and the names its file resolved out of it.
    const registry = workerBlocks[manifest.id] ?? {};
    const registryProblems = workerBlockProblems(registry);
    if (registryProblems.length > 0) {
      for (const problem of registryProblems) refuse(problem);
      continue;
    }
    // The packages this worker holds. Their blocks count as the worker's own when
    // its `tools:` line is resolved. This step cannot see a worker flow's catalog,
    // so a package block that is also a catalog key is refused by the flow at its mint.
    const { held, problems: heldProblems } = resolveHeldPackages(
      manifest.id,
      manifest.declared[PACKAGES_KEY],
      manifest.packages,
      packageBlocks
    );
    const packageProblems = [...heldProblems, ...heldPackageProblems(held, registry)];
    if (packageProblems.length > 0) {
      for (const problem of packageProblems) refuse(problem);
      continue;
    }
    const withPackages = { ...registry };
    for (const { blocks } of held) Object.assign(withPackages, blocks);

    const { catalogNames, workerTools } = resolveDeclaredTools(settings["tools"], withPackages);
    // Only a record that wrote a `tools:` line carries the key onward, even when
    // every name moved to `workerTools`. The built-in worker flow reads an unset
    // `tools` as "grant what the file picked" and a set one as "grant exactly this
    // line", so never fill in an omitted one.
    if (Object.hasOwn(settings, "tools")) settings["tools"] = catalogNames;
    settings[WORKER_TOOLS_KEY] = workerTools;

    // Only for a worker that holds one: absent, never an empty list.
    if (held.length > 0) {
      settings[WORKER_PACKAGES_KEY] = held.map(({ manifest: pkg, blocks }) => ({
        name: pkg.name,
        path: pkg.path,
        ...(pkg.instructions === undefined ? {} : { instructions: pkg.instructions }),
        tools: Object.values(blocks)
      }));
    }

    // The worker's document allowlist. The map is passed only for a record that
    // declares the key: a minted worker's `resources` option replaces the flow-level
    // map, so an empty one would lock the worker out of everything.
    let workerResources: DeclaredResources | undefined;
    let workerGrants: readonly WorkerResourceGrant[] = [];
    // Whether the worker narrowed its documents, not whether it has a map: the
    // reference wall below gives a map to workers that declared no `resources:`.
    const narrowedDocuments = Object.hasOwn(manifest.declared, WORKER_RESOURCES_KEY);
    if (narrowedDocuments) {
      const parsed = parseWorkerResources(manifest.declared[WORKER_RESOURCES_KEY]);
      if (parsed.problems.length > 0) {
        for (const problem of parsed.problems) refuse(problem);
        continue;
      }
      const workerFlowResources = (factory.resources ?? {}) as DeclaredResources;
      const resolved = resolveWorkerResources({
        grants: parsed.grants ?? [],
        catalog: options.documents,
        workerFlowResources,
        // Only the flow-level keys: falling back to every key would copy the flow's
        // block resources onto the worker's map, where they would override the blocks.
        flowLevelKeys: factory.flowLevelResourceKeys ?? new Set<string>(),
        kind: flow
      });
      if (resolved.problems.length > 0) {
        for (const problem of resolved.problems) refuse(problem);
        continue;
      }
      workerResources = resolved.resources;
      workerGrants = parsed.grants ?? [];
    }

    // The reference wall. It is a boundary, so it runs for every worker, whether
    // or not its file declares `references:`. When the flow holds none and the
    // file declares none, `base` comes back unchanged, `undefined` included.
    const placedAs = manifest.id;
    const wall = applyReferenceWall({
      workerId: placedAs,
      declared: manifest.declared[WORKER_REFERENCES_KEY],
      hasDeclared: Object.hasOwn(manifest.declared, WORKER_REFERENCES_KEY),
      catalog: options.references,
      workerFlowResources: (factory.resources ?? {}) as DeclaredResources,
      flowLevelKeys: factory.flowLevelResourceKeys ?? new Set<string>(),
      base: workerResources
    });
    if (wall.problems.length > 0) {
      for (const problem of wall.problems) refuse(problem);
      continue;
    }
    workerResources = wall.resources;

    try {
      const worker = minter(factory)({
        id: manifest.id,
        config: settings,
        ...(workerResources !== undefined ? { resources: workerResources } : {})
      });

      // Checked on the built worker, not on the map it was built from: `defineFlow`
      // merges the blocks' own declarations over the instance's map, so a document a
      // block also declares comes back after the narrowing removed it.
      if (narrowedDocuments && options.documents !== undefined) {
        const escaped = verifyWorkerNarrowing({
          minted: worker.resources as DeclaredResources | undefined,
          grants: workerGrants,
          catalog: options.documents,
          kind: flow
        });
        if (escaped.length > 0) {
          for (const problem of escaped) refuse(problem);
          continue;
        }
      }

      // The same check for the wall, for the same reason.
      const crossed = verifyWorkerReferenceWall({
        minted: worker.resources as DeclaredResources | undefined,
        allowed: wall.reachable,
        catalog: options.references,
        workerId: placedAs,
        kind: flow
      });
      if (crossed.length > 0) {
        for (const problem of crossed) refuse(problem);
        continue;
      }

      workers.push(worker);
    } catch (error) {
      refuse(errorText(error));
    }
  }

  // A `workerBlocks` entry for a worker this call is not hiring is not a problem:
  // the map is generated from the whole tree, while a caller may hire a short
  // roster (`readWorkforce` skips a folder that produced no worker).

  if (problems.length > 0) {
    throw new Error(hireRefusalMessage(refusedWorkers.size, ordered.length, problems));
  }

  return workers;
}
