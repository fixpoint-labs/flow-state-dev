/**
 * A type's own check, run the same way for a look and for an orchestrator: is this item at one of
 * its ends? What it gets is the source's facts, or the item itself when there's no source.
 */
import { handler, router, sequencer } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { builtBlock, type DefinedWorkItemType } from "./type";
import type { WorkItemTypes } from "./writes";

const notYetSchema = z.object({ notYet: z.string().min(1) });
/** What the check came to. `failed` is a check that broke. */
export const acceptedOf = z.union([z.string(), notYetSchema, z.object({ failed: z.string() })]).nullable();

/** What `type`'s `accept` may answer. */
export const acceptAnswer = (type: DefinedWorkItemType) => z.union([z.enum(type.outcomes as unknown as [string, ...string[]]), notYetSchema]).nullable();

/** Run the type's check beside whatever turn asked. A check that breaks is an answer too: it never ends the turn. */
export function acceptRouter(types: WorkItemTypes, prefix: string, installation: WorkerInstallation): BlockDefinition<any, any> {
  const checks = new Map(
    Object.values(types).map((type) => {
      const broke = handler({
        name: `${prefix}-${type.name}-accept-failed`,
        inputSchema: z.unknown(),
        outputSchema: z.object({ failed: z.string() }),
        execute: (error) => {
          console.warn(`[work-items] the check on a ${type.name} failed: ${errorText(error)}`);
          return { failed: `The check on the finished work didn't work: ${errorText(error)}` };
        },
      });
      const check = sequencer({ name: `${prefix}-${type.name}-accept`, inputSchema: z.any() })
        .step(builtBlock(type.accept, installation) as never)
        .map((answer: unknown) => acceptAnswer(type).parse(answer))
        .rescue([{ block: broke }]);
      return [type.name, check as unknown as BlockDefinition<any, any>];
    }),
  );
  // Before its source has answered once, there's nothing to check.
  const nothing = handler({ name: `${prefix}-nothing-to-accept`, inputSchema: z.any(), outputSchema: z.null(), execute: () => null });
  return router({
    name: `${prefix}-accepts`,
    inputSchema: z.object({ type: z.string(), facts: z.unknown() }).passthrough(),
    outputSchema: z.any(),
    routes: [nothing, ...checks.values()] as never,
    execute: ({ type, facts, turn }: { type: string; facts: unknown; turn?: unknown }) =>
      (facts === null || facts === undefined ? nothing : checks.get(type)!).connectInput(() => facts).connectOutput((answer: unknown) => ({ turn, answer })) as never,
  } as never) as BlockDefinition<any, any>;
}
