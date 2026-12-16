/**
 * Git diff inspection and alternate-harness candidate resolution for the Code
 * Reviewer plugin.
 */
import { existsSync } from "node:fs";
import { readRunDiff, readRunFilePatch } from "@flow-state-dev/workspace";
import { filterCodeFiles } from "./schema";

/** Hard cap on inline diff text passed into review briefs so task payloads stay bounded. */
export const MAX_DIFF_CHARS = 24_000;

/** Result of inspecting a completed coding task's git checkout. */
export interface TaskCodeDiff {
  readonly allChangedFiles: readonly string[];
  readonly codeFiles: readonly string[];
  readonly diff: string;
  readonly truncated: boolean;
}

/** A commit id as a run's record holds it: hex only, so it can never read as a git option or a ref. */
const COMMIT_ID = /^[0-9a-f]{7,64}$/i;

const NO_DIFF: TaskCodeDiff = { allChangedFiles: [], codeFiles: [], diff: "", truncated: false };

/**
 * Inspect which files a completed coding task committed since `baseCommit` in
 * `workspacePath`, and return the filtered list of code files plus a bounded
 * unified diff. Uncommitted working-tree changes are not included.
 *
 * Reads through the workspace package's run-diff reads, which run none of the
 * commands a coding run can plant in its checkout's git config or attributes.
 * Both arguments must come from a trusted record (the harness hook payload or
 * the review record), never from task input; a `baseCommit` that isn't a hex
 * commit id reads as no diff.
 */
export async function inspectTaskCodeDiff(options: {
  readonly workspacePath: string | null;
  readonly baseCommit: string | null;
  readonly codeFileExtensions: readonly string[];
}): Promise<TaskCodeDiff> {
  const { workspacePath, codeFileExtensions } = options;
  const baseCommit = options.baseCommit?.trim() ?? "";
  if (workspacePath === null || workspacePath.trim() === "" || !existsSync(workspacePath) || !COMMIT_ID.test(baseCommit)) {
    return NO_DIFF;
  }

  // `baseRef` only has to be set: with a `baseCommit`, that commit alone is the base.
  const changed = await readRunDiff(workspacePath, "HEAD", baseCommit);
  if (!changed.verified) return NO_DIFF;
  const allChangedFiles = changed.files.map((file) => file.path);
  const codeFiles = filterCodeFiles(allChangedFiles, codeFileExtensions);

  let rawDiff = "";
  let truncated = false;
  for (const path of codeFiles) {
    if (rawDiff.length > MAX_DIFF_CHARS) break;
    const patch = await readRunFilePatch(workspacePath, "HEAD", baseCommit, path);
    if (patch.truncated) truncated = true;
    if (patch.patch !== "") rawDiff = rawDiff === "" ? patch.patch : `${rawDiff}\n${patch.patch}`;
  }
  if (rawDiff.length > MAX_DIFF_CHARS) truncated = true;
  const diff = truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncated at ${MAX_DIFF_CHARS} chars]` : rawDiff;
  return { allChangedFiles, codeFiles, diff, truncated };
}

/**
 * Order the installed harnesses a review may run on: `preferredHarnesses`
 * order, only ids the app has installed, never the harness that coded the
 * task. Readiness is checked when each one is tried.
 */
export function selectAlternateHarnesses(
  installed: readonly string[],
  codedHarness: string | null,
  preferredHarnesses: readonly string[],
): string[] {
  const excluded = codedHarness?.trim().toLowerCase() ?? null;
  const candidates: string[] = [];
  for (const raw of preferredHarnesses) {
    const id = raw.trim();
    if (id === "" || candidates.includes(id) || !installed.includes(id)) continue;
    if (excluded !== null && id.toLowerCase() === excluded) continue;
    candidates.push(id);
  }
  return candidates;
}
