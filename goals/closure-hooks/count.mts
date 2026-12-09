// Ported from the FIX-3136 spec's POC (specs/issues/FIX-3136/poc/attach-count/count.mjs).
// The inventory it counts against: specs/epics/FIX-3130/SPEC.md, "What's already here, and the debt".
/**
 * The attach count: the framework's attach mechanisms, read from the source
 * tree, never from a spec or a list someone kept.
 *
 * Each of the fourteen inventory rows has a probe, the declaration that makes
 * the mechanism exist. A row is present when its probe finds that declaration.
 * Hooks are one more row (`defineHook` exported from core). The count is the
 * rows present.
 *
 * One indexed pass: every non-test source file under the probed roots is read
 * once into an index, from the working tree or from a commit's objects, and
 * every probe reads the index. An overlay replaces or adds files in the index
 * without touching the tree, which is how a planted row is tested.
 *
 *   pnpm tsx goals/closure-hooks/count.mts [--commit <sha>] [--expect before|after] [--plant row-7]
 *
 * `--expect before` passes only on rows 1-14 present and hooks absent (14).
 * `--expect after` passes only on rows 1-7 absent, 8-14 present and hooks
 * present (8). The pattern is graded, not only the number, so 8 reached
 * another way fails.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT } from "../lib/paths.mts";

/** The roots the probes read. Nothing outside them is indexed. */
const ROOTS = ["packages/core/src", "packages/engine/src", "packages/workforce/src", "packages/orchestration/src"] as const;

/** Path (from the repo root) to source text. */
export type SourceIndex = ReadonlyMap<string, string>;

/** A non-test `.ts` / `.mts` source file, by its path. */
const isSource = (path: string) =>
  /\.m?ts$/.test(path) &&
  !/\.(test|spec)\.m?ts$/.test(path) &&
  !path.endsWith(".d.ts") &&
  !/\/(node_modules|__tests__|dist)\//.test(path);

/**
 * Index the probed roots once: the working tree when `commit` is undefined
 * (tracked and untracked, ignored files left out), else that commit's objects.
 */
export function indexTree(commit?: string, root: string = REPO_ROOT): Map<string, string> {
  const git = (args: string[], input?: string) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, ...(input === undefined ? {} : { input }) });
  const index = new Map<string, string>();
  if (commit === undefined) {
    const paths = git(["ls-files", "-co", "--exclude-standard", "--", ...ROOTS]).split("\n").filter(isSource);
    for (const path of paths) {
      try {
        index.set(path, readFileSync(join(root, path), "utf8"));
      } catch {
        // Listed but deleted in the working tree: not a source any more.
      }
    }
    return index;
  }
  const sha = git(["rev-parse", "--verify", "--end-of-options", `${commit}^{commit}`]).trim();
  const paths = git(["ls-tree", "-r", "--name-only", sha, "--", ...ROOTS]).split("\n").filter(isSource);
  // One cat-file process for every blob: the read is one pass, not one process per file.
  const out = execFileSync("git", ["-C", root, "cat-file", "--batch"], {
    input: paths.map((p) => `${sha}:${p}`).join("\n") + "\n",
    maxBuffer: 512 * 1024 * 1024,
  });
  let at = 0;
  for (const path of paths) {
    const headerEnd = out.indexOf(10, at);
    const header = out.subarray(at, headerEnd).toString("utf8");
    const size = Number(header.split(" ")[2]);
    if (!Number.isFinite(size)) throw new Error(`count: git cat-file read no blob for ${path}: ${header}`);
    index.set(path, out.subarray(headerEnd + 1, headerEnd + 1 + size).toString("utf8"));
    at = headerEnd + 1 + size + 1;
  }
  return index;
}

/** The text between the braces of `export type NAME = {` or `export interface NAME … {`. */
function typeBody(text: string, name: string): string | undefined {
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

/** The indexed files under `dirs`. */
function under(index: SourceIndex, dirs: readonly string[]): Array<[string, string]> {
  return [...index].filter(([path]) => dirs.some((dir) => path.startsWith(`${dir}/`)));
}

/** Lines under `dirs` matching `re`, as `file:line`. */
function grep(index: SourceIndex, dirs: readonly string[], re: RegExp): string[] {
  const hits: string[] = [];
  for (const [file, text] of under(index, dirs)) {
    text.split("\n").forEach((line, n) => {
      if (re.test(line)) hits.push(`${file}:${n + 1}`);
    });
  }
  return hits;
}

/** A probe on one named type's body: found when every `res` matches inside it. */
function inType(index: SourceIndex, dirs: readonly string[], typeName: string, ...res: RegExp[]): string[] {
  const hits: string[] = [];
  for (const [file, text] of under(index, dirs)) {
    const body = typeBody(text, typeName);
    if (body !== undefined && res.every((re) => re.test(body))) hits.push(`${file} › ${typeName}`);
  }
  return hits;
}

const CORE = ["packages/core/src"];
/** An optional field among `names` whose declared type starts with `type`. */
const FIELD = (names: string, type: string) => new RegExp(`^\\s*(?:readonly\\s+)?(?:${names})\\?:\\s*${type}`, "m");
/** An optional field whose type, possibly opened by a leading `|` on the next line, starts with `type`. */
const TYPED_FIELD = (name: string, type: string) => new RegExp(`^\\s*(?:readonly\\s+)?${name}\\?:\\s*(?:\\|\\s*)?${type}\\b`, "m");

/** What the epic does with a row: `out` (rows 1-7), `stays` (8-14), `in` (hooks). */
export type Fate = "out" | "stays" | "in";

export interface InventoryRow {
  n: number | "H";
  name: string;
  fate: Fate;
  probe: (index: SourceIndex) => string[];
}

/** The inventory, one probe per row. */
const ROWS: readonly InventoryRow[] = [
  { n: 1, name: "request observers, one block each", fate: "out",
    probe: (ix) => inType(ix, CORE, "RequestConfig", FIELD("onStarted|onCompleted|onErrored|onFinished", "BlockDefinition")) },
  { n: 2, name: "action observers, one block each", fate: "out",
    probe: (ix) => inType(ix, CORE, "ActionCore", FIELD("onCompleted|onErrored", "BlockDefinition")) },
  { n: 3, name: "block onCompleted / onErrored, one function each", fate: "out",
    probe: (ix) => inType(ix, CORE, "BlockConfig", FIELD("onCompleted|onErrored", "\\(")) },
  { n: 4, name: "tool observers", fate: "out",
    probe: (ix) => grep(ix, CORE, /^\s*(?:readonly\s+)?onTool(?:Started|Completed|Errored)\?:/) },
  { n: 5, name: "engine intercept seams", fate: "out",
    probe: (ix) => grep(ix, ["packages/engine/src"], /export\s+type\s+InternalExecutionSeams\b/) },
  { n: 6, name: "Workforce afterAnswer / beforeAnswer", fate: "out",
    probe: (ix) => grep(ix, ["packages/workforce/src"], /^\s*(?:readonly\s+)?(?:afterAnswer|beforeAnswer)\?:/) },
  { n: 7, name: "routine-seed side table", fate: "out",
    probe: (ix) => grep(ix, ["packages/workforce/src"], /export\s+function\s+(?:setRoutineSeed|routineSeedOf)\b/) },
  { n: 8, name: "SESSION_REQUEST_END_HOOK", fate: "stays",
    probe: (ix) => grep(ix, CORE, /export\s+const\s+SESSION_REQUEST_END_HOOK\b/) },
  { n: 9, name: "request-end list", fate: "stays",
    probe: (ix) => grep(ix, CORE, /export\s+function\s+onRequestEnded\b/) },
  // Both generator surfaces, each with its own type: a field typed `never`, or
  // only one of the two, is not the mechanism.
  { n: 10, name: "capability fields", fate: "stays",
    probe: (ix) => inType(ix, CORE, "PresetDef", TYPED_FIELD("context", "PresetContextEntry"), TYPED_FIELD("tools", "GeneratorTool")) },
  { n: 11, name: "stream observers", fate: "stays",
    probe: (ix) => grep(ix, ["packages/engine/src"], /^\s*addEventObserver\s*\(/) },
  { n: 12, name: "harness feeds", fate: "stays",
    probe: (ix) => grep(ix, CORE, /export\s+interface\s+HarnessFeeds\b/) },
  { n: 13, name: "collection callbacks", fate: "stays",
    probe: (ix) => [
      ...grep(ix, CORE, /^\s*(?:readonly\s+)?onInstance(?:Created|Updated|Deleted)\?:/),
      ...grep(ix, ["packages/orchestration/src"], /^\s*(?:readonly\s+)?onUndeliverable\?:/),
    ] },
  { n: 14, name: "kit slots", fate: "stays",
    probe: (ix) => grep(ix, ["packages/core/src/kit"], /^\s*readonly\s+slots\?:/) },
  { n: "H", name: "hooks (defineHook)", fate: "in",
    probe: (ix) => grep(ix, CORE, /export\s+(?:function|const)\s+defineHook\b/) },
];

export interface CountResult {
  rows: Array<InventoryRow & { hits: string[] }>;
  count: number;
  /** Rows out of place for `expect`, and a wrong count; empty when it holds. */
  failures: string[];
}

/** Count `index` and grade it against `expect`. */
export function count(index: SourceIndex, expect?: "before" | "after"): CountResult {
  const rows = ROWS.map((row) => ({ ...row, hits: row.probe(index) }));
  const present = rows.filter((r) => r.hits.length > 0).length;
  const failures: string[] = [];
  if (expect !== undefined) {
    for (const row of rows) {
      const want = expect === "before" ? row.fate !== "in" : row.fate !== "out";
      if ((row.hits.length > 0) !== want) {
        failures.push(`row ${row.n} (${row.name}) is ${row.hits.length > 0 ? `present at ${row.hits[0]}` : "absent"}; ${expect} wants it ${want ? "present" : "absent"}`);
      }
    }
    const target = expect === "before" ? 14 : 8;
    if (present !== target) failures.push(`count ${present}; ${expect} wants ${target}`);
  }
  return { rows, count: present, failures };
}

/** A planted row 7: the routine-seed side table exported again, in an overlay file. */
export const PLANT_ROW_7: readonly [string, string] = [
  "packages/workforce/src/routines/planted-seed-table.ts",
  "export function setRoutineSeed(_flow: unknown, _seed: unknown): void {}\n",
];

/** The table, as the CLI prints it. */
export function describeCount(result: CountResult): string {
  const lines = result.rows.map((row) => {
    const at = row.hits.length === 0 ? "-" : row.hits.slice(0, 2).join(", ") + (row.hits.length > 2 ? ` (+${row.hits.length - 2})` : "");
    return `${String(row.n).padStart(2)} ${row.hits.length > 0 ? "present" : "absent "}  ${row.name.padEnd(48)} ${at}`;
  });
  return `${lines.join("\n")}\n\ncount: ${result.count}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const expect = flag("--expect");
  if (expect !== undefined && expect !== "before" && expect !== "after") throw new Error(`--expect takes before or after, not "${expect}"`);
  const index = indexTree(flag("--commit"));
  if (flag("--plant") === "row-7") index.set(...PLANT_ROW_7);
  const result = count(index, expect);
  console.log(describeCount(result));
  if (result.failures.length > 0) {
    console.log(`\nFAIL\n${result.failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`\nPASS${expect === undefined ? " (no --expect: counted only)" : ` (${expect})`}`);
}
