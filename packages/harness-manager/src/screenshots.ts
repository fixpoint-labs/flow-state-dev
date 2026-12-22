/**
 * Screenshots of what a coding run did to a project's screens, before and
 * after, taken by the project's own command: `commandCheck`'s `screenshots`
 * option.
 *
 * Only after the checks pass, and only when a file the run changed matches a
 * command's `paths`, each matching command runs twice: once in the run's
 * checkout (after), once in a clean copy of the run's base commit (before),
 * made with `git archive` under this OS user's private temp root, so nothing
 * registers in git and the run's checkout never moves. Each run writes one PNG
 * per screen into the folder `FSD_SCREENSHOTS_DIR` names, under the same names
 * at the base and the head. The pairs are matched by file name and the images
 * kept in the running user's own files (core's `keepBytesForUser`); the
 * review's data carries their references only. They live while that review
 * waits: the review step deletes them as it ends ({@link discardScreenshots}).
 *
 * Evidence, never a gate: a command that fails, runs out of time or writes
 * nothing gives a capture with a `problem` and no screens. The verdict is
 * never changed by it.
 *
 * Like the checks, the command is the repository's own script, which the
 * agent may have edited: the images are evidence for a reviewer, not a
 * grader the agent can't reach.
 */
import type { BigIntStats } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENT_LIMITS } from "@flow-state-dev/core/attachments";
import { discardAttachmentsForUser, keepBytesForUser, type NewUserFile } from "@flow-state-dev/core/internal";
import { privateTempRoot, readRunDiff, run as runProcess, runCheckoutCommands, type CheckoutCommandResult } from "@flow-state-dev/workspace";
import { isolatedArchive, readRegularFileBounded } from "@flow-state-dev/workspace/internal";
import picomatch from "picomatch";
import { z } from "zod";
import type { CompletionRunContext } from "./manager";
import { errorText } from "@flow-state-dev/core/helpers";

/** The variable naming the folder a screenshot command writes its PNGs into. */
export const FSD_SCREENSHOTS_DIR = "FSD_SCREENSHOTS_DIR";

/** The most screens a capture keeps; past it, the capture says how many were left out. @internal */
export const MAX_SCREENSHOTS = 12;

/**
 * One screenshot command: the command, and the paths (globs, from the
 * repository's root) whose change runs it. The one declaration of the shape:
 * the harness kit takes it `.strict()`. @internal
 */
export const screenshotCommandSchema = z.object({ command: z.string(), paths: z.array(z.string()) });

/** One screenshot command. @see screenshotCommandSchema */
export type ScreenshotCommand = z.infer<typeof screenshotCommandSchema>;

/** The screenshot commands: a list, or a resolver the run's context is handed. */
export type ScreenshotCommands<TContext> =
  | readonly ScreenshotCommand[]
  | ((context: TContext) => readonly ScreenshotCommand[] | Promise<readonly ScreenshotCommand[]>);

/** `commandCheck`'s `screenshots` option. */
export interface ScreenshotOptions<TContext = CompletionRunContext> {
  /** The commands, each with the paths that run it. An empty list takes none. */
  commands: ScreenshotCommands<TContext>;
  /**
   * The wall clock for the whole capture (the head's run, the base copy and its
   * run), in milliseconds. `commandCheck` adds it to the done check's bound,
   * after the checks' own `timeoutMs`.
   */
  timeoutMs: number;
  /** Variables to set for the commands, beside `FSD_SCREENSHOTS_DIR`. The host's whole environment is never passed. */
  env?: Record<string, string>;
}

/** How one screen differs between the base and the head. */
const screenshotChangeSchema = z.enum(["changed", "unchanged", "added", "removed"]);

/** One screen, before and after: the kept images' references (`fsd-blob:…`), `null` on the side it is missing from. */
const screenshotSchema = z.object({
  /** The screen's name: its file name without `.png`. */
  name: z.string(),
  change: screenshotChangeSchema,
  before: z.string().nullable(),
  after: z.string().nullable(),
});

/**
 * What a capture kept: the screens, changed ones first; how many were left out
 * past {@link MAX_SCREENSHOTS} or the file size limit; and, when it kept none,
 * why (`problem`).
 */
export const screenshotCaptureSchema = z.object({
  screens: z.array(screenshotSchema),
  leftOut: z.number().int().nonnegative(),
  problem: z.string().nullable(),
});
/** @see screenshotCaptureSchema */
export type ScreenshotCapture = z.infer<typeof screenshotCaptureSchema>;
/** @see screenshotSchema */
type Screenshot = z.infer<typeof screenshotSchema>;

/** Check the options once, at construction. @internal */
export function assertScreenshotOptions(options: ScreenshotOptions<unknown>, who: string): void {
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error(`[harness-manager] ${who}'s screenshots.timeoutMs must be a positive whole number of milliseconds; got ${options.timeoutMs}.`);
  }
  if (typeof options.commands !== "function" && !Array.isArray(options.commands)) {
    throw new Error(`[harness-manager] ${who}'s screenshots.commands must be a list of { command, paths } or a function that answers one.`);
  }
}

/** Why a capture kept nothing when the run's own signal ended it. */
const RUN_STOPPED = "the run was stopped before the capture ended";

/** A capture that kept nothing, and why. */
const failed = (problem: string): ScreenshotCapture => ({ screens: [], leftOut: 0, problem });

/** Why a command is red, in a few words. */
function redOf(result: CheckoutCommandResult): string {
  if (result.skipped) return "was not run: the capture ran out of time";
  if (result.timedOut) return "ran out of time";
  if (result.exitCode === null) return "was not run";
  return `exited ${result.exitCode}`;
}

/** The plain PNG files `dir` holds, by file name, as listed: nothing is read yet, and a link, pipe or device is no screenshot. */
async function pngsIn(dir: string): Promise<Map<string, BigIntStats>> {
  const out = new Map<string, BigIntStats>();
  for (const name of (await readdir(dir).catch(() => [] as string[])).sort()) {
    if (!name.toLowerCase().endsWith(".png")) continue;
    const info = await lstat(join(dir, name), { bigint: true });
    if (info.isFile()) out.set(name, info);
  }
  return out;
}

/**
 * Take the screenshots `options` names for the run, or `undefined` when none
 * applies: no base to compare, no command, or no changed file matches a
 * command's `paths` (then no command runs). Never throws: anything that goes
 * wrong is the capture's `problem`.
 */
export async function captureScreenshots<TContext extends CompletionRunContext>(
  options: ScreenshotOptions<TContext>,
  run: TContext,
): Promise<ScreenshotCapture | undefined> {
  const base = run.baseCommit ?? null;
  if (base === null) return undefined;
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(base)) return failed("the run's base is not a commit id");
  let commands: readonly ScreenshotCommand[];
  try {
    const all = typeof options.commands === "function" ? await options.commands(run) : options.commands;
    if (all.length === 0) return undefined;
    const diff = await readRunDiff(run.workspacePath, "HEAD", base, { exactBase: true });
    if (!diff.verified) return failed("the run's changed files could not be read");
    // A list cut short can't rule a match out, so it runs the commands.
    const cut = diff.fileCount > diff.files.length;
    commands = all.filter(({ paths }) => {
      const matches = picomatch([...paths], { dot: true });
      return cut || diff.files.some((file) => matches(file.path));
    });
  } catch (error) {
    // Choosing the commands is part of the capture: it never fails the verdict either.
    return failed(errorText(error));
  }
  if (commands.length === 0) return undefined;

  const ends = Date.now() + options.timeoutMs;
  const left = () => Math.max(1, ends - Date.now());
  const signal = AbortSignal.any([...(run.signal === undefined ? [] : [run.signal]), AbortSignal.timeout(options.timeoutMs)]);
  let work: string | undefined;
  try {
    work = await mkdtemp(join(await privateTempRoot("fsd-screenshots", "the screenshots a coding run's capture takes"), "capture-"));
    const shoot = async (cwd: string, into: string, where: string): Promise<string | undefined> => {
      await mkdir(into);
      const results = await runCheckoutCommands({
        cwd,
        commands: commands.map(({ command }) => command),
        timeoutMs: left(),
        env: { ...options.env, [FSD_SCREENSHOTS_DIR]: into },
        signal,
      });
      const red = results.find((result) => result.skipped || result.timedOut || result.exitCode !== 0);
      return red === undefined ? undefined : `\`${red.command}\` ${redOf(red)} at the ${where}`;
    };
    // The run's own signal ends on a cancel (or the done check's time): that is the reason, not the command's red.
    const stopped = (problem: string) => failed(run.signal?.aborted === true ? RUN_STOPPED : problem);
    const afterDir = join(work, "after");
    const atHead = await shoot(run.workspacePath, afterDir, "head");
    if (atHead !== undefined) return stopped(atHead);
    // The base, as a clean copy of its commit: the run's checkout is never moved.
    const copy = join(work, "base");
    await mkdir(copy);
    const tar = join(work, "base.tar");
    // From the checkout's objects alone: its config could name a filter or a lazy fetch the archive would run.
    await isolatedArchive(run.workspacePath, base, tar, { timeoutMs: left(), signal });
    await runProcess("tar", ["-xf", tar, "-C", copy], { cwd: work, timeoutMs: left(), signal });
    const beforeDir = join(work, "before");
    const atBase = await shoot(copy, beforeDir, "base");
    if (atBase !== undefined) return stopped(atBase);
    return await keepPairs(run.ctx, beforeDir, await pngsIn(beforeDir), afterDir, await pngsIn(afterDir));
  } catch (error) {
    if (run.signal?.aborted === true) return failed(RUN_STOPPED);
    if (signal.aborted) return failed("the capture ran out of time");
    return failed(errorText(error));
  } finally {
    if (work !== undefined) await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}


/**
 * Pair the PNGs in `beforeDir` and `afterDir` by file name, changed first, and
 * keep the images in the running user's files. A file over the size limit is
 * never read, and at most {@link MAX_SCREENSHOTS} pairs are, the ones whose
 * sides differ in size (surely changed) first.
 */
async function keepPairs(
  ctx: object,
  beforeDir: string,
  before: Map<string, BigIntStats>,
  afterDir: string,
  after: Map<string, BigIntStats>,
): Promise<ScreenshotCapture> {
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  if (names.length === 0) return failed("the command wrote no screenshots");
  const fit = (stat: BigIntStats | undefined) => (stat?.size ?? 0n) <= BigInt(ATTACHMENT_LIMITS.maxFileBytes);
  const fitting = names.filter((file) => fit(before.get(file)) && fit(after.get(file)));
  if (fitting.length === 0) return failed("every screenshot was over the size limit");
  const surelyChanged = (file: string) => before.get(file)?.size !== after.get(file)?.size;
  const read = (dir: string, file: string, stat: BigIntStats | undefined) =>
    stat === undefined
      ? Promise.resolve(undefined)
      : readRegularFileBounded(join(dir, file), { maxBytes: ATTACHMENT_LIMITS.maxFileBytes, expectSize: stat.size, expectInode: stat }).then(
          (read) => (typeof read === "string" ? null : read),
          () => null,
        );
  const fits: Array<{ file: string; b: Buffer | undefined; a: Buffer | undefined; change: Screenshot["change"] }> = [];
  for (const file of [...fitting.filter(surelyChanged), ...fitting.filter((file) => !surelyChanged(file))].slice(0, MAX_SCREENSHOTS)) {
    const b = await read(beforeDir, file, before.get(file));
    const a = await read(afterDir, file, after.get(file));
    // A side that changed since it was listed is left out with the rest.
    if (b === null || a === null) continue;
    const change: Screenshot["change"] = b === undefined ? "added" : a === undefined ? "removed" : b.equals(a) ? "unchanged" : "changed";
    fits.push({ file, b, a, change });
  }
  const shown = [...fits.filter((p) => p.change !== "unchanged"), ...fits.filter((p) => p.change === "unchanged")];
  const files: NewUserFile[] = [];
  const add = (bytes: Buffer | undefined, filename: string): number | null => {
    if (bytes === undefined) return null;
    files.push({ bytes: new Uint8Array(bytes), mediaType: "image/png", filename });
    return files.length - 1;
  };
  const slots = shown.map(({ file, b, a, change }) => {
    const name = file.replace(/\.png$/i, "");
    // An unchanged screen is kept once and named on both sides.
    const beforeAt = add(b, `${name}.before.png`);
    const afterAt = change === "unchanged" ? beforeAt : add(a, `${name}.after.png`);
    return { name, change, beforeAt, afterAt };
  });
  const refs = (await keepBytesForUser(ctx, files)).map((file) => file.data);
  return {
    screens: slots.map(({ name, change, beforeAt, afterAt }) => ({
      name,
      change,
      before: beforeAt === null ? null : refs[beforeAt]!,
      after: afterAt === null ? null : refs[afterAt]!,
    })),
    leftOut: names.length - shown.length,
    problem: null,
  };
}

/**
 * Delete the images `capture` kept, once no waiting review can show them.
 * Only files this flow kept for the running user go (core's
 * `discardAttachmentsForUser`); one already gone is left alone, so a step
 * that runs again deletes nothing twice. Never throws: like the capture, its
 * cleanup is no gate, and a delete that fails leaves the file kept.
 */
export async function discardScreenshots(ctx: object, capture: ScreenshotCapture | null | undefined): Promise<void> {
  const refs = (capture?.screens ?? []).flatMap((screen) => [screen.before, screen.after]).filter((ref): ref is string => ref !== null);
  if (refs.length === 0) return;
  await discardAttachmentsForUser(
    ctx,
    refs.map((data) => ({ type: "file" as const, mediaType: "image/png", data })),
  ).catch(() => undefined);
}
