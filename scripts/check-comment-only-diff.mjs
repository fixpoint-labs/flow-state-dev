#!/usr/bin/env node
/**
 * Proves a change touches comments only. For every `.ts`/`.tsx` file under `<pathspec>` that the
 * working tree changes relative to `<baseRef>`, untracked files included, two checks must pass:
 *
 *  1. Parser check: strip every comment range the TypeScript parser reports (leading and trailing
 *     trivia of every node), strip trailing whitespace and drop blank lines. Before and after must
 *     be equal. Any token, identifier, string, type or formatting change on a code line fails it.
 *  2. Transpile check: `ts.transpileModule` with `removeComments`; the emitted JS must be equal.
 *
 *   node scripts/check-comment-only-diff.mjs <repoRoot> <baseRef> <pathspec>
 *
 * prints one summary line plus one line per differing file, and exits 1 when any changed file
 * differs (an added or deleted file counts as differing), 2 on a usage error.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const [root, base, spec] = process.argv.slice(2);
if (!root || !base || !spec) {
  console.error("usage: node scripts/check-comment-only-diff.mjs <repoRoot> <baseRef> <pathspec>");
  process.exit(2);
}
const ts = createRequire(join(root, "package.json"))("typescript");

const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });
// Untracked files too: `git diff` alone never lists a file that was never staged.
const files = [
  ...git("diff", "--name-only", base, "--", spec).split("\n"),
  ...git("ls-files", "--others", "--exclude-standard", "--", spec).split("\n"),
].filter((f) => /\.tsx?$/.test(f));

/** The file's text with every comment and blank line removed and trailing whitespace trimmed. */
function codeText(src, file) {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, kind);
  const ranges = new Map();
  const visit = (n) => {
    for (const r of [
      ...(ts.getLeadingCommentRanges(src, n.pos) ?? []),
      ...(ts.getTrailingCommentRanges(src, n.pos) ?? []),
      ...(ts.getTrailingCommentRanges(src, n.end) ?? []),
    ])
      ranges.set(r.pos, r.end);
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  let out = "";
  let at = 0;
  for (const [p, e] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (p < at) continue;
    out += src.slice(at, p);
    at = e;
  }
  out += src.slice(at);
  return out
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l !== "")
    .join("\n");
}

/** The JS TypeScript emits for the file with comments removed. */
function emitted(src, file) {
  return ts.transpileModule(src, {
    fileName: file,
    compilerOptions: {
      removeComments: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
    },
  }).outputText;
}

const show = (rev, f) => {
  try {
    // stderr silenced: a file absent at `rev` is reported below as a new file.
    return execFileSync("git", ["-C", root, "show", `${rev}:${f}`], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
};

let same = 0;
const bad = [];
for (const f of files) {
  const before = show(base, f);
  const path = join(root, f);
  if (before === null) {
    bad.push(`${f}: new file`);
    continue;
  }
  if (!existsSync(path)) {
    bad.push(`${f}: deleted`);
    continue;
  }
  const after = readFileSync(path, "utf8");
  const parsed = codeText(before, f) === codeText(after, f);
  const transpiled = emitted(before, f) === emitted(after, f);
  if (parsed && transpiled) same++;
  else bad.push(`${f}: codeText ${parsed ? "same" : "DIFF"}, transpile ${transpiled ? "same" : "DIFF"}`);
}

console.log(`${files.length} files changed, ${same} identical after comment-strip`);
for (const line of bad) console.log(`  ${line}`);
process.exit(bad.length ? 1 : 0);
