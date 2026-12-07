/**
 * Split a `uses` list so each preset of a fill-carrying capability lands on
 * exactly one block.
 *
 * An app lists a capability once, but a fill reaches only a block that lists
 * the capability and declares the point, and a sequencer refuses a
 * capability's generator surface. So a flow that answers with a generator and
 * declares the point on the sequencer around it gives the generator a copy with
 * every hook-carrying preset off, and the sequencer a copy with every preset
 * carrying the generator's surface off. `.with()` keeps the base identity, so
 * resources install once, and chained toggles compose, so the app's own
 * survive on both copies.
 *
 * The one writer of both copies. Internal: a hand-built flow lists the
 * capability twice itself.
 *
 * @internal
 */
// The placement rule this serves: specs/issues/FIX-3134/DECISIONS.md (D1, D2).
import type { CapabilityRef, UsesEntry } from "./types";
import { GENERATOR_ONLY_PRESET_KEYS, flattenCapabilities, getBaseCapability, presetFills, resolveActivePresets } from "./merge";

/** The two lists {@link splitHookCapabilities} returns. */
export type SplitHookCapabilities = {
  /** For the answering generator: every entry, each fill-carrying capability with its hooks presets off. */
  answering: UsesEntry[];
  /** For the declaring block: one copy per fill-carrying capability, its generator presets off. */
  declaring: CapabilityRef[];
};

/**
 * Split `uses` for an answering generator and the block that declares the
 * points its capabilities fill. Each static entry is read as normal merging
 * reads it, through `flattenCapabilities`, so a capability another one
 * composes is split too. An entry whose closure carries no fills goes to the
 * generator unchanged, as does a dynamic entry.
 *
 * Refuses a preset carrying hooks beside a generator key: it can land on
 * neither block whole.
 */
export function splitHookCapabilities(uses: readonly UsesEntry[]): SplitHookCapabilities {
  const answering: UsesEntry[] = [];
  const declaring: CapabilityRef[] = [];
  const declared = new Set<string>();
  for (const entry of uses) {
    if (typeof entry === "function") {
      answering.push(entry);
      continue;
    }
    // The capability and every one it composes, dependencies first, as the
    // consuming block's own merge reads them.
    const closure = flattenCapabilities([entry]).map((ref) => ({ ref, active: resolveActivePresets(ref) }));
    if (!closure.some(({ active }) => active.some(({ preset }) => presetFills(preset)))) {
      answering.push(entry);
      continue;
    }
    // Listed dependencies first: the generator's merge keeps the first ref it
    // meets for a capability, so a composed one arrives with its hooks off.
    for (const { ref, active } of closure) {
      const filling = active.filter(({ preset }) => presetFills(preset));
      if (filling.length === 0) {
        answering.push(ref);
        continue;
      }
      const name = getBaseCapability(ref).name;
      for (const { name: preset, preset: def } of filling) {
        const mixed = GENERATOR_ONLY_PRESET_KEYS.filter((key) => def[key] !== undefined);
        if (mixed.length > 0) {
          throw new Error(
            `Capability "${name}" preset "${preset}" carries hooks and ${mixed.join(", ")}. ` +
              "Its fills land on the block that declares the point and its generator surface on the generator, " +
              "so split it into two presets."
          );
        }
      }
      // No names, no `.with()`: an empty bag would reset a configured capability's config.
      const off = (names: string[]): CapabilityRef =>
        names.length === 0 ? ref : (ref.with(Object.fromEntries(names.map((preset) => [preset, false])) as never) as CapabilityRef);
      answering.push(off(filling.map(({ name: preset }) => preset)));
      if (declared.has(name)) continue;
      declared.add(name);
      declaring.push(
        off(active.filter(({ preset }) => GENERATOR_ONLY_PRESET_KEYS.some((key) => preset[key] !== undefined)).map(({ name: preset }) => preset))
      );
    }
  }
  return { answering, declaring };
}
