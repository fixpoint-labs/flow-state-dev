/** Where artifacts live: one list per user, and one record per version for its content. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Artifact, add, addVersion, dropped, EMPTY, find, latest, type Library, type NewVersion, Refused, wrongWith } from "../ui/rules";

export const versionSchema = z.object({ n: z.number(), key: z.string(), at: z.number(), by: z.string(), note: z.string(), size: z.number(), session: z.string(), reply: z.string(), model: z.string().optional() });
export const artifactSchema = z.object({ id: z.string(), title: z.string(), kind: z.string(), versions: z.array(versionSchema).min(1), sample: z.boolean(), chat: z.string().optional() });
export const makingSchema = z.object({ session: z.string(), at: z.number(), text: z.string(), kind: z.string(), template: z.string(), own: z.boolean() });
const librarySchema = z.object({ artifacts: z.array(artifactSchema), making: z.array(makingSchema).optional() });

/** What a block that reads or changes the list declares. */
export const resources = {
  artifacts: defineResource({ ref: "artifacts/library", scope: "user", flowIsolation: false, stateSchema: librarySchema, default: EMPTY as z.infer<typeof librarySchema>, userVisible: true }),
} as const;
/** The same, with the versions' content. Read one version at a time. */
export const contentResources = {
  ...resources,
  artifactContent: defineResourceCollection({ pattern: "artifacts/content/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: z.object({ text: z.string() }), userVisible: true }),
} as const;

type Contents = {
  getOptional(key: string): Promise<{ readonly state: { readonly text: string } } | undefined>;
  upsert(key: string, state: { text: string }): Promise<unknown>;
  delete(key: string): Promise<void>;
};
// The context a tool gets isn't typed by the resources it declares, so the casts are here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { artifacts: { readonly state: Library } }).artifacts;
export const contentsOf = (ctx: BlockContext) => (ctx.resources as unknown as { artifactContent: Contents }).artifactContent;

export const read = (ctx: BlockContext): Library => refOf(ctx).state;
export const readContent = async (ctx: BlockContext, key: string): Promise<string | undefined> => (await contentsOf(ctx).getOptional(key))?.state.text;

/** Change the list by `next`, in one step. What no version holds any more is deleted after. */
export async function change(ctx: BlockContext, next: (now: Library) => Library): Promise<Library> {
  let before: Library = EMPTY;
  // Workstation and the user can save at once, and the write alone gives up after three tries.
  const after = (await retryOnConflict(() =>
    updateStateWith(refOf(ctx) as never, (now: unknown) => {
      before = now as Library;
      const state = next(before);
      return { state, result: state } as never;
    }),
  )) as Library;
  // The list is saved by now. A content that won't go is one no version leads to, not a failed save.
  await Promise.allSettled(dropped(before, after).map((key) => contentsOf(ctx).delete(key)));
  return after;
}

/** Run `work`, with a refusal as an answer instead of a failure. */
export async function answering<T extends object>(work: () => Promise<T>): Promise<({ ok: true } & T) | { ok: false; said: string; code?: "gone" }> {
  try {
    return { ok: true, ...(await work()) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, said: error.message, ...(error.code === undefined ? {} : { code: error.code }) };
    throw error;
  }
}

export interface Saving {
  /** The artifact to add a version to; none for a new one. */
  readonly artifact?: string;
  /** The newest version the one who saves knows of. Another by now, and it is refused, so nobody's work is undone unseen. */
  readonly newest?: number;
  readonly title: string;
  readonly kind: string;
  readonly content: string;
  readonly note: string;
  readonly by: string;
  readonly session: string;
  readonly reply: string;
  /** The model that wrote it, when a teammate saves its own work. */
  readonly model?: string;
}

/** Keep `one` as a new artifact, or as the next version of one. */
export async function save(ctx: BlockContext, kinds: readonly string[], given: Saving): Promise<{ id: string; version: number }> {
  // Files from Windows end their lines another way, which would make every line of a comparison new.
  const one = { ...given, content: given.content.replace(/\r\n?/g, "\n") };
  if (!kinds.includes(one.kind)) throw new Refused(`There is no kind "${one.kind}". There is ${kinds.join(", ")}.`);
  const wrong = wrongWith(one.kind, one.content);
  if (wrong !== undefined) throw new Refused(wrong);
  if (one.artifact !== undefined) {
    const last = latest(find(read(ctx), one.artifact));
    if (last.size === one.content.length && (await readContent(ctx, last.key)) === one.content) throw new Refused(`Nothing changed: this is the same as version ${last.n}.`);
  }
  const id = one.artifact ?? `a-${crypto.randomUUID().slice(0, 13)}`;
  const key = `c-${crypto.randomUUID()}`;
  const version: NewVersion = { key, at: Date.now(), by: one.by, note: one.note, size: one.content.length, session: one.session, reply: one.reply, ...(one.model ? { model: one.model } : {}) };
  // The content first, so a version in the list always has it.
  await contentsOf(ctx).upsert(key, { text: one.content });
  try {
    const after = await change(ctx, (now) => (one.artifact === undefined ? add(now, { id, title: one.title, kind: one.kind }, version) : addVersion(now, id, one.kind, version, one.newest)));
    return { id, version: after.artifacts.find((artifact) => artifact.id === id)!.versions.find((saved) => saved.key === key)!.n };
  } catch (error) {
    await contentsOf(ctx).delete(key).catch(() => undefined);
    throw error;
  }
}

/** Put the sample in an empty list. */
export async function putSample(ctx: BlockContext, sample: readonly { artifact: Artifact; contents: readonly string[] }[]): Promise<void> {
  if (read(ctx).artifacts.length > 0) return;
  for (const { artifact, contents } of sample) await Promise.all(artifact.versions.map((version, at) => contentsOf(ctx).upsert(version.key, { text: contents[at]! })));
  await change(ctx, (now) => (now.artifacts.length > 0 ? now : { ...now, artifacts: sample.map((one) => one.artifact) }));
}
