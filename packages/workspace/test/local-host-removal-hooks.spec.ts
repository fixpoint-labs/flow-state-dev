/**
 * `onRemoved`: what a removal hands each harness's remover. A hook sees the
 * worktree already gone, in the order registered, while the removal still
 * holds the place; what it leaves, or its failure, is named on the result and
 * never fails a removal that happened. A refused removal calls no hook, since
 * the worktree, and the state a harness kept for it, are still in use.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError, type WorktreeRemovalHook } from "../src/local-host";
import { worktreeLockPath } from "../src/occupancy";
import { createRemote, git, tempDir } from "./git-fixtures";

const noSource = () => ({ kind: "refused" as const, reason: "unused", message: "unused" });

let root: string;
let repo: string;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  root = tempDir("host");
  repo = join(tempDir("person"), "repo");
  git(join(repo, ".."), "clone", "-q", createRemote("marker A").url, repo);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

async function made(onRemoved: readonly WorktreeRemovalHook[]) {
  const h = localWorkspaceHost({ root, remotes: { allow: [] }, localRepositories: [repo], source: noSource, onRemoved });
  const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
  return { h, place };
}

describe("a removal's hooks", () => {
  it("run in order once git has removed the worktree, while the removal still holds it", async () => {
    const seen: string[] = [];
    const observe = (name: string): WorktreeRemovalHook => async ({ cwd }) => {
      // The worktree is gone, so its state is nobody's; the in-use lock is held, so no new run starts there.
      expect(existsSync(cwd)).toBe(false);
      expect(git(repo, "worktree", "list")).not.toContain(cwd);
      expect(existsSync(worktreeLockPath(cwd))).toBe(true);
      seen.push(`${name}:${cwd}`);
      return [];
    };
    const { h, place } = await made([observe("cursor"), observe("claude-code")]);

    const removed = await h.remove!({ place: ["run-1"] });

    expect(seen).toEqual([`cursor:${place.cwd}`, `claude-code:${place.cwd}`]);
    expect(removed.leftBehind).toEqual([]);
  });

  it("name what they left, and a hook that throws, and the removal still answers removed", async () => {
    const after = vi.fn(async () => [{ path: "/state/b", reason: "held open" }]);
    const { h, place } = await made([
      async () => [{ path: "/state/a", reason: "another path shares it" }],
      async () => {
        throw new Error("disk went read-only");
      },
      after,
    ]);

    const removed = await h.remove!({ place: ["run-1"] });

    expect(existsSync(place.cwd)).toBe(false);
    expect(after).toHaveBeenCalledOnce();
    expect(removed.leftBehind).toEqual([
      { path: "/state/a", reason: "another path shares it" },
      { path: place.cwd, reason: "a removal hook failed: disk went read-only" },
      { path: "/state/b", reason: "held open" },
    ]);
  });

  it("are not called when the removal is refused", async () => {
    const hook = vi.fn(async () => []);
    const { h, place } = await made([hook]);
    writeFileSync(join(place.cwd, "scratch.txt"), "work that exists nowhere else");

    const refusal = await h.remove!({ place: ["run-1"] }).catch((error: unknown) => error);

    expect((refusal as WorkspaceRefusedError).reason).toBe("uncommitted-work");
    expect(hook).not.toHaveBeenCalled();
  });

  it("are not called when the caller will make the worktree again, so its conversations go on", async () => {
    const hook = vi.fn(async () => []);
    const { h, place } = await made([hook]);

    await h.remove!({ place: ["run-1"] }, { keepHarnessState: true });

    expect(existsSync(place.cwd)).toBe(false);
    expect(hook).not.toHaveBeenCalled();
  });

  it("are not called, and nothing is removed, when the caller's last look under the locks says it is needed", async () => {
    const hook = vi.fn(async () => []);
    const { h, place } = await made([hook]);
    const confirm = vi.fn(async () => {
      // No run can start here between this answer and the removal.
      expect(existsSync(worktreeLockPath(place.cwd))).toBe(true);
      return false;
    });

    const refusal = await h.remove!({ place: ["run-1"] }, { confirm, force: true }).catch((error: unknown) => error);

    expect((refusal as WorkspaceRefusedError).reason).toBe("still-needed");
    expect(confirm).toHaveBeenCalledOnce();
    expect(existsSync(place.cwd)).toBe(true);
    expect(hook).not.toHaveBeenCalled();
    // The refusal let go of the place.
    expect(existsSync(worktreeLockPath(place.cwd))).toBe(false);
  });
});
