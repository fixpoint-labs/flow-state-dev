/**
 * The plugin's flow. `board` and `pull` are what the screens read. `refresh` reads GitHub, and Workstation runs it every
 * quarter of an hour too. `review` has one to three models read a pull request, each on its own, and then check what
 * the others found.
 *
 * What a review reads stays in this server's memory while it runs: only its findings are kept. Blocks that carry it are
 * transient, so it isn't among the run's items either. Workstation's own log of a run's events does hold the prompts.
 */
import { randomBytes } from "node:crypto";
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { canPost, type Claim, type Draft, type Finding, inOrder, isRunning, keepKnown, KINDS, MOST, repositoryIn, rowsOf, type Run, severityOf, withChecks, withClaims } from "../ui/rules";
import { fileText, placeOf, readingOf, seen, type Shown, wantWhole } from "./change";
import { checksTask, findingsTask } from "./fix";
import { failuresOf, openPull, openPulls, post, pushable, repositoryNamed, repositoryOf, signedInAs, textsOf, Unread } from "./github";
import { only, reachable, teamModel } from "./models";
import { draftOf } from "./post";
import { type About, checkInput, checksSchema, checkTask, claimsSchema, reviewInput as filesInput, reviewTask, sortedSchema, sortTask } from "./readers";
import { addFix, boardSchema, changeAdded, changeDesk, changeReviewed, changeRun, fixesSchema, isReading, keepList, readAdded, readBoard, readDesk, readFixes, readReviewed, resources, reviewedSchema } from "./store";

const doneSchema = z.object({ refused: z.string().optional() });
const number = z.number().int().positive();
const nothing = (name: string) => handler({ name, transient: true, inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const newMark = () => `MATERIAL-${randomBytes(6).toString("hex")}`;
const words = (text: string, most: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};
/** GitHub's own reason, when there is one. Anything else is a fault of ours, and is thrown. */
const reasonOf = (error: unknown): string => {
  if (error instanceof Unread) return error.message;
  throw error;
};

// --- The lists ------------------------------------------------------------------------------------

const unsortedSchema = z.object({ repository: z.string(), pulls: z.array(z.object({ n: number, title: z.string(), labels: z.array(z.string()) })), refused: z.string().optional() });
export const readGitHub = handler({
  name: "readGitHub",
  inputSchema: z.object({}),
  outputSchema: unsortedSchema,
  resources,
  execute: async (_input, ctx) => {
    const at = Date.now();
    const repository = await changeDesk(ctx, (now) => (now.repository === null || isReading(now, at) ? { state: now, result: null } : { state: { ...now, reading: { at, repository: now.repository } }, result: now.repository }));
    if (repository === null) return { repository: "", pulls: [], ...(readDesk(ctx).repository === null ? { refused: "Choose a repository first." } : {}) };
    /** Another repository may have been chosen, or a later read begun, meanwhile. */
    const end = (said: string | null) => changeDesk(ctx, (now) => ({ state: now.reading?.at === at ? { ...now, reading: null, trouble: said === null ? null : { said, at: Date.now() } } : now, result: null }));
    try {
      const { main, pulls, total } = await openPulls(repository);
      await keepList(ctx, repository, { main, total, at, pulls: [...pulls] as never });
      await end(null);
      const { kinds } = await readAdded(ctx, repository);
      return { repository, pulls: pulls.filter((pull) => pull.kindBy === "nothing" && kinds[pull.n] === undefined).slice(0, 100).map(({ n, title, labels }) => ({ n, title, labels: [...labels] })) };
    } catch (error) {
      const said = error instanceof Unread ? error.message : "Something went wrong while reading GitHub. Try again.";
      await end(said);
      if (!(error instanceof Unread)) throw error;
      return { repository, pulls: [], refused: said };
    }
  },
});
const sort = generator({
  name: "sort",
  transient: true,
  model: "intent/utility",
  inputSchema: unsortedSchema.extend({ mark: z.string() }),
  outputSchema: sortedSchema,
  prompt: ({ mark }) => sortTask(mark),
  user: ({ pulls, mark }) => `<<<${mark}\n${seen(pulls.map((pull) => `${pull.n}: ${words(pull.title, 200)}${pull.labels.length > 0 ? ` [${pull.labels.join(", ")}]` : ""}`).join("\n"))}\n${mark}>>>`,
});
const keepSorted = handler({
  name: "keepSorted",
  inputSchema: sortedSchema.nullable(),
  outputSchema: z.null(),
  parentInputSchema: unsortedSchema,
  resources,
  execute: async (said, ctx) => {
    const { repository, pulls } = ctx.parent!.input;
    const given = new Set(pulls.map((pull) => pull.n));
    const sorted = (said?.sorted ?? []).filter((one) => given.has(one.n));
    if (sorted.length > 0)
      await changeAdded(ctx as never, repository, (now) => ({
        ...now,
        // The user may have chosen meanwhile.
        kinds: { ...Object.fromEntries(sorted.map(({ n, kind }) => [n, { kind, by: "model" as const }])), ...now.kinds },
      }));
    return null;
  },
});
const sortRest = sequencer({ name: "sortRest", transient: true, inputSchema: unsortedSchema }).step((unsorted) => ({ ...unsorted, mark: newMark() }), sort.rescue([{ block: nothing("notSorted") }])).step(keepSorted);
const refresh = sequencer({ name: "refresh", inputSchema: z.object({}) })
  .step(readGitHub)
  .tapIf((read) => read.pulls.length > 0, sortRest)
  .map(({ refused }: z.infer<typeof unsortedSchema>) => (refused === undefined ? {} : { refused }));

const find = handler({
  name: "find",
  description: "Which GitHub repository the folder Workstation works in came from.",
  inputSchema: z.object({ folder: z.string().max(4_000) }),
  outputSchema: z.object({ repository: z.string().nullable() }),
  execute: async ({ folder }) => ({ repository: (await repositoryOf(folder)) ?? null }),
});
const choose = handler({
  name: "choose",
  inputSchema: z.object({ repository: z.string().max(300) }),
  outputSchema: doneSchema,
  resources,
  execute: async (input, ctx) => {
    const typed = repositoryIn(input.repository);
    if (typed === undefined) return { refused: "Write it as owner/name, or paste its GitHub address." };
    try {
      const repository = await repositoryNamed(typed);
      await changeDesk(ctx, () => ({ state: { repository, reading: null, trouble: null }, result: null }));
      return {};
    } catch (error) {
      return { refused: reasonOf(error) };
    }
  },
});
const setKind = handler({
  name: "setKind",
  inputSchema: z.object({ n: number, /** Null: as it was sorted. */ kind: z.enum(KINDS).nullable() }),
  outputSchema: doneSchema,
  resources,
  execute: async ({ n, kind }, ctx) => {
    const { repository } = readDesk(ctx);
    if (repository !== null)
      await changeAdded(ctx, repository, (now) => {
        const { [n]: _was, ...rest } = now.kinds;
        return { ...now, kinds: kind === null ? rest : { ...rest, [n]: { kind, by: "you" } } };
      });
    return {};
  },
});
/** The description and the files, read from GitHub when a pull request is opened. */
const look = handler({
  name: "look",
  inputSchema: z.object({ n: number }),
  outputSchema: doneSchema.extend({ body: z.string(), files: z.array(z.object({ path: z.string(), status: z.string(), added: z.number(), removed: z.number() })), more: z.boolean() }),
  resources,
  execute: async ({ n }, ctx) => {
    const { repository } = readDesk(ctx);
    const none = { body: "", files: [], more: false };
    if (repository === null) return none;
    try {
      const { body, files, more } = await openPull(repository, n);
      return { body: body.replace(/<!--[\s\S]*?-->/g, "").trim().slice(0, 12_000), files: files.slice(0, 300).map((file) => ({ path: file.filename, status: file.status, added: file.additions, removed: file.deletions })), more: more || files.length > 300 };
    } catch (error) {
      return { ...none, refused: reasonOf(error) };
    }
  },
});

// --- A review -------------------------------------------------------------------------------------

interface Job {
  readonly repository: string;
  readonly n: number;
  readonly about: About;
  readonly kind: (typeof KINDS)[number];
  readonly note: string;
  readonly models: readonly string[];
  /** The account that serves each, as the app words it. */
  readonly accounts: Readonly<Record<string, string>>;
  readonly parts: readonly (readonly Shown[])[];
  /** Sets the author's text apart. Made anew for each review, so the author can't have written it. */
  readonly mark: string;
  readonly claims: Map<string, Claim[]>;
  /** Why a call gave nothing, by call. */
  readonly failed: Map<string, string>;
  /** Findings that turned out to be the same as another. */
  now: ReadonlyMap<string, string>;
  /** The checks are written one after the other: each has to know what the one before it joined. */
  turn: Promise<unknown>;
}
/** The reviews this server is running, by run. One that isn't here and hasn't ended was cut off by a restart. */
const jobs = new Map<string, Job>();

const reviewInput = z.object({ n: number, run: z.string().min(1).max(60), /** The models the user named. The change goes to no others. */ models: z.array(z.string().min(1).max(200)).min(1).max(MOST.models), /** The account that serves each, as the app's own list has it. */ accounts: z.record(z.string(), z.string().max(60)).default({}), note: z.string().max(MOST.note) });
const callSchema = z.object({ run: z.string(), model: z.string(), part: z.number() });
const checkSchema = z.object({ run: z.string(), model: z.string(), /** The findings to check. */ ids: z.array(z.string()), at: z.number() });
type Call = z.infer<typeof callSchema>;
type Check = z.infer<typeof checkSchema>;
const callKey = ({ model, part }: Call) => `read ${model} ${part}`;
const checkKey = ({ model, at }: Check) => `check ${model} ${at}`;
const jobOf = (run: string): Job => {
  const job = jobs.get(run);
  if (job === undefined) throw new Error("The review was stopped.");
  return job;
};
/** Write down how a review is getting on. One the user stopped meanwhile stays as it is. */
const change = (ctx: unknown, run: string, next: (run: Run) => Run) => {
  const { repository, n, about } = jobOf(run);
  return changeRun(ctx as BlockContext, repository, n, about.title, run, (now) => (isRunning(now) ? next(now) : now));
};
/** One reason for each model is enough. */
const withTrouble = (now: Run, model: string, why: string | undefined): Run["trouble"] => (why === undefined || now.trouble.some((one) => one.model === model && one.why === why) ? now.trouble : [...now.trouble, { model, why }]);
const UNREADABLE = "Its answer couldn’t be read.";

const begin = handler({
  name: "begin",
  inputSchema: reviewInput,
  outputSchema: z.object({ calls: z.array(callSchema), refused: z.string().optional() }),
  resources,
  execute: async ({ n, run, models, accounts, note: given }, ctx) => {
    const no = (refused: string) => ({ calls: [], refused });
    if (new Set(models).size < models.length) return no("Choose each model once.");
    for (const id of models) if (!reachable(id)) return no(`No key here reaches ${id}. Choose another model, or add a key in Settings.`);
    const board = await readBoard(ctx);
    const { repository } = board;
    if (repository === null) return no("Choose a repository first.");
    const before = await readReviewed(ctx, repository, n);
    const busy = (before?.runs ?? []).some((one) => isRunning(one) && jobs.has(one.id));
    if (busy) return no("A review of this pull request is already running.");
    try {
      const { title, author, body, head, files, more } = await openPull(repository, n);
      const { parts, unread } = readingOf(files, await textsOf(repository, wantWhole(files)));
      if (parts.length === 0) return no("There is nothing in this pull request that a model can read: only files such as lock files, drawings or built ones.");
      const note = given.trim();
      const job: Job = {
        repository,
        n,
        about: { title: title.slice(0, 300), author, body: body.replace(/<details[\s\S]*?<\/details>/gi, "").slice(0, 8_000) },
        kind: board.pulls.find((pull) => pull.n === n)?.kind ?? "other",
        note,
        models,
        accounts,
        parts,
        mark: newMark(),
        claims: new Map(),
        failed: new Map(),
        now: new Map(),
        turn: Promise.resolve(),
      };
      const calls = models.flatMap((model) => parts.map((_files, part) => ({ run, model, part })));
      const fresh: Run = {
        id: run,
        at: Date.now(),
        ended: null,
        head,
        models,
        note,
        state: "reading",
        done: 0,
        total: calls.length,
        read: parts.reduce((sum, part) => sum + part.length, 0),
        unread: [...unread.slice(0, 200), ...(more ? [{ path: "More files", why: "GitHub lists no more than 3,000" }] : [])],
        trouble: [],
        dropped: 0,
        findings: [],
      };
      // Decided in the write itself: two windows can press at once.
      if (jobs.has(run)) return no("A review of this pull request is already running.");
      jobs.set(run, job);
      let taken = false;
      try {
        taken = await changeReviewed(ctx, repository, n, job.about.title, (runs) => (runs.some((one) => one.id === run || (isRunning(one) && jobs.has(one.id))) ? { runs, result: false } : { runs: [...runs, fresh], result: true }));
      } finally {
        if (!taken) jobs.delete(run);
      }
      return taken ? { calls } : no("A review of this pull request is already running.");
    } catch (error) {
      return no(reasonOf(error));
    }
  },
});

const read = generator({
  name: "read",
  transient: true,
  model: (input: Call, ctx) => only(ctx as never, input.model, jobs.get(input.run)?.accounts[input.model], (why) => jobs.get(input.run)?.failed.set(callKey(input), why)),
  inputSchema: callSchema,
  outputSchema: claimsSchema,
  prompt: ({ run }: Call) => {
    const { mark, kind, note } = jobOf(run);
    return reviewTask(mark, kind, note);
  },
  user: ({ run, part }: Call) => {
    const { mark, about, parts } = jobOf(run);
    return filesInput(mark, about, parts[part]!, part + 1, parts.length, parts.flatMap((files, at) => (at === part ? [] : files.map((file) => file.path))));
  },
});
const keepClaims = handler({
  name: "keepClaims",
  transient: true,
  inputSchema: z.array(claimsSchema.nullable()),
  outputSchema: z.null(),
  parentInputSchema: callSchema,
  resources,
  execute: async ([said], ctx) => {
    const call = ctx.parent!.input;
    const job = jobs.get(call.run);
    if (job === undefined || said === undefined) return null;
    const files = new Map(job.parts[call.part]!.map((file) => [file.path, file]));
    let dropped = 0;
    const claims: Claim[] = [];
    for (const claim of (said?.findings ?? []).slice(0, 20)) {
      const file = files.get(claim.path.trim());
      const place = file === undefined ? null : placeOf(file, claim.quote, claim.line);
      if (place === null || claim.title.trim() === "") dropped += 1;
      else claims.push({ model: call.model, severity: claim.severity, topic: claim.topic, title: words(claim.title, 120), why: words(claim.why, 700), fix: words(claim.fix, 500), path: file!.path, ...place });
    }
    if (said !== null) job.claims.set(call.model, [...(job.claims.get(call.model) ?? []), ...claims]);
    await change(ctx, call.run, (now) => ({ ...now, done: now.done + 1, dropped: now.dropped + dropped, trouble: said === null ? withTrouble(now, call.model, job.failed.get(callKey(call)) ?? UNREADABLE) : now.trouble }));
    return null;
  },
});
const readPart = sequencer({ name: "readPart", transient: true, inputSchema: callSchema })
  .forEach((call) => (jobs.has(call.run) ? [call] : []), read.rescue([{ block: nothing("noClaims") }]))
  .step(keepClaims);

const newId = () => randomBytes(4).toString("hex");
/** Put the models' claims side by side, and say who checks what. */
const merge = handler({
  name: "merge",
  transient: true,
  inputSchema: z.unknown(),
  outputSchema: z.array(checkSchema),
  parentInputSchema: reviewInput,
  resources,
  execute: async (_input, ctx) => {
    const { run } = ctx.parent!.input;
    const job = jobs.get(run);
    if (job === undefined || job.claims.size === 0) return [];
    const before = ((await readReviewed(ctx as never, job.repository, job.n))?.runs ?? []).filter((one) => one.id !== run).flatMap((one) => one.findings).reverse();
    let findings: Finding[] = [];
    for (const model of job.models) findings = withClaims(findings, job.claims.get(model) ?? [], newId);
    findings = inOrder(keepKnown(findings, before)).slice(0, MOST.findings);
    const worth = findings.filter((one) => one.settled === null && severityOf(one) !== "minor");
    const checks: Check[] = [];
    for (const model of job.models.filter((id) => job.claims.has(id))) {
      const others = worth.filter((one) => job.models.length === 1 || !one.said.some((said) => said.model === model));
      let size = 0;
      let ids: string[] = [];
      const seen = new Set<string>();
      const send = () => ids.length > 0 && checks.push({ run, model, ids, at: checks.length });
      // Neighbours together, as many as one request holds.
      for (const one of [...others].sort((a, b) => a.path.localeCompare(b.path))) {
        const more = seen.has(one.path) ? 0 : fileText(fileAt(job, one.path)!).length;
        if (ids.length > 0 && size + more > MOST.part) {
          send();
          [size, ids] = [0, []];
          seen.clear();
        }
        seen.add(one.path);
        size += more;
        ids.push(one.id);
      }
      send();
    }
    await change(ctx, run, (now) => ({ ...now, findings, state: checks.length > 0 ? "checking" : now.state, total: now.total + checks.length }));
    return checks;
  },
});
const fileAt = (job: Job, path: string) => job.parts.flat().find((file) => file.path === path);
const findingsOf = async (ctx: unknown, { repository, n }: Job, run: string) => (await readReviewed(ctx as never, repository, n))?.runs.find((one) => one.id === run)?.findings ?? [];

const doubt = generator({
  name: "doubt",
  transient: true,
  model: (input: Check, ctx) => only(ctx as never, input.model, jobs.get(input.run)?.accounts[input.model], (why) => jobs.get(input.run)?.failed.set(checkKey(input), why)),
  inputSchema: checkSchema,
  outputSchema: checksSchema,
  resources,
  prompt: ({ run }: Check) => {
    const { mark, models } = jobOf(run);
    return checkTask(mark, models.length === 1);
  },
  user: async ({ run, model, ids }: Check, ctx) => {
    const job = jobOf(run);
    const all = await findingsOf(ctx, job, run);
    const claims = all.filter((one) => ids.includes(one.id));
    const mine = job.models.length === 1 ? [] : all.filter((one) => one.said.some((said) => said.model === model) && claims.some((claim) => claim.path === one.path));
    return checkInput(job.mark, claims, mine, [...new Set(claims.map((one) => one.path))].map((path) => fileAt(job, path)!));
  },
});
const keepChecks = handler({
  name: "keepChecks",
  transient: true,
  inputSchema: z.array(checksSchema.nullable()),
  outputSchema: z.null(),
  parentInputSchema: checkSchema,
  resources,
  execute: async ([said], ctx) => {
    const check = ctx.parent!.input;
    const job = jobs.get(check.run);
    if (job === undefined || said === undefined) return null;
    const { model } = check;
    const checks = (said?.checks ?? []).filter((one) => check.ids.includes(one.id)).map((one) => ({ ...one, same: one.same.trim(), why: words(one.why, 400) }));
    const written = job.turn.then(async () => {
      let went = job.now;
      await change(ctx, check.run, (now) => {
        const next = withChecks(now.findings, job.now, checks, model, job.models.length === 1);
        went = next.went;
        return { ...now, findings: next.findings, done: now.done + 1, trouble: said === null ? withTrouble(now, model, job.failed.get(checkKey(check)) ?? UNREADABLE) : now.trouble };
      });
      job.now = went;
    });
    job.turn = written.catch(() => undefined);
    await written;
    return null;
  },
});
const checkPart = sequencer({ name: "checkPart", transient: true, inputSchema: checkSchema })
  .forEach((check) => (jobs.has(check.run) ? [check] : []), doubt.rescue([{ block: nothing("noChecks") }]))
  .step(keepChecks);

const finish = handler({
  name: "finish",
  inputSchema: z.unknown(),
  outputSchema: doneSchema,
  parentInputSchema: reviewInput,
  resources,
  execute: async (_input, ctx) => {
    const { run } = ctx.parent!.input;
    const job = jobs.get(run);
    // Stopped by the user, and written down so then.
    if (job === undefined) return {};
    try {
      await change(ctx, run, (now) => ({ ...now, state: job.claims.size === 0 ? "failed" : "done", ended: Date.now() }));
    } finally {
      jobs.delete(run);
    }
    return {};
  },
});
/** Something of ours broke. The review ends as failed instead of running for ever. */
const breakOff = handler({
  name: "breakOff",
  inputSchema: z.unknown(),
  outputSchema: doneSchema,
  parentInputSchema: reviewInput,
  resources,
  execute: async (_input, ctx) => {
    const { run } = ctx.parent!.input;
    if (jobs.has(run)) {
      try {
        await change(ctx, run, (now) => ({ ...now, state: "failed", ended: Date.now(), trouble: withTrouble(now, "", "Something went wrong in this plugin. Try again.") }));
      } finally {
        jobs.delete(run);
      }
    }
    return { refused: "The review broke off. Try again." };
  },
});
const review = sequencer({ name: "review", inputSchema: reviewInput })
  .step(begin)
  .exitIf((started) => started.refused !== undefined)
  .map((started) => started.calls)
  .forEach(readPart.rescue([{ block: nothing("noPart") }]), { maxConcurrency: 6 })
  .step(merge)
  .forEach(checkPart.rescue([{ block: nothing("noCheck") }]), { maxConcurrency: 6 })
  .step(finish)
  .rescue([{ block: breakOff }]);

const stop = handler({
  name: "stop",
  inputSchema: z.object({ n: number, run: z.string().max(60) }),
  outputSchema: doneSchema,
  resources,
  execute: async ({ n, run }, ctx) => {
    const { repository } = readDesk(ctx);
    const own = repository === null ? null : await readReviewed(ctx, repository, n);
    // Only a review in this user's own record: another's is not theirs to stop.
    if (repository === null || own === null || !own.runs.some((one) => one.id === run)) return { refused: "That review isn’t here any more." };
    jobs.delete(run);
    await changeRun(ctx, repository, n, own.title, run, (now) => (isRunning(now) ? { ...now, state: "stopped", ended: Date.now() } : now));
    return {};
  },
});
const settle = handler({
  name: "settle",
  inputSchema: z.object({ n: number, run: z.string().max(60), id: z.string().max(60), /** Null opens it again. */ as: z.enum(["fixed", "dismissed"]).nullable() }),
  outputSchema: doneSchema,
  resources,
  execute: async ({ n, run, id, as }, ctx) => {
    const { repository } = readDesk(ctx);
    const own = repository === null ? null : await readReviewed(ctx, repository, n);
    if (repository === null || own === null) return { refused: "That review isn’t here any more." };
    await changeRun(ctx, repository, n, own.title, run, (now) => ({ ...now, findings: now.findings.map((one) => (one.id === id ? { ...one, settled: as === null ? null : { as, at: Date.now() } } : one)) }));
    return {};
  },
});

// --- Posting on GitHub ----------------------------------------------------------------------------

const postInput = z.object({ n: number, run: z.string().max(60), /** The findings the user chose. */ ids: z.array(z.string().max(60)).min(1).max(MOST.findings) });
type PostInput = z.infer<typeof postInput>;
/** What the chosen findings are on GitHub as the pull request is now. */
const drafted = async (ctx: BlockContext, { n, run, ids }: PostInput) => {
  const { repository } = readDesk(ctx);
  const own = repository === null ? null : await readReviewed(ctx, repository, n);
  const from = own?.runs.find((one) => one.id === run);
  if (repository === null || own === null || from === undefined) throw new Unread("That review isn’t here any more.");
  const chosen = from.findings.filter((one) => ids.includes(one.id) && canPost(one));
  if (chosen.length < new Set(ids).size) throw new Unread("One of these findings is settled or on GitHub already. Choose again.");
  const draft = draftOf(repository, from, chosen, await openPull(repository, n));
  if (draft.long) throw new Unread("That is more than GitHub takes in one review. Choose fewer findings.");
  return { repository, title: own.title, draft };
};
const draft = handler({
  name: "draft",
  description: "What would be posted on the pull request, word for word. Nothing is posted.",
  inputSchema: postInput,
  outputSchema: doneSchema.extend({ as: z.string().nullable(), key: z.string(), body: z.string(), comments: z.array(z.object({ path: z.string(), from: z.number(), to: z.number(), before: z.boolean(), body: z.string() })) }),
  resources,
  execute: async (input, ctx): Promise<Omit<Draft, "comments"> & { comments: Draft["comments"][number][]; refused?: string }> => {
    try {
      const [{ draft }, as] = await Promise.all([drafted(ctx, input), signedInAs()]);
      return { as, key: draft.key, body: draft.body, comments: [...draft.comments] };
    } catch (error) {
      return { as: null, key: "", body: "", comments: [], refused: reasonOf(error) };
    }
  },
});
/** The pull requests something is being posted on, so that two presses post once. */
const posting = new Set<string>();
const send = handler({
  name: "send",
  description: "Post on the pull request what the user has seen: the draft with this key.",
  inputSchema: postInput.extend({ key: z.string().min(1).max(100) }),
  outputSchema: doneSchema.extend({ url: z.string().optional() }),
  resources,
  execute: async (input, ctx) => {
    const on = `${readDesk(ctx).repository} ${input.n}`;
    if (posting.has(on)) return { refused: "Something is being posted on this pull request already." };
    posting.add(on);
    try {
      const { repository, title, draft } = await drafted(ctx, input);
      if (draft.key !== input.key) return { refused: "The pull request changed since you looked, so nothing was posted. Look at it again." };
      const url = await post(repository, input.n, draft);
      // It is on GitHub from here on, whatever happens.
      return await changeRun(ctx, repository, input.n, title, input.run, (now) => ({ ...now, findings: now.findings.map((one) => (input.ids.includes(one.id) ? { ...one, posted: { at: Date.now(), url } } : one)) })).then(
        () => ({ url }),
        () => ({ url, refused: "It is on GitHub, but that couldn’t be written down here. Don’t post it again." }),
      );
    } catch (error) {
      return { refused: reasonOf(error) };
    } finally {
      posting.delete(on);
    }
  },
});

// --- A fix ----------------------------------------------------------------------------------------

/** The task for a coder. The page files it, so that it is the user's own: this only words it. */
const fix = handler({
  name: "fix",
  inputSchema: z.object({ n: number, /** The findings of review `run` to fix. Without them, the checks that fail. */ run: z.string().max(60).optional(), ids: z.array(z.string().max(60)).max(MOST.findings).default([]) }),
  outputSchema: doneSchema.extend({ title: z.string(), goal: z.string() }),
  resources,
  execute: async ({ n, run, ids }, ctx) => {
    const no = (refused: string) => ({ title: "", goal: "", refused });
    const { repository } = readDesk(ctx);
    if (repository === null) return no("Choose a repository first.");
    try {
      const { head } = await pushable(repository, n);
      if (run === undefined) {
        const failures = await failuresOf(repository, head);
        return failures.length === 0 ? no("No check fails on the newest version. One that was cancelled only has to run again on GitHub.") : checksTask(repository, n, newMark(), failures);
      }
      const all = (await readReviewed(ctx, repository, n))?.runs.find((one) => one.id === run)?.findings ?? [];
      const open = all.filter((one) => ids.includes(one.id) && one.settled === null);
      return open.length === 0 ? no("That finding isn’t open any more.") : findingsTask(repository, n, newMark(), open);
    } catch (error) {
      return no(reasonOf(error));
    }
  },
});
const handed = handler({
  name: "handed",
  inputSchema: z.object({ n: number, repository: z.string().max(200), task: z.string().min(1).max(200), session: z.string().min(1).max(300), coder: z.string().max(200), ids: z.array(z.string().max(60)).max(MOST.findings) }),
  outputSchema: doneSchema,
  resources,
  execute: async ({ n, repository, ...one }, ctx) => {
    await addFix(ctx, repository, n, { ...one, at: Date.now() });
    return {};
  },
});

const team = handler({ name: "team", inputSchema: z.object({}), outputSchema: z.object({ model: z.string().nullable() }), execute: (_input, ctx) => ({ model: teamModel(ctx) }) });

// --- What the screens read ------------------------------------------------------------------------

const cutOff = <T extends { readonly state: Run["state"] }>(one: T, run: string): T => (isRunning(one as never) && !jobs.has(run) ? { ...one, state: "stopped" } : one);
const boardNow = async (ctx: BlockContext) => {
  const board = await readBoard(ctx);
  return { ...board, reviews: Object.fromEntries(Object.entries(board.reviews).map(([n, one]) => [n, cutOff(one, one.run)])) };
};
const board = defineView({
  scope: "user",
  description: "The open pull requests as GitHub had them at the last read, and what the reviews here say of them.",
  block: handler({ name: "board", inputSchema: z.object({}), outputSchema: boardSchema, resources, execute: (_input, ctx) => boardNow(ctx) as never }),
});
const pull = defineView({
  scope: "user",
  description: "The reviews of one pull request, or null.",
  block: handler({
    name: "pull",
    inputSchema: z.object({ n: number }),
    outputSchema: reviewedSchema.nullable(),
    resources,
    execute: async ({ n }, ctx) => {
      const { repository } = readDesk(ctx);
      const found = repository === null ? null : await readReviewed(ctx, repository, n);
      return (found === null ? null : { ...found, runs: found.runs.map((run) => cutOff(run, run.id)) }) as never;
    },
  }),
});
const fixes = defineView({
  scope: "user",
  description: "What was given to a coder for one pull request, oldest first.",
  block: handler({
    name: "fixes",
    inputSchema: z.object({ n: number }),
    outputSchema: fixesSchema,
    resources,
    execute: async ({ n }, ctx) => {
      const { repository } = readDesk(ctx);
      return repository === null ? [] : readFixes(ctx, repository, n);
    },
  }),
});
const ready = async (ctx: BlockContext) => {
  const now = await boardNow(ctx);
  return rowsOf(now).filter(({ stands }) => stands.state === "ready").map(({ pull, stands }) => ({ repository: now.repository!, pull, stands }));
};
/** The count on the tab. My Work finds `needsYou` by this name. */
const needsYouCount = defineView({
  scope: "user",
  description: "How many pull requests are ready to merge.",
  block: handler({ name: "needsYouCount", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: async (_input, ctx) => (await ready(ctx)).length }),
});
const needsYou = defineView({
  scope: "user",
  description: "The pull requests that are ready to merge, for My Work.",
  block: handler({
    name: "needsYou",
    inputSchema: z.object({}),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string(), why: z.string(), item: z.string() })),
    resources,
    execute: async (_input, ctx) =>
      (await ready(ctx)).map(({ repository, pull, stands }) => ({
        // One set aside comes back when it has new commits.
        id: `${repository}#${pull.n}@${pull.head}`,
        title: words(`#${pull.n} ${pull.title}`, 200),
        why: words(`Ready to merge. ${stands.notes.join(" ")}`, 300),
        item: String(pull.n),
      })),
  }),
});

const actions = { refresh, find, choose, setKind, look, review, stop, settle, draft, send, fix, handed, team };
export const createFlow = () =>
  defineFlow({
    kind: "pull-request-manager",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { board, pull, fixes, needsYou, needsYouCount },
    schedules: { static: { refresh: { cron: "*/15 * * * *", input: {}, block: refresh, description: "Reads the open pull requests again, so the count on the tab is right." } } },
  })({ id: "pull-request-manager" });
