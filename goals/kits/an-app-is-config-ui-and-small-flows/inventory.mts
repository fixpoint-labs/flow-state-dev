/** `git grep` over the checkout, for the goal's rules that read source. */
import { execFileSync } from "node:child_process";
import { REPO_ROOT } from "../../lib/index.mts";

/** `git grep` lines matching `pattern` in `paths`; a grep that errors fails the run rather than reading as no match. */
export function grepRepo(pattern: string, paths: string[]): string[] {
  try {
    return execFileSync("git", ["grep", "-nE", pattern, "--", ...paths], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 1 << 24 }).split("\n").filter(Boolean);
  } catch (error) {
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
}
