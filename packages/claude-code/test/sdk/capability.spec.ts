import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { defineFlow, generator, defineCapability, defineResourceCollection } from "@flow-state-dev/core";
import { testBlock } from "@flow-state-dev/testing";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { createClaudeCodeAgentCapability } from "../../src/sdk/capability";
import { claudeCodeAgent } from "../../src/sdk/agent";

describe("createClaudeCodeAgentCapability", () => {
  it("is a named capability with a default-on tools preset", () => {
    const cap = createClaudeCodeAgentCapability() as unknown as {
      name: string;
      __presetDefs: { tools: { tools: unknown[] }; default: string[] };
    };

    expect(cap.name).toBe("claude-code-agent");
    expect(cap.__presetDefs.default).toContain("tools");
    expect(cap.__presetDefs.tools.tools).toHaveLength(1);
  });

  it("promotes a resource-declaring `uses` capability's resources onto itself", () => {
    // `uses` installs the capability on the agent HANDLER, and that handler is
    // a tool inside this capability's preset. A tool's resource declarations
    // reach no flow, so without promotion the capability is live at runtime
    // while `ctx.resources` resolves to nothing and the route 404s — on a build
    // that succeeded and tests that passed.
    const notes = defineResourceCollection({
      name: "agent-notes",
      pattern: "agent-notes/**",
      scope: "session",
      stateSchema: z.object({ path: z.string().nullable().default(null) }),
    });
    const withResources = defineCapability({
      name: "note-taking",
      resources: { "agent-notes": notes },
    });

    const cap = createClaudeCodeAgentCapability({ uses: [withResources] }) as unknown as {
      resources?: Record<string, unknown>;
    };

    expect(Object.keys(cap.resources ?? {})).toContain("agent-notes");
  });

  it("leaves a colliding resource name to the framework's own refusal", () => {
    const clashing = defineCapability({
      name: "clashing",
      resources: { "observed-file-ops": defineResourceCollection({
        name: "not-the-recorders",
        pattern: "not-the-recorders/**",
        scope: "session",
        stateSchema: z.object({ path: z.string().nullable().default(null) }),
      }) },
    });

    // Spreading both would leave whichever merged last as the only one the
    // flow can resolve. Nothing here needs to check that: two capabilities
    // claiming one accessor is refused by name at construction already.
    expect(() =>
      createClaudeCodeAgentCapability({ recordWork: true, uses: [clashing] }),
    ).toThrow(/Resource conflict.*observed-file-ops/);
  });

  it("starts its runs from the same prompt the block does", async () => {
    // The capability forwards the agent's options, so the default and a host's
    // own prompt must both survive the trip unchanged.
    const promptVia = async (systemPrompt?: string) => {
      const spy = vi.fn();
      const cap = createClaudeCodeAgentCapability({
        ...(systemPrompt !== undefined ? { systemPrompt } : {}),
        resolveClaudeAgent: () => ({
          query: async function* (args) {
            spy(args);
            yield { type: "result", subtype: "success", result: "ok", session_id: "s" };
          },
        }),
      }) as unknown as {
        __presetDefs: { tools: { tools: BlockDefinition[] } };
      };
      const [tool] = cap.__presetDefs.tools.tools;
      await testBlock(tool, { input: { prompt: "go" } });
      return spy.mock.calls[0][0].options?.systemPrompt;
    };

    expect(await promptVia()).toEqual({ type: "preset", preset: "claude_code" });
    expect(await promptVia("Be terse.")).toBe("Be terse.");
    expect(await promptVia("")).toBe("");
  });

  it("exposes the agent handler block as its tool", () => {
    const cap = createClaudeCodeAgentCapability() as unknown as {
      __presetDefs: { tools: { tools: Array<{ kind: string; name: string }> } };
    };

    const [tool] = cap.__presetDefs.tools.tools;
    expect(tool.kind).toBe("handler");
    expect(tool.name).toBe("claude-code-agent");
  });

  it("declares a session-state schema with sdkSessionId and sdkAgentRuns", () => {
    const cap = createClaudeCodeAgentCapability() as unknown as {
      sessionStateSchema: { parse: (v: unknown) => Record<string, unknown> };
    };

    // Defaults populate both keys when parsing an empty object.
    const parsed = cap.sessionStateSchema.parse({});
    expect(parsed).toMatchObject({ sdkSessionId: null, sdkAgentRuns: [] });
  });

  it("honours detached: true and declares no session-state schema", () => {
    // The half that fails SILENTLY if missed. A capability contributes its
    // `sessionStateSchema` through a channel the task board's block walk cannot
    // see, so a capability still declaring it would re-add the very key the
    // block just stopped declaring — and the board would accept the worker
    // while the collision it refuses is back.
    const cap = createClaudeCodeAgentCapability({ detached: true }) as unknown as {
      sessionStateSchema?: unknown;
      __presetDefs: { tools: { tools: Array<{ config?: { sessionStateSchema?: unknown } }> } };
    };

    expect(cap.sessionStateSchema).toBeUndefined();
    // …and the option reaches the block it wraps, rather than only the
    // capability's own declaration.
    const [tool] = cap.__presetDefs.tools.tools;
    expect(tool.config?.sessionStateSchema).toBeUndefined();
  });

  it("declares the session-state schema when `detached: false`", () => {
    // `capability.ts` reads the option at its OWN site with its own default, so
    // the three states are pinned here too rather than inferred from the
    // block's. `false` and omitted are different values arriving at that read;
    // only asserting both catches a read that collapses one into the other.
    // (The omitted case is the `sdkSessionId`/`sdkAgentRuns` test above.)
    const cap = createClaudeCodeAgentCapability({ detached: false }) as unknown as {
      sessionStateSchema?: unknown;
      __presetDefs: { tools: { tools: Array<{ config?: { sessionStateSchema?: unknown } }> } };
    };

    expect(cap.sessionStateSchema).toBeDefined();
    const [tool] = cap.__presetDefs.tools.tools;
    expect(tool.config?.sessionStateSchema).toBeDefined();
  });

  it("forwards `resume` and `onSession` to the block it wraps", async () => {
    // The capability spreads its options into `claudeCodeAgent`, so this holds
    // by construction — and that is exactly why it is pinned. Every other agent
    // option reaches the block that way, and an option added to the factory but
    // not reachable through the capability is live in one door and inert in the
    // other, with nothing saying so.
    const spy = vi.fn();
    const seen: string[] = [];
    const cap = createClaudeCodeAgentCapability({
      resolveClaudeAgent: () => ({
        query: async function* (args: unknown) {
          spy(args);
          yield { type: "system", subtype: "init", session_id: "sess_named" };
        },
      }),
      detached: true,
      resume: () => "sess_prev",
      onSession: (id: string) => {
        seen.push(id);
      },
    }) as unknown as {
      __presetDefs: { tools: { tools: BlockDefinition<any, any, any, any>[] } };
    };

    const [tool] = cap.__presetDefs.tools.tools;
    await testBlock(tool, { input: { prompt: "go" } });

    expect(spy.mock.calls[0][0].options?.resume).toBe("sess_prev");
    expect(seen).toEqual(["sess_named"]);
  });

  it("refuses `resume` in-session through the capability too", () => {
    // The refusal lives in the factory, so it reaches every door into it. A
    // capability that swallowed it would leave a host asking for a resume it
    // never gets, on the path a host is most likely to use.
    expect(() =>
      createClaudeCodeAgentCapability({ resume: () => "sess_prev" }),
    ).toThrow(/in-session/i);
  });
});

/**
 * The capability's own resource declaration.
 *
 * The symptom of getting this wrong is a **404 at read time on a build that
 * succeeded**: the collections exist, the block writes into them, and the read
 * route cannot find them because nothing registered the refs on the flow. So the
 * assertions below are on `flow.resources`, which is the exact map
 * `findResourceConfig` consults before it answers 404.
 */
describe("createClaudeCodeAgentCapability — recordWork", () => {
  /** Build a flow whose one action is a generator holding the capability. */
  function flowUsing(cap: unknown) {
    const gen = generator({
      name: "coder",
      inputSchema: z.string(),
      outputSchema: z.string(),
      model: "demo-model",
      prompt: "do the thing",
      uses: [cap as never],
    });
    return defineFlow({ kind: "recording-flow", actions: { go: { block: gen } } })() as unknown as {
      resources?: Record<string, unknown>;
    };
  }

  it("declares no resources by default", () => {
    const cap = createClaudeCodeAgentCapability() as unknown as { resources?: unknown };
    expect(cap.resources).toBeUndefined();
  });

  it("registers every collection on a flow built through it", () => {
    const flow = flowUsing(createClaudeCodeAgentCapability({ recordWork: true }));
    // The capability's tool is walked like a static tool, so the agent
    // block's own pull-request collection (on by default) registers too.
    expect(Object.keys(flow.resources ?? {}).sort()).toEqual([
      "observed-file-ops",
      "observed-gaps",
      "observed-plan",
      "observed-plan-list",
      "observed-pull-requests",
    ]);
  });

  it("registers NOTHING when the same block only arrives through a tools resolver", () => {
    // The contrast that makes the assertion above able to fail — and the reason
    // the capability declares the collections itself instead of forwarding the
    // option and trusting the block it wraps. `defineFlow` collects resources
    // from a generator's STATIC `tools` array, but a tool that only exists once
    // a resolver runs (a function-valued `tools`, or a capability's `tools`
    // preset) contributes no declaration at all: the build succeeds, the run
    // writes, and the read route answers 404.
    const gen = generator({
      name: "coder",
      inputSchema: z.string(),
      outputSchema: z.string(),
      model: "demo-model",
      prompt: "do the thing",
      tools: () => [claudeCodeAgent({ recordWork: true })],
    });
    const flow = defineFlow({
      kind: "forwarding-only-flow",
      actions: { go: { block: gen } },
    })() as unknown as { resources?: Record<string, unknown> };

    // The block DID declare them — so the missing piece is provably the
    // resolver edge, not a block that declared nothing. Without this half the
    // assertion below would pass on a block that never declared.
    const declaring = claudeCodeAgent({ recordWork: true });
    expect(Object.keys(declaring.declaredResources ?? {})).toContain("observed-file-ops");

    expect(Object.keys(flow.resources ?? {})).not.toContain("observed-file-ops");
    expect(Object.keys(flow.resources ?? {})).not.toContain("observed-plan");
    expect(Object.keys(flow.resources ?? {})).not.toContain("observed-gaps");
  });
});

describe("createClaudeCodeAgentCapability — cwd", () => {
  it("forwards the working-directory resolver to the agent block it exposes", async () => {
    // The capability forwards ALL agent options, so this holds by construction
    // rather than by a line — which is exactly why it is worth pinning. The
    // sibling `detached` / `recordWork` tests exist because forwarding one
    // option and not another fails silently, and a working directory that never
    // reached the query would fail the same way.
    let seen: string | undefined;
    const cap = createClaudeCodeAgentCapability({
      cwd: () => "/work/checkout-a",
      resolveClaudeAgent: () => ({
        query: async function* (args) {
          seen = args.options?.cwd;
          yield {
            type: "result",
            subtype: "success",
            result: "ok",
            session_id: "s",
          } as never;
        },
      }),
    });

    // **Dispatched through `testBlock`, not through `block.config.execute`.**
    // The private callback bypasses everything the framework does around a
    // block, so a test driving it shows the option reached a closure rather than
    // that it reaches a run.
    //
    // Reaching INTO the capability for the block is a separate question, and
    // there is no public way to do it: `DefinedCapability` declares
    // `__presetDefs` and exposes no accessor for a preset's tools. Every sibling
    // test in this file takes the same route for the same reason. That missing
    // accessor is a real gap — named here rather than papered over.
    const [tool] = (
      cap as unknown as {
        __presetDefs: { tools: { tools: BlockDefinition<any, any>[] } };
      }
    ).__presetDefs.tools.tools;

    const { error } = await testBlock(tool, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(seen).toBe("/work/checkout-a");
  });
});
