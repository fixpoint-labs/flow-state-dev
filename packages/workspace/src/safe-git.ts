/**
 * Git in a run's checkout that runs none of the checkout's commands.
 *
 * A coding run can write everything its checkout's git reads: `.git/config`,
 * a worktree's `config.worktree`, any file those include, `.gitattributes`,
 * `.git/info/attributes`, and it can do so at any moment, since the run is
 * live while a person reads its changes. Some git commands run a command
 * named there: an fsmonitor hook, an external diff, a diff driver's command
 * or textconv, a clean, smudge or process filter, a signature check's gpg, a
 * lazy fetch's transport. These reads run in the server process.
 *
 * So the rule here depends on no name the run chose:
 *
 * - Only commands that never read a working-tree file's content run in the
 *   checkout: commit and tree reads, listings of the index and of untracked
 *   paths, blob reads. Filters apply only between the working tree and the
 *   object store, so none of these can reach one. Nothing checks this at run
 *   time: it holds because every argument is written in this package
 *   (`checkoutGit` isn't exported past it), and every revision comes from the
 *   run's record, never from the checkout or a caller, so none is parsed as
 *   an option.
 * - Every diff and log takes `--no-ext-diff --no-textconv`, so no diff driver
 *   runs whatever the attributes name. `cat-file` runs none without
 *   `--filters` or `--textconv`, which are never passed.
 * - The settings that run something on their own (fsmonitor, the pager,
 *   signature checks, every transport) are switched off on the command line
 *   by fixed keys, which outrank every config file. System and global config
 *   aren't read.
 * - The working tree's own content is read by `working-tree.ts` from the
 *   filesystem, and diffed by {@link scratchDiff} in a directory with no
 *   repository, where no config defines any driver.
 *
 * And {@link TRUE_HISTORY}: a run shares its checkout's object store and
 * refs, so it can plant a replace ref, a graft, a commit-graph or a shallow
 * file that rewrites what the base's history looks like. Every read ignores
 * all four.
 *
 * Who this protects against: a harness held by its own sandbox (Codex's
 * `workspace-write`, the `contained` access level), which can write its
 * checkout but can't run anything as the server. A harness given full access
 * already runs as the server's user, and nothing here holds it back.
 *
 * What it leaves: git still opens the files the checkout's metadata names (an
 * `include.path`, a symlinked `.git/info/attributes` or `info/exclude`) while
 * it parses them. None of their content is returned, and each setting these
 * reads use that runs a command or opens another file is pinned on the
 * command line, which outranks them; a named FIFO holds one read to its
 * timeout.
 * Closing it means reading refs and the index without the checkout's
 * `.git`, the same change that would move landing's git here.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run, runBytes } from "./exec";

/** The wall clock for one git read. */
const GIT_READ_TIMEOUT_MS = 10_000;

/**
 * History as the object store has it: no replace refs, grafts, commit-graph
 * or shallow file. `--shallow-file ""` is how git's own fetch says "no
 * shallow file"; in a checkout whose history really is cut short, a read then
 * fails on the missing parents and answers unverified. No optional locks: a
 * read never refreshes the index, so it never holds the lock a harness's own
 * commit needs.
 */
const TRUE_HISTORY = {
  env: { GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: devNull, GIT_OPTIONAL_LOCKS: "0" },
  args: ["--shallow-file", "", "-c", "core.commitGraph=false"],
};

/** Every transport git knows by name: a lazy fetch in a partial clone would start one. */
const PROTOCOLS = ["ext", "file", "git", "http", "https", "ssh"];

/**
 * No host config at all: no system or global file, and no runtime config
 * pairs from the environment (`GIT_CONFIG_COUNT`, which git applies whatever
 * the files say; `GIT_CONFIG_PARAMETERS` is never forwarded to a child). A
 * git that touches what someone else chose (a checkout a run wrote, a
 * plugin's remote) reads none of the host user's settings, so none of its
 * filters, headers or programs apply there. Set as a child's `env`, it
 * overrides whatever its `pass` forwarded.
 */
export const NO_HOST_CONFIG: Readonly<Record<string, string>> = Object.freeze({
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_COUNT: "0",
});

/** The settings that would run a command on their own, each off by a fixed key; and no system or global config. */
const NO_COMMANDS = {
  env: {
    ...NO_HOST_CONFIG,
    GIT_NO_LAZY_FETCH: "1",
    GIT_PROTOCOL_FROM_USER: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
  },
  args: [
    ["core.fsmonitor", "false"],
    ["core.untrackedCache", "false"],
    ["core.hooksPath", devNull],
    ["core.attributesFile", devNull],
    // Files the checkout's config could name outside it: an excludes list, a diff's order.
    ["core.excludesFile", devNull],
    ["diff.orderFile", devNull],
    // A submodule's own repository is never opened.
    ["diff.submodule", "short"],
    ["core.pager", "cat"],
    ["diff.external", ""],
    ["log.showSignature", "false"],
    ["protocol.allow", "never"],
    ...PROTOCOLS.map((name) => [`protocol.${name}.allow`, "never"]),
  ].flatMap(([key, value]) => ["-c", `${key}=${value}`]),
};

/** What every diff and log takes, so no diff driver runs whatever the attributes name. */
const NO_DRIVERS = ["--no-ext-diff", "--no-textconv"];

/** The args for one git command under {@link TRUE_HISTORY} and {@link NO_COMMANDS}, a diff or log with {@link NO_DRIVERS}. */
function argsOf(args: readonly string[]): string[] {
  const flags = args[0] === "diff" || args[0] === "log" ? NO_DRIVERS : [];
  return [...TRUE_HISTORY.args, ...NO_COMMANDS.args, ...args.slice(0, 1), ...flags, ...args.slice(1)];
}

/** Paths from a `-z` listing. */
export const pathsOf = (out: string) => out.split("\0").filter((path) => path !== "");

const SAFE_ENV = { ...TRUE_HISTORY.env, ...NO_COMMANDS.env };

/**
 * One git read in a run's checkout `cwd` that runs none of the checkout's
 * commands (see this file's header). With `onLine`, standard output is handed
 * over line by line instead of returned. A diff passed here must name two
 * commits: a diff against the working tree would hash its files through
 * their filters. Callers pass only commands that never read a working-tree
 * file's content (see this file's header); nothing here checks it.
 */
export async function checkoutGit(cwd: string, args: readonly string[], onLine?: (line: string) => void): Promise<string> {
  const full = argsOf(args);
  return (
    await run("git", full, { cwd, timeoutMs: GIT_READ_TIMEOUT_MS, env: SAFE_ENV, ...(onLine === undefined ? {} : { onLine }) })
  ).stdout;
}

/** {@link checkoutGit}, its standard output as bytes: for blob content, which needn't be text. `input` is written to its standard input. */
export async function checkoutGitBytes(cwd: string, args: readonly string[], input?: string, maxBuffer = 64 * 1024 * 1024): Promise<Buffer> {
  return (await runBytes("git", argsOf(args), { cwd, timeoutMs: GIT_READ_TIMEOUT_MS, env: SAFE_ENV, maxBuffer, input: input ?? "" })).stdout;
}

/**
 * `git diff --no-index` in `root`, a directory this process made and filled,
 * holding no repository: git finds none above it either, and reads no system
 * or global config, so no config defines a filter or driver for any
 * attribute a copied `.gitattributes` names. Exit 1 is "they differ": the
 * answer, not a failure.
 */
export async function scratchDiff(root: string, args: readonly string[], onLine?: (line: string) => void): Promise<string> {
  try {
    return (
      await run("git", [...NO_COMMANDS.args, "diff", "--no-index", ...NO_DRIVERS, "--no-color", "--no-renames", ...args], {
        cwd: root,
        timeoutMs: GIT_READ_TIMEOUT_MS,
        env: { ...NO_COMMANDS.env, GIT_CEILING_DIRECTORIES: dirname(root) },
        ...(onLine === undefined ? {} : { onLine }),
      })
    ).stdout;
  } catch (error) {
    const failed = error as { code?: unknown; stdout?: unknown };
    if (failed.code === 1) return typeof failed.stdout === "string" ? failed.stdout : "";
    throw error;
  }
}

/**
 * One git command run against `cwd`'s objects but none of its config,
 * attributes or hooks, nor the person's or the system's config. A run shares
 * its checkout's `.git` and can name a merge driver, a filter or a lazy
 * fetch's transport there; here git sees an empty repository of its own whose
 * objects are the checkout's, so a driver or filter an in-tree
 * `.gitattributes` names has no command, and no remote exists to fetch from.
 */
async function isolatedGit(cwd: string, args: readonly string[], options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
  const common = (await checkoutGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  // The empty repository reads the checkout's objects, so it must hash them the same way (sha1 or sha256).
  const format = (await checkoutGit(cwd, ["rev-parse", "--show-object-format"])).trim();
  const empty = await mkdtemp(join(tmpdir(), "hm-isolated-"));
  const env = {
    ...SAFE_ENV,
    GIT_OBJECT_DIRECTORY: join(common, "objects"),
  };
  const timeoutMs = options.timeoutMs ?? GIT_READ_TIMEOUT_MS;
  const signal = options.signal === undefined ? {} : { signal: options.signal };
  try {
    // No template, so no hooks either.
    await run("git", ["init", "--bare", "--quiet", "--template=", `--object-format=${format}`, empty], { cwd: empty, timeoutMs, env, ...signal });
    return (await run("git", [...TRUE_HISTORY.args, ...NO_COMMANDS.args, ...args], { cwd: empty, timeoutMs, env: { ...env, GIT_DIR: empty }, ...signal }))
      .stdout;
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
}

/**
 * `git merge-tree --write-tree ours theirs` in {@link isolatedGit}: the merge
 * would run a merge driver or filter the checkout names, and its output would
 * be the start a turn's diff is read from. Only git's built-in merge runs; a
 * conflict fails the merge, as it would anyway. The merged tree is written
 * into the checkout's objects, where the diff reads it.
 */
export async function isolatedMergeTree(cwd: string, ours: string, theirs: string): Promise<string> {
  return isolatedGit(cwd, ["merge-tree", "--write-tree", ours, theirs]);
}

/**
 * The paths under `pathspec` each two-parent merge of `merges` changed beyond
 * what git's own merge of its parents gives (`git log --remerge-diff`), in
 * {@link isolatedGit}: the merge redone here would run a merge driver the
 * checkout names. A clean merge names nothing; a resolution names what it
 * edited, a conflicted one every path it settled.
 */
export async function isolatedRemergePaths(cwd: string, merges: readonly string[], pathspec: readonly string[]): Promise<string[]> {
  if (merges.length === 0) return [];
  return pathsOf(await isolatedGit(cwd, ["log", ...NO_DRIVERS, "--remerge-diff", "--format=", "--name-only", "-z", "--no-renames", "--no-walk", ...merges, ...pathspec]));
}

/**
 * `git archive --format=tar` of `commit`, from `cwd`'s objects, into the file
 * `out`, in {@link isolatedGit}: an archive in the checkout would run a smudge
 * filter its config names, or a partial clone's lazy fetch for a missing
 * object. `commit` is never read as an option.
 */
export async function isolatedArchive(cwd: string, commit: string, out: string, options: { timeoutMs: number; signal?: AbortSignal }): Promise<void> {
  await isolatedGit(cwd, ["archive", "--format=tar", "-o", out, "--end-of-options", commit], options);
}
