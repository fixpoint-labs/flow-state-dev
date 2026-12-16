/**
 * Git diff inspection and alternate-harness candidate resolution for the Code
 * Reviewer plugin.
 */
import { existsSync } from "node:fs";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { GIT_TIMEOUT_MS, run } from "@flow-state-dev/workspace";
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

/** Run `git` in `cwd` with safe defaults and return stdout, or `null` if git cannot answer. */
async function gitText(cwd: string, args: readonly string[]): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  try {
    const out = await run("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      timeoutMs: GIT_TIMEOUT_MS,
    });
    return out.stdout;
  } catch {
    return null;
  }
}

/**
 * Inspect which files a completed coding task changed between `baseCommit` and
 * `HEAD` in `workspacePath`, plus any working-tree changes, and return the
 * filtered list of code files plus a bounded unified diff.
 */
export async function inspectTaskCodeDiff(options: {
  readonly workspacePath: string | null;
  readonly baseCommit: string | null;
  readonly codeFileExtensions: readonly string[];
}): Promise<TaskCodeDiff> {
  const { workspacePath, baseCommit, codeFileExtensions } = options;
  if (workspacePath === null || workspacePath.trim() === "" || !existsSync(workspacePath)) {
    return { allChangedFiles: [], codeFiles: [], diff: "", truncated: false };
  }

  const range = baseCommit !== null && baseCommit.trim() !== "" ? `${baseCommit.trim()}...HEAD` : "HEAD~1..HEAD";
  const nameOut = await gitText(workspacePath, ["diff", "--name-only", range]);
  const allChangedFiles = (nameOut ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  const codeFiles = filterCodeFiles(allChangedFiles, codeFileExtensions);
  if (codeFiles.length === 0) {
    return { allChangedFiles, codeFiles: [], diff: "", truncated: false };
  }

  const rawDiff = (await gitText(workspacePath, ["diff", range, "--", ...codeFiles])) ?? "";
  const truncated = rawDiff.length > MAX_DIFF_CHARS;
  const diff = truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncated at ${MAX_DIFF_CHARS} chars]` : rawDiff;
  return { allChangedFiles, codeFiles, diff, truncated };
}

/**
 * Resolve ordered alternate harness IDs configured in this host's `harnesses`
 * kit that differ from `codedHarness`.
 *
 * Reads the host's own `codeWith` session field schema (installed by the
 * `harnesses` kit) so only harnesses genuinely registered on this host are
 * considered, and never the harness that coded the original task.
 */
export async function selectAlternateHarnesses(
  installation: WorkerInstallation,
  codedHarness: string | null,
  preferredHarnesses: readonly string[],
): Promise<string[]> {
  const codeWith = installation.sessionFields?.codeWith;
  if (codeWith === undefined) return [];

  const excluded = codedHarness?.trim().toLowerCase() ?? null;
  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const raw of preferredHarnesses) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    if (excluded !== null && id.toLowerCase() === excluded) continue;
    const parsed = await codeWith.schema.safeParseAsync({ harness: id });
    if (parsed.success) candidates.push(id);
  }
  return candidates;
}
