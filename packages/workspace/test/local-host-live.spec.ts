/**
 * The live checkout: a run answered `live` works in a listed repository's
 * checkout itself, not a worktree of it, so a dev server already running from
 * that checkout reloads its edits. The host makes no worktree and cuts no
 * branch, refuses while the checkout is on a preview branch, and never
 * removes the checkout.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError } from "../src/local-host";
import { localRepoWorkspaceHost } from "../src/local-repo-host";
import { commitTurn } from "../src/turn-commit";
import { createRemote, git, tempDir } from "./git-fixtures";

const noSource = () => ({ kind: "refused" as const, reason: "unused", message: "unused" });

let root: string;
let repo: string;

beforeEach(() => {
  root = tempDir("host");
  const remote = createRemote("marker A");
  repo = join(tempDir("checkout"), "repo");
  git(join(repo, ".."), "clone", "-q", remote.bare, repo);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function host() {
  return localWorkspaceHost({ root, remotes: { allow: [] }, localRepositories: [repo], source: noSource });
}

describe("a live checkout", () => {
  it("is the listed repository's checkout itself: no worktree, no branch cut", async () => {
    const h = host();
    const before = git(repo, "worktree", "list", "--porcelain");

    const located = h.locate({ kind: "repo", repo, live: true }, { place: ["live"] });
    const place = await h.provision({ kind: "repo", repo, live: true }, { place: ["live"] });

    expect(located.cwd).toBe(repo);
    expect(place.cwd).toBe(repo);
    expect(place.repo).toMatchObject({ branch: "main", created: false });
    expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
    expect(git(repo, "branch", "--show-current")).toBe("main");
  });

  it("is refused while the checkout is on a preview branch, which a build rewrites", async () => {
    git(repo, "switch", "-q", "-c", "preview/jake");

    const refusal = await host().provision({ kind: "repo", repo, live: true }, { place: ["live"] }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(WorkspaceRefusedError);
    expect((refusal as WorkspaceRefusedError).reason).toBe("preview-on");
  });

  it("is refused for a repository the host does not list", async () => {
    const other = join(tempDir("other"), "repo");
    git(join(other, ".."), "init", "-q", other);

    const refusal = await host().provision({ kind: "repo", repo: other, live: true }, { place: ["live"] }).catch((error: unknown) => error);

    expect((refusal as WorkspaceRefusedError).reason).toBe("live-unlisted");
  });

  it("is never removed: removal refuses it, and the checkout stays", async () => {
    const h = host();
    await h.provision({ kind: "repo", repo, live: true }, { place: ["live"] });

    const refusal = await h.remove!({ cwd: repo }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(WorkspaceRefusedError);
    expect((refusal as WorkspaceRefusedError).reason).toBe("live-checkout");
    expect(git(repo, "rev-parse", "--show-toplevel")).toBe(repo);
  });

  it("reports the commit it is on, and that branch", async () => {
    const place = await host().provision({ kind: "repo", repo, live: true }, { place: ["live"] });
    expect(place.repo?.baseCommit).toBe(git(repo, "rev-parse", "HEAD"));
  });

  // A run there would commit over, or beside, work the user hasn't finished.
  it("asked for a clean checkout, is refused over uncommitted changes, naming them, and changes nothing", async () => {
    writeFileSync(join(repo, "mine.txt"), "half done\n");
    git(repo, "add", "mine.txt");
    writeFileSync(join(repo, "loose.txt"), "scratch\n");
    const before = git(repo, "status", "--porcelain");

    const refusal = await host().provision({ kind: "repo", repo, live: true }, { place: ["live"], live: { clean: true } }).catch((error: unknown) => error);

    expect(refusal).toMatchObject({ reason: "live-dirty" });
    expect((refusal as Error).message).toMatch(/mine\.txt, loose\.txt/);
    expect(git(repo, "status", "--porcelain")).toBe(before);
    // Work that goes on there may find its own uncommitted files.
    await expect(host().provision({ kind: "repo", repo, live: true }, { place: ["live"] })).resolves.toMatchObject({ cwd: repo });
  });

  it("is refused once the checkout left the branch the work began on", async () => {
    git(repo, "switch", "-q", "-c", "other");
    const refusal = await host().provision({ kind: "repo", repo, live: true }, { place: ["live"], live: { branch: "main" } }).catch((error: unknown) => error);
    expect(refusal).toMatchObject({ reason: "live-moved" });
    expect((refusal as Error).message).toMatch(/is on other, and this work began on main/);
  });

  it("keeps the caller's run files out of git before anything runs there", async () => {
    const ignored = { dir: ".flow-state/runs", rule: "/.flow-state/runs", guards: () => true, why: "test" };
    await host().provision({ kind: "repo", repo, live: true }, { place: ["live"], ignored, live: { clean: true } });
    mkdirSync(join(repo, ".flow-state/runs"), { recursive: true });
    writeFileSync(join(repo, ".flow-state/runs/q.md"), "?");
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("the host's commit there takes the run's own files alone, and leaves the user's as they were, staged ones too", async () => {
    const place = await host().provision({ kind: "repo", repo, live: true }, { place: ["live"] });
    writeFileSync(join(repo, "run.txt"), "the run's\n");
    writeFileSync(join(repo, "staged.txt"), "the user's\n");
    git(repo, "add", "staged.txt");
    writeFileSync(join(repo, "loose.txt"), "the user's\n");

    const made = await commitTurn(place, { message: "turn", own: (path) => path === "run.txt" });

    expect(git(repo, "show", "--name-only", "--format=", "HEAD")).toBe("run.txt");
    expect(made.commit).toBe(git(repo, "rev-parse", "HEAD"));
    expect([...made.left].sort()).toEqual(["loose.txt", "staged.txt"]);
    expect(git(repo, "status", "--porcelain").split("\n").map((line) => line.trim())).toEqual(["A  staged.txt", "?? loose.txt"]);
    // Nothing of its own left: no commit.
    expect(await commitTurn(place, { message: "again", own: () => false })).toMatchObject({ commit: null });
  });

  it("localRepoWorkspaceHost offers it to its one user alone, for a run that asks", async () => {
    const h = localRepoWorkspaceHost({ root, repo, live: { userId: "jake" } });
    const as = (userId: string) => ({ user: { identity: { userId } } }) as unknown as Parameters<typeof h.source>[0];
    expect(await h.source(as("jake"))).toMatchObject({ repo, live: "if-asked" });
    expect(await h.source(as("someone"))).not.toHaveProperty("live");
    // Offered is not chosen: provisioned as answered, it is a worktree.
    const place = await h.provision(await h.source(as("jake")), { place: ["run"], branch: "fsd/run" });
    expect(place.cwd).not.toBe(repo);
  });
});
