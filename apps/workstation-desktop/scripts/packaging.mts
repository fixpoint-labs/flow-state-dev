/**
 * What packaging needs to know, apart from doing it (`dist.mts`): the Node release the app carries,
 * pinned by version and sha256 per OS and architecture, and electron-builder's configuration.
 */
// FIX-3156 slice 3; Windows and Linux installers are FIX-3228.
import { createHash } from "node:crypto";
import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { PLUGIN_PACK_EXTENSION } from "@flow-state-dev/app/host";
import type { Configuration } from "electron-builder";

/** A pinned Node release: its version, its ABI (`process.versions.modules`), and each archive's sha256 by `<os>-<arch>`. */
export interface NodeRelease {
  readonly version: string;
  readonly modules: string;
  readonly sha256: Readonly<Record<string, string>>;
}

/**
 * The Node the app carries: Workstation's native SQLite is built for this ABI when it is installed,
 * so packaging runs on the same major. The sums are nodejs.org's SHASUMS256.txt for the release.
 */
export const NODE_RELEASE: NodeRelease = {
  version: "v24.23.0",
  modules: "137",
  sha256: {
    "darwin-arm64": "fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6",
    "darwin-x64": "fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666",
    "linux-arm64": "bf65da170e4379961830989f2ae8e56cc537797ff836568da955ea66a267a7fd",
    "linux-x64": "87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a",
  },
};

/** The release archive's file name for `os` and `arch`, as nodejs.org names it. */
export const nodeArchiveName = (os: string, arch: string, release: NodeRelease = NODE_RELEASE) => `node-${release.version}-${os}-${arch}.tar.gz`;

/** @throws Error unless `bytes` are the pinned archive for `os`-`arch`. */
export function checkNodeArchive(bytes: Uint8Array, os: string, arch: string, release: NodeRelease = NODE_RELEASE): void {
  const pinned = release.sha256[`${os}-${arch}`];
  if (pinned === undefined) throw new Error(`There is no pinned Node for ${os}-${arch}.`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== pinned) throw new Error(`${nodeArchiveName(os, arch, release)} doesn't match the pinned sha256 (${sha}, not ${pinned}).`);
}

/**
 * The `dist` arguments the desktop goal packages with: the unpacked app, and a control's build.
 * Only a control build reuses the staging (`staged`: `build/bundle` holds it), made afresh for the
 * app earlier in the same run; the app itself is always staged afresh, so a check never passes on
 * a stale Workstation.
 */
export function goalDistArgs(at: { readonly control: string; readonly staged: boolean }): string[] {
  if (at.control === "") return ["--dir"];
  return ["--dir", "--control", at.control, ...(at.staged ? ["--reuse-bundle"] : [])];
}

/**
 * Whether staging leaves `file` out, by its path in the staged Workstation: a source map, a type
 * declaration, or a dependency's TypeScript source, which Node refuses to run from `node_modules`.
 * Nothing in the app reads one at run time, and every file is one more for the macOS signing pass
 * to open.
 */
export const carriesNothingAtRunTime = (file: string) =>
  file.endsWith(".map") || /\.d\.[mc]?ts$/.test(file) || (/\.[mc]?tsx?$/.test(file) && file.split(/[\\/]/).includes("node_modules"));

/**
 * Whether staging leaves out the installed package `name`, and with it whatever only that package
 * needs:
 * - a coding agent's own binary: Codex's and Claude Code's per-platform optional packages (about
 *   400 MB each). An agent that isn't installed says so on the harness pill.
 * - `vitest`, which some packages take as an optional peer for their `testing` exports. An install
 *   from npm has none; `pnpm deploy` copies this checkout's, with the browsers it simulates.
 */
export const isLeftOut = (name: string) => name === "vitest" || /^@openai\/codex-(darwin|linux|win32)-/.test(name) || /^@anthropic-ai\/claude-agent-sdk-(darwin|linux|win32)-/.test(name);

/**
 * electron-builder's configuration. The app's own code and pages go in the app; Workstation and the
 * Node it runs on go in its resources, staged in `build/bundle` (no coding agent binaries: an agent
 * that isn't installed says so on the harness pill). The pack's extension is a document type.
 */
export function builderConfig(options: { readonly version?: string } = {}) {
  return {
    appId: "com.fixpointlabs.workstation",
    productName: "Workstation",
    ...(options.version === undefined ? {} : { extraMetadata: { version: options.version } }),
    directories: { output: "release", buildResources: "build" },
    files: ["dist/**", "pages/**", "package.json"],
    // One entry: electron-builder drops a `node_modules` at the root of an entry's `from`, so
    // `workstation/node_modules` sits a level below it.
    extraResources: [{ from: "build/bundle", to: "." }],
    npmRebuild: false,
    fileAssociations: [{ ext: PLUGIN_PACK_EXTENSION.slice(1), name: "Workstation plugin", description: "A Workstation plugin pack", role: "Viewer", rank: "Owner" }],
    mac: {
      category: "public.app-category.productivity",
      minimumSystemVersion: "12.0",
      // Ad-hoc: no Developer ID, so no notarization, and no hardened runtime, which only
      // notarization asks for. The app opens after the first-open steps in its README.
      identity: "-",
      hardenedRuntime: false,
      notarize: false,
    },
    dmg: { artifactName: "Workstation-${version}-${arch}.${ext}" },
    linux: { executableName: "workstation" },
  } satisfies Configuration;
}

/** A package staged on disk: its name and version, from its own package.json. */
export interface StagedPackage {
  readonly name: string;
  readonly version: string;
}

/** Every `name@version` in a pnpm lockfile's `packages:` section (its `snapshots:` are the same packages, resolved). */
export function lockedPackages(lockText: string): Set<string> {
  const locked = new Set<string>();
  let inPackages = false;
  for (const line of lockText.split("\n")) {
    if (/^\S/.test(line)) inPackages = line.startsWith("packages:");
    if (!inPackages) continue;
    const key = /^ {2}'?((?:@[^/\s']+\/)?[^@\s'(]+)@([^\s'(:]+)/.exec(line);
    if (key !== null) locked.add(`${key[1]}@${key[2]}`);
  }
  return locked;
}

/**
 * Every package installed under `root`'s `node_modules`, read from the folders themselves: npm's
 * nested layout and pnpm's `.pnpm` store alike. A link is the folder it points to, read once there.
 */
export function stagedPackages(root: string): StagedPackage[] {
  const found: StagedPackage[] = [];
  const atPackage = (dir: string) => {
    const file = join(dir, "package.json");
    if (!existsSync(file)) return;
    const { name, version } = JSON.parse(readFileSync(file, "utf8")) as { name?: string; version?: string };
    if (name !== undefined && version !== undefined) found.push({ name, version });
    if (existsSync(join(dir, "node_modules"))) inModules(join(dir, "node_modules"));
  };
  const inModules = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.name === ".pnpm") {
        for (const stored of readdirSync(path, { withFileTypes: true })) if (stored.isDirectory() && stored.name !== "node_modules") inModules(join(path, stored.name, "node_modules"));
      } else if (entry.isDirectory() && entry.name.startsWith("@")) {
        for (const scoped of readdirSync(path, { withFileTypes: true })) if (scoped.isDirectory()) atPackage(join(path, scoped.name));
      } else if (entry.isDirectory() && !entry.name.startsWith(".")) atPackage(path);
    }
  };
  if (existsSync(join(root, "node_modules"))) inModules(join(root, "node_modules"));
  return found;
}

/** The staged packages at a version `locked` doesn't hold, as `name@version`; `workspace` packages are this repository's own. */
export function unlockedPackages(staged: readonly StagedPackage[], locked: ReadonlySet<string>, workspace: ReadonlySet<string>): string[] {
  return [...new Set(staged.filter(({ name, version }) => !workspace.has(name) && !locked.has(`${name}@${version}`)).map(({ name, version }) => `${name}@${version}`))];
}

/**
 * Every file and link under `dir`. A link is listed, never followed, so nothing outside `dir` is:
 * Node's own recursive `readdirSync` follows them.
 */
function entriesUnder(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? entriesUnder(join(dir, entry.name)) : [entry]));
}

/** Remove every file under `root` that {@link carriesNothingAtRunTime}; of a link, the link itself. */
export function pruneFiles(root: string): void {
  for (const { parentPath, name } of entriesUnder(root)) {
    const file = join(parentPath, name);
    if (carriesNothingAtRunTime(relative(root, file))) unlinkSync(file);
  }
}

/**
 * Remove the packages staging leaves out ({@link isLeftOut}, by the name a package depends on them
 * by) from the pnpm tree under `root`: every link to one, then each package in the store that
 * nothing left in the app leads to. Answers the names left out.
 */
export function prunePackages(root: string): string[] {
  const modules = join(realpathSync(root), "node_modules");
  const store = join(modules, ".pnpm");
  const links = entriesUnder(modules)
    .filter((entry) => entry.isSymbolicLink())
    .map(({ parentPath, name }) => ({ path: join(parentPath, name), name: basename(parentPath).startsWith("@") ? `${basename(parentPath)}/${name}` : name }));
  /** The store folder `path` is in, or undefined outside the store. */
  const folderOf = (path: string) => (path.startsWith(store + sep) ? path.slice(store.length + 1).split(sep, 1)[0] : undefined);
  const leftOut = links.filter(({ name }) => isLeftOut(name));
  for (const { path } of leftOut) unlinkSync(path);

  const linked = new Map<string | undefined, string[]>();
  for (const { path } of links) {
    if (!existsSync(path)) continue;
    const target = folderOf(realpathSync(path));
    if (target !== undefined) linked.set(folderOf(path), [...(linked.get(folderOf(path)) ?? []), target]);
  }
  // From the app's own links. The store's `node_modules` links every package, so it keeps none.
  const kept = new Set<string>();
  const keep = (from: string | undefined) => {
    for (const folder of linked.get(from) ?? []) {
      if (kept.has(folder)) continue;
      kept.add(folder);
      keep(folder);
    }
  };
  keep(undefined);
  for (const entry of readdirSync(store, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== "node_modules" && !kept.has(entry.name)) rmSync(join(store, entry.name), { recursive: true, force: true });
  }
  for (const { path } of links) if (folderOf(path) === "node_modules" && !existsSync(path)) rmSync(path, { force: true });
  return [...new Set(leftOut.map(({ name }) => name))].sort();
}

/**
 * Give the root package and each workspace package staged under `root` its `publishConfig`
 * fields, as packing does: `pnpm deploy` copies a workspace package with its development
 * `exports`. Answers how many it changed.
 */
export function applyPublishConfig(root: string): number {
  const dirs = [root];
  const store = join(root, "node_modules", ".pnpm");
  if (existsSync(store)) {
    for (const entry of readdirSync(store)) {
      if (!entry.startsWith("@flow-state-dev+")) continue;
      const scope = join(store, entry, "node_modules", "@flow-state-dev");
      if (!existsSync(scope)) continue;
      for (const name of readdirSync(scope)) if (!lstatSync(join(scope, name)).isSymbolicLink()) dirs.push(join(scope, name));
    }
  }
  let changed = 0;
  for (const dir of dirs) {
    const file = join(dir, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> & { publishConfig?: Record<string, unknown> };
    if (manifest.publishConfig === undefined) continue;
    const { access: _access, registry: _registry, tag: _tag, provenance: _provenance, ...fields } = manifest.publishConfig;
    writeFileSync(file, `${JSON.stringify({ ...manifest, ...fields }, null, 2)}\n`);
    changed++;
  }
  return changed;
}
