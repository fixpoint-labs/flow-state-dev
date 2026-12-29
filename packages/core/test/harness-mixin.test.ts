/**
 * `harnessAgentMixin`: the host's opt-in for running a harness in-process.
 * A flow installing it registers what the agent declares, so the agent never
 * runs with collections nobody declared.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineMixin, defineResourceCollection, generator, handler } from "../src";
import { harnessAgentMixin } from "../src/harness";

type Shape = {
  name: string;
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
  });

  it("declares the session state it is given", () => {
    const agent = handler({ name: "some-agent", execute: () => null });
    const schema = z.object({ conversation: z.string().nullable().default(null) });
    expect((harnessAgentMixin("some-agent", agent, schema) as unknown as Shape).sessionStateSchema).toBe(schema);
  });

  it("has the flow register the resources the agent declares through its own mixins, and none with the agent switched off", () => {
    const notes = defineResourceCollection({
      name: "agent-notes",
      pattern: "agent-notes/**",
      scope: "session",
      stateSchema: z.object({ path: z.string().nullable().default(null) }),
    });
    const withResources = defineMixin({ name: "note-taking", resources: { "agent-notes": notes } });
    const agent = handler({ name: "some-agent", uses: [withResources], execute: () => null });
    const mixin = harnessAgentMixin("some-agent", agent);
    const registered = (used: typeof mixin | ReturnType<typeof mixin.with>) => {
      const block = generator({ name: "coder", inputSchema: z.string(), outputSchema: z.string(), model: "demo-model", prompt: "do the thing", uses: [used] });
      return Object.keys(defineFlow({ kind: "coding-flow", actions: { go: { block } } })().resources ?? {});
    };
    expect(registered(mixin)).toEqual(["agent-notes"]);
    expect(registered(mixin.with({ tools: false }))).toEqual([]);
  });
});
