/** Where brainstorms live: one record each, one short list of them all, and one resource for each of their files (`files.ts`). */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, ResourceFile } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Brainstorm, type Change, type Line, lineOf, MOST, Refused } from "../ui/rules";
import { brainstormSchema, listSchema } from "./schema";

export const listResources = {
  uxStudioList: defineResource({ ref: "ux-studio/list", scope: "user", flowIsolation: false, stateSchema: listSchema, default: { brainstorms: [] } as z.infer<typeof listSchema> }),
} as const;
export const resources = {
  ...listResources,
  uxStudio: defineResourceCollection({ pattern: "ux-studio/brainstorms/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: brainstormSchema }),
  uxStudioFiles: defineResourceCollection({ pattern: "ux-studio/files/**", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: z.object({}) }),
} as const;

type List = { readonly brainstorms: readonly Line[] };
type Kept = { readonly state: Brainstorm };
type Records = {
  getOptional(key: string): Promise<Kept | undefined>;
  create(key: string, state: Brainstorm): Promise<Kept>;
  delete(key: string): Promise<void>;
};
/** One kept file. `path` is its whole storage key. */
export interface Held {
  readonly path: string;
  readFile(): Promise<ResourceFile>;
  writeFile(file: ResourceFile): Promise<void>;
}
type Files = {
  getOptional(key: string): Promise<Held | undefined>;
  getOrCreate(key: string): Promise<Held>;
  list(prefix: string): Promise<Held[]>;
  delete(key: string): Promise<void>;
};
// The context a block gets isn't typed by the resources it declares, so the casts are here once.
const listOf = (ctx: BlockContext) => (ctx.resources as unknown as { uxStudioList: { readonly state: List } }).uxStudioList;
const recordsOf = (ctx: BlockContext) => (ctx.resources as unknown as { uxStudio: Records }).uxStudio;
export const filesOf = (ctx: BlockContext) => (ctx.resources as unknown as { uxStudioFiles: Files }).uxStudioFiles;

export const readList = (ctx: BlockContext): readonly Line[] => listOf(ctx).state.brainstorms;
export async function readOne(ctx: BlockContext, id: string): Promise<Brainstorm | undefined> {
  const kept = await recordsOf(ctx).getOptional(id);
  // A read answers what was stored, as it was: one from before a field was added gets its default here.
  return kept && brainstormSchema.parse(kept.state);
}
export async function needOne(ctx: BlockContext, id: string): Promise<Brainstorm> {
  const one = await readOne(ctx, id);
  if (one === undefined) throw new Refused("This brainstorm was deleted.");
  return one;
}

const changeList = (ctx: BlockContext, next: (now: readonly Line[]) => readonly Line[]) =>
  retryOnConflict(() => updateStateWith(listOf(ctx) as never, (now: List) => ({ state: { brainstorms: next(now.brainstorms) }, result: undefined }) as never));
/** Put a brainstorm's line in the list. Two writes can arrive in either order: the later state wins. */
const list = (ctx: BlockContext, one: Brainstorm) =>
  changeList(ctx, (now) => (now.some((line) => line.id === one.id && line.rev >= one.rev) ? now : [...now.filter((line) => line.id !== one.id), lineOf(one)]));

export async function add(ctx: BlockContext, one: Brainstorm): Promise<void> {
  if (readList(ctx).filter((line) => !line.archived).length >= MOST.brainstorms) throw new Refused(`You have ${MOST.brainstorms} brainstorms. Archive or delete some first.`);
  await recordsOf(ctx).create(one.id, one);
  await list(ctx, one);
}
/** Change a brainstorm as it is now, in one step, so two windows never lose each other's change. A `Refused` is thrown, and nothing is stored. */
export async function change(ctx: BlockContext, id: string, by: Change): Promise<Brainstorm> {
  const kept = await recordsOf(ctx).getOptional(id);
  if (kept === undefined) throw new Refused("This brainstorm was deleted.");
  const one = (await retryOnConflict(() =>
    updateStateWith(kept as never, (now: Brainstorm) => {
      const state = apply(brainstormSchema.parse(now), by);
      return { state, result: state } as never;
    }),
  )) as Brainstorm;
  await list(ctx, one);
  return one;
}
export async function drop(ctx: BlockContext, id: string): Promise<void> {
  await recordsOf(ctx).delete(id);
  await changeList(ctx, (now) => now.filter((line) => line.id !== id));
}

/** Run `make`; a refusal comes back in words instead of failing the request. */
export async function told<T extends object>(make: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await make();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { refused: error.message };
  }
}
