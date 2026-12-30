/**
 * A checkout whose `origin` can't be reached (offline, no access to the git
 * host, a path this machine can't see) still opens: the host asks the remote
 * for its default branch when a run is cut, not at start. While it can't
 * answer, a cut fails naming the remote, never falls back to `HEAD` (which may
 * be a preview branch carrying every run in flight); once it answers, runs are
 * cut from its default branch.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../labs/test-support/contract";
import { openWorkstation } from "../host.mts";
import { cutFromOriginDefault } from "../server/origin-base.ts";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });

/** A checkout of a bare `origin` on `main`, sitting on a preview branch. */
function checkout() {
  const data = mkdtempSync(join(tmpdir(), "workstation-offline-origin-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const bare = join(data, "origin.git");
  git(data, "init", "-q", "--bare", "-b", "main", bare);
  const repo = join(data, "repo");
  git(data, "clone", "-q", bare, repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-q", "-c", "preview/u");
  return { data, bare, repo, runsRoot: join(data, "runs") };
}

describe("a checkout whose origin can't be reached", () => {
  it("still opens the host", async () => {
    const { data, bare, repo, runsRoot } = checkout();
    renameSync(bare, `${bare}.away`);
    const flowState = await openWorkstation({
      store: join(data, "workstation.sqlite"),
      model: "test/scripted",
      userId: "alice",
      workdir: repo,
      runsRoot,
      scriptedHarnessStepMs: 50,
      modelResolver: scriptedModels({}) as never,
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
    expect(flowState).toBeDefined();
  });

  it("fails a cut naming the remote while it can't answer, never cutting from HEAD, and cuts from its default branch once it does", async () => {
    const { bare, repo, runsRoot } = checkout();
    const workspace = cutFromOriginDefault(localRepoWorkspaceHost({ root: runsRoot, repo }), runsRoot, repo);
    renameSync(bare, `${bare}.away`);
    await expect(workspace.source({} as never)).rejects.toThrow(/origin remote didn't name its default branch/);
    renameSync(`${bare}.away`, bare);
    expect(await workspace.source({} as never)).toMatchObject({ kind: "repo", repo, baseRef: "origin/main" });
  });
});
