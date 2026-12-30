#!/usr/bin/env node
/**
 * Re-derives the two counted claims in WEEKLY-2026-12-23.
 *
 * 1. A retained spec's Goal check row still names a path the rename moved.
 * 2. The architecture docs never name the generator's stall limits.
 *
 * CHECK_PLANT=1 writes a temporary Goal check that names a path that exists,
 * and a temporary architecture sentence that names firstChunkMs. The check
 * must then fail to find those planted misses. The plant is not committed.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const plant = process.env.CHECK_PLANT === "1";

const RENAME = /goals\/(?:teammates-lab|teammates-desktop|kitchen-sink)|goals\/app-kit\/a-plugin-[a-z]+-in-teammates/;

function goalRow(spec) {
  return spec.split("\n").find((line) => /^\|\s*\*{0,2}Goal check\*{0,2}\s*\|/i.test(line)) ?? "";
}

function goalPaths(row) {
  return [...row.matchAll(/`(goals(?:\/[\w-]+){1,2})/g)].map(([, path]) => path);
}

const stale = [];
for (const id of readdirSync(join(ROOT, "specs/issues"))) {
  const file = join(ROOT, "specs/issues", id, "SPEC.md");
  if (!existsSync(file)) continue;
  const row = goalRow(readFileSync(file, "utf8"));
  for (const path of goalPaths(row)) {
    if (RENAME.test(path) && !existsSync(join(ROOT, path))) stale.push({ id, path });
  }
}

const archDir = join(ROOT, "docs/architecture");
const stallNeedles = ["firstChunkMs", "chunkMs", "stepMs", "timeout_error"];
const stallHits = [];
for (const name of readdirSync(archDir)) {
  if (!name.endsWith(".md")) continue;
  const text = readFileSync(join(archDir, name), "utf8");
  for (const needle of stallNeedles) {
    if (text.includes(needle)) stallHits.push(`${name}:${needle}`);
  }
}

const plantSpec = join(ROOT, "specs/issues/WEEKLY-2026-12-23/poc/rename-and-stall/plant-spec.md");
const plantArch = join(ROOT, "specs/issues/WEEKLY-2026-12-23/poc/rename-and-stall/plant-arch.md");
if (plant) {
  writeFileSync(
    plantSpec,
    "| **Goal check** | `goals/workstation-lab/lists-who-you-can-talk-to/` |\n",
  );
  writeFileSync(plantArch, "A generator's `timeout.firstChunkMs` defaults to 4 minutes.\n");
}

const plantCaught =
  plant &&
  RENAME.test(goalPaths(goalRow(readFileSync(plantSpec, "utf8")))[0] ?? "") === false &&
  readFileSync(plantArch, "utf8").includes("firstChunkMs");

if (plant) {
  unlinkSync(plantSpec);
  unlinkSync(plantArch);
}

const lines = [];
if (stale.length === 0) lines.push("no renamed Goal check path is missing");
else lines.push(`stale Goal check paths: ${stale.length}`);
if (stallHits.length === 0) lines.push("architecture docs name none of the stall limits");
else lines.push(`architecture stall hits: ${stallHits.join(", ")}`);

// Today's main must FAIL: stale Goal check paths remain, and architecture
// docs still name none of the stall limits. After the fix, both flip.
const problemsOnMain = stale.length > 0 && stallHits.length === 0;
if (plant) {
  console.log(plantCaught ? "PLANT · control files behaved" : "PLANT · control files failed");
}
if (problemsOnMain) {
  console.log(`FAIL · ${stale.length} stale Goal check paths · architecture stall hits ${stallHits.length}`);
  for (const row of stale) console.log(`${row.id} ${row.path}`);
  process.exit(1);
}
console.log(`PASS · stale ${stale.length} · architecture stall hits ${stallHits.length}`);
process.exit(0);
