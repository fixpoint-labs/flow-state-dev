// FIX-2878.
/**
 * The check after a plan run: a run on a plan harness (a harness value whose
 * own level is `read-only`) is fed `read-only`, and its vendor holds it there.
 * This is detection behind that limit, for a vendor whose limit failed. The
 * manager runs it after every harness turn of such a run, one that threw
 * included, and after a talk turn on its kept checkout, before a held tool
 * call can suspend it for an approval, before a steer loops into another turn
 * that could undo a write, and before it reads a question or any done check:
 * a plan run that wrote fails its attempt, naming what it wrote, and is never
 * held with the write in place. The git directories it reads are bound to the
 * ones the baseline recorded (path, device and inode), so a checkout repointed
 * at a clean copy is named, not read as clean. A checkout made again takes
 * the new directories' identity (a clone made again elsewhere is the same
 * repository) and keeps the recorded shared settings. A config over 4 MB, or
 * more hooks than the check reads, can't be vouched for: the check fails closed.
 *
 * It reads the run's own checkout and its repository's git settings,
 * deterministically. A baseline it needs and doesn't have is a failure, never
 * a pass, as an unreadable checkout is:
 *
 * - **Files git sees.** Any file that differs from the commit the run's
 *   branch was cut at (the run record's, never read off the checkout),
 *   committed or not, untracked included, by content and by mode (a file made
 *   executable is a change, where git keeps an executable bit): named. A run with no recorded cut, in a
 *   directory git tracks, fails.
 * - **Refs the checkout owns.** Its HEAD, which must still name the run's
 *   branch, and that branch, which must still be at the commit it was cut at:
 *   a commit, a reset or a switch to a branch of the run's own is named.
 * - **The index.** A blob staged that HEAD's tree doesn't hold, though the
 *   file's bytes were put back: named.
 * - **Files git ignores** (`.env`, a build folder). An inventory taken when
 *   the checkout was made, after the host's setup ran (the manager keeps it
 *   on the run record), is compared with one taken after the turn: a new
 *   ignored path, one gone, or a top-level ignored file whose content or mode
 *   changed is named (its bytes are hashed, through the same bounded
 *   regular-file read as a settings file, in path order up to a budget for
 *   the whole inventory; a file past it is known by its size and time). The inventory lists an ignored folder as one entry
 *   (`ls-files --directory`) and never reads inside it, so it costs one git
 *   listing and a read of each top-level ignored file.
 * - **The repository's git settings**: `config` and `config.worktree` (every
 *   entry but the keys the host itself writes there while other tasks run,
 *   {@link HOST_WRITTEN_KEYS}), `info/exclude`, `info/attributes` and every file under
 *   `hooks/`, in the checkout's own git directory and the common one. A
 *   digest taken with the inventory must match one taken after the turn; a
 *   change is named, and a run whose digest was never taken fails. The
 *   shared repository's part is taken once per run record and kept when a
 *   worktree is made again ({@link remadeWorktreeBaseline}): it outlives the tree.
 *   Every settings path is looked at before it is opened, and opened only as
 *   a regular file (non-blocking, checked on the open handle): a link is
 *   digested by its text and the regular file it resolves to, and a FIFO,
 *   socket, device or folder by its kind, never read. The git directories are
 *   found from `.git` and `commondir` without running git, and this check runs
 *   before every check that runs git, so a swapped settings file is named
 *   before git could open it.
 *
 * What it does not see, stated so nobody counts on it:
 *
 * - **Any write inside an ignored folder that was there before the run**
 *   (`node_modules/pkg/added.js`, a changed file in `dist/`): the folder is
 *   one entry, and nothing inside it is read, so a write there that leaves
 *   the folder's own entry as it was is not caught.
 * - **A same-size write that puts the time back, on an ignored file past the
 *   inventory's hashing budget** (64 MB across its files, in path order, or
 *   any file over 256 MB): such a file is known by its size and time alone.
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
import { constants } from "node:fs";
import { lstat, mkdtemp, open, readdir, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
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
/** The most bytes one inventory hashes across its ignored files; the rest are known by size and time. */
const IGNORED_HASH_BUDGET = 64 * 1024 * 1024;

/**
 * The checkout's ignored paths, each with what is compared later: `dir` for a
 * folder (one entry for all it holds; what is inside it is not read), else a
 * file read as {@link settingsFile} reads a settings file (its content and
 * mode, a link by its text and target, a special file by its kind), in path
 * order until {@link IGNORED_HASH_BUDGET} is spent. A regular file past the
 * budget, or one too large to hash at all, is its `size:<bytes>:<mtimeNs>`:
 * compared like any entry, so it fails a run only when it is new or changed,
 * and a same-size write that puts its time back is not seen. `null` when there
 * are more than {@link MAX_IGNORED_ENTRIES}.
 */
export async function ignoredInventory(cwd: string): Promise<Record<string, string> | null> {
  const listed = pathsOf(await checkoutGit(cwd, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])).filter(
    (path) => !path.startsWith(MANAGER_FOLDER),
  );
  if (listed.length > MAX_IGNORED_ENTRIES) return null;
  // One at a time, in path order: each file is opened and read, and a checkout may list thousands.
  const entries: Record<string, string> = {};
  let budget = IGNORED_HASH_BUDGET;
  for (const path of [...listed].sort()) {
    if (path.endsWith("/")) {
      entries[path] = "dir";
      continue;
    }
    const full = join(cwd, path);
    const stat = await lstat(full, { bigint: true }).catch(() => undefined);
    if (stat?.isFile() === true && (budget === 0 || stat.size > BigInt(Math.min(budget, MAX_HASHED_BYTES)))) {
      // Past the budget it is spent: the rest are known by size and time.
      budget = 0;
      entries[path] = `size:${stat.size}:${stat.mtimeNs}`;
      continue;
    }
    if (stat?.isFile() === true) budget -= Number(stat.size);
    entries[path] = await settingsFile(full, false);
  }
  return entries;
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

/** What a path that isn't a regular file is: recorded by its kind, never opened for reading. */
function kindOf(stat: { isDirectory(): boolean; isFIFO(): boolean; isSocket(): boolean; isCharacterDevice(): boolean; isBlockDevice(): boolean; isSymbolicLink(): boolean }): string {
  if (stat.isDirectory()) return "directory";
  if (stat.isFIFO()) return "fifo";
  if (stat.isSocket()) return "socket";
  if (stat.isCharacterDevice()) return "character-device";
  if (stat.isBlockDevice()) return "block-device";
  if (stat.isSymbolicLink()) return "link";
  return "other";
}

/** The most bytes of one settings file read whole; a larger one is hashed as it streams, through the same handle. */
const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;

/** The most bytes one settings file is hashed over; past it, it is `too-large`, and the check fails closed. */
const MAX_HASHED_BYTES = 256 * 1024 * 1024;

/** A settings file hashed as it streamed: too large to keep, never too large to read. */
type Hashed = { hashed: string; mode: number };

/**
 * A settings path's content, opened only as a regular file: non-blocking (a
 * FIFO swapped in is never waited on), and checked on the open handle, so a
 * swap between a look at the path and the open is seen. `follow` opens what a
 * link points at; without it a link is refused at the open. Anything else
 * answers its kind.
 */
async function regularContent(path: string, follow: boolean): Promise<{ bytes: Buffer; mode: number } | Hashed | { kind: string }> {
  const flags = constants.O_RDONLY | constants.O_NONBLOCK | (follow ? 0 : constants.O_NOFOLLOW);
  const handle = await open(path, flags).catch((error: NodeJS.ErrnoException) => error.code ?? "unopenable");
  if (typeof handle === "string") return { kind: handle === "ENOENT" ? "absent" : handle === "ELOOP" ? "link" : `unopenable:${handle}` };
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { kind: kindOf(stat) };
    if (stat.size > MAX_HASHED_BYTES) return { kind: `too-large:${stat.size}` };
    if (stat.size <= MAX_SETTINGS_BYTES) return { bytes: await handle.readFile(), mode: stat.mode };
    // Bounded: at most MAX_HASHED_BYTES, whatever the file grows to while it is read.
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    for (let read = 0; read <= MAX_HASHED_BYTES; ) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, read);
      if (bytesRead === 0) return { hashed: hash.digest("hex"), mode: stat.mode };
      hash.update(chunk.subarray(0, bytesRead));
      read += bytesRead;
    }
    return { kind: `too-large:${stat.size}` };
  } finally {
    await handle.close();
  }
}

/** A regular file's digest: a config file by its entries ({@link HOST_WRITTEN_KEYS} aside), read from a copy git parses; any other by its bytes and mode. */
async function contentDigest(content: { bytes: Buffer; mode: number } | Hashed, config: boolean): Promise<string> {
  // A config this large is no repository's own; hashed whole, the host's exempt keys would read as a change: closed.
  if ("hashed" in content) return config ? "too-large:config" : `${content.mode}:${content.hashed}`;
  if (config) {
    const scratch = await mkdtemp(join(tmpdir(), "hm-plan-config-"));
    try {
      const copy = join(scratch, "config");
      await writeFile(copy, content.bytes);
      // Run in the scratch folder, as `scratchDiff` is: in the checkout, git would open its config too.
      const listed = await checkoutGit(scratch, ["config", "--file", copy, "-z", "--list"]).catch(() => undefined);
      if (listed !== undefined) {
        // `-z --list`: `<key>\n<value>` per entry.
        const ours = (entry: string) => HOST_WRITTEN_KEYS.some((key) => key.test(entry.split("\n")[0]!));
        return sha(listed.split("\0").filter((entry) => !ours(entry)).join("\0"));
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  return `${content.mode}:${sha(content.bytes)}`;
}

/**
 * One settings path's digest, never blocking on it: a regular file by its
 * content; a link by its text and the digest of the regular file it resolves
 * to (else that target's kind); a FIFO, socket, device or folder by its kind.
 */
async function settingsFile(path: string, config: boolean): Promise<string> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat === undefined) return "absent";
  if (stat.isSymbolicLink()) {
    const target = await regularContent(path, true);
    return `link:${await readlink(path).catch(() => "")}:${"kind" in target ? target.kind : await contentDigest(target, config)}`;
  }
  const content = await regularContent(path, false);
  return "kind" in content ? content.kind : contentDigest(content, config);
}

/** Every file under `dir`, by its path from `root`, as {@link settingsFile} reads it. At most {@link MAX_HOOK_FILES}. */
async function hookFiles(dir: string, root: string, into: Record<string, string>): Promise<void> {
  const names = await readdir(dir).catch(() => undefined);
  if (names === undefined) return;
  for (const name of names.sort()) {
    const path = join(dir, name);
    const key = relative(root, path);
    if (Object.keys(into).length >= MAX_HOOK_FILES) {
      // The rest go unread, so the check can't vouch for them: closed, not a constant that would pass a change.
      into[`${relative(root, dir)}/…`] = "too-large:hooks";
      return;
    }
    const stat = await lstat(path).catch(() => undefined);
    if (stat === undefined) continue;
    if (stat.isDirectory()) await hookFiles(path, root, into);
    else into[key] = await settingsFile(path, false);
  }
}

/**
 * A digest of the git settings a checkout's repository runs programs from, by
 * file (see the header), or `null` for a directory git doesn't track.
 */
export async function gitSettingsDigest(cwd: string): Promise<Record<string, string> | null> {
  const dirs = await gitDirsOf(cwd);
  if (dirs === undefined) return null;
  const { own, common } = dirs;
  // Which directories these are, so a checkout repointed at a copy (`.git`, `commondir`) is seen, not read as clean.
  const id = async (dir: string) => {
    const stat = await lstat(dir).catch(() => undefined);
    return stat === undefined ? `${dir}:absent` : `${dir}:${stat.dev}:${stat.ino}`;
  };
  const digest: Record<string, string> = { [COMMON_DIR_KEY]: await id(common), ...(own === common ? {} : { [OWN_DIR_KEY]: await id(own) }) };
  for (const gitDir of [...new Set([common, own])]) {
    for (const [name, config] of [["config", true], ["config.worktree", true], ["info/exclude", false], ["info/attributes", false]] as const) {
      digest[relative(common, join(gitDir, name)) || name] = await settingsFile(join(gitDir, name), config);
    }
    await hookFiles(join(gitDir, "hooks"), common, digest);
  }
  return digest;
}

/**
 * The checkout's own git directory and the common one, read from `.git` and
 * `commondir` as git finds them, without running git, which would open a
 * settings file the run may have swapped for a FIFO. `undefined` when `cwd`
 * holds no `.git` (a place git doesn't track).
 */
async function gitDirsOf(cwd: string): Promise<{ own: string; common: string } | undefined> {
  const dotGit = join(cwd, ".git");
  const stat = await lstat(dotGit).catch(() => undefined);
  if (stat === undefined) return undefined;
  if (stat.isDirectory()) return { own: dotGit, common: dotGit };
  const pointer = await regularContent(dotGit, false);
  const named = !("bytes" in pointer) ? undefined : /^gitdir: (.+)$/m.exec(pointer.bytes.toString("utf8"))?.[1]?.trim();
  if (named === undefined) return { own: dotGit, common: dotGit };
  const own = resolve(cwd, named);
  const commondir = await regularContent(join(own, "commondir"), false);
  const common = !("bytes" in commondir) ? own : resolve(own, commondir.bytes.toString("utf8").trim());
  return { own, common };
}

/** A {@link gitSettingsDigest} key under a worktree's own git directory (`worktrees/<name>/…`), which goes with the worktree. */
const WORKTREE_OWN = /^worktrees\//;

/** The {@link gitSettingsDigest} keys naming the common git directory and the checkout's own: its path, device and inode. */
const COMMON_DIR_KEY = "@common-dir";
const OWN_DIR_KEY = "worktrees/@own-dir";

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
  // The new tree's own entries and both directories' identities are the remade checkout's (a clone made again, or on
  // another host, is the same repository at another path or inode); the shared config, info files and hooks stay recorded.
  const fresh = (key: string) => WORKTREE_OWN.test(key) || key === COMMON_DIR_KEY;
  const part = (settings: Readonly<Record<string, string>>, own: boolean) => Object.entries(settings).filter(([key]) => fresh(key) === own);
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
  // The git settings first, read without git: every check after this runs git, which would read a
  // config or exclude file the run may have swapped for a FIFO or pointed elsewhere.
  if (settingsAtStart === null) return "started with its repository's git settings unrecorded, so what it changed there can't be told";
  const settingsNow = await gitSettingsDigest(cwd);
  if (settingsNow === null) return "left a checkout git can no longer read";
  const changedSettings = differing(settingsAtStart, settingsNow);
  if (changedSettings.includes(COMMON_DIR_KEY) || changedSettings.includes(OWN_DIR_KEY)) {
    return "repointed its checkout at another git directory (its `.git` or `commondir`)";
  }
  if (changedSettings.length > 0) return `changed its repository's git settings (${named(changedSettings)})`;
  // A settings file too large to hash can't be told unchanged: closed, not passed.
  const unhashed = Object.keys(settingsNow).filter((key) => settingsNow[key]!.includes("too-large:"));
  if (unhashed.length > 0) return `has git settings too large to check (${named(unhashed)})`;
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
  return undefined;
}
