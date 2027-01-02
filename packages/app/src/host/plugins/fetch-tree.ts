/**
 * Fetching a plugin tree and the checks on it, for `add` and its dependency fetchers: an archive
 * extracted confined, a git remote admitted then cloned shallow under a byte cap, and a tree
 * inspected (files, bytes, hash, `package.json`, a kit's bundle) before anything shows it.
 * A leaf of `add`, so `dependency-fetchers` reads it without importing `add` back.
 */
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, dirname, join } from "node:path";
import { extract, list } from "tar";
import { PLUGIN_KIT_DIR, PLUGIN_MANIFEST, PLUGIN_MAX_BYTES } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { readPluginTree as readGateTree } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { HOST_REMOTE_PASS, NO_HOST_CONFIG, checkRemoteShape, isPublicIp, normalizeHostname, readCredentialHelpers, remoteCallConfig, resolvePublicAddresses, withoutCredential } from "@flow-state-dev/workspace/internal";
import { PLUGIN_BUNDLE, RETIRED_PLUGIN_MANIFEST, checkPluginManifest, readPluginManifest, type PluginManifest } from "./manifest";
import { PLUGIN_PACK_EXTENSION } from "../../admin/contract";
import { NOT_PACKED, pluginFiles, refuseControls } from "./pack";
/** The most files a plugin may hold; its bytes are capped by `PLUGIN_MAX_BYTES`. */
const MAX_PLUGIN_FILES = 2000;
/** The longest a clone may take. */
const CLONE_TIMEOUT_MS = 120_000;
/**
 * Test-only: a registry on loopback (`http://127.0.0.1:<port>`), a test's own server, named in the
 * environment of the process that runs the host: the registry when `add`'s caller names none, and
 * the one loopback address a registry fetch reaches. Never read from a file, a plugin or a request.
 */
const TEST_LOOPBACK_REGISTRY = "FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY";
/** Test-only: the loopback Git host (`127.0.0.1:<port>`) a plugin dependency may be cloned from, named as {@link TEST_LOOPBACK_REGISTRY} is. */
const TEST_LOOPBACK_GIT = "FSD_TEST_ONLY_LOOPBACK_PLUGIN_GIT";

/** A source `add` fetches from: an archive file, or an admitted git remote. */
export type PluginSource = { readonly kind: "archive"; readonly file: string } | { readonly kind: "git"; readonly url: string; readonly scheme: "https" | "ssh" };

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
 * and the hash is of exactly the files installed ({@link readPluginTree}); `package.json` read and
 * its host range held; a `kit/` carrying its bundle. `label` names the tree in each refusal.
 *
 * @param at.workingRoot As {@link readPluginTree} takes it.
 * @throws Error naming the rule the tree breaks.
 */
export async function inspectPluginTree(
  tree: string,
  label: string,
  at: { readonly workingRoot: string | undefined } = { workingRoot: undefined },
): Promise<{ files: readonly string[]; workingRootFiles: readonly string[]; hash: string; manifest: PluginManifest }> {
  const read = await readPluginTree(tree, label, at);
  const { files, workingRootFiles, hash } = read;
  refuseControls(workingRootFiles, at.workingRoot ?? tree);
  // Checked from the parse the hash was read with; a package.json that doesn't parse, or a retired plugin.json beside it, is read again only to name why.
  const manifest = read.manifest === undefined || files.includes(RETIRED_PLUGIN_MANIFEST) ? readPluginManifest(tree) : checkPluginManifest(read.manifest, join(tree, PLUGIN_MANIFEST));
  if (files.some((file) => file.startsWith(`${PLUGIN_KIT_DIR}/`)) && !files.includes(PLUGIN_BUNDLE)) {
    throw new Error(`${label} has a kit/ with no ${PLUGIN_BUNDLE}. add never builds a plugin: its author packs it, which builds the bundle.`);
  }
  return { files, workingRootFiles, hash, manifest };
}

/**
 * A plugin tree's files and their hash, held to the file and byte limits: each file's size checked
 * before it is read, so one past the cap is never read. Nothing in them is judged but the
 * working-root paths the gate reads (`readGateTree`): the hash is the gate's, so with
 * `flowState.workingRoot` it covers the named files of `at.workingRoot` too, under the same cap.
 *
 * @param at.workingRoot The folder whose `.flow-state/` the plugin is for; `undefined` (the default)
 *   for the user scope, which refuses a plugin that names working-root paths.
 * @throws Error naming the limit the tree passes, or the working-root path the gate refuses.
 */
export async function readPluginTree(
  tree: string,
  label: string,
  at: { readonly workingRoot: string | undefined } = { workingRoot: undefined },
): Promise<{ files: readonly string[]; workingRootFiles: readonly string[]; hash: string; manifest: unknown }> {
  const files = await pluginFiles(tree);
  if (files.length > MAX_PLUGIN_FILES) throw tooManyFiles(label, files.length);
  try {
    const read = await readGateTree(tree, {
      files,
      ...(at.workingRoot === undefined ? {} : { workingRoot: at.workingRoot }),
      cap: { maxBytes: PLUGIN_MAX_BYTES, tooLarge: () => tooLarge(label) },
    });
    return { files, workingRootFiles: read.workingRootFiles, hash: read.hash, manifest: read.manifest };
  } catch (error) {
    throw new Error(`${label}: ${errorText(error)}`, { cause: error });
  }
}

/** Copy `from` to `to` (its folders made), refusing a link at `from`'s end: the listing refused links, and this holds while it is copied. */
export async function copyNoFollow(from: string, to: string): Promise<void> {
  const handle = await open(from, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, await handle.readFile());
  } finally {
    await handle.close();
  }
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

/**
 * Git remote `url`, once `add` would admit it and its host is public, on the literal and on every
 * address the name resolves to: with those addresses (the literal, or each one the name resolved
 * to), for a clone to dial and no other. `label` names who wrote it, `from` how, `outcome` what is
 * refused.
 *
 * @throws Error naming `label` and why the remote is refused.
 */
export async function publicGitRemote(url: string, label: string, from: string, outcome: string): Promise<{ url: string; scheme: "https" | "ssh"; addresses: readonly string[] }> {
  const admitted = admittedRemote(url);
  if ("refused" in admitted) throw new Error(`${label}: ${admitted.refused}`);
  if (isTestLoopbackGit(admitted.url)) return { ...admitted, addresses: [new URL(admitted.url).hostname.replace(/^\[|\]$/g, "")] };
  const host = normalizeHostname(new URL(admitted.url).hostname);
  const refused = () => new Error(`${label} ${from}: its Git host "${host}" is not a public host, so ${outcome}`);
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) throw refused();
  if (isIP(host) !== 0) {
    if (!isPublicIp(host)) throw refused();
    return { ...admitted, addresses: [host] };
  }
  try {
    return { ...admitted, addresses: (await resolvePublicAddresses(host)).map(({ address }) => address) };
  } catch (error) {
    if ((error as Error).name === "BlockedUrlError") throw refused();
    throw new Error(`${label}: its Git host "${host}" doesn't resolve: ${errorText(error)}`, { cause: error });
  }
}

/**
 * The test's loopback registry {@link TEST_LOOPBACK_REGISTRY} names, without a trailing `/`; none when unset.
 *
 * @throws Error when it names anything but an http address on a loopback literal: it is never a
 *   way to pick another registry.
 */
export function testLoopbackRegistry(): string | undefined {
  const value = process.env[TEST_LOOPBACK_REGISTRY];
  if (value === undefined || value === "") return undefined;
  const at = URL.canParse(value) ? new URL(value) : undefined;
  if (at === undefined || at.protocol !== "http:" || (at.hostname !== "127.0.0.1" && at.hostname !== "[::1]")) {
    throw new Error(`${TEST_LOOPBACK_REGISTRY} is "${value}", not an http address on 127.0.0.1: it names a test's own loopback registry, and nothing else.`);
  }
  return value.replace(/\/+$/, "");
}

/** Whether Git remote `url` is on the loopback host:port {@link TEST_LOOPBACK_GIT} names, a test's own Git server. */
function isTestLoopbackGit(url: string): boolean {
  const named = process.env[TEST_LOOPBACK_GIT];
  if (named === undefined || named === "" || !URL.canParse(url)) return false;
  const at = new URL(url);
  return (at.hostname === "127.0.0.1" || at.hostname === "[::1]") && at.host === named;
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
export async function extractArchive(file: string, tree: string): Promise<void> {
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
 * outside any repository (`readCredentialHelpers`), are replayed, and with `hostCredentials`
 * false (a dependency's remote, which its plugin's author wrote) not even those, nor any of
 * `HOST_REMOTE_PASS`. A `ref` (a name `readDependency` checked) clones that tag or branch,
 * as `--branch <ref>` before the `--`. `pinned` (a dependency's remote: the addresses its host
 * was checked at) holds git to that host: over `https` it follows no redirect and dials only
 * those addresses (`http.curloptResolve`), never resolving the name again; over `ssh` it connects
 * to the first, checking the host key under the host's own name.
 *
 * Capped at `maxBytes` : the objects are received with no checkout, measured while they
 * arrive, and the clone is stopped once they pass the cap; then the tree's files are sized from
 * the received listing, and checked out only when they fit the cap and the file limit, so no tree
 * past the cap is ever written. The dependency fetchers clone with it too; its test clones over `file`.
 *
 * @throws Error naming the remote: past the cap, past the file limit, or git's own failure.
 */
export async function clone(
  url: string,
  scheme: string,
  work: string,
  tree: string,
  maxBytes: number = PLUGIN_MAX_BYTES,
  { ref, hostCredentials = true, pinned }: { readonly ref?: string; readonly hostCredentials?: boolean; readonly pinned?: readonly string[] } = {},
): Promise<void> {
  const megabytes = `${Math.round((maxBytes / 1024 / 1024) * 100) / 100} MB`;
  const tooLarge = () => new Error(`${url} holds more than ${megabytes}; a plugin holds at most that.`);
  const pin = pinned === undefined ? { config: [], sshCommand: "ssh" } : pinnedTo(url, scheme, pinned);
  // None of the host user's git config is read for a remote someone else chose: no global header
  // is sent to it, and no filter its .gitattributes names runs. Their credential helpers are replayed.
  const env = { ...NO_HOST_CONFIG, GIT_ALLOW_PROTOCOL: scheme, GIT_SSH_COMMAND: pin.sshCommand, GIT_TERMINAL_PROMPT: "0" };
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
      [
        ...remoteCallConfig(scheme, hostCredentials ? readCredentialHelpers(work) : []),
        ...pin.config,
        "clone",
        "--quiet",
        "--no-checkout",
        "--depth",
        "1",
        "--no-recurse-submodules",
        "--upload-pack=git-upload-pack",
        ...(ref === undefined ? [] : ["--branch", ref]),
        "--",
        url,
        tree,
      ],
      // A test's own loopback Git server (TEST_LOOPBACK_GIT) is reached through its certificate, and nothing else of the host's.
      { cwd: work, timeoutMs: CLONE_TIMEOUT_MS, env, ...(hostCredentials ? { pass: HOST_REMOTE_PASS } : isTestLoopbackGit(url) ? { pass: ["GIT_SSL_CAINFO"] } : {}), signal: stop.signal },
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

/**
 * The settings that hold a clone of `url` to the `addresses` its host was checked at: over `https`,
 * no redirect and only those addresses dialled; over `ssh`, a command connecting to the first and
 * checking the host key under the name (and port) the remote gives. A literal host is dialled as it is.
 */
function pinnedTo(url: string, scheme: string, addresses: readonly string[]): { config: string[]; sshCommand: string } {
  const { hostname, port } = new URL(url);
  const host = normalizeHostname(hostname);
  const literal = isIP(host) !== 0;
  if (scheme === "ssh") {
    if (literal) return { config: [], sshCommand: "ssh" };
    // ssh's own known_hosts key for a port other than 22.
    const alias = port === "" || port === "22" ? host : `[${host}]:${port}`;
    return { config: [], sshCommand: `ssh -o ${shellQuoted(`HostName=${addresses[0]}`)} -o ${shellQuoted(`HostKeyAlias=${alias}`)}` };
  }
  const dialled = addresses.map((address) => (isIP(address) === 6 ? `[${address}]` : address)).join(",");
  return { config: ["-c", "http.followRedirects=false", ...(literal ? [] : ["-c", `http.curloptResolve=${host}:${port === "" ? "443" : port}:${dialled}`])], sshCommand: "ssh" };
}

/** `value` as one word of a POSIX shell command: git runs `GIT_SSH_COMMAND` through the shell. */
function shellQuoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The bytes of every file under `dir`; `0` for a folder not there yet. */
export async function folderBytes(dir: string): Promise<number> {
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
