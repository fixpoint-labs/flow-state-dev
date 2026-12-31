/**
 * The proof that a worktree's work merged, and the sweep that removes the
 * worktrees whose work has.
 *
 * What a person relies on: a worktree is taken only on proof its work merged
 * (a merge commit, or a pull request merged into the default branch with
 * nothing past its head), so a worker that has just started, one stacked on a
 * merged branch, one that kept working after its merge and one merged by
 * fast-forward are all kept, each with its own reason; a failed GitHub read is
 * never proof; an open pull request keeps a branch git calls merged; every
 * removal is the host's, so its refusals stand and the sweep goes on; and the
 * branch survives, so a later turn can cut the worktree again.
 *
 * Git is real. GitHub is a stub `gh` that answers the by-branch listing.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localWorkspaceHost } from "../src/local-host";
import { removeMergedWorktrees, workMerged } from "../src/merged";
import { occupyWorktree } from "../src/occupancy";
import { releaseLock } from "../src/lock";
import { createRemote, git, tempDir } from "./git-fixtures";

const DEFAULT = "refs/remotes/origin/main";
// `.invalid` never resolves, so a fallback to the remote itself fails at once and reaches no network.
const GITHUB = "github.invalid/acme/widgets";

/** A working repository whose `origin` names a GitHub repository, its `origin/main` set by hand (nothing is fetched). */
function repository(): string {
  const repo = join(tempDir("merged"), "repo");
  git(join(repo, ".."), "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "base");
  git(repo, "remote", "add", "origin", `https://${GITHUB}.git`);
  publish(repo);
  git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", DEFAULT);
  return repo;
}

/** What a fetch would leave: `origin/main` at local `main`. */
function publish(repo: string): void {
  git(repo, "update-ref", DEFAULT, "refs/heads/main");
}

/** Commit `file` on whatever `cwd` has checked out; returns the commit. */
function commit(cwd: string, file: string): string {
  writeFileSync(join(cwd, file), `${file}\n`);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", file);
  return git(cwd, "rev-parse", "HEAD");
}

/** A branch cut from `from` with `count` commits of its own, made in the primary checkout, which returns to main. */
function branch(repo: string, name: string, count: number, from = "main"): string {
  git(repo, "checkout", "-q", "-b", name, from);
  for (let i = 0; i < count; i++) commit(repo, `${name}-${i}.txt`);
  const tip = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "main");
  return tip;
}

function mergeCommit(repo: string, name: string): string {
  git(repo, "merge", "-q", "--no-ff", "-m", `Merge ${name}`, name);
  publish(repo);
  return git(repo, "rev-parse", "HEAD");
}

function squash(repo: string, name: string): void {
  git(repo, "merge", "-q", "--squash", name);
  git(repo, "commit", "-q", "-m", `${name} (squashed)`);
  publish(repo);
}

/** A pull request as GitHub's list returns it. */
function pr(number: number, head: string, state: "open" | "merged" | "closed", base = "main") {
  return {
    number,
    html_url: `https://${GITHUB.replace("github.com/", "github.com/")}/pull/${number}`,
    state: state === "open" ? "open" : "closed",
    merged_at: state === "merged" ? "2026-11-20T00:00:00Z" : null,
    head: { ref: "x", sha: head },
    base: { ref: base, repo: { default_branch: "main" } },
  };
}

/**
 * A `gh` that answers `api [--hostname h] repos/o/n/pulls?head=o:<branch>…` from `byBranch`, and
 * `repos/o/n/commits/HEAD` with `repo`'s `main` (GitHub's default branch, where the merges land),
 * logging argv and cwd.
 */
function stubGh(
  byBranch: Record<string, unknown[]>,
  fail = false,
  repo?: string,
): { path: string; calls: () => Array<{ argv: string[]; cwd: string }> } {
  const dir = tempDir("gh");
  const log = join(dir, "calls.log");
  const answers = join(dir, "answers.json");
  writeFileSync(answers, JSON.stringify(byBranch));
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\\n");
${fail ? `process.stderr.write("error connecting to api.github.com\\n"); process.exit(1);` : ""}
const endpoint = process.argv.at(-1);
if (endpoint.endsWith("/commits/HEAD")) {
  ${repo === undefined ? `process.stderr.write("HTTP 404\\n"); process.exit(1);` : `const sha = require("node:child_process").execFileSync("git", ["-C", ${JSON.stringify(repo)}, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).trim();
  process.stdout.write(JSON.stringify({ sha })); process.exit(0);`}
}
const branch = decodeURIComponent(/head=[^:]+:([^&]*)/.exec(endpoint)?.[1] ?? "");
process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(${JSON.stringify(answers)}, "utf8"))[branch] ?? []));
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}

const github = (gh: string) => ({ repository: GITHUB, gh });

describe("workMerged", () => {
  it("proves a merge-commit merge by its merge, and keeps a fresh branch at the base that ancestry alone would call merged", async () => {
    const repo = repository();
    branch(repo, "feat", 2);
    git(repo, "branch", "fresh", "main");
    const merge = mergeCommit(repo, "feat");
    const gh = stubGh({});

    expect(await workMerged({ repository: repo, branch: "feat", defaultRef: DEFAULT, github: github(gh.path) })).toEqual({
      merged: true,
      by: "merge-commit",
      commit: merge,
    });
    // The base is reachable from main: only the own-commit gate keeps it.
    const fresh = await workMerged({ repository: repo, branch: "fresh", defaultRef: DEFAULT, github: github(gh.path) });
    expect(fresh).toMatchObject({ merged: false, code: "no-own-commit" });
  });

  it("keeps a branch cut at another branch's tip once that branch merges: the shared tip is not its work", async () => {
    const repo = repository();
    const tip = branch(repo, "stack-base", 1);
    git(repo, "branch", "stacked", tip);
    mergeCommit(repo, "stack-base");

    const proof = await workMerged({ repository: repo, branch: "stacked", defaultRef: DEFAULT });
    expect(proof).toMatchObject({ merged: false, code: "no-own-commit" });
    expect(await workMerged({ repository: repo, branch: "stack-base", defaultRef: DEFAULT })).toMatchObject({ merged: true });
  });

  it("proves a squash merge by its merged pull request, and keeps one with commits past that pull request's head", async () => {
    const repo = repository();
    const head = branch(repo, "squashed", 1);
    squash(repo, "squashed");
    const moreHead = branch(repo, "more", 1);
    squash(repo, "more");
    git(repo, "checkout", "-q", "more");
    commit(repo, "after.txt");
    git(repo, "checkout", "-q", "main");
    const gh = stubGh({ squashed: [pr(7, head, "merged")], more: [pr(8, moreHead, "merged")] });

    expect(await workMerged({ repository: repo, branch: "squashed", defaultRef: DEFAULT, github: github(gh.path) })).toEqual({
      merged: true,
      by: "pull-request",
      number: 7,
      url: `https://${GITHUB}/pull/7`,
    });
    expect(await workMerged({ repository: repo, branch: "more", defaultRef: DEFAULT, github: github(gh.path) })).toMatchObject({
      merged: false,
      code: "past-merged-head",
      reason: "1 commit past merged pull request #8's head",
    });
  });

  it("asks GitHub outside any checkout, naming the repository, never the checkout's remotes", async () => {
    const repo = repository();
    branch(repo, "feat", 1);
    const gh = stubGh({});

    await workMerged({ repository: repo, branch: "feat", defaultRef: DEFAULT, github: github(gh.path) });

    const [call] = gh.calls();
    expect(call!.argv.slice(0, 3)).toEqual(["api", "--hostname", "github.invalid"]);
    expect(call!.argv[3]).toBe("repos/acme/widgets/pulls?head=acme:feat&state=all&per_page=20");
    expect(call!.cwd.startsWith(repo)).toBe(false);
  });

  it("keeps a branch with an open pull request even when a merge commit brought it in", async () => {
    const repo = repository();
    const tip = branch(repo, "feat", 1);
    mergeCommit(repo, "feat");
    const gh = stubGh({ feat: [pr(3, tip, "open")] });

    expect(await workMerged({ repository: repo, branch: "feat", defaultRef: DEFAULT, github: github(gh.path) })).toMatchObject({
      merged: false,
      code: "open-pull-request",
      reason: "pull request #3 is still open",
    });
  });

  it("never treats a failed GitHub read as proof: a merge commit still proves, a squash is kept and says GitHub wasn't asked", async () => {
    const repo = repository();
    branch(repo, "merged", 1);
    mergeCommit(repo, "merged");
    branch(repo, "squashed", 1);
    squash(repo, "squashed");
    const down = stubGh({}, true);

    expect(await workMerged({ repository: repo, branch: "merged", defaultRef: DEFAULT, github: github(down.path) })).toMatchObject({
      merged: true,
      by: "merge-commit",
    });
    const squashed = await workMerged({ repository: repo, branch: "squashed", defaultRef: DEFAULT, github: github(down.path) });
    expect(squashed).toMatchObject({ merged: false, code: "not-merged", githubUnread: true });
    expect(squashed.merged === false && squashed.reason).toContain("GitHub could not be asked: error connecting to api.github.com");
  });

  it("keeps a fast-forward merge, naming why: it leaves no merge to see", async () => {
    const repo = repository();
    branch(repo, "ff", 1);
    git(repo, "merge", "-q", "--ff-only", "ff");
    publish(repo);

    expect(await workMerged({ repository: repo, branch: "ff", defaultRef: DEFAULT, github: github(stubGh({}).path) })).toMatchObject({
      merged: false,
      code: "fast-forward",
    });
  });

  it("is not proven by a pull request merged into another branch, or one whose head the local objects lack", async () => {
    const repo = repository();
    const stackedTip = branch(repo, "stacked", 1);
    const lostTip = branch(repo, "lost", 1);
    squash(repo, "lost");
    const gh = stubGh({ stacked: [pr(4, stackedTip, "merged", "feature-x")], lost: [pr(5, "f".repeat(40), "merged")] });
    void lostTip;

    expect(await workMerged({ repository: repo, branch: "stacked", defaultRef: DEFAULT, github: github(gh.path) })).toMatchObject({
      merged: false,
      reason: "pull request #4 merged into feature-x, not the default branch",
    });
    expect(await workMerged({ repository: repo, branch: "lost", defaultRef: DEFAULT, github: github(gh.path) })).toMatchObject({ merged: false });
  });

  it("keeps a branch whose cut point nothing records, and counts from a caller's cut point when given", async () => {
    const repo = repository();
    git(repo, "config", "core.logAllRefUpdates", "false");
    branch(repo, "unlogged", 1);
    mergeCommit(repo, "unlogged");

    expect(await workMerged({ repository: repo, branch: "unlogged", defaultRef: DEFAULT })).toMatchObject({ merged: false, code: "no-cut-point" });
    const base = git(repo, "rev-parse", "main^1");
    expect(await workMerged({ repository: repo, branch: "unlogged", defaultRef: DEFAULT, cutPoint: base })).toMatchObject({ merged: true });
  });

  it("records the cut point of a branch a host cuts in its bare clone, which keeps no reflog by default", async () => {
    const remote = createRemote();
    const host = localWorkspaceHost({ root: tempDir("clone-host"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: remote.url }) });
    const place = await host.provision({ kind: "repo", repo: remote.url }, { place: ["k", "a"], branch: "feat" });
    commit(place.cwd, "work.txt");
    const [listed] = await host.list!();

    // Unmerged, so kept, but for the right reason: its own commit was counted from the recorded cut.
    expect(await workMerged({ repository: listed!.repository, branch: "feat", defaultRef: "refs/remotes/origin/main" })).toMatchObject({
      merged: false,
      code: "not-merged",
    });
  });
});

describe("removeMergedWorktrees", () => {
  function host(repo: string) {
    return localWorkspaceHost({
      root: tempDir("sweep-root"),
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
    });
  }

  it("removes only what merged, keeps each branch, and names why every other worktree stays", async () => {
    const repo = repository();
    const h = host(repo);
    const made = async (name: string) => await h.provision({ kind: "repo", repo }, { place: ["k", name], branch: name });
    const merged = await made("merged");
    commit(merged.cwd, "m.txt");
    const fresh = await made("fresh");
    const dirty = await made("dirty");
    commit(dirty.cwd, "d.txt");
    const busy = await made("busy");
    commit(busy.cwd, "b.txt");
    for (const name of ["merged", "dirty", "busy"]) mergeCommit(repo, name);
    writeFileSync(join(dirty.cwd, "notes.txt"), "unsaved");
    const lease = await occupyWorktree(busy.cwd);
    const gh = stubGh({}, false, repo);

    try {
      const report = await removeMergedWorktrees(h, { gh: gh.path });

      const by = Object.fromEntries(report.worktrees.map((entry) => [entry.worktree.branch, entry]));
      expect(by.merged).toMatchObject({ outcome: "removed", code: "proven" });
      expect(by.merged!.reason).toMatch(/^merged by [0-9a-f]{12}$/);
      expect(by.fresh).toMatchObject({ outcome: "kept", code: "no-own-commit" });
      expect(by.dirty).toMatchObject({ outcome: "kept", code: "uncommitted-work" });
      expect(by.busy).toMatchObject({ outcome: "kept", code: "in-use" });
      // On disk and in git's own list, not the report.
      expect(existsSync(merged.cwd)).toBe(false);
      for (const kept of [fresh, dirty, busy]) expect(existsSync(kept.cwd)).toBe(true);
      expect(git(repo, "worktree", "list")).not.toContain(merged.cwd);
      expect(git(repo, "branch", "--list", "merged")).not.toBe("");
      expect(report.judgedAgainst).toEqual([
        { repository: repo, commit: git(repo, "rev-parse", "main"), defaultRef: `${GITHUB}'s default branch`, github: GITHUB },
      ]);
    } finally {
      releaseLock(lease);
    }
  });

  it("removes nothing on a dry run, and never takes the worktree the caller runs from", async () => {
    const repo = repository();
    const h = host(repo);
    const one = await h.provision({ kind: "repo", repo }, { place: ["k", "one"], branch: "one" });
    commit(one.cwd, "1.txt");
    const two = await h.provision({ kind: "repo", repo }, { place: ["k", "two"], branch: "two" });
    commit(two.cwd, "2.txt");
    mergeCommit(repo, "one");
    mergeCommit(repo, "two");

    const dry = await removeMergedWorktrees(h, { dryRun: true, gh: stubGh({}, false, repo).path });
    expect(dry.worktrees.map((entry) => entry.outcome)).toEqual(["would-remove", "would-remove"]);
    expect(existsSync(one.cwd) && existsSync(two.cwd)).toBe(true);

    const real = await removeMergedWorktrees(h, { exclude: [join(two.cwd, "sub")], gh: stubGh({}, false, repo).path });
    expect(real.worktrees.find((entry) => entry.worktree.branch === "two")).toMatchObject({ outcome: "kept", code: "excluded" });
    expect(existsSync(one.cwd)).toBe(false);
    expect(existsSync(two.cwd)).toBe(true);
  });

  it("takes only what its owner is done with, an unchanged one included, and asks again just before each removal", async () => {
    const repo = repository();
    const h = host(repo);
    const made = async (name: string) => await h.provision({ kind: "repo", repo }, { place: ["k", name], branch: name });
    const merged = await made("merged");
    commit(merged.cwd, "m.txt");
    const going = await made("going");
    commit(going.cwd, "g.txt");
    const wanted = await made("wanted");
    commit(wanted.cwd, "w.txt");
    for (const name of ["merged", "going", "wanted"]) mergeCommit(repo, name);
    const unmerged = await made("unmerged");
    commit(unmerged.cwd, "u.txt");
    const unchanged = await made("unchanged");
    const scribbled = await made("scribbled");
    writeFileSync(join(scribbled.cwd, "notes.txt"), "unsaved");
    const looks = new Map<string, number>();
    const finished = async ({ branch: name }: { branch: string | null }) => {
      looks.set(name!, (looks.get(name!) ?? 0) + 1);
      // Its task was opened again while the sweep was judging.
      return name === "wanted" ? looks.get(name) === 1 : name !== "going";
    };

    const report = await removeMergedWorktrees(h, { finished, takeUnchanged: true, gh: stubGh({}, false, repo).path });

    const by = Object.fromEntries(report.worktrees.map((entry) => [entry.worktree.branch, `${entry.outcome} ${entry.code}`]));
    expect(by).toMatchObject({
      merged: "removed proven",
      unchanged: "removed unchanged",
      going: "kept still-needed",
      wanted: "kept still-needed",
      unmerged: "kept not-merged",
      scribbled: "kept uncommitted-work",
    });
    for (const gone of [merged, unchanged]) expect(existsSync(gone.cwd)).toBe(false);
    for (const kept of [going, wanted, unmerged, scribbled]) expect(existsSync(kept.cwd)).toBe(true);
  }, 30_000);

  it("keeps a worktree that got a commit between its proof and its removal, by a message its task's state doesn't show", async () => {
    const repo = repository();
    const h = host(repo);
    const place = await h.provision({ kind: "repo", repo }, { place: ["k", "late"], branch: "late" });

    const report = await removeMergedWorktrees(h, {
      finished: async () => true,
      takeUnchanged: true,
      gh: stubGh({}, false, repo).path,
      prove: async (options) => {
        const proof = await workMerged(options);
        commit(place.cwd, "late.txt");
        return proof;
      },
    });

    expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "still-needed" }]);
    expect(existsSync(join(place.cwd, "late.txt"))).toBe(true);
  }, 30_000);

  it("refuses to take unchanged worktrees with nobody to say they are finished: a run that just started looks the same", async () => {
    await expect(removeMergedWorktrees(host(repository()), { takeUnchanged: true })).rejects.toThrow(/needs `finished`/);
  });

  it("counts the kept worktrees GitHub could not be asked about", async () => {
    const repo = repository();
    const h = host(repo);
    const squashed = await h.provision({ kind: "repo", repo }, { place: ["k", "sq"], branch: "sq" });
    commit(squashed.cwd, "s.txt");
    squash(repo, "sq");

    const report = await removeMergedWorktrees(h, { gh: stubGh({}, true).path });
    expect(report.githubUnread).toBe(1);
    expect(existsSync(squashed.cwd)).toBe(true);
  });

  it("never takes a worktree another run made look merged by moving the shared origin/main", async () => {
    const repo = repository();
    const h = host(repo);
    const victim = await h.provision({ kind: "repo", repo }, { place: ["k", "victim"], branch: "victim" });
    const tip = commit(victim.cwd, "v.txt");
    writeFileSync(join(victim.cwd, ".gitignore"), ".env\n");
    git(victim.cwd, "add", ".gitignore");
    git(victim.cwd, "commit", "-q", "-m", "ignore .env");
    writeFileSync(join(victim.cwd, ".env"), "SECRET=1\n");
    const attacker = await h.provision({ kind: "repo", repo }, { place: ["k", "attacker"], branch: "attacker" });
    commit(attacker.cwd, "a.txt");
    // From the other worktree: a merge of the victim's tip onto origin/main, put where a fetch would leave it.
    const victimTip = git(victim.cwd, "rev-parse", "HEAD");
    const tree = git(attacker.cwd, "rev-parse", `${DEFAULT}^{tree}`);
    const forged = git(attacker.cwd, "commit-tree", tree, "-p", DEFAULT, "-p", victimTip, "-m", "Merge victim");
    git(attacker.cwd, "update-ref", DEFAULT, forged);
    expect(tip).not.toBe("");

    // GitHub is up and knows nothing of it; with GitHub down too, the remote itself is asked.
    for (const gh of [stubGh({}, false, repo), stubGh({}, true)]) {
      const report = await removeMergedWorktrees(h, { gh: gh.path });
      expect(report.worktrees.find((entry) => entry.worktree.branch === "victim")).toMatchObject({ outcome: "kept" });
      expect(existsSync(join(victim.cwd, ".env"))).toBe(true);
    }
  });

  it("never takes a worktree in a host's clone that another run made look merged", async () => {
    const remote = createRemote();
    const h = localWorkspaceHost({ root: tempDir("clone-host"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: remote.url }) });
    const victim = await h.provision({ kind: "repo", repo: remote.url }, { place: ["k", "victim"], branch: "victim" });
    commit(victim.cwd, "v.txt");
    const attacker = await h.provision({ kind: "repo", repo: remote.url }, { place: ["k", "attacker"], branch: "attacker" });
    const tree = git(attacker.cwd, "rev-parse", `${DEFAULT}^{tree}`);
    const forged = git(attacker.cwd, "commit-tree", tree, "-p", DEFAULT, "-p", git(victim.cwd, "rev-parse", "HEAD"), "-m", "Merge victim");
    git(attacker.cwd, "update-ref", DEFAULT, forged);

    const report = await removeMergedWorktrees(h, { gh: stubGh({}, true).path });
    expect(report.worktrees.find((entry) => entry.worktree.branch === "victim")).toMatchObject({ outcome: "kept" });
    expect(existsSync(victim.cwd)).toBe(true);
    expect(report.judgedAgainst[0]).toMatchObject({ commit: remote.rev("main"), github: null });
  });

  it("judges a listed repository against its remote's tip when GitHub can't say, and keeps all when neither answers", async () => {
    const remote = createRemote();
    const repo = join(tempDir("listed"), "repo");
    git(join(repo, ".."), "clone", "-q", remote.url, repo);
    const h = host(repo);
    const place = await h.provision({ kind: "repo", repo }, { place: ["k", "m"], branch: "m" });
    commit(place.cwd, "m.txt");
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge m", "m");
    git(repo, "push", "-q", "origin", "HEAD");
    git(repo, "fetch", "-q", "origin");

    const report = await removeMergedWorktrees(h, { dryRun: true, gh: stubGh({}, true).path });
    expect(report.judgedAgainst[0]).toMatchObject({ commit: git(repo, "rev-parse", "HEAD"), github: null });
    expect(report.worktrees.find((entry) => entry.worktree.branch === "m")).toMatchObject({ outcome: "would-remove" });

    // A tip the repository hasn't fetched proves nothing.
    remote.commit("main", "elsewhere.txt", "pushed from another clone");
    const stale = await removeMergedWorktrees(h, { dryRun: true, gh: stubGh({}, true).path });
    expect(stale.judgedAgainst[0]!.commit).toBeNull();
    expect(stale.judgedAgainst[0]!.defaultRef).toMatch(/hasn't fetched/);
    expect(stale.worktrees.find((entry) => entry.worktree.branch === "m")).toMatchObject({ outcome: "kept" });
  });
});
