/**
 * Where it is all kept, one record each: which repository, the pull requests GitHub listed for it, what the user and
 * the reviews added to them, and the reviews of one pull request.
 */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Board, KINDS, MINUTE, MOST, type Pull, type Reviewed, type Run, SEVERITIES, speaking, summaryOf, TOPICS, WHOSE } from "../ui/rules";

const names = z.array(z.string());
export const pullSchema = z.object({
  n: z.number().int(),
  title: z.string(),
  author: z.string(),
  whose: z.enum(WHOSE),
  first: z.boolean(),
  fork: z.boolean(),
  draft: z.boolean(),
  base: z.string(),
  branch: z.string(),
  head: z.string(),
  created: z.number(),
  updated: z.number(),
  added: z.number(),
  removed: z.number(),
  files: z.number(),
  labels: names,
  fits: z.enum(["yes", "no", "unknown"]),
  verdict: z.string(),
  decision: z.enum(["approved", "changes", "needed"]).nullable(),
  approvedBy: names,
  changesBy: names,
  threads: z.number(),
  threadsMore: z.boolean(),
  failing: names,
  failed: z.number(),
  running: z.number(),
  kind: z.enum(KINDS),
  kindBy: z.enum(["you", "title", "label", "files", "branch", "model", "nothing"]),
  touches: names,
  withheld: z.boolean(),
});
const stateSchema = z.enum(["reading", "checking", "done", "stopped", "failed"]);
const summarySchema = z.object({ run: z.string(), at: z.number(), head: z.string(), models: names, state: stateSchema, title: z.string().optional(), must: z.number(), should: z.number(), minor: z.number(), security: z.number() });
const troubleSchema = z.object({ said: z.string(), at: z.number() }).nullable();
export const boardSchema = z.object({
  repository: z.string().nullable(),
  main: z.string(),
  at: z.number().nullable(),
  reading: z.boolean(),
  trouble: troubleSchema,
  pulls: z.array(pullSchema),
  total: z.number(),
  reviews: z.record(summarySchema),
});
const findingSchema = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number(),
  quote: z.string(),
  said: z.array(z.object({ model: z.string(), severity: z.enum(SEVERITIES), topic: z.enum(TOPICS), title: z.string(), why: z.string(), fix: z.string() })),
  votes: z.array(z.object({ model: z.string(), says: z.enum(["agrees", "disagrees", "unsure"]), why: z.string() })),
  settled: z.object({ as: z.enum(["fixed", "dismissed"]), at: z.number() }).nullable(),
  // Findings of an early build have none.
  posted: z.object({ at: z.number(), url: z.string() }).optional(),
});
const runSchema = z.object({
  id: z.string(),
  at: z.number(),
  ended: z.number().nullable(),
  head: z.string(),
  models: names,
  note: z.string(),
  state: stateSchema,
  done: z.number(),
  total: z.number(),
  read: z.number(),
  unread: z.array(z.object({ path: z.string(), why: z.string() })),
  trouble: z.array(z.object({ model: z.string(), why: z.string() })),
  dropped: z.number(),
  findings: z.array(findingSchema),
});
export const reviewedSchema = z.object({ repository: z.string(), n: z.number(), title: z.string(), runs: z.array(runSchema) });

const deskSchema = z.object({ repository: z.string().nullable(), /** The read of GitHub under way. */ reading: z.object({ at: z.number(), repository: z.string() }).nullable(), trouble: troubleSchema });
type Desk = z.infer<typeof deskSchema>;
const listSchema = z.object({ main: z.string(), at: z.number(), total: z.number(), pulls: z.array(pullSchema) });
type List = z.infer<typeof listSchema>;
/** By a pull request's number. */
const addedSchema = z.object({ kinds: z.record(z.object({ kind: z.enum(KINDS), by: z.enum(["you", "model"]) })), reviews: z.record(summarySchema) });
type Added = z.infer<typeof addedSchema>;

/** What was given to a coder, for one pull request, oldest first. */
export const fixesSchema = z.array(z.object({ /** The coder's task, and the conversation it is in. */ task: z.string(), session: z.string(), coder: z.string(), at: z.number(), /** The findings it is about. None: the failing checks. */ ids: names }));
type Fixes = { readonly fixes: z.infer<typeof fixesSchema> };

const shared = { scope: "user", flowIsolation: false } as const;
export const resources = {
  pullRequestDesk: defineResource({ ...shared, ref: "pull-request-manager/desk", stateSchema: deskSchema, default: { repository: null, reading: null, trouble: null } as Desk }),
  pullRequestLists: defineResourceCollection({ ...shared, pattern: "pull-request-manager/lists/*", stateSchema: listSchema }),
  pullRequestAdded: defineResourceCollection({ ...shared, pattern: "pull-request-manager/added/*", stateSchema: addedSchema }),
  pullRequestReviews: defineResourceCollection({ ...shared, pattern: "pull-request-manager/reviews/*", stateSchema: reviewedSchema }),
  pullRequestFixes: defineResourceCollection({ ...shared, pattern: "pull-request-manager/fixes/*", stateSchema: z.object({ fixes: fixesSchema }) }),
} as const;

interface Ref<T> {
  readonly state: T;
}
interface Many<T> {
  getOptional(key: string): Promise<Ref<T> | undefined>;
  create(key: string, state: T): Promise<Ref<T>>;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const stored = (ctx: BlockContext) => ctx.resources as unknown as { pullRequestDesk: Ref<Desk>; pullRequestLists: Many<List>; pullRequestAdded: Many<Added>; pullRequestReviews: Many<Reviewed>; pullRequestFixes: Many<Fixes> };
/** Change `ref` in one step: two windows and several models can write at once, and the write alone gives up after three tries. */
const update = <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;
/** The same for a record that may not be there yet. */
async function upsert<T, R>(many: Many<T>, key: string, empty: T, next: (now: T) => { state: T; result: R }): Promise<R> {
  const found = (await many.getOptional(key)) ?? (await many.create(key, empty).catch(async (error: unknown) => {
    // Another window made it first.
    const made = await many.getOptional(key);
    if (made === undefined) throw error;
    return made;
  }));
  return update(found, next);
}
/** GitHub's names ignore case, and an owner's has no underscore. */
const keyOf = (repository: string, n?: number) => `${repository.toLowerCase().replace("/", "_")}${n === undefined ? "" : `_${n}`}`;

/** A read that takes longer than this was cut off. */
const READING = 3 * MINUTE;
export const readDesk = (ctx: BlockContext): Desk => stored(ctx).pullRequestDesk.state;
export const changeDesk = <R>(ctx: BlockContext, next: (now: Desk) => { state: Desk; result: R }): Promise<R> => update(stored(ctx).pullRequestDesk, next);
export const isReading = (desk: Desk, now: number) => desk.reading !== null && now - desk.reading.at < READING;

const NOTHING: Added = { kinds: {}, reviews: {} };
export const readAdded = async (ctx: BlockContext, repository: string): Promise<Added> => (await stored(ctx).pullRequestAdded.getOptional(keyOf(repository)))?.state ?? NOTHING;
export const changeAdded = (ctx: BlockContext, repository: string, next: (now: Added) => Added): Promise<null> => upsert(stored(ctx).pullRequestAdded, keyOf(repository), NOTHING, (now) => ({ state: next(now), result: null }));
export const keepList = (ctx: BlockContext, repository: string, list: List): Promise<null> => upsert(stored(ctx).pullRequestLists, keyOf(repository), list, (now) => ({ state: now.at > list.at ? now : list, result: null }));

/** The lists' one read. */
export async function readBoard(ctx: BlockContext): Promise<Board> {
  const desk = readDesk(ctx);
  const { repository, trouble } = desk;
  if (repository === null) return { repository, main: "main", at: null, reading: false, trouble, pulls: [], total: 0, reviews: {} };
  const list = (await stored(ctx).pullRequestLists.getOptional(keyOf(repository)))?.state;
  const { kinds, reviews } = await readAdded(ctx, repository);
  const pulls = (list?.pulls ?? []).map((pull): Pull => {
    const said = kinds[pull.n];
    // What a model said counts only while nothing else tells.
    return said === undefined || (said.by === "model" && pull.kindBy !== "nothing") ? pull : { ...pull, kind: said.kind, kindBy: said.by };
  });
  return { repository, main: list?.main ?? "main", at: list?.at ?? null, reading: isReading(desk, Date.now()), trouble, pulls, total: list?.total ?? 0, reviews };
}

export const readReviewed = async (ctx: BlockContext, repository: string, n: number): Promise<Reviewed | null> => (await stored(ctx).pullRequestReviews.getOptional(keyOf(repository, n)))?.state ?? null;
/** Change the reviews of one pull request, and what the lists say of them. */
export async function changeReviewed<R>(ctx: BlockContext, repository: string, n: number, title: string, next: (runs: readonly Run[]) => { runs: readonly Run[]; result: R }): Promise<R> {
  const { runs, result } = await upsert(stored(ctx).pullRequestReviews, keyOf(repository, n), { repository, n, title, runs: [] } as Reviewed, (now) => {
    const { runs, result } = next(now.runs);
    const kept = runs.slice(-MOST.runs);
    return { state: { ...now, title, runs: kept }, result: { runs: kept, result } };
  });
  const run = speaking(runs);
  if (run !== undefined) await changeAdded(ctx, repository, (now) => ({ ...now, reviews: { ...now.reviews, [n]: summaryOf(run, title) } }));
  return result;
}
/** Change one review. Nothing happens when it isn't there any more. */
export const changeRun = (ctx: BlockContext, repository: string, n: number, title: string, id: string, next: (run: Run) => Run): Promise<Run | undefined> =>
  changeReviewed(ctx, repository, n, title, (runs) => {
    const changed = runs.map((run) => (run.id === id ? next(run) : run));
    return { runs: changed, result: changed.find((run) => run.id === id) };
  });

export const readFixes = async (ctx: BlockContext, repository: string, n: number): Promise<Fixes["fixes"]> => (await stored(ctx).pullRequestFixes.getOptional(keyOf(repository, n)))?.state.fixes ?? [];
export const addFix = (ctx: BlockContext, repository: string, n: number, fix: Fixes["fixes"][number]): Promise<null> =>
  upsert(stored(ctx).pullRequestFixes, keyOf(repository, n), { fixes: [] } as Fixes, ({ fixes }) => ({ state: { fixes: [...fixes.filter((one) => one.task !== fix.task), fix].slice(-30) }, result: null }));
