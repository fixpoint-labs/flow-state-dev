/**
 * The live checkout: a run answered `live` works in a listed repository's
 * checkout itself, not a worktree of it, so a dev server already running from
 * that checkout reloads its edits. The host makes no worktree and cuts no
 * branch, refuses while the checkout is on a preview branch, and never
 * removes the checkout.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError } from "../src/local-host";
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
});
