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
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handMadeIgnored } from "../src/hand-made-ignored";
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

describe("removeMergedWorktrees and the files git ignores", () => {
  /** A repository that ignores a mockup folder and what an install and a build write, as a real one does. */
  function ignoring() {
    const repo = repository();
    appendFileSync(join(repo, ".git", "info", "exclude"), "/ideas\nnode_modules\ndist\n.next\n*.tsbuildinfo\n.env.local\n");
    const h = localWorkspaceHost({
      root: tempDir("sweep-root"),
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
    });
    /** A worktree whose work has merged, with `files` (paths under it) written into it. */
    const merged = async (name: string, files: Record<string, string> = {}) => {
      const place = await h.provision({ kind: "repo", repo }, { place: ["k", name], branch: name });
      commit(place.cwd, `${name}.txt`);
      mergeCommit(repo, name);
      for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(place.cwd, file, ".."), { recursive: true });
        writeFileSync(join(place.cwd, file), body);
      }
      return place;
    };
    return { repo, h, merged, gh: () => stubGh({}, false, repo).path };
  }

  it("keeps a merged worktree with a mockup git ignores, names it, and takes one that holds only rebuildable output", async () => {
    const { h, merged, gh } = ignoring();
    const mockup = await merged("mockup", { "ideas/home.html": "<h1>idea</h1>" });
    const built = await merged("built", {
      "node_modules/left-pad/index.js": "1",
      "packages/app/dist/index.js": "1",
      "apps/web/.next/cache": "1",
      "tsconfig.tsbuildinfo": "{}",
    });

    const report = await removeMergedWorktrees(h, { gh: gh() });

    const by = Object.fromEntries(report.worktrees.map((entry) => [entry.worktree.branch, entry]));
    expect(by.mockup).toMatchObject({ outcome: "kept", code: "hand-made-ignored" });
    expect(by.mockup!.reason).toContain("ideas/");
    expect(by.built).toMatchObject({ outcome: "removed", code: "proven" });
    expect(readFileSync(join(mockup.cwd, "ideas", "home.html"), "utf8")).toBe("<h1>idea</h1>");
    expect(existsSync(built.cwd)).toBe(false);
  }, 30_000);

  it("keeps a file it can't tell is rebuildable: an ignored file beside rebuildable output, and a hand-copied env file", async () => {
    const { h, merged, gh } = ignoring();
    const copied = await merged("copied", { ".env.local": "KEY=1", "node_modules/x/index.js": "1" });

    const report = await removeMergedWorktrees(h, { gh: gh() });

    expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "hand-made-ignored" }]);
    expect(report.worktrees[0]!.reason).toContain(".env.local");
    expect(report.worktrees[0]!.reason).not.toContain("node_modules");
    expect(existsSync(join(copied.cwd, ".env.local"))).toBe(true);
  }, 30_000);

  it("takes the folders its caller says its own app makes again, even inside an ignored folder that holds other things", async () => {
    const { repo, h, merged, gh } = ignoring();
    // The whole of `.flow-state/data` is ignored, so git names it once and the files inside need looking at.
    appendFileSync(join(repo, ".git", "info", "exclude"), "/.flow-state/data\n");
    await merged("own", { ".flow-state/data/run-files/ask.json": "{}" });
    const both = await merged("both", { ".flow-state/data/run-files/ask.json": "{}", ".flow-state/data/notes.md": "mine" });

    const report = await removeMergedWorktrees(h, { gh: gh(), rebuildable: [".flow-state/data/run-files"] });

    const by = Object.fromEntries(report.worktrees.map((entry) => [entry.worktree.branch, entry]));
    expect(by.own).toMatchObject({ outcome: "removed" });
    expect(by.both).toMatchObject({ outcome: "kept", code: "hand-made-ignored" });
    expect(by.both!.reason).toContain(".flow-state/data/notes.md");
    expect(existsSync(both.cwd)).toBe(true);
  }, 30_000);

  it("judges a dry run the same way, so what it would remove is what a real run removes", async () => {
    const { h, merged, gh } = ignoring();
    await merged("mockup", { "ideas/home.html": "x" });
    await merged("built", { "dist/index.js": "x" });

    const dry = await removeMergedWorktrees(h, { dryRun: true, gh: gh() });

    expect(dry.worktrees.map((entry) => `${entry.worktree.branch} ${entry.outcome}`).sort()).toEqual(["built would-remove", "mockup kept"]);
  }, 30_000);

  it("keeps a worktree that got a mockup after the sweep first looked, under the host's locks, and names the file", async () => {
    const { h, merged, gh } = ignoring();
    const place = await merged("late", { "dist/index.js": "x" });

    // `finished` is asked once to list the worktree and once more by `confirm`, which only runs inside the host's removal:
    // a file written on the second ask is one the sweep's first look could not have seen.
    let asked = 0;
    const report = await removeMergedWorktrees(h, {
      gh: gh(),
      finished: async () => {
        if (++asked === 2) {
          mkdirSync(join(place.cwd, "ideas"));
          writeFileSync(join(place.cwd, "ideas", "late.html"), "late");
        }
        return true;
      },
    });

    expect(asked).toBe(2);
    expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "hand-made-ignored" }]);
    expect(report.worktrees[0]!.reason).toContain("ideas/");
    expect(existsSync(join(place.cwd, "ideas", "late.html"))).toBe(true);
  }, 30_000);

  it("keeps an ignored file whose folder's name alone doesn't excuse it, and names a file git lists singly", async () => {
    const { repo, h, merged, gh } = ignoring();
    appendFileSync(join(repo, ".git", "info", "exclude"), "*.html\n");
    const place = await merged("nested", { "docs/build/home.html": "x", "coverage/notes.html": "x" });

    const report = await removeMergedWorktrees(h, { gh: gh() });

    expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "hand-made-ignored" }]);
    expect(report.worktrees[0]!.reason).toContain("docs/build/home.html");
    expect(report.worktrees[0]!.reason).toContain("coverage/notes.html");
    expect(existsSync(join(place.cwd, "docs", "build", "home.html"))).toBe(true);
  }, 30_000);

  it("does not let an empty rebuildable folder excuse every file", async () => {
    const { h, merged, gh } = ignoring();
    const mockup = await merged("mockup", { "ideas/home.html": "x" });

    const report = await removeMergedWorktrees(h, { gh: gh(), rebuildable: ["", "/", "../elsewhere"] });

    expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "hand-made-ignored" }]);
    expect(existsSync(mockup.cwd)).toBe(true);
  }, 30_000);
});

describe("removeMergedWorktrees with a worktree git has locked", () => {
  it("keeps it by refusal, without a failure to report, and takes it once it is unlocked", async () => {
    const repo = repository();
    const h = localWorkspaceHost({
      root: tempDir("sweep-root"),
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
    });
    const place = await h.provision({ kind: "repo", repo }, { place: ["k", "held"], branch: "held" });
    commit(place.cwd, "held.txt");
    mergeCommit(repo, "held");
    git(repo, "worktree", "lock", place.cwd);
    const gh = stubGh({}, false, repo).path;

    // The dry run says what the real one will: kept, not "would remove".
    expect((await removeMergedWorktrees(h, { gh, dryRun: true })).worktrees).toMatchObject([{ outcome: "kept", code: "locked" }]);
    for (let sweep = 0; sweep < 2; sweep++) {
      const report = await removeMergedWorktrees(h, { gh });
      expect(report.worktrees).toMatchObject([{ outcome: "kept", code: "locked" }]);
      expect(existsSync(place.cwd)).toBe(true);
    }

    git(repo, "worktree", "unlock", place.cwd);
    expect((await removeMergedWorktrees(h, { gh })).worktrees).toMatchObject([{ outcome: "removed" }]);
  }, 30_000);
});

describe("handMadeIgnored", () => {
  it("lists what git ignores that nothing rebuilds, a folder once, and nothing for a tree with only output", async () => {
    const repo = repository();
    appendFileSync(join(repo, ".git", "info", "exclude"), "/ideas\nnode_modules\ndist\n/scratch.log\n");
    expect(await handMadeIgnored(repo)).toEqual([]);

    mkdirSync(join(repo, "node_modules", "a"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "a", "i.js"), "1");
    mkdirSync(join(repo, "ideas", "deep"), { recursive: true });
    writeFileSync(join(repo, "ideas", "deep", "one.png"), "1");
    writeFileSync(join(repo, "ideas", "two.png"), "1");
    writeFileSync(join(repo, "scratch.log"), "1");
    // Not ignored, so it is a change git reports, not this function's to name.
    writeFileSync(join(repo, "untracked.txt"), "1");

    expect((await handMadeIgnored(repo))!.slice().sort()).toEqual(["ideas/", "scratch.log"]);
  });

  it("lets a caller's own folders go, and still names a neighbour inside the same ignored folder", async () => {
    const repo = repository();
    appendFileSync(join(repo, ".git", "info", "exclude"), "/.flow-state/data\n");
    mkdirSync(join(repo, ".flow-state", "data", "run-files"), { recursive: true });
    writeFileSync(join(repo, ".flow-state", "data", "run-files", "ask.json"), "{}");
    expect(await handMadeIgnored(repo)).toEqual([".flow-state/data/"]);
    expect(await handMadeIgnored(repo, { rebuildable: [".flow-state/data/run-files"] })).toEqual([]);

    writeFileSync(join(repo, ".flow-state", "data", "notes.md"), "mine");
    expect(await handMadeIgnored(repo, { rebuildable: [".flow-state/data/run-files"] })).toEqual([".flow-state/data/notes.md"]);
  });

  it("reads a caller's folder spelled with backslashes, and ignores one that is empty or leaves the worktree", async () => {
    const repo = repository();
    appendFileSync(join(repo, ".git", "info", "exclude"), "/.flow-state/data\n");
    mkdirSync(join(repo, ".flow-state", "data", "run-files"), { recursive: true });
    writeFileSync(join(repo, ".flow-state", "data", "run-files", "ask.json"), "{}");

    expect(await handMadeIgnored(repo, { rebuildable: [".flow-state\\data\\run-files"] })).toEqual([]);
    expect(await handMadeIgnored(repo, { rebuildable: ["", "/", "../run-files"] })).toEqual([".flow-state/data/"]);
  });

  it("answers null, not an empty list, where git can't say", async () => {
    expect(await handMadeIgnored(join(tempDir("not-a-repo"), "gone"))).toBeNull();
  });
});
