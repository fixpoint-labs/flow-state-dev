/**
 * Request-time mode: configs live in a resource collection, and one flow runs whichever one a request
 * names. `save` checks a config against the flow's catalog before storing it, so a stored config
 * always names blocks the flow can run. `run` is a router whose pick is the config compiled on the
 * spot: the run is the same sequencer build-time mode makes, so the two modes can't drift.
 *
 * The catalog is the router's `routes`, so the catalog blocks' resources install with the flow. A
 * router refuses a pick outside its routes; `validateRoute` widens that to "a workflow this router
 * compiled from the catalog", so a config still can't reach a block outside it. Compiled sequencers
 * are cached by config text, so an unchanged config is one block across requests.
 *
 * The pick is named `<name>@v<version>`. A router re-decides on resume and refuses a pick whose name
 * differs from the recorded one, so a run suspended on v1 and resumed after a save of v2 fails
 * closed instead of finishing on a different workflow. Pinning the run to v1 is the real fix.
 */
import { defineFlow, defineResourceCollection, handler, router } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Catalog, checkWorkflow, compileWorkflow } from "./compile";
import { type WorkflowSpec, workflowSpecSchema } from "./spec";

/** Saved workflow configs, one per name. User-scoped here; a team would put them on the org. */
export const workflowConfigs = defineResourceCollection({
  pattern: "workflows/[name]",
  scope: "user",
  stateSchema: z.object({ spec: workflowSpecSchema, version: z.number() })
} as Parameters<typeof defineResourceCollection>[0]);

type Stored = { spec: WorkflowSpec; version: number };
const configs = (ctx: BlockContext) => (ctx.resources as unknown as { configs: ResourceCollectionRef<Record<string, any>> }).configs;

export function workflowRunnerFlow(options: { kind?: string; catalog: Catalog }) {
  const { catalog } = options;
  const resources = { configs: workflowConfigs };
  const compiled = new Map<string, unknown>();
  const built = new WeakSet<object>();

  const save = handler({
    name: "save-workflow",
    inputSchema: z.object({ spec: z.unknown() }),
    outputSchema: z.object({ name: z.string(), version: z.number() }),
    resources,
    execute: async ({ spec: raw }, ctx) => {
      const spec = checkWorkflow(raw, catalog);
      const existing = await configs(ctx).getOptional({ name: spec.name });
      const version = ((existing?.state as Stored | undefined)?.version ?? 0) + 1;
      await configs(ctx).upsert({ name: spec.name }, { spec, version });
      return { name: spec.name, version };
    }
  });

  const run = router({
    name: "run-workflow",
    inputSchema: z.object({ workflow: z.string(), input: z.unknown() }),
    resources,
    routes: Object.values(catalog) as never,
    execute: async (request: { workflow: string }, ctx: BlockContext) => {
      const stored = await configs(ctx).getOptional({ name: request.workflow });
      if (!stored) throw new Error(`no saved workflow "${request.workflow}"`);
      const { spec, version } = stored.state as Stored;
      const key = JSON.stringify([spec, version]);
      let block = compiled.get(key);
      if (!block) {
        // A config can be valid when saved and not now: the catalog changed under it.
        block = compileWorkflow(spec, catalog, { name: `${spec.name}@v${version}` }).connectInput((r: { input: unknown }) => r.input);
        compiled.set(key, block);
        built.add(block as object);
      }
      return block as never;
    },
    validateRoute: (candidate: object) => built.has(candidate)
  } as never);

  return defineFlow({
    kind: options.kind ?? "workflow-runner",
    resources,
    actions: { save: { block: save }, run: { block: run } }
  } as never);
}
