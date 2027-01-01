/**
 * `fsdev worktrees` — see and remove the git worktrees a workspace host made
 * for coding runs, from a terminal.
 *
 * Built on `@flow-state-dev/workspace`'s host: the listing is `list`, and
 * removal is `remove`, the one removal path (which also takes what Cursor and
 * Claude Code kept for the path, and prints what it left), so a terminal refuses exactly
 * what a session's Worktree menu refuses (uncommitted work, a worktree a run
 * is working in, a place being provisioned, a branch holding the only copy of
 * a commit unless forced).
 *
 * `--remove-merged` removes every worktree whose work has merged, through the
 * same `remove`, and keeps the rest, each named with its reason
 * (`removeMergedWorktrees`, which holds the proof). Branches are kept. It
 * fetches nothing: it judges against the refs the last fetch left, and says
 * which. With `--dry-run` it removes nothing. A worktree holding a file git
 * ignores that nothing rebuilds (a design mockup, say) is kept: only output
 * a build or an install makes again goes with one. `--remove <dir>` still takes
 * one such worktree, ignored files and all.
 *
 * The host's root is the argument. The repositories asked are each clone
 * under the root, each repository a host on this root listed (from the fetch
 * pins it kept there), and any `--repo`.
 *
 * `--serve <dir> --name <name>` starts, in the worktree at that directory, the
 * process a host on the root declared under that name (`startProcess`): the
 * host's, so it outlives this command, on a free port with its log. `--stop`
 * ends it. The listing shows each worktree's processes, port and log.
 *
 * `--preview` builds the preview instead (`buildPreview`): the primary
 * checkout of the repository this runs in moves to `preview/<user>`, every
 * in-flight branch merged in, and each one left out is named with its reason.
 * `--preview --status` reads the last build against the branches as they are
 * now, and changes nothing.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Command } from "commander";
import { claudeCodeStateRemover } from "@flow-state-dev/claude-code";
import { cursorStateRemover } from "@flow-state-dev/cursor";
import { DATA_DIR, FLOW_STATE_DIR, HARNESS_MANAGER_DIR } from "@flow-state-dev/core/flow-state-dir";
import {
  buildPreview,
  checkCommandsFrom,
  declaredProcesses,
  localWorkspaceHost,
  mergeTarget,
  previewStatus,
  removeMergedWorktrees,
  WorkspaceRefusedError,
  type HostProcess,
  type ListedWorktree,
  type PreviewBoot,
  type PreviewOptions,
  type PreviewReport,
  type PreviewStatus,
  type RemoveMergedReport,
  workMerged,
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
  /** Start the process `name` declares in the worktree at this directory. */
  serve?: string;
  /** Stop the process `name` in the worktree at this directory. */
  stop?: string;
  /** With `serve` or `stop`: the process's declared name. */
  name?: string;
  /** Print the listing as JSON. */
  json?: boolean;
  /** Remove every worktree whose work has merged, keeping its branch. */
  removeMerged?: boolean;
  /** With `removeMerged`, say what would be removed and remove nothing. */
  dryRun?: boolean;
  /** The `gh` to ask GitHub with. Default `gh` on `PATH`. */
  gh?: string;
  /** Build the preview in the primary checkout instead of listing. */
  preview?: boolean;
  /** With `preview`: report the last build against the branches now, and change nothing. */
  status?: boolean;
  /** With `preview`: the repository's primary checkout. Default: the one of the repository this runs in. */
  primary?: string;
  /** With `preview`: whose preview, `preview/<user>`. Default: this account's name. */
  user?: string;
  /** With `preview`: the branch it is cut from. Default `main`. */
  base?: string;
  /** With `preview`: each branch's checks, `;`-separated. */
  checks?: string;
  /** With `preview`: a module whose `PREVIEW_BOOTS` export lists the apps to boot on the merged tree. */
  boot?: string;
  /** With `preview`: branches that change a lockfile and come in anyway (the app is stopped). */
  optIn?: string[];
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

/** One line per worktree (dirty mark, branch, directory), then one per process running in it. */
function formatWorktrees(listed: readonly ListedWorktree[], running: readonly HostProcess[]): string {
  if (listed.length === 0) return "No worktrees.";
  return listed
    .flatMap((entry) => {
      const mark = entry.dirty === null ? "gone " : entry.dirty ? "dirty" : "clean";
      return [`${mark}  ${entry.branch ?? "(detached)"}  ${entry.cwd}`, ...running.filter((one) => one.cwd === entry.cwd).map(formatProcess)];
    })
    .join("\n");
}

/** A process, indented under its worktree: its name, port and log. */
function formatProcess(running: HostProcess): string {
  return `  ${running.name}  ${running.port === null ? "no port" : `port ${running.port}`}  log ${running.log}`;
}

/** One line per worktree the sweep judged, then what it judged against and how many GitHub wasn't asked about. */
function formatSweep(report: RemoveMergedReport): string {
  const label = { removed: "removed      ", "would-remove": "would remove ", kept: "kept         ", failed: "failed       " } as const;
  const lines = report.worktrees.flatMap((entry) => [
    `${label[entry.outcome]}${entry.worktree.branch ?? "(detached)"}  ${entry.reason}  ${entry.worktree.cwd}`,
    ...(entry.leftBehind ?? []).map((left) => `  left behind  ${left.path}  ${left.reason}`),
  ]);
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

/** The primary checkout of the repository `cwd` is in: the first worktree git lists. */
function primaryOf(cwd: string): string {
  const listed = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd, encoding: "utf8" });
  return listed.split("\n")[0]!.slice("worktree ".length);
}

/**
 * The boots a module declares, as its `PREVIEW_BOOTS` export, and the apps it
 * names as never booted (`PREVIEW_NOT_BOOTED`, into `notBooted`). Called by
 * the build once the primary holds the base, so a module in the repository is
 * read as the base has it.
 */
function bootsFrom(path: string, notBooted: string[]): () => Promise<PreviewBoot[]> {
  const href = pathToFileURL(resolve(path)).href;
  return async () => {
    const loaded = (await import(href)) as { PREVIEW_BOOTS?: unknown; PREVIEW_NOT_BOOTED?: unknown };
    if (!Array.isArray(loaded.PREVIEW_BOOTS)) throw new Error(`${path} has no PREVIEW_BOOTS array to boot.`);
    if (Array.isArray(loaded.PREVIEW_NOT_BOOTED)) notBooted.push(...(loaded.PREVIEW_NOT_BOOTED as string[]));
    return loaded.PREVIEW_BOOTS as PreviewBoot[];
  };
}

/** The build's report, one line per fact, as the person reads it. */
function formatPreview(report: PreviewReport): string {
  const short = (commit: string | null) => (commit ?? "gone").slice(0, 7);
  const why = (left: PreviewReport["leftOut"][number]): string => {
    const reason = left.reason;
    switch (reason.kind) {
      case "preview-commits":
        return `holds commits made on the preview (${reason.commits.join(", ")}): cut it from the base, not from the preview`;
      case "install-owed":
        return `changes ${reason.files.join(", ")}, install owed (stop the app and pass --opt-in ${left.branch} to bring it in)`;
      case "checks-red":
        return `checks red at ${short(left.tip)}: ${reason.failed.join(", ")}`;
      case "unchecked":
        return `unchecked at ${short(left.tip)}: ${reason.why}`;
      case "conflict":
        return `conflicts${reason.after.length === 0 ? "" : ` after ${reason.after.join(", ")}`} in ${reason.files.join(", ")}`;
      case "merge-failed":
        return `didn't merge: ${reason.why}`;
      case "boot":
        return `${reason.app} doesn't boot with it${reason.after.length === 0 ? "" : ` once it joins ${reason.after.join(", ")}`}: ${reason.why}`;
      case "missing":
        return "listed in preview.branch, but no such branch";
      default: {
        const unknown: never = reason;
        return `left out (${(unknown as { kind: string }).kind})`;
      }
    }
  };
  const lines = [`preview   ${report.branch} on ${short(report.head)}, base ${short(report.base)}`];
  if (report.keptPrevious !== null) {
    lines.push(`kept      ${report.keptPrevious.app} doesn't boot on the base itself (${report.keptPrevious.why}): the preview is where it was, and no branch was judged by its boot`);
  }
  for (const name of report.listed) lines.push(`listed    ${name} in preview.branch: the primary was on it (git config --unset preview.branch ${name} drops it)`);
  lines.push(`merged    ${report.merged.length === 0 ? "nothing" : report.merged.map((entry) => `${entry.branch} ${short(entry.tip)}`).join(", ")}`);
  for (const left of report.leftOut) lines.push(`left out  ${left.branch}: ${why(left)}`);
  if (report.landed.length > 0) lines.push(`landed    ${report.landed.join(", ")} (merged into the base, not in flight)`);
  if (report.notBootChecked !== null) lines.push(`not boot-checked: ${report.notBootChecked}`);
  if (report.installOwed.length > 0) lines.push(`install owed for ${report.installOwed.join(", ")}: run pnpm install in the primary, then restart the app`);
  for (const entry of report.notFullyShown) lines.push(`not shown ${entry.branch}: ${entry.why}; only its commits are in the preview`);
  return lines.join("\n");
}

/** The status, one line per fact. */
function formatStatus(status: PreviewStatus): string {
  if (status.lastBuild === null) return `${status.branch}: never built. fsdev worktrees <root> --preview builds it.`;
  const lines = [
    `preview   ${status.branch}${status.on ? "" : " (the primary is not on it)"}, built ${new Date(status.lastBuild.at).toISOString()} on base ${status.lastBuild.base.slice(0, 7)}`,
    `merged    ${status.lastBuild.merged.map((entry) => entry.branch).join(", ") || "nothing"}`,
  ];
  if (status.moved.length > 0) lines.push(`stale     moved since: ${status.moved.join(", ")}`);
  if (status.unseen.length > 0) lines.push(`stale     new in flight: ${status.unseen.join(", ")}`);
  if (status.handled) lines.push("changed   the preview moved since the build (a hand merge or commit)");
  return lines.join("\n");
}

/** Run the command. Returns the exit code. */
export async function executeWorktreesCommand(rootArg: string, options: WorktreesCommandOptions): Promise<number> {
  const root = resolve(rootArg);
  if (!existsSync(root)) {
    console.error(`${root} does not exist.`);
    return EXIT_INVALID_ARGS;
  }
  const declared = declaredProcesses(root);
  const host = localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [
      ...new Set([
        ...pinnedRepositories(root),
        ...(options.repo ?? []).map((path) => resolve(path)),
        ...(options.preview === true ? [options.primary === undefined ? primaryOf(process.cwd()) : resolve(options.primary)] : []),
      ]),
    ],
    source: () => ({ kind: "refused", reason: "listing-only", message: "fsdev worktrees provisions nothing." }),
    // What an app's host on this root declared, so --serve starts one by its name.
    ...(Object.keys(declared).length === 0 ? {} : { processes: declared }),
    // A removal takes what Cursor and Claude Code kept for the path, under this account's home, as their runs do by default.
    onRemoved: [cursorStateRemover(), claudeCodeStateRemover()],
  });
  if ((options.serve !== undefined || options.stop !== undefined) && options.name === undefined) {
    console.error("--serve and --stop name the process with --name.");
    return EXIT_INVALID_ARGS;
  }
  if (options.removeMerged === true && (options.remove !== undefined || options.deleteBranch === true || options.force === true)) {
    console.error("--remove-merged removes by proof and always keeps branches: it takes no --remove, --delete-branch or --force.");
    return EXIT_INVALID_ARGS;
  }
  if (options.dryRun === true && options.removeMerged !== true) {
    console.error("--dry-run goes with --remove-merged.");
    return EXIT_INVALID_ARGS;
  }
  try {
    if (options.preview === true) {
      const primary = options.primary === undefined ? primaryOf(process.cwd()) : resolve(options.primary);
      // The one proof of merged, as --remove-merged asks it: a merged branch is not in flight.
      const target = await mergeTarget(root, primary, options.gh === undefined ? {} : { gh: options.gh });
      const github = target.github === null ? null : { repository: target.github, ...(options.gh !== undefined ? { gh: options.gh } : {}) };
      const notBooted: string[] = [];
      const previewOptions: PreviewOptions = {
        host,
        primary,
        // Only against a trusted tip of the default branch; with none, no branch is proved merged and all stay in flight.
        merged: async (branch) => target.commit !== null && (await workMerged({ repository: primary, branch, defaultRef: target.commit, github })).merged,
        user: options.user ?? userInfo().username,
        ...(options.base === undefined ? {} : { baseRef: options.base }),
        ...(options.checks === undefined ? {} : { checks: checkCommandsFrom(options.checks, "--checks") ?? [] }),
        ...(options.boot === undefined ? {} : { boots: bootsFrom(options.boot, notBooted) }),
        ...(options.optIn === undefined ? {} : { optIn: options.optIn }),
        holder: `fsdev worktrees --preview (pid ${process.pid})`,
      };
      if (options.status === true) {
        const status = await previewStatus(previewOptions);
        console.log(options.json === true ? JSON.stringify(status, null, 2) : formatStatus(status));
        return EXIT_SUCCESS;
      }
      const report = await buildPreview(previewOptions);
      console.log(options.json === true ? JSON.stringify(report, null, 2) : formatPreview(report));
      if (options.json !== true && notBooted.length > 0) {
        console.log(`not boot-checked: ${notBooted.join(", ")} (a boot would write what the running app reads)`);
      }
      return EXIT_SUCCESS;
    }
    if (options.removeMerged === true) {
      const report = await removeMergedWorktrees(host, {
        dryRun: options.dryRun === true,
        exclude: [process.cwd()],
        // A worktree holding any other file git ignores stays: nobody looked at it. A run's own files go with it.
        rebuildable: [`${FLOW_STATE_DIR}/${DATA_DIR}/${HARNESS_MANAGER_DIR}`],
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
      for (const left of removed.leftBehind) console.log(`left behind  ${left.path}  ${left.reason}`);
      return EXIT_SUCCESS;
    }
    if (options.serve !== undefined) {
      const running = await host.startProcess!({ cwd: options.serve }, options.name!);
      console.log(`Running ${running.name} in ${running.cwd}, ${running.port === null ? "no port" : `port ${running.port}`}, log ${running.log}.`);
      return EXIT_SUCCESS;
    }
    if (options.stop !== undefined) {
      const stopped = await host.stopProcess!({ cwd: options.stop }, options.name!);
      console.log(stopped ? `Stopped ${options.name} in ${options.stop}.` : `No ${options.name} runs in ${options.stop}.`);
      return EXIT_SUCCESS;
    }
    const listed = await host.list!();
    const running = await host.processes!();
    console.log(
      options.json === true
        ? JSON.stringify(listed.map((entry) => ({ ...entry, processes: running.filter((one) => one.cwd === entry.cwd) })), null, 2)
        : formatWorktrees(listed, running),
    );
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
    .description("List the worktrees a workspace host made for coding runs and what runs in them, start or stop a process in one, remove one, remove those whose work merged, or build the preview of them all")
    .argument("<root>", "The workspace host's root directory")
    .option("--repo <path...>", "Repositories on this machine to ask, beside those the root's pins name")
    .option("--remove <dir>", "Remove the worktree at this directory")
    .option("--delete-branch", "With --remove, delete its branch too")
    .option("--force", "With --delete-branch, delete a branch holding the only copy of a commit")
    .option("--remove-merged", "Remove every worktree whose work merged (a merged pull request or a merge commit), keeping its branch")
    .option("--dry-run", "With --remove-merged, say what would be removed and remove nothing")
    .option("--gh <path>", "The gh to ask GitHub with, for --remove-merged and --preview (default: gh on PATH)")
    .option("--serve <dir>", "Start the process --name names (one a host on the root declared) in the worktree at this directory")
    .option("--stop <dir>", "Stop the process --name names in the worktree at this directory")
    .option("--name <name>", "With --serve or --stop, the process's declared name")
    .option("--json", "Print the listing, or the sweep, as JSON")
    .option("--preview", "Build the preview: the primary checkout on preview/<user>, every in-flight branch merged")
    .option("--status", "With --preview, report the last build against the branches now, and change nothing")
    .option("--primary <dir>", "With --preview, the repository's primary checkout (default: the one this runs in)")
    .option("--user <name>", "With --preview, whose preview: preview/<user> (default: this account's name)")
    .option("--base <ref>", "With --preview, the branch the preview is cut from (default: main)")
    .option("--checks <commands>", "With --preview, each branch's checks, ';'-separated, run at its tip")
    .option("--boot <module>", "With --preview, a module whose PREVIEW_BOOTS export lists the apps to boot on the merged tree")
    .option("--opt-in <branch...>", "With --preview, lockfile-changing branches to bring in anyway (the app is stopped)")
    .action(async (root: string, options: WorktreesCommandOptions) => {
      process.exitCode = await executeWorktreesCommand(root, options);
    });
}
