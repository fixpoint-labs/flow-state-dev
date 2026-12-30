#!/usr/bin/env node
/**
 * A PR can't close an issue while the goal check that issue's spec names is missing.
 *
 * For each issue the PR description closes (`Fixes LAB-12`, `Closes LAB-12, LAB-13`), this reads the
 * Goal check row of `specs/issues/<ID>/SPEC.md`. Every `goals/…` path in that row must hold a file in
 * the PR's tree.
 *
 * To clear a failure, add the goal check. Or take the closing line out: `Refs LAB-12` links the
 * issue and leaves it open.
 *
 * It proves the check was written, NOT that it ran or passed. An issue with no spec, or a spec whose
 * row names no path (no goal check applies, or a package test stands in), passes. So does a PR with
 * no closing line, whatever its title says: early slices of an issue rightly land before its goal.
 *
 * It reads the description, so CI runs it on edits too (`.github/workflows/closing-goals.yml`).
 * Tests: `scripts/validate-closing-goals.test.mjs`. No dependencies, so CI runs it without an install.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

/** An issue id, bare, as a markdown link, or as a Linear URL. */
const ID = String.raw`(?:\[|https:\/\/linear\.app\/[^\s/]+\/issue\/)?[A-Z]{2,6}-\d+(?![\w-]*\d)[^\s,\])]*(?:\]\([^)\s]*\))?`;

/** A closing word, then one id or a list of them. `not` and `n't` before the word are read apart. */
const CLOSING = new RegExp(
  String.raw`(\bnot\s+|n['’]t\s+)?\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?|complete[sd]?)\b:?\s+(${ID}(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)${ID})*)`,
  "gi",
);

/** The issues a PR description closes. Comments and code are quotes, not instructions, so they're skipped. */
export function closedIssues(body) {
  const text = (body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
  const ids = new Set();
  for (const [, negated, list] of text.matchAll(CLOSING)) {
    if (negated) continue;
    for (const [id] of list.matchAll(/\b[A-Z]{2,6}-\d+\b/g)) ids.add(id);
  }
  return [...ids];
}

/** The `goals/…` directories in a spec's Goal check row: a suite, or one check in it. A file counts as its directory. */
export function goalPaths(spec) {
  const row = spec.split("\n").find((line) => /^\|\s*\*{0,2}Goal check\*{0,2}\s*\|/i.test(line));
  if (!row) return [];
  const paths = [...row.matchAll(/`(goals(?:\/[\w-]+){1,2})(?=[\/\s`])/g)].map(([, path]) => path);
  return [...new Set(paths)];
}

/**
 * The goal checks that are named and missing, as `{ id, path }`.
 *
 * @param readSpec An issue id to its SPEC.md text, or null when it has none.
 * @param hasFiles Whether a path holds a file in the PR's tree.
 */
export function missingGoals(body, readSpec, hasFiles) {
  return closedIssues(body).flatMap((id) =>
    goalPaths(readSpec(id) ?? "")
      .filter((path) => !hasFiles(path))
      .map((path) => ({ id, path })),
  );
}

function main() {
  const event = process.env.GITHUB_EVENT_PATH;
  const body = event ? JSON.parse(readFileSync(event, "utf8")).pull_request?.body : "";
  const missing = missingGoals(
    body,
    (id) => {
      const path = join(ROOT, "specs/issues", id, "SPEC.md");
      return existsSync(path) ? readFileSync(path, "utf8") : null;
    },
    (path) => execFileSync("git", ["ls-files", "--", `${path}/`], { cwd: ROOT, encoding: "utf8" }) !== "",
  );
  if (missing.length === 0) {
    const ids = closedIssues(body);
    console.log(`✓ no goal check is missing (closes: ${ids.join(", ") || "nothing"})`);
    return;
  }
  console.error("\n✗ This PR closes an issue whose goal check isn't in the repo:\n");
  for (const { id, path } of missing) {
    console.error(`    ${id}: its spec names ${path}/, which has no files here.`);
  }
  console.error(
    "\n  Either add the goal check, or change the closing line to `Refs <ID>` so the issue stays open." +
      "\n  If the check moved, name its new path in the spec's Goal check row." +
      "\n  Editing the description re-runs this.\n",
  );
  process.exitCode = 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
