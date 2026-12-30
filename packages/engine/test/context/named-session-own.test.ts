/**
 * `ctx.resources.at` naming the run's own session, at the seam
 * (`createNamedSessionAt`): its answer is the run's own registry with each
 * session single resource handed out as an async handle.
 *
 * Why this matters: the answer must stay the run's registry, not a copy of it
 * taken once. A member the registry is given after the first call, and a
 * single resource it holds only later, must read the same through `at` as
 * through the registry itself, or the one shape `at` promises drifts.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineResource } from "@flow-state-dev/core";
import type { AnyResourceRef, ResourceRegistry } from "@flow-state-dev/core/types";
import { createNamedSessionAt, type NamedSessionAtInputs } from "../../src/context/named-session-resources";

const prefs = defineResource({ scope: "session", stateSchema: z.object({ theme: z.string().default("light") }) });
const later = defineResource({ scope: "session", stateSchema: z.object({ n: z.number().default(0) }) });

/** A stand-in for the run's own single resource ref: what `at` wraps. */
const singleRef = (path: string, state: Record<string, unknown>) => ({ path, scope: "session", uri: `session/${path}`, state }) as unknown as AnyResourceRef;

function ownAt(registry: Record<string, unknown>) {
  const flat = registry as unknown as ResourceRegistry<Record<string, AnyResourceRef>>;
  const inputs = {
    options: {},
    stores: {},
    userId: "alice",
    resolvedOrgId: "acme",
    sessionId: "own",
    noSession: false,
    runKind: "person",
    runResolvedBy: undefined,
    sessionResourceConfigs: { prefs, later },
    accessorScope: { prefs: "session", later: "session" },
    scopeBuckets: { session: {} },
    inView: false,
    flatResourcesRegistry: flat
  } as unknown as NamedSessionAtInputs;
  return createNamedSessionAt(inputs).at;
}

describe("at() naming the run's own session", () => {
  it("sees members the run's registry is given after the first call, and single resources it holds only later", async () => {
    const registry: Record<string, unknown> = {
      prefs: singleRef("prefs", { theme: "dark" }),
      get: (name: string) => registry[name],
      list: () => [registry.prefs]
    };
    const at = ownAt(registry);
    const first = at({ session: "own" }) as unknown as Record<string, any>;
    expect(await first.prefs.readState()).toEqual({ theme: "dark" });

    // Given later, as `acrossSessions` is assigned after `at`.
    registry.acrossSessions = () => "across";
    registry.later = singleRef("later", { n: 3 });
    const again = at({ session: "own" }) as unknown as Record<string, any>;
    expect(again.acrossSessions()).toBe("across");
    expect(typeof again.later.readState).toBe("function");
    expect(await again.later.readState()).toEqual({ n: 3 });
    expect(await again.get("later").readState()).toEqual({ n: 3 });
  });
});
