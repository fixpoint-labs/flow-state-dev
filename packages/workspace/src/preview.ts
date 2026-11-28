/**
 * The preview: one local-only branch, `preview/<user>`, in a repository's
 * primary checkout, that merges every in-flight branch, so the app the person
 * already runs shows them together.
 *
 * **One writer.** {@link buildPreview} is the only code that moves the
 * preview branch, under a lock in the repository's git directory (config is
 * writable by runs, the git directory's own files are the host's). A second
 * caller is told who holds it and since when, never queued.
 *
 * A build turns the preview on (the primary switches to it, carrying the
 * person's uncommitted edits across), resets it to the base fetched now, and
 * merges each in-flight branch in order. A branch is left out, and named with
 * its reason, when:
 *
 * - it holds a commit made on the preview: it was cut from the preview, not
 *   from the base, and merging it would bring back whatever the preview held;
 * - it changes a lockfile: an install is owed, and the tool never installs,
 *   unless the person opts the branch in;
 * - its checks are red at its tip, or can't be run there (gate 1);
 * - it conflicts with what merged before it;
 * - the merged tree doesn't boot and load with it in (gate 2).
 *
 * **Nothing of the person's is lost.** The rebuild moves the branch with
 * `reset --keep`, which stops rather than overwrite an uncommitted edit, and
 * refuses when the preview holds a commit that no listed branch and no build
 * made. A conflict the person resolved by hand is replayed by git's recorded
 * resolutions (`rerere`), which a build turns on.
 *
 * The tool knows no apps: a caller hands in the boot of each app it runs
 * ({@link PreviewBoot}), and the package imports nothing from one.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { checkoutCommandPassed, runCheckoutCommands } from "./checkout-commands";
import { childEnv, HOST_GIT_PASS } from "./child-env";
import { run, runToEnd } from "./exec";
import { checkoutGits, mergeInCheckout, operationsInProgress, type Git } from "./land";
import type { WorkspaceHost } from "./local-host";
import { releaseLock, tryAcquireLock, type LockBounds } from "./lock";
import { privateTempRoot } from "./private-temp";
import { WorkspaceRefusedError } from "./refused";
import { firstLine, NO_HOOKS } from "./worktree";

/** How long a build's git calls may each take. */
const PREVIEW_GIT_TIMEOUT_MS = 120_000;

/** The checks' wall clock for one branch, by default. */
const PREVIEW_CHECKS_TIMEOUT_MS = 10 * 60_000;

/** How long an app may take to boot and load, by default. */
const PREVIEW_BOOT_TIMEOUT_MS = 60_000;

/** The lock a build holds: refreshed while held, so a build that died frees it within a minute. */
const PREVIEW_LOCK_BOUNDS: LockBounds = { waitMs: 0, pollMs: 50, staleAfterMs: 60_000, heartbeatMs: 10_000 };

/** Files whose change means the install the primary holds no longer matches. */
const LOCKFILES = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]);

/**
 * How to boot one app on the merged tree, and tell that it loaded.
 *
 * `{port}` (a free loopback port) and `{scratch}` (an empty directory the
 * build removes afterwards, for a store the boot may write) are replaced in
 * the command's words and in `env`'s values. The command runs with no shell,
 * from the base environment plus `env`: no credential the host holds.
 */
export interface PreviewBoot {
  /** The app, as the output names it. */
  id: string;
  /** The program and its arguments. */
  command: readonly [string, ...string[]];
  /** Where it runs, relative to the checkout. Default: the checkout. */
  cwd?: string;
  /** Variables to set for it. */
  env?: Record<string, string>;
  /** The path on `http://127.0.0.1:{port}` whose answer, a 2xx, says the app loaded. */
  loaded: string;
  /** How long it may take to load, in milliseconds. */
  timeoutMs?: number;
}

/** Options for {@link buildPreview} and {@link previewStatus}. */
export interface PreviewOptions {
  /** The host whose worktrees are in flight (`list`) and whose fetch gives the base (`baseTip`). `primary` must be a repository it lists. */
  host: Pick<WorkspaceHost, "list" | "baseTip">;
  /** The repository's primary checkout, where the preview lives. */
  primary: string;
  /** Whose preview: the branch is `preview/<user>`. */
  user: string;
  /** The branch the preview is cut from, as the host fetches it. Default `main`. */
  baseRef?: string;
  /** Gate 1: the commands each branch's checks run, in order. None: every branch passes. */
  checks?: readonly string[];
  /** Gate 1's wall clock for one branch. */
  checksTimeoutMs?: number;
  /** Gate 2: the apps to boot on the merged tree. None: the build says it was not boot-checked. */
  boots?: readonly PreviewBoot[];
  /** Branches that change a lockfile and come in anyway: the person says the app is stopped, and installs after. */
  optIn?: readonly string[];
  /** A check result recorded elsewhere (a run's record) for this branch at exactly this tip; `undefined` when there is none. */
  recorded?: (branch: string, tip: string) => Promise<boolean | undefined>;
  /** Whether a branch's work has merged into the base. Merged branches are not in flight. */
  merged?: (branch: string) => Promise<boolean>;
  /** Who builds, written into the lock for a second caller to read. */
  holder?: string;
}

/** Why a branch was left out of the preview. */
export type PreviewLeftOutReason =
  | { kind: "preview-commits"; commits: string[] }
  | { kind: "install-owed"; files: string[] }
  | { kind: "checks-red"; failed: string[] }
  | { kind: "unchecked"; why: string }
  | { kind: "conflict"; files: string[]; after: string[] }
  | { kind: "merge-failed"; why: string }
  | { kind: "boot"; app: string; why: string; after: string[] }
  | { kind: "missing" };

/** One branch left out of the preview. */
export interface PreviewLeftOut {
  branch: string;
  /** Its tip when it was judged; `null` for a branch that no longer exists. */
  tip: string | null;
  reason: PreviewLeftOutReason;
}

/** What {@link buildPreview} built. */
export interface PreviewReport {
  /** `preview/<user>`. */
  branch: string;
  /** The base commit, as fetched for this build. */
  base: string;
  /** Where the preview is now. */
  head: string;
  /** In the preview, in merge order, each at the tip merged. */
  merged: Array<{ branch: string; tip: string }>;
  /** Left out, each with why. */
  leftOut: PreviewLeftOut[];
  /** Listed or in a worktree, but merged into the base already, so not in flight. */
  landed: string[];
  /** Branches whose worktree holds uncommitted work or is mid-rebase: only their commits show. */
  notFullyShown: Array<{ branch: string; cwd: string; why: string }>;
  /** Why the merged tree was not boot-checked; `null` when it was. */
  notBootChecked: string | null;
  /** Opted-in branches that change a lockfile: install, then restart the app. */
  installOwed: string[];
  /** Nothing booted, not even the base: the preview was put back where it was. */
  keptPrevious: boolean;
}

/** What {@link previewStatus} reads, without building. */
export interface PreviewStatus {
  branch: string;
  /** The primary is on the preview now. */
  on: boolean;
  /** The last build, as it recorded itself; `null` when there has been none. */
  lastBuild: { at: number; base: string; head: string; merged: Array<{ branch: string; tip: string }> } | null;
  /** Branches the last build merged whose tip has moved since. */
  moved: string[];
  /** Branches in flight now that the last build neither merged nor left out. */
  unseen: string[];
  /** The preview moved since the last build (a hand merge or commit). */
  handled: boolean;
}

/** The record a build keeps, in the repository's git directory. */
interface PreviewState {
  /** Commits made on the preview (its merges, and the person's hand merges): never a feature's own. */
  own: string[];
  /** Check results by `<tip>:<commands digest>`. */
  checks: Record<string, boolean>;
  lastBuild: (PreviewStatus["lastBuild"] & { judged: string[] }) | null;
}

/**
 * Build or rebuild the preview, and report what is in it and what was left out.
 *
 * @throws WorkspaceRefusedError `preview-busy` (another build holds the lock),
 *   `checkout-busy` (the primary is mid-merge or mid-rebase), `base-unreadable`,
 *   `switch-stopped`, `preview-own-commits` (the preview holds a commit no build
 *   made and no listed branch has) or `reset-stopped` (the base changed a file
 *   the person is editing). Each leaves the primary as it was.
 */
export async function buildPreview(options: PreviewOptions): Promise<PreviewReport> {
  const primary = resolve(options.primary);
  const branch = `preview/${options.user}`;
  const plain = hostGit();
  const common = await plain(primary, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const lockPath = join(common, "fsdev-preview", `${options.user}.lock`);
  const lease = tryAcquireLock(lockPath, PREVIEW_LOCK_BOUNDS, { owner: options.holder ?? `pid ${process.pid}` });
  if (lease === undefined) throw busyRefusal(lockPath);
  try {
    return await build(options, primary, branch, common);
  } finally {
    releaseLock(lease);
  }
}

async function build(options: PreviewOptions, primary: string, branch: string, common: string): Promise<PreviewReport> {
  const { checkoutGit: git, restoreGit } = await checkoutGits(hostGit(), hostGit(), primary, childEnv({ pass: HOST_GIT_PASS }), branch);
  const ok = (args: string[]) => git(primary, args).then(() => true, () => false);
  const busy = await operationsInProgress(git, primary);
  if (busy.length > 0) {
    throw new WorkspaceRefusedError("checkout-busy", `${primary} is in the middle of ${busy.join(", ")}; nothing was changed. Finish or abort it, then build again.`);
  }
  const baseRef = options.baseRef ?? "main";
  const base = await options.host.baseTip!({ cwd: primary, baseRef });
  if (base === undefined) {
    throw new WorkspaceRefusedError("base-unreadable", `"${baseRef}" could not be fetched for ${primary}, so there is no fresh base to build on. Nothing was changed.`);
  }
  const statePath = join(common, "fsdev-preview", `${options.user}.json`);
  const state = readState(statePath);
  const flight = await inFlight(options, primary, git, branch, baseRef);

  // Turn on: the primary moves to the preview, carrying the person's edits across.
  const current = await git(primary, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  const existed = await ok(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (current !== branch) {
    const switched = await git(primary, existed ? ["switch", "--quiet", branch] : ["switch", "--quiet", "--no-track", "-c", branch, base]).then(
      () => null,
      (error: unknown) => firstLine(error) ?? "git gave no reason",
    );
    if (switched !== null) throw new WorkspaceRefusedError("switch-stopped", `Switching ${primary} to ${branch} stopped: ${switched}. Nothing was changed.`);
  }
  await git(primary, ["config", "--local", "rerere.enabled", "true"]);
  await git(primary, ["config", "--local", "rerere.autoupdate", "true"]);

  // The rebuild guard: nothing on the preview that no base, listed branch or last build has.
  const judged = [...new Set([...flight.branches, ...(state.lastBuild?.judged ?? [])])];
  const refs = [];
  for (const name of judged) if (await ok(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])) refs.push(`refs/heads/${name}`);
  const stray = (await git(primary, ["log", "--no-merges", "--format=%h", "HEAD", "--not", base, ...refs])).split("\n").filter(Boolean);
  if (stray.length > 0) {
    throw new WorkspaceRefusedError(
      "preview-own-commits",
      `${branch} holds commits no listed branch has (${stray.join(", ")}), so it was not rebuilt and nothing was reset. ` +
        `Move them to their feature branch (git cherry-pick there), then build again.`,
    );
  }
  // The preview's own merges, the person's hand merges among them, so a branch cut from it is known later.
  // Only a preview a build made before: a hand-built one may carry a feature's commits on its first-parent line.
  const own = new Set(state.own);
  if (state.lastBuild !== null) {
    for (const commit of (await git(primary, ["rev-list", "--first-parent", "--merges", "HEAD", "--not", base])).split("\n").filter(Boolean)) own.add(commit);
  }

  const previous = await git(primary, ["rev-parse", "HEAD"]);
  const reset = await git(primary, ["reset", "--quiet", "--keep", base]).then(() => null, (error: unknown) => firstLine(error) ?? "git gave no reason");
  if (reset !== null) {
    throw new WorkspaceRefusedError("reset-stopped", `The rebuild stopped rather than overwrite an uncommitted edit in ${primary}: ${reset}. ${branch} is where it was.`);
  }

  const report: PreviewReport = {
    branch,
    base,
    head: base,
    merged: [],
    leftOut: [...flight.missing.map((name): PreviewLeftOut => ({ branch: name, tip: null, reason: { kind: "missing" } }))],
    landed: flight.landed,
    notFullyShown: flight.notFullyShown,
    notBootChecked: null,
    installOwed: [],
    keptPrevious: false,
  };
  const digest = createHash("sha256").update(JSON.stringify(options.checks ?? [])).digest("hex").slice(0, 12);
  const mergeOne = async (name: string) =>
    await mergeInCheckout(git, restoreGit, primary, name, {
      noFastForward: true,
      replayResolutions: true,
      notRestored: (before, error) =>
        new WorkspaceRefusedError(
          "merge-failed",
          `Merging "${name}" into ${branch} failed (${firstLine(error) ?? "it didn't commit"}), and putting ${primary} back at ${before.slice(0, 12)} failed too. ` +
            `Check it for a merge in progress (git merge --abort) before building again.`,
        ),
    });
  const accepted: Array<{ branch: string; tip: string }> = [];
  for (const name of flight.branches) {
    const tip = await git(primary, ["rev-parse", `refs/heads/${name}^{commit}`]);
    const left = (reason: PreviewLeftOutReason) => report.leftOut.push({ branch: name, tip, reason });
    if (await ok(["merge-base", "--is-ancestor", tip, base])) {
      // No commits of its own past the base: contained, nothing to merge.
      report.merged.push({ branch: name, tip });
      continue;
    }
    const preview = (await git(primary, ["rev-list", tip, "--not", base])).split("\n").filter((commit) => own.has(commit));
    if (preview.length > 0) {
      left({ kind: "preview-commits", commits: preview.map((commit) => commit.slice(0, 7)) });
      continue;
    }
    const lockfiles = (await git(primary, ["diff", "--name-only", `${base}...${tip}`])).split("\n").filter((file) => LOCKFILES.has(basename(file)));
    if (lockfiles.length > 0 && !(options.optIn ?? []).includes(name)) {
      left({ kind: "install-owed", files: lockfiles });
      continue;
    }
    const green = await gate1(options, primary, name, tip, state, digest);
    if (green !== true) {
      left(green);
      continue;
    }
    const merged = await mergeOne(name);
    if (merged.kind === "conflict") left({ kind: "conflict", files: merged.files, after: [...report.merged, ...accepted].map((entry) => entry.branch) });
    else if (merged.kind === "failed") left({ kind: "merge-failed", why: merged.error === null ? "git didn't commit it" : (firstLine(merged.error) ?? "git gave no reason") });
    else {
      accepted.push({ branch: name, tip });
      if (lockfiles.length > 0) report.installOwed.push(name);
    }
  }

  // Gate 2: the merged tree boots and loads, else the culprit is found by merging one at a time.
  const boots = options.boots ?? [];
  if (boots.length === 0) report.notBootChecked = "no app declares a boot";
  else if (report.installOwed.length > 0) report.notBootChecked = "not boot-checked until installed";
  if (report.notBootChecked !== null || accepted.length === 0 || (await bootFails(primary, boots)) === null) {
    report.merged.push(...accepted);
  } else {
    await git(primary, ["reset", "--quiet", "--keep", base]);
    for (const entry of accepted) {
      const before = await git(primary, ["rev-parse", "HEAD"]);
      const again = await mergeOne(entry.branch);
      const failed = again.kind === "merged" ? await bootFails(primary, boots) : { app: "-", why: "it no longer merges" };
      if (failed === null) {
        report.merged.push(entry);
        continue;
      }
      if (again.kind === "merged") await git(primary, ["reset", "--quiet", "--keep", before]);
      report.leftOut.push({ ...entry, reason: { kind: "boot", app: failed.app, why: failed.why, after: report.merged.map((merged) => merged.branch) } });
    }
    if (!report.merged.some((entry) => accepted.includes(entry)) && (await bootFails(primary, boots)) !== null) {
      // Nothing boots, not even the base: the preview goes back where it was.
      await git(primary, ["reset", "--quiet", "--keep", previous]);
      report.keptPrevious = true;
    }
  }
  report.head = await git(primary, ["rev-parse", "HEAD"]);
  for (const commit of (await git(primary, ["rev-list", "--first-parent", "--merges", "HEAD", "--not", base])).split("\n").filter(Boolean)) own.add(commit);
  writeState(statePath, {
    own: [...own],
    checks: state.checks,
    lastBuild: { at: Date.now(), base, head: report.head, merged: report.merged, judged: [...new Set([...flight.branches, ...report.merged.map((entry) => entry.branch)])] },
  });
  return report;
}

/**
 * What the last build recorded, against the branches as they are now. Reads
 * only: no fetch, no lock.
 */
export async function previewStatus(options: PreviewOptions): Promise<PreviewStatus> {
  const primary = resolve(options.primary);
  const branch = `preview/${options.user}`;
  const git = hostGit();
  const common = await git(primary, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const state = readState(join(common, "fsdev-preview", `${options.user}.json`));
  const current = await git(primary, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  const tipOf = (name: string) => git(primary, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`]).catch(() => null);
  const last = state.lastBuild;
  const moved: string[] = [];
  for (const entry of last?.merged ?? []) if ((await tipOf(entry.branch)) !== entry.tip) moved.push(entry.branch);
  const flight = await inFlight(options, primary, git, branch, options.baseRef ?? "main");
  const head = await tipOf(branch);
  return {
    branch,
    on: current === branch,
    lastBuild: last === null ? null : { at: last.at, base: last.base, head: last.head, merged: last.merged },
    moved,
    unseen: flight.branches.filter((name) => !(last?.judged ?? []).includes(name)),
    handled: last !== null && head !== null && head !== last.head,
  };
}

/** The host's own git, as `land`'s local calls run it: no hooks, no credential. */
function hostGit(): Git {
  return async (cwd, args, env = {}) =>
    (await run("git", [...NO_HOOKS, ...args], { cwd, timeoutMs: PREVIEW_GIT_TIMEOUT_MS, env, pass: HOST_GIT_PASS })).stdout.trim();
}

/**
 * The branches in flight, in order: the `preview.branch` list, then each
 * worktree the host lists in this repository. Not the preview, the base, or
 * the branch the primary itself is on; and not a branch whose work merged.
 */
async function inFlight(
  options: PreviewOptions,
  primary: string,
  git: Git,
  previewBranch: string,
  baseRef: string,
): Promise<{ branches: string[]; missing: string[]; landed: string[]; notFullyShown: PreviewReport["notFullyShown"] }> {
  const listed = (await git(primary, ["config", "--get-all", "preview.branch"]).catch(() => "")).split("\n").map((line) => line.trim()).filter(Boolean);
  const common = await git(primary, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const worktrees = [];
  for (const entry of (await options.host.list?.()) ?? []) {
    if (entry.branch === null) continue;
    const theirs = await git(entry.repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).catch(() => "");
    if (resolve(theirs) === resolve(common)) worktrees.push(entry);
  }
  const current = await git(primary, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  const skip = new Set([previewBranch, baseRef.replace(/^refs\/heads\//, "")]);
  if (!current.startsWith("preview/")) skip.add(current);
  const names = [...new Set([...listed, ...worktrees.map((entry) => entry.branch!)])].filter((name) => !skip.has(name) && !name.startsWith("preview/"));
  const out = { branches: [] as string[], missing: [] as string[], landed: [] as string[], notFullyShown: [] as PreviewReport["notFullyShown"] };
  for (const name of names) {
    if (!(await git(primary, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`]).then(() => true, () => false))) {
      out.missing.push(name);
      continue;
    }
    if (options.merged !== undefined && (await options.merged(name))) {
      out.landed.push(name);
      continue;
    }
    out.branches.push(name);
  }
  for (const entry of worktrees) {
    if (!out.branches.includes(entry.branch!) || entry.dirty === null) continue;
    const midway = await operationsInProgress(git, entry.cwd).catch(() => []);
    if (midway.length > 0) out.notFullyShown.push({ branch: entry.branch!, cwd: entry.cwd, why: `in the middle of ${midway.join(", ")}` });
    else if (entry.dirty) out.notFullyShown.push({ branch: entry.branch!, cwd: entry.cwd, why: "uncommitted changes" });
  }
  return out;
}

/**
 * Gate 1: green at this tip. A result recorded for exactly this tip is read;
 * else one this tool kept; else the checks run in a worktree of the branch
 * whose HEAD is the tip and that holds no uncommitted tracked change, and the
 * result is kept by tip.
 */
async function gate1(
  options: PreviewOptions,
  primary: string,
  name: string,
  tip: string,
  state: PreviewState,
  digest: string,
): Promise<true | PreviewLeftOutReason> {
  const commands = options.checks ?? [];
  if (commands.length === 0) return true;
  const recorded = await options.recorded?.(name, tip);
  if (recorded !== undefined) return recorded ? true : { kind: "checks-red", failed: ["(the recorded result)"] };
  const key = `${tip}:${digest}`;
  if (state.checks[key] !== undefined) return state.checks[key] ? true : { kind: "checks-red", failed: ["(the kept result)"] };
  const git = hostGit();
  const porcelain = await git(primary, ["worktree", "list", "--porcelain"]);
  let cwd: string | undefined;
  for (const block of porcelain.split("\n\n")) {
    const lines = block.split("\n");
    if (!lines.includes(`branch refs/heads/${name}`) || !lines.includes(`HEAD ${tip}`)) continue;
    const path = lines.find((line) => line.startsWith("worktree "))!.slice("worktree ".length);
    if (existsSync(path) && (await git(path, ["status", "--porcelain", "--untracked-files=no"]).catch(() => "?")) === "") cwd = path;
  }
  if (cwd === undefined) return { kind: "unchecked", why: "no worktree holds its tip without uncommitted changes, so its checks can't run there" };
  const results = await runCheckoutCommands({ cwd, commands, timeoutMs: options.checksTimeoutMs ?? PREVIEW_CHECKS_TIMEOUT_MS });
  const failed = results.filter((result) => !checkoutCommandPassed(result)).map((result) => result.command);
  state.checks[key] = failed.length === 0;
  return failed.length === 0 ? true : { kind: "checks-red", failed };
}

/** Boot each app on the tree in `checkout`; the first that fails, or `null` when all load. */
async function bootFails(checkout: string, boots: readonly PreviewBoot[]): Promise<{ app: string; why: string } | null> {
  for (const boot of boots) {
    const why = await bootOne(checkout, boot);
    if (why !== null) return { app: boot.id, why };
  }
  return null;
}

/** Boot one app on a free port, wait for its loaded path, stop it. `null` when it loaded, else why not. */
async function bootOne(checkout: string, boot: PreviewBoot): Promise<string | null> {
  const port = await freePort();
  const scratch = await mkdtemp(join(await privateTempRoot("fsdev-preview", "the preview's boot scratch"), "boot-"));
  const fill = (text: string) => text.replaceAll("{port}", String(port)).replaceAll("{scratch}", scratch);
  const [program, ...args] = boot.command.map(fill) as [string, ...string[]];
  const timeoutMs = boot.timeoutMs ?? PREVIEW_BOOT_TIMEOUT_MS;
  const stop = new AbortController();
  let ended: Awaited<ReturnType<typeof runToEnd>> | undefined;
  const running = runToEnd(program, args, {
    cwd: join(checkout, boot.cwd ?? "."),
    timeoutMs,
    keepChars: 2_000,
    env: Object.fromEntries(Object.entries(boot.env ?? {}).map(([key, value]) => [key, fill(value)])),
    signal: stop.signal,
  }).then((result) => (ended = result));
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && ended === undefined) {
      const answer = await fetch(`http://127.0.0.1:${port}${boot.loaded}`, { signal: AbortSignal.timeout(2_000) }).catch(() => null);
      if (answer?.ok === true) return null;
      await new Promise((done) => setTimeout(done, 100));
    }
    const exited = ended as Awaited<ReturnType<typeof runToEnd>> | undefined;
    if (exited !== undefined) return `exited with ${exited.exitCode ?? "a signal"} before it loaded: ${exited.output.trim().split("\n").at(-1) ?? ""}`;
    return `did not load ${boot.loaded} within ${Math.round(timeoutMs / 1000)}s`;
  } finally {
    stop.abort();
    await running;
    await rm(scratch, { recursive: true, force: true });
  }
}

/** A loopback port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

/** The refusal a second caller gets: who holds the build, and since when. */
function busyRefusal(lockPath: string): WorkspaceRefusedError {
  let holder = "another build";
  try {
    const held = JSON.parse(readFileSync(lockPath, "utf8")) as { owner?: string; at?: number };
    holder = `${held.owner ?? "another build"} since ${held.at === undefined ? "a moment ago" : new Date(held.at).toISOString()}`;
  } catch {
    // Released between the try and the read: still busy a moment ago.
  }
  return new WorkspaceRefusedError("preview-busy", `The preview is being built right now, held by ${holder}. Nothing was changed; try again once it is done.`);
}

function readState(path: string): PreviewState {
  try {
    const read = JSON.parse(readFileSync(path, "utf8")) as Partial<PreviewState>;
    return { own: Array.isArray(read.own) ? read.own : [], checks: read.checks ?? {}, lastBuild: read.lastBuild ?? null };
  } catch {
    return { own: [], checks: {}, lastBuild: null };
  }
}

function writeState(path: string, state: PreviewState): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}
