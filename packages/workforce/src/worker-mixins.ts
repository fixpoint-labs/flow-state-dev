/**
 * What one worker picks up from the mixins its worker flow carries: a worker's
 * own file names which of their presets it wants. A worker adds to what the flow
 * installed and never removes; turning a preset off is the app's call.
 *
 * A flow is built once and hired many times, so a worker's picks can only arrive
 * through a dynamic `uses` entry, resolved per execution. That path cannot carry
 * what must exist at build time ({@link BUILD_TIME_ONLY_KEYS}), nor a mixin with
 * open config: both are refused at the mint. The framework does not dedupe the
 * static and dynamic paths, so the dynamic entry carries only the presets the
 * static one has not already turned on.
 */

import type { MixinRef, GeneratorTool, PresetDef, UsesSlot } from "@flow-state-dev/core";
import {
  flattenMixins,
  getBaseMixin,
  resolveActivePresets
} from "@flow-state-dev/core/mixin";
import { presetFills } from "@flow-state-dev/core/internal";

/**
 * What a worker file's `mixins:` key parses to: mixin name to the presets that
 * worker wants. An empty list adds nothing.
 *
 * ```yaml
 * mixins:
 *   research: [briefing]
 * ```
 */
export type WorkerMixinSelection = Record<string, readonly string[]>;

/**
 * The surface keys a preset can declare that the dynamic path cannot deliver: the
 * block's resources, state and model are fixed by then. A worker naming a preset
 * with one is refused rather than given half of it. Listed, not derived, so a key
 * added to `PresetDef` fails to compile below until it is classified.
 */
const BUILD_TIME_ONLY_KEYS = [
  "resources",
  "sessionStateSchema",
  "requestStateSchema",
  "userStateSchema",
  "orgStateSchema",
  "sequencerStateSchema",
  "stateSchema",
  "targetStateSchemas",
  "model",
  "providerOptions",
  "caching"
] as const satisfies readonly (keyof PresetDef)[];

/**
 * The surface keys the dynamic path carries, as core resolves it. A selected
 * preset's catalog `tools` still stop at a `tools:` line the worker wrote; its
 * `controlTools` do not. A worker that wrote no line is granted the `tools` by
 * the worker flow's tools slot ({@link selectedPresetTools}).
 */
const DYNAMIC_KEYS = ["context", "tools", "controlTools", "history", "disabledTools"] as const satisfies readonly (keyof PresetDef)[];

/**
 * The surface keys that fill a point. A fill resolves when the flow is built, so
 * only the app can turn on a preset carrying one, and a worker naming it is refused
 * even when the flow already has it on.
 */
const FILL_KEYS = ["hooks"] as const satisfies readonly (keyof PresetDef)[];

/** Compile-time proof that every `PresetDef` key is in one of the lists above. */
type _EveryPresetKeyIsClassified = AssertNever<
  Exclude<
    keyof PresetDef,
    (typeof BUILD_TIME_ONLY_KEYS)[number] | (typeof DYNAMIC_KEYS)[number] | (typeof FILL_KEYS)[number]
  >
>;
type AssertNever<T extends never> = T;

function buildTimeOnlySurface(preset: PresetDef): string[] {
  return BUILD_TIME_ONLY_KEYS.filter((key) => preset[key] !== undefined);
}

/** One mixin a worker may pick presets from, flattened once when the worker flow is built. */
interface SelectableMixin {
  /**
   * The ref the app installed. A worker's clone is made from this one, so presets
   * and config set with `.with()` survive.
   */
  ref: MixinRef;
  /** Every preset the mixin declares, in declaration order. */
  declared: string[];
  /** The presets already active for every worker on this flow. Never part of a worker's delta. */
  activeForFlow: Set<string>;
  /** Presets the app turned off where it installed the mixin. A worker may not switch one back on. */
  disabledByApp: Set<string>;
  /**
   * Whether the mixin declares open config (`defineMixin({ config })`). The
   * framework refuses one on the dynamic path, so a worker naming its preset is
   * refused at the mint instead of on its first turn.
   */
  hasOpenConfig: boolean;
  /** Preset name to the build-time-only keys it declares; only non-empty entries are held. */
  buildTimeOnly: Map<string, string[]>;
  /** Presets that carry hook fills. A worker may not name one. */
  fills: Set<string>;
  /**
   * Preset name to the catalog `tools` it declares: an array, or a function
   * resolved per turn. Only presets that declare tools are held.
   */
  presetTools: Map<string, NonNullable<PresetDef["tools"]>>;
}

/** What a worker flow's `uses` offers a worker to pick from. */
export type WorkerMixinCatalog = ReadonlyMap<string, SelectableMixin>;

/**
 * Read the mixins a worker may pick presets from off a worker flow's `uses`:
 * top-level static entries only. A dynamic entry's result is unknown until a
 * request runs, and a mixin reached through another's `uses` is not something the
 * app put on the flow.
 *
 * Each ref comes from `flattenMixins`, not from the array: when a mixin is also
 * nested in an earlier entry, the nested ref is the one the block runs, and its
 * active presets are the ones that count.
 */
export function catalogWorkerMixins(uses: UsesSlot | undefined): WorkerMixinCatalog {
  const catalog = new Map<string, SelectableMixin>();
  if (!uses) return catalog;

  const topLevel = uses.filter(
    (entry): entry is MixinRef => typeof entry !== "function"
  );
  // The flatten below also returns mixins reached only through another's `uses`, which stay unselectable.
  const selectable = new Set(topLevel.map((entry) => getBaseMixin(entry).name));

  for (const entry of flattenMixins(topLevel)) {
    const base = getBaseMixin(entry);
    if (!selectable.has(base.name)) continue;
    const presetDefs = (base.__presetDefs ?? {}) as Record<string, PresetDef>;
    const declared = Object.keys(presetDefs).filter((key) => key !== "default");

    const overrides = ("__presetOverrides" in entry
      ? ((entry as { __presetOverrides?: Record<string, unknown> }).__presetOverrides ?? {})
      : {}) as Record<string, unknown>;

    const buildTimeOnly = new Map<string, string[]>();
    const fills = new Set<string>();
    const presetTools = new Map<string, NonNullable<PresetDef["tools"]>>();
    for (const name of declared) {
      const keys = buildTimeOnlySurface(presetDefs[name]!);
      if (keys.length > 0) buildTimeOnly.set(name, keys);
      if (presetFills(presetDefs[name]!)) fills.add(name);
      const tools = presetDefs[name]!.tools;
      if (tools !== undefined) presetTools.set(name, tools);
    }

    catalog.set(base.name, {
      ref: entry,
      declared,
      activeForFlow: new Set(resolveActivePresets(entry).map((preset) => preset.name)),
      disabledByApp: new Set(
        Object.entries(overrides)
          .filter(([, value]) => value === false)
          .map(([name]) => name)
      ),
      hasOpenConfig: base.__configDef !== undefined,
      buildTimeOnly,
      fills,
      presetTools
    });
  }

  return catalog;
}

function listed(names: Iterable<string>): string {
  const quoted = [...names].map((name) => `"${name}"`);
  return quoted.length > 0 ? quoted.join(", ") : "(none)";
}

/** Every reason a worker's selection is refused, one message per problem, in file order. */
export function workerMixinProblems(
  catalog: WorkerMixinCatalog,
  selection: WorkerMixinSelection
): string[] {
  const problems: string[] = [];

  for (const [name, presets] of Object.entries(selection)) {
    const mixin = catalog.get(name);
    if (!mixin) {
      problems.push(
        `names mixin "${name}", which its worker flow does not carry. ` +
          `This worker flow carries: ${listed(catalog.keys())}. ` +
          `A mixin reaches a worker flow through \`defineAgentWorkerFlow({ uses })\` — ` +
          `install it there, or drop it from this worker.`
      );
      continue;
    }

    for (const preset of presets) {
      if (!mixin.declared.includes(preset)) {
        problems.push(
          `names preset "${preset}" on mixin "${name}", which that mixin does not ` +
            `declare. It declares: ${listed(mixin.declared)}.`
        );
        continue;
      }

      if (mixin.fills.has(preset)) {
        problems.push(
          `names preset "${preset}" on mixin "${name}", which carries hooks. A hook's fills ` +
            `resolve when the flow is built, so a worker cannot select one at run time: the app ` +
            `turns the preset on or off where it lists the mixin, at \`defineAgentWorkerFlow({ uses })\`.`
        );
        continue;
      }

      if (mixin.activeForFlow.has(preset)) continue;

      if (mixin.disabledByApp.has(preset)) {
        problems.push(
          `names preset "${preset}" on mixin "${name}", which the app turned off where it ` +
            `installed that mixin. A worker adds to what its worker flow carries and never widens past ` +
            `it — turn the preset back on at \`defineAgentWorkerFlow({ uses })\` if every worker ` +
            `should have it.`
        );
        continue;
      }

      if (mixin.hasOpenConfig) {
        problems.push(
          `names preset "${preset}" on mixin "${name}", which takes config ` +
            `(\`defineMixin({ config })\`). Such a mixin is resolved once, where the ` +
            `app installs it, so its presets cannot be picked per worker — set them at ` +
            `\`defineAgentWorkerFlow({ uses })\`.`
        );
        continue;
      }

      const buildTimeOnly = mixin.buildTimeOnly.get(preset);
      if (buildTimeOnly) {
        problems.push(
          `names preset "${preset}" on mixin "${name}", which declares ` +
            `${buildTimeOnly.join(", ")} — that has to exist before a request runs, so the preset ` +
            `is the app's to turn on for the whole worker flow rather than one worker's to pick.`
        );
      }
    }
  }

  return problems;
}

/**
 * Two picked presets carrying different tools under one name, as messages, so the
 * mint refuses what would fail the framework's duplicate-name check on a turn.
 * Call it only for a worker that wrote no `tools:` line; one that did is granted
 * exactly that line. A function-valued preset's tools exist only per turn and are
 * left to that check.
 */
export function pickedToolCollisions(
  catalog: WorkerMixinCatalog,
  selection: WorkerMixinSelection
): string[] {
  const problems: string[] = [];
  const seen = new Map<string, { tool: unknown; where: string }>();
  for (const [name, presets] of Object.entries(selection)) {
    const mixin = catalog.get(name);
    if (!mixin) continue;
    for (const preset of presets) {
      const declared = mixin.presetTools.get(preset);
      if (!Array.isArray(declared)) continue;
      const where = `preset "${preset}" on mixin "${name}"`;
      for (const tool of declared) {
        const toolName = (tool as { name?: unknown }).name;
        if (typeof toolName !== "string") continue;
        const first = seen.get(toolName);
        if (first === undefined) {
          seen.set(toolName, { tool, where });
        } else if (first.tool !== tool) {
          problems.push(
            `picks ${first.where} and ${where}, which carry different tools named ` +
              `"${toolName}". One name is one tool — pick one of the two presets, or write a \`tools:\` line.`
          );
        }
      }
    }
  }
  return problems;
}

/**
 * A held package's block sharing a name with a picked preset's tool, as messages.
 * {@link pickedToolCollisions} for packages, with the same two conditions.
 */
export function packageToolCollisions(
  catalog: WorkerMixinCatalog,
  selection: WorkerMixinSelection,
  packages: ReadonlyArray<{ path: string; tools: ReadonlyArray<{ name?: unknown }> }>
): string[] {
  const carried = new Map<string, { tool: unknown; path: string }>();
  for (const held of packages) {
    for (const tool of held.tools) {
      if (typeof tool.name === "string") carried.set(tool.name, { tool, path: held.path });
    }
  }
  if (carried.size === 0) return [];

  const problems: string[] = [];
  for (const [name, presets] of Object.entries(selection)) {
    const mixin = catalog.get(name);
    if (!mixin) continue;
    for (const preset of presets) {
      const declared = mixin.presetTools.get(preset);
      if (!Array.isArray(declared)) continue;
      for (const tool of declared) {
        const toolName = (tool as { name?: unknown }).name;
        if (typeof toolName !== "string") continue;
        const held = carried.get(toolName);
        if (held === undefined || held.tool === tool) continue;
        problems.push(
          `holds package "${held.path}", whose block "${toolName}" has the same name as a tool of ` +
            `preset "${preset}" on mixin "${name}", which it picks. One name is one tool — ` +
            `rename the block, or write a \`tools:\` line.`
        );
      }
    }
  }
  return problems;
}

/**
 * The refs a worker's selection adds on top of what its worker flow carries, for a
 * dynamic `uses` entry. Each is a clone of the app's ref with this worker's
 * additions on and every other declared preset off, so nothing the static entry
 * contributes arrives twice. Assumes the selection passed
 * {@link workerMixinProblems}: an unknown name is skipped.
 */
export function resolveWorkerMixins(
  catalog: WorkerMixinCatalog,
  selection: WorkerMixinSelection | undefined
): MixinRef[] {
  if (!selection) return [];
  const refs: MixinRef[] = [];

  for (const [name, presets] of Object.entries(selection)) {
    const mixin = catalog.get(name);
    if (!mixin) continue;

    const additions = presets.filter(
      (preset) => mixin.declared.includes(preset) && !mixin.activeForFlow.has(preset)
    );
    if (additions.length === 0) continue;

    const overrides: Record<string, boolean> = {};
    for (const preset of mixin.declared) {
      overrides[preset] = additions.includes(preset);
    }
    const ref = mixin.ref.with(overrides);
    // Drop what this mixin composes: the static entry already delivered it, and
    // the clone inherits `uses` through its prototype. Left on, the nested surface
    // would arrive twice, and a nested mixin with open config would fail every turn.
    (ref as { uses?: unknown }).uses = undefined;
    refs.push(ref);
  }

  return refs;
}

/**
 * The catalog tools of every preset a worker's own file picked: what a worker with
 * no `tools:` line can call, in selection order, each tool instance once.
 *
 * Read from the selection as written, not from {@link resolveWorkerMixins}, which
 * skips a preset the flow already has on. Picking one of those still grants its
 * tools; one the flow has on and the worker did not pick grants nothing.
 */
export async function selectedPresetTools(
  catalog: WorkerMixinCatalog,
  selection: WorkerMixinSelection | undefined,
  ctx: unknown
): Promise<GeneratorTool[]> {
  if (!selection) return [];
  const tools: GeneratorTool[] = [];
  for (const [name, presets] of Object.entries(selection)) {
    const mixin = catalog.get(name);
    if (!mixin) continue;
    for (const preset of presets) {
      const declared = mixin.presetTools.get(preset);
      if (declared === undefined) continue;
      const resolved = Array.isArray(declared)
        ? declared
        : await declared(ctx as Parameters<typeof declared>[0]);
      for (const tool of resolved) if (!tools.includes(tool)) tools.push(tool);
    }
  }
  return tools;
}
