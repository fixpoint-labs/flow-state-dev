/**
 * `fsdev worktrees` — see and remove the git worktrees a workspace host made
 * for coding runs, from a terminal.
 *
 * Built on `@flow-state-dev/workspace`'s host: the listing is `list`, and
 * removal is `remove`, the one removal path, so a terminal refuses exactly
 * what a session's Worktree menu refuses (uncommitted work, a worktree a run
 * is working in, a place being provisioned, a branch holding the only copy of
 * a commit unless forced).
 *
 * `--remove-merged` removes every worktree whose work has merged, through the
 * same `remove`, and keeps the rest, each named with its reason
 * (`removeMergedWorktrees`, which holds the proof). Branches are kept. It
 * fetches nothing: it judges against the refs the last fetch left, and says
 * which. With `--dry-run` it removes nothing.
 *
 * The host's root is the argument. The repositories asked are each clone
 * under the root, each repository a host on this root listed (from the fetch
 * pins it kept there), and any `--repo`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import {
  localWorkspaceHost,
  removeMergedWorktrees,
  WorkspaceRefusedError,
  type ListedWorktree,
  type RemoveMergedReport,
} from "@flow-state-dev/workspace";
import { EXIT_EXECUTION_ERROR, EXIT_INVALID_ARGS, EXIT_SUCCESS } from "../exit-codes";

/** Where a host keeps the fetch pins of each repository it listed. */
const FETCH_PINS_DIR = ".fetch-pins";

/** Options for {@link executeWorktreesCommand}. */
export interface WorktreesCommandOptions {
  /** Repositories on this machine to ask, beside those the root's pins name. */
  repo?: string[];
  /** Remove the worktree at this directory instead of listing. */
  remove?: string;
  /** With `remove`, delete its branch too. */
  deleteBranch?: boolean;
  /** With `deleteBranch`, delete a branch holding the only copy of a commit. */
  force?: boolean;
  /** Print the listing as JSON. */
  json?: boolean;
  /** Remove every worktree whose work has merged, keeping its branch. */
  removeMerged?: boolean;
  /** With `removeMerged`, say what would be removed and remove nothing. */
  dryRun?: boolean;
  /** The `gh` to ask GitHub with. Default `gh` on `PATH`. */
  gh?: string;
}

/** The repositories hosts on `root` listed, as their pin files name them. */
function pinnedRepositories(root: string): string[] {
  const dir = join(root, FETCH_PINS_DIR);
  if (!existsSync(dir)) return [];
  const repos: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const repo = (JSON.parse(readFileSync(join(dir, name), "utf8")) as { repo?: unknown }).repo;
      if (typeof repo === "string" && existsSync(repo)) repos.push(repo);
    } catch {
      // A pin file that can't be read names no repository.
    }
  }
  return repos;
}

/** One line per worktree: dirty mark, branch, directory. */
function formatWorktrees(listed: readonly ListedWorktree[]): string {
  if (listed.length === 0) return "No worktrees.";
  return listed
    .map((entry) => {
      const mark = entry.dirty === null ? "gone " : entry.dirty ? "dirty" : "clean";
      return `${mark}  ${entry.branch ?? "(detached)"}  ${entry.cwd}`;
    })
    .join("\n");
}

/** One line per worktree the sweep judged, then what it judged against and how many GitHub wasn't asked about. */
function formatSweep(report: RemoveMergedReport): string {
  const label = { removed: "removed      ", "would-remove": "would remove ", kept: "kept         ", failed: "failed       " } as const;
  const lines = report.worktrees.map(
    (entry) => `${label[entry.outcome]}${entry.worktree.branch ?? "(detached)"}  ${entry.reason}  ${entry.worktree.cwd}`,
  );
  if (lines.length === 0) lines.push("No worktrees.");
  for (const target of report.judgedAgainst) {
    lines.push(
      `Judged ${target.repository} against ${target.commit === null ? target.defaultRef : `${target.defaultRef} at ${target.commit.slice(0, 12)}`}` +
        (target.github === null ? ", with no GitHub repository named." : ` and GitHub ${target.github}.`),
    );
  }
  if (report.githubUnread > 0) {
    lines.push(`${report.githubUnread} kept worktree${report.githubUnread === 1 ? "" : "s"} could not be read on GitHub.`);
  }
  lines.push("A session attached to a removed worktree fails its next turn; this command can't see attachments.");
  return lines.join("\n");
}

/** Run the command. Returns the exit code. */
export async function executeWorktreesCommand(rootArg: string, options: WorktreesCommandOptions): Promise<number> {
  const root = resolve(rootArg);
  if (!existsSync(root)) {
    console.error(`${root} does not exist.`);
    return EXIT_INVALID_ARGS;
  }
  const host = localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [...new Set([...pinnedRepositories(root), ...(options.repo ?? []).map((path) => resolve(path))])],
    source: () => ({ kind: "refused", reason: "listing-only", message: "fsdev worktrees provisions nothing." }),
  });
  if (options.removeMerged === true && (options.remove !== undefined || options.deleteBranch === true || options.force === true)) {
    console.error("--remove-merged removes by proof and always keeps branches: it takes no --remove, --delete-branch or --force.");
    return EXIT_INVALID_ARGS;
  }
  if (options.dryRun === true && options.removeMerged !== true) {
    console.error("--dry-run goes with --remove-merged.");
    return EXIT_INVALID_ARGS;
  }
  try {
    if (options.removeMerged === true) {
      const report = await removeMergedWorktrees(host, {
        dryRun: options.dryRun === true,
        exclude: [process.cwd()],
        ...(options.gh !== undefined ? { gh: options.gh } : {}),
      });
      console.log(options.json === true ? JSON.stringify(report, null, 2) : formatSweep(report));
      // Only a removal it had proven, failing for a reason other than a refusal, fails the command.
      return report.worktrees.some((entry) => entry.outcome === "failed") ? EXIT_EXECUTION_ERROR : EXIT_SUCCESS;
    }
    if (options.remove !== undefined) {
      const removed = await host.remove!(
        { cwd: options.remove },
        { deleteBranch: options.deleteBranch === true, force: options.force === true },
      );
      console.log(
        `Removed ${removed.cwd}` +
          (removed.branch === null ? "." : removed.branchDeleted ? ` and deleted branch ${removed.branch}.` : `; branch ${removed.branch} kept.`),
      );
      return EXIT_SUCCESS;
    }
    const listed = await host.list!();
    console.log(options.json === true ? JSON.stringify(listed, null, 2) : formatWorktrees(listed));
    return EXIT_SUCCESS;
  } catch (error) {
    console.error(error instanceof WorkspaceRefusedError ? `Refused (${error.reason}): ${error.message}` : String((error as Error).message ?? error));
    return EXIT_EXECUTION_ERROR;
  }
}

/** Register `fsdev worktrees`. */
export function registerWorktreesCommand(program: Command): void {
  program
    .command("worktrees")
    .description("List the worktrees a workspace host made for coding runs, remove one, or remove those whose work merged")
    .argument("<root>", "The workspace host's root directory")
    .option("--repo <path...>", "Repositories on this machine to ask, beside those the root's pins name")
    .option("--remove <dir>", "Remove the worktree at this directory")
    .option("--delete-branch", "With --remove, delete its branch too")
    .option("--force", "With --delete-branch, delete a branch holding the only copy of a commit")
    .option("--remove-merged", "Remove every worktree whose work merged (a merged pull request or a merge commit), keeping its branch")
    .option("--dry-run", "With --remove-merged, say what would be removed and remove nothing")
    .option("--gh <path>", "The gh to ask GitHub with (default: gh on PATH)")
    .option("--json", "Print the listing, or the sweep, as JSON")
    .action(async (root: string, options: WorktreesCommandOptions) => {
      process.exitCode = await executeWorktreesCommand(root, options);
    });
}
