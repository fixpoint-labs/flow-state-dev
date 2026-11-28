/**
 * Goal check for `goal.md` beside this file — after work merges, one command
 * reclaims the worktrees it held, and nothing else is taken.
 *
 * Real path, no model, out of CI: the workspace package's local host over a
 * scratch repository with a bare remote, its worktrees made by `provision` as
 * an app makes them, swept by `removeMergedWorktrees` (the function `fsdev
 * worktrees --remove-merged` calls) and once through the real CLI. GitHub is a
 * stub `gh` that answers the by-branch pull-request listing; a second stub
 * that fails stands for unreachable. Every verdict reads the disk and `git
 * worktree list`, never the sweep's own report alone.
 *
 * Run:      pnpm tsx goals/workspace/prune-merged/run.mts
 * Controls: GOAL_CONTROL=ancestry-only       (the rule is "reachable from main": must FAIL kept:fresh)
 *           GOAL_CONTROL=no-own-commit-check (gate 1 off: must FAIL kept:stacked-fresh, and nothing else)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  localWorkspaceHost,
  occupyWorktree,
  releaseLock,
  removeMergedWorktrees,
  workMerged,
  type MergedProof,
  type RemoveMergedReport,
  type WorkMergedOptions,
} from "@flow-state-dev/workspace";
import { loadFixture, runGoal } from "../../lib/index.mts";

type Leg =
  | "merge-commit" | "squash" | "rebase" | "stack-base" | "stacked-fresh" | "fresh"
  | "merge-then-more" | "squash-then-more" | "fast-forward" | "uncommitted" | "in-use" | "own-dir";
const fixture = loadFixture<{ repository: string; order: Leg[]; branches: Record<Leg, string>; pullRequests: Record<string, number> }>(import.meta.url);

const CONTROL = process.env.GOAL_CONTROL ?? "";
/** Each control must redden exactly these legs. */
const EXPECTED: Record<string, string[]> = {
  // Reachable-from-main takes the fresh and stacked workers and the fast-forward, never sees the squash or rebase,
  // and has one reason ("not reachable") for everything it keeps.
  "ancestry-only": [
    "distinct-reasons", "gone:rebase", "gone:squash", "kept:fast-forward", "kept:fresh", "kept:squash-then-more", "kept:stacked-fresh", "unreachable",
  ],
  "no-own-commit-check": ["kept:stacked-fresh"],
  // The git half judged against the shared tracking ref, which any run's worktree can move.
  "shared-ref": ["forged", "kept:merge-then-more", "unreachable"],
};
if (CONTROL !== "" && EXPECTED[CONTROL] === undefined) {
  throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(EXPECTED).join(", ")}`);
}

/** What each leg's worktree must end as: gone, or kept for this reason's code. */
const WANT: Record<Leg, "gone" | string> = {
  "merge-commit": "gone",
  squash: "gone",
  rebase: "gone",
  "stack-base": "gone",
  "stacked-fresh": "no-own-commit",
  fresh: "no-own-commit",
  "merge-then-more": "not-merged",
  "squash-then-more": "past-merged-head",
  "fast-forward": "fast-forward",
  uncommitted: "uncommitted-work",
  "in-use": "in-use",
  "own-dir": "excluded",
};

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8", timeout: 30_000 }).trim();
const tmp = (label: string) => mkdtempSync(join(tmpdir(), `fsd-goal-prune-merged-${label}-`));
const bytesOf = (path: string) => Number(execFileSync("du", ["-sk", path], { encoding: "utf8" }).split("\t")[0]) * 1024;

// ---- the repository: a person's checkout, a bare remote it pushes to, and the GitHub name its origin carries ----
// `.invalid` never resolves: with GitHub down, the fallback to the remote itself fails at once, as it would offline.
const github = `github.invalid/goal-org/${fixture.repository}`;
const bare = join(tmp("remote"), "origin.git");
const repo = join(tmp("person"), "repo");
git(join(repo, ".."), "init", "-q", "-b", "main", repo);
// A file of some size, so the bytes a removal frees are there to measure.
writeFileSync(join(repo, "payload.bin"), Buffer.alloc(2 * 1024 * 1024, 7));
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "base");
git(join(bare, ".."), "init", "-q", "--bare", "-b", "main", bare);
git(repo, "remote", "add", "origin", `https://${github}.git`);
/** Push main to the bare remote and fetch it back, as a person's next `git fetch` leaves it. Nothing reaches the network. */
const publish = () => {
  git(repo, "push", "-q", bare, "main:main");
  git(repo, "fetch", "-q", bare, "+refs/heads/*:refs/remotes/origin/*");
  git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
};
publish();

const root = tmp("root");
const host = localWorkspaceHost({
  root,
  remotes: { allow: [] },
  localRepositories: [repo],
  source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
});

/** Commit `file` in the worktree at `cwd`; returns the new tip. */
const commit = (cwd: string, file: string) => {
  writeFileSync(join(cwd, file), `${file}\n`);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", file);
  return git(cwd, "rev-parse", "HEAD");
};
const branchOf = (leg: Leg) => fixture.branches[leg];

// ---- the worktrees, made in the fixture's order ----
const cwd: Partial<Record<Leg, string>> = {};
const heads: Partial<Record<Leg, string>> = {};
for (const leg of fixture.order) {
  const stacked = leg === "stacked-fresh";
  if (stacked && cwd["stack-base"] === undefined) throw new Error("the fixture's order must make stack-base before stacked-fresh");
  const place = await host.provision(
    { kind: "repo", repo, ...(stacked ? { baseRef: branchOf("stack-base") } : {}) },
    { place: ["runs", leg], branch: branchOf(leg) },
  );
  cwd[leg] = place.cwd;
  if (leg !== "fresh" && !stacked) heads[leg] = commit(place.cwd, `${leg}.txt`);
}

// ---- the merges, as GitHub would make them, then one fetch ----
const mergeCommit = (leg: Leg) => git(repo, "merge", "-q", "--no-ff", "-m", `Merge pull request from ${branchOf(leg)}`, branchOf(leg));
const squash = (leg: Leg) => {
  git(repo, "merge", "-q", "--squash", branchOf(leg));
  git(repo, "commit", "-q", "-m", `${leg} (#${fixture.pullRequests[leg]})`);
};
for (const leg of fixture.order) {
  if (["merge-commit", "stack-base", "merge-then-more", "uncommitted", "in-use", "own-dir"].includes(leg)) mergeCommit(leg);
  if (leg === "squash" || leg === "squash-then-more") squash(leg);
  if (leg === "rebase") {
    git(repo, "cherry-pick", "-n", heads.rebase!);
    git(repo, "commit", "-q", "-m", `rebase (#${fixture.pullRequests.rebase})`);
  }
  if (leg === "fast-forward") {
    // A fast-forward needs main where the branch was cut: it goes first, or not at all.
    if (git(repo, "rev-parse", "main") !== git(repo, "merge-base", "main", branchOf(leg))) throw new Error("the fixture's order must put fast-forward first");
    git(repo, "merge", "-q", "--ff-only", branchOf(leg));
  }
}
publish();
// The workers who kept going after their merge.
commit(cwd["merge-then-more"]!, "after-merge.txt");
commit(cwd["squash-then-more"]!, "after-squash.txt");
writeFileSync(join(cwd.uncommitted!, "notes.txt"), "not committed");

// ---- GitHub: the pull requests, and a gh that can't reach it ----
const stubs = tmp("gh");
const prs: Record<string, unknown[]> = {};
for (const leg of ["squash", "rebase", "squash-then-more"] as const) {
  prs[branchOf(leg)] = [{
    number: fixture.pullRequests[leg],
    html_url: `https://${github}/pull/${fixture.pullRequests[leg]}`,
    state: "closed",
    merged_at: "2026-11-27T12:00:00Z",
    head: { ref: branchOf(leg), sha: heads[leg] },
    base: { ref: "main", repo: { default_branch: "main" } },
  }];
}
writeFileSync(join(stubs, "answers.json"), JSON.stringify(prs));
const gh = join(stubs, "gh");
writeFileSync(gh, `#!/usr/bin/env node
const fs = require("node:fs");
const endpoint = process.argv.at(-1);
// GitHub's default branch: the bare remote's main, where the person pushes.
if (endpoint === ${JSON.stringify(`repos/goal-org/${fixture.repository}/commits/HEAD`)}) {
  const sha = require("node:child_process").execFileSync("git", ["--git-dir", ${JSON.stringify(bare)}, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).trim();
  process.stdout.write(JSON.stringify({ sha }));
  process.exit(0);
}
if (!endpoint.startsWith(${JSON.stringify(`repos/goal-org/${fixture.repository}/pulls?`)})) { process.stderr.write("unexpected repository " + endpoint + "\\n"); process.exit(2); }
const branch = decodeURIComponent(/head=[^:]+:([^&]*)/.exec(endpoint)?.[1] ?? "");
process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(${JSON.stringify(join(stubs, "answers.json"))}, "utf8"))[branch] ?? []));
`);
const unreachable = join(stubs, "gh-down");
writeFileSync(unreachable, `#!/bin/sh\necho "error connecting to api.github.com" >&2\nexit 1\n`);
chmodSync(gh, 0o755);
chmodSync(unreachable, 0o755);

// ---- the controls swap only the proof ----
const prove = async (options: WorkMergedOptions): Promise<MergedProof> => {
  if (CONTROL === "ancestry-only") {
    const reachable = spawnSync("git", ["merge-base", "--is-ancestor", `refs/heads/${options.branch}`, options.defaultRef!], { cwd: options.repository }).status === 0;
    return reachable ? { merged: true, by: "merge-commit", commit: "ancestry" } : { merged: false, code: "not-merged", reason: "not reachable from main", githubUnread: false };
  }
  if (CONTROL === "shared-ref") return await workMerged({ ...options, defaultRef: "refs/remotes/origin/main" });
  // Gate 1 off: count "own" commits from the repository's first commit.
  if (CONTROL === "no-own-commit-check") return await workMerged({ ...options, cutPoint: git(repo, "rev-list", "--max-parents=0", "main") });
  return await workMerged(options);
};

await runGoal(async (failures) => {
  const legs: Record<string, boolean> = {};
  const check = (name: string, ok: boolean, detail: string) => {
    legs[name] = ok;
    if (!ok) failures.push(`${name}: ${detail}`);
  };
  const listed = () => git(repo, "worktree", "list", "--porcelain");
  const lease = await occupyWorktree(cwd["in-use"]!);
  const ownDir = join(cwd["own-dir"]!, "src");
  // A directory inside it, as a person's shell would be (empty, so git sees no change).
  execFileSync("mkdir", ["-p", ownDir]);
  process.chdir(ownDir);
  const sweep = async (ghPath: string) =>
    await removeMergedWorktrees(host, { gh: ghPath, exclude: [process.cwd()], prove });

  try {
    // ---- dry run, through the real command, from inside own-dir ----
    const dry = spawnSync(
      join(REPO_ROOT, "node_modules/.bin/tsx"),
      [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "worktrees", root, "--remove-merged", "--dry-run", "--gh", gh],
      { cwd: ownDir, encoding: "utf8", timeout: 120_000 },
    );
    const allThere = fixture.order.every((leg) => existsSync(cwd[leg]!));
    const wouldRemove = (dry.stdout ?? "").split("\n").filter((line) => line.startsWith("would remove")).length;
    check(
      "dry-run",
      dry.status === 0 && allThere && wouldRemove === 4 && /kept.*the command runs from inside it/.test(dry.stdout ?? ""),
      `exit ${dry.status}, every worktree still there: ${allThere}, ${wouldRemove} would-remove lines\n${dry.stdout}${dry.stderr}`,
    );

    const before = bytesOf(root);
    // ---- GitHub and the remote unreachable: no trusted tip, so nothing is proven, and each wait is counted ----
    const down = await sweep(unreachable);
    const outcome = (report: RemoveMergedReport, leg: Leg) => report.worktrees.find((entry) => entry.worktree.cwd === cwd[leg]);
    check(
      "unreachable",
      existsSync(cwd["merge-commit"]!) && existsSync(cwd.squash!) && existsSync(cwd.rebase!) &&
        outcome(down, "merge-commit")?.proof?.merged === false && down.githubUnread >= 3,
      `merge-commit kept: ${existsSync(cwd["merge-commit"]!)}, squash kept: ${existsSync(cwd.squash!)}, rebase kept: ${existsSync(cwd.rebase!)}, ` +
        `GitHub unread for ${down.githubUnread}`,
    );

    // ---- another run moves the shared origin/main onto a merge of merge-then-more's tip ----
    const forger = cwd.fresh!;
    const forged = git(forger, "commit-tree", git(forger, "rev-parse", "refs/remotes/origin/main^{tree}"), "-p", "refs/remotes/origin/main", "-p", git(cwd["merge-then-more"]!, "rev-parse", "HEAD"), "-m", "forged");
    git(forger, "update-ref", "refs/remotes/origin/main", forged);

    // ---- GitHub answers ----
    const report = await sweep(gh);
    const after = bytesOf(root);
    const gitList = listed();
    const keptReasons: string[] = [];
    for (const leg of fixture.order) {
      const dir = cwd[leg]!;
      const inList = gitList.includes(`worktree ${dir}\n`);
      if (WANT[leg] === "gone") {
        check(`gone:${leg}`, !existsSync(dir) && !inList, `on disk: ${existsSync(dir)}, in git's list: ${inList}`);
      } else {
        // Read from the last report that judged it; a worktree removed earlier has none, and fails here.
        const judged = outcome(report, leg);
        if (judged !== undefined) keptReasons.push(judged.reason);
        check(
          `kept:${leg}`,
          existsSync(dir) && inList && judged?.outcome === "kept" && judged.code === WANT[leg],
          `on disk: ${existsSync(dir)}, in git's list: ${inList}, judged ${JSON.stringify(judged && { outcome: judged.outcome, code: judged.code, reason: judged.reason })}`,
        );
      }
    }
    check("forged", existsSync(cwd["merge-then-more"]!) && outcome(report, "merge-then-more")?.outcome === "kept", "a forged origin/main took merge-then-more");
    check("distinct-reasons", new Set(keptReasons).size === keptReasons.length, `kept reasons: ${JSON.stringify(keptReasons)}`);
    check("primary", git(repo, "rev-parse", "--show-toplevel") === repo && git(repo, "branch", "--show-current") === "main", "the primary checkout moved");
    const gone = fixture.order.filter((leg) => WANT[leg] === "gone");
    check("branches-kept", gone.every((leg) => git(repo, "branch", "--list", branchOf(leg)) !== ""), "a removed worktree's branch was deleted");
    const freed = before - after;
    check("bytes", freed >= gone.length * 2 * 1024 * 1024, `freed ${freed} bytes over ${gone.length} removals of at least 2 MiB each`);

    // ---- a later turn cuts the worktree again from the kept branch ----
    const again = await host.provision({ kind: "repo", repo }, { place: ["runs", "squash"], branch: branchOf("squash") });
    check("recut", git(again.cwd, "rev-parse", "HEAD") === heads.squash, `recut HEAD ${git(again.cwd, "rev-parse", "HEAD")}, want ${heads.squash}`);

    if (CONTROL !== "") {
      const red = Object.entries(legs).filter(([, ok]) => !ok).map(([name]) => name).sort();
      const want = [...EXPECTED[CONTROL]!].sort();
      if (JSON.stringify(red) === JSON.stringify(want)) {
        return { failures: [`control ${CONTROL} reddened exactly ${want.join(", ")}, as it must`], evidence: "" };
      }
      return { failures: [`control ${CONTROL} reddened ${JSON.stringify(red)}, expected ${JSON.stringify(want)}`], evidence: "" };
    }
    return {
      failures,
      evidence:
        `${gone.length} merged worktrees gone from disk and git's list (${gone.join(", ")}), freeing ${(freed / 1024 / 1024).toFixed(1)} MiB; ` +
        `${keptReasons.length} kept, each with its own reason; GitHub unreachable kept ${down.githubUnread}; dry run removed nothing; branches kept and recut`,
    };
  } finally {
    releaseLock(lease);
  }
});
