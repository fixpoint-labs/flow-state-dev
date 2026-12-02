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
 *   checkout ({@link CHECKOUT_READS}): commit and tree reads, listings of the
 *   index and of untracked paths, blob reads. Filters apply only between the
 *   working tree and the object store, so none of these can reach one.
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

/** The settings that would run a command on their own, each off by a fixed key; and no system or global config. */
const NO_COMMANDS = {
  env: {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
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

/**
 * The commands a read may run in a run's checkout, each with the only flags
 * it takes: those this package's reads pass, exactly as written (`=` ones by
 * their prefix). None reads a working-tree file's content. Anything else
 * starting with `-` is refused, so a bundled (`-mo`), abbreviated (`--mod`)
 * or later-wins (`--ext-diff`) flag never reaches git. See {@link checkoutGit}.
 */
const CHECKOUT_READS: Record<string, ReadonlySet<string>> = {
  "rev-parse": new Set(["--verify", "--quiet", "--show-object-format", "--path-format=absolute", "--git-common-dir"]),
  "merge-base": new Set(["--is-ancestor"]),
  // The branch the checkout's own HEAD names, as `--quiet HEAD` only: harness-manager's plan-run check reads it.
  "symbolic-ref": new Set(["--quiet"]),
  "rev-list": new Set(["--count", "--not"]),
  log: new Set(["--max-count=", "--format=", "--not", "--no-merges", "--no-renames", "--name-only", "-z"]),
  diff: new Set(["--name-only", "--numstat", "--no-renames", "--no-color", "-z"]),
  "ls-tree": new Set(["-r", "-l", "-z", "--full-tree"]),
  "ls-files": new Set(["-s", "-z", "--others", "--exclude-standard"]),
  "cat-file": new Set(["--batch"]),
};

/** `ls-files` lists the index (`-s -z`) or the untracked paths (`--others --exclude-standard -z`), and nothing else. */
const LS_FILES_SHAPES = ["-s -z", "--others --exclude-standard -z"];

/** Thrown for a read this module doesn't run in a checkout: a command or argument shape not in {@link CHECKOUT_READS}. */
class UnsafeCheckoutRead extends Error {
  constructor(args: readonly string[]) {
    super(`[workspace] "git ${args.join(" ")}" could read a run's working tree through its filters, so it isn't run.`);
    this.name = "UnsafeCheckoutRead";
  }
}

/** Whether `arg` is one of `command`'s flags, `=` flags by their prefix. */
const allowedFlag = (flags: ReadonlySet<string>, arg: string) =>
  flags.has(arg) || [...flags].some((flag) => flag.endsWith("=") && arg.startsWith(flag) && arg.length > flag.length);

/**
 * Whether `rest` is a shape `command` takes. Before a `--`, each argument is
 * one of its flags or a revision (anything not starting with `-`). A `diff`
 * names exactly two revisions, so it never compares with the working tree,
 * and after `--` takes one `:(literal)` path; nothing else takes a `--`.
 */
function shapeAllowed(command: string, rest: readonly string[]): boolean {
  const flags = CHECKOUT_READS[command];
  if (flags === undefined) return false;
  const dashes = rest.indexOf("--");
  const before = dashes === -1 ? rest : rest.slice(0, dashes);
  const after = dashes === -1 ? [] : rest.slice(dashes + 1);
  if (!before.every((arg) => !arg.startsWith("-") || allowedFlag(flags, arg))) return false;
  const revisions = before.filter((arg) => !arg.startsWith("-"));
  switch (command) {
    case "diff":
      return revisions.length === 2 && (dashes === -1 || (after.length === 1 && after[0]!.startsWith(":(literal)")));
    case "ls-files":
      return dashes === -1 && LS_FILES_SHAPES.includes(before.join(" "));
    case "cat-file":
      return dashes === -1 && before.length === 1;
    case "symbolic-ref":
      return dashes === -1 && before.join(" ") === "--quiet HEAD";
    default:
      return dashes === -1;
  }
}

/** The args for one git command under {@link TRUE_HISTORY} and {@link NO_COMMANDS}; refuses a shape not in {@link CHECKOUT_READS}. */
function argsOf(args: readonly string[]): string[] {
  const [command, ...rest] = args;
  if (command === undefined || !shapeAllowed(command, rest)) throw new UnsafeCheckoutRead(args);
  const flags = command === "diff" || command === "log" ? NO_DRIVERS : [];
  return [...TRUE_HISTORY.args, ...NO_COMMANDS.args, command, ...flags, ...rest];
}

/** Paths from a `-z` listing. */
export const pathsOf = (out: string) => out.split("\0").filter((path) => path !== "");

const SAFE_ENV = { ...TRUE_HISTORY.env, ...NO_COMMANDS.env };

/**
 * One git read in a run's checkout `cwd` that runs none of the checkout's
 * commands (see this file's header). With `onLine`, standard output is handed
 * over line by line instead of returned. A diff passed here must name two
 * commits: a diff against the working tree would hash its files through
 * their filters.
 *
 * @throws UnsafeCheckoutRead for a command that could reach a filter.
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
    GIT_CONFIG_COUNT: "0",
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
 * `git archive --format=tar` of `commit`, from `cwd`'s objects, into the file
 * `out`, in {@link isolatedGit}: an archive in the checkout would run a smudge
 * filter its config names, or a partial clone's lazy fetch for a missing
 * object. `commit` is never read as an option.
 */
export async function isolatedArchive(cwd: string, commit: string, out: string, options: { timeoutMs: number; signal?: AbortSignal }): Promise<void> {
  await isolatedGit(cwd, ["archive", "--format=tar", "-o", out, "--end-of-options", commit], options);
}
