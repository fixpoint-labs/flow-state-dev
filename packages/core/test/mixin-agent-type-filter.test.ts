/**
 * Tests for the mixin itemVisibility filter.
 *
 * A mixin declaring `itemVisibility` (single or array) is only attached to
 * blocks whose itemVisibility is in the allowlist. A block with no itemVisibility
 * is treated as `{ client: true, history: true }` — the default identity for
 * un-tagged generators and all non-generator block kinds.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { defineMixin } from "../src/mixin";
import { defineResource } from "../src/types/resource";
import { generator } from "../src/blocks/generator";
import { handler } from "../src/blocks/handler";

const resourceA = defineResource({ scope: "session", stateSchema: z.object({ a: z.string() }) });
const resourceB = defineResource({ scope: "session", stateSchema: z.object({ b: z.string() }) });

describe("mixin itemVisibility filter", () => {
  it("unscoped mixin (no itemVisibility) attaches to any block identity", () => {
    const mixin = defineMixin({
      name: "shared",
      resources: { resourceA },
    });

    const primary = generator({
      name: "primary-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: true },
      model: "intent/utility",
      prompt: "x",
    });
    const sub = generator({
      name: "sub-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: false },
      model: "intent/utility",
      prompt: "x",
    });
    const untagged = generator({
      name: "untagged-gen",
      uses: [mixin],
      model: "intent/utility",
      prompt: "x",
    });

    expect(primary.declaredResources?.resourceA).toBe(resourceA);
    expect(sub.declaredResources?.resourceA).toBe(resourceA);
    expect(untagged.declaredResources?.resourceA).toBe(resourceA);
  });

  it("itemVisibility: {client:true, history:true} excludes sub-agent generators", () => {
    const mixin = defineMixin({
      name: "main-only",
      resources: { resourceA },
      itemVisibility: { client: true, history: true },
    });

    const primary = generator({
      name: "primary-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: true },
      model: "intent/utility",
      prompt: "x",
    });
    const sub = generator({
      name: "sub-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: false },
      model: "intent/utility",
      prompt: "x",
    });

    expect(primary.declaredResources?.resourceA).toBe(resourceA);
    expect(sub.declaredResources?.resourceA).toBeUndefined();
  });

  it("unset block itemVisibility is treated as {client:true, history:true} for filter purposes", () => {
    const mixin = defineMixin({
      name: "main-only",
      resources: { resourceA },
      itemVisibility: { client: true, history: true },
    });

    const gen = generator({
      name: "untagged-gen",
      uses: [mixin],
      model: "intent/utility",
      prompt: "x",
    });

    expect(gen.declaredResources?.resourceA).toBe(resourceA);
  });

  it("allowlist array matches any listed itemVisibility", () => {
    const mixin = defineMixin({
      name: "primary-or-trace",
      resources: { resourceA },
      itemVisibility: [{ client: true, history: true }, { client: false, history: false }],
    });

    const primary = generator({
      name: "p",
      uses: [mixin],
      itemVisibility: { client: true, history: true },
      model: "intent/utility",
      prompt: "x",
    });
    const trace = generator({
      name: "t",
      uses: [mixin],
      itemVisibility: { client: false, history: false },
      model: "intent/utility",
      prompt: "x",
    });
    const sub = generator({
      name: "s",
      uses: [mixin],
      itemVisibility: { client: true, history: false },
      model: "intent/utility",
      prompt: "x",
    });

    expect(primary.declaredResources?.resourceA).toBe(resourceA);
    expect(trace.declaredResources?.resourceA).toBe(resourceA);
    expect(sub.declaredResources?.resourceA).toBeUndefined();
  });

  it("scoped mixin's tools preset is excluded from sub-agents", () => {
    const skillTool = handler({
      name: "skillTool",
      inputSchema: z.object({}),
      outputSchema: z.object({}),
      execute: async () => ({}),
    });

    const mixin = defineMixin({
      name: "skills-ish",
      itemVisibility: { client: true, history: true },
      presets: {
        tools: { tools: [skillTool] },
        default: ["tools"],
      },
    });

    const primary = generator({
      name: "primary-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: true },
      model: "intent/utility",
      prompt: "x",
    });
    const sub = generator({
      name: "sub-gen",
      uses: [mixin],
      itemVisibility: { client: true, history: false },
      model: "intent/utility",
      prompt: "x",
    });

    // The resolvedMixins list — what merge passes into the generator
    // — should include the cap only on primary.
    const primaryMixins = (primary.config as any).__resolvedMixins as { name: string }[] | undefined;
    const subMixins = (sub.config as any).__resolvedMixins as { name: string }[] | undefined;
    expect(primaryMixins?.some((c) => c.name === "skills-ish")).toBe(true);
    expect(subMixins?.some((c) => c.name === "skills-ish") ?? false).toBe(false);
  });

  it("filter applies independently to sibling caps — unscoped cap still attaches", () => {
    const mainMixin = defineMixin({
      name: "main-only",
      resources: { resourceA },
      itemVisibility: { client: true, history: true },
    });
    const sharedMixin = defineMixin({
      name: "shared",
      resources: { resourceB },
    });

    const sub = generator({
      name: "sub-gen",
      uses: [mainMixin, sharedMixin],
      itemVisibility: { client: true, history: false },
      model: "intent/utility",
      prompt: "x",
    });

    expect(sub.declaredResources?.resourceA).toBeUndefined();
    expect(sub.declaredResources?.resourceB).toBe(resourceB);
  });

  it("handler treats unset block itemVisibility as {client:true, history:true} — scoped cap still attaches", () => {
    // Handlers don't have itemVisibility. The filter treats this as {client:true, history:true}.
    const mixin = defineMixin({
      name: "main-only",
      resources: { resourceA },
      itemVisibility: { client: true, history: true },
    });

    const h = handler({
      name: "h",
      uses: [mixin],
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    expect(h.declaredResources?.resourceA).toBe(resourceA);
  });
});
