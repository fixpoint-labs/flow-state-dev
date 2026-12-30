/**
 * The harness session flow, against a stub harness rather than a real one:
 * what it does is the same for every harness it runs.
 *
 * Refused while a turn runs is concurrency the engine enforces at its dispatch
 * seam, which `runAction` bypasses; the goal check
 * `goals/harness-manager/session-worktree-lifecycle` proves it over HTTP.
 *
 * Red states produced before these were trusted:
 *   - drop the "already titled" guard: the second turn retitles the session.
 *   - drop the empty-title guard: a whitespace-only prompt writes an empty title.
 *   - drop the `branch` null check: the turn-end check reads a directory for a
 *     host that said its session has no branch.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { DEFAULT_ORG_ID, handler } from "@flow-state-dev/core";
import type { HarnessBlock, HarnessCallbackContext } from "@flow-state-dev/core/harness";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { runView } from "@flow-state-dev/engine/internal";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { worktreeLockPath } from "@flow-state-dev/workspace";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/** A turn's `changes` view, run as the view route runs it: its answer's output. */
const viewChanges = async (options: Omit<Parameters<typeof runView>[0], "viewName">) => (await runView({ ...options, viewName: "changes" })).output;

import {
  HARNESS_SESSION_ATTACH_MISSING,
  HARNESS_SESSION_ATTACH_NOT_YOURS,
  HARNESS_SESSION_ATTACHED_BRANCH_CHANGED,
  HARNESS_SESSION_REMOVE_NOT_OWNER,
  HARNESS_SESSION_REMOVE_UNSUPPORTED,
  harnessSessionFeeds,
  harnessSessionFlow,
  harnessSessionStartSchema,
  harnessSessionStateSchema,
  type HarnessSessionPlace,
  type HarnessSessionState,
  type HarnessSessionWorkspace,
} from "../src";
import { harnessSessionTitle } from "../src/session-flow";

/** A harness that asks which conversation to continue, as every harness does, then runs nothing. */
const stubAgent = (feeds: HarnessFeeds) =>
  handler({
    name: "stub-harness",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async (_input, ctx) => {
      await feeds.resume(ctx as unknown as HarnessCallbackContext);
      return { outcome: "completed" };
    },
  }) as unknown as HarnessBlock;

/** A host whose sessions work in one empty directory, logging each place it is asked to locate. */
function noWorkspace(branch: string | null = null): HarnessSessionWorkspace & { located: HarnessSessionPlace[] } {
  const located: HarnessSessionPlace[] = [];
  const dir = mkdtempSync(join(tmpdir(), "session-flow-nowhere-"));
  return {
    located,
    provision: async () => dir,
    locate: (place) => {
      located.push(place);
      return dir;
    },
    branch: () => branch,
  };
}

/** One turn of `sessionId`, born with a model the first time, as a create through the flow's routes would be. */
async function turn(
  stores: ReturnType<typeof createInMemoryStores>,
  sessionId: string,
  prompt: string,
  workspace = noWorkspace(),
  agent: (feeds: HarnessFeeds) => HarnessBlock = stubAgent,
) {
  if ((await stores.session.get(sessionId)) === undefined) {
    const now = Date.now();
    await stores.session.set(
      sessionId,
      { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
      "any" as never,
    );
  }
  return runAction({
    flow: harnessSessionFlow({ kind: "stub-session", workspace, agent }),
    actionName: "turn",
    input: { prompt },
    userId: "u",
    orgId: DEFAULT_ORG_ID,
    sessionId,
    stores,
    runtimeConfig: {},
  } as never);
}

describe("a harness session's title", () => {
  it("is its first prompt, so the rail lists a person's words rather than an id, and later turns keep it", async () => {
    const stores = createInMemoryStores();
    await turn(stores, "s-title", "Fix the flaky retry test\nit fails on CI only");
    expect((await stores.session.get("s-title"))?.title).toBe("Fix the flaky retry test");
    await turn(stores, "s-title", "now something else entirely");
    expect((await stores.session.get("s-title"))?.title).toBe("Fix the flaky retry test");
  });

  it("waits for a prompt with words in it, rather than writing an empty title", async () => {
    const stores = createInMemoryStores();
    await turn(stores, "s-blank", "   \n  ");
    expect((await stores.session.get("s-blank"))?.title).toBeUndefined();
    await turn(stores, "s-blank", "Now a real prompt");
    expect((await stores.session.get("s-blank"))?.title).toBe("Now a real prompt");
  });

  it("is one line, collapsed and cut to a length a rail can hold", () => {
    expect(harnessSessionTitle("\n  a   b\tc  \nsecond")).toBe("a b c");
    const cut = harnessSessionTitle("x".repeat(200));
    expect(cut).toHaveLength(60);
    expect(cut.endsWith("…")).toBe(true);
  });
});

describe("the turn-end pull request check", () => {
  // A harness that asks for its working directory takes the worktree's hold, which locates it once; the check locates it again.
  it("is left out when the host says the session has no branch, so it reads no directory the host didn't name", async () => {
    const workspace = noWorkspace(null);
    await turn(createInMemoryStores(), "s-nobranch", "hello", workspace, provisioningAgent());
    expect(workspace.located).toHaveLength(1);
  });

  it("looks for the session's working directory when the host names its branch", async () => {
    const workspace = noWorkspace("sessions/s-branch");
    await turn(createInMemoryStores(), "s-branch", "hello", workspace, provisioningAgent());
    expect(workspace.located).toEqual([
      { flowKind: "stub-session", sessionId: "s-branch", userId: "u" },
      { flowKind: "stub-session", sessionId: "s-branch", userId: "u" },
    ]);
  });

  it("is left out for a turn that never held the worktree, which has nothing of its own there to read", async () => {
    const workspace = noWorkspace("sessions/s-never");
    await turn(createInMemoryStores(), "s-never", "hello", workspace);
    expect(workspace.located).toEqual([]);
  });
});

/** A harness that provisions its working directory, as a real one does, and waits on `gate` when given one. */
const provisioningAgent = (gate?: Promise<void>) => (feeds: HarnessFeeds) =>
  handler({
    name: "provisioning-harness",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async (_input, ctx) => {
      await feeds.resume(ctx as unknown as HarnessCallbackContext);
      await feeds.cwd(ctx as unknown as HarnessCallbackContext);
      await gate;
      return { outcome: "completed" };
    },
  }) as unknown as HarnessBlock;

/** Where the recording workspace's sessions "work": real paths, since a turn holds its worktree's in-use lock beside it. */
const places = mkdtempSync(join(tmpdir(), "session-flow-places-"));

/** A workspace that logs what it was asked, and writes each session's row with the branch it gives it, as a host does. */
/** Owner sessions whose worktrees are another user's: not in this user's list of rows. */
const othersWorktrees = new Set<string>(["s-owner-other", "s-owner-other-pr"]);

function recordingWorkspace() {
  const provisioned: Array<{ place: HarnessSessionPlace; start: unknown }> = [];
  const removed: Array<{ place: HarnessSessionPlace; deleteBranch: boolean; force: boolean }> = [];
  const located: HarnessSessionPlace[] = [];
  const workspace: HarnessSessionWorkspace = {
    provision: async (place, request) => {
      provisioned.push({ place, start: request?.start });
      const path = join(places, place.sessionId);
      if (request?.worktrees === undefined) return path;
      const key = `test/${place.sessionId}`;
      await request.worktrees.collection.upsert(key, { key, path, branch: "fix/review-notes", state: "ready" });
      return { path, worktree: key };
    },
    locate: (place) => {
      located.push(place);
      return join(places, place.sessionId);
    },
    branch: () => "sessions/never-read",
    pullRequestRepository: async () => "github.com/acme/app",
    remove: async (place, options) => {
      removed.push({ place, ...options });
      return { branchDeleted: options.deleteBranch };
    },
    // As a real host does: attaching succeeds only on a row in the user's own list.
    attach: async (owner) => (othersWorktrees.has(owner.sessionId) ? null : `row/${owner.sessionId}`),
  };
  return { workspace, provisioned, removed, located };
}

async function seed(stores: ReturnType<typeof createInMemoryStores>, sessionId: string, state: Record<string, unknown>) {
  const now = Date.now();
  await stores.session.set(
    sessionId,
    { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
    "any" as never,
  );
}

function act(
  stores: ReturnType<typeof createInMemoryStores>,
  sessionId: string,
  workspace: HarnessSessionWorkspace,
  actionName: string,
  input: unknown,
  gate?: Promise<void>,
  agent: (feeds: HarnessFeeds) => HarnessBlock = provisioningAgent(gate),
) {
  return runAction({
    flow: harnessSessionFlow({ kind: "stub-session", workspace, agent }),
    actionName,
    input,
    userId: "u",
    orgId: DEFAULT_ORG_ID,
    sessionId,
    stores,
    runtimeConfig: {},
  } as never);
}

describe("the git dirs a session's harness may write", () => {
  const ctx = (state: Record<string, unknown>) =>
    ({
      request: { identity: { id: "r-git" } },
      session: { identity: { id: "s-git" }, metadata: {}, state, atomicState: async () => undefined },
    }) as unknown as HarnessCallbackContext;

  // A sandboxed harness (Codex) can do git in the worktree only with these.
  it("are the workspace's, asked for the session's place, and for its owner's when it works in another session's worktree", async () => {
    const asked: string[] = [];
    const { workspace } = recordingWorkspace();
    const feeds = harnessSessionFeeds("stub-session", {
      ...workspace,
      gitDirs: (place) => (asked.push(place.sessionId), [`/repo/.git/worktrees/${place.sessionId}`]),
    });
    expect(await feeds.gitDirs!(ctx({}))).toEqual(["/repo/.git/worktrees/s-git"]);
    expect(await feeds.gitDirs!(ctx({ start: { worktreeOf: "s-owner" } }))).toEqual(["/repo/.git/worktrees/s-owner"]);
    expect(asked).toEqual(["s-git", "s-owner"]);
  });

  it("are none when the workspace names none", async () => {
    const { workspace } = recordingWorkspace();
    expect(await harnessSessionFeeds("stub-session", workspace).gitDirs!(ctx({}))).toEqual([]);
  });
});

describe("where a session starts", () => {
  it("takes no hold on the worktree through feeds used without the flow, which has no turn end to let it go", async () => {
    const { workspace } = recordingWorkspace();
    const feeds = harnessSessionFeeds("stub-session", workspace);
    const cwd = join(places, "s-standalone");
    mkdirSync(cwd, { recursive: true });
    const ctx = (request: string) =>
      ({
        request: { identity: { id: request } },
        session: { identity: { id: "s-standalone" }, metadata: {}, state: { model: "stub-model" }, atomicState: async () => undefined },
      }) as unknown as HarnessCallbackContext;

    await feeds.cwd(ctx("r1"));
    expect(existsSync(worktreeLockPath(cwd))).toBe(false);
    // A second turn's feed resolves rather than waiting on a hold nothing lets go of.
    await expect(feeds.cwd(ctx("r2"))).resolves.toBe(cwd);
  });

  it("holds the worktree through the pull-request check, so the next turn there can't open one this turn takes for its own", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    await seed(stores, "s-pr-lease", { model: "stub-model" });
    const cwd = join(places, "s-pr-lease");
    mkdirSync(cwd, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "fix/review-notes"], { cwd, stdio: "pipe" });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd, stdio: "pipe" });
    // A `gh` that says whether the turn's in-use lock is still there when it is asked.
    const bin = mkdtempSync(join(tmpdir(), "session-flow-gh-"));
    const seen = join(bin, "seen");
    writeFileSync(
      join(bin, "gh"),
      `#!/bin/sh\nif [ -e '${worktreeLockPath(cwd)}' ]; then echo held > '${seen}'; else echo free > '${seen}'; fi\necho '[]'\n`,
      { mode: 0o755 },
    );
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ""}`;
    try {
      await act(stores, "s-pr-lease", workspace, "turn", { prompt: "go" });
    } finally {
      process.env.PATH = path;
    }

    expect(readFileSync(seen, "utf8").trim()).toBe("held");
    expect(existsSync(worktreeLockPath(cwd))).toBe(false);
  });

  it("is handed to the workspace on every provision, so the first one can honour it", async () => {
    const stores = createInMemoryStores();
    const { workspace, provisioned } = recordingWorkspace();
    await seed(stores, "s-start", { model: "stub-model", start: { pullRequest: 812 } });

    await act(stores, "s-start", workspace, "turn", { prompt: "address the review" });

    expect(provisioned.map((call) => call.start)).toEqual([{ pullRequest: 812 }]);
  });

  it("records only the key of its worktree's row, which owns the path and branch", async () => {
    const stores = createInMemoryStores();
    const { workspace, located } = recordingWorkspace();
    await seed(stores, "s-record", { model: "stub-model", start: { branch: "fix/review-notes" } });

    await act(stores, "s-record", workspace, "turn", { prompt: "go" });

    const state = (await stores.session.get("s-record"))?.state as Record<string, unknown>;
    expect(state.workspace).toEqual({ worktree: "test/s-record" });
    // Located once for the turn's in-use lease, once for the turn-end check, which ran on the row's branch.
    expect(located).toHaveLength(2);
  });

  it("reads a record stored with copies of the path and branch as no pointer, and points it at the row on the next turn", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    await seed(stores, "s-legacy", {
      model: "stub-model",
      workspace: { path: join(places, "s-legacy"), branch: "old", removed: false, owner: "s-legacy", worktree: null },
    });

    await act(stores, "s-legacy", workspace, "turn", { prompt: "go" });

    const state = (await stores.session.get("s-legacy"))?.state as Record<string, unknown>;
    expect(state.workspace).toEqual({ worktree: "test/s-legacy" });
  });

  it("is checked at create: a malformed start is refused, so a session never starts somewhere it didn't ask for", () => {
    expect(harnessSessionStartSchema.safeParse({ base: "origin/main" }).success).toBe(true);
    expect(harnessSessionStartSchema.safeParse({ base: "main", branch: "x" }).success).toBe(false);
    expect(harnessSessionStartSchema.safeParse({ pullRequest: -1 }).success).toBe(false);
    expect(harnessSessionStateSchema.shape.start.isOptional()).toBe(true);
  });
});

describe("a turn's hold on its worktree", () => {
  it("is taken while the turn works there and let go when it ends, so a removal from any caller sees it", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    await seed(stores, "s-held", { model: "stub-model" });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const lock = worktreeLockPath(join(places, "s-held"));

    const running = act(stores, "s-held", workspace, "turn", { prompt: "long" }, gate);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(lock)).toBe(true);
    open();
    await running;
    expect(existsSync(lock)).toBe(false);
  });
});

describe("removing a session's worktree", () => {
  it("goes through the workspace's remove and leaves the session's pointer as it was", async () => {
    const stores = createInMemoryStores();
    const { workspace, removed } = recordingWorkspace();
    await seed(stores, "s-rm", { model: "stub-model" });
    await act(stores, "s-rm", workspace, "turn", { prompt: "go" });

    await act(stores, "s-rm", workspace, "removeWorktree", { deleteBranch: true });

    expect(removed).toEqual([{ place: { flowKind: "stub-session", sessionId: "s-rm", userId: "u" }, deleteBranch: true, force: false, worktrees: expect.objectContaining({ pattern: "worktrees/**" }) }]);
    // The host marks the row removed; the session still points at it.
    const state = (await stores.session.get("s-rm"))?.state as { workspace: unknown };
    expect(state.workspace).toEqual({ worktree: "test/s-rm" });
  });

  it("provisions again on the next turn", async () => {
    const stores = createInMemoryStores();
    const { workspace, provisioned } = recordingWorkspace();
    await seed(stores, "s-again", { model: "stub-model" });
    await act(stores, "s-again", workspace, "turn", { prompt: "go" });
    await act(stores, "s-again", workspace, "removeWorktree", {});
    await act(stores, "s-again", workspace, "turn", { prompt: "and again" });

    expect(provisioned).toHaveLength(2);
  });

  it("is refused on a host whose workspace removes nothing", async () => {
    const stores = createInMemoryStores();
    await seed(stores, "s-none", { model: "stub-model" });
    const result = (await act(stores, "s-none", noWorkspace(), "removeWorktree", {})) as { output?: unknown; items: unknown[] };
    expect(result.output).toBeUndefined();
    expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_REMOVE_UNSUPPORTED);
  });
});

/** A real git worktree for `sessionId` under the recording workspace's places, on `branch`. */
function ownerWorktree(sessionId: string, branch: string): string {
  const path = join(places, sessionId);
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: path, stdio: "pipe", timeout: 10_000 });
  git("init", "-q", "-b", branch);
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "owner's work");
  return path;
}

/** The flow's create check, as every create path asks it. */
function createCheck(workspace: HarnessSessionWorkspace) {
  const flow = harnessSessionFlow({ kind: "stub-session", workspace, agent: provisioningAgent() }) as unknown as {
    session: { createCheck: (input: unknown) => { ok: boolean; message?: string; status?: number } };
  };
  return (sessionId: string, state: Record<string, unknown>, tenantId?: string) =>
    flow.session.createCheck({
      principal: { userId: "u", orgId: DEFAULT_ORG_ID, ...(tenantId !== undefined ? { tenantId } : {}) },
      sessionId,
      flow: { kind: "stub-session", id: "stub-session" },
      state,
      via: "create",
      readCollectionResource: async () => undefined,
    });
}

describe("attaching a session to another session's worktree", () => {
  it("works in the owner's worktree on the owner's branch, provisions nothing, and records whose it is", async () => {
    const stores = createInMemoryStores();
    const { workspace, provisioned } = recordingWorkspace();
    const path = ownerWorktree("s-owner-a", "fix/owners-branch");
    await seed(stores, "s-attached-a", { model: "stub-model", start: { worktreeOf: "s-owner-a" } });

    await act(stores, "s-attached-a", workspace, "turn", { prompt: "follow up" });

    expect(provisioned).toEqual([]);
    const state = (await stores.session.get("s-attached-a"))?.state as Record<string, unknown>;
    expect(state.workspace).toEqual({ worktree: "row/s-owner-a" });
    expect(existsSync(path)).toBe(true);
  });

  it("is refused at create when the owner's worktree isn't there, or names itself", () => {
    const { workspace } = recordingWorkspace();
    ownerWorktree("s-owner-b", "main");
    const check = createCheck(workspace);

    expect(check("s-new", { model: "m", start: { worktreeOf: "s-owner-b" } }).ok).toBe(true);
    const missing = check("s-new", { model: "m", start: { worktreeOf: "s-never-made" } });
    expect(missing).toMatchObject({ ok: false, message: HARNESS_SESSION_ATTACH_MISSING, status: 404 });
    expect(check("s-self", { model: "m", start: { worktreeOf: "s-self" } }).ok).toBe(false);
  });

  it("is refused at create for another tenant's session, since the owner is looked up in the caller's tenant", () => {
    // A host whose places are per tenant, as every real one is: only tenant "a" has the owner's worktree.
    const tenantPath = (place: HarnessSessionPlace) => join(places, `${place.tenantId ?? "none"}--${place.sessionId}`);
    mkdirSync(tenantPath({ flowKind: "stub-session", tenantId: "a", sessionId: "s-owner-t" }), { recursive: true });
    const workspace: HarnessSessionWorkspace = { provision: async (place) => tenantPath(place), locate: tenantPath, branch: () => null };
    const check = createCheck(workspace);

    expect(check("s-new", { model: "m", start: { worktreeOf: "s-owner-t" } }, "a").ok).toBe(true);
    expect(check("s-new", { model: "m", start: { worktreeOf: "s-owner-t" } }, "b")).toMatchObject({ ok: false, status: 404 });
  });

  it("is refused at its turn for a worktree that isn't in the user's own list, and the harness never gets the path", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    const path = ownerWorktree("s-owner-other", "theirs");
    await seed(stores, "s-snooping", { model: "stub-model", start: { worktreeOf: "s-owner-other" } });

    const result = (await act(stores, "s-snooping", workspace, "turn", { prompt: "go" })) as { items: unknown[] };

    expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_ATTACH_NOT_YOURS);
    expect((await stores.session.get("s-snooping"))?.state).not.toHaveProperty("workspace.path", path);
  });

  it("reads nothing in another user's worktree after refusing it: no checkout read, no pull requests asked of GitHub", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    ownerWorktree("s-owner-other-pr", "theirs");
    await seed(stores, "s-snooping-pr", { model: "stub-model", start: { worktreeOf: "s-owner-other-pr" } });
    // A `gh` that leaves a mark when anything asks it.
    const bin = mkdtempSync(join(tmpdir(), "session-flow-gh-"));
    const asked = join(bin, "asked");
    writeFileSync(join(bin, "gh"), `#!/bin/sh\ntouch '${asked}'\necho '[]'\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ""}`;
    try {
      const result = (await act(stores, "s-snooping-pr", workspace, "turn", { prompt: "go" })) as { items: unknown[] };
      expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_ATTACH_NOT_YOURS);
    } finally {
      process.env.PATH = path;
    }

    expect(existsSync(asked)).toBe(false);
  });

  it("is refused on a host that keeps no list of worktrees, since it can't say whose a worktree is", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    ownerWorktree("s-owner-g", "main");
    await seed(stores, "s-attached-g", { model: "stub-model", start: { worktreeOf: "s-owner-g" } });

    const result = (await act(stores, "s-attached-g", { ...workspace, attach: undefined }, "turn", { prompt: "go" })) as { items: unknown[] };

    expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_ATTACH_NOT_YOURS);
  });

  it("is refused at a turn when the owner's worktree has gone since", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    await seed(stores, "s-orphan", { model: "stub-model", start: { worktreeOf: "s-owner-gone" } });

    const result = (await act(stores, "s-orphan", workspace, "turn", { prompt: "go" })) as { items: unknown[] };

    expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_ATTACH_MISSING);
  });

  it("holds the owner's worktree in use during its turn, the same lock the owner's turns take", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    const path = ownerWorktree("s-owner-c", "main");
    await seed(stores, "s-attached-c", { model: "stub-model", start: { worktreeOf: "s-owner-c" } });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));

    const running = act(stores, "s-attached-c", workspace, "turn", { prompt: "long" }, gate);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(worktreeLockPath(path))).toBe(true);
    open();
    await running;
    expect(existsSync(worktreeLockPath(path))).toBe(false);
  });

  it("makes the owner's next turn wait out an attached turn before provisioning, which could move the checkout", async () => {
    const stores = createInMemoryStores();
    const { workspace, provisioned } = recordingWorkspace();
    ownerWorktree("s-owner-h", "main");
    await seed(stores, "s-owner-h", { model: "stub-model" });
    await seed(stores, "s-attached-h", { model: "stub-model", start: { worktreeOf: "s-owner-h" } });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));

    const attached = act(stores, "s-attached-h", workspace, "turn", { prompt: "long" }, gate);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const owner = act(stores, "s-owner-h", workspace, "turn", { prompt: "mine" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(provisioned).toEqual([]);

    open();
    await attached;
    await owner;
    expect(provisioned.map((entry) => entry.place.sessionId)).toEqual(["s-owner-h"]);
  });

  it("can't remove the worktree: only its owner can", async () => {
    const stores = createInMemoryStores();
    const { workspace, removed } = recordingWorkspace();
    ownerWorktree("s-owner-d", "main");
    await seed(stores, "s-attached-d", { model: "stub-model", start: { worktreeOf: "s-owner-d" } });
    await act(stores, "s-attached-d", workspace, "turn", { prompt: "go" });

    const result = (await act(stores, "s-attached-d", workspace, "removeWorktree", {})) as { items: unknown[] };

    expect(JSON.stringify(result.items)).toContain(HARNESS_SESSION_REMOVE_NOT_OWNER);
    expect(removed).toEqual([]);
  });

  it("records its turn as failed when it leaves the worktree on another branch", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    ownerWorktree("s-owner-e", "fix/owners-branch");
    await seed(stores, "s-attached-e", { model: "stub-model", start: { worktreeOf: "s-owner-e" } });
    const switching = (feeds: HarnessFeeds) =>
      handler({
        name: "switching-harness",
        inputSchema: z.object({ prompt: z.string() }),
        execute: async (_input, ctx) => {
          await feeds.resume(ctx as unknown as HarnessCallbackContext);
          const cwd = await feeds.cwd(ctx as unknown as HarnessCallbackContext);
          execFileSync("git", ["checkout", "-q", "-b", "its-own"], { cwd, stdio: "pipe", timeout: 10_000 });
          return { outcome: "completed" };
        },
      }) as unknown as HarnessBlock;

    await act(stores, "s-attached-e", workspace, "turn", { prompt: "go" }, undefined, switching);

    const state = (await stores.session.get("s-attached-e"))?.state as { turns: Record<string, { error: string | null }> };
    const errors = Object.values(state.turns).map((turnRecord) => turnRecord.error);
    expect(errors.join(" ")).toContain(HARNESS_SESSION_ATTACHED_BRANCH_CHANGED);
    expect(errors.join(" ")).toContain("fix/owners-branch");
  });

  it("leaves a turn that stays on the owner's branch unmarked", async () => {
    const stores = createInMemoryStores();
    const { workspace } = recordingWorkspace();
    ownerWorktree("s-owner-f", "main");
    await seed(stores, "s-attached-f", { model: "stub-model", start: { worktreeOf: "s-owner-f" } });

    await act(stores, "s-attached-f", workspace, "turn", { prompt: "go" });

    const state = (await stores.session.get("s-attached-f"))?.state as { turns: Record<string, { error: string | null }> };
    expect(Object.values(state.turns).map((turnRecord) => turnRecord.error)).toEqual([null]);
  });
});

describe("the user's worktree rows", () => {
  it("are read-only to the model's resource tools, so only the workspace host writes a row", () => {
    const flow = harnessSessionFlow({ kind: "stub-session", workspace: { provision: async () => "/x", locate: () => "/x", branch: () => null }, agent: provisioningAgent() }) as unknown as {
      resources: Record<string, unknown>;
      resourceVisibility: (ctx: unknown, resource: { name: string; ref: unknown }) => string;
    };
    expect(flow.resources.worktrees).toBeDefined();
    expect(flow.resourceVisibility({}, { name: "worktrees", ref: {} })).toBe("read-only");
    expect(flow.resourceVisibility({}, { name: "observed-pull-requests", ref: {} })).toBe("visible");
  });
});

describe("a fresh checkout's setup, on the turn that waits for it", () => {
  /** A harness that asks for its working directory, as every harness does before it runs. */
  const cwdAgent = (feeds: HarnessFeeds) =>
    handler({
      name: "stub-harness",
      inputSchema: z.object({ prompt: z.string() }),
      execute: async (_input, ctx) => {
        await feeds.resume(ctx as unknown as HarnessCallbackContext);
        await feeds.cwd(ctx as unknown as HarnessCallbackContext);
        return { outcome: "completed" };
      },
    }) as unknown as HarnessBlock;

  async function cwdTurn(stores: ReturnType<typeof createInMemoryStores>, sessionId: string, workspace: HarnessSessionWorkspace) {
    if ((await stores.session.get(sessionId)) === undefined) {
      const now = Date.now();
      await stores.session.set(
        sessionId,
        { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
        "any" as never,
      );
    }
    return runAction({
      flow: harnessSessionFlow({ kind: "stub-session", workspace, agent: cwdAgent }),
      actionName: "turn",
      input: { prompt: "hello" },
      userId: "u",
      orgId: DEFAULT_ORG_ID,
      sessionId,
      stores,
      runtimeConfig: {},
    } as never);
  }

  /** Each turn's `setup`, oldest first. */
  async function setups(stores: ReturnType<typeof createInMemoryStores>, sessionId: string) {
    const turns = ((await stores.session.get(sessionId))?.state as HarnessSessionState).turns ?? {};
    return Object.values(turns)
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
      .map((record) => record.setup);
  }

  it("is running on the turn's record while the host runs it, then failed with its tail", async () => {
    const stores = createInMemoryStores();
    const seen: unknown[] = [];
    const workspace: HarnessSessionWorkspace = {
      ...noWorkspace(),
      provision: async (_place, request) => {
        await request?.onSetup?.();
        seen.push(...(await setups(stores, "s-setup")));
        return { path: "/nowhere", setup: { status: "failed", tail: "ERR_LOCKFILE\nThe setup command exited 1." } };
      },
    };

    await cwdTurn(stores, "s-setup", workspace);

    // What a page reads while the first turn waits: "Setting up…".
    expect(seen).toEqual([{ state: "running", tail: null }]);
    // And after: "Setup failed: <tail>". The turn still ran in the checkout.
    expect(await setups(stores, "s-setup")).toEqual([
      { state: "failed", tail: "ERR_LOCKFILE\nThe setup command exited 1." },
    ]);
  });

  it("is done when it succeeded, and absent on a later turn the host ran none for", async () => {
    const stores = createInMemoryStores();
    let first = true;
    const workspace: HarnessSessionWorkspace = {
      ...noWorkspace(),
      provision: async (_place, request) => {
        if (!first) return { path: "/nowhere" };
        first = false;
        await request?.onSetup?.();
        return { path: "/nowhere", setup: { status: "done" } };
      },
    };

    await cwdTurn(stores, "s-done", workspace);
    await cwdTurn(stores, "s-done", workspace);

    expect(await setups(stores, "s-done")).toEqual([{ state: "done", tail: null }, null]);
  });

  it("is never recorded for a host that hands back a bare path", async () => {
    const stores = createInMemoryStores();
    await cwdTurn(stores, "s-bare", noWorkspace());
    expect(await setups(stores, "s-bare")).toEqual([null]);
  });
});

describe("what a turn changed", () => {
  // A page shows each turn's own changes (FIX-2384): a later turn's commits
  // must not be read as an earlier one's, and a turn's base comes from the
  // checkout as the turn found it, never from the caller.
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

  /** A session that works in one real git checkout, and a harness that commits one file per turn, named by its prompt. */
  function committing() {
    const dir = mkdtempSync(join(tmpdir(), "hm-session-changes-"));
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "README.md"), "start\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "start");
    const workspace: HarnessSessionWorkspace = { provision: async () => dir, locate: () => dir, branch: () => null };
    const agent = (feeds: HarnessFeeds) =>
      handler({
        name: "committing-harness",
        inputSchema: z.object({ prompt: z.string() }),
        execute: async (input, ctx) => {
          const cwd = await feeds.cwd(ctx as unknown as HarnessCallbackContext);
          writeFileSync(join(cwd, `${input.prompt}.txt`), `${input.prompt}\n`);
          git(cwd, "add", ".");
          if (input.prompt === "amend") git(cwd, "commit", "-q", "--amend", "--no-edit");
          else git(cwd, "commit", "-q", "-m", input.prompt);
          if (input.prompt === "throws") throw new Error("the harness fell over");
          return { outcome: "completed" };
        },
      }) as unknown as HarnessBlock;
    const flow = harnessSessionFlow({ kind: "stub-session", workspace, agent });
    return { dir, flow };
  }

  it("reads each turn's own files between the commits its record keeps, and one file's patch", async () => {
    const stores = createInMemoryStores();
    const { dir, flow } = committing();
    try {
      const now = Date.now();
      await stores.session.set(
        "s-changes",
        { id: "s-changes", flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
        "any" as never,
      );
      const act = (prompt: string) =>
        runAction({ flow, actionName: "turn", input: { prompt }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-changes", stores, runtimeConfig: {} } as never);
      await act("first");
      await act("second");
      const turns = Object.entries(((await stores.session.get("s-changes"))!.state as { turns: Record<string, { at: number; base: string | null; head: string | null }> }).turns)
        .sort(([, a], [, b]) => a.at - b.at)
        .map(([id, record]) => ({ id, ...record }));
      expect(turns).toHaveLength(2);
      expect(turns[1]!.base).toBe(turns[0]!.head);

      const read = (input: unknown) => viewChanges({ flow, input, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-changes", stores });
      expect(await read({ turn: turns[0]!.id })).toMatchObject({
        diff: { files: [{ path: "first.txt", added: 1, removed: 0 }], verified: true },
        patch: null,
      });
      expect(await read({ turn: turns[1]!.id })).toMatchObject({ diff: { files: [{ path: "second.txt" }] } });
      const patch = (await read({ turn: turns[0]!.id, path: "first.txt" })) as { patch: { patch: string } };
      expect(patch.patch.patch).toContain("+first");
      await expect(read({ turn: "no-such-turn" })).rejects.toThrow(/no turn/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads a turn that amended the previous turn's commit as only its own work", async () => {
    // The amend rewrites turn 1's commit, so where turn 2's head and its base
    // last met is before turn 1: a merge-base diff would read first.txt as turn 2's too.
    const stores = createInMemoryStores();
    const { dir, flow } = committing();
    try {
      const now = Date.now();
      await stores.session.set(
        "s-amend",
        { id: "s-amend", flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
        "any" as never,
      );
      const act = (prompt: string) =>
        runAction({ flow, actionName: "turn", input: { prompt }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-amend", stores, runtimeConfig: {} } as never);
      await act("first");
      await act("amend");
      const [, second] = Object.entries(((await stores.session.get("s-amend"))!.state as { turns: Record<string, { at: number }> }).turns)
        .sort(([, a], [, b]) => a.at - b.at)
        .map(([id]) => id);
      const read = await viewChanges({ flow, input: { turn: second }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-amend", stores });
      expect(read).toMatchObject({ diff: { files: [{ path: "amend.txt" }], fileCount: 1, verified: true } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has the turn's end written by the time its terminal status is stored, so a page refreshing on it can read the turn", async () => {
    // The engine emits a turn's terminal status before the `requestFinished` fills
    // runs, and a page refreshes on that status: an end written after it lands
    // on a page that has already read the turn. Snapshot the session the
    // first time the request's events are flushed with its record settled.
    for (const [prompt, status] of [["first", "completed"], ["throws", "failed"]] as const) {
      const stores = createInMemoryStores();
      const { dir, flow } = committing();
      try {
        const sessionId = `s-ordering-${prompt}`;
        const now = Date.now();
        await stores.session.set(
          sessionId,
          { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
          "any" as never,
        );
        let atTerminal: Record<string, { head: string | null }> | null = null;
        const flushEvents = stores.request.flushEvents.bind(stores.request);
        stores.request.flushEvents = async (requestId: string) => {
          await flushEvents(requestId);
          if (atTerminal !== null || (await stores.request.get(requestId))?.status !== status) return;
          atTerminal = ((await stores.session.get(sessionId))!.state as { turns: Record<string, { head: string | null }> }).turns;
        };
        await runAction({ flow, actionName: "turn", input: { prompt }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId, stores, runtimeConfig: {} } as never).catch(() => undefined);
        const head = git(dir, "rev-parse", "HEAD").trim();
        expect(atTerminal, `${prompt}: the terminal status was never stored`).not.toBeNull();
        expect(Object.values(atTerminal!).map((record) => record.head), prompt).toEqual([head]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("records no base for a turn that never reached a git checkout, and reads it as unverified", async () => {
    const stores = createInMemoryStores();
    await turn(stores, "s-nogit", "hello");
    const [id, record] = Object.entries(((await stores.session.get("s-nogit"))!.state as { turns: Record<string, { base: string | null }> }).turns)[0]!;
    expect(record.base).toBeNull();
    const flow = harnessSessionFlow({ kind: "stub-session", workspace: noWorkspace(), agent: stubAgent });
    expect(await viewChanges({ flow, input: { turn: id }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-nogit", stores })).toMatchObject({
      diff: { files: [], verified: false },
    });
  });

  it("reads a turn recorded before turns kept a base as unverified, never as the branch's changes", async () => {
    // An older record has no `base` or `head` at all. Read as "HEAD", the
    // base falls back to `origin/HEAD` and reports every later turn's work as this one's.
    const stores = createInMemoryStores();
    const { dir, flow } = committing();
    try {
      git(dir, "update-ref", "refs/remotes/origin/HEAD", "HEAD");
      writeFileSync(join(dir, "later.txt"), "later\n");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "later");
      const now = Date.now();
      const legacyTurn = { asked: null, confirmed: null, failure: null, stopped: null, error: null, at: now, steered: null };
      await stores.session.set(
        "s-legacy",
        { id: "s-legacy", flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model", turns: { req_old: legacyTurn } }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
        "any" as never,
      );
      expect(await viewChanges({ flow, input: { turn: "req_old" }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId: "s-legacy", stores })).toMatchObject({
        diff: { files: [], verified: false },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("a turn that merged its base in", () => {
    // FIX-2861: a turn that merges the moved-on base reads as only its own
    // work, as a board run's diff does after FIX-2859. The base's tip comes
    // from the host (`baseTip`), never from the checkout's own refs.
    /**
     * A session on its own branch (`work`, one commit past `main`), and a
     * harness that, on "merge" or "ff", first merges `main` (a merge commit,
     * or a fast-forward), then commits a file named by its prompt.
     */
    function merging(options: { baseTip?: (dir: string) => string | undefined; recorded?: Array<string | undefined> } = {}) {
      const dir = mkdtempSync(join(tmpdir(), "hm-session-merge-"));
      git(dir, "init", "-q", "-b", "main");
      writeFileSync(join(dir, "README.md"), "start\n");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "start");
      git(dir, "checkout", "-q", "-b", "work");
      const workspace: HarnessSessionWorkspace = {
        provision: async () => dir,
        locate: () => dir,
        branch: () => null,
        ...(options.baseTip !== undefined ? { baseTip: () => Promise.resolve(options.baseTip!(dir)) } : {}),
        ...(options.recorded !== undefined ? { recordCheckout: async (_place, request) => void options.recorded!.push(request.baseTip) } : {}),
      };
      const agent = (feeds: HarnessFeeds) =>
        handler({
          name: "merging-harness",
          inputSchema: z.object({ prompt: z.string() }),
          execute: async (input, ctx) => {
            const cwd = await feeds.cwd(ctx as unknown as HarnessCallbackContext);
            if (input.prompt === "merge") git(cwd, "merge", "-q", "--no-ff", "--no-edit", "main");
            if (input.prompt === "ff") git(cwd, "merge", "-q", "--ff-only", "main");
            writeFileSync(join(cwd, `${input.prompt}.txt`), `${input.prompt}\n`);
            git(cwd, "add", ".");
            git(cwd, "commit", "-q", "-m", input.prompt);
            return { outcome: "completed" };
          },
        }) as unknown as HarnessBlock;
      return { dir, flow: harnessSessionFlow({ kind: "stub-session", workspace, agent }) };
    }

    /** `main` moves on by one commit, made in the checkout without moving the session's branch. */
    function baseMovesOn(dir: string): string {
      git(dir, "checkout", "-q", "main");
      writeFileSync(join(dir, "base.txt"), "base\n");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "base moves on");
      const tip = git(dir, "rev-parse", "HEAD").trim();
      git(dir, "checkout", "-q", "work");
      return tip;
    }

    type Read = { diff: { files: Array<{ path: string }>; verified: boolean } | null; patch: { path: string; patch: string; truncated: boolean; verified: boolean } | null };

    /** Run `prompts` as turns of one session, `before` just ahead of the last; answers a read of the last turn's changes. */
    async function lastTurn(flow: ReturnType<typeof merging>["flow"], sessionId: string, prompts: string[], before: () => void) {
      const stores = createInMemoryStores();
      const now = Date.now();
      await stores.session.set(
        sessionId,
        { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
        "any" as never,
      );
      for (const [index, prompt] of prompts.entries()) {
        if (index === prompts.length - 1) before();
        await runAction({ flow, actionName: "turn", input: { prompt }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId, stores, runtimeConfig: {} } as never);
      }
      const turns = ((await stores.session.get(sessionId))!.state as { turns: Record<string, { at: number; error: string | null; head: string | null }> }).turns;
      const [last] = Object.entries(turns)
        .sort(([, a], [, b]) => b.at - a.at)
        .map(([id]) => id);
      const read = (path?: string) =>
        viewChanges({ flow, input: { turn: last, ...(path !== undefined ? { path } : {}) }, userId: "u", orgId: DEFAULT_ORG_ID, sessionId, stores }) as Promise<Read>;
      return Object.assign(read, { record: turns[last!]! });
    }
    const paths = (read: Read) => read.diff!.files.map((file) => file.path);
    const mainTip = (cwd: string) => git(cwd, "rev-parse", "main").trim();

    it("reads a merge of the moved-on base as only the turn's own files, and opens none of the base's", async () => {
      const { dir, flow } = merging({ baseTip: mainTip });
      try {
        const read = await lastTurn(flow, "s-merge", ["first", "merge"], () => baseMovesOn(dir));
        const diff = await read();
        expect(diff.diff).toMatchObject({ verified: true });
        expect(paths(diff)).toEqual(["merge.txt"]);
        // The base's file isn't the turn's change, so its patch is refused rather than read.
        await expect(read("base.txt")).rejects.toThrow(/isn't a file this run changed/);
        expect((await read("merge.txt")).patch!.patch).toContain("+merge");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("reads a fast-forward onto the moved-on base as only the turn's own files", async () => {
      const { dir, flow } = merging({ baseTip: mainTip });
      try {
        // The session's first turn starts where `main` was, so the merge is a fast-forward.
        const read = await lastTurn(flow, "s-ff", ["ff"], () => baseMovesOn(dir));
        expect(paths(await read())).toEqual(["ff.txt"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    // The worktree row counts against the tip the turn's diff cut at, so the
    // row leaves out the merged base's commits as the turn diff does.
    it("hands the worktree row the base tip the turn's diff left out", async () => {
      const recorded: Array<string | undefined> = [];
      const { dir, flow } = merging({ baseTip: mainTip, recorded });
      try {
        let tip = "";
        await lastTurn(flow, "s-row-tip", ["first", "merge"], () => {
          tip = baseMovesOn(dir);
        });
        expect(recorded.at(-1)).toBe(tip);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("hands the row no tip for a host that can't say where its base is", async () => {
      const recorded: Array<string | undefined> = [];
      const { dir, flow } = merging({ recorded });
      try {
        await lastTurn(flow, "s-row-no-tip", ["first", "merge"], () => baseMovesOn(dir));
        expect(recorded).toEqual([undefined, undefined]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("keeps the base's files in the turn for a host that can't say where its base is", async () => {
      const { dir, flow } = merging();
      try {
        const read = await lastTurn(flow, "s-no-tip", ["first", "merge"], () => baseMovesOn(dir));
        expect(paths(await read())).toEqual(["base.txt", "merge.txt"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("ends a turn as usual when the host's tip read throws, reading it from its start", async () => {
      // A host's tip read is the host's code: a throw, even one not inside a promise, fails no turn.
      const { dir, flow } = merging({
        baseTip: () => {
          throw new Error("the host fell over");
        },
      });
      try {
        const read = await lastTurn(flow, "s-tip-throws", ["first", "merge"], () => baseMovesOn(dir));
        expect(read.record).toMatchObject({ error: null, head: git(dir, "rev-parse", "HEAD").trim() });
        expect(paths(await read())).toEqual(["base.txt", "merge.txt"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("never takes a tip that already has the turn's own work as the base", async () => {
      // A base pointed at the turn's head would otherwise read its work as none.
      const { dir, flow } = merging({ baseTip: (cwd) => git(cwd, "rev-parse", "work").trim() });
      try {
        const read = await lastTurn(flow, "s-own-tip", ["first", "merge"], () => baseMovesOn(dir));
        expect(paths(await read())).toEqual(["base.txt", "merge.txt"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

});
