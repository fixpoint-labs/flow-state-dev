/**
 * A run that stops on a call its harness refused, with no one asked, is waiting
 * for a go-ahead: its task holds on a question naming the call and what refused
 * it, the answer resumes the same session, and a run that was refused but went
 * on to finish settles as done.
 */
import { afterAll, describe, expect, it } from "vitest";
import { openOwnHolds } from "@flow-state-dev/orchestration/internal";
import { CONVERSATIONS, claimHost, cleanUpHosts, messageOf } from "./claim-host";
import { declinedQuestion } from "../src/declined";

afterAll(cleanUpHosts);

const READ = { toolName: "Read", touches: "/tmp/tasks/out.output", by: "the run's permission mode, with no one asked" };

describe("a run that ended on a refused call", () => {
  it("holds its task on a question that names the call and what refused it, and the answer resumes the session", async () => {
    const lab = claimHost({ mode: "claim", script: [{ declined: [READ], commits: 0 }, { answer: "went on without it" }] });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "look at the repo", input: {} });

    const first = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(first.result.error, messageOf(first.result.error)).toBeUndefined();
    const held = await lab.row(CONVERSATIONS, "t1", "conv-a");
    // Waiting, not done, on the same attempt.
    expect(held).toMatchObject({ status: "waiting", attempts: 1 });
    const [hold] = openOwnHolds(held);
    expect(hold!.ask.kind).toBe("question");
    expect(hold!.ask.prompt).toContain("Read on `/tmp/tasks/out.output`");
    expect(hold!.ask.prompt).toContain("declined by the run's permission mode, with no one asked");
    // Never blamed on the user.
    expect(hold!.ask.prompt).not.toMatch(/user declined|the user doesn't/i);

    await lab.act("answer", { ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", answer: "skip it" });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(lab.seen[1]!.resume).toBe("sess_1");
    expect(lab.seen[1]!.prompt).toContain("skip it");
    expect(await lab.row(CONVERSATIONS, "t1", "conv-a")).toMatchObject({ status: "done", attempts: 1 });
  }, 60_000);

  it("settles a run that reports no refused call as done, as before", async () => {
    const lab = claimHost({ mode: "claim", script: [{}] });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "look at the repo", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(await lab.row(CONVERSATIONS, "t1", "conv-a")).toMatchObject({ status: "done" });
  }, 60_000);
});

describe("declinedQuestion", () => {
  it("asks nothing when no call was refused", () => {
    expect(declinedQuestion(undefined)).toBeUndefined();
    expect(declinedQuestion([])).toBeUndefined();
  });

  it("names the first three calls and counts the rest", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ toolName: `T${i}`, touches: null, by: "a permission rule" }));
    const text = declinedQuestion(many)!;
    expect(text).toContain("T2, declined by a permission rule");
    expect(text).not.toContain("T3");
    expect(text).toContain("and 2 more");
  });
});
