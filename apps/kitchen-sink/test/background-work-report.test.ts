/**
 * The background-work reply carries a result back on a later turn.
 *
 * Why it matters: the turn that files the work ends before the work does, so
 * the next reply is the only place the result reaches the person. A durable
 * board reads only its open tasks when a request starts; a finished task
 * the reply never reads is a result the person never sees.
 */
import { describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { ticketForClaim } from "@flow-state-dev/orchestration/tasks";
import { testFlow } from "@flow-state-dev/testing";
import { z } from "zod";
import {
  backgroundWorkBoard,
  backgroundWorkSettled,
  backgroundWorkTasks,
  fileSideChainTask,
  reportBackgroundWork,
} from "../flows/chat-agent/run/thinking-styles/pipelines/background-work";

/** Settle the board's open row as its child session would, in a request of its own. */
const finish = handler({
  name: "finish-background-row",
  inputSchema: z.object({ output: z.string() }),
  outputSchema: z.object({}),
  uses: [backgroundWorkBoard.mixin],
  execute: async (input, ctx) => {
    const ledger = await ctx.fns["background-work"].tasks();
    const claimed = (await ledger.claim("child"))!;
    await ledger.complete(claimed.id, input.output, { claim: ticketForClaim(ledger.collectionId, claimed) });
    // The conversation is told before its next turn: the row owes nothing more,
    // so the next request's board does not read it as in play.
    expect((await ledger.dropNoticeReadByWait!(claimed.id)).outcome).toBe("recorded");
    return {};
  },
});

const flow = defineFlow({
  kind: "background-work-report-test",
  task: { actions: backgroundWorkTasks },
  internal: { actions: { onTaskSettled: backgroundWorkSettled } },
  actions: {
    file: { inputSchema: z.object({ message: z.string() }), block: fileSideChainTask },
    finish: { inputSchema: z.object({ output: z.string() }), block: finish },
    // Reached so the flow takes the board's task entry; never run here.
    drain: { inputSchema: z.unknown(), block: backgroundWorkBoard.drain },
    report: { inputSchema: z.object({ message: z.string() }), block: reportBackgroundWork },
  },
})({ id: "background-work-report-test" });

describe("the background-work reply", () => {
  it("reports work that finished since the turn that filed it", async () => {
    const stores = createInMemoryStores();
    const turn = (action: "file" | "finish" | "report", input: unknown) =>
      testFlow({ flow, action, input, userId: "u1", sessionId: "conversation", stores });
    expect((await turn("file", { message: "Brief me on tides" })).error).toBeFalsy();
    expect((await turn("finish", { output: "Tides follow the moon." })).error).toBeFalsy();

    const next = await turn("report", { message: "Brief me on tides" });
    expect(String(next.output)).toContain("**Back from the background:** Brief me on tides");
    expect(String(next.output)).toContain("Tides follow the moon.");
    // Told once: the turn after does not repeat it.
    expect(String((await turn("report", { message: "Anything else" })).output)).not.toContain("Back from the background");
  });
});
