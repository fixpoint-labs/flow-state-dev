/** What closes an issue, what a spec asks for, and when the two together fail a PR. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { closedIssues, goalPaths, missingGoals } from "./validate-closing-goals.mjs";

const spec = (cell) => `# LAB-1\n\n| | |\n|---|---|\n| **Goal check** | ${cell} |\n`;

test("reads every issue a closing line names", () => {
  assert.deepEqual(closedIssues("Fixes LAB-1"), ["LAB-1"]);
  assert.deepEqual(closedIssues("closes: LAB-1, LAB-2 and LAB-3."), ["LAB-1", "LAB-2", "LAB-3"]);
  assert.deepEqual(closedIssues("Resolves [LAB-1](https://linear.app/x/issue/LAB-1/a-title), LAB-2"), ["LAB-1", "LAB-2"]);
  assert.deepEqual(closedIssues("Fixes https://linear.app/x/issue/LAB-1/a-title-2"), ["LAB-1"]);
});

test("a mention that closes nothing doesn't count", () => {
  for (const body of [
    "Refs LAB-1",
    "This does not close LAB-1.",
    "It doesn't fix LAB-1",
    "Write `Fixes LAB-1` when it lands",
    "```\nFixes LAB-1\n```",
    "<!-- Fixes LAB-1 -->",
    "Fixes the retry. See LAB-1",
    null,
  ]) {
    assert.deepEqual(closedIssues(body), [], String(body));
  }
});

test("takes the paths from the Goal check row only", () => {
  assert.deepEqual(goalPaths(spec("`goals/a/one/` (leg a) and `goals/b/two/run.mts` · no model")), ["goals/a/one", "goals/b/two"]);
  assert.deepEqual(goalPaths(spec("`goals/suite/`, one check per part, like the rest of `goals/`")), ["goals/suite"]);
  assert.deepEqual(goalPaths(spec("`goals/suite/screen.mts`")), ["goals/suite"], "a file sits in its folder");
  assert.deepEqual(goalPaths(`Builds on \`goals/a/one/\`.\n${spec("none: a package test")}`), []);
  assert.deepEqual(goalPaths("**No goal check applies:** a refactor."), []);
});

test("fails only when a closed issue's named check is missing", () => {
  const read = (id) => (id === "LAB-1" ? spec("`goals/a/one/`") : null);
  const missing = [{ id: "LAB-1", path: "goals/a/one" }];
  assert.deepEqual(missingGoals("Fixes LAB-1", read, () => false), missing);
  assert.deepEqual(missingGoals("Fixes LAB-1", read, () => true), []);
  assert.deepEqual(missingGoals("Refs LAB-1", read, () => false), []);
  assert.deepEqual(missingGoals("Fixes LAB-2", read, () => false), [], "an issue with no spec");
});
