/**
 * The closure's not-done-if sweep: each item a hit on this checkout that the
 * epic says must be gone, printed. PASS prints nothing but the items it could
 * not read mechanically, which it names as such in its evidence.
 *
 * Run:  pnpm tsx goals/coder-selection/runs-on-the-coder-that-was-picked/sweep.mts
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { REPO_ROOT, runGoal } from "../../lib/index.mts";

/** Lines `rg` finds for `pattern` under `paths`, or none. */
function rg(pattern: string | null, paths: string[], extra: string[] = []): string[] {
  const args = pattern === null ? [...extra, ...paths] : ["-n", "--no-heading", ...extra, pattern, ...paths];
  const ran = spawnSync("rg", args, { cwd: REPO_ROOT, encoding: "utf8" });
  if (ran.status === 2) throw new Error(`rg failed: ${ran.stderr}`);
  return (ran.stdout ?? "").split("\n").filter((line) => line.length > 0);
}

/** Code, not the specs and contributor notes that describe what was removed. */
const CODE = ["packages", "labs", "apps", "examples", "goals"];
const NOT_DOCS = ["-g", "!**/node_modules/**", "-g", "!**/*.md", "-g", "!goals/coder-selection/**"];

await runGoal(async (failures) => {
  const hit = (what: string, lines: string[]) => {
    if (lines.length > 0) failures.push(`${what}: ${lines.slice(0, 5).join(" | ")}${lines.length > 5 ? ` (+${lines.length - 5})` : ""}`);
  };
  hit("a `Coding harness:` line in Teammates", rg("Coding harness:", ["packages/teammates"], ["-g", "!**/node_modules/**"]));
  hit("a `coder.mts`", rg(null, CODE, ["--files", "-g", "**/coder.mts", "-g", "!**/node_modules/**"]));
  // A host's code, not a doc comment naming the API or the kit's own test of it.
  const comment = /^[^:]+:\d+:\s*(\*|\/\/)/;
  hit(
    "a host dropping the kit's coder flow",
    rg(String.raw`without\(workforce\.slots\.workerFlows, "coder"\)`, CODE, [...NOT_DOCS, "-g", "!**/test/**", "-g", "!**/*.{test,spec}.*"]).filter((line) => !comment.test(line)),
  );
  // The phase names the glossary retires are swept repo-wide by its own `phase-spec` rule (`check-retired-terms`); these are the rest.
  hit(
    "a retired name exported",
    rg(String.raw`export\s+(type\s+|interface\s+|const\s+|function\s+|\{[^}]*)?\b(harnessFeatureOf|namesHarnessFeature|needsProject)\b`, ["packages"], NOT_DOCS),
  );
  hit("`source` on the run record", rg(String.raw`^\s*(readonly\s+)?source\??:`, ["packages/harness-manager/src/run-record.ts"]));
  const coders = rg("^flow: *coder", ["packages/teammates"], ["-l", "-g", "WORKER.md"]);
  if (coders.length > 1) failures.push(`more than one coding worker in Teammates: ${coders.join(", ")}`);
  const glossary = readFileSync(`${REPO_ROOT}/docs/contributing/glossary.mjs`, "utf8");
  for (const term of ["Run settings", "Mode", "Session field", "Harness"]) {
    if (!glossary.includes(`term: "${term}"`)) failures.push(`the glossary has no entry "${term}"`);
  }
  return {
    failures,
    evidence:
      "swept: Coding harness line, coder.mts, host coder override, retired exports (the phase names by the glossary's check), run-record source, one Teammates coder, glossary terms · " +
      "not mechanized here: a second default-coder value in either app, the seam table's evidence lines, each child changeset's docs line",
  };
});
