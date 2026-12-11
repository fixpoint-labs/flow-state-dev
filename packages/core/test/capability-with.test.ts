/**
 * Tests for the `.with()` builder — a capability's one consumer configuration
 * verb, taking preset keys and config fields in one flat bag. Covers the bag
 * split (preset-named keys vs. config), chaining, config-only / presets-only /
 * scalar-config routing, the fail-loud unknown-key paths, and the
 * definition-time preset/config collision guard.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineCapability,
  flattenCapabilities,
  getBaseCapability,
  mergeCapabilities,
} from "../src/capability";

// A skills-like capability: a flag preset plus config, resolver reads the active
// preset set to decide how the config value is applied — the motivating case.
const skills = defineCapability({
  name: "skills-like",
  presets: { dynamicActivation: {}, default: [] },
  config: {
    // `.default({})` at the top makes the capability usable without config keys
    // (presets-only binding), matching the real skills library schema.
    schema: z.object({ allowed: z.array(z.string()).default([]) }).default({}),
    resolve: (cfg, ctx) => ({
      context: [
        `${ctx.presets.has("dynamicActivation") ? "dynamic" : "static"}:${cfg.allowed.join(",")}`,
      ],
    }),
  },
});

describe(".with() is the one configuration verb", () => {
  it("a capability has no .presets() or .config() builder beside it", () => {
    // One way to configure a capability: a second verb would be a second way to
    // do the same job. The `presets:` / `config:` definition keys stay data.
    expect("presets" in skills).toBe(false);
    expect("config" in skills).toBe(false);
    expect(typeof skills.with).toBe("function");
  });
});

describe(".with() — bag split & equivalence", () => {
  it("routes preset-named keys to presets and the rest to config", () => {
    const merged = mergeCapabilities(
      [skills.with({ allowed: ["research"], dynamicActivation: true })],
      "generator",
    );
    expect(merged.contextEntries).toContain("dynamic:research");
  });

  it("one bag is equivalent to chaining its halves in separate .with() calls", () => {
    const viaBag = mergeCapabilities(
      [skills.with({ allowed: ["research"], dynamicActivation: true })],
      "generator",
    );
    const viaChain = mergeCapabilities(
      [skills.with({ allowed: ["research"] }).with({ dynamicActivation: true })],
      "generator",
    );
    expect(viaChain.contextEntries).toEqual(viaBag.contextEntries);
  });

  it("a later .with() replaces only the half it carries", () => {
    // A preset the second call names replaces the first call's toggle for it;
    // the config the second call leaves out is kept from the receiver.
    const ref = skills
      .with({ allowed: ["research"], dynamicActivation: true })
      .with({ dynamicActivation: false });
    expect(getBaseCapability(ref as never)).toBe(skills);
    const merged = mergeCapabilities([ref], "generator");
    expect(merged.contextEntries).toContain("static:research");
  });

  // A later `.with()` that names one preset must not switch back on a preset an
  // earlier `.with()` turned off: an app's `false` would silently come undone
  // the moment anything downstream configures the same ref again.
  it("composes preset toggles per key across a chain: .with({ a: false }).with({ b: false }) leaves both off", () => {
    const two = defineCapability({
      name: "two-presets",
      presets: { a: { context: "a" }, b: { context: "b" }, c: { context: "c" } },
    });
    const merged = mergeCapabilities([two.with({ a: false }).with({ b: false })], "generator");
    expect(merged.contextEntries).toEqual(["c"]);
    // A later key still wins over an earlier one for the same preset.
    expect(mergeCapabilities([two.with({ a: false }).with({ a: true })], "generator").contextEntries).toEqual(["a", "b", "c"]);
  });

  it("carries both carriers, one hop from base", () => {
    const ref = skills.with({ allowed: ["research"], dynamicActivation: true });
    expect(getBaseCapability(ref as never)).toBe(skills);
    expect(Object.prototype.hasOwnProperty.call(ref, "__config")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(ref, "__presetOverrides")).toBe(true);
  });

  it("a chained ref stays one hop from base, so two diamond paths dedup", () => {
    const ref = skills.with({ allowed: ["research"] }).with({ dynamicActivation: true });
    expect(Object.getPrototypeOf(ref)).toBe(skills);
    const parentA = defineCapability({ name: "pa", uses: [ref] });
    const parentB = defineCapability({ name: "pb", uses: [ref] });
    const flat = flattenCapabilities([parentA, parentB]);
    expect(flat.filter((c) => getBaseCapability(c as never) === skills)).toHaveLength(1);
    expect(mergeCapabilities(flat, "generator").contextEntries).toContain(
      "dynamic:research",
    );
  });

  it("does not mutate the base capability", () => {
    skills.with({ allowed: ["research"], dynamicActivation: true });
    expect("__config" in skills).toBe(false);
    expect("__presetOverrides" in skills).toBe(false);
  });
});

describe(".with() — config-only and presets-only", () => {
  it("config-only bag: no preset active, config applied", () => {
    const merged = mergeCapabilities([skills.with({ allowed: ["research"] })], "generator");
    expect(merged.contextEntries).toContain("static:research");
  });

  it("presets-only bag: preset active, config falls back to its schema default", () => {
    const merged = mergeCapabilities([skills.with({ dynamicActivation: true })], "generator");
    // `allowed` defaults to [] via the schema, so the resolver still runs.
    expect(merged.contextEntries).toContain("dynamic:");
  });

  it("presets-only capability (no config) accepts preset overrides", () => {
    const presetsOnly = defineCapability({
      name: "presets-only",
      presets: { extra: { context: ["EXTRA"] }, default: [] },
    });
    const merged = mergeCapabilities([presetsOnly.with({ extra: true })], "generator");
    expect(merged.contextEntries).toContain("EXTRA");
  });
});

describe(".with() — scalar config routed wholesale", () => {
  const scalar = defineCapability({
    name: "scalar-config",
    config: {
      schema: z.string(),
      resolve: (cfg) => ({ context: [`v:${cfg}`] }),
    },
  });

  it("passes a non-object config value straight to config", () => {
    const merged = mergeCapabilities([scalar.with("hello")], "generator");
    expect(merged.contextEntries).toContain("v:hello");
  });
});

describe(".with() — empty bag & passthrough config", () => {
  it("`.with({})` configures with an empty object for an optional object schema", () => {
    // Schema accepts `{}` but not `undefined`, so bare use errors — `.with({})`
    // must configure with `{}`, not leave config absent and hit that error.
    const optional = defineCapability({
      name: "optional-config",
      config: {
        schema: z.object({ note: z.string().optional() }),
        resolve: (cfg) => ({ context: [`note:${cfg.note ?? "none"}`] }),
      },
    });
    expect(() => mergeCapabilities([optional], "generator")).toThrow(/requires configuration/);
    const ref = optional.with({});
    expect((ref as { __config?: unknown }).__config).toEqual({});
    expect(mergeCapabilities([ref], "generator").contextEntries).toContain("note:none");
  });

  it("passes through unexpected keys for a passthrough config schema", () => {
    const passthrough = defineCapability({
      name: "passthrough-config",
      config: {
        schema: z.object({ a: z.string() }).passthrough(),
        resolve: (cfg) => ({ context: [`keys:${Object.keys(cfg).sort().join(",")}`] }),
      },
    });
    const merged = mergeCapabilities([passthrough.with({ a: "x", extra: "y" })], "generator");
    expect(merged.contextEntries).toContain("keys:a,extra");
  });
});

describe(".with() — fail-loud paths", () => {
  it("throws on a non-preset key when the capability declares no config", () => {
    const presetsOnly = defineCapability({
      name: "presets-only-2",
      presets: { extra: {}, default: [] },
    });
    expect(() => presetsOnly.with({ notAPreset: true } as never)).toThrow(
      /neither a preset nor a config field/,
    );
  });

  it("throws on a typo'd preset name when config is a closed object schema", () => {
    // `skills` has preset `dynamicActivation` + a closed object config {allowed}.
    // A misspelled preset name matches neither, so it throws instead of silently
    // routing into config and being stripped by Zod's default key policy.
    expect(() => skills.with({ dynammicActivation: true } as never)).toThrow(
      /neither a preset nor a config field/,
    );
  });

  it("preset name colliding with a config field is a definition-time error", () => {
    expect(() =>
      defineCapability({
        name: "colliding",
        presets: { allowed: {}, default: [] },
        config: {
          schema: z.object({ allowed: z.array(z.string()).default([]) }),
          resolve: () => ({}),
        },
      }),
    ).toThrow(/collide with config field/);
  });
});
