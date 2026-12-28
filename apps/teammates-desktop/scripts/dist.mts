#!/usr/bin/env node
/**
 * Package the desktop app for this OS and architecture, in `release/`:
 *
 *     pnpm --filter @flow-state-dev/teammates-desktop dist [--dir] [--control NAME] [--reuse-bundle]
 *
 * 1. Bundle the main process and preload (`build.mjs`, with the goal's `--control` if given).
 * 2. Stage `build/bundle/teammates`: Teammates deployed from this checkout's lockfile (`pnpm deploy
 *    --prod`, from the packages as built: `pnpm turbo run build --filter=@flow-state-dev/teammates`
 *    first), so its versions and integrity hashes are the lockfile's and only the install scripts
 *    `allowBuilds` names run; each workspace package given its `publishConfig`, as packing does;
 *    the coding agents' own binaries left out; and refused if any package's version isn't the
 *    lockfile's. Its native SQLite is built for this Node, which must be the pinned Node's major.
 * 3. Stage `build/bundle/node`: the pinned Node release for this OS and architecture, checked
 *    against its pinned sha256 (`packaging.mts`).
 * 4. Package with electron-builder: this OS's target from the per-OS table (a DMG on macOS, the
 *    unpacked app on Linux; `--dir` for the unpacked app anywhere), both staged folders in its
 *    resources, ad-hoc signed.
 *
 * `--reuse-bundle` skips 2 and 3 (a control build reuses the app's staging); delete `build/bundle`
 * when Teammates changes, or it packages the old one. CI always stages afresh. Prints, and writes to
 * `release/app.json`, the path of the packaged app's executable.
 */
// FIX-3156 slice 3; Windows and Linux installers are FIX-3228.
import { execFileSync } from "node:child_process";
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { platformDecisions } from "../src/platform.ts";
import { applyPublishConfig, builderConfig, carriesNothingAtRunTime, checkNodeArchive, lockedPackages, NODE_RELEASE, nodeArchiveName, pruneAgentBinaries, stagedPackages, unlockedPackages } from "./packaging.mts";

const { values } = parseArgs({ options: { dir: { type: "boolean" }, control: { type: "string" }, "reuse-bundle": { type: "boolean" } } });
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");
const bundle = join(root, "build", "bundle");
const cache = join(root, "build", "cache");
const { platform, arch } = process;
const decisions = platformDecisions(platform);
const target = values.dir ? "dir" : decisions.packageTarget;
if (target === undefined) throw new Error(`The desktop app isn't packaged for ${platform} yet (FIX-3228).`);
const step = (text: string) => console.log(`\n▸ ${text}`);

step("Bundling the main process and preload");
execFileSync(process.execPath, [join(root, "scripts", "build.mjs"), ...(values.control === undefined ? [] : ["--control", values.control])], { stdio: "inherit" });

if (!values["reuse-bundle"]) {
  if (process.versions.modules !== NODE_RELEASE.modules) {
    throw new Error(`Package on Node ${NODE_RELEASE.version.split(".")[0]} (ABI ${NODE_RELEASE.modules}), the Node the app carries: Teammates' native SQLite is built for the Node that installs it. This is ${process.version}.`);
  }
  rmSync(bundle, { recursive: true, force: true });
  mkdirSync(bundle, { recursive: true });

  step("Installing Teammates from the lockfile");
  const teammates = join(bundle, "teammates");
  // better-sqlite3 has no prebuilt binary for every Node; its install script (the one allowBuilds
  // runs) builds it with node-gyp, which pnpm doesn't carry: the copy npm ships with this Node does.
  const gyp = join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "node_modules", "node-gyp", "bin", "node-gyp.js");
  if (!existsSync(gyp)) throw new Error(`No node-gyp beside this Node (${gyp}): package on a Node release as nodejs.org ships it.`);
  const shims = mkdtempSync(join(tmpdir(), "teammates-desktop-gyp-"));
  writeFileSync(join(shims, "node-gyp"), `#!/bin/sh\nexec "${process.execPath}" "${gyp}" "$@"\n`, { mode: 0o755 });
  // The side-effects cache would hand back a native build made for whichever Node built it last.
  execFileSync("pnpm", ["--filter", "@flow-state-dev/teammates", "deploy", "--prod", "--config.side-effects-cache=false", teammates], {
    cwd: repo,
    stdio: "inherit",
    env: { ...process.env, PATH: `${shims}${delimiter}${process.env.PATH ?? ""}` },
  });
  rmSync(shims, { recursive: true, force: true });
  applyPublishConfig(teammates);
  console.log(`  left out: ${pruneAgentBinaries(teammates).join(", ") || "no coding agent binaries"}`);
  const workspace = new Set(
    readdirSync(join(repo, "packages"))
      .filter((dir) => existsSync(join(repo, "packages", dir, "package.json")))
      .map((dir) => (JSON.parse(readFileSync(join(repo, "packages", dir, "package.json"), "utf8")) as { name: string }).name),
  );
  const unlocked = unlockedPackages(stagedPackages(teammates), lockedPackages(readFileSync(join(repo, "pnpm-lock.yaml"), "utf8")), workspace);
  if (unlocked.length > 0) throw new Error(`Staged at versions pnpm-lock.yaml doesn't hold: ${unlocked.join(", ")}`);
  // Source maps and type declarations: nothing reads them at run time, and each is a file to sign.
  for (const file of readdirSync(teammates, { recursive: true, encoding: "utf8" })) if (carriesNothingAtRunTime(file)) rmSync(join(teammates, file), { force: true });

  const name = nodeArchiveName(platform, arch);
  step(`Bundling ${name}`);
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, name);
  if (!existsSync(archive)) {
    const url = `https://nodejs.org/dist/${NODE_RELEASE.version}/${name}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    writeFileSync(archive, new Uint8Array(await response.arrayBuffer()));
  }
  checkNodeArchive(readFileSync(archive), platform, arch);
  const unpacked = mkdtempSync(join(tmpdir(), "teammates-desktop-node-"));
  const top = name.replace(/\.tar\.gz$/, "");
  execFileSync("tar", ["-xzf", archive, "-C", unpacked, `${top}/${decisions.bundledNode}`, `${top}/LICENSE`]);
  mkdirSync(dirname(join(bundle, "node", decisions.bundledNode)), { recursive: true });
  cpSync(join(unpacked, top, decisions.bundledNode), join(bundle, "node", decisions.bundledNode));
  cpSync(join(unpacked, top, "LICENSE"), join(bundle, "node", "LICENSE"));
  rmSync(unpacked, { recursive: true, force: true });

  step("Checking the staging: the bundled Node runs the bundled Teammates");
  const command = join(teammates, "bin", "teammates.mjs");
  console.log(`  ${execFileSync(join(bundle, "node", decisions.bundledNode), [command, "--version"], { encoding: "utf8" }).trim()}`);
}

const version = (JSON.parse(readFileSync(join(bundle, "teammates", "package.json"), "utf8")) as { version: string }).version;
step(`Packaging Teammates ${version} for ${platform}-${arch} (${target})`);
rmSync(join(root, "release"), { recursive: true, force: true });
// Signing on macOS opens every file of the app at once, more of them than a process may have open.
// This makes an open that finds no room wait for one. It comes before the import, which keeps `fs.open`.
(createRequire(import.meta.url)("graceful-fs") as { gracefulify(target: typeof fs): void }).gracefulify(fs);
const { build, Platform, Arch } = await import("electron-builder");
await build({ projectDir: root, targets: Platform.current().createTarget([target], Arch[arch as keyof typeof Arch]), config: builderConfig({ version }) });

const release = join(root, "release");
const unpackedDir = readdirSync(release).find((entry) => /^(mac|linux)/.test(entry) && !entry.endsWith(".yml"));
if (unpackedDir === undefined) throw new Error(`electron-builder wrote no unpacked app in ${release}`);
const executable = platform === "darwin" ? join(release, unpackedDir, "Teammates.app", "Contents", "MacOS", "Teammates") : join(release, unpackedDir, "teammates");
if (!existsSync(executable)) throw new Error(`No packaged executable at ${executable}`);
const dmg = readdirSync(release).find((entry) => entry.endsWith(".dmg"));
writeFileSync(join(release, "app.json"), `${JSON.stringify({ executable, ...(dmg === undefined ? {} : { dmg: join(release, dmg) }), control: values.control ?? "" }, null, 2)}\n`);
console.log(`\nPackaged: ${executable}${dmg === undefined ? "" : `\nDMG: ${join(release, dmg)}`}`);
