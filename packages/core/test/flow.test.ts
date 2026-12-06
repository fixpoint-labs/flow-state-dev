import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineCapability, defineFlow, generator, handler, sequencer } from "../src";
import { defineResource } from "../src/types/resource";
import { defineResourceCollection } from "../src/types/resource-collection";
import { createMockContext, runForTest } from "./helpers";
describe("defineFlow", () => {
  // Definition-only instance options (FIX-1048); see `rejectDefinitionOnlyOptions`.
  //
  // Runtime assertions, because the guard under test is the runtime one: the
  // `as any` below gets past the types to reach it. (`pnpm typecheck` compiles
  // this file, so a type-level assertion here would be checked too.)
  it.each(["webhooks", "schedules", "mcp"])(
    "fails closed when definition-only %s is passed to flow instance options",
    (option) => {
      const flow = defineFlow({ kind: "instance-transport-override", actions: {} });

      expect(() => flow({ [option]: {} } as any)).toThrow(
        new RegExp(`instance options set "${option}", which is not an instance option`)
      );
    }
  );

  it("still applies a transport config declared on the flow definition", () => {
    const webhookHandler = handler({
      name: "definition-webhook-handler",
      execute: () => ({ ok: true })
    });

    const flow = defineFlow({
      kind: "definition-transport",
      authentication: { defaultUserId: "system", requireUser: false },
      actions: {},
      webhooks: {
        stripe: {
          on: {
            "invoice.paid": { block: webhookHandler, input: () => ({}) }
          }
        }
      }
    });

    // The guard reads instance options only. A definition-declared transport is
    // the supported shape and must survive instantiation untouched.
    const instance = flow({ id: "definition-transport-instance" });

    expect(instance.webhooks?.stripe.on?.["invoice.paid"]).toBeDefined();
  });

  it("returns callable flow type with defaults and merge-based overrides", () => {
    const baseAction = handler({
      name: "base-action",
      inputSchema: z.object({ value: z.number() }),
      execute: (input) => input.value + 1
    });

    const flow = defineFlow({
      kind: "demo",
      actions: {
        run: baseAction
      },
      session: {
        stateSchema: z.object({ mode: z.enum(["plan", "edit"]) })
      }
    });

    const custom = flow({
      id: "demo-custom",
      kind: "demo-custom-kind",
      actions: {
        extra: handler({
            name: "extra-action",
            inputSchema: z.object({ message: z.string() }),
            execute: (input) => input.message
          })
      },
      session: {
        // @ts-expect-error — source gap FIX-2025: `session` is typed as the definition's config, so a `metadata` schema the runtime accepts is refused.
        metadata: z.object({ traceId: z.string() })
      }
    });

    expect(flow.kind).toBe("demo");
    expect(flow.requireUser).toBe(true);

    expect(custom.id).toBe("demo-custom");
    expect(custom.kind).toBe("demo-custom-kind");
    expect(custom.requireUser).toBe(true);
    expect(Object.keys(custom.actions).sort()).toEqual(["extra", "run"]);
    expect(custom.session?.stateSchema).toBeDefined();
    // @ts-expect-error — FIX-2025, the same source gap: the instance type does not carry `metadata`.
    expect(custom.session?.metadata).toBeDefined();
  });

  describe("instance cardinality", () => {
    const actions = {
      run: handler({ name: "noop", inputSchema: z.object({}), execute: () => "ok" })
    };

    it("defaults a singleton's id to its effective kind and mirrors the policy", () => {
      const flow = defineFlow({ kind: "reports", actions });
      expect(flow.cardinality).toBe("singleton");
      expect(flow().id).toBe("reports");
      expect(flow().cardinality).toBe("singleton");
      // An instance-side kind override derives the id from the effective kind.
      expect(flow({ kind: "reports-eu" }).id).toBe("reports-eu");
      // A supplied id is kept for direct, unregistered execution (an eval label).
      expect(flow({ id: "eval" }).id).toBe("eval");
    });

    it("keeps a collection definition inspectable and requires an id to instantiate", () => {
      const engineer = defineFlow({ kind: "engineer", cardinality: "collection", actions });
      expect(engineer.cardinality).toBe("collection");
      expect(Object.keys(engineer.actions)).toEqual(["run"]);
      expect(() => engineer()).toThrow(/explicit id/);
      expect(() => engineer({ id: "" })).toThrow(/non-empty/);
      const a = engineer({ id: "engineer-a" });
      expect(a.id).toBe("engineer-a");
      expect(a.cardinality).toBe("collection");
    });

    it("refuses an invalid cardinality and an instance-side cardinality", () => {
      expect(() =>
        defineFlow({ kind: "bad", cardinality: "many" as unknown as "singleton", actions })
      ).toThrow(/cardinality/);
      const flow = defineFlow({ kind: "reports", actions });
      expect(() =>
        flow({ cardinality: "collection" } as unknown as Parameters<typeof flow>[0])
      ).toThrow(/not an instance option/);
    });
  });

  it("allows requireUser: false on flows with no user-scope declarations", () => {
    const flow = defineFlow({
      kind: "system-only",
      authentication: { requireUser: false },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: handler({
            name: "noop",
            execute: () => ({})
          })
        }
      }
    });

    expect(flow.requireUser).toBe(false);
    const instance = flow();
    expect(instance.requireUser).toBe(false);
  });

  // One spelling: a flow that still sets the top-level field fails at build time
  // instead of running on a user requirement nothing reads.
  it("refuses a top-level requireUser on the definition and on a copy, naming authentication.requireUser", () => {
    const actions = {
      run: {
        inputSchema: z.object({}),
        block: handler({ name: "noop", execute: () => ({}) })
      }
    };
    expect(() =>
      defineFlow({
        kind: "top-level-require-user",
        actions,
        ...({ requireUser: false } as Record<string, unknown>)
      })
    ).toThrow(/top-level "requireUser".*authentication: \{ requireUser \}/);
    const flow = defineFlow({ kind: "copy-require-user", actions });
    expect(() =>
      flow({ requireUser: false } as unknown as Parameters<typeof flow>[0])
    ).toThrow(/top-level "requireUser".*authentication: \{ requireUser \}/);
  });

  it("takes a copy's authentication.requireUser over the definition's", () => {
    const flow = defineFlow({
      kind: "copy-auth-overrides",
      authentication: { requireUser: true },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: handler({ name: "noop", execute: () => ({}) })
        }
      }
    });

    expect(flow.requireUser).toBe(true);
    expect(flow({ authentication: { requireUser: false } }).requireUser).toBe(false);
  });

  it("rejects requireUser: false when user.stateSchema is declared", () => {
    expect(() =>
      defineFlow({
        kind: "user-state-with-no-user",
        authentication: { requireUser: false },
        user: { stateSchema: z.object({ pref: z.string() }) },
        actions: {
          run: {
            inputSchema: z.object({}),
            block: handler({ name: "noop", execute: () => ({}) })
          }
        }
      })
    ).toThrow(/requireUser: false/);
  });

  it("rejects requireUser: false when a user-scoped resource is declared at the flow level", () => {
    const userResource = defineResource({
      scope: "user",
      stateSchema: z.object({ count: z.number() })
    });
    expect(() =>
      defineFlow({
        kind: "user-resource-with-no-user",
        authentication: { requireUser: false },
        actions: {
          run: {
            inputSchema: z.object({}),
            block: handler({ name: "noop", execute: () => ({}) })
          }
        },
        resources: { artifacts: userResource }
      })
    ).toThrow(/scope: "user"/);
  });

  it("rejects requireUser: false when a block declares a user-scoped resource", () => {
    const userResource = defineResource({
      scope: "user",
      stateSchema: z.object({ count: z.number() })
    });
    const block = handler({
      name: "with-user-res",
      resources: { artifacts: userResource },
      execute: (v: unknown) => v
    });
    expect(() =>
      defineFlow({
        kind: "block-user-res-with-no-user",
        authentication: { requireUser: false },
        actions: {
          run: { inputSchema: z.any(), block }
        }
      })
    ).toThrow(/scope: "user"/);
  });

  it("rejects requireUser: false when user.client is declared", () => {
    expect(() =>
      defineFlow({
        kind: "user-clientdata-with-no-user",
        authentication: { requireUser: false },
        user: {
          client: { expose: ["displayName"] }
        },
        actions: {
          run: {
            inputSchema: z.object({}),
            block: handler({ name: "noop", execute: () => ({}) })
          }
        }
      })
    ).toThrow(/user\.client/);
  });

  it("wires flow-level tool defaults and lifecycle hooks into generator execution", async () => {
    // Tools are compiled with `execute` wrappers that include retry and
    // lifecycle hooks. The mock model simulates the AI SDK calling execute.
    let attempts = 0;
    const onToolStarted = vi.fn();
    const onToolCompleted = vi.fn();
    const onToolErrored = vi.fn();
    const flakyTool = handler({
      name: "flaky-tool",
      execute: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("flaky");
        }

        return { ok: true };
      }
    });

    const runAction = generator({
      name: "run-generator",
      model: "test-model",
      prompt: "test-prompt",
      outputSchema: z.object({ ok: z.boolean() }),
      tools: [flakyTool]
    });

    const flow = defineFlow({
      kind: "tools-demo",
      actions: {
        run: {
          inputSchema: z.object({ text: z.string() }),
          block: runAction
        }
      },
      tools: {
        defaults: {
          retry: {
            maxAttempts: 2,
            baseDelayMs: 0
          }
        },
        onToolStarted,
        onToolCompleted,
        onToolErrored
      }
    });

    const instance = flow();
    const ctx = createMockContext({
      resolveModel: () => ({
        modelId: "test-model",
        async generate(options: any) {
          // Simulate AI SDK: call tool execute, then return final result.
          // The execute wrapper includes retry (maxAttempts: 2).
          if (options.tools?.length > 0) {
            const tool = options.tools[0];
            if (tool.execute) {
              await tool.execute({ text: "hello" });
            }
          }
          return {
            structuredOutput: { ok: true }
          };
        }
      })
    });
    await expect(runForTest(instance.actions.run.block, { text: "hello" }, ctx)).resolves.toEqual({
      ok: true
    });

    // flaky tool fails once then succeeds on retry
    expect(attempts).toBe(2);
    expect(onToolStarted).toHaveBeenCalledTimes(1);
    expect(onToolCompleted).toHaveBeenCalledTimes(1);
    expect(onToolErrored).not.toHaveBeenCalled();
  });

  it("applies flow-level tools to a webhook handler block (action in webhook form)", async () => {
    // A webhook binding is an action in webhook form, so a generator handler
    // must receive the flow's `tools` config (here: the onToolStarted observer)
    // exactly as a caller-action generator does. Without normalizing webhook
    // blocks through withFlowTools, the observer would never fire.
    const onToolStarted = vi.fn();
    const okTool = handler({
      name: "ok-tool",
      inputSchema: z.object({ text: z.string() }),
      execute: () => ({ ran: true })
    });
    const webhookGenerator = generator({
      name: "webhook-generator",
      model: "test-model",
      prompt: "test-prompt",
      outputSchema: z.object({ ok: z.boolean() }),
      tools: [okTool]
    });

    const flow = defineFlow({
      kind: "wh-tools",
      authentication: { defaultUserId: "system", requireUser: false },
      actions: {},
      tools: { onToolStarted },
      webhooks: {
        stripe: {
          on: {
            "invoice.paid": { block: webhookGenerator, input: () => ({}) }
          }
        }
      }
    });

    const instance = flow({ id: "wh-tools" });
    const ctx = createMockContext({
      resolveModel: () => ({
        modelId: "test-model",
        async generate(options: any) {
          if (options.tools?.length > 0 && options.tools[0].execute) {
            await options.tools[0].execute({ text: "hi" });
          }
          return { structuredOutput: { ok: true } };
        }
      })
    });

    const webhookBlock = instance.webhooks!.stripe.on!["invoice.paid"]!.block;
    await runForTest(webhookBlock, {}, ctx);
    expect(onToolStarted).toHaveBeenCalledTimes(1);
  });

  it("allows instance tool hooks to override flow hooks", async () => {
    const baseStarted = vi.fn();
    const overrideStarted = vi.fn();
    const okTool = handler({
      name: "ok-tool",
      execute: () => ({ ok: true })
    });

    const runAction = generator({
      name: "override-hooks-generator",
      model: "model",
      prompt: "prompt",
      outputSchema: z.object({ ok: z.boolean() }),
      tools: [okTool]
    });

    const flow = defineFlow({
      kind: "hook-override",
      actions: {
        run: {
          inputSchema: z.object({ text: z.string() }),
          block: runAction
        }
      },
      tools: {
        onToolStarted: baseStarted
      }
    });

    const instance = flow({
      tools: {
        onToolStarted: overrideStarted
      }
    });

    const ctx = createMockContext({
      resolveModel: () => ({
        modelId: "model",
        async generate(options: any) {
          // Simulate AI SDK: call tool execute, then return final result.
          if (options.tools?.length > 0) {
            const tool = options.tools[0];
            if (tool.execute) {
              await tool.execute({ text: "hello" });
            }
          }
          return {
            structuredOutput: { ok: true }
          };
        }
      })
    });
    await expect(runForTest(instance.actions.run.block, { text: "hello" }, ctx)).resolves.toEqual({
      ok: true
    });

    expect(baseStarted).not.toHaveBeenCalled();
    expect(overrideStarted).toHaveBeenCalledTimes(1);
  });

  describe("resource merging", () => {
    const observationsResource = defineResource({
      scope: "session",
      stateSchema: z.object({
        entries: z.array(z.object({ text: z.string(), score: z.number() }))
      })
    });

    const artifactsResource = defineResource({
      scope: "user",
      stateSchema: z.object({
        order: z.array(z.string()),
        byId: z.record(z.object({ title: z.string() }))
      })
    });

    const orgArtifactsResource = defineResource({
      scope: "org",
      stateSchema: z.object({
        order: z.array(z.string()),
        byId: z.record(z.object({ title: z.string() }))
      })
    });

    const flowLevelResource = defineResource({
      scope: "session",
      ref: "flow-counter",
      stateSchema: z.object({ count: z.number() })
    });

    it("bubbles block-declared session resources into the flat flow.resources map", () => {
      const block = handler({
        name: "with-resources",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "res-merge",
        actions: {
          run: { inputSchema: z.any(), block }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    it("bubbles block-declared user resources into the flat flow.resources map", () => {
      const block = handler({
        name: "with-user-res",
        resources: { artifacts: artifactsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "user-res",
        actions: {
          run: { inputSchema: z.any(), block }
        }
      });

      expect(flow.resources).toEqual({
        artifacts: artifactsResource
      });
    });

    it("bubbles block-declared org resources into the flat flow.resources map", () => {
      const block = handler({
        name: "with-proj-res",
        resources: { orgArtifacts: orgArtifactsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "proj-res",
        actions: {
          run: { inputSchema: z.any(), block }
        }
      });

      expect(flow.resources).toEqual({
        orgArtifacts: orgArtifactsResource
      });
    });

    // A flow-level entry that names a block's accessor but holds a different
    // definition used to win the merge silently: the block's reads and writes
    // went to the flow's resource and only wrong data showed it. Refused the
    // same way two blocks disagreeing on an accessor already are.
    it("rejects a flow-level resource that shadows a block's under the same accessor", () => {
      const block = handler({
        name: "block-obs",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      expect(() =>
        defineFlow({
          kind: "flow-shadows",
          actions: {
            run: { inputSchema: z.any(), block }
          },
          resources: { observations: flowLevelResource }
        })
      ).toThrow(/Resource conflict in flow "flow-shadows": "observations"/);
    });

    // The refusal is about a DIFFERENT definition under one name. Re-stating the
    // block's own reference at flow level (spreading a pattern's resources into
    // the flow map is the common case) is the same resource and must still build.
    // The lookup reads own keys only. A block accessor that names an
    // Object.prototype member must not collide with a flow map that never
    // declared it.
    it("does not refuse a block accessor named like an Object.prototype member", () => {
      const block = handler({
        name: "block-proto",
        resources: { constructor: observationsResource } as never,
        execute: (v) => v
      });

      expect(() =>
        defineFlow({
          kind: "flow-proto",
          actions: { run: { inputSchema: z.any(), block } },
          resources: { counter: flowLevelResource }
        })
      ).not.toThrow();
    });

    it("accepts a flow-level entry that repeats the block's own reference", () => {
      const block = handler({
        name: "block-obs",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "flow-restates",
        actions: {
          run: { inputSchema: z.any(), block }
        },
        resources: { observations: observationsResource, counter: flowLevelResource }
      });

      expect(flow.resources?.observations).toBe(observationsResource);
    });

    it("merges disjoint flow-level and block-declared resources into the flat map", () => {
      const block = handler({
        name: "block-obs",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "disjoint",
        actions: {
          run: { inputSchema: z.any(), block }
        },
        resources: { counter: flowLevelResource }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource,
        counter: flowLevelResource
      });
    });

    it("merges resources from multiple actions into the flat map", () => {
      const blockA = handler({
        name: "a",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const blockB = handler({
        name: "b",
        resources: { artifacts: artifactsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "multi-action",
        actions: {
          run: { inputSchema: z.any(), block: blockA },
          other: { inputSchema: z.any(), block: blockB }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource,
        artifacts: artifactsResource
      });
    });

    it("collects resources from sequencer blocks (nested collection)", () => {
      const innerBlock = handler({
        name: "inner",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const seq = sequencer({ name: "pipeline" }).step(innerBlock);

      const flow = defineFlow({
        kind: "seq-res",
        actions: {
          run: { inputSchema: z.any(), block: seq }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    // A tool block is a block like any other: the resources it declares must
    // reach the flow's map, or `ctx.resources.<key>` is undefined inside the
    // tool's `execute` with no error at build or run time.
    it("collects resources from a block reachable only as a generator's static tool", () => {
      const tool = handler({
        name: "tool-with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const chat = generator({ name: "chat", model: "mock-model", prompt: "p", tools: [tool] });

      const flow = defineFlow({
        kind: "tool-res",
        actions: {
          run: { inputSchema: z.any(), block: chat }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    it("collects resources from a tool of a generator nested in a sequencer", () => {
      const tool = handler({
        name: "tool-with-res",
        resources: { artifacts: artifactsResource },
        execute: (v) => v
      });
      const chat = generator({ name: "chat", model: "mock-model", prompt: "p", tools: [tool] });
      const seq = sequencer({ name: "pipeline" }).step(chat);

      const flow = defineFlow({
        kind: "nested-tool-res",
        actions: {
          run: { inputSchema: z.any(), block: seq }
        }
      });

      expect(flow.resources).toEqual({
        artifacts: artifactsResource
      });
    });

    // A capability that contributes a control tool turns the generator's
    // `tools` into one async resolver. The authored array is still static,
    // so its tools' resources must still be collected.
    it("collects resources from a static tool when a capability also contributes tools", () => {
      const tool = handler({
        name: "tool-with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const control = handler({ name: "control", execute: (v) => v });
      const cap = defineCapability({
        name: "control-bearing",
        presets: { withControls: { controlTools: [control] }, default: ["withControls"] }
      });
      const chat = generator({
        name: "chat",
        model: "mock-model",
        prompt: "p",
        tools: [tool],
        uses: [cap]
      });

      const flow = defineFlow({
        kind: "tool-res-with-cap",
        actions: {
          run: { inputSchema: z.any(), block: chat }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    // A dynamic `uses` entry rewrites `tools` the same way even when it
    // resolves to nothing at run time.
    it("collects resources from a static tool alongside a dynamic uses entry", () => {
      const tool = handler({
        name: "tool-with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const chat = generator({
        name: "chat",
        model: "mock-model",
        prompt: "p",
        tools: [tool],
        uses: [() => []]
      });

      const flow = defineFlow({
        kind: "tool-res-with-dynamic-uses",
        actions: {
          run: { inputSchema: z.any(), block: chat }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    // Flow-level `tools` rebuilds every generator from its built config, where
    // `uses` has already turned `tools` into a resolver. The authored array has
    // to survive that rebuild, for action and task entries alike.
    it("collects resources from a static tool alongside uses when the flow declares tools", () => {
      const tool = handler({
        name: "tool-with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const chat = generator({
        name: "chat",
        model: "mock-model",
        prompt: "p",
        tools: [tool],
        uses: [() => []]
      });

      const flow = defineFlow({
        kind: "tool-res-with-flow-tools",
        tools: { onToolStarted: () => {} },
        actions: {
          run: { inputSchema: z.any(), block: chat }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
      expect(flow.actions.run.block.staticTools).toEqual([tool]);
    });

    it("registers a block reachable both as a tool and as a sequencer step once", () => {
      const shared = handler({
        name: "shared",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const chat = generator({ name: "chat", model: "mock-model", prompt: "p", tools: [shared] });
      const seq = sequencer({ name: "pipeline" }).step(shared).step(chat);

      const flow = defineFlow({
        kind: "tool-and-step-res",
        actions: {
          run: { inputSchema: z.any(), block: seq }
        }
      });

      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    // The tool edge joins the same merge as composition, so it inherits the
    // same conflict rule rather than a silent last-write-wins.
    it("refuses a tool resource that conflicts with a step's at the same accessor", () => {
      const other = defineResource({
        scope: "session",
        stateSchema: z.object({ entries: z.array(z.string()) })
      });
      const step = handler({
        name: "step",
        resources: { observations: observationsResource },
        execute: (v) => v
      });
      const tool = handler({
        name: "tool",
        resources: { observations: other },
        execute: (v) => v
      });
      const chat = generator({ name: "chat", model: "mock-model", prompt: "p", tools: [tool] });
      const seq = sequencer({ name: "pipeline" }).step(step).step(chat);

      expect(() =>
        defineFlow({
          kind: "tool-conflict-res",
          actions: {
            run: { inputSchema: z.any(), block: seq }
          }
        })
      ).toThrow(/Resource conflict: "observations"/);
    });

    it("preserves existing flow scope config when bubbling block resources", () => {
      const block = handler({
        name: "with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "preserve-config",
        actions: {
          run: { inputSchema: z.any(), block }
        },
        session: {
          stateSchema: z.object({ mode: z.string() })
        }
      });

      expect(flow.session?.stateSchema).toBeDefined();
      expect(flow.resources).toEqual({
        observations: observationsResource
      });
    });

    it("leaves flow.resources undefined when no resources are declared anywhere", () => {
      const block = handler({
        name: "no-res",
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "no-block-res",
        actions: {
          run: { inputSchema: z.any(), block }
        }
      });

      expect(flow.resources).toBeUndefined();
      expect(flow.session).toBeUndefined();
      expect(flow.user).toBeUndefined();
      expect(flow.org).toBeUndefined();
    });

    it("bubbles block resources into flow instances created via the factory", () => {
      const block = handler({
        name: "with-res",
        resources: { observations: observationsResource },
        execute: (v) => v
      });

      const flow = defineFlow({
        kind: "instance-merge",
        actions: {
          run: { inputSchema: z.any(), block }
        }
      });

      const instance = flow({ id: "test" });
      expect(instance.resources).toEqual({
        observations: observationsResource
      });
    });

    // Regression: the effective-storage-key tuple is JSON-encoded so adjacent
    // string fields can't ambiguously concatenate. Resources whose `ref` and
    // `flowKind` would have aliased to the same naive concatenation must
    // resolve to distinct tuples.
    it("does not falsely collide resources whose fields would naively concat to the same string", () => {
      const resA = defineResource({
        ref: "x",
        scope: "user",
        flowIsolation: true,
        stateSchema: z.object({})
      });
      const resB = defineResource({
        ref: "x1y0",
        scope: "user",
        flowIsolation: false,
        stateSchema: z.object({})
      });

      // Pre-fix this would have rejected the build because both tuples
      // concatenated to "userx1y0" under the previous tupleKey impl.
      expect(() =>
        defineFlow({
          kind: "y",
          actions: {},
          resources: { a: resA, b: resB }
        })({ id: "y" })
      ).not.toThrow();
    });

    // FIX-1068: a flow-level declaration under a block's accessor that flips
    // sharedToLineage is refused with its own message, not the generic conflict.
    // Moving a resource between the running session and the lineage breaks the
    // block that declared it — a detached board claims rows in one place while
    // its child session reads an empty ledger.
    it("rejects a flow-level override that changes sharedToLineage", () => {
      const blockLedger = defineResourceCollection({
        pattern: "tasks/**",
        scope: "session",
        sharedToLineage: true,
        stateSchema: z.object({})
      });
      const flowLedger = defineResourceCollection({
        pattern: "tasks/**",
        scope: "session",
        stateSchema: z.object({})
      });
      const worker = handler({
        name: "worker",
        resources: { ledger: blockLedger },
        execute: () => "ok"
      });

      expect(() =>
        defineFlow({
          kind: "override-shared",
          actions: { run: { inputSchema: z.any(), block: worker } },
          resources: { ledger: flowLedger }
        })({ id: "override-shared" })
      ).toThrow(/sharedToLineage/);
    });

    // `ctx.resources.at` is the registry's own verb: a resource under that
    // accessor would be shadowed by it and silently unreachable by property.
    it("reserves the `at` accessor", () => {
      const notes = defineResourceCollection({ pattern: "notes/*", scope: "session", stateSchema: z.object({}) });
      expect(() => defineFlow({ kind: "reserved-at", actions: {}, resources: { at: notes } })({ id: "reserved-at" })).toThrow(
        /Resource accessor "at" in flow "reserved-at" is reserved/
      );
    });

    // `ctx.resources.acrossSessions()` is the registry's own verb too.
    it("reserves the `acrossSessions` accessor", () => {
      const notes = defineResourceCollection({ pattern: "notes/*", scope: "session", stateSchema: z.object({}) });
      expect(() =>
        defineFlow({ kind: "reserved-across", actions: {}, resources: { acrossSessions: notes } })({ id: "reserved-across" })
      ).toThrow(/Resource accessor "acrossSessions" in flow "reserved-across" is reserved/);
    });

    // A key two wakeEntry collections both match would wake one of the two
    // entries, picked by declaration order.
    it("rejects two collections whose patterns overlap and name different wake entries", () => {
      const entrySchema = z.object({});
      const inbox = defineResourceCollection({ pattern: "inbox/*", scope: "session", stateSchema: entrySchema, wakeEntry: "inboxChanged" });
      const deep = defineResourceCollection({ pattern: "inbox/**", scope: "session", stateSchema: entrySchema, wakeEntry: "deepChanged" });
      const byTopic = defineResourceCollection({ pattern: "[topic]/x", scope: "session", stateSchema: entrySchema, wakeEntry: "topicChanged" });
      const outbox = defineResourceCollection({ pattern: "outbox/*", scope: "session", stateSchema: entrySchema, wakeEntry: "outboxChanged" });
      const sameEntry = defineResourceCollection({ pattern: "inbox/**", scope: "session", stateSchema: entrySchema, wakeEntry: "inboxChanged" });
      const build = (resources: Record<string, unknown>) => () =>
        defineFlow({ kind: "wake-overlap", actions: {}, resources: resources as never })({ id: "wake-overlap" });
      expect(build({ inbox, deep })).toThrow(/"inbox" \(inbox\/\*\) and "deep" \(inbox\/\*\*\).*"inboxChanged".*"deepChanged"/);
      // `inbox/x` matches both.
      expect(build({ inbox, byTopic })).toThrow(/overlap/);
      expect(build({ inbox, outbox })).not.toThrow();
      expect(build({ inbox, sameEntry })).not.toThrow();
    });

    // A write at a single resource's key wakes the single's entry, so a waking
    // collection matching that key with another entry would never be woken there.
    it("rejects a waking single resource whose key a waking collection matches with a different entry", () => {
      const entrySchema = z.object({});
      const inbox = defineResourceCollection({ pattern: "inbox/*", scope: "session", stateSchema: entrySchema, wakeEntry: "inboxChanged" });
      const pinned = defineResource({ ref: "inbox/pinned", scope: "session", stateSchema: entrySchema, wakeEntry: "pinnedChanged" });
      const pinnedSame = defineResource({ ref: "inbox/pinned", scope: "session", stateSchema: entrySchema, wakeEntry: "inboxChanged" });
      const elsewhere = defineResource({ ref: "outbox/pinned", scope: "session", stateSchema: entrySchema, wakeEntry: "pinnedChanged" });
      const build = (resources: Record<string, unknown>) => () =>
        defineFlow({ kind: "wake-overlap-single", actions: {}, resources: resources as never })({ id: "wake-overlap-single" });
      expect(build({ inbox, pinned })).toThrow(/"pinned" \(inbox\/pinned\) and "inbox" \(inbox\/\*\).*"pinnedChanged".*"inboxChanged"/);
      expect(build({ pinned, inbox })).toThrow(/overlap/);
      expect(build({ inbox, pinned: pinnedSame })).not.toThrow();
      expect(build({ inbox, pinned: elsewhere })).not.toThrow();
    });

    // FIX-1068: `defineResource` guards this too, but a resource can reach a
    // flow without passing through it, so the flow-build check has to stand on
    // its own — otherwise a user-scoped resource carrying the flag would build
    // clean and mean nothing at runtime.
    it("rejects sharedToLineage on a non-session-scoped resource at flow build", () => {
      const shared = {
        ref: "leaked",
        scope: "user" as const,
        sharedToLineage: true,
        stateSchema: z.object({})
      };

      expect(() =>
        defineFlow({
          kind: "shared-outside-session",
          actions: {},
          resources: { shared: shared as never }
        })({ id: "shared-outside-session" })
      ).toThrow(/sharedToLineage: true on a user-scoped resource/);
    });
  });

  describe("scope client config normalization (FIX-505)", () => {
    it("accepts client.expose and exposes it on the instance", () => {
      const flow = defineFlow({
        kind: "ccnorm-1",
        actions: {},
        session: {
          stateSchema: z.object({ count: z.number().default(0) }),
          client: { expose: ["count"] }
        }
      });
      expect(flow.session?.client?.expose).toEqual(["count"]);
    });

    // FIX-2623: `derived` is removed. A flow written for it is refused by
    // name at definition, at every scope, rather than its values silently
    // never reaching the client (BP-030).
    it.each(["session", "user", "org"] as const)("refuses a %s.client.derived, naming views", (scope) => { // retired-name-refusal: the removed key, refused
      const legacy = { client: { derived: { greeting: () => "hi" } } } as never; // retired-name-refusal: the removed key, refused
      expect(() => defineFlow({ kind: `derived-${scope}`, actions: {}, [scope]: legacy })).toThrow(
        new RegExp(`${scope}\\.client declares "derived", which was removed\\. Declare a view`)
      );
    });

    it("refuses an empty derived too: the key itself is the removed shape", () => {
      expect(() => defineFlow({ kind: "derived-empty", actions: {}, session: { client: { derived: {} } } as never })).toThrow( // retired-name-refusal: the removed key, refused
        /session\.client declares "derived"/
      );
    });

    it("throws when expose names a key not on stateSchema (introspectable)", () => {
      expect(() =>
        defineFlow({
          kind: "ccnorm-5",
          actions: {},
          session: {
            stateSchema: z.object({ count: z.number().default(0) }),
            client: { expose: ["missing" as "count"] }
          }
        })
      ).toThrow(/expose names key\(s\) not on session\.stateSchema/);
    });

    it("skips expose validation when stateSchema is not introspectable", () => {
      expect(() =>
        defineFlow({
          kind: "ccnorm-6",
          actions: {},
          session: {
            stateSchema: z.unknown(),
            client: { expose: ["whatever" as never] }
          }
        })
      ).not.toThrow();
    });
  });
});
