/**
 * What a session's turn is told about the processes the host runs where it
 * works, and whose session the workspace is asked about. A run starts no
 * process of its own, so its brief is where it learns what runs and where to
 * reach it.
 */
import { DEFAULT_ORG_ID, handler } from "@flow-state-dev/core";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { harnessSessionFlow, type HarnessSessionPlace, type HarnessSessionWorkspace } from "../src";

const dir = mkdtempSync(join(tmpdir(), "session-processes-"));

/** One turn of a session of user "u", with `workspace`; the prompt the harness got. */
async function promptOf(sessionId: string, workspace: HarnessSessionWorkspace): Promise<string | undefined> {
  const prompts: string[] = [];
  const agent = () =>
    handler({
      name: "stub-harness",
      inputSchema: z.object({ prompt: z.string() }),
      execute: async (input: { prompt: string }) => {
        prompts.push(input.prompt);
        return { source: "stub/test", status: "completed", sessionId: null, url: null, dispatchedAt: 0, outcome: "failed", finalMessage: null };
      },
    }) as unknown as HarnessBlock;
  const stores = createInMemoryStores();
  const now = Date.now();
  await stores.session.set(
    sessionId,
    { id: sessionId, flowKind: "processes-session", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
    "any" as never,
  );
  await runAction({
    flow: harnessSessionFlow({ kind: "processes-session", workspace, agent }),
    actionName: "turn",
    input: { prompt: "change it" },
    userId: "u",
    orgId: DEFAULT_ORG_ID,
    sessionId,
    stores,
    runtimeConfig: {},
  } as never);
  return prompts.at(-1);
}

describe("a turn's brief and the host's processes", () => {
  it("names each process the host runs where the session works, and its address", async () => {
    const asked: HarnessSessionPlace[] = [];
    const prompt = await promptOf("s-running", {
      provision: async () => dir,
      locate: () => dir,
      branch: () => null,
      processes: async (place) => {
        asked.push(place);
        return [{ name: "dev", port: 4123 }, { name: "worker", port: null }];
      },
    });

    expect(prompt?.startsWith("change it")).toBe(true);
    expect(prompt).toContain("- `dev`, at http://127.0.0.1:4123");
    expect(prompt).toContain("- `worker`");
    expect(asked[0]).toMatchObject({ sessionId: "s-running", userId: "u" });
  });

  it("adds nothing when nothing runs there", async () => {
    const prompt = await promptOf("s-quiet", { provision: async () => dir, locate: () => dir, branch: () => null, processes: async () => [] });

    expect(prompt).toBe("change it");
  });
});
