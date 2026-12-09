#!/usr/bin/env node
/**
 * Install Teammates from this checkout the way npm would install it from the registry: pack
 * `@flow-state-dev/teammates` and every workspace package it depends on (`pnpm pack`, so each one's
 * `publishConfig` applies), then `npm install` the tarballs into a folder outside the workspace.
 *
 *     node scripts/pack-install.mjs <dest> [--skip-build]
 *
 * `<dest>` ends up holding `node_modules/` with `.bin/teammates`, exactly as a person's
 * `npm install @flow-state-dev/teammates` would, plus the tarballs under `<dest>/tarballs/`. The
 * install check, the Docker image and the Mac app's bundle are built from it, so what they run is
 * what npm users run. Builds the packages first (turbo) unless `--skip-build`.
 *
 * No dependencies: plain Node.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE = "@flow-state-dev/teammates";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const dest = args.find((a) => !a.startsWith("--"));
if (dest === undefined) {
  console.error("usage: node scripts/pack-install.mjs <dest> [--skip-build]");
  process.exit(2);
}
const out = resolve(dest);
const run = (command, argv, cwd) => execFileSync(command, argv, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", env: { ...process.env, npm_config_update_notifier: "false" } });

/** Every workspace package's folder, by name. */
function workspacePackages() {
  const found = new Map();
  for (const group of ["packages", "labs", "apps"]) {
    const base = join(repoRoot, group);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base)) {
      const manifest = join(base, entry, "package.json");
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, "utf8"));
      found.set(pkg.name, { dir: join(base, entry), pkg });
    }
  }
  return found;
}

/** The workspace packages `name` needs at run time, itself included: `dependencies` and `peerDependencies`, followed. */
function closure(all, name, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  const { pkg } = all.get(name);
  for (const [dep, range] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    if (String(range).startsWith("workspace:") && all.has(dep)) closure(all, dep, seen);
  }
  return seen;
}

const all = workspacePackages();
const needed = [...closure(all, PACKAGE)].sort();
const privateOnes = needed.filter((name) => all.get(name).pkg.private === true);
if (privateOnes.length > 0) {
  console.error(`${PACKAGE} depends on private packages that can't be published: ${privateOnes.join(", ")}`);
  process.exit(1);
}
console.log(`Packing ${needed.length} packages: ${needed.join(", ")}`);
if (!args.includes("--skip-build")) {
  run("pnpm", ["exec", "turbo", "run", "build", `--filter=${PACKAGE}...`, "--output-logs=errors-only"], repoRoot);
}

rmSync(out, { recursive: true, force: true });
const tarballs = join(out, "tarballs");
mkdirSync(tarballs, { recursive: true });
const files = {};
for (const name of needed) {
  const { dir } = all.get(name);
  const printed = run("pnpm", ["pack", "--pack-destination", tarballs], dir).trim().split("\n").at(-1);
  files[name] = `file:./tarballs/${basename(printed)}`;
}
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify({ name: "teammates-install", private: true, dependencies: { [PACKAGE]: files[PACKAGE] }, overrides: Object.fromEntries(Object.entries(files).filter(([name]) => name !== PACKAGE)) }, null, 2)}\n`,
);
console.log(`Installing into ${out} …`);
run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error"], out);
if (!existsSync(join(out, "node_modules", ".bin", "teammates"))) {
  console.error("The install has no node_modules/.bin/teammates.");
  process.exit(1);
}
console.log(`Installed: ${join(out, "node_modules", ".bin", "teammates")}`);
