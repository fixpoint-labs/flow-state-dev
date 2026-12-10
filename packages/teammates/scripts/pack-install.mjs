#!/usr/bin/env node
/**
 * Install Teammates from this checkout the way npm installs it from the registry: pack
 * `@flow-state-dev/teammates` and every workspace package it needs at run time (`pnpm pack`, so
 * each one's `publishConfig` applies), then `npm install` the tarballs into a folder outside the
 * workspace. Packing and installing are the packed-install check's own (`packAll`, `npmInstall`).
 *
 *     node packages/teammates/scripts/pack-install.mjs <dest> [--skip-build]
 *
 * `<dest>` ends up holding `node_modules/` with `.bin/teammates`, as a person's
 * `npm install @flow-state-dev/teammates` would, and the tarballs under `<dest>/tarballs/`. The
 * install check, the Docker image and the Mac app's bundle are built from it, so what they run is
 * what npm users run. Builds the packages first (turbo) unless `--skip-build`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { npmInstall, packAll } from "../../../scripts/packed-install/run.mjs";

const PACKAGE = "@flow-state-dev/teammates";
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const args = process.argv.slice(2);
const dest = args.find((a) => !a.startsWith("--"));
if (dest === undefined) {
  console.error("usage: node packages/teammates/scripts/pack-install.mjs <dest> [--skip-build]");
  process.exit(2);
}
const out = resolve(dest);

/** Every package under `packages/`, by name. */
const manifests = new Map(
  readdirSync(join(repoRoot, "packages"))
    .filter((dir) => existsSync(join(repoRoot, "packages", dir, "package.json")))
    .map((dir) => JSON.parse(readFileSync(join(repoRoot, "packages", dir, "package.json"), "utf8")))
    .map((pkg) => [pkg.name, pkg]),
);

/** `name` and the workspace packages it needs at run time: `dependencies` and `peerDependencies`, followed. */
function closure(name, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  const pkg = manifests.get(name);
  for (const [dep, range] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    if (String(range).startsWith("workspace:") && manifests.has(dep)) closure(dep, seen);
  }
  return seen;
}

const needed = closure(PACKAGE);
if (!args.includes("--skip-build")) {
  execFileSync("pnpm", ["exec", "turbo", "run", "build", `--filter=${PACKAGE}...`, "--output-logs=errors-only"], { cwd: repoRoot, stdio: "inherit" });
}
rmSync(out, { recursive: true, force: true });
const tarballs = join(out, "tarballs");
mkdirSync(tarballs, { recursive: true });
console.log(`Packing ${needed.size} packages …`);
const packed = packAll(tarballs, needed);
const missing = [...needed].filter((name) => !packed.some((p) => p.name === name));
if (missing.length > 0) {
  console.error(`${PACKAGE} needs packages that aren't published: ${missing.join(", ")}`);
  process.exit(1);
}
const files = Object.fromEntries(packed.map((p) => [p.name, `file:./tarballs/${basename(p.tarball)}`]));
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify({ name: "teammates-install", private: true, dependencies: { [PACKAGE]: files[PACKAGE] }, overrides: Object.fromEntries(Object.entries(files).filter(([name]) => name !== PACKAGE)) }, null, 2)}\n`,
);
console.log(`Installing into ${out} …`);
npmInstall(out, ["--omit=dev"]);
if (!existsSync(join(out, "node_modules", ".bin", "teammates"))) {
  console.error("The install has no node_modules/.bin/teammates.");
  process.exit(1);
}
console.log(`Installed: ${join(out, "node_modules", ".bin", "teammates")}`);
