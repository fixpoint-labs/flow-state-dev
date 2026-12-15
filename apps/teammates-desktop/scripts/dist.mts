#!/usr/bin/env node
/**
 * Package the desktop app for this OS and architecture, in `release/`:
 *
 *     pnpm --filter @flow-state-dev/teammates-desktop dist [--dir] [--control NAME] [--reuse-bundle]
 *
 * 1. Bundle the main process and preload (`build.mjs`, with the goal's `--control` if given).
 * 2. Stage `build/bundle/teammates`: Teammates packed from this checkout (`pack-install.mjs`, from
 *    the packages as built: `pnpm turbo run build --filter=@flow-state-dev/teammates` first) and
 *    installed from those tarballs as npm installs it, its native SQLite built for this Node, which
 *    must be the pinned Node's major (same ABI). The coding agents' own binaries are left out.
 * 3. Stage `build/bundle/node`: the pinned Node release for this OS and architecture, checked
 *    against its pinned sha256 (`packaging.mts`).
 * 4. Package with electron-builder: this OS's target from the per-OS table (a DMG on macOS, the
 *    unpacked app on Linux; `--dir` for the unpacked app anywhere), both staged folders in its
 *    resources, ad-hoc signed.
 *
 * `--reuse-bundle` skips 2 and 3 (a control build reuses the app's staging). Prints, and writes to
 * `release/app.json`, the path of the packaged app's executable.
 */
// FIX-3156 slice 3; Windows and Linux installers are FIX-3228.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { platformDecisions } from "../src/platform.ts";
import { builderConfig, checkNodeArchive, isAgentBinary, NODE_RELEASE, nodeArchiveName } from "./packaging.mts";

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

  step("Installing Teammates from this checkout's packed packages");
  const packed = mkdtempSync(join(tmpdir(), "teammates-desktop-packed-"));
  execFileSync(process.execPath, [join(repo, "packages", "teammates", "scripts", "pack-install.mjs"), packed, "--skip-build"], { stdio: "inherit" });
  const teammates = join(bundle, "teammates");
  mkdirSync(teammates);
  writeFileSync(join(teammates, "package.json"), `${JSON.stringify({ private: true }, null, 2)}\n`);
  const tarballs = readdirSync(join(packed, "tarballs")).map((file) => join(packed, "tarballs", file));
  execFileSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error", ...tarballs], { cwd: teammates, stdio: "inherit" });
  rmSync(packed, { recursive: true, force: true });
  // The coding agents' own binaries come as their SDKs' optional packages; the app carries none.
  for (const scope of readdirSync(join(teammates, "node_modules")).filter((entry) => entry.startsWith("@"))) {
    for (const entry of readdirSync(join(teammates, "node_modules", scope))) if (isAgentBinary(`${scope}/${entry}`)) rmSync(join(teammates, "node_modules", scope, entry), { recursive: true, force: true });
  }
  // Source maps only help a debugger attached to the server; the app never attaches one.
  for (const file of readdirSync(teammates, { recursive: true, encoding: "utf8" })) if (file.endsWith(".map")) rmSync(join(teammates, file));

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
  const command = join(teammates, "node_modules", "@flow-state-dev", "teammates", "bin", "teammates.mjs");
  console.log(`  ${execFileSync(join(bundle, "node", decisions.bundledNode), [command, "--version"], { encoding: "utf8" }).trim()}`);
}

const version = (JSON.parse(readFileSync(join(bundle, "teammates", "node_modules", "@flow-state-dev", "teammates", "package.json"), "utf8")) as { version: string }).version;
step(`Packaging Teammates ${version} for ${platform}-${arch} (${target})`);
rmSync(join(root, "release"), { recursive: true, force: true });
const { build, Platform, Arch } = await import("electron-builder");
await build({ projectDir: root, targets: Platform.current().createTarget([target], Arch[arch as keyof typeof Arch]), config: builderConfig({ version }) as never });

const release = join(root, "release");
const unpackedDir = readdirSync(release).find((entry) => /^(mac|linux)/.test(entry) && !entry.endsWith(".yml"));
if (unpackedDir === undefined) throw new Error(`electron-builder wrote no unpacked app in ${release}`);
const executable = platform === "darwin" ? join(release, unpackedDir, "Teammates.app", "Contents", "MacOS", "Teammates") : join(release, unpackedDir, "teammates");
if (!existsSync(executable)) throw new Error(`No packaged executable at ${executable}`);
const dmg = readdirSync(release).find((entry) => entry.endsWith(".dmg"));
writeFileSync(join(release, "app.json"), `${JSON.stringify({ executable, ...(dmg === undefined ? {} : { dmg: join(release, dmg) }), control: values.control ?? "" }, null, 2)}\n`);
console.log(`\nPackaged: ${executable}${dmg === undefined ? "" : `\nDMG: ${join(release, dmg)}`}`);
