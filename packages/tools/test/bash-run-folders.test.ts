/**
 * A `run` workspace's folder goes when its request ends, and nothing else's
 * does.
 *
 * Why it matters: `run` is one folder per request, so a folder left behind
 * grows the disk with traffic and keeps a request's files long after the
 * request. The other half matters as much: `session`, `user` and `org` folders
 * are reused on purpose, and the start-up sweep shares `workspaces/run/` in the data root
 * with every tenant, so a sweep that removed what it could not name would take
 * a live request's files from under it.
 *
 * Driven through `createBashBlocks` with the real local provider and a
 * request-end seam on the context, as the engine attaches one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, utimesSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { runForTest } from "@flow-state-dev/testing";
import { REQUEST_END_SEAM, type RequestEndHook, type RequestEndStatus } from "@flow-state-dev/core/internal";
import type { WorkspaceScope } from "../src/bash/types";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bash-run-folders-"));
  // Every workspace folder is resolved against the process's cwd.
  vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.resetModules();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

/** A request's context, with the request-end seam the engine attaches. */
function request(requestId: string, tenantId?: string) {
  const hooks: RequestEndHook[] = [];
  const ctx = {
    request: { identity: { id: requestId }, incarnation: `inc_${requestId}` },
    session: { identity: { id: "s1", userId: "u1", orgId: "o1", ...(tenantId ? { tenantId } : {}) } },
    user: { identity: { id: "u1" } },
    org: { identity: { id: "o1" } },
    resources: {},
    [REQUEST_END_SEAM]: { add: (hook: RequestEndHook) => hooks.push(hook) },
  };
  /** End the request as the runtime does: every hook, after the last drain. */
  const end = async (status: RequestEndStatus = "completed") => {
    for (const hook of hooks) await hook({ status, spend: { byModel: {}, harnessRuns: [] } });
  };
  return { ctx, end, hooks };
}

/** Run one command in the scope's workspace and return the folder it ran in. */
async function runIn(scope: WorkspaceScope, ctx: object): Promise<string> {
  const blocks = await import("../src/bash/blocks");
  const { bashCommand } = blocks.createBashBlocks({ provider: { type: "local", scope } });
  await runForTest(bashCommand, { command: "echo kept > note.txt" }, ctx as never);
  return blocks.resolveWorkspaceCwdForTest(scope, (await import("@flow-state-dev/workspace")).principalFromContext(ctx as never), ctx as never);
}

describe("a run folder at request end", () => {
  it("is removed when the request ends, with nothing left per request", async () => {
    const r = request("r1");
    const folder = await runIn("run", r.ctx);
    expect(existsSync(join(folder, "note.txt"))).toBe(true);

    await r.end();

    expect(existsSync(folder)).toBe(false);
    // Not the request id's directory, its lease, or its ledger entry either:
    // anything left per request grows with traffic just the same.
    expect(existsSync(join(folder, ".."))).toBe(false);
    expect(readdirSync(join(flowStateDataPath(root, "app"), "workspaces", "run-ledger"))).toEqual([]);
  });

  it("is kept while the request is suspended, for its resume", async () => {
    const r = request("r1");
    const folder = await runIn("run", r.ctx);

    await r.end("suspended");
    expect(existsSync(join(folder, "note.txt"))).toBe(true);

    // A restart's sweep leaves a parked request's folder alone.
    vi.resetModules();
    const { sweepRunFolders } = await import("../src/bash/run-folders");
    expect(await sweepRunFolders(flowStateDataPath(root, "app"))).toEqual([]);
    expect(existsSync(join(folder, "note.txt"))).toBe(true);
  });

  it("never removes a session folder, which the next request reuses", async () => {
    const first = request("r1");
    const folder = await runIn("session", first.ctx);

    await first.end();

    // Nothing hooked the request's end for a reused scope.
    expect(first.hooks).toHaveLength(0);
    expect(existsSync(join(folder, "note.txt"))).toBe(true);
    const second = request("r2");
    expect(await runIn("session", second.ctx)).toBe(folder);
  });

  it("is removed on release when the context has no request-end seam", async () => {
    const r = request("r1");
    const { [REQUEST_END_SEAM]: _seam, ...bare } = r.ctx;
    const blocks = await import("../src/bash/blocks");
    const provider = { type: "local", scope: "run" } as const;
    const { bashCommand } = blocks.createBashBlocks({ provider });
    await runForTest(bashCommand, { command: "echo kept > note.txt" }, bare as never);
    const folder = blocks.resolveWorkspaceCwdForTest("run", (await import("@flow-state-dev/workspace")).principalFromContext(bare as never));
    expect(existsSync(folder)).toBe(true);

    await blocks.releaseBashSandbox(provider, bare as never);

    expect(existsSync(folder)).toBe(false);
  });
});

describe("the start-up sweep", () => {
  it("removes a dead request's folder and leaves another tenant's live one", async () => {
    // Two requests in one process, neither ended: tenant A's process then
    // dies (its lease stops being refreshed), tenant B's is still running.
    const dead = request("r-dead", "tenant-a");
    const live = request("r-live", "tenant-b");
    const deadFolder = await runIn("run", dead.ctx);
    const liveFolder = await runIn("run", live.ctx);
    const longAgo = new Date(Date.now() - 10 * 60_000);
    utimesSync(`${deadFolder}.lock`, longAgo, longAgo);

    // A folder under run/ that no ledger entry names: another deployment's,
    // or one from before the ledger. Not the sweep's to judge.
    const unknown = join(flowStateDataPath(root, "app"), "workspaces", "run", "enc-none", "enc-old-000000000000", "enc-none");
    await mkdir(unknown, { recursive: true });
    await writeFile(join(unknown, "note.txt"), "kept");

    // The restart: a fresh module holds nothing of the old process's state.
    vi.resetModules();
    const { sweepRunFolders } = await import("../src/bash/run-folders");
    const removed = await sweepRunFolders(flowStateDataPath(root, "app"));

    expect(removed).toEqual([deadFolder]);
    expect(existsSync(deadFolder)).toBe(false);
    expect(existsSync(join(liveFolder, "note.txt"))).toBe(true);
    expect(existsSync(join(unknown, "note.txt"))).toBe(true);

    // The live request still ends cleanly afterwards.
    await live.end();
    expect(existsSync(liveFolder)).toBe(false);
  });

  it("refuses an entry whose file name is not its own key's", async () => {
    const r = request("r1");
    const folder = await runIn("run", r.ctx);
    utimesSync(`${folder}.lock`, new Date(0), new Date(0));
    const ledger = join(flowStateDataPath(root, "app"), "workspaces", "run-ledger");
    // A copy under another name claims the same folder.
    const [own] = readdirSync(ledger);
    await rm(join(ledger, own!));
    await writeFile(join(ledger, "0".repeat(64) + ".json"), JSON.stringify({ requestId: "r1", requestIncarnation: "inc_r1" }));

    vi.resetModules();
    const { sweepRunFolders } = await import("../src/bash/run-folders");
    expect(await sweepRunFolders(flowStateDataPath(root, "app"))).toEqual([]);
    expect(existsSync(join(folder, "note.txt"))).toBe(true);
  });
});

// FIX-3177 D1, amended: the host names one data folder per app, and it reaches these tools on the
// block's context, so a bash scratch folder sits beside the app's store, not in the process's directory.
describe("the data root a context names", () => {
  it("holds the request's folder and its ledger entry, and the working directory's app folder holds nothing", async () => {
    const dataRoot = join(root, "named-data");
    const r = request("r1");
    const folder = await runIn("run", { ...r.ctx, dataRoot });
    expect(folder.startsWith(join(dataRoot, "workspaces", "run"))).toBe(true);
    expect(existsSync(join(folder, "note.txt"))).toBe(true);
    expect(readdirSync(join(dataRoot, "workspaces", "run-ledger"))).toHaveLength(1);
    expect(existsSync(flowStateDataPath(root, "app"))).toBe(false);
    await r.end();
  });

  it("is swept of a dead request's folder on its first use, not when the tools are built", async () => {
    const dataRoot = join(root, "named-data");
    const dead = request("r-dead");
    const deadFolder = await runIn("run", { ...dead.ctx, dataRoot });
    const longAgo = new Date(Date.now() - 10 * 60_000);
    utimesSync(`${deadFolder}.lock`, longAgo, longAgo);

    // A fresh process: building the tools has no context, so it can't know the root to sweep.
    vi.resetModules();
    const blocks = await import("../src/bash/blocks");
    const { bashCommand } = blocks.createBashBlocks({ provider: { type: "local", scope: "run" } });
    await new Promise((settle) => setTimeout(settle, 50));
    expect(existsSync(deadFolder)).toBe(true);

    const next = request("r-next");
    await runForTest(bashCommand, { command: "true" }, { ...next.ctx, dataRoot } as never);
    for (let i = 0; i < 50 && existsSync(deadFolder); i += 1) await new Promise((settle) => setTimeout(settle, 20));
    expect(existsSync(deadFolder)).toBe(false);
    await next.end();
  });
});
