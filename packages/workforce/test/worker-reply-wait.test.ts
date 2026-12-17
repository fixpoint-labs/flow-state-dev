// FIX-2239, FIX-2318; FIX-3299: no tool waits on a message now, and FIX-3300 reshapes the wait.
/**
 * The blocking half of a message's wait (`sendAndWaitForReply`), which no tool
 * calls now: a wait nests at most five deep, and the
 * sixth is refused before anything is sent.
 *
 * Why it matters: a wait parks its request on the engine's wait gate, so an
 * unbounded chain of waits would hold every request in it.
 */
import { describe, expect, it } from "vitest";
import { boardWorkers } from "./conversation-board-harness";
import { createWorkerInstallation } from "../src/workers/installation";
import { sendAndWaitForReply } from "../src/messages/wait-for-reply";

describe("a wait's depth", () => {
  it("is refused wait_too_deep at the sixth wait, before anything is sent", async () => {
    const memo = new Map<string, unknown>();
    const written: unknown[] = [];
    const ctx = {
      _blockIdentity: { blockName: "wait", blockInstanceId: "req_1:root/agent-answer/tool[wait][0%3Ac1]:0" },
      requestHost: {
        resumeWait: async () => ({ ok: true }),
        hasWaitSweeper: true,
        waits: { deadlines: { defaultMs: 300_000, minMs: 1_000, maxMs: 86_400_000 }, depth: async () => 6 }
      },
      runOnce: async <T>(key: string, fn: () => Promise<T>) => {
        if (!memo.has(key)) memo.set(key, await fn());
        return memo.get(key) as T;
      },
      suspend: async () => {
        throw new Error("parked");
      },
      session: { identity: { id: "s_otto" }, state: { workerId: "otto" }, atomicState: async (m: unknown) => written.push(m) },
      request: { identity: { id: "req_1" }, state: {}, atomicState: async (m: unknown) => written.push(m) }
    };
    const installation = createWorkerInstallation({ standardWorkers: boardWorkers(), workerFlows: () => ({}) as never });
    const outcome = await sendAndWaitForReply(ctx as never, installation, "agent", { to: "lead", text: "Hi?" }, "wait");
    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(/^wait_too_deep: waits nest at most 5 deep, and this one would make 6/) });
    expect(written).toEqual([]);
    // A wait refused for its depth doesn't hold the step: another wait in it may still go.
    expect([...memo.keys()].filter((key) => key.startsWith("fsd.wait.step:"))).toEqual([]);
    // Five deep is allowed: the refusal is the sixth's.
    ctx.requestHost.waits.depth = async () => 5;
    memo.clear();
    const allowed = await sendAndWaitForReply(ctx as never, installation, "agent", { to: "lead", text: "Hi?" }, "wait").catch((error: unknown) => ({
      threw: String(error)
    }));
    expect(JSON.stringify(allowed)).not.toContain("wait_too_deep");
  });
});
