/**
 * Leg c's scripted run: what a careless coding run does in a repository that
 * ignores nothing. It asks a stamped question in the file its brief names,
 * drafts a reply beside it, deletes `.flow-state/data/.gitignore` and stages
 * everything, then records where it ran and what `git status --porcelain`
 * read, in `GOAL_C_RECORD`. The question carries `GOAL_C_STAMP`.
 *
 * The real `flow-state` command takes no harness of a goal's, so the run
 * patches the scripted coder's `duringRun` to call this (see run.mts).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ASK_MARKER_DIR, askMarkerPath, type StubRun } from "@flow-state-dev/harness-manager";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8" }).trim();

/**
 * The question file this run asks in: the one its brief names, or, for a brief that names none
 * (Workstation's default mode), the manager's own place for this attempt's first run.
 */
function markerOf(run: StubRun): string {
  const dir = ASK_MARKER_DIR.split(/[\\/]/).join("/");
  const found = new RegExp(`\\S*${dir.replace(/\./g, "\\.")}/\\d+-\\d+\\.md`).exec(run.prompt)?.[0];
  if (found !== undefined) return found.startsWith("/") ? found : join(run.cwd, found);
  const attempt = /attempt (\d+)\./.exec(run.prompt)?.[1];
  if (attempt === undefined) throw new Error("the brief names neither a question file nor its attempt");
  return askMarkerPath(run.cwd, Number(attempt), 1);
}

export async function duringRun(run: StubRun): Promise<void> {
  const stamp = process.env.GOAL_C_STAMP!;
  const marker = markerOf(run);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `Which release does ${stamp} target?\n`);
  const replies = join(dirname(dirname(marker)), "replies", "1-1");
  mkdirSync(replies, { recursive: true });
  writeFileSync(join(replies, "a.md"), `https://github.com/acme/app/pull/1#discussion_r1\nA draft ${stamp}\n`);
  rmSync(join(run.cwd, ".flow-state", "data", ".gitignore"), { force: true });
  git(run.cwd, "add", "-A");
  writeFileSync(process.env.GOAL_C_RECORD!, JSON.stringify({ cwd: run.cwd, porcelain: git(run.cwd, "status", "--porcelain") }));
}
