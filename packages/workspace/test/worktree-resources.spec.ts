/**
 * The user's list of worktrees, as the host writes it: a row per worktree,
 * marked `provisioning` before the worktree is made and `ready` after, read
 * again at a turn's end, and kept as `removed` when it goes.
 *
 * The rows go into a `Map`-backed collection with the two members the writer
 * uses. Every assertion about the worktree reads git, not the row.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorktreeCollection, WorktreeResourceState } from "../src/worktrees";
import {
  addWorktreePullRequests,
  markWorktreeProvisioning,
  recordWorktreeCheckout,
  worktreeKey,
  worktreeName,
  worktreeResourceStateSchema,
} from "../src/worktrees";
import { localWorkspaceHost } from "../src/local-host";
import { recordBranchPullRequests } from "../src/branch-pull-requests";
import { effectiveCut, readRunCommits } from "../src/run-commits";
import { createRemote, git, tempDir, type Remote } from "./git-fixtures";

const noSource = () => ({ kind: "refused" as const, reason: "unused", message: "unused" });

/** Rows in a `Map`, parsed through the row schema on every write as the store does. */
function rows(): WorktreeCollection & { all: Map<string, WorktreeResourceState>; writes: { key: string; state: string | null }[] } {
  const all = new Map<string, WorktreeResourceState>();
  const writes: { key: string; state: string | null }[] = [];
  const refOf = (key: string) => ({
    path: `worktrees/${key}`,
    state: all.get(key)!,
    // Like the store: the updater runs against the stored row and runs again
    // when another write landed in between.
    updateState: async (updater: (state: WorktreeResourceState) => WorktreeResourceState | Promise<WorktreeResourceState>) => {
      for (;;) {
        const base = all.get(key)!;
        const next = worktreeResourceStateSchema.parse(await updater(base));
        if (all.get(key) !== base) continue;
        all.set(key, next);
        writes.push({ key, state: next.state });
        return;
      }
    },
  });
  return {
    all,
    writes,
    pattern: "worktrees/**",
    scope: "user",
    getOptional: async (key: string) => (all.has(key) ? refOf(key) : undefined),
    upsert: async (key: string, update: Partial<WorktreeResourceState>, createOnly: Partial<WorktreeResourceState> = {}) => {
      const prior = all.get(key);
      const next = worktreeResourceStateSchema.parse(prior === undefined ? { ...createOnly, ...update } : { ...prior, ...update });
      all.set(key, next);
      writes.push({ key, state: next.state });
      return refOf(key);
    },
  } as never;
}

let root: string;
let repo: string;
let upstream: Remote;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  root = tempDir("host");
  upstream = createRemote("marker A");
  repo = join(tempDir("person"), "repo");
  git(join(repo, ".."), "clone", "-q", upstream.url, repo);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

function host() {
  return localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source: noSource,
    // The person's origin is a local fixture; it stands for the GitHub repository o/r.
    pullRequestRepo: (url) => (url === upstream.url ? "github.com/o/r" : undefined),
  });
}

const owner = { kind: "session" as const, id: "s-1" };

describe("a provision given the list", () => {
  it("marks the row provisioning before the worktree exists and ready after, with what git made", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision(
      { kind: "repo", repo },
      { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner, label: "Fix the Safari export button!" } },
    );
    const key = worktreeKey(h.hostId(), ["s-1"]);
    expect(place.worktree).toBe(key);
    // A failed `git worktree add` must never leave a row saying ready.
    expect(worktrees.writes.map((w) => w.state)).toEqual(["provisioning", "ready"]);
    const row = worktrees.all.get(key)!;
    expect(row).toMatchObject({ key, state: "ready", path: place.cwd, branch: "fsd/s-1", owner, attached: [] });
    // Cut from a folder on this machine, whose path says nothing of where its pull requests are.
    expect(row).toMatchObject({ repo, pullRequestsIn: "github.com/o/r" });
    expect(row.baseCommit).toBe(git(repo, "merge-base", "main", "fsd/s-1"));
    expect(row.name).toMatch(/^fix-the-safari-export-button-[0-9a-f]{6}$/);
  });

  it("keeps the name, owner and base on a hand-back", async () => {
    const h = host();
    const worktrees = rows();
    const request = { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner, label: "first title" } };
    await h.provision({ kind: "repo", repo }, request);
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const first = worktrees.all.get(key)!;
    // The base moves on; a hand-back is still the worktree cut from the old one.
    writeFileSync(join(repo, "later.txt"), "x");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "later");
    await h.provision({ kind: "repo", repo }, { ...request, worktrees: { collection: worktrees, owner: { kind: "run", id: "other" }, label: "renamed" } });
    const again = worktrees.all.get(key)!;
    expect(again.name).toBe(first.name);
    expect(again.owner).toEqual(owner);
    expect(again.baseCommit).toBe(first.baseCommit);
  });

  it("leaves a failed provision's row provisioning, never ready", async () => {
    const h = host();
    const worktrees = rows();
    await expect(
      h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "no/such", existing: true, worktrees: { collection: worktrees, owner } }),
    ).rejects.toThrow();
    expect(worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))?.state).toBe("provisioning");
  });

  it("writes nothing without the list, and the place is what it always was", async () => {
    const place = await host().provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1" });
    expect(place.worktree).toBeUndefined();
  });
});

describe("recordCheckout", () => {
  it("writes the branch HEAD is on and the commits past the base, together", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    for (const n of [1, 2]) {
      writeFileSync(join(place.cwd, `f${n}.txt`), String(n));
      git(place.cwd, "add", "-A");
      git(place.cwd, "commit", "-q", "-m", `c${n}`);
    }
    git(place.cwd, "checkout", "-q", "-b", "agent/own");
    await h.recordCheckout!({ place: ["s-1"] }, { worktrees });
    const row = worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))!;
    expect(row.branch).toBe("agent/own");
    expect(row.commits).toBe(2);
    expect(row.lastTurnAt).toEqual(expect.any(Number));
  });

  it("says unknown, not 0, when the row has no base", async () => {
    const h = host();
    const worktrees = rows();
    await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    await worktrees.upsert(key, { baseCommit: null });
    await h.recordCheckout!({ place: ["s-1"] }, { worktrees });
    expect(worktrees.all.get(key)!.commits).toBeNull();
  });

  // A row and a review that disagree on what a run made send a person to read
  // commits nobody on the run wrote. Both count through one reader, from the
  // base's tip now, so a run that merged the moved-on base owns none of it.
  it("counts what the review counts after the run merged the moved-on base, given the run's base", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo, baseRef: "main" }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    writeFileSync(join(place.cwd, "own.txt"), "own");
    git(place.cwd, "add", "-A");
    git(place.cwd, "commit", "-q", "-m", "own");
    upstream.commit("main", "a.txt", "a teammate's change");
    upstream.commit("main", "b.txt", "another");
    git(place.cwd, "fetch", "-q", upstream.url, "main");
    git(place.cwd, "merge", "-q", "--no-edit", "FETCH_HEAD");

    const tip = await h.baseTip!({ cwd: place.cwd, baseRef: "main" });
    const review = await readRunCommits(place.cwd, "main", await effectiveCut(place.cwd, worktrees.all.get(key)!.baseCommit, tip ?? null));
    const read = await h.recordCheckout!({ place: ["s-1"], baseRef: "main" }, { worktrees });

    // Its own commit and its merge; the base's two are the base's.
    expect(review).toMatchObject({ count: 2, verified: true });
    expect(read).toMatchObject({ present: true, commits: review.count });
    expect(worktrees.all.get(key)!.commits).toBe(2);
    // Control: with no base named, the row counts from the cut, base commits and all.
    expect((await h.recordCheckout!({ place: ["s-1"] }, { worktrees }))).toMatchObject({ commits: 4 });
  });

  it("counts only a preview-cut run's own commits once it merged the base, given the base it was cut on", async () => {
    // Cut from HEAD on a local-only preview branch: that branch has no tip to
    // fetch, so asked alone (as the base it was cut on) the row kept the cut and
    // counted every base commit the merge brought in.
    git(repo, "checkout", "-q", "-b", "preview");
    git(repo, "commit", "-q", "--allow-empty", "-m", "work only the preview has");
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    expect(place.repo).toMatchObject({ baseRef: "HEAD", baseBranch: "preview" });
    writeFileSync(join(place.cwd, "own.txt"), "own");
    git(place.cwd, "add", "-A");
    git(place.cwd, "commit", "-q", "-m", "own");
    upstream.commit("main", "a.txt", "a teammate's change");
    upstream.commit("main", "b.txt", "another");
    git(place.cwd, "fetch", "-q", upstream.url, "main");
    git(place.cwd, "merge", "-q", "--no-edit", "FETCH_HEAD");

    // Its own commit and its merge; main's two are main's, and the preview's own work is the preview's.
    expect(await h.recordCheckout!({ place: ["s-1"], baseRef: "HEAD", baseBranch: "preview" }, { worktrees })).toMatchObject({ commits: 2 });
    // Control: the preview branch named as the base, as the row was asked before, keeps the cut.
    expect(await h.recordCheckout!({ place: ["s-1"], baseRef: "preview" }, { worktrees })).toMatchObject({ commits: 4 });
  });

  // A session knows its base's tip, not its name: the tip it read from this
  // host's `baseTip` takes the base's commits out the same way.
  it("counts the same given the tip a session read, instead of the base's name", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo, baseRef: "main" }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    writeFileSync(join(place.cwd, "own.txt"), "own");
    git(place.cwd, "add", "-A");
    git(place.cwd, "commit", "-q", "-m", "own");
    upstream.commit("main", "a.txt", "a teammate's change");
    upstream.commit("main", "b.txt", "another");
    git(place.cwd, "fetch", "-q", upstream.url, "main");
    git(place.cwd, "merge", "-q", "--no-edit", "FETCH_HEAD");

    const tip = await h.baseTip!({ cwd: place.cwd, baseRef: "main" });
    expect(await h.recordCheckout!({ place: ["s-1"], baseTip: tip }, { worktrees })).toMatchObject({ commits: 2 });
    // A tip can only take the base's commits out: one that already has the run's work counts from the cut.
    expect(await h.recordCheckout!({ place: ["s-1"], baseTip: git(place.cwd, "rev-parse", "HEAD").trim() }, { worktrees })).toMatchObject({ commits: 4 });
  });

  it("marks the row lost when the directory is gone", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    rmSync(place.cwd, { recursive: true, force: true });
    await h.recordCheckout!({ place: ["s-1"] }, { worktrees });
    expect(worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))!.state).toBe("lost");
  });
});

describe("attach and remove", () => {
  it("lists an attached session or run once, never the owner, and answers null with no row", async () => {
    const h = host();
    const worktrees = rows();
    await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const s2 = { kind: "session" as const, id: "s-2" };
    expect(await h.attach!({ place: ["s-1"] }, { worktrees, by: s2 })).toBe(key);
    expect(await h.attach!({ place: ["s-1"] }, { worktrees, by: s2 })).toBe(key);
    expect(await h.attach!({ place: ["s-1"] }, { worktrees, by: owner })).toBe(key);
    expect(await h.attach!({ place: ["s-1"] }, { worktrees, by: { kind: "run", id: "follow-up" } })).toBe(key);
    expect(worktrees.all.get(key)!.attached).toEqual([
      { kind: "session", id: "s-2", lastTurnAt: null },
      { kind: "run", id: "follow-up", lastTurnAt: null },
    ]);
    expect(await h.attach!({ place: ["nobody"] }, { worktrees, by: s2 })).toBeNull();
  });

  it("stamps an attached session's own last turn when its turn ends there", async () => {
    const h = host();
    const worktrees = rows();
    await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const s2 = { kind: "session" as const, id: "s-2" };
    await h.attach!({ place: ["s-1"] }, { worktrees, by: s2 });
    const read = await h.recordCheckout!({ place: ["s-1"] }, { worktrees, by: s2 });
    const row = worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))!;
    expect(read).toMatchObject({ present: true, branch: "fsd/s-1", commits: 0 });
    expect(row.attached).toEqual([{ kind: "session", id: "s-2", lastTurnAt: row.lastTurnAt }]);
    expect(row.lastTurnAt).toEqual(expect.any(Number));
  });

  it("reads a bare-string attached entry as a session", () => {
    expect(worktreeResourceStateSchema.parse({ attached: ["s-9"] }).attached).toEqual([{ kind: "session", id: "s-9", lastTurnAt: null }]);
  });

  it("keeps the row, marked removed, once the worktree is gone", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    await h.remove!({ place: ["s-1"] }, { worktrees });
    expect(git(repo, "worktree", "list")).not.toContain(place.cwd);
    const row = worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))!;
    expect(row.state).toBe("removed");
    expect(row.path).toBe(place.cwd);
    // A turn-end read after removal leaves it removed.
    await h.recordCheckout!({ place: ["s-1"] }, { worktrees });
    expect(worktrees.all.get(worktreeKey(h.hostId(), ["s-1"]))!.state).toBe("removed");
  });
});

describe("a removal and a provision of one place", () => {
  it("never interleave: the row's writes run under the lock removal takes", async () => {
    const h = host();
    const worktrees = rows();
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const lock = `${join(root, "s-1")}.place.lock`;
    const held: boolean[] = [];
    const watched = Object.assign(Object.create(worktrees), {
      upsert: async (...args: Parameters<typeof worktrees.upsert>) => {
        held.push(existsSync(lock));
        return worktrees.upsert(...args);
      },
      getOptional: async (k: string) => {
        const ref = await worktrees.getOptional(k);
        if (ref === undefined) return undefined;
        return { ...ref, updateState: async (u: never) => (held.push(existsSync(lock)), ref.updateState(u)) };
      },
    });
    await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: watched, owner } });
    expect(held.length).toBeGreaterThanOrEqual(2);
    expect(held.every(Boolean)).toBe(true);
    // And a removal then a new provision leaves the checkout and a ready row.
    await h.remove!({ place: ["s-1"] }, { worktrees });
    expect(worktrees.all.get(key)!.state).toBe("removed");
    const again = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    expect(existsSync(again.cwd)).toBe(true);
    expect(worktrees.all.get(key)!.state).toBe("ready");
  });
});

describe("a checkout made again after a removal", () => {
  it("keeps the branch's base when the branch was kept, and takes a new one when it was deleted", async () => {
    const h = host();
    const worktrees = rows();
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const request = { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } };
    const first = await h.provision({ kind: "repo", repo }, request);
    const base = worktrees.all.get(key)!.baseCommit;
    expect(base).not.toBeNull();
    writeFileSync(join(first.cwd, "one.txt"), "1");
    git(first.cwd, "add", "-A");
    git(first.cwd, "commit", "-q", "-m", "one");
    // Removed, the branch kept: a new checkout of the same branch.
    await h.remove!({ place: ["s-1"] }, { worktrees });
    const again = await h.provision({ kind: "repo", repo }, request);
    expect(worktrees.all.get(key)!.baseCommit).toBe(base);
    expect((await h.recordCheckout!({ place: ["s-1"] }, { worktrees }))).toMatchObject({ present: true, commits: 1 });
    // Removed with the branch: the next provision cuts it again, from now.
    await h.remove!({ place: ["s-1"] }, { worktrees, deleteBranch: true, force: true });
    git(repo, "commit", "-q", "--allow-empty", "-m", "main moved");
    await h.provision({ kind: "repo", repo }, request);
    expect(worktrees.all.get(key)!.baseCommit).toBe(git(repo, "rev-parse", "HEAD"));
    expect(again.repo?.branchCut).toBe(false);
  });
});

describe("a turn-end read racing a removal", () => {
  it("keeps the row removed when the removal commits while the read writes lost", async () => {
    const worktrees = rows();
    await markWorktreeProvisioning({ collection: worktrees, owner }, "k", ["s-1"]);
    let raced = false;
    const racing = Object.assign(Object.create(worktrees), {
      getOptional: async (k: string) => {
        const ref = await worktrees.getOptional(k);
        if (ref === undefined) return undefined;
        return {
          ...ref,
          updateState: (updater: (row: WorktreeResourceState) => WorktreeResourceState) =>
            ref.updateState((row: WorktreeResourceState) => {
              const out = updater(row);
              // The removal commits after this read computed `lost`, before it lands.
              if (!raced) {
                raced = true;
                worktrees.all.set(k, { ...worktrees.all.get(k)!, state: "removed" });
              }
              return out;
            }),
        };
      },
    });
    await recordWorktreeCheckout(racing, "k", { present: false, at: 1 });
    expect(raced).toBe(true);
    expect(worktrees.all.get("k")!.state).toBe("removed");
  });
});

describe("the pull requests on the branch", () => {
  it("are added to the row once each", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const repository = await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null });
    expect(repository).toBe("github.com/o/r");
    // The run can repoint the remote its checkout shares; the repository asked is still the pinned one.
    git(place.cwd, "remote", "set-url", "origin", "https://github.com/someone-else/elsewhere.git");
    expect(await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null })).toBe("github.com/o/r");
    const gh = join(tempDir("gh"), "gh");
    writeFileSync(
      gh,
      `#!/bin/sh\necho '[{"number":7,"html_url":"https://github.com/o/r/pull/7","title":"T","state":"open","created_at":"2030-01-01T00:00:00Z","head":{"ref":"fsd/s-1"}}]'\n`,
      { mode: 0o755 },
    );
    const session = new Map<string, Record<string, unknown>>();
    const observed = {
      getOptional: async (k: string) => (session.has(k) ? { state: session.get(k) } : undefined),
      upsert: async (k: string, u: Record<string, unknown>) => session.set(k, { ...session.get(k), ...u }),
    };
    const ctx = { resources: { "observed-pull-requests": observed }, request: { identity: { id: "r1" } } };
    for (let i = 0; i < 2; i++) {
      const result = await recordBranchPullRequests(ctx, { cwd: place.cwd, gh, repository, worktree: { collection: worktrees, key } });
      expect(result.status).toBe("recorded");
    }
    expect(worktrees.all.get(key)!.pullRequests).toEqual([{ url: "https://github.com/o/r/pull/7", number: 7, state: "open", title: "T" }]);
  });

  it("keeps both of two turns' additions when they end together", async () => {
    const worktrees = rows();
    await markWorktreeProvisioning({ collection: worktrees, owner }, "k", ["s-1"]);
    const pr = (n: number) => ({ url: `https://github.com/o/r/pull/${n}`, number: n, state: "open", title: null });
    await Promise.all([addWorktreePullRequests(worktrees, "k", [pr(1)]), addWorktreePullRequests(worktrees, "k", [pr(2)])]);
    expect(worktrees.all.get("k")!.pullRequests.map((p) => p.number).sort()).toEqual([1, 2]);
  });

  it("refreshes a known pull request opened before this turn, and adds no unknown older one", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    await addWorktreePullRequests(worktrees, key, [{ url: "https://github.com/o/r/pull/7", number: 7, state: "open", title: "T" }]);
    const repository = await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null });
    const gh = join(tempDir("gh"), "gh");
    writeFileSync(
      gh,
      "#!/bin/sh\necho '[" +
        '{"number":7,"html_url":"https://github.com/o/r/pull/7","title":"T","state":"closed","merged_at":"2030-01-02T00:00:00Z","created_at":"2030-01-01T00:00:00Z","head":{"ref":"fsd/s-1"}},' +
        '{"number":8,"html_url":"https://github.com/o/r/pull/8","title":"Old","state":"open","created_at":"2030-01-01T00:00:00Z","head":{"ref":"fsd/s-1"}}' +
        "]'\n",
      { mode: 0o755 },
    );
    const observed = { getOptional: async () => undefined, upsert: async () => undefined };
    const ctx = { resources: { "observed-pull-requests": observed }, request: { identity: { id: "r1" } } };
    // This turn started after both were opened.
    const result = await recordBranchPullRequests(ctx, {
      cwd: place.cwd,
      gh,
      repository,
      openedSince: Date.parse("2031-01-01T00:00:00Z"),
      worktree: { collection: worktrees, key },
    });
    expect(result.status).toBe("recorded");
    expect(worktrees.all.get(key)!.pullRequests).toEqual([{ url: "https://github.com/o/r/pull/7", number: 7, state: "merged", title: "T" }]);
  });

  it("lists the pull request the session started on, opened before any turn, on the row but not the session's record", async () => {
    const h = host();
    const worktrees = rows();
    const place = await h.provision({ kind: "repo", repo }, { place: ["s-1"], branch: "fsd/s-1", worktrees: { collection: worktrees, owner } });
    const key = worktreeKey(h.hostId(), ["s-1"]);
    const repository = await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null });
    expect(repository).toBe("github.com/o/r");
    const gh = join(tempDir("gh"), "gh");
    writeFileSync(
      gh,
      "#!/bin/sh\necho '[" +
        '{"number":7,"html_url":"https://github.com/o/r/pull/7","title":"Started on","state":"open","created_at":"2030-01-01T00:00:00Z","head":{"ref":"fsd/s-1"}},' +
        '{"number":6,"html_url":"https://github.com/o/r/pull/6","title":"Old","state":"closed","created_at":"2029-01-01T00:00:00Z","head":{"ref":"fsd/s-1"}}' +
        "]'\n",
      { mode: 0o755 },
    );
    const session = new Map<string, Record<string, unknown>>();
    const observed = {
      getOptional: async (k: string) => (session.has(k) ? { state: session.get(k) } : undefined),
      upsert: async (k: string, u: Record<string, unknown>) => session.set(k, { ...session.get(k), ...u }),
    };
    const ctx = { resources: { "observed-pull-requests": observed }, request: { identity: { id: "r1" } } };
    const result = await recordBranchPullRequests(ctx, {
      cwd: place.cwd,
      gh,
      repository,
      openedSince: Date.parse("2031-01-01T00:00:00Z"),
      worktree: { collection: worktrees, key, startedOn: 7 },
    });
    expect(result).toMatchObject({ status: "recorded", pullRequests: [] });
    expect(session.size).toBe(0);
    // The one it started on, not the branch's other older one.
    expect(worktrees.all.get(key)!.pullRequests).toEqual([{ url: "https://github.com/o/r/pull/7", number: 7, state: "open", title: "Started on" }]);
  });
});

describe("the repository the branch check asks", () => {
  it("is the record's remote for a clone of an allowed remote, whatever the run sets the clone's remote to", async () => {
    const h = localWorkspaceHost({
      root,
      remotes: { allow: ["file"] },
      source: noSource,
      // The fixture remote is a file URL; it stands for the GitHub repository o/r.
      pullRequestRepo: (url) => (url === upstream.url ? "github.com/o/r" : undefined),
    });
    const place = await h.provision({ kind: "repo", repo: upstream.url }, { place: ["s-clone"], branch: "fsd/s-clone" });
    const remote = place.repo!.remote;
    // The clone's config is the run's to write: a remote it adds names another repository.
    git(place.cwd, "remote", "add", "origin", "https://github.com/someone-else/elsewhere.git");
    expect(await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null, remote })).toBe("github.com/o/r");
    // No record of the remote, nothing to ask: the clone's config is never read for it.
    expect(await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null })).toBeUndefined();
    // A remote the checkout is not a clone of is not its repository.
    expect(await h.pullRequestRepository!({ cwd: place.cwd, baseRef: null, remote: createRemote("other").url })).toBeUndefined();
  });
});

describe("a row's name", () => {
  it("is a slug of at most 32 then 6 hex, falling back to the place's last segment", () => {
    expect(worktreeName("k", "A".repeat(50), ["x"])).toMatch(/^a{32}-[0-9a-f]{6}$/);
    expect(worktreeName("k", undefined, ["Session_ABC"])).toMatch(/^session-abc-[0-9a-f]{6}$/);
    expect(worktreeName("k", "!!!", [".."])).toMatch(/^worktree-[0-9a-f]{6}$/);
  });
});
