// FIX-3173 (epic FIX-3166).
/**
 * `add`: a plugin from an archive file or a git remote, enabled by the hash of
 * exactly the tree the person allowed.
 *
 * In order, and nothing later runs when an earlier step refuses:
 *
 * 1. **The source's shape.** A path ending `.fsd-plugin.tgz` is an archive. Anything
 *    else is a git remote, judged by `checkRemoteShape` and then admitted only as
 *    `https` or `ssh`: a leading `-`, a `<name>::` helper, `file://`, a bare path and
 *    `http` are refused as strings, before any process starts.
 * 2. **Trust.** Into the folder scope only when the folder is trusted; the user
 *    scope needs none. `enablePlugin` refuses an untrusted folder too, at write time.
 * 3. **Fetch** into a temp folder: the archive extracted confined (regular files
 *    and folders only, no `..`, at most 20 MB and 2,000 files), or a shallow clone;
 *    then `.git` and `node_modules` are dropped, as `pack` never ships them.
 * 4. **Inspect** the tree: no link, the limits, `plugin.json` reads and its host
 *    range holds, and a `kit/` carries its built `kit/bundle.mjs`.
 * 5. **Show** the tree and its hash (and the hash it replaces) to `allow`.
 * 6. **On allow**, stage exactly the listed files, swap them in for `<scope>/plugins/<name>/` and record
 *    the hash; the copy it replaces is deleted only then, and put back if any of those steps fails.
 *
 * `add` never builds or runs the plugin's code: it shows and enables bytes.
 */
import { constants, existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { extract, list } from "tar";
import { DATA_DIR, PLUGIN_KIT_DIR, PLUGIN_MAX_BYTES, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { hashFiles } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { HOST_REMOTE_PASS, NO_HOST_CONFIG, checkRemoteShape, readCredentialHelpers, remoteCallConfig } from "@flow-state-dev/workspace/internal";
import { resolveScopes } from "../../scopes";
import { enablePlugin, readEnables, resolveTrust } from "../../trust";
import { PLUGIN_BUNDLE, readPluginManifest } from "./manifest";
import { NOT_PACKED, PLUGIN_ARCHIVE_EXTENSION, pluginFiles } from "./pack";

/** The most files a plugin may hold; its bytes are capped by `PLUGIN_MAX_BYTES`. */
const MAX_PLUGIN_FILES = 2000;
/** The longest a clone may take. */
const CLONE_TIMEOUT_MS = 120_000;

/** What `add` shows before it enables anything. */
export interface PluginShown {
  readonly name: string;
  readonly version: string;
  /** Every file in the tree, as the walk lists it. */
  readonly files: readonly string[];
  /** The tree's hash: what is enabled. */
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
export async function addPlugin(source: string, options: AddPluginOptions): Promise<{ added: false } | { added: true; name: string; hash: string; path: string }> {
  const scope = options.scope ?? "folder";
  // A server for many reads no person's own folder yet: a plugin added there would fill nothing.
  if (scope === "user" && options.principals === "multi") {
    throw new Error("Adding to your own folder is not yet on shared servers: this server reads no person's own folder, so the plugin would fill nothing. Add it to the folder everyone shares, with --scope folder.");
  }
  const from = sourceOf(source);
  const scopePath = resolveScopes({ workingRoot: options.workingRoot }).find((entry) => entry.scope === scope)!.path;
  const trust = await resolveTrust(options.workingRoot, []);
  if (scope === "folder" && !trust.trusted) {
    throw new Error(`${scopePath} is not trusted, so no plugin is added to it. Run \`init\` to trust the folder, then add again.`);
  }
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-add-"));
  try {
    const tree = join(work, "tree");
    if (from.kind === "archive") await extractArchive(from.file, tree);
    else await clone(from.url, from.scheme, work, tree);
    // What pack never ships is dropped here, so the files shown, counted, hashed and installed are one set.
    for (const name of NOT_PACKED) await rm(join(tree, name), { recursive: true, force: true });
    // One listing, and one pass over it: each file's size checked before it is read, then read once for the hash,
    // so a file past the cap is never read and the hash is of exactly the files installed.
    const files = await pluginFiles(tree);
    if (files.length > MAX_PLUGIN_FILES) throw new Error(`${source} holds ${files.length} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
    const { hash } = await hashFiles(tree, files, {
      maxBytes: PLUGIN_MAX_BYTES,
      tooLarge: () => new Error(`${source} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`),
    });
    const manifest = readPluginManifest(tree);
    if (files.some((file) => file.startsWith(`${PLUGIN_KIT_DIR}/`)) && !files.includes(PLUGIN_BUNDLE)) {
      throw new Error(`${source} has a kit/ with no ${PLUGIN_BUNDLE}. add never builds a plugin: its author packs it, which builds the bundle.`);
    }
    const path = join(scopePath, PLUGINS_DIR, manifest.name);
    const enabled = (await readEnables(scopePath))[manifest.name];
    const shown: PluginShown = { name: manifest.name, version: manifest.version, files, hash, path, ...(enabled ? { replaces: enabled.hash } : {}) };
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
      await enablePlugin({ workingRoot: options.workingRoot, trust }, scope, manifest.name, shown.hash);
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

/** A source by its shape alone: an archive file, or a remote git may be handed. @throws Error for any other. */
function sourceOf(source: string): { kind: "archive"; file: string } | { kind: "git"; url: string; scheme: "https" | "ssh" } {
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(source);
  if (source.endsWith(PLUGIN_ARCHIVE_EXTENSION)) {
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
    throw new Error(`${file} is not a ${PLUGIN_ARCHIVE_EXTENSION} archive: ${(error as Error).message}`);
  }
  if (count > MAX_PLUGIN_FILES) problems.push(`${file} holds ${count} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
  if (bytes > PLUGIN_MAX_BYTES) problems.push(`${file} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  await mkdir(tree);
  await extract({ file, cwd: tree, strict: true, preservePaths: false, filter: (_path, entry) => "type" in entry && (entry.type === "File" || entry.type === "Directory") });
}

/**
 * A shallow clone of `url` into `tree` (its `.git` is dropped with the rest of `NOT_PACKED`): git as an argv,
 * the remote after `--`, under the settings every host remote call runs with
 * (no hooks, no askpass, only `scheme`), no submodules, and none of the host
 * user's system or global git config: only their credential helpers, read
 * outside any repository (`readCredentialHelpers`), are replayed.
 */
async function clone(url: string, scheme: "https" | "ssh", work: string, tree: string): Promise<void> {
  try {
    await run(
      "git",
      [...remoteCallConfig(scheme, readCredentialHelpers(work)), "clone", "--quiet", "--depth", "1", "--no-recurse-submodules", "--upload-pack=git-upload-pack", "--", url, tree],
      {
        cwd: work,
        timeoutMs: CLONE_TIMEOUT_MS,
        // None of the host user's git config is read for a remote someone else chose: no global header
        // is sent to it, and no filter its .gitattributes names runs. Their credential helpers are replayed.
        env: { ...NO_HOST_CONFIG, GIT_ALLOW_PROTOCOL: scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" },
        pass: HOST_REMOTE_PASS,
      },
    );
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`could not fetch ${url}: ${stderr || (error as Error).message}`);
  }
}
