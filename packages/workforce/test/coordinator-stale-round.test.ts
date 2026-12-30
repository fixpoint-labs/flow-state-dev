/**
 * A coordinator conversation whose stored open rounds are older than the
 * round's schema.
 *
 * Before 1.0 an old stored shape is abandoned on read, not migrated or
 * tolerated. A round stored before `begun` existed fails the coordinator's
 * session schema; read as stored it would reach `beginRound` and the round
 * reads, where a missing count compares as `NaN` and the round never closes.
 * What is graded is that a new post runs and closes its round as usual, and
 * the old round is gone from the stored conversation afterwards.
 */
import { describe, expect, it } from "vitest";
import { ROUNDS_STATE } from "../src/coordinator/coordinator-keys";
import { bootHost, messageOf, quiet, standardWorkers } from "./coordinator-harness";

describe("a stored open round older than its schema", () => {
  it("is abandoned on read: a new post routes and closes its round, and the old one is gone", async () => {
    const host = bootHost({
      standard: standardWorkers({ desk: { routing: "everyone", rounds: 1, delegates: ["eng.em", "eng.coder"], fallback: undefined } })
    });
    const id = await host.conversation("alice", "desk");

    // A round as stored before `begun` existed.
    const sessions = (await host.state.getRuntime()).stores.session;
    const record = await sessions.get(id);
    const stale = { messageRequestId: "req_old", round: 0, opening: 0, answers: [], ended: true };
    await sessions.set(id, { ...record!, state: { ...record!.state, [ROUNDS_STATE]: [stale] } }, "any");

    const result = await host.act("alice", id, "respond", { message: "ship it?" });
    expect(result.error, messageOf(result.error)).toBeUndefined();
    await host.settled();
    await quiet(host);

    // Both delegates heard the post, and each the other's answer in round 1.
    expect(host.heard).toHaveLength(4);
    expect((await host.sessionState(id))[ROUNDS_STATE]).toEqual([]);
  });
});
