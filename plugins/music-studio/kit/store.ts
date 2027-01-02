/** Where songs live: one record each, one short list of them all, and one resource for each take's sound and the times of its words. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, ResourceFile } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Change, type Line, lineOf, MOST, Refused, type Song } from "../ui/rules";
import { listSchema, songSchema } from "./schema";
import type { Sound } from "./sketch";

export const listResources = {
  musicStudioList: defineResource({ ref: "music-studio/list", scope: "user", flowIsolation: false, stateSchema: listSchema, default: { songs: [] } as z.infer<typeof listSchema> }),
} as const;
export const resources = {
  ...listResources,
  musicStudio: defineResourceCollection({ pattern: "music-studio/songs/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: songSchema }),
  /** `<take>.audio`, and `<take>.words` where its maker said when each word is sung. The screens read them as files. */
  musicStudioSound: defineResourceCollection({ pattern: "music-studio/sound/**", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: z.object({}), client: { content: { read: true } } }),
} as const;

type List = { readonly songs: readonly Line[] };
type Kept = { readonly state: Song };
type Records = { getOptional(key: string): Promise<Kept | undefined>; create(key: string, state: Song): Promise<Kept>; delete(key: string): Promise<void> };
type File = { readFile(): Promise<ResourceFile>; writeFile(file: ResourceFile): Promise<void> };
type Files = { getOptional(key: string): Promise<File | undefined>; getOrCreate(key: string): Promise<File>; delete(key: string): Promise<void> };
// The context a block gets isn't typed by the resources it declares, so the casts are here once.
const listOf = (ctx: BlockContext) => (ctx.resources as unknown as { musicStudioList: { readonly state: List } }).musicStudioList;
const recordsOf = (ctx: BlockContext) => (ctx.resources as unknown as { musicStudio: Records }).musicStudio;
const filesOf = (ctx: BlockContext) => (ctx.resources as unknown as { musicStudioSound: Files }).musicStudioSound;

export const readList = (ctx: BlockContext): readonly Line[] => listOf(ctx).state.songs;
export async function readOne(ctx: BlockContext, id: string): Promise<Song | undefined> {
  const kept = await recordsOf(ctx).getOptional(id);
  return kept && songSchema.parse(kept.state);
}
export async function needOne(ctx: BlockContext, id: string): Promise<Song> {
  const song = await readOne(ctx, id);
  if (song === undefined) throw new Refused("This song was deleted.");
  return song;
}

const changeList = (ctx: BlockContext, next: (now: readonly Line[]) => readonly Line[]) =>
  retryOnConflict(() => updateStateWith(listOf(ctx) as never, (now: List) => ({ state: { songs: next(now.songs) }, result: undefined }) as never));
/** Put a song's line in the list. Two writes can arrive in either order: the later state wins. */
const list = (ctx: BlockContext, song: Song) =>
  changeList(ctx, (now) => (now.some((line) => line.id === song.id && line.rev >= song.rev) ? now : [...now.filter((line) => line.id !== song.id), lineOf(song)]));

export async function add(ctx: BlockContext, song: Song): Promise<Song> {
  if (readList(ctx).length >= MOST.songs) throw new Refused(`You have ${MOST.songs} songs. Delete some you no longer need.`);
  await recordsOf(ctx).create(song.id, song);
  await list(ctx, song);
  return song;
}
/** Change a song as it is now, in one step, so two writers never lose each other's change. A `Refused` is thrown, and nothing is stored. */
export async function change(ctx: BlockContext, id: string, by: Change): Promise<Song> {
  const kept = await recordsOf(ctx).getOptional(id);
  if (kept === undefined) throw new Refused("This song was deleted.");
  const song = (await retryOnConflict(() =>
    updateStateWith(kept as never, (now: Song) => {
      const state = apply(songSchema.parse(now), by);
      return { state, result: state } as never;
    }),
  )) as Song;
  await list(ctx, song);
  return song;
}

const TIMES = "application/json";
export async function keepSound(ctx: BlockContext, take: string, { bytes, mediaType, words }: Sound): Promise<void> {
  await (await filesOf(ctx).getOrCreate(`${take}.audio`)).writeFile({ bytes, mediaType });
  if (words !== undefined) await (await filesOf(ctx).getOrCreate(`${take}.words`)).writeFile({ bytes: Buffer.from(JSON.stringify(words)), mediaType: TIMES });
}
export async function dropSound(ctx: BlockContext, take: string): Promise<void> {
  for (const name of [`${take}.audio`, `${take}.words`]) if ((await filesOf(ctx).getOptional(name)) !== undefined) await filesOf(ctx).delete(name);
}
/** Delete a song and all its sound. */
export async function drop(ctx: BlockContext, song: Song): Promise<void> {
  // The record first: a take that comes in meanwhile finds no song, and takes its sound back.
  await recordsOf(ctx).delete(song.id);
  await changeList(ctx, (now) => now.filter((line) => line.id !== song.id));
  for (const take of song.takes) await dropSound(ctx, take.id);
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
