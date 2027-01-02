/** The comments on each document and Maker's answers to them: one record per artifact, beside it. */
import { defineResourceCollection, handler } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { answered, carried, drop, keptOf, marksOf, MOST, NO_TALK, requestFor, send, sentOf, traced, undone, write, wrongAnswers, type Asked, type Given, type Talk } from "../ui/comments";
import { find, latest, Refused } from "../ui/rules";
import { answering, contentResources, read, readContent, save, type Saving } from "./store";

const place = z.object({ nth: z.number(), line: z.string(), under: z.string() });
const outcome = z.enum(["changed", "unchanged", "needs_info"]);
const mark = z.object({ at: z.number(), before: z.string(), after: z.string(), comments: z.array(z.string()) });
export const talkSchema = z.object({
  comments: z.array(z.object({ id: z.string(), on: z.string(), quote: z.string(), place: place.optional(), text: z.string(), state: z.enum(["draft", "sent", "answered"]), outcome: outcome.optional(), note: z.string().optional() })),
  rounds: z.array(z.object({ version: z.string(), marks: z.array(mark) })),
});
export const talkResources = {
  ...contentResources,
  artifactComments: defineResourceCollection({ pattern: "artifacts/comments/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: talkSchema }),
} as const;

type Kept = { readonly state: Talk };
type Talks = { getOptional(key: string): Promise<Kept | undefined>; create(key: string, state: Talk): Promise<Kept>; delete(key: string): Promise<void> };
const talksOf = (ctx: BlockContext) => (ctx.resources as unknown as { artifactComments: Talks }).artifactComments;

export const readTalk = async (ctx: BlockContext, id: string): Promise<Talk> => (await talksOf(ctx).getOptional(id))?.state ?? NO_TALK;
/** Change what stands on artifact `id`, in one step. What stands on a version that isn't kept any more goes. */
async function changeTalk(ctx: BlockContext, id: string, next: (now: Talk) => Talk): Promise<Talk> {
  const versions = find(read(ctx), id).versions.map((one) => one.key);
  return (await retryOnConflict(async () => {
    // Two windows can write the first one at once: the later finds it made.
    const kept = (await talksOf(ctx).getOptional(id)) ?? (await talksOf(ctx).create(id, NO_TALK).catch(async (error: unknown) => (await talksOf(ctx).getOptional(id)) ?? Promise.reject(error)));
    return updateStateWith(kept as never, (now: unknown) => {
      const state = keptOf(next(now as Talk), versions);
      return { state, result: state } as never;
    });
  })) as Talk;
}
export const dropTalk = (ctx: BlockContext, id: string): Promise<void> => talksOf(ctx).delete(id);
/** Once `id` is part of `into`, so are its comments. */
export async function joinTalk(ctx: BlockContext, id: string, into: string): Promise<void> {
  const from = await readTalk(ctx, id);
  if (from.comments.length + from.rounds.length > 0) await changeTalk(ctx, into, (now) => ({ comments: [...now.comments, ...from.comments], rounds: [...now.rounds, ...from.rounds] }));
  await dropTalk(ctx, id);
}

/** The document as Maker was told to start from it. */
async function newestOf(ctx: BlockContext, id: string, newest: number) {
  const artifact = find(read(ctx), id);
  const version = latest(artifact);
  if (version.n !== newest) throw new Refused(`Its newest version is ${version.n}, not ${newest}: somebody saved meanwhile. Start again from that one.`);
  const content = await readContent(ctx, version.key);
  if (content === undefined) throw new Refused("That version isn't kept any more.");
  return { artifact, version, content };
}
type Next = Pick<Saving, "note" | "by" | "session" | "reply" | "model">;
/** Save the next version of a document, and what stands on it with it. */
async function saveWith(ctx: BlockContext, kinds: readonly string[], id: string, newest: number, content: string, by: Next, next: (now: Talk, key: string) => Talk) {
  const { kind, title } = find(read(ctx), id);
  const done = await save(ctx, kinds, { artifact: id, newest, title, kind, content, ...by });
  const { key } = find(read(ctx), id).versions.find((one) => one.n === done.version)!;
  await changeTalk(ctx, id, (now) => next(now, key));
  return done;
}

/** Maker's answers, with the changes they make: a new version, or only words when nothing is to change. */
export async function answerComments(ctx: BlockContext, kinds: readonly string[], given: { artifact: string; newest: number; changes: readonly Asked[]; answers: readonly Given[] }, by: Next): Promise<{ id: string; version?: number }> {
  const { artifact, version, content } = await newestOf(ctx, given.artifact, given.newest);
  const sent = sentOf(await readTalk(ctx, artifact.id));
  if (sent.length === 0) throw new Refused("No comment waits for an answer. For any other change, use editArtifact.");
  const { text, marks } = traced(content, given.changes, sent);
  const wrong = wrongAnswers(sent, given.answers, marks);
  if (wrong !== undefined) throw new Refused(`${wrong} Give each of the ${sent.length} comments one answer.`);
  if (marks.length > 0) return saveWith(ctx, kinds, artifact.id, given.newest, text, by, (now, key) => answered(now, key, given.answers, marks));
  await changeTalk(ctx, artifact.id, (now) => answered(now, version.key, given.answers, marks));
  return { id: artifact.id };
}

const id = z.string().min(1).max(100);
const answer = z.object({ ok: z.boolean(), said: z.string().optional(), code: z.literal("gone").optional(), id: z.string().optional(), version: z.number().optional(), message: z.string().optional() });

/** What the screens can do with them. */
export const createTalkActions = (kinds: readonly string[]) => [
  handler({
    name: "comment",
    inputSchema: z.object({ artifact: id, comment: z.object({ id, on: id, quote: z.string(), place: place.optional(), text: z.string().max(MOST.comment) }) }),
    outputSchema: answer,
    resources: talkResources,
    execute: ({ artifact, comment }, ctx) =>
      answering(async () => {
        const one = find(read(ctx), artifact);
        if (one.sample || one.kind !== "document") throw new Refused("Only your own documents take comments.");
        await changeTalk(ctx, artifact, (now) => write(now, comment));
        return {};
      }),
  }),
  handler({
    name: "dropComment",
    inputSchema: z.object({ artifact: id, id }),
    outputSchema: answer,
    resources: talkResources,
    execute: (input, ctx) =>
      answering(async () => {
        await changeTalk(ctx, input.artifact, (now) => drop(now, input.id));
        return {};
      }),
  }),
  handler({
    name: "sendComments",
    inputSchema: z.object({ artifact: id, ids: z.array(id).max(MOST.comments) }),
    outputSchema: answer,
    resources: talkResources,
    execute: (input, ctx) =>
      answering(async () => {
        const talk = await changeTalk(ctx, input.artifact, (now) => send(now, input.ids));
        return { message: requestFor(input.artifact, latest(find(read(ctx), input.artifact)).n, sentOf(talk)) };
      }),
  }),
  handler({
    name: "undoChanges",
    inputSchema: z.object({ artifact: id, newest: z.number().int(), marks: z.array(z.number().int()).min(1) }),
    outputSchema: answer,
    resources: talkResources,
    execute: ({ artifact, newest, marks }, ctx) =>
      answering(async () => {
        const { version, content } = await newestOf(ctx, artifact, newest);
        const left = undone(content, marksOf(await readTalk(ctx, artifact), version.key), marks);
        return saveWith(ctx, kinds, artifact, newest, left.text, { note: marks.length === 1 ? "Undid a change" : `Undid ${marks.length} changes`, by: "", session: "", reply: "" }, (now, key) => carried(now, version.key, key, left.marks));
      }),
  }),
];
