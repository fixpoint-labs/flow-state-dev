/**
 * The browser reader of a run's review rounds. A revise continues the same
 * request, so a popup that split by request would draw two rounds as one and
 * a card would show the first round's commits for the second. Rounds must
 * split at the stops, and the latest stop must be the one a card answers:
 * its hold id is how an answer names the round on screen.
 */
import { describe, expect, it } from "vitest";
import type { OutputItem } from "@flow-state-dev/core/items";
import { suspensionHoldId } from "@flow-state-dev/orchestration/inbox";
import { latestReviewStop, readReviewStops, reviewRounds, type ReviewStopsClient } from "../src/browser";

const REQUEST = "req_1";
const reply = (id: string): OutputItem => ({ id, type: "message", role: "assistant", requestId: REQUEST, content: [{ type: "text", text: id }] }) as unknown as OutputItem;
const step = (id: string): OutputItem => ({ id, type: "tool_output", requestId: REQUEST }) as unknown as OutputItem;
const stop = (id: string, data: unknown = { branch: "t-1--code", commits: 1, subjects: [id], judge: null }): OutputItem =>
  ({ id, type: "suspension", kind: "review", requestId: REQUEST, suspensionId: `s-${id}`, data }) as unknown as OutputItem;
const question = (id: string): OutputItem => ({ id, type: "suspension", kind: "question", requestId: REQUEST, suspensionId: `s-${id}`, data: {} }) as unknown as OutputItem;
const ids = (items: readonly OutputItem[]) => items.map((item) => item.id);

describe("reviewRounds", () => {
  it("splits one request's items at each review stop, and reads each stop", () => {
    const rounds = reviewRounds([step("a"), reply("m1"), stop("r1"), step("b"), reply("m2"), stop("r2")]);
    expect(rounds.map((round) => ids(round.items))).toEqual([["a", "m1", "r1"], ["b", "m2", "r2"]]);
    expect(rounds[1]!.stop).toMatchObject({ holdId: suspensionHoldId(REQUEST, "s-r2"), requestId: REQUEST, review: { subjects: ["r2"] } });
    expect(rounds[1]!.stop!.item.id).toBe("r2");
  });

  it("keeps a round open after the last stop while the run writes again", () => {
    const rounds = reviewRounds([reply("m1"), stop("r1"), step("b"), reply("m2")]);
    expect(rounds.map((round) => ids(round.items))).toEqual([["m1", "r1"], ["b", "m2"]]);
    expect(rounds[1]!.stop).toBeNull();
  });

  it("folds what follows the last stop with no message (a landing after Accept) into that round", () => {
    const rounds = reviewRounds([reply("m1"), stop("r1"), step("land")]);
    expect(rounds.map((round) => ids(round.items))).toEqual([["m1", "r1", "land"]]);
  });

  it("splits only at review stops, and reads a stop whose data isn't a review's as no review", () => {
    expect(reviewRounds([question("q"), reply("m1")]).map((round) => round.stop)).toEqual([null]);
    expect(reviewRounds([stop("r1", { question: "?" })])[0]!.stop!.review).toBeNull();
    expect(reviewRounds([])).toEqual([]);
  });
});

describe("latestReviewStop", () => {
  it("is the latest stop, even when its data is unreadable, never an older round's", () => {
    expect(latestReviewStop([stop("r1"), reply("m2"), stop("r2", { question: "?" })])).toMatchObject({ holdId: suspensionHoldId(REQUEST, "s-r2"), review: null });
    expect(latestReviewStop([stop("r1"), reply("m2")])!.item.id).toBe("r1");
    expect(latestReviewStop([reply("m1")])).toBeUndefined();
  });
});

describe("readReviewStops", () => {
  it("reads a run session's review stops in one read of its stops alone, so a card that shows one holds no stream", async () => {
    const asked: Array<{ sessionId: string; itemTypes?: readonly string[] }> = [];
    const client = {
      sessions: {
        state: async (sessionId: string, options?: { itemTypes?: string[] }) => {
          asked.push({ sessionId, itemTypes: options?.itemTypes });
          // The server keeps only the asked types; a question's stop is a suspension too.
          return { sessionId, flowKind: "coder", clientData: {}, items: [stop("r1"), question("q"), stop("r2")], pagination: { offset: 0, limit: 50, total: 3, hasMore: false } };
        },
      },
    } as unknown as ReviewStopsClient;
    const stops = await readReviewStops(client, "sess_run");
    expect(stops.map((read) => read.holdId)).toEqual([suspensionHoldId(REQUEST, "s-r1"), suspensionHoldId(REQUEST, "s-r2")]);
    expect(stops[1]).toMatchObject({ requestId: REQUEST, review: { subjects: ["r2"] } });
    expect(asked).toEqual([{ sessionId: "sess_run", itemTypes: ["suspension"] }]);
  });

  it("throws the client's own error when the session can't be read", async () => {
    const failure = new Error("403");
    const client = { sessions: { state: async () => Promise.reject(failure) } } as unknown as ReviewStopsClient;
    await expect(readReviewStops(client, "sess_run")).rejects.toBe(failure);
  });
});
