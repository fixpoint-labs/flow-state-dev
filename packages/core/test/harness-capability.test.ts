/**
 * `harnessAgentCapability`: the host's opt-in for running a harness in-process.
 * Its agent's resources are promoted onto the capability, because a preset tool
 * does not register its own on the flow — without that, a flow installing the
 * capability would run an agent whose collections nobody declared.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineCapability, defineResourceCollection, handler } from "../src";
import { harnessAgentCapability } from "../src/harness";

type Shape = {
  name: string;
  resources?: Record<string, unknown>;
  sessionStateSchema?: unknown;
  __presetDefs: { tools: { tools: Array<{ name: string }> }; default: string[] };
};

describe("harnessAgentCapability", () => {
  it("exposes the agent as its one default-on tools preset, with no session state", () => {
    const agent = handler({ name: "some-agent", execute: () => null });
    const cap = harnessAgentCapability("some-agent", agent) as unknown as Shape;
    expect(cap.name).toBe("some-agent");
    expect(cap.__presetDefs.default).toEqual(["tools"]);
    expect(cap.__presetDefs.tools.tools).toEqual([agent]);
    expect(cap.sessionStateSchema).toBeUndefined();
    expect(cap.resources).toBeUndefined();
  });

  it("promotes the resources the agent declares through its own capabilities", () => {
    const notes = defineResourceCollection({
      name: "agent-notes",
      pattern: "agent-notes/**",
      scope: "session",
      stateSchema: z.object({ path: z.string().nullable().default(null) }),
    });
    const withResources = defineCapability({ name: "note-taking", resources: { "agent-notes": notes } });
    const agent = handler({ name: "some-agent", uses: [withResources], execute: () => null });
    const cap = harnessAgentCapability("some-agent", agent) as unknown as Shape;
    expect(Object.keys(cap.resources ?? {})).toContain("agent-notes");
  });
});
