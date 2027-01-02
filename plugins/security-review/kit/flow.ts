/**
 * The register's flow. `show` and `project` are what the screens read. `review` reads the files that are
 * due, `test` looks at one finding again, `edit` is every other change.
 *
 * Blocks that carry source are transient, so the project's code isn't kept among the run's items. Workstation'
 * own log of a run's events still holds the prompts. They are written after keys are hidden.
 */
import { basename } from "node:path";
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Area, CHECKS, checkOf, chosen, type Edit, type Finding, type Found, foundBy, guardOf, holds, isIn, leftOut, liveFor, MOST, type Quote, type Read, Refused, type Register, stand, type Sent, waitingFor } from "../ui/rules";
import { around, holdsCode, keyFiles, lineOf, onlyQuote, projectFolder, sourceOf, withImporters } from "./files";
import { KEY_ID } from "./keys";
import { sendLive } from "./live";
import { modelsNow, only, reachable } from "./models";
import { DOUBTING, doubting, type File, FINDING, finding, TESTING, testing, withNote } from "./readers";
import { change, forgetFiles, freshRegister, GONE, HERE, is, look, markRead, probe, readFiles, readRegister, registerSchema, resources, type Scope, scopeOf, seenSchema, sent, severity } from "./store";

const refused = z.string().optional();
const model = z.string().min(1).max(200);
const models = z.object({ reader: model, second: model, /** Both read the code, and each checks what only the other found. */ compare: z.boolean() });
const size = z.object({ files: z.number(), chars: z.number(), requests: z.number() });
const shown = z.object({ register: registerSchema, seen: seenSchema, running: z.boolean() });
const answered = shown.extend({ refused });
/** The reviews this server is running, and for each the user's instructions and the accounts its models go through. One it doesn't know was cut off by a restart. */
const running = new Map<string, { readonly note: string; readonly accounts: Readonly<Record<string, string>> }>();
/** The version of each file that went to a model, by review, model and path, until its batch is on record. */
const given = new Map<string, string>();

/** Whether this server is at work on the register's last review. */
export const isRunning = ({ review }: Register): boolean => review !== null && review.ended === null && running.has(review.run);
const show = async (ctx: BlockContext, register = readRegister(ctx)) => ({ register, seen: await look(ctx, register), running: isRunning(register) }) as never;
const words = (text: string, most: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};
const nothing = (name: string) => handler({ name, transient: true, inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const same = <T extends z.ZodTypeAny>(name: string, schema: T) => handler({ name, transient: true, inputSchema: schema, outputSchema: schema, execute: (input) => input as never });

// --- Which files are due --------------------------------------------------------------------

interface Due {
  readonly changed: string[];
  readonly unread: string[];
  readonly skipped: { path: string; why: string }[];
  readonly sources: Map<string, { hash: string; chars: number }>;
  readonly tests: number;
  readonly folders: readonly string[];
  readonly more: boolean;
  readonly areas: readonly Area[];
  readonly scope: Scope;
  readonly narrowed: number;
}
/** Said for the second model when both found the same hole. */
const BOTH = "It found this too, on its own.";
/** The project's files against what the reviews so far have read. */
export async function due(ctx: BlockContext, root: string, fresh = false): Promise<Due> {
  const known = readFiles(ctx);
  const scope = await scopeOf(ctx, root, fresh ? 0 : undefined);
  const { paths, tests, folders, more } = scope.listed;
  const out = { changed: [] as string[], unread: [] as string[], skipped: [] as Due["skipped"], sources: new Map() as Due["sources"], tests, folders, more, areas: scope.areas, scope, narrowed: 0 };
  for (const path of paths) {
    if (!scope.has(path)) continue;
    try {
      const { hash, text } = await sourceOf(root, path);
      out.sources.set(path, { hash, chars: text.length });
      if (known[path] === undefined) out.unread.push(path);
      else if (known[path].hash !== hash) out.changed.push(path);
      else if (known[path].told) out.narrowed += 1;
    } catch (error) {
      out.skipped.push({ path, why: error instanceof Refused ? error.message : "It can’t be read." });
    }
  }
  return out;
}

/** What one review reads: what is due, and what relied on what changed (`again`, however many there are). */
async function toRead(root: string, { changed, unread, sources }: Due, everything = false): Promise<{ paths: string[]; again: string[] }> {
  const again = changed.length === 0 ? [] : await withImporters(root, changed, sources.keys());
  return { again, paths: [...new Set(everything ? sources.keys() : [...again, ...unread])].filter((path) => sources.has(path)).slice(0, MOST.files) };
}
/** The most characters of other files sent along with a batch, and with one finding. */
const BESIDE = { batch: 24_000, finding: 40_000 } as const;

const share = size.omit({ requests: true });
const project = handler({
  name: "project",
  inputSchema: z.object({}),
  outputSchema: z.object({
    folder: z.string(),
    problem: z.string(),
    areas: z.array(z.object({ path: z.string(), files: z.number(), why: z.string(), next: share, all: share })),
    choices: z.record(z.boolean()),
    narrowed: z.number(),
    files: z.number(),
    /** The next review, by one model: its files, the most characters its first reading sends, and in how many requests. */
    next: size,
    all: size,
    changed: z.array(z.string()),
    unread: z.array(z.string()),
    changedCount: z.number(),
    unreadCount: z.number(),
    skipped: z.array(z.object({ path: z.string(), why: z.string() })),
    tests: z.number(),
    folders: z.array(z.string()),
    more: z.boolean(),
  }),
  resources,
  execute: async (_input, ctx) => {
    try {
      const root = projectFolder(ctx);
      const found = await due(ctx, root);
      const { changed, unread, skipped, sources, tests, folders, more, areas, scope, narrowed } = found;
      const chars = [...sources.values()].reduce((sum, source) => sum + source.chars, 0);
      const sizeOf = async (everything: boolean) => {
        const { paths } = await toRead(root, found, everything);
        const next = batches({ run: "", readers: [] }, paths, sources);
        const each = next.map(({ files }) => files.reduce((sum, { path }) => sum + sources.get(path)!.chars, 0));
        const shares = new Map<string, { files: number; chars: number }>();
        for (const path of paths) {
          const { path: area } = scope.of(path)!;
          const { files, chars } = shares.get(area) ?? { files: 0, chars: 0 };
          shares.set(area, { files: files + 1, chars: chars + sources.get(path)!.chars });
        }
        return { size: { files: paths.length, chars: each.reduce((sum, own) => sum + own + Math.min(BESIDE.batch, chars - own), 0), requests: next.length }, of: (area: string) => shares.get(area) ?? { files: 0, chars: 0 } };
      };
      const [next, all] = [await sizeOf(false), await sizeOf(true)];
      return {
        folder: basename(root),
        problem: "",
        areas: areas.map((area) => ({ ...area, next: next.of(area.path), all: all.of(area.path) })),
        choices: readRegister(ctx).areas,
        narrowed,
        files: sources.size,
        next: next.size,
        all: all.size,
        changed: changed.slice(0, 200),
        unread: unread.slice(0, 200),
        changedCount: changed.length,
        unreadCount: unread.length,
        skipped: skipped.slice(0, 200),
        tests,
        folders: folders.slice(0, 200),
        more,
      };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { folder: "", problem: error.message, areas: [], choices: readRegister(ctx).areas, narrowed: 0, files: 0, next: { files: 0, chars: 0, requests: 0 }, all: { files: 0, chars: 0, requests: 0 }, changed: [], unread: [], changedCount: 0, unreadCount: 0, skipped: [], tests: 0, folders: [], more: false };
    }
  },
});

// --- A review -------------------------------------------------------------------------------

const batch = z.object({ run: z.string(), /** The models that read it: one, or two to compare. */ readers: z.array(z.string()), files: z.array(z.object({ path: z.string(), hash: z.string() })) });
type Batch = z.infer<typeof batch>;
const plan = z.object({ run: z.string(), batches: z.array(batch), refused });
/** The account that serves each model, as the app's own list has it. */
const accounts = z.record(z.string(), z.string().max(60)).default({});
const reviewInput = z.object({ run: z.string().min(1).max(60), /** The models the screen named. The code goes to no others. */ models, accounts, /** Read every file again. */ everything: z.boolean(), /** What to look at or leave alone this time, in the user's words. */ note: z.string().max(MOST.note).default("") });

/** Neighbours together, so a route and its helper are read side by side. */
function batches(of: Pick<Batch, "run" | "readers">, paths: readonly string[], sources: Due["sources"]): Batch[] {
  const out: Batch[] = [];
  let size = 0;
  for (const path of [...paths].sort()) {
    const { hash, chars } = sources.get(path)!;
    if (out.length === 0 || size + chars > 24_000 || out.at(-1)!.files.length >= 6) {
      out.push({ ...of, files: [] });
      size = 0;
    }
    out.at(-1)!.files.push({ path, hash });
    size += chars;
  }
  return out;
}
const begin = handler({
  name: "begin",
  inputSchema: reviewInput,
  outputSchema: plan,
  resources,
  execute: async ({ run, models: named, accounts: through, everything, note: given }, ctx) => {
    const note = given.trim();
    const no = (why: string) => ({ run, batches: [], refused: why });
    for (const id of [named.reader, named.second]) if (!reachable(id)) return no(`No key here reaches ${id}. Choose another model, or add a key in Settings.`);
    if (named.compare && named.reader === named.second) return no("Choose two different models to compare.");
    const { review: now, areas: choices } = await freshRegister(ctx);
    // Another user's, too: a review's name is the caller's to choose, and two must never share one.
    if (running.has(run)) return no("A review is already running.");
    if (now !== null && now.ended === null && running.has(now.run)) return no("A review is already running.");
    try {
      const root = projectFolder(ctx);
      const found = await due(ctx, root, true);
      const { sources, areas, scope } = found;
      if (areas.length > 0 && !areas.some((area) => isIn(area, choices))) return no("Every area is left out. Tick at least one.");
      const { paths, again } = await toRead(root, found, everything);
      if (paths.length === 0) return no(sources.size === 0 ? "There is no source code in this folder." : "Every file was already read as it is now.");
      // Before the record says so, or a window could read it as cut off.
      running.set(run, { note, accounts: through });
      const { refused: why } = await change(ctx, { do: "start", run, ...named, files: paths.length, note, left: leftOut(areas, choices).map(({ path }) => path).slice(0, 200), after: now?.run ?? null });
      if (why !== undefined) {
        running.delete(run);
        return no(why);
      }
      const byName = (await keyFiles(root, true)).filter((path) => scope.has(path)).map((path): Found => ({
        check: "key",
        title: "Private key file in the project",
        severity: "high",
        why: "Its name says it holds a private key, and it is in git. If it is a real key, anyone who can see the code, or its history, can use it.",
        steps: [`Open ${path} and see whether it is a real key.`],
        fix: "Take the file out of the project, load the key from outside it, and replace the key itself: it stays in the project’s history.",
        path,
        quote: "",
        lengthened: false,
        mark: `file:${path}`,
        hash: HERE,
        by: "",
        probe: null,
      }));
      if (byName.length > 0) await change(ctx, { do: "found", run, found: byName, files: 0, dropped: 0, failed: [] });
      // Until this review has read a file that relies on a changed one, that file is due, whatever stops the review.
      await forgetFiles(ctx, everything ? [...sources.keys()] : again);
      return { run, batches: batches({ run, readers: named.compare ? [named.reader, named.second] : [named.reader] }, paths, sources) };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return no(error.message);
    }
  },
});

const claims = z.object({
  findings: z.array(
    z.object({ check: z.enum(CHECKS.map((check) => check.id) as [string, ...string[]]), severity, title: z.string(), path: z.string(), quote: z.string(), line: z.number(), why: z.string(), steps: z.array(z.string()), fix: z.string(), route: z.string(), param: z.string() }),
  ),
});
/** The files at `paths` that can still be read. */
const load = async (root: string, paths: readonly string[]): Promise<(File & { hash: string })[]> =>
  (await Promise.all(paths.map(async (path) => sourceOf(root, path).then(({ text, hash }) => ({ path, text, hash }), () => undefined)))).filter((file) => file !== undefined);

const reading = z.object({ run: z.string(), model: z.string(), files: batch.shape.files });
type Reading = z.infer<typeof reading>;
const find = generator({
  name: "find",
  transient: true,
  model: (input: Reading, ctx) => only(ctx as never, input.model, running.get(input.run)?.accounts[input.model]),
  inputSchema: reading,
  outputSchema: claims,
  resources,
  prompt: (input: Reading) => withNote(FINDING, running.get(input.run)?.note ?? ""),
  user: async (input, ctx) => {
    const root = projectFolder(ctx as never);
    const paths = input.files.map((file) => file.path);
    const own = await load(root, paths);
    for (const { path, hash } of own) given.set(`${input.run} ${input.model} ${path}`, hash);
    return finding(own, await around(root, paths, BESIDE.batch, (await scopeOf(ctx as never, root)).has));
  },
});

/** A finding, and the model that tries to knock it down. */
const one = z.object({ run: z.string(), id: z.string(), model: z.string() });
type One = z.infer<typeof one>;
const recordFound = handler({
  name: "recordFound",
  transient: true,
  inputSchema: z.object({ batch, claims: z.array(claims.nullable()) }),
  outputSchema: z.array(one),
  resources,
  execute: async ({ batch: { run, readers, files }, claims: said }, ctx) => {
    const root = projectFolder(ctx);
    const { review } = await freshRegister(ctx);
    if (review?.run !== run) return [];
    const found: Found[] = [];
    const read: Record<string, string> = {};
    const now = new Map<string, Awaited<ReturnType<typeof sourceOf>>>();
    for (const { path } of files) {
      const hashes = readers.map((reader) => {
        const hash = given.get(`${run} ${reader} ${path}`);
        given.delete(`${run} ${reader} ${path}`);
        return hash;
      });
      const source = await sourceOf(root, path).catch(() => undefined);
      if (source === undefined) continue;
      now.set(path, source);
      // One that changed since, or never reached the model, stays due.
      if (readers.every((_reader, at) => said[at] && hashes[at] === source.hash)) read[path] = source.hash;
      for (const { name, line, mark } of source.keys) {
        const { quote, lengthened } = onlyQuote(source.text, source.text.split("\n")[line - 1]!.trim(), line);
        found.push({ check: "key", title: `${name} written in the code`, ...(name === KEY_ID ? ({ severity: "low", why: "This is only the public half of an AWS key, and opens nothing by itself. Check that the secret half isn’t in the code or its history too." } as const) : ({ severity: "high", why: "Anyone who can see the code, or its history, can use this key." } as const)), steps: [`Open ${path} at line ${line}.`], fix: checkOf("key").fix, path, quote, lengthened, mark, hash: source.hash, by: "", probe: null });
      }
    }
    const missed = readers.map((_reader, at) => (said[at] ? 0 : files.length));
    const silent = readers.filter((_reader, at) => !said[at]);
    const why = readers.length === 1 ? "The model didn’t answer." : silent.length === 2 ? "Neither model answered." : `${silent[0]} didn’t answer.`;
    const take = (more: { found: Found[]; files: number; dropped: number }) => change(ctx, { do: "found", run, failed: more.files > 0 && silent.length > 0 ? files.map(({ path }) => ({ path, why })) : [], ...(more.files > 0 && readers.length === 2 ? { missed: missed as [number, number] } : {}), ...more });
    let { register, refused: stopped } = await take({ found, files: 0, dropped: 0 });
    const all = [...found];
    for (const [at, reader] of readers.entries()) {
      const own: Found[] = [];
      let dropped = 0;
      for (const claim of said[at]?.findings ?? []) {
        const source = now.get(claim.path);
        const quote = claim.quote.split("\n").map((line) => line.replace(/^\s*\d+\|\s?/, "")).join("\n").trim();
        // A reference file has its own turn.
        if (source === undefined) continue;
        if (lineOf(source.text, quote) === null) {
          dropped += 1;
          continue;
        }
        // The exact rule has this line already.
        if (claim.check === "key" && source.keys.some((key) => lineOf(source.text, quote) === key.line)) continue;
        const route = claim.route.trim().replace(/^GET\s+/i, "");
        const lines = onlyQuote(source.text, quote.slice(0, 900), claim.line);
        own.push({
          check: claim.check,
          title: words(claim.title, 100),
          severity: claim.severity,
          why: words(claim.why, 500),
          steps: claim.steps.slice(0, 5).map((text) => words(text, 240)).filter((text) => text !== ""),
          fix: words(claim.fix, 500),
          path: claim.path,
          ...lines,
          // Two models seldom quote one hole alike. Where their lines meet, it is the same one.
          ...(at === 0 ? {} : meets(register, source.text, claim, lines.quote)),
          mark: "",
          hash: source.hash,
          by: reader,
          probe: liveFor({ check: claim.check, quote }) !== null && route.startsWith("/") ? { path: route.slice(0, 300), param: claim.param.trim().slice(0, 60) } : null,
        });
      }
      all.push(...own);
      ({ register, refused: stopped } = await take({ found: own, files: at === readers.length - 1 ? files.length : 0, dropped }));
    }
    if (stopped !== undefined) return [];
    // A file with a finding there was no room for stays due.
    for (const item of all) if (!holds(register, item)) delete read[item.path];
    await markRead(ctx, read, review.note !== "");
    const paths = new Set(files.map((file) => file.path));
    const here = register.findings.filter((item) => item.by !== "" && paths.has(item.path));
    const { compare } = register.review!;
    if (compare === null) return here.filter((item) => item.second === null && stand(item).state === "unconfirmed").map((item) => ({ run, id: item.id, model: review.second }));
    const ask: One[] = [];
    for (const item of here) {
      const by = foundBy(compare, item.id);
      const { state } = stand(item);
      if (by === null || (state !== "unconfirmed" && state !== "aside")) continue;
      const other = by === "both" ? readers.find((reader) => reader !== item.by)! : by === "mine" ? review.second : review.reader;
      if (by === "both") {
        if (item.second === null) await change(ctx, { do: "second", run, id: item.id, second: { by: other, says: "holds", why: BOTH, guard: null } });
      } else if (item.second?.by === other) await change(ctx, { do: "second", run, id: item.id, second: item.second });
      else ask.push({ run, id: item.id, model: other });
    }
    return ask;
  },
});
/** The quote of a finding of this kind, already in the register, that shares a line with `quote`. */
function meets(register: Register, text: string, { check, path }: { check: string; path: string }, quote: string): { quote: string; lengthened: false } | undefined {
  const span = (of: string) => {
    const from = lineOf(text, of);
    return from === null ? null : { from, to: from + of.split("\n").length - 1 };
  };
  const own = span(quote);
  const known = register.findings.find((item) => {
    if (own === null || item.check !== check || item.path !== path || item.mark !== "" || item.quote === "") return false;
    const its = span(item.quote);
    return its !== null && its.from <= own.to && own.from <= its.to;
  });
  return known === undefined ? undefined : { quote: known.quote, lengthened: false };
}

const doubted = z.object({ says: z.enum(["holds", "wrong", "unsure"]), why: z.string(), path: z.string(), quote: z.string() });
const itemOf = (ctx: unknown, id: string): Finding => {
  const item = readRegister(ctx as never).findings.find((one) => one.id === id);
  if (item === undefined) throw new Error("That finding isn’t here any more.");
  return item;
};
const files = async (ctx: unknown, item: Finding) => {
  const root = projectFolder(ctx as never);
  const guard = guardOf(item);
  const paths = [...new Set([item.path, ...(guard === null ? [] : [guard.path])])];
  return [...(await load(root, paths)), ...(await around(root, paths, BESIDE.finding, (await scopeOf(ctx as never, root)).has))];
};
/** A quote the code really holds, or null. */
const held = async (ctx: BlockContext, said: Quote): Promise<Quote | null> => {
  const quote = said.quote.split("\n").map((line) => line.replace(/^\s*\d+\|\s?/, "")).join("\n").trim();
  const source = await sourceOf(projectFolder(ctx), said.path).catch(() => undefined);
  return source !== undefined && holdsCode(quote) && lineOf(source.text, quote) !== null ? { path: said.path, quote: quote.slice(0, 600) } : null;
};
const doubt = generator({
  name: "doubt",
  transient: true,
  model: (input: One, ctx) => only(ctx as never, input.model, running.get(input.run)?.accounts[input.model]),
  inputSchema: one,
  outputSchema: doubted,
  resources,
  prompt: (input: One) => withNote(DOUBTING, running.get(input.run)?.note ?? ""),
  user: async (input, ctx) => {
    const item = itemOf(ctx, input.id);
    return doubting(item, await files(ctx, item));
  },
});
const recordDoubt = handler({
  name: "recordDoubt",
  transient: true,
  inputSchema: z.object({ one, said: z.array(doubted.nullable()) }),
  outputSchema: z.null(),
  resources,
  execute: async ({ one: { run, id, model: by }, said: [said] }, ctx) => {
    const guard = said?.says === "wrong" ? await held(ctx, said) : null;
    // "It can't happen" counts only with the code that shows it.
    const says = said === null || said === undefined || (said.says === "wrong" && guard === null) ? "unsure" : said.says;
    await change(ctx, { do: "second", run, id, second: { by, says, why: said ? words(said.why, 400) : "It didn’t answer.", guard } });
    return null;
  },
});
const second = sequencer({ name: "secondReading", transient: true, inputSchema: one })
  .parallel({ one: same("oneFinding", one), said: sequencer({ name: "doubted", transient: true, inputSchema: one }).forEach((input) => (running.has(input.run) ? [input] : []), doubt.rescue([{ block: nothing("noDoubt") }])) })
  .step(recordDoubt);

const readBatch = sequencer({ name: "readBatch", transient: true, inputSchema: batch })
  .parallel({ batch: same("oneBatch", batch), claims: sequencer({ name: "claimed", transient: true, inputSchema: batch }).forEach(({ run, readers, files }) => (running.has(run) ? readers.map((model) => ({ run, model, files })) : []), find.rescue([{ block: nothing("noClaims") }])) })
  .step(recordFound)
  .forEach((found) => found, second.rescue([{ block: nothing("noSecond") }]), { maxConcurrency: 3 });

const finish = handler({
  name: "finish",
  inputSchema: z.object({ plan, read: z.unknown() }),
  outputSchema: z.object({ refused }),
  resources,
  execute: async ({ plan: { run, refused: why } }, ctx) => {
    // One that was refused never started, and its name may be a running one's.
    if (why === undefined && running.delete(run)) await change(ctx, { do: "end", run });
    return why === undefined ? {} : { refused: why };
  },
});
const review = sequencer({ name: "review", inputSchema: reviewInput })
  .step(begin)
  .parallel({
    plan: same("planned", plan),
    read: sequencer({ name: "readAll", transient: true, inputSchema: plan }).forEach((input) => input.batches, readBatch.rescue([{ block: nothing("noBatch") }]), { maxConcurrency: 4 }),
  })
  .step(finish);

const stop = handler({
  name: "stop",
  inputSchema: z.object({ run: z.string() }),
  outputSchema: answered,
  resources,
  execute: async ({ run }, ctx) => {
    const { register, refused: no } = await change(ctx, { do: "end", run });
    // Refused when it isn't this user's own review.
    if (no === undefined) running.delete(run);
    return show(ctx, register);
  },
});

// --- Testing one finding again --------------------------------------------------------------

const testInput = z.object({ id: z.string().min(1).max(60), /** Send the live request the user has on screen. */ send: z.boolean(), /** That request's address, so a changed one isn't sent unseen. */ url: z.string().max(600), accounts });
const trial = z.object({ id: z.string(), sent, read: z.boolean(), accounts: accounts.optional(), refused });
const tried = z.object({ result: z.enum(["open", "fixed", "unsure"]), says: z.string(), path: z.string(), quote: z.string() });

/** The file's fingerprint when the hole was last shown. */
const lastShown = (item: Finding): string => item.log.reduce((hash, entry) => ("hash" in entry && (entry.do === "again" || (entry.do === "tested" && entry.sent?.result === "yes")) ? entry.hash : hash), item.hash);
const request = handler({
  name: "request",
  inputSchema: testInput,
  outputSchema: trial,
  resources,
  execute: async ({ id, send, url, accounts: through }, ctx) => {
    const register = await freshRegister(ctx);
    const item = register.findings.find((one) => one.id === id);
    if (item === undefined) return { id, sent: null, read: false, refused: "That finding isn’t here any more." };
    if (!send) return { id, sent: null, read: true, accounts: through };
    const kind = liveFor(item);
    if (kind === null || register.app === null || item.probe === null) return { id, sent: null, read: false, refused: "Say where your app answers first." };
    const sent: Sent = await sendLive(kind, register.app, item.probe, url).catch((error) => {
      if (!(error instanceof Refused)) throw error;
      return { request: "", answer: "", result: "unclear", says: error.message };
    });
    if (sent.request === "") return { id, sent: null, read: false, refused: sent.says };
    // A request that shows the hole says it all. Otherwise the code is read too, to put on record what closes it.
    const { hash } = await sourceOf(projectFolder(ctx), item.path).catch(() => ({ hash: "" }));
    return { id, sent: { ...sent, chosen: chosen(item) }, read: sent.result !== "yes" && hash !== lastShown(item), accounts: through };
  },
});
const reread = generator({
  name: "reread",
  transient: true,
  // One that has read this file already, when it can still be reached.
  model: (input: z.infer<typeof trial>, ctx) => {
    const { by } = itemOf(ctx, input.id);
    const id = reachable(by) ? by : (modelsNow(ctx as never)?.reader ?? by);
    return only(ctx as never, id, input.accounts?.[id]);
  },
  inputSchema: trial,
  outputSchema: tried,
  resources,
  prompt: TESTING,
  user: async (input, ctx) => {
    const item = itemOf(ctx, input.id);
    return testing(item, await files(ctx, item));
  },
});
const recordTest = handler({
  name: "recordTest",
  transient: true,
  inputSchema: z.object({ trial, said: z.array(tried.nullable()) }),
  outputSchema: answered,
  resources,
  execute: async ({ trial: { id, sent, read: wanted, refused: why }, said: [said] }, ctx) => {
    if (why !== undefined) return { ...((await show(ctx, await freshRegister(ctx))) as object), refused: why } as never;
    const item = (await freshRegister(ctx)).findings.find((one) => one.id === id);
    if (item === undefined) return { ...((await show(ctx)) as object), refused: "That finding isn’t here any more." } as never;
    if (item.quote === "") {
      const here = (await keyFiles(projectFolder(ctx), true)).includes(item.path);
      const read: Read = here ? { result: "open", says: "The file is still in git. It wasn’t opened.", guard: null } : { result: "fixed", says: "No file with this name is in git any more. If you only renamed it, the key is still there. It is still in the project’s history, so replace the key itself.", guard: null };
      const { register, refused: no } = await change(ctx, { do: "tested", id, hash: here ? HERE : GONE, changed: !here, sent: null, read });
      return { ...((await show(ctx, register)) as object), ...(no === undefined ? {} : { refused: no }) } as never;
    }
    const source = await sourceOf(projectFolder(ctx), item.path).catch(() => undefined);
    const there = source !== undefined && lineOf(source.text, item.quote) !== null;
    let read: Read | null = null;
    if (wanted && source === undefined) read = { result: "unsure", says: "The file is gone, or can’t be read, so this shows nothing. If you removed it on purpose, mark this fixed.", guard: null };
    else if (wanted && item.by === "") {
      // The exact rule answers for itself, wherever in the file the key stands now.
      read = source!.keys.some((key) => key.mark === item.mark) ? { result: "open", says: "The key is still in this file.", guard: null } : { result: "fixed", says: "This key wasn’t found in the file any more. It is still in the project’s history, so replace the key itself.", guard: null };
    } else if (wanted && said) {
      const guard = said.result === "fixed" ? await held(ctx, said) : null;
      // "Fixed" counts only with the code that does it, or when the old code is gone.
      const result = said.result === "fixed" && guard === null && there ? "unsure" : said.result;
      read = { result, says: words(said.says, 400), guard };
    } else if (wanted) read = { result: "unsure", says: "The model didn’t answer. Try again.", guard: null };
    const { register, refused: no } = await change(ctx, { do: "tested", id, hash: source?.hash ?? "", changed: source !== undefined && source.hash !== lastShown(item), sent, read });
    return { ...((await show(ctx, register)) as object), ...(no === undefined ? {} : { refused: no }) } as never;
  },
});
const test = sequencer({ name: "test", inputSchema: testInput })
  .step(request)
  .parallel({
    trial: same("tried", trial),
    said: sequencer({ name: "rereading", transient: true, inputSchema: trial }).forEach((input, ctx) => (input.read && itemOf(ctx, input.id).by !== "" ? [input] : []), reread.rescue([{ block: nothing("noReread") }])),
  })
  .step(recordTest);

// --- Everything else ------------------------------------------------------------------------

const id = z.string().min(1).max(60);
const editInput = z.discriminatedUnion("do", [
  z.object({ do: z.literal("decide"), id, is, why: z.string().max(2_000), hash: z.string().max(64) }),
  z.object({ do: z.literal("severity"), id, severity }),
  z.object({ do: z.literal("probe"), id, probe }),
  z.object({ do: z.literal("app"), app: z.string().max(200).nullable() }),
  z.object({ do: z.literal("area"), path: z.string().min(1).max(500), on: z.boolean() }),
  z.object({ do: z.literal("handed"), id, task: z.string().min(1).max(200) }),
  z.object({ do: z.literal("clear") }),
]);
const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The register after the change, so the window that made it needn't wait for its next read.
  outputSchema: answered,
  resources,
  execute: async (input, ctx) => {
    if (input.do === "clear") {
      const { review: last } = readRegister(ctx);
      if (last !== null) running.delete(last.run);
      await forgetFiles(ctx);
    }
    const { register, refused: no } = await change(ctx, input as Edit);
    return { ...((await show(ctx, register)) as object), ...(no === undefined ? {} : { refused: no }) } as never;
  },
});

const showBlock = handler({ name: "show", inputSchema: z.object({}), outputSchema: shown, resources, execute: (_input, ctx) => show(ctx) });
const waiting = handler({
  name: "waiting",
  inputSchema: z.object({}),
  outputSchema: z.number(),
  resources,
  execute: async (_input, ctx) => {
    const register = readRegister(ctx);
    const seen = await look(ctx, register);
    return waitingFor(register.findings.map((item) => stand(item, seen[item.id])));
  },
});
/** The team's own models, asked once by the page: a view can't tell. */
const readers = handler({ name: "readers", inputSchema: z.object({}), outputSchema: z.object({ models: models.omit({ compare: true }).nullable() }), execute: (_input, ctx) => ({ models: modelsNow(ctx) }) });
const actions = { review, stop, test, edit, readers };
export const createFlow = () =>
  defineFlow({
    kind: "security-review",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: {
      show: defineView({ scope: "user", description: "The findings of the project's security reviews, and what the files say about each now.", block: showBlock }),
      waiting: defineView({ scope: "user", description: "How many findings the user has something to do about.", block: waiting }),
      project: defineView({ scope: "user", description: "The project's source files, and which of them a review has yet to read.", block: project }),
    },
  })({ id: "security-review" });
