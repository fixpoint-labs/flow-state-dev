#!/usr/bin/env node
/**
 * Build Teammates for macOS: a DMG for this Mac's architecture, in `release/`.
 *
 *     node scripts/dist.mjs [--stage-only]
 *
 * 1. Bundle the main process and preload (`build.mjs`).
 * 2. Install Teammates into `build/bundle/teammates` from this checkout's packed packages
 *    (`packages/teammates/scripts/pack-install.mjs`), exactly as npm installs it, its native SQLite
 *    build compiled for the Node running this script.
 * 3. Put that same Node release, for this OS and architecture, in `build/bundle/node`, checked
 *    against nodejs.org's SHASUMS256.txt. The app runs Teammates on it, so the native module matches.
 * 4. Package with electron-builder: `Teammates.app` with both in its Resources, `.teammates-kit` as
 *    a document type, in a DMG to drag into Applications. With `CSC_LINK` set it is signed with that
 *    Developer ID, and notarized when the `APPLE_*` variables are set too; without, it is ad-hoc signed
 *    and opens after the first-open steps in the README.
 *
 * The app is large because it carries the coding agents Teammates drives (Claude Code and Codex
 * ship as native binaries, about 400 MB each), so a fresh Mac needs nothing else installed.
 *
 * Because of 2 and 3 the build's architecture is this Mac's: CI builds on an Apple silicon runner
 * and an Intel one. `--stage-only` stops after 3, on any OS, to check the bundle.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");
const bundle = join(root, "build", "bundle");
const cache = join(root, "build", "cache");
const stageOnly = process.argv.includes("--stage-only");
const arch = process.arch;
const platform = process.platform;
const step = (text) => console.log(`\n▸ ${text}`);

if (!stageOnly && platform !== "darwin") {
  console.error("A Mac app is built on a Mac (the DMG needs hdiutil). Use --stage-only to check the bundle elsewhere.");
  process.exit(2);
}
if (!["arm64", "x64"].includes(arch)) {
  console.error(`No Node release for ${arch}.`);
  process.exit(2);
}

step("Bundling the main process and preload");
execFileSync(process.execPath, [join(root, "scripts", "build.mjs")], { stdio: "inherit" });

step("Installing Teammates from this checkout's packed packages");
rmSync(bundle, { recursive: true, force: true });
mkdirSync(bundle, { recursive: true });
const teammates = join(bundle, "teammates");
execFileSync(process.execPath, [join(repo, "packages", "teammates", "scripts", "pack-install.mjs"), teammates, ...(process.env.TEAMMATES_SKIP_BUILD === "1" ? ["--skip-build"] : [])], { stdio: "inherit" });
rmSync(join(teammates, "tarballs"), { recursive: true, force: true });
// Source maps only help a debugger attached to the app's Node; the app never runs one.
for (const file of readdirSync(teammates, { recursive: true })) if (file.endsWith(".map")) rmSync(join(teammates, file));
const version = JSON.parse(readFileSync(join(teammates, "node_modules", "@flow-state-dev", "teammates", "package.json"), "utf8")).version;

step(`Bundling Node ${process.version} (${platform}-${arch})`);
const name = `node-${process.version}-${platform}-${arch}`;
const tarball = join(cache, `${name}.tar.gz`);
mkdirSync(cache, { recursive: true });
const base = `https://nodejs.org/dist/${process.version}`;
const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
const expected = sums.split("\n").find((line) => line.endsWith(`  ${name}.tar.gz`))?.split(/\s+/)[0];
if (expected === undefined) throw new Error(`nodejs.org lists no ${name}.tar.gz`);
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
if (!existsSync(tarball) || sha(tarball) !== expected) {
  const response = await fetch(`${base}/${name}.tar.gz`);
  if (!response.ok) throw new Error(`${base}/${name}.tar.gz: ${response.status}`);
  writeFileSync(tarball, Buffer.from(await response.arrayBuffer()));
}
if (sha(tarball) !== expected) throw new Error(`${name}.tar.gz doesn't match nodejs.org's SHASUMS256.txt`);
const unpacked = mkdtempSync(join(tmpdir(), "teammates-node-"));
execFileSync("tar", ["-xzf", tarball, "-C", unpacked, `${name}/bin/node`, `${name}/LICENSE`]);
mkdirSync(join(bundle, "node", "bin"), { recursive: true });
cpSync(join(unpacked, name, "bin", "node"), join(bundle, "node", "bin", "node"));
cpSync(join(unpacked, name, "LICENSE"), join(bundle, "node", "LICENSE"));
rmSync(unpacked, { recursive: true, force: true });

step("Checking the bundle: the bundled Node runs the bundled teammates");
const printed = execFileSync(join(bundle, "node", "bin", "node"), [join(teammates, "node_modules", "@flow-state-dev", "teammates", "bin", "teammates.mjs"), "--version"], { encoding: "utf8" }).trim();
console.log(`  ${printed}`);
if (stageOnly) {
  console.log(`\nStaged in ${bundle}`);
  process.exit(0);
}

step(`Packaging Teammates ${version} for ${arch}`);
const signing = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const notarizing = signing && Boolean((process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) || (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER));
if (!signing) console.log("  No CSC_LINK: ad-hoc signed. The README says how to open it the first time.");
else if (!notarizing) console.log("  Signed with the Developer ID; not notarized (no APPLE_* credentials).");
const { build, Platform, Arch } = await import("electron-builder");
await build({
  projectDir: root,
  targets: Platform.MAC.createTarget(["dmg"], Arch[arch]),
  config: {
    appId: "com.fixpointlabs.teammates",
    productName: "Teammates",
    copyright: "Fixpoint Labs",
    extraMetadata: { version },
    directories: { output: "release", buildResources: "build" },
    files: ["dist/**", "pages/**", "package.json"],
    // One entry, not one per folder: electron-builder always drops a `node_modules` at the root of
    // an entry's `from`, so `teammates/node_modules` must sit a level below it.
    extraResources: [{ from: "build/bundle", to: "." }],
    npmRebuild: false,
    fileAssociations: [{ ext: "teammates-kit", name: "Teammates Kit", description: "A Teammates kit", role: "Viewer", rank: "Owner" }],
    mac: {
      category: "public.app-category.productivity",
      icon: "build/icon.png",
      minimumSystemVersion: "12.0",
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: "build/entitlements.mac.plist",
      entitlementsInherit: "build/entitlements.mac.plist",
      ...(signing ? {} : { identity: "-" }),
      notarize: notarizing,
    },
    dmg: {
      title: "Teammates ${version}",
      // LZFSE: the bundled coding agents are most of the app, and it packs them smaller than zlib.
      format: "ULFO",
      artifactName: "Teammates-${version}-${arch}.${ext}",
      window: { width: 540, height: 380 },
      contents: [
        { x: 140, y: 190 },
        { x: 400, y: 190, type: "link", path: "/Applications" },
      ],
    },
  },
});
console.log(`\nBuilt: ${join(root, "release")}`);
