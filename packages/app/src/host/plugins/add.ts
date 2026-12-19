// FIX-3173 (epic FIX-3166).
/**
 * `add`: a plugin from an archive file or a git remote, enabled by the hash of
 * exactly the tree the person allowed.
 *
 * In order, and nothing later runs when an earlier step refuses:
 *
 * 1. **The source's shape.** A path ending `.fsd-plugin` is an archive (a pack). A staged
 *    tree ({@link StagedPlugin}, the app's Apply and Turn on) names the hash it must
 *    hash to. Anything
 *    else is a git remote, judged by `checkRemoteShape` and then admitted only as
 *    `https` or `ssh`: a leading `-`, a `<name>::` helper, `file://`, a bare path and
 *    `http` are refused as strings, before any process starts.
 * 2. **Trust.** Into the folder scope only when the folder is trusted; the user
 *    scope needs none. `enablePlugin` refuses an untrusted folder too, at write time.
 * 3. **Fetch** into a temp folder: the archive extracted confined (regular files
 *    and folders only, no `..`, at most 20 MB and 2,000 files), a shallow clone
 *    whose objects are capped at 20 MB while they arrive and whose tree is sized
 *    before it is checked out, or a staged tree copied; then `.git` and
 *    `node_modules` are dropped, as `pack` never ships them.
 * 4. **Inspect** the tree: no link, the limits, `plugin.json` reads and its host
 *    range holds, and a `kit/` carries its built `kit/bundle.mjs`. A `plugin.json`
 *    that names `workingRoot` paths is added to the folder scope only, each path on
 *    the gate's allow-list, and the named files of the working root are read and
 *    hashed with the tree (`readPluginTree`, the gate's own read).
 * 5. **Show** the tree, the working-root files, and the hash (and the hash it replaces) to `allow`.
 * 6. **On allow**, stage exactly the listed files, swap them in for `<scope>/plugins/<name>/` and record
 *    the hash, with where the tree came from; the copy it replaces is deleted only then, and put back
 *    if any of those steps fails.
 *
 * `add` never builds or runs the plugin's code: it shows and enables bytes.
 */
import { constants, existsSync } from "node:fs";
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { extract, list } from "tar";
import { DATA_DIR, PLUGIN_KIT_DIR, PLUGIN_MANIFEST, PLUGIN_MAX_BYTES, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { readPluginTree } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { HOST_REMOTE_PASS, NO_HOST_CONFIG, checkRemoteShape, readCredentialHelpers, remoteCallConfig, withoutCredential } from "@flow-state-dev/workspace/internal";
import { resolveScopes } from "../../scopes";
import { enablePlugin, readEnables, resolveTrust } from "../../trust";
import { PLUGIN_BUNDLE, checkPluginManifest, readPluginManifest, type PluginManifest } from "./manifest";
import { PLUGIN_PACK_EXTENSION } from "../../admin/contract";
import { NOT_PACKED, pluginFiles, refuseControls } from "./pack";

/** The most files a plugin may hold; its bytes are capped by `PLUGIN_MAX_BYTES`. */
const MAX_PLUGIN_FILES = 2000;
/** The longest a clone may take. */
const CLONE_TIMEOUT_MS = 120_000;

/**
 * A tree already on this machine, staged by the app's Apply or the folder of an installed plugin
 * Turn on re-enables: `add` copies it, and installs it only while the copy hashes to `hash`.
 * Never a path a request names: the host chooses `folder`.
 */
export interface StagedPlugin {
  readonly folder: string;
  /** The hash the tree was shown with: a copy that hashes to anything else is refused. */
  readonly hash: string;
  /** Where the tree came from, recorded with its enable; absent records none. */
  readonly source?: string;
}

/** A source `add` fetches from: an archive file, or an admitted git remote. */
export type PluginSource = { readonly kind: "archive"; readonly file: string } | { readonly kind: "git"; readonly url: string; readonly scheme: "https" | "ssh" };

/** What `add` shows before it enables anything. */
export interface PluginShown {
  readonly name: string;
  readonly version: string;
  /** Every file in the tree, as the walk lists it. */
  readonly files: readonly string[];
  /** The working-root files its `plugin.json` names, by path from the working root: read and hashed with the tree, never copied. */
  readonly workingRootFiles: readonly string[];
  /** The hash of the tree and the working-root files: what is enabled. */
  readonly hash: string;
  /** Where it would land. */
  readonly path: string;
  /** The hash of the plugin by this name already there, which it replaces. */
  readonly replaces?: string;
}

/** Where `add` writes, and who allows it. */
export interface AddPluginOptions {
  /** The folder the app is opened on; its `.flow-state/` is the folder scope. */
  readonly workingRoot: string;
  /** `"folder"` (default): the working root's `.flow-state/`, which must be trusted. `"user"`: the host user's own. */
  readonly scope?: "folder" | "user";
  /**
   * Whether the host serves one person (`"single"`) or many (`"multi"`). Named by
   * every caller: on `"multi"` the user scope is refused, since no person's own
   * folder is read yet.
   */
  readonly principals: "single" | "multi";
  /** Shown the tree and its hash; `true` enables that tree. */
  readonly allow: (shown: PluginShown) => boolean | Promise<boolean>;
}

/**
 * Add the plugin at `source` (an archive file, or an `https` or `ssh` git
 * remote) to a scope, once `allow` says yes to the tree it shows.
 *
 * @throws Error when the user scope is asked for on a server for many people,
 *   the source's shape is refused, the folder scope is not trusted, the fetch
 *   fails, or the tree breaks a rule (each named).
 */
export async function addPlugin(source: string | StagedPlugin, options: AddPluginOptions): Promise<{ added: false } | { added: true; name: string; hash: string; path: string }> {
  const scope = options.scope ?? "folder";
  // A server for many reads no person's own folder yet: a plugin added there would fill nothing.
  if (scope === "user" && options.principals === "multi") {
    throw new Error("Adding to your own folder is not yet on shared servers: this server reads no person's own folder, so the plugin would fill nothing. Add it to the folder everyone shares, with --scope folder.");
  }
  const from = typeof source === "string" ? sourceOf(source) : undefined;
  const label = typeof source === "string" ? source : "The staged tree";
  const scopePath = resolveScopes({ workingRoot: options.workingRoot }).find((entry) => entry.scope === scope)!.path;
  const trust = await resolveTrust(options.workingRoot, []);
  if (scope === "folder" && !trust.trusted) {
    throw new Error(`${scopePath} is not trusted, so no plugin is added to it. Run \`init\` to trust the folder, then add again.`);
  }
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-add-"));
  try {
    const tree = join(work, "tree");
    let recorded: string | undefined;
    if (from === undefined) {
      const staged = source as StagedPlugin;
      // A copy, so what is hashed below is what is installed, whatever happens to the staged folder meanwhile.
      await cp(staged.folder, tree, { recursive: true, verbatimSymlinks: true });
      for (const name of NOT_PACKED) await rm(join(tree, name), { recursive: true, force: true });
      recorded = staged.source;
    } else {
      recorded = await fetchPluginTree(from, work, tree);
    }
    const { files, workingRootFiles, hash, manifest } = await inspectPluginTree(tree, label, { workingRoot: scope === "folder" ? options.workingRoot : undefined });
    if (from === undefined && hash !== (source as StagedPlugin).hash) {
      throw new Error(`The staged tree changed since its preview: it hashes to ${hash} now, not ${(source as StagedPlugin).hash}. Preview it again.`);
    }
    const path = join(scopePath, PLUGINS_DIR, manifest.name);
    const enabled = (await readEnables(scopePath))[manifest.name];
    const shown: PluginShown = { name: manifest.name, version: manifest.version, files, workingRootFiles, hash, path, ...(enabled ? { replaces: enabled.hash } : {}) };
    if (!(await options.allow(shown))) return { added: false };
    // FIX-3237: the new tree is staged, swapped in by rename, and enabled before the old copy is deleted;
    // a failure at any step puts the old copy back, so the plugin that was there keeps working.
    // Staged in the scope's data/, on the same file system as plugins/ so each rename is atomic. The walk
    // (`fillFromFiles`) passes over data/ as the scope's own layout and treats every folder in plugins/ as a
    // plugin, and a name starting with "." can never be an app's data folder, so nothing reads the staging.
    await mkdir(join(scopePath, DATA_DIR), { recursive: true });
    const staging = await mkdtemp(join(scopePath, DATA_DIR, ".plugin-add-"));
    const staged = join(staging, "new");
    const aside = join(staging, "old");
    let movedAside = false;
    let swapped = false;
    let keepAside = false;
    try {
      // Exactly the files listed: what is installed is what was shown and hashed, whatever the listing skipped.
      for (const file of files) {
        await mkdir(dirname(join(staged, file)), { recursive: true });
        await copyFile(join(tree, file), join(staged, file), constants.COPYFILE_EXCL);
      }
      await mkdir(dirname(path), { recursive: true });
      if (existsSync(path)) {
        await rename(path, aside);
        movedAside = true;
      }
      await rename(staged, path);
      swapped = true;
      // The last step that can fail: its record write is atomic, so when it throws the old enable is still the record.
      await enablePlugin({ workingRoot: options.workingRoot, trust }, scope, manifest.name, shown.hash, recorded);
    } catch (error) {
      try {
        if (swapped) await rm(path, { recursive: true, force: true });
        if (movedAside) await rename(aside, path);
      } catch {
        // Putting the old copy back failed too: it stays where it was moved aside, and the first error is the one reported.
        keepAside = true;
        throw new Error(`${(error as Error).message} The plugin that was there could not be put back; its files are kept at ${aside}.`, { cause: error });
      }
      throw error;
    } finally {
      if (!keepAside) await rm(staging, { recursive: true, force: true });
    }
    return { added: true, name: manifest.name, hash: shown.hash, path };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Fetch `from` into `tree` (made here; `work` is a folder of the caller's the clone runs in) and
 * drop what pack never ships, so the files shown, counted, hashed and installed are one set.
 * Resolves with where the tree came from, as an enable records it: the archive's file name, or
 * the remote without its credential.
 *
 * @throws Error naming what broke a rule: an entry that isn't a file or folder, one outside the
 *   tree, past the limits, or a remote that doesn't answer.
 */
export async function fetchPluginTree(from: PluginSource, work: string, tree: string): Promise<string> {
  if (from.kind === "archive") await extractArchive(from.file, tree);
  else await clone(from.url, from.scheme, work, tree);
  for (const name of NOT_PACKED) await rm(join(tree, name), { recursive: true, force: true });
  return from.kind === "archive" ? basename(from.file) : withoutCredential(from.url);
}

/**
 * The tree at `tree` as `add` shows it: one listing, and one pass over it, each file's size
 * checked before it is read, then read once for the hash, so a file past the cap is never read
 * and the hash is of exactly the files installed; `plugin.json` read and its host range held; a
 * `kit/` carrying its bundle. `label` names the tree in each refusal.
 *
 * The hash is the gate's (`readPluginTree`): with `workingRoot` in `plugin.json`, it covers the
 * named files of `at.workingRoot` too, under the same cap, each path on the gate's allow-list.
 *
 * @param at.workingRoot The folder whose `.flow-state/` the plugin is for; `undefined` for the
 *   user scope, which refuses a plugin that names working-root paths.
 * @throws Error naming the rule the tree breaks.
 */
export async function inspectPluginTree(
  tree: string,
  label: string,
  at: { readonly workingRoot: string | undefined },
): Promise<{ files: readonly string[]; workingRootFiles: readonly string[]; hash: string; manifest: PluginManifest }> {
  const files = await pluginFiles(tree);
  if (files.length > MAX_PLUGIN_FILES) throw tooManyFiles(label, files.length);
  let read;
  try {
    read = await readPluginTree(tree, {
      files,
      ...(at.workingRoot === undefined ? {} : { workingRoot: at.workingRoot }),
      cap: { maxBytes: PLUGIN_MAX_BYTES, tooLarge: () => tooLarge(label) },
    });
  } catch (error) {
    throw new Error(`${label}: ${(error as Error).message}`, { cause: error });
  }
  const { hash, workingRootFiles } = read;
  refuseControls(workingRootFiles, at.workingRoot ?? tree);
  // Checked from the parse the hash was read with; a plugin.json that doesn't parse is read again only to name why.
  const manifest = read.manifest === undefined ? readPluginManifest(tree) : checkPluginManifest(read.manifest, join(tree, PLUGIN_MANIFEST));
  if (files.some((file) => file.startsWith(`${PLUGIN_KIT_DIR}/`)) && !files.includes(PLUGIN_BUNDLE)) {
    throw new Error(`${label} has a kit/ with no ${PLUGIN_BUNDLE}. add never builds a plugin: its author packs it, which builds the bundle.`);
  }
  return { files, workingRootFiles, hash, manifest };
}

/**
 * Refuse `files` of `tree` past a plugin's file count or bytes, by their sizes alone: nothing is
 * read, so a tree past the limits is refused before it is copied or built. `label` names it.
 *
 * @throws Error naming the limit the tree passes.
 */
export async function checkPluginLimits(tree: string, files: readonly string[], label: string): Promise<void> {
  if (files.length > MAX_PLUGIN_FILES) throw tooManyFiles(label, files.length);
  let bytes = 0;
  for (const file of files) {
    bytes += (await lstat(join(tree, file))).size;
    if (bytes > PLUGIN_MAX_BYTES) throw tooLarge(label);
  }
}

function tooManyFiles(label: string, count: number): Error {
  return new Error(`${label} holds ${count} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
}

function tooLarge(label: string): Error {
  return new Error(`${label} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`);
}

/** A source by its shape alone: an archive file, or a remote git may be handed. @throws Error for any other. */
function sourceOf(source: string): PluginSource {
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(source);
  if (source.endsWith(PLUGIN_PACK_EXTENSION)) {
    if (hasScheme || source.startsWith("-")) {
      throw new Error(`"${source}": an archive is added from a file. Download it, then add the file, or add the plugin from its git remote.`);
    }
    return { kind: "archive", file: resolve(source) };
  }
  const remote = admittedRemote(source);
  if ("refused" in remote) throw new Error(remote.refused);
  return { kind: "git", ...remote };
}

/**
 * Whether `add` admits `remote` as a git source: a shape `checkRemoteShape`
 * passes, over `https` or `ssh`, never a local repository. `share` prints a
 * remote as an `add` command only when this admits it.
 */
export function admittedRemote(remote: string): { url: string; scheme: "https" | "ssh" } | { refused: string } {
  const judged = checkRemoteShape(remote);
  if ("reason" in judged) return { refused: judged.message };
  if (judged.scheme === "file") return { refused: `"${remote}": a plugin is added from an https or ssh git remote, or an archive file, not a local repository.` };
  return { url: judged.url, scheme: judged.scheme };
}

/** Extract the archive at `file` into `tree`, once every entry is a regular file or folder inside it, within the limits. */
async function extractArchive(file: string, tree: string): Promise<void> {
  const problems: string[] = [];
  let bytes = 0;
  let count = 0;
  try {
    await list({
      file,
      onEntry: (entry) => {
        const path = entry.path.replace(/^\.\//, "");
        if (entry.type !== "File" && entry.type !== "Directory") problems.push(`${entry.path} is a ${entry.type}; a plugin holds files and folders only.`);
        else if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").includes("..")) problems.push(`${entry.path} points outside the plugin.`);
        if (entry.type === "File") count++;
        bytes += entry.size ?? 0;
      },
    });
  } catch (error) {
    throw new Error(`${file} is not a ${PLUGIN_PACK_EXTENSION} archive: ${(error as Error).message}`);
  }
  if (count > MAX_PLUGIN_FILES) problems.push(`${file} holds ${count} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
  if (bytes > PLUGIN_MAX_BYTES) problems.push(`${file} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  await mkdir(tree);
  await extract({ file, cwd: tree, strict: true, preservePaths: false, filter: (_path, entry) => "type" in entry && (entry.type === "File" || entry.type === "Directory") });
}

/** How often a clone's received bytes are measured while they arrive. */
const CLONE_POLL_MS = 50;

/**
 * A shallow clone of `url` into `tree` (its `.git` is dropped with the rest of `NOT_PACKED`): git as an argv,
 * the remote after `--`, under the settings every host remote call runs with
 * (no hooks, no askpass, only `scheme`), no submodules, and none of the host
 * user's system or global git config: only their credential helpers, read
 * outside any repository (`readCredentialHelpers`), are replayed.
 *
 * Capped at `maxBytes` : the objects are received with no checkout, measured while they
 * arrive, and the clone is stopped once they pass the cap; then the tree's files are sized from
 * the received listing, and checked out only when they fit the cap and the file limit, so no tree
 * past the cap is ever written. Exported for its test, which clones over `file`.
 *
 * @throws Error naming the remote: past the cap, past the file limit, or git's own failure.
 */
export async function clone(url: string, scheme: string, work: string, tree: string, maxBytes: number = PLUGIN_MAX_BYTES): Promise<void> {
  const megabytes = `${Math.round((maxBytes / 1024 / 1024) * 100) / 100} MB`;
  const tooLarge = () => new Error(`${url} holds more than ${megabytes}; a plugin holds at most that.`);
  // None of the host user's git config is read for a remote someone else chose: no global header
  // is sent to it, and no filter its .gitattributes names runs. Their credential helpers are replayed.
  const env = { ...NO_HOST_CONFIG, GIT_ALLOW_PROTOCOL: scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" };
  const stop = new AbortController();
  let over = false;
  let measuring = false;
  const watch = setInterval(() => {
    if (measuring || over) return;
    measuring = true;
    void folderBytes(tree)
      .then((bytes) => {
        if (bytes > maxBytes) {
          over = true;
          stop.abort();
        }
      })
      .finally(() => (measuring = false));
  }, CLONE_POLL_MS);
  try {
    await run(
      "git",
      [...remoteCallConfig(scheme, readCredentialHelpers(work)), "clone", "--quiet", "--no-checkout", "--depth", "1", "--no-recurse-submodules", "--upload-pack=git-upload-pack", "--", url, tree],
      { cwd: work, timeoutMs: CLONE_TIMEOUT_MS, env, pass: HOST_REMOTE_PASS, signal: stop.signal },
    );
  } catch (error) {
    if (over) throw tooLarge();
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`could not fetch ${url}: ${stderr || (error as Error).message}`);
  } finally {
    clearInterval(watch);
  }
  // The last bytes may have landed after the last measure.
  if ((await folderBytes(tree)) > maxBytes) throw tooLarge();
  const local = { cwd: tree, timeoutMs: CLONE_TIMEOUT_MS, env: NO_HOST_CONFIG, maxBuffer: 64 * 1024 * 1024 };
  const noHooks = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
  // Each file's size, from the objects received, before any is written to the tree.
  const listed = (await run("git", [...noHooks, "ls-tree", "-r", "-l", "-z", "HEAD"], local)).stdout.split("\0").filter((line) => line !== "");
  if (listed.length > MAX_PLUGIN_FILES) throw new Error(`${url} holds ${listed.length} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
  const total = listed.reduce((sum, line) => sum + (Number(/^\S+ \S+ \S+ +(\d+)\t/.exec(line)?.[1]) || 0), 0);
  if (total > maxBytes) throw tooLarge();
  await run("git", [...noHooks, "checkout", "--quiet", "--force", "HEAD", "--", "."], local);
}

/** The bytes of every file under `dir`; `0` for a folder not there yet. */
async function folderBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(path);
    else if (entry.isFile()) total += await stat(path).then((s) => s.size, () => 0);
  }
  return total;
}
