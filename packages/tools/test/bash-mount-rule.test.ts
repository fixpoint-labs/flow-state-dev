/**
 * The bash mixin's prompt names the folders the bash blocks actually
 * mount. A prompt that lists a collection the blocks skip tells the agent its
 * files there are saved when they are thrown away.
 */
import { describe, expect, it } from "vitest";
import { createBashMixin } from "../src/bash/mixin";

const collection = (pattern: string) => ({ pattern, list: () => [] });

function guidanceOf(mixin: ReturnType<typeof createBashMixin>, resources: Record<string, unknown>): string {
  const context = (mixin as unknown as { __presetDefs: { guidance: { context: Array<(input: unknown, ctx: unknown) => string> } } })
    .__presetDefs.guidance.context;
  return context[0]!(undefined, { resources });
}

const resources = { artifacts: collection("artifacts/**"), drafts: collection("drafts/**") };
const provider = { type: "just-bash" } as const;

describe("bash mixin prompt", () => {
  it("does not list a collection the mixin excludes", () => {
    const text = guidanceOf(createBashMixin({ provider, destination: "/workspace", exclude: ["drafts"] }), resources);
    expect(text).toContain("/workspace/artifacts/");
    expect(text).not.toContain("/workspace/drafts/");
  });

  it("lists only the named collections, read-only where they are", () => {
    const mixin = createBashMixin({ provider, destination: "/workspace", collections: [{ key: "artifacts", writable: false }] });
    const text = guidanceOf(mixin, resources);
    expect(text).toContain('/workspace/artifacts/ — read-only mount of "artifacts"');
    expect(text).not.toContain("/workspace/drafts/");
  });

  it("names the folder the blocks mount a collection at", () => {
    const text = guidanceOf(createBashMixin({ provider, destination: "/workspace" }), { notes: collection("notes/**/*.md") });
    expect(text).toContain("/workspace/notes/");
  });

  // Both collections answer the collection duck-type and neither can go
  // through the projection. A projected collection's `list` is paged, so
  // hydrate throws before the first command. A parameterized one mounts at
  // the prefix before its first parameter, and the flush addresses its
  // entries by a string key, which core refuses for that pattern, so nothing
  // the agent writes there is saved. Neither may be offered as a folder.
  it("does not offer a projected or a parameterized collection as a folder", () => {
    const projected = { pattern: "tickets/**", projected: true, list: () => Promise.resolve({ items: [], nextCursor: null }) };
    const text = guidanceOf(createBashMixin({ provider, destination: "/workspace" }), {
      artifacts: collection("artifacts/**"),
      tickets: projected,
      notes: collection("notes/[id]/body"),
    });
    expect(text).toContain("/workspace/artifacts/");
    expect(text).not.toContain("/workspace/tickets/");
    expect(text).not.toContain("/workspace/notes/");
  });
});
