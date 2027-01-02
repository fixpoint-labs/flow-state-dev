/** How each project starts, kept per user and by the project's folder. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Setup } from "../ui/rules";

export const setupSchema = z.object({ install: z.string().max(500), start: z.string().max(500), files: z.array(z.string().max(300)).max(20) });
const keptSchema = z.object({ projects: z.record(setupSchema) });
type Kept = z.infer<typeof keptSchema>;

export const resources = { tryIt: defineResource({ ref: "try-it/projects", scope: "user", flowIsolation: false, stateSchema: keptSchema, default: { projects: {} } as Kept }) } as const;
const ref = (ctx: BlockContext) => (ctx.resources as unknown as { tryIt: { readonly state: Kept } }).tryIt;

export const readSetup = (ctx: BlockContext, folder: string): Setup | null => {
  const { projects } = ref(ctx).state;
  return Object.hasOwn(projects, folder) ? projects[folder]! : null;
};
export const keepSetup = (ctx: BlockContext, folder: string, setup: Setup): Promise<unknown> =>
  retryOnConflict(() => updateStateWith(ref(ctx) as never, ((now: Kept) => ({ state: { projects: { ...now.projects, [folder]: setup } }, result: null })) as never));
