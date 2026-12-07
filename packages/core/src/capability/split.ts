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
 * resources install once and the app's own toggles survive on both copies.
 *
 * The one writer of both copies. Internal: a hand-built flow lists the
 * capability twice itself.
 *
 * @internal
 */
// The placement rule this serves: specs/issues/FIX-3134/DECISIONS.md (D1, D2).
import type { CapabilityRef, PresetDef, UsesEntry } from "./types";
import { getBaseCapability, resolveActivePresets } from "./merge";

/** The keys only a generator takes, which a declaring sequencer refuses. */
const GENERATOR_KEYS = [
  "context",
  "tools",
  "controlTools",
  "history",
  "model",
  "providerOptions",
  "caching"
] as const satisfies readonly (keyof PresetDef)[];

/** The two lists {@link splitHookCapabilities} returns. */
export type SplitHookCapabilities = {
  /** For the answering generator: every entry, each fill-carrying one with its hooks presets off. */
  answering: UsesEntry[];
  /** For the declaring block: one copy per fill-carrying capability, its generator presets off. */
  declaring: CapabilityRef[];
};

/**
 * Split `uses` for an answering generator and the block that declares the
 * points its capabilities fill. A dynamic entry, and a capability with no
 * active hook-carrying preset, go to the generator unchanged.
 *
 * Refuses a preset carrying hooks beside a generator key: it can land on
 * neither block whole.
 */
export function splitHookCapabilities(uses: readonly UsesEntry[]): SplitHookCapabilities {
  const answering: UsesEntry[] = [];
  const declaring: CapabilityRef[] = [];
  for (const entry of uses) {
    if (typeof entry === "function") {
      answering.push(entry);
      continue;
    }
    const active = resolveActivePresets(entry);
    const filling = active.filter(({ preset }) => preset.hooks !== undefined && Object.keys(preset.hooks).length > 0);
    if (filling.length === 0) {
      answering.push(entry);
      continue;
    }
    const name = getBaseCapability(entry).name;
    for (const { name: preset, preset: def } of filling) {
      const mixed = GENERATOR_KEYS.filter((key) => def[key] !== undefined);
      if (mixed.length > 0) {
        throw new Error(
          `Capability "${name}" preset "${preset}" carries hooks and ${mixed.join(", ")}. ` +
            "Its fills land on the block that declares the point and its generator surface on the generator, " +
            "so split it into two presets."
        );
      }
    }
    const appToggles = (entry as { __presetOverrides?: Record<string, unknown> }).__presetOverrides ?? {};
    const off = (names: string[]) =>
      entry.with({ ...appToggles, ...Object.fromEntries(names.map((preset) => [preset, false])) } as never) as CapabilityRef;
    answering.push(off(filling.map(({ name: preset }) => preset)));
    declaring.push(
      off(active.filter(({ preset }) => GENERATOR_KEYS.some((key) => preset[key] !== undefined)).map(({ name: preset }) => preset))
    );
  }
  return { answering, declaring };
}
