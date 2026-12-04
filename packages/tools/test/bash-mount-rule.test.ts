/**
 * The bash capability's prompt names the folders the bash blocks actually
 * mount. A prompt that lists a collection the blocks skip tells the agent its
 * files there are saved when they are thrown away.
 */
import { describe, expect, it } from "vitest";
import { createBashCapability } from "../src/bash/capability";

const collection = (pattern: string) => ({ pattern, list: () => [] });

function guidanceOf(cap: ReturnType<typeof createBashCapability>, resources: Record<string, unknown>): string {
  const context = (cap as unknown as { __presetDefs: { guidance: { context: Array<(input: unknown, ctx: unknown) => string> } } })
    .__presetDefs.guidance.context;
  return context[0]!(undefined, { resources });
}

const resources = { artifacts: collection("artifacts/**"), drafts: collection("drafts/**") };
const provider = { type: "just-bash" } as const;

describe("bash capability prompt", () => {
  it("does not list a collection the capability excludes", () => {
    const text = guidanceOf(createBashCapability({ provider, destination: "/workspace", exclude: ["drafts"] }), resources);
    expect(text).toContain("/workspace/artifacts/");
    expect(text).not.toContain("/workspace/drafts/");
  });

  it("lists only the named collections, read-only where they are", () => {
    const cap = createBashCapability({ provider, destination: "/workspace", collections: [{ key: "artifacts", writable: false }] });
    const text = guidanceOf(cap, resources);
    expect(text).toContain('/workspace/artifacts/ — read-only mount of "artifacts"');
    expect(text).not.toContain("/workspace/drafts/");
  });

  it("names the folder the blocks mount a collection at", () => {
    const text = guidanceOf(createBashCapability({ provider, destination: "/workspace" }), { notes: collection("notes/[id]/**") });
    expect(text).toContain("/workspace/notes/");
  });
});
