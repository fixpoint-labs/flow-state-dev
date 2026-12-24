/**
 * Tests for the long-comment warning (`check-long-comments.mjs`), run the way CI runs it: as a
 * command over a throwaway git repo with a base commit and a head commit, reading the
 * annotations it prints. Only a block the change adds or grows past the limit may warn.
 *
 * Run with `node --test scripts/check-long-comments.test.mjs`.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./check-long-comments.mjs", import.meta.url));
const FILE = "packages/demo/src/thing.ts";

const jsdoc = (n) => ["/**", ...Array.from({ length: n - 2 }, (_, i) => ` * line ${i}`), " */"].join("\n");
const slashes = (n) => Array.from({ length: n }, (_, i) => `// line ${i}`).join("\n");
const source = (comment) => `import { x } from "./x";\n\n${comment}\nexport const thing = x;\n`;

const roots = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** Commit `files` (path -> text) as the base, then `next` as the head; returns the run's output. */
function run(files, next, ...args) {
  const root = mkdtempSync(join(tmpdir(), "long-comments-"));
  roots.push(root);
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  const write = (fs) => {
    for (const [path, text] of Object.entries(fs)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "c");
  };
  git("init", "-q");
  write(files);
  write(next);
  const res = spawnSync(process.execPath, [SCRIPT, "HEAD^1", "--root", root, ...args], { encoding: "utf8" });
  return { status: res.status, out: res.stdout + res.stderr, warnings: res.stdout.split("\n").filter((l) => l.startsWith("::warning")) };
}

describe("check-long-comments", () => {
  it("warns on a new 13-line JSDoc, at its first line, and still exits 0", () => {
    const r = run({}, { [FILE]: source(jsdoc(13)) });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.warnings, [`::warning file=${FILE},line=3::Comment block is 13 lines (limit 12). Cut it to the contract, or move the reasoning to a doc.`]);
  });

  it("leaves a new 12-line JSDoc alone: the limit itself is allowed", () => {
    assert.deepEqual(run({}, { [FILE]: source(jsdoc(12)) }).warnings, []);
  });

  it("leaves an unchanged 40-line comment alone when the change edits code around it", () => {
    const r = run({ [FILE]: source(jsdoc(40)) }, { [FILE]: `${source(jsdoc(40))}export const other = 1;\n` });
    assert.deepEqual(r.warnings, []);
  });

  it("leaves a 40-line comment alone when the change only rewords a line of it", () => {
    const r = run({ [FILE]: source(jsdoc(40)) }, { [FILE]: source(jsdoc(40).replace(" * line 7", " * line seven")) });
    assert.deepEqual(r.warnings, []);
  });

  it("leaves a 40-line // run alone when the change rewords every line of it", () => {
    const reworded = Array.from({ length: 40 }, (_, i) => `// new ${i}`).join("\n");
    const r = run({ [FILE]: source(slashes(40)) }, { [FILE]: source(reworded) });
    assert.equal(r.warnings.length, 0, r.out);
  });

  it("warns on a block the change grows from 10 to 14 lines, naming both sizes", () => {
    const r = run({ [FILE]: source(jsdoc(10)) }, { [FILE]: source(jsdoc(14)) });
    assert.equal(r.warnings.length, 1, r.out);
    assert.match(r.warnings[0], /grew from 10 to 14 lines/);
  });

  it("counts a run of consecutive // lines as one block", () => {
    assert.equal(run({}, { [FILE]: source(slashes(13)) }).warnings.length, 1);
    assert.deepEqual(run({}, { [FILE]: source(`${slashes(6)}\n\n${slashes(7)}`) }).warnings, []);
  });

  it("warns when deleting the blank line between two // runs joins them past the limit", () => {
    const r = run({ [FILE]: source(`${slashes(6)}\n\n${slashes(7)}`) }, { [FILE]: source(`${slashes(6)}\n${slashes(7)}`) });
    assert.equal(r.warnings.length, 1, r.out);
  });

  it("reads package source only", () => {
    assert.deepEqual(run({}, { "packages/demo/test/thing.ts": source(jsdoc(20)), "scripts/x.ts": source(jsdoc(20)) }).warnings, []);
  });

  it("exits 1 under --fail, the switch that turns the warning into a gate", () => {
    assert.equal(run({}, { [FILE]: source(jsdoc(13)) }, "--fail").status, 1);
    assert.equal(run({}, { [FILE]: source(jsdoc(12)) }, "--fail").status, 0);
  });
});
