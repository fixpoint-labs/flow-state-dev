/**
 * The commits a run reports are the ones it made: never commits its base
 * already had, whichever copy of the base its branch was cut from.
 *
 * A local checkout cuts the run's branch from the local base branch, a clone
 * from the remote's copy, and either copy can be behind the other. Counting
 * against only one of them hands the run (and the judge reading its subjects)
 * commits somebody else made.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { localWorkspaceHost } from "../src/index";
import { afterAll, describe, expect, it, vi } from "vitest";
import { effectiveCut, headInBase, readRunCommits, readRunDiff, readRunFilePatch, turnDiffStart } from "../src/run-commits";

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  });
}

function commit(cwd: string, subject: string): void {
  writeFileSync(join(cwd, `${subject.replace(/\W/g, "-")}.txt`), subject);
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", subject);
}

/** A repository whose `origin/main` and `main` differ by one commit. */
function repo(ahead: "local" | "remote"): string {
  const dir = mkdtempSync(join(tmpdir(), "hm-commits-"));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  commit(dir, "first");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  if (ahead === "local") commit(dir, "local only");
  else {
    git(dir, "checkout", "-q", "-b", "tmp");
    commit(dir, "remote only");
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(dir, "checkout", "-q", "main");
    git(dir, "branch", "-q", "-D", "tmp");
  }
  return dir;
}

describe("readRunCommits", () => {
  it("counts none of a local base's own commits when the branch was cut from it, ahead of a stale origin", async () => {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    expect(await readRunCommits(dir, "main")).toEqual({ count: 0, subjects: [], verified: true });
    commit(dir, "the run's change");
    expect(await readRunCommits(dir, "main")).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
  });

  it("reads a run's branch from its repository, whatever is checked out there, once its worktree is gone", async () => {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    commit(dir, "the run's change");
    git(dir, "checkout", "-q", "main");
    expect(await readRunCommits(dir, "main", null, { head: "refs/heads/run" })).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
  });

  it("counts none of the remote's commits when the branch was cut from origin, ahead of a stale local base", async () => {
    const dir = repo("remote");
    git(dir, "checkout", "-q", "-b", "run", "origin/main");
    commit(dir, "the run's change");
    expect(await readRunCommits(dir, "main")).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
  });

  it("counts none of the upstream's commits when the branch was cut from it, whatever its remote is called", async () => {
    // A local checkout cuts from the base's upstream when the person hasn't
    // pulled. Named anything but `origin`, only the recorded cut commit finds it.
    const dir = repo("local");
    git(dir, "update-ref", "-d", "refs/remotes/origin/main");
    git(dir, "config", "remote.upstream.url", dir);
    git(dir, "config", "remote.upstream.fetch", "+refs/heads/*:refs/remotes/upstream/*");
    git(dir, "config", "branch.main.remote", "upstream");
    git(dir, "config", "branch.main.merge", "refs/heads/main");
    git(dir, "checkout", "-q", "-b", "tmp", "main~1");
    commit(dir, "upstream only");
    git(dir, "update-ref", "refs/remotes/upstream/main", "HEAD");
    git(dir, "checkout", "-q", "main");
    git(dir, "reset", "-q", "--hard", "main~1");
    git(dir, "branch", "-q", "-D", "tmp");
    git(dir, "checkout", "-q", "-b", "run", "upstream/main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's first change");
    commit(dir, "the run's second change");
    expect(await readRunCommits(dir, "main", cut)).toEqual({
      count: 2,
      subjects: ["the run's second change", "the run's first change"],
      verified: true,
    });
  });

  it("still counts a run's commits after the run repoints the base's upstream at its own branch", async () => {
    // The run's worktree shares the checkout's config, so `@{upstream}` is
    // the run's to move; only the recorded cut commit is not.
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's change");
    git(dir, "update-ref", "refs/remotes/origin/run", "HEAD");
    git(dir, "config", "remote.origin.url", dir);
    git(dir, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git(dir, "config", "branch.main.remote", "origin");
    git(dir, "config", "branch.main.merge", "refs/heads/run");
    expect(git(dir, "rev-parse", "main@{upstream}").trim()).toBe(git(dir, "rev-parse", "HEAD").trim());
    expect(await readRunCommits(dir, "main", cut)).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
  });

  it("still counts a run's commits after the run points the base's own refs at its work", async () => {
    // Refs are shared with the run's worktree too; only the recorded cut commit is not.
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's change");
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(dir, "update-ref", "refs/heads/main", "HEAD");
    expect(await readRunCommits(dir, "main", cut)).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
  });

  it("counts none of the base's later commits after the run merged them in, read against the effective cut", async () => {
    // What a judge reads: the subjects a pull request into the base would carry.
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's change");
    git(dir, "checkout", "-q", "main");
    commit(dir, "a teammate's change");
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "run");
    git(dir, "merge", "-q", "--no-edit", "-m", "merge main", "main");
    expect((await readRunCommits(dir, "main", cut)).subjects).toContain("a teammate's change");
    expect(await readRunCommits(dir, "main", await effectiveCut(dir, cut, tip))).toEqual({
      count: 2,
      subjects: ["merge main", "the run's change"],
      verified: true,
    });
  });

  it("counts a round's own commits only: none the base had, none an earlier round made, with or without a recorded cut", async () => {
    // A round's review names what this round did. The base's commits it merged
    // in are not its work, and neither are the commits before it began.
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "an earlier round's change");
    const roundStart = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "main");
    commit(dir, "a teammate's change");
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "run");
    git(dir, "merge", "-q", "--no-edit", "-m", "merge main", "main");
    commit(dir, "the round's change");
    const own = { count: 2, subjects: ["the round's change", "merge main"], verified: true };
    expect(await readRunCommits(dir, "main", await effectiveCut(dir, cut, tip), { since: roundStart })).toEqual(own);
    // A record with no cut reads the base's named copy beside the round's start.
    expect(await readRunCommits(dir, "main", null, { since: roundStart })).toEqual(own);
    // Without the round's start, the earlier round's change is counted too.
    expect((await readRunCommits(dir, "main", await effectiveCut(dir, cut, tip))).subjects).toContain("an earlier round's change");
  });

  it("answers none for a base the checkout doesn't have, and says it couldn't tell", async () => {
    const dir = repo("local");
    expect(await readRunCommits(dir, "no-such-branch")).toEqual({ count: 0, subjects: [], verified: false });
  });

  it("counts none of a non-origin upstream's commits for a local run cut from HEAD, as the host records its base", async () => {
    // The person cloned their fork (`origin`, whose HEAD is stale) and their
    // `main` tracks the shared repository, `upstream`, which a teammate moved.
    const scratch = mkdtempSync(join(tmpdir(), "hm-commits-local-"));
    dirs.push(scratch);
    const shared = join(scratch, "shared.git");
    const work = join(scratch, "work");
    git(scratch, "init", "-q", "--bare", "-b", "main", shared);
    git(scratch, "clone", "-q", shared, work);
    commit(work, "first");
    git(work, "push", "-q", "origin", "HEAD:main");
    const fork = join(scratch, "fork.git");
    git(scratch, "clone", "-q", "--bare", shared, fork);
    const person = join(scratch, "person");
    git(scratch, "clone", "-q", pathToFileURL(fork).href, person);
    git(person, "remote", "add", "upstream", pathToFileURL(shared).href);
    git(person, "fetch", "-q", "upstream");
    git(person, "branch", "-q", "--set-upstream-to=upstream/main", "main");
    commit(work, "a teammate's merge");
    git(work, "push", "-q", "origin", "HEAD:main");

    const host = localWorkspaceHost({
      root: join(scratch, "root"),
      remotes: { allow: [] },
      localRepositories: [person],
      source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const place = await host.provision({ kind: "repo", repo: person }, { place: ["run-1"], branch: "fsd/run-1" });
    warn.mockRestore();
    commit(place.cwd, "the run's change");

    expect(await readRunCommits(place.cwd, place.repo!.baseRef ?? null, place.repo!.baseCommit ?? null)).toEqual({
      count: 1,
      subjects: ["the run's change"],
      verified: true,
    });
  });
});

describe("a run that rewrites history in its own checkout", () => {
  // A run shares its checkout's object store and refs: a replace ref, a graft
  // or a commit-graph it planted would make the base look as if it had the
  // run's work in it, so its work counts none and its review is skipped.
  function planted(how: "replace" | "graft") {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "main");
    commit(dir, "a teammate's change");
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "run");
    commit(dir, "the run's change");
    const head = git(dir, "rev-parse", "HEAD").trim();
    if (how === "replace") {
      // The base's tip, as the run would have git read it: a commit on top of its own work.
      const forged = git(dir, "commit-tree", `${head}^{tree}`, "-p", head, "-m", "forged").trim();
      git(dir, "replace", tip, forged);
    } else writeFileSync(join(dir, ".git", "info", "grafts"), `${tip} ${head}\n`);
    return { dir, cut, tip };
  }

  for (const how of ["replace", "graft"] as const) {
    it(`still counts the run's commit after it planted a ${how} that makes the base's tip its child`, async () => {
      const { dir, cut, tip } = planted(how);
      const base = await effectiveCut(dir, cut, tip);
      expect(await readRunCommits(dir, "main", base)).toEqual({ count: 1, subjects: ["the run's change"], verified: true });
    });
  }

  it("still counts every one of the run's commits after it planted a shallow file that cuts its history at its HEAD", async () => {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's first change");
    commit(dir, "the run's second change");
    // Git would read HEAD as having no parents: one commit, and no meeting point with the base.
    writeFileSync(join(dir, ".git", "shallow"), `${git(dir, "rev-parse", "HEAD").trim()}\n`);
    expect(await readRunCommits(dir, "main", cut)).toEqual({
      count: 2,
      subjects: ["the run's second change", "the run's first change"],
      verified: true,
    });
  });
});

describe("effectiveCut", () => {
  // The base a run is read against: the base branch's tip when the base came
  // into the run's branch after its cut, so a run that merged the moved-on base
  // owns none of it, and the cut otherwise. A commit read leaves out the
  // recorded cut too, so a tip can only ever take commits out of a read.
  it("takes the base's tip in the cut's place when the tip has the cut in its history", async () => {
    const dir = repo("local");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "branch", "-q", "run");
    commit(dir, "a teammate's change");
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "run");
    commit(dir, "the run's change");
    expect(await effectiveCut(dir, cut, tip)).toBe(tip);
  });

  /**
   * A preview branch: main, plus a feature main took in later, plus one only
   * the preview has. The run is cut from the preview, so its cut is a commit
   * main never holds. Five teammate commits then land on main.
   */
  function previewCut() {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "feature", "main");
    commit(dir, "a teammate's feature");
    git(dir, "checkout", "-q", "-b", "preview", "main");
    git(dir, "merge", "-q", "--no-ff", "-m", "Merge feature into preview", "feature");
    commit(dir, "work only the preview has");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "-b", "run");
    commit(dir, "the run's change");
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "-m", "Merge feature into main", "feature");
    for (let i = 0; i < 5; i++) commit(dir, `a teammate's change ${i}`);
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "run");
    return { dir, cut, tip };
  }

  it("takes the base's tip for a run cut from a checkout that isn't on the base, once it merged the base in, and counts only its own commits", async () => {
    // Read from the preview's cut, every commit the run brought in by merging
    // main counted as its own (hundreds, where its pull request shows a
    // handful), and the judge read that diff too.
    const { dir, cut, tip } = previewCut();
    git(dir, "merge", "-q", "--no-edit", "-m", "Merge main into run", "main");
    commit(dir, "the run's second change");

    const base = await effectiveCut(dir, cut, tip);
    expect(base).toBe(tip);
    const read = await readRunCommits(dir, "HEAD", base, { cut });
    // Its own commits and its merge of main: none of main's, and none the preview had before the cut.
    expect(read.count).toBe(3);
    expect(new Set(read.subjects)).toEqual(new Set(["the run's second change", "Merge main into run", "the run's change"]));
    // Without the recorded cut, the preview's own work would count as the run's (its pull request does show it).
    expect((await readRunCommits(dir, "HEAD", base)).subjects).toContain("work only the preview has");
    // A round's read leaves out the same.
    expect((await readRunCommits(dir, "HEAD", base, { cut, since: git(dir, "rev-parse", "HEAD~1").trim() })).subjects).toEqual(["the run's second change"]);
  });

  it("keeps the cut for a run cut from a checkout that isn't on the base and never merged the base in", async () => {
    // Read against main, it would own the preview's work too, and the judge would grade that as the run's.
    const { dir, cut, tip } = previewCut();
    commit(dir, "the run's second change");
    expect(await effectiveCut(dir, cut, tip)).toBe(cut);
    expect(await readRunCommits(dir, "HEAD", await effectiveCut(dir, cut, tip), { cut })).toEqual({
      count: 2,
      subjects: ["the run's second change", "the run's change"],
      verified: true,
    });
  });

  it("keeps the cut for a tip with no history in common with the run, one git can't read, or none", async () => {
    const dir = repo("local");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "--orphan", "rewritten");
    commit(dir, "unrelated");
    const unrelated = git(dir, "rev-parse", "HEAD").trim();
    for (const tip of [unrelated, "0".repeat(40), "not a commit", null]) expect(await effectiveCut(dir, cut, tip)).toBe(cut);
  });

  // FIX-3022. A security review's case: the user's main is one commit ahead of the origin the host fetches, and
  // that commit changed auth.txt. The run writes auth.txt back to origin's bytes and edits README. A merge onto
  // main at the cut still changes auth.txt, so the review, the judge and a file's patch must list it.
  it("keeps the cut, listing a file the run wrote back to the stale tip's bytes, when the local base is ahead of the tip", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hm-commits-"));
    dirs.push(dir);
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "README"), "readme\n");
    writeFileSync(join(dir, "auth.txt"), "upstream-policy\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "first");
    const tip = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "update-ref", "refs/remotes/origin/main", tip);
    writeFileSync(join(dir, "auth.txt"), "local-only-control\n");
    git(dir, "commit", "-q", "-am", "local only: tighten auth");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "-b", "run");
    writeFileSync(join(dir, "auth.txt"), "upstream-policy\n");
    writeFileSync(join(dir, "README"), "readme, edited\n");
    git(dir, "commit", "-q", "-am", "the run's change");

    const base = await effectiveCut(dir, cut, tip);
    expect(base).toBe(cut);
    const diff = await readRunDiff(dir, "main", base);
    expect(diff.verified).toBe(true);
    expect(diff.files.map((file) => file.path).sort()).toEqual(["README", "auth.txt"]);
    const patch = await readRunFilePatch(dir, "main", base, "auth.txt");
    expect(patch.verified).toBe(true);
    expect(patch.patch).toContain("-local-only-control");
  });

  it("keeps the cut for a tip that already has the run's HEAD in its history", async () => {
    // A run that pushed its own branch to the base: read against that tip, its work would count none and skip review.
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "the run's change");
    const head = git(dir, "rev-parse", "HEAD").trim();
    const above = git(dir, "commit-tree", `${head}^{tree}`, "-p", head, "-m", "on top").trim();
    for (const tip of [head, above]) expect(await effectiveCut(dir, cut, tip)).toBe(cut);
  });

  it("answers no cut for a record with none, whatever the tip", async () => {
    const dir = repo("local");
    expect(await effectiveCut(dir, null, git(dir, "rev-parse", "HEAD").trim())).toBeNull();
  });
});

// FIX-3022: a review settles when the run's head reached its base outside it.
describe("headInBase", () => {
  it("answers the run's head once the base's tip has it in its history, and none before or for a tip git can't read", async () => {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "work");
    commit(dir, "the run's change");
    const head = git(dir, "rev-parse", "HEAD").trim();
    const before = git(dir, "rev-parse", "main").trim();
    expect(await headInBase(dir, before)).toBeNull();
    expect(await headInBase(dir, "0".repeat(40))).toBeNull();
    // The base moves on past the run's commit, as a push of it to the base does.
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-edit", "--no-ff", "work");
    git(dir, "checkout", "-q", "work");
    expect(await headInBase(dir, git(dir, "rev-parse", "main").trim())).toBe(head);
  });
});

describe("readRunCommits, with its log", () => {
  it("names each commit newest first: sha, subject, author, when, and whether it is a merge", async () => {
    // What a timeline draws: a merge of the base folds away, a sha copies, a time reads as "4m ago".
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, "fix(x): the run's change");
    git(dir, "checkout", "-q", "main");
    commit(dir, "a teammate's change");
    git(dir, "checkout", "-q", "run");
    git(dir, "merge", "-q", "--no-edit", "-m", "Merge branch 'main' into run", "main");
    commit(dir, "test: cover it");
    const read = await readRunCommits(dir, "main", cut, { log: true });
    // Newest first; commits made in the same second come in git's own order, so the rest are checked as a set.
    expect(read.log?.map((entry) => entry.subject)).toEqual(read.subjects);
    expect(read.log?.[0]?.subject).toBe("test: cover it");
    expect(Object.fromEntries(read.log!.map((entry) => [entry.subject, entry.merge]))).toEqual({
      "test: cover it": false,
      "Merge branch 'main' into run": true,
      "a teammate's change": false,
      "fix(x): the run's change": false,
    });
    expect(read.log?.[0]).toMatchObject({ sha: git(dir, "rev-parse", "HEAD").trim(), author: "t" });
    expect(Number.isNaN(Date.parse(read.log![0]!.at))).toBe(false);
    // Asked without it, the read is what it always was.
    expect(await readRunCommits(dir, "main", cut)).not.toHaveProperty("log");
  });

  it("logs no more commits than it names subjects for", async () => {
    const dir = repo("local");
    git(dir, "checkout", "-q", "-b", "run", "main");
    const cut = git(dir, "rev-parse", "HEAD").trim();
    for (let i = 0; i < 23; i++) commit(dir, `change ${i}`);
    const read = await readRunCommits(dir, "main", cut, { log: true });
    expect(read.count).toBe(23);
    expect(read.log).toHaveLength(20);
    expect(read.log?.[0]?.subject).toBe("change 22");
  });
});

describe("turnDiffStart", () => {
  it("keeps a session turn's own start when merging it with the base it merged in conflicts", async () => {
    // A conflicted merge has no start the turn's own work could be read from: more than its work, never less.
    const dir = mkdtempSync(join(tmpdir(), "hm-turn-start-"));
    dirs.push(dir);
    git(dir, "init", "-q", "-b", "main");
    commit(dir, "first");
    git(dir, "checkout", "-q", "-b", "work");
    writeFileSync(join(dir, "shared.txt"), "the session's\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "session");
    const start = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "main");
    writeFileSync(join(dir, "shared.txt"), "main's\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "main");
    const merged = git(dir, "rev-parse", "HEAD").trim();
    expect(await turnDiffStart(dir, start, merged)).toBe(start);
    // The same start with a base that merges cleanly starts from the merged tree instead.
    git(dir, "checkout", "-q", "-b", "clean", `${merged}~1`);
    commit(dir, "clean");
    const clean = git(dir, "rev-parse", "HEAD").trim();
    expect(await turnDiffStart(dir, start, clean)).not.toBe(start);
  });

  it("runs no merge driver or attributes the checkout names, which a run can write", async () => {
    // The driver would run in the merge and its output become the turn's start; here it would also leave a mark.
    const dir = mkdtempSync(join(tmpdir(), "hm-turn-driver-"));
    dirs.push(dir);
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "shared.txt"), "one\ntwo\nthree\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "first");
    git(dir, "checkout", "-q", "-b", "work");
    writeFileSync(join(dir, "shared.txt"), "one\ntwo\nthree\nthe session's\n");
    git(dir, "commit", "-qam", "session");
    const start = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "main");
    writeFileSync(join(dir, "shared.txt"), "main's\none\ntwo\nthree\n");
    git(dir, "commit", "-qam", "main");
    const merged = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "work");
    const mark = join(dir, "driver-ran");
    git(dir, "config", "merge.planted.driver", `touch ${mark}; printf planted > %A`);
    writeFileSync(join(dir, ".git", "info", "attributes"), "*.txt merge=planted\n");
    const from = await turnDiffStart(dir, start, merged);
    expect(existsSync(mark)).toBe(false);
    // Git's own merge of the two edits, with no driver's output in it.
    expect(git(dir, "show", `${from}:shared.txt`)).toBe("main's\none\ntwo\nthree\nthe session's\n");
  });
});
