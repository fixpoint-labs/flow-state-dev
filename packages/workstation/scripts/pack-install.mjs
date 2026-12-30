#!/usr/bin/env node
/**
 * Pack `@flow-state-dev/workstation` from this checkout the way npm would publish it, with every
 * workspace package it needs at run time (`pnpm pack`, so each one's `publishConfig` applies).
 * Packing is the packed-install check's own (`packAll`).
 *
 *     node packages/workstation/scripts/pack-install.mjs <dest> [--skip-build]
 *
 * The tarballs land in `<dest>/tarballs/`. The install workflow, the Docker image
 * (`deploy/tarballs/`) and `install.sh --from` install them, so what they run is what npm users
 * run. Builds the packages first (turbo) unless `--skip-build`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { packAll } from "../../../scripts/packed-install/run.mjs";

const PACKAGE = "@flow-state-dev/workstation";
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const args = process.argv.slice(2);
const dest = args.find((a) => !a.startsWith("--"));
if (dest === undefined) {
  console.error("usage: node packages/workstation/scripts/pack-install.mjs <dest> [--skip-build]");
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
console.log(`Packed ${packed.length} tarballs into ${tarballs}`);
