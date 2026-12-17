/**
 * `harnessAgentMixin`: the host's opt-in for running a harness in-process.
 * Its agent's resources are promoted onto the mixin, because a preset tool
 * does not register its own on the flow — without that, a flow installing the
 * mixin would run an agent whose collections nobody declared.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMixin, defineResourceCollection, handler } from "../src";
import { harnessAgentMixin } from "../src/harness";

type Shape = {
  name: string;
  resources?: Record<string, unknown>;
  sessionStateSchema?: unknown;
  __presetDefs: { tools: { tools: Array<{ name: string }> }; default: string[] };
};

describe("harnessAgentMixin", () => {
  it("exposes the agent as its one default-on tools preset, with no session state", () => {
    const agent = handler({ name: "some-agent", execute: () => null });
    const mixin = harnessAgentMixin("some-agent", agent) as unknown as Shape;
    expect(mixin.name).toBe("some-agent");
    expect(mixin.__presetDefs.default).toEqual(["tools"]);
    expect(mixin.__presetDefs.tools.tools).toEqual([agent]);
    expect(mixin.sessionStateSchema).toBeUndefined();
    expect(mixin.resources).toBeUndefined();
  });

  it("promotes the resources the agent declares through its own mixins", () => {
    const notes = defineResourceCollection({
      name: "agent-notes",
      pattern: "agent-notes/**",
      scope: "session",
      stateSchema: z.object({ path: z.string().nullable().default(null) }),
    });
    const withResources = defineMixin({ name: "note-taking", resources: { "agent-notes": notes } });
    const agent = handler({ name: "some-agent", uses: [withResources], execute: () => null });
    const mixin = harnessAgentMixin("some-agent", agent) as unknown as Shape;
    expect(Object.keys(mixin.resources ?? {})).toContain("agent-notes");
  });
});
