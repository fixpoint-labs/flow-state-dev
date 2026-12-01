// FIX-2878.
/**
 * The check after a plan run: a run on a plan harness (a harness value whose
 * own level is `read-only`) is fed `read-only`, and its vendor holds it there.
 * This is detection behind that limit, for a vendor whose limit failed. The
 * manager runs it on every completed turn of such a run, before it reads a
 * question or any done check: a plan run that wrote fails its attempt, naming
 * what it wrote, and is never held on a question with the write in place.
 *
 * It reads the run's own checkout and its repository's git settings,
 * deterministically. A baseline it needs and doesn't have is a failure, never
 * a pass, as an unreadable checkout is:
 *
 * - **Files git sees.** Any file that differs from the commit the run's
 *   branch was cut at (the run record's, never read off the checkout),
 *   committed or not, untracked included: named. A run with no recorded cut,
 *   in a directory git tracks, fails.
 * - **Refs the checkout owns.** Its HEAD, which must still name the run's
 *   branch, and that branch, which must still be at the commit it was cut at:
 *   a commit, a reset or a switch to a branch of the run's own is named.
 * - **The index.** A blob staged that HEAD's tree doesn't hold, though the
 *   file's bytes were put back: named.
 * - **Files git ignores** (`.env`, a build folder). An inventory taken when
 *   the checkout was made, after the host's setup ran (the manager keeps it
 *   on the run record), is compared with one taken after the turn: a new ignored path, one gone, or
 *   an ignored file whose size or modification time changed is named. The
 *   inventory lists an ignored folder as one entry (`ls-files --directory`),
 *   so it costs one git listing and a `lstat` per top-level ignored file.
 * - **The repository's git settings**: `config` and `config.worktree` (every
 *   entry but the keys the host itself writes there while other tasks run,
 *   {@link HOST_WRITTEN_KEYS}), `info/exclude`, `info/attributes` and every file under
 *   `hooks/`, in the checkout's own git directory and the common one. A
 *   digest taken with the inventory must match one taken after the turn; a
 *   change is named, and a run whose digest was never taken fails. The
 *   shared repository's part is taken once per run record and kept when a
 *   worktree is made again ({@link remadeWorktreeBaseline}): it outlives the tree.
 *
 * What it does not see, stated so nobody counts on it:
 *
 * - **A write inside an ignored folder that was there before the run**
 *   (`node_modules/pkg/added.js`): the folder is one entry, and its content
 *   is not read.
 * - **Anything under the checkout's `.fsdev/`**, where the manager itself
 *   writes the run's question and replies.
 * - **An ignored inventory past {@link MAX_IGNORED_ENTRIES}**: its ignored
 *   files go unchecked; everything else is still checked.
 * - **A file a config `include.path` names that was already there**: the
 *   include line is in the digest, the included file's content is not.
 * - **A ref made without moving HEAD or the run's branch** (a bare
 *   `git branch`): the repository's other refs are shared with every other
 *   task's checkout and never listed, so another task's branch, a `fetch` or
 *   a `gc` never fails it.
 * - **A place with no repository** (kept files alone) has no git to check.
 *
 * The vendor's read-only limit is what stops these.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join, relative } from "node:path";
import { readRunDiff } from "@flow-state-dev/workspace";
import { checkoutGit, pathsOf, workingTreeChanged } from "@flow-state-dev/workspace/internal";

/** How many of the paths a plan run wrote its refusal names. */
const NAMED_PATHS = 5;

/** The most ignored entries an inventory keeps; past it, ignored files go unchecked. */
const MAX_IGNORED_ENTRIES = 5_000;

/** The most files under a `hooks/` directory the settings digest reads; past it, the rest are one entry. */
const MAX_HOOK_FILES = 1_000;

/** The manager's own folder in a checkout: the run's question and replies. */
const MANAGER_FOLDER = ".fsdev/";

/**
 * The checkout's ignored paths, each with what is compared later: `dir` for a
 * folder (one entry for all it holds), else the file's size and modification
 * time. `null` when there are more than {@link MAX_IGNORED_ENTRIES}.
 */
export async function ignoredInventory(cwd: string): Promise<Record<string, string> | null> {
  const listed = pathsOf(await checkoutGit(cwd, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])).filter(
    (path) => !path.startsWith(MANAGER_FOLDER),
  );
  if (listed.length > MAX_IGNORED_ENTRIES) return null;
  const entries = await Promise.all(
    listed.map(async (path): Promise<[string, string]> => {
      if (path.endsWith("/")) return [path, "dir"];
      const stat = await lstat(join(cwd, path), { bigint: true }).catch(() => undefined);
      return [path, stat === undefined ? "gone" : `${stat.size}:${stat.mtimeNs}`];
    }),
  );
  return Object.fromEntries(entries);
}

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/**
 * The config keys the host writes to the repository a run's checkout shares,
 * while other tasks run: left out of the settings digest, so a concurrent
 * write of the host's never fails a plan run. Each names its writer; any key
 * not here, an unknown one included, is in the digest. None names a program,
 * and each is matched whole, as `config --list` prints it (section and name
 * lowercased, a subsection as written): `branch.<name>.mergeoptions`, say,
 * which the host's own merge would apply, is in the digest.
 */
const HOST_WRITTEN_KEYS: readonly RegExp[] = [
  // `branch.<name>.remote` / `.merge`: workspace's `localWorkspaceHost` sets another task's branch upstream (`branch --set-upstream-to`).
  /^branch\..+\.(remote|merge)$/,
  // `preview.branch`: workspace's `buildPreview` lists the branches a preview build keeps.
  /^preview\.branch$/,
  // `rerere.enabled` / `rerere.autoupdate`: workspace's `buildPreview` turns rerere on for its merges.
  /^rerere\.(enabled|autoupdate)$/,
];

/** One settings file's digest: a config file by its entries ({@link HOST_WRITTEN_KEYS} aside), any other by its bytes. */
async function settingsFile(cwd: string, path: string, config: boolean): Promise<string> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat === undefined) return "absent";
  if (stat.isSymbolicLink()) return `link:${await readlink(path)}`;
  if (config) {
    const listed = await checkoutGit(cwd, ["config", "--file", path, "-z", "--list"]).catch(() => undefined);
    if (listed !== undefined) {
      // `-z --list`: `<key>\n<value>` per entry.
      const ours = (entry: string) => HOST_WRITTEN_KEYS.some((key) => key.test(entry.split("\n")[0]!));
      return sha(listed.split("\0").filter((entry) => !ours(entry)).join("\0"));
    }
  }
  return sha(await readFile(path));
}

/** Every file under `dir`, by its path from `root`: its bytes and mode, a link's target. At most {@link MAX_HOOK_FILES}. */
async function hookFiles(dir: string, root: string, into: Record<string, string>): Promise<void> {
  const names = await readdir(dir).catch(() => undefined);
  if (names === undefined) return;
  for (const name of names.sort()) {
    const path = join(dir, name);
    const key = relative(root, path);
    if (Object.keys(into).length >= MAX_HOOK_FILES) {
      into[`${relative(root, dir)}/…`] = "more";
      return;
    }
    const stat = await lstat(path).catch(() => undefined);
    if (stat === undefined) continue;
    if (stat.isSymbolicLink()) into[key] = `link:${await readlink(path)}`;
    else if (stat.isDirectory()) await hookFiles(path, root, into);
    else into[key] = `${stat.mode}:${sha(await readFile(path))}`;
  }
}

/**
 * A digest of the git settings a checkout's repository runs programs from, by
 * file (see the header), or `null` for a directory git doesn't track.
 */
export async function gitSettingsDigest(cwd: string): Promise<Record<string, string> | null> {
  const dir = (flag: string) => checkoutGit(cwd, ["rev-parse", "--path-format=absolute", flag]).then((out) => out.trim(), () => undefined);
  const [own, common] = await Promise.all([dir("--git-dir"), dir("--git-common-dir")]);
  if (own === undefined || common === undefined) return null;
  const digest: Record<string, string> = {};
  for (const gitDir of [...new Set([common, own])]) {
    for (const [name, config] of [["config", true], ["config.worktree", true], ["info/exclude", false], ["info/attributes", false]] as const) {
      digest[relative(common, join(gitDir, name)) || name] = await settingsFile(cwd, join(gitDir, name), config);
    }
    await hookFiles(join(gitDir, "hooks"), common, digest);
  }
  return digest;
}

/** A {@link gitSettingsDigest} key under a worktree's own git directory (`worktrees/<name>/…`), which goes with the worktree. */
const WORKTREE_OWN = /^worktrees\//;

/** A plan run's baseline: its checkout's {@link ignoredInventory} and its repository's {@link gitSettingsDigest}. */
export interface PlanBaseline {
  readonly ignored: Readonly<Record<string, string>> | null;
  readonly settings: Readonly<Record<string, string>> | null;
}

/**
 * The baseline for a worktree made again under a record that has one: the
 * new tree's ignored files and its own git directory's settings, beside the
 * recorded settings of the shared repository (its `config`, `info/` and
 * `hooks/`), which outlive any worktree, so a write an earlier attempt made
 * there is never taken in. A recorded digest that never was is still none.
 */
export function remadeWorktreeBaseline(recorded: PlanBaseline, now: PlanBaseline): PlanBaseline {
  if (recorded.settings === null || now.settings === null) return { ignored: now.ignored, settings: recorded.settings };
  const part = (settings: Readonly<Record<string, string>>, own: boolean) => Object.entries(settings).filter(([key]) => WORKTREE_OWN.test(key) === own);
  return { ignored: now.ignored, settings: Object.fromEntries([...part(recorded.settings, false), ...part(now.settings, true)]) };
}

/** Names at most {@link NAMED_PATHS} of `paths`, and how many more. */
function named(paths: readonly string[], total = paths.length): string {
  const shown = paths.slice(0, NAMED_PATHS);
  const more = total - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** The keys of `after` added to, gone from or changed against `before`. */
const differing = (before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => before[key] !== after[key]);

/**
 * What a plan run wrote, in words, or `undefined` when it wrote nothing the
 * check can see. `ignoredAtStart` and `settingsAtStart` are the attempt's
 * {@link ignoredInventory} (`null` when over its cap) and
 * {@link gitSettingsDigest}, taken when its checkout was provisioned.
 */
export async function planRunWrote(
  run: { readonly workspacePath: string; readonly branch: string; readonly baseCommit: string | null | undefined },
  ignoredAtStart: Readonly<Record<string, string>> | null,
  settingsAtStart: Readonly<Record<string, string>> | null,
): Promise<string | undefined> {
  const cwd = run.workspacePath;
  const base = run.baseCommit;
  if (base == null) {
    // No cut to compare with: only a place git doesn't track passes.
    return (await gitSettingsDigest(cwd)) === null ? undefined : "has no recorded cut to check its worktree against";
  }
  const diff = await readRunDiff(cwd, "HEAD", base, { uncommitted: true, exactBase: true });
  if (!diff.verified) return "its worktree couldn't be read against the commit it was cut at";
  if (diff.fileCount > 0) return `wrote ${named(diff.files.map((file) => file.path), diff.fileCount)} in its worktree`;
  const own = `refs/heads/${run.branch}`;
  const head = await checkoutGit(cwd, ["symbolic-ref", "--quiet", "HEAD"]).then((out) => out.trim(), () => null);
  if (head !== own) return head === null ? "detached its checkout's HEAD" : `switched its checkout to ${head}`;
  const at = await checkoutGit(cwd, ["rev-parse", "--verify", "--quiet", `${own}^{commit}`]).then((out) => out.trim(), () => null);
  if (at !== base) return `moved ${own}${at === null ? "" : ` to ${at.slice(0, 12)}`}`;
  // The files match the cut and HEAD is on it, so an index that differs from HEAD holds a staged blob.
  if (await workingTreeChanged(cwd)) return "staged changes in its index that its worktree doesn't show";
  if (ignoredAtStart !== null) {
    const now = await ignoredInventory(cwd);
    if (now !== null) {
      const added = Object.keys(now).filter((path) => !Object.hasOwn(ignoredAtStart, path));
      if (added.length > 0) return `wrote ${named(added)}, which git ignores, in its worktree`;
      const changed = Object.keys(ignoredAtStart).filter((path) => now[path] !== ignoredAtStart[path]);
      if (changed.length > 0) return `changed ${named(changed)}, which git ignores, in its worktree`;
    }
  }
  if (settingsAtStart === null) return "started with its repository's git settings unrecorded, so what it changed there can't be told";
  const settingsNow = await gitSettingsDigest(cwd);
  if (settingsNow === null) return "left a checkout git can no longer read";
  const changed = differing(settingsAtStart, settingsNow);
  if (changed.length > 0) return `changed its repository's git settings (${named(changed)})`;
  return undefined;
}
