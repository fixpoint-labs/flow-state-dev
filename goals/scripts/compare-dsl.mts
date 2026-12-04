/**
 * The goal-DSL POC's size comparison: every goal with a `run.dsl.mts` beside
 * its `run.mts`, by lines in all, by code lines (no blank or comment-only
 * lines), and by code characters (non-whitespace characters on code lines),
 * which a conversion can't shrink by joining lines. The repo has no formatter,
 * so line counts move with line width; characters don't. The DSL itself
 * (`goals/lib/goal.mts`) is counted on its own line, in no column.
 *
 * Run: pnpm tsx goals/scripts/compare-dsl.mts
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { REPO_ROOT } from "../lib/paths.mts";

const GOALS = join(REPO_ROOT, "goals");

/** Every directory under `dir` holding a `run.dsl.mts`. */
function pairs(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules" || !statSync(path).isDirectory()) continue;
    if (existsSync(join(path, "run.dsl.mts")) && existsSync(join(path, "run.mts"))) found.push(path);
    found.push(...pairs(path));
  }
  return found;
}

/** All lines; lines that are neither blank nor only a comment; and those lines' non-whitespace characters. */
function count(file: string): { all: number; code: number; chars: number } {
  const lines = readFileSync(file, "utf8").replace(/\n$/, "").split("\n");
  let code = 0;
  let chars = 0;
  let inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (inBlock) {
      if (line.includes("*/")) inBlock = false;
      continue;
    }
    if (line === "" || line.startsWith("//")) continue;
    if (line.startsWith("/*")) {
      if (!line.includes("*/")) inBlock = true;
      continue;
    }
    code += 1;
    chars += line.replace(/\s+/g, "").length;
  }
  return { all: lines.length, code, chars };
}

const rows = pairs(GOALS).map((dir) => ({ goal: relative(GOALS, dir), before: count(join(dir, "run.mts")), after: count(join(dir, "run.dsl.mts")) }));
const pct = (before: number, after: number) => `${after <= before ? "-" : "+"}${Math.round((Math.abs(before - after) / before) * 100)}%`;
type Measure = "all" | "code" | "chars";
const MEASURES: Measure[] = ["all", "code", "chars"];
const cells = (before: Record<Measure, number>, after: Record<Measure, number>) =>
  MEASURES.map((m) => `${before[m]} → ${after[m]} (${pct(before[m], after[m])})`).join(" | ");
const sum = (side: "before" | "after") =>
  Object.fromEntries(MEASURES.map((m) => [m, rows.reduce((total, r) => total + r[side][m], 0)])) as Record<Measure, number>;

console.log("| Goal | Lines | Code lines | Code characters |");
console.log("|------|------:|------:|------:|");
for (const r of rows) console.log(`| \`${r.goal}\` | ${cells(r.before, r.after)} |`);
console.log(`| **Total (${rows.length})** | ${cells(sum("before"), sum("after"))} |`);
const dsl = count(join(GOALS, "lib", "goal.mts"));
console.log(`\nThe DSL, not counted above: goals/lib/goal.mts, ${dsl.all} lines (${dsl.code} code lines, ${dsl.chars} code characters).`);
