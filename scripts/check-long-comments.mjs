#!/usr/bin/env node
/**
 * Warns when a change adds a code comment block longer than 12 lines to package
 * source (`packages/<pkg>/src/**` `.ts`, `.tsx`, `.mts`), so essay comments stop
 * accumulating. Keep comments short (BP-007); long reasoning belongs in a doc.
 *
 * A block is a `/* *\/` or JSDoc comment, or a run of consecutive `//` lines that
 * start their line. A block counts when the change touches it and it is longer at
 * head than the base block its unchanged lines came from: a new block, or one the
 * change grew. An untouched or merely reworded long comment never counts.
 *
 *   node scripts/check-long-comments.mjs <base-ref> [--head <ref>] [--root <dir>] [--fail]
 *
 * Prints one GitHub Actions `::warning` annotation per block and exits 0. `--fail`
 * is the switch to enforce: with it, any block exits 1. Exits 2 when a ref does
 * not resolve.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The longest comment block, in lines, a change may add without a warning. */
export const MAX_LINES = 12;
const SOURCE = /^packages\/[^/]+\/src\/.+\.(ts|tsx|mts)$/;

/**
 * The comment blocks in `text`, as 1-based inclusive line ranges.
 * @param {string} text
 * @returns {{ start: number, end: number }[]}
 */
export function commentBlocks(text) {
  const lines = text.split("\n");
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trimStart();
    if (t.startsWith("/*")) {
      const start = i;
      while (i < lines.length && !lines[i].includes("*/", i === start ? lines[i].indexOf("/*") + 2 : 0)) i++;
      blocks.push({ start: start + 1, end: Math.min(i, lines.length - 1) + 1 });
    } else if (t.startsWith("//")) {
      const start = i;
      while (i + 1 < lines.length && lines[i + 1].trimStart().startsWith("//")) i++;
      blocks.push({ start: start + 1, end: i + 1 });
    }
  }
  return blocks;
}

const git = (root, args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

/**
 * Every comment block over {@link MAX_LINES} that `head` adds or grows against `base`.
 * @param {string} root
 * @param {string} base
 * @param {string} [head]
 * @returns {{ path: string, line: number, lines: number, was: number }[]}
 */
export function longCommentsAdded(root, base, head = "HEAD") {
  const [from, to] = [base, head].map((ref) => git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim());
  const fields = git(root, ["diff", "--name-status", "-M", "-z", "--diff-filter=AMR", from, to]).split("\0").filter(Boolean);
  const found = [];
  for (let i = 0; i < fields.length; ) {
    const status = fields[i++];
    const oldPath = status.startsWith("R") ? fields[i++] : fields[i];
    const path = fields[i++];
    if (!SOURCE.test(path)) continue;
    const headBlocks = commentBlocks(git(root, ["show", `${to}:${path}`])).filter((b) => b.end - b.start + 1 > MAX_LINES);
    if (headBlocks.length === 0) continue;
    const baseBlocks = status.startsWith("A") ? [] : commentBlocks(git(root, ["show", `${from}:${oldPath}`]));
    // Head line -> base line for every unchanged line; added lines have no entry.
    const diff = git(root, ["diff", "-M", "--unified=0", "--no-ext-diff", from, to, "--", ...new Set([oldPath, path])]);
    const added = new Set();
    const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
      a: Number(m[1]), b: m[2] === undefined ? 1 : Number(m[2]), c: Number(m[3]), d: m[4] === undefined ? 1 : Number(m[4]),
    }));
    for (const h of hunks) for (let n = h.c; n < h.c + h.d; n++) added.add(n);
    const toBase = (n) => {
      let shift = 0;
      for (const h of hunks) if (h.c + h.d <= n && (h.d > 0 || h.c < n)) shift += h.b - h.d;
      return n + shift;
    };
    for (const b of headBlocks) {
      // A pure deletion inside the block (e.g. a removed separator) joined it without adding a line.
      let touched = hunks.some((h) => h.d === 0 && b.start <= h.c && h.c < b.end);
      let was = 0;
      for (let n = b.start; n <= b.end; n++) {
        // An added line maps to the base lines its hunk replaced, so a reworded run keeps its size.
        const spans = added.has(n)
          ? hunks.filter((h) => h.c <= n && n < h.c + h.d).map((h) => [h.a, h.a + h.b - 1])
          : [[toBase(n), toBase(n)]];
        if (added.has(n)) touched = true;
        for (const [lo, hi] of spans) for (const o of baseBlocks) if (o.start <= hi && lo <= o.end) was = Math.max(was, o.end - o.start + 1);
      }
      const size = b.end - b.start + 1;
      if (touched && size > was) found.push({ path, line: b.start, lines: size, was });
    }
  }
  return found;
}

function main() {
  const argOf = (flag) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const base = process.argv[2];
  if (!base || base.startsWith("--")) {
    console.error("check-long-comments: usage: node scripts/check-long-comments.mjs <base-ref> [--head <ref>] [--root <dir>] [--fail]");
    process.exit(2);
  }
  const root = argOf("--root") ?? fileURLToPath(new URL("..", import.meta.url));
  let found;
  try {
    found = longCommentsAdded(root, base, argOf("--head") ?? "HEAD");
  } catch (err) {
    console.error(`check-long-comments: cannot compare against ${base}: ${err.message.split("\n")[0]}`);
    process.exit(2);
  }
  for (const f of found) {
    const grew = f.was > 0 ? `grew from ${f.was} to ${f.lines}` : `is ${f.lines}`;
    console.log(`::warning file=${f.path},line=${f.line}::Comment block ${grew} lines (limit ${MAX_LINES}). Cut it to the contract, or move the reasoning to a doc.`);
  }
  console.log(`check-long-comments: ${found.length} comment block(s) over ${MAX_LINES} lines added or grown`);
  process.exitCode = process.argv.includes("--fail") && found.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
