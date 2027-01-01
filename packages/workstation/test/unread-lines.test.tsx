/**
 * What counts toward a teammate's unread: what it has for you to read in its main conversation, its
 * finished replies and its failed turns. A badge of every step it took says *23* over two replies, and
 * one of how many lines are loaded says *31* over nothing new, when a reload loads more of them.
 */
import { describe, expect, it } from "vitest";
import { newestOf, unreadIn } from "../src/lib/unread";
import { approval, call, failure, filed, linesOf, message, result, sent, thought } from "./lines";

const at = <T extends object>(ts: number, item: T) => ({ ...item, ts });
const turn = (id: string, ts: number) => [
  at(ts, message(`u-${id}`, id, "user", "Look into it")),
  at(ts + 1, thought(`r-${id}`, id)),
  at(ts + 2, call(`c-${id}`, id, "read")),
  at(ts + 3, approval(`p-${id}`, id, `s-${id}`, "Run it?")),
  at(ts + 4, filed(`f-${id}`, id, { taskId: `t-${id}`, title: "Check it", assignee: "writer" })),
  at(ts + 5, sent(`m-${id}`, id, { messageId: `m-${id}`, to: "writer", text: "Hi" })),
  at(ts + 6, result(`e-${id}`, id, { taskId: `t-${id}` })),
  at(ts + 7, message(`a-${id}`, id, "assistant", "Done.")),
];

describe("a teammate's unread", () => {
  it("is its replies, never the steps, tasks, messages and approvals on the way to one, nor your own line", () => {
    expect(unreadIn(linesOf([...turn("q1", 10), ...turn("q2", 20)]), 0)).toBe(2);
  });

  it("is a failed turn once, whatever it had written", () => {
    const lines = linesOf([at(1, message("a", "q", "assistant", "I'll st", "in_progress")), at(2, failure("e", "q", "No credit"))], [{ id: "q", status: "failed" }]);
    expect(unreadIn(lines, 0)).toBe(1);
  });

  it("is not a reply still being written, which counts once it is done though you left while it was", () => {
    const before = at(1, message("a1", "q1", "assistant", "First."));
    const writing = linesOf([before, at(5, message("a2", "q2", "assistant", "Sec", "in_progress"))], [{ id: "q2", status: "in_progress" }]);
    const seen = newestOf(writing);
    expect(unreadIn(writing, seen)).toBe(0);
    expect(unreadIn(linesOf([before, at(5, message("a2", "q2", "assistant", "Second."))]), seen)).toBe(1);
  });

  it("stays as it was when more, or less, of the same conversation is loaded", () => {
    const [older, newer] = [turn("q1", 10), turn("q2", 20)];
    const seen = newestOf(linesOf(newer));
    expect(unreadIn(linesOf([...older, ...newer]), seen)).toBe(0);
    const reply = at(30, message("a3", "q3", "assistant", "One more."));
    expect(unreadIn(linesOf([...older, ...newer, reply]), seen)).toBe(1);
    expect(unreadIn(linesOf([reply]), seen)).toBe(1);
  });

  it("starts at nothing for a teammate never opened", () => {
    expect(unreadIn(linesOf(turn("q1", 10)), undefined)).toBe(0);
    expect(newestOf([])).toBe(0);
  });

  it("counts the first reply of a teammate that had said nothing when you last looked", () => {
    expect(unreadIn(linesOf(turn("q1", 10)), newestOf([]))).toBe(1);
  });
});
