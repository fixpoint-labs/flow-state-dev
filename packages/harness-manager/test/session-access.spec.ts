// FIX-2997.
/**
 * The level a harness session's turn is fed comes from its place: what the
 * workspace's provision records with it, narrowed by nothing else. A place
 * that sets none feeds nothing, so the harness keeps its own options. A level
 * the harness doesn't list runs no harness, and the turn's record says which
 * level and which harness. A session attached to another's worktree is fed
 * the owner's place level, so the place holds there too.
 */
import { DEFAULT_ORG_ID, handler } from "@flow-state-dev/core";
import type { HarnessAccess, HarnessBlock, HarnessFeeds } from "@flow-state-dev/core/harness";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { harnessSessionFlow, type HarnessSessionState, type HarnessSessionWorkspace } from "../src";

/** A harness that records the level its feed resolves to, listing `enforcesAccess` when given. */
function recordingAgent(seen: (HarnessAccess | undefined)[], enforcesAccess?: readonly HarnessAccess[]) {
  return (feeds: HarnessFeeds) => {
    const block = handler({
      name: "recording-harness",
      inputSchema: z.object({ prompt: z.string() }),
      execute: async (_input, ctx) => {
        seen.push(await feeds.access?.(ctx as never));
        return { outcome: "finished" };
      },
    }) as unknown as HarnessBlock;
    return enforcesAccess === undefined ? block : Object.assign(block, { enforcesAccess });
  };
}

function workspaceAt(access?: HarnessAccess | null): HarnessSessionWorkspace {
  const dir = mkdtempSync(join(tmpdir(), "session-access-"));
  return {
    provision: async () => (access === undefined ? dir : { path: dir, access }),
    locate: () => dir,
    branch: () => null,
  };
}

/**
 * An owner's worktree, a real git checkout, that a session attaches to: its
 * place's level comes back from `attach`, as a host that keeps rows reports it.
 */
function attachableAt(access: HarnessAccess | null): HarnessSessionWorkspace {
  const dir = mkdtempSync(join(tmpdir(), "session-access-owner-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe", timeout: 10_000 });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "owner's work");
  return {
    provision: async () => {
      throw new Error("an attached turn provisions nothing");
    },
    locate: () => dir,
    branch: () => null,
    attach: async (owner) => ({ worktree: `row/${owner.sessionId}`, access }),
  };
}

async function turn(
  workspace: HarnessSessionWorkspace,
  agent: ReturnType<typeof recordingAgent>,
  sessionId: string,
  start?: { worktreeOf: string },
) {
  const stores = createInMemoryStores();
  const now = Date.now();
  await stores.session.set(
    sessionId,
    { id: sessionId, flowKind: "stub-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model", ...(start !== undefined ? { start } : {}) }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
    "any" as never,
  );
  await runAction({
    flow: harnessSessionFlow({ kind: "stub-session", workspace, agent, harnessLabel: "Stub" }),
    actionName: "turn",
    input: { prompt: "change something" },
    userId: "u",
    orgId: DEFAULT_ORG_ID,
    sessionId,
    stores,
    runtimeConfig: {},
  } as never);
  const state = (await stores.session.get(sessionId))?.state as HarnessSessionState;
  return Object.values(state.turns ?? {});
}

const ALL = ["read-only", "contained", "full"] as const;

describe("the level a harness session's turn is fed", () => {
  it("is the place's level, full included", async () => {
    for (const access of ALL) {
      const seen: (HarnessAccess | undefined)[] = [];
      await turn(workspaceAt(access), recordingAgent(seen, ALL), `s-${access}`);
      expect(seen).toEqual([access]);
    }
  });

  it("is nothing on a place that sets none, a bare path or a recorded null alike", async () => {
    for (const [name, access] of [["bare", undefined], ["null", null]] as const) {
      const seen: (HarnessAccess | undefined)[] = [];
      await turn(workspaceAt(access), recordingAgent(seen, ALL), `s-unset-${name}`);
      expect(seen).toEqual([undefined]);
    }
  });

  it("runs no harness when the harness doesn't list it, and the turn says which level and which harness", async () => {
    const seen: (HarnessAccess | undefined)[] = [];
    const turns = await turn(workspaceAt("contained"), recordingAgent(seen, ["read-only", "full"]), "s-not-held");
    expect(seen).toEqual([]);
    expect(turns.map((record) => record.error)).toEqual([expect.stringMatching(/contained[\s\S]*Stub|Stub[\s\S]*contained/)]);
  });

  it("is the owner's place level on a session attached to its worktree, so the place holds there too", async () => {
    for (const access of ["read-only", "contained"] as const) {
      const seen: (HarnessAccess | undefined)[] = [];
      await turn(attachableAt(access), recordingAgent(seen, ALL), `s-attached-${access}`, { worktreeOf: "s-owner" });
      expect(seen).toEqual([access]);
    }
  });

  it("runs no harness on an attached session when the harness doesn't list the owner's level", async () => {
    const seen: (HarnessAccess | undefined)[] = [];
    const turns = await turn(attachableAt("contained"), recordingAgent(seen, ["read-only", "full"]), "s-attached-not-held", {
      worktreeOf: "s-owner",
    });
    expect(seen).toEqual([]);
    expect(turns.map((record) => record.error)).toEqual([expect.stringMatching(/contained[\s\S]*Stub|Stub[\s\S]*contained/)]);
  });
});
