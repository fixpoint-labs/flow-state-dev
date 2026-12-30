/**
 * The mixin: host opt-in for running Cursor, and the shape a generator
 * picks the block up through.
 *
 * The half worth an assertion of its own is what it does NOT declare. The
 * Claude Code mixin declares a session-state schema because that package
 * keeps conversation state; this one keeps none — the agent to continue is the
 * host's, reached through the `resume` resolver and written back through
 * `onSession`. A session-state schema here would put state this package does
 * not own back into the flow through the one door a dispatch refusal cannot
 * check.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { defineFlow, defineMixin, defineResourceCollection, generator } from "@flow-state-dev/core";
import { OBSERVED_PLAN, OBSERVED_PLAN_LIST } from "@flow-state-dev/core/harness";
import { createCursorAgentMixin } from "../src/mixin";
import { INTERNAL_CURSOR_SDK_VERSION_READER, type CursorAgentOptions } from "../src/agent";
import { TESTED_CURSOR_SDK } from "../src/types";

const GATE_OFF = {
  [INTERNAL_CURSOR_SDK_VERSION_READER]: () => ({ kind: "version", version: TESTED_CURSOR_SDK.range }),
} as CursorAgentOptions;

/** The names of the collections a flow registers when its one action is a generator holding `mixin`. */
function registered(mixin: unknown): string[] {
  const block = generator({ name: "coder", inputSchema: z.string(), outputSchema: z.string(), model: "demo-model", prompt: "do the thing", uses: [mixin as never] });
  return Object.keys(defineFlow({ kind: "coding-flow", actions: { go: { block } } })().resources ?? {}).sort();
}

describe("createCursorAgentMixin", () => {
  it("is a named mixin whose default-on tools preset carries the block", () => {
    const mixin = createCursorAgentMixin(GATE_OFF) as unknown as {
      name: string;
      __presetDefs: { tools: { tools: Array<{ name: string }> }; default: string[] };
    };

    expect(mixin.name).toBe("cursor-agent");
    expect(mixin.__presetDefs.default).toContain("tools");
    expect(mixin.__presetDefs.tools.tools).toHaveLength(1);
    expect(mixin.__presetDefs.tools.tools[0].name).toBe("cursor-agent");
  });

  it("declares NO session state — this package keeps none", () => {
    const mixin = createCursorAgentMixin(GATE_OFF) as unknown as {
      sessionStateSchema?: unknown;
    };
    expect(mixin.sessionStateSchema).toBeUndefined();
  });

  it("forwards its options to the block, so the version gate still refuses here", () => {
    expect(() =>
      createCursorAgentMixin({
        [INTERNAL_CURSOR_SDK_VERSION_READER]: () => ({ kind: "version", version: "1.0.30" }),
      } as CursorAgentOptions),
    ).toThrow();
  });

  it("registers a resource-declaring `uses` mixin's resources on the flow", () => {
    // `uses` installs the mixin on the agent HANDLER, and that handler is a
    // tool inside this mixin's preset. Were its declarations not to reach the
    // flow, `ctx.resources` would resolve to nothing at runtime and the route
    // would 404, on a build that succeeded.
    const notes = defineResourceCollection({
      name: "agent-notes",
      pattern: "agent-notes/**",
      scope: "session",
      stateSchema: z.object({ path: z.string().nullable().default(null) }),
    });
    const withResources = defineMixin({ name: "note-taking", resources: { "agent-notes": notes } });

    expect(registered(createCursorAgentMixin({ ...GATE_OFF, uses: [withResources] }))).toContain("agent-notes");
  });

  it("registers the plan record on the flow when recordPlan is on, and nothing when it is off", () => {
    const on = registered(createCursorAgentMixin({ ...GATE_OFF, recordPlan: true, recordPullRequests: false }));
    expect(on).toEqual([OBSERVED_PLAN, OBSERVED_PLAN_LIST]);
    expect(registered(createCursorAgentMixin({ ...GATE_OFF, recordPullRequests: false }))).toEqual([]);
  });
});
