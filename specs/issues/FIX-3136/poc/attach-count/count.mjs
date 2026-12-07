#!/usr/bin/env node
// Retained spec POC for FIX-3136, not production code: the closure's attach count.
// The inventory it counts against: specs/epics/FIX-3130/SPEC.md → "What's already here, and the debt".
// The callback-field check below holds that epic's ER-6 (the totality half).
/**
 * Counts the framework's attach mechanisms against the epic's numbered
 * inventory, read from the source tree, never from a spec.
 *
 * Each of the fourteen rows has a probe: the declaration that makes the
 * mechanism exist. A row is present when its probe finds that declaration.
 * Hooks are one more row (`defineHook` exported from core). The count is the
 * rows present.
 *
 *   node count.mjs [--root <repo>] [--expect before|after] [--write-baseline]
 *
 * `--expect before` passes only on rows 1–14 present and hooks absent (14).
 * `--expect after` passes only on rows 1–7 absent, rows 8–14 present and hooks
 * present (8). The pattern is graded, not only the number, so a different 8
 * fails.
 *
 * It also checks that no new single-owner callback appeared: every
 * callback-shaped field (`on…`, `before…`, `after…`) declared on the
 * attach surfaces must be in `baseline.json`, taken on main before the epic.
 * A name that is not there fails, until someone classifies it there by hand.
 *
 * Exit 0 PASS, 1 FAIL. Plain Node, no dependencies.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const root = flag("--root") ?? join(here, "../../../../..");
const expect = flag("--expect");
const baselinePath = join(here, "baseline.json");

/** Every non-test `.ts` / `.mts` file under `dir`, relative to the root. */
function sources(dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) {
        if (name === "node_modules" || name === "__tests__" || name === "dist") continue;
        walk(p);
      } else if (/\.m?ts$/.test(name) && !/\.(test|spec)\.m?ts$/.test(name) && !name.endsWith(".d.ts")) {
        out.push(relative(root, p));
      }
    }
  };
  walk(abs);
  return out;
}

const read = (file) => readFileSync(join(root, file), "utf8");

/** The text between the braces of `export type NAME = {` or `export interface NAME … {`. */
function typeBody(text, name) {
  const m = new RegExp(`export\\s+(?:type\\s+${name}\\b(?:<[\\s\\S]*?>)?\\s*=\\s*\\{|interface\\s+${name}\\b[^{]*\\{)`).exec(text);
  if (m === null) return undefined;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < text.length && depth > 0; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
  }
  return text.slice(start, i - 1);
}

/** Files under `dirs` whose text matches `re`, as `file:line`. */
function grep(dirs, re) {
  const hits = [];
  for (const dir of dirs) {
    for (const file of sources(dir)) {
      const lines = read(file).split("\n");
      lines.forEach((line, n) => {
        if (re.test(line)) hits.push(`${file}:${n + 1}`);
      });
    }
  }
  return hits;
}

/** A probe on one named type's body: found when `re` matches inside it. */
function inType(dirs, typeName, re) {
  const hits = [];
  for (const dir of dirs) {
    for (const file of sources(dir)) {
      const body = typeBody(read(file), typeName);
      if (body !== undefined && re.test(body)) hits.push(`${file} › ${typeName}`);
    }
  }
  return hits;
}

const CORE = ["packages/core/src"];
const FIELD = (names, type) => new RegExp(`^\\s*(?:readonly\\s+)?(?:${names})\\?:\\s*${type}`, "m");

/** The inventory. `fate` is what the epic does with the row. */
const ROWS = [
  { n: 1, name: "request observers, one block each", fate: "out",
    probe: () => inType(CORE, "RequestConfig", FIELD("onStarted|onCompleted|onErrored|onFinished", "BlockDefinition")) },
  { n: 2, name: "action observers, one block each", fate: "out",
    probe: () => inType(CORE, "ActionCore", FIELD("onCompleted|onErrored", "BlockDefinition")) },
  { n: 3, name: "block onCompleted / onErrored, one function each", fate: "out",
    probe: () => inType(CORE, "BlockConfig", FIELD("onCompleted|onErrored", "\\(")) },
  { n: 4, name: "tool observers", fate: "out",
    probe: () => grep(CORE, /^\s*(?:readonly\s+)?onTool(?:Started|Completed|Errored)\?:/) },
  { n: 5, name: "engine intercept seams", fate: "out",
    probe: () => grep(["packages/engine/src"], /export\s+type\s+InternalExecutionSeams\b/) },
  { n: 6, name: "Workforce afterAnswer / beforeAnswer", fate: "out",
    probe: () => grep(["packages/workforce/src"], /^\s*(?:readonly\s+)?(?:afterAnswer|beforeAnswer)\?:/) },
  { n: 7, name: "routine-seed side table", fate: "out",
    probe: () => grep(["packages/workforce/src"], /export\s+function\s+(?:setRoutineSeed|routineSeedOf)\b/) },
  { n: 8, name: "SESSION_REQUEST_END_HOOK", fate: "stays",
    probe: () => grep(CORE, /export\s+const\s+SESSION_REQUEST_END_HOOK\b/) },
  { n: 9, name: "request-end list", fate: "stays",
    probe: () => grep(CORE, /export\s+function\s+onRequestEnded\b/) },
  { n: 10, name: "capability fields", fate: "stays",
    probe: () => inType(CORE, "PresetDef", FIELD("tools|context", "")) },
  { n: 11, name: "stream observers", fate: "stays",
    probe: () => grep(["packages/engine/src"], /^\s*addEventObserver\s*\(/) },
  { n: 12, name: "harness feeds", fate: "stays",
    probe: () => grep(CORE, /export\s+interface\s+HarnessFeeds\b/) },
  { n: 13, name: "collection callbacks", fate: "stays",
    probe: () => [
      ...grep(CORE, /^\s*(?:readonly\s+)?onInstance(?:Created|Updated|Deleted)\?:/),
      ...grep(["packages/orchestration/src"], /^\s*(?:readonly\s+)?onUndeliverable\?:/),
    ] },
  { n: 14, name: "kit slots", fate: "stays",
    probe: () => grep(["packages/core/src/kit"], /^\s*readonly\s+slots\?:/) },
];
const HOOKS = { n: "H", name: "hooks (defineHook)", fate: "in",
  probe: () => grep(CORE, /export\s+(?:function|const)\s+defineHook\b/) };

// The epic's ER-6 watches these surfaces.
/** The attach surfaces watched for a new single-owner callback. */
const SURFACES = [
  "packages/core/src/types",
  "packages/core/src/capability",
  "packages/core/src/kit",
  "packages/core/src/hooks",
  "packages/workforce/src/agent-worker-flow.ts",
  "packages/workforce/src/kit",
  "packages/orchestration/src/tasks/notice",
];
function callbackFields() {
  const names = new Set();
  for (const s of SURFACES) {
    const files = s.endsWith(".ts") ? (existsSync(join(root, s)) ? [s] : []) : sources(s);
    for (const file of files) {
      for (const m of read(file).matchAll(/^\s*(?:readonly\s+)?((?:on|before|after)[A-Z]\w*)\??\s*:/gm)) {
        names.add(`${file.split("/")[1]}:${m[1]}`);
      }
    }
  }
  return [...names].sort();
}

// ---- run ------------------------------------------------------------------

if (args.includes("--write-baseline")) {
  writeFileSync(baselinePath, JSON.stringify(callbackFields(), null, 2) + "\n");
  console.log(`wrote ${relative(process.cwd(), baselinePath)}`);
  process.exit(0);
}

const failures = [];
const rows = [...ROWS, HOOKS].map((row) => ({ ...row, hits: row.probe() }));
for (const row of rows) {
  const at = row.hits.length === 0 ? "—" : row.hits.slice(0, 2).join(", ") + (row.hits.length > 2 ? ` (+${row.hits.length - 2})` : "");
  console.log(`${String(row.n).padStart(2)} ${row.hits.length > 0 ? "present" : "absent "}  ${row.name.padEnd(48)} ${at}`);
}
const count = rows.filter((r) => r.hits.length > 0).length;
console.log(`\ncount: ${count}`);

if (expect === "before" || expect === "after") {
  for (const row of rows) {
    const want = expect === "before" ? row.fate !== "in" : row.fate !== "out";
    if ((row.hits.length > 0) !== want) failures.push(`row ${row.n} (${row.name}) is ${row.hits.length > 0 ? "present" : "absent"}; ${expect} wants it ${want ? "present" : "absent"}`);
  }
  const target = expect === "before" ? 14 : 8;
  if (count !== target) failures.push(`count ${count}; ${expect} wants ${target}`);
}

// ER-6 totality: no callback-shaped field on an attach surface that the baseline lacks.
const baseline = new Set(JSON.parse(readFileSync(baselinePath, "utf8")));
const fresh = callbackFields().filter((name) => !baseline.has(name));
for (const name of fresh) failures.push(`new callback-shaped field ${name} on an attach surface; classify it in baseline.json or make it a hook`);
console.log(`callback fields: ${callbackFields().length} callback-shaped fields on the attach surfaces, ${fresh.length} not in the baseline`);

if (failures.length > 0) {
  console.log(`\nFAIL\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(`\nPASS${expect === undefined ? " (no --expect: counted only)" : ` (${expect})`}`);
