/**
 * A conversation's `filingSessionId`, once known, is answered without leaving
 * the event loop.
 *
 * Why it matters: every reach of a board (a cancel included) reads it before
 * the write it makes. Waiting there for the digest, worked off the event loop, lets a
 * user's answer sent at the same moment resume the stop and run the task to
 * its end first, so the cancel finds a finished task and the task ends
 * completed, not cancelled.
 */
import { describe, expect, it } from "vitest";
import { filingSessionIdOf } from "../src/conversation-board/filing-session";

describe("a conversation's filingSessionId", () => {
  it("is answered before the next turn of the event loop once this lineage's was read", async () => {
    const session = { identity: { id: "conv-1" }, lineageId: "lineage-ordering" };
    const first = await filingSessionIdOf(session);

    let turned = false;
    const turn = new Promise<void>((resolve) =>
      setImmediate(() => {
        turned = true;
        resolve();
      })
    );
    const again = await filingSessionIdOf(session);
    expect(turned).toBe(false);
    expect(again).toBe(first);
    await turn;
  });
});
