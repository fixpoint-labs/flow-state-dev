// @vitest-environment happy-dom
/**
 * A coding task's line and its review are a start and an end. When nothing on
 * screen came between them, there is nothing to bookend: the review takes the
 * task line's place, one line. When something you can see came between (a
 * message, another card), both stay. Lines the conversation draws as nothing
 * (a stretch of thinking, a board pass's record) don't count, and a line that
 * lands after the review doesn't split them. In the bookend case both Opens
 * open the same task. Each card is drawn in exactly one place.
 *
 * Red state produced before this was trusted: on `main` the task line and its
 * review line are both drawn whatever sits between them, so the merge cases
 * fail on finding the task card.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "../src/components/Conversation";
import { waitingCards } from "../src/components/ConversationBody";
import { drawsLine } from "../src/components/lines";
import type { Popup } from "../src/components/Popups";
import type { ConversationView } from "../src/lib/conversation";
import { lookOf } from "../src/lib/looks";
import { boardPass, filed, linesOf, message, thought, waitingCard } from "./lines";
import { rosterEntry, scriptedServer } from "./scripted-server";
import { codingTask, hold, POPUP_READ, standInFollower, stubServer, TestProvider } from "./stub-server";

afterEach(cleanup);

const worker = rosterEntry({ id: "chief", name: "Lead", description: "Routes work" });
const TITLE = "Note the screenshots run";
/** An item, stamped at `ts`: where a card goes is read from the lines' times. */
const at = <T extends object>(ts: number, item: T) => ({ ...item, ts });

/** The conversation with `items` as its lines, and one Cursor task waiting on your review, opened at 200. */
function conversationWith(items: object[]) {
  const onOpen = vi.fn<(popup: Popup) => void>();
  const view: ConversationView = { lines: linesOf(items), running: false, stopping: false, backgroundRunning: 0 };
  const { Follower } = standInFollower("s1", view);
  const server = stubServer({
    board: {
      s1: [
        codingTask({
          id: "t1",
          assignee: "teammates.cursor",
          harness: "cursor",
          title: TITLE,
          status: "in_progress",
          run: { sessionId: "run-1", requestId: "q1", attempt: 1 },
          asks: [hold("review", "Asked: note the run", { openedAt: 200 })],
        }),
      ],
    },
  });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <Follower />
      <Conversation worker={worker} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} onFire={async () => {}} onOpen={onOpen} />
    </TestProvider>,
  );
  return onOpen;
}

const filedTask = at(100, filed("k1", "q0", { taskId: "t1", title: TITLE, assignee: "teammates.cursor" }));
const reviewLines = () => document.querySelectorAll("[data-review-line]");
const taskCards = () => document.querySelectorAll("[data-entry=task]");

/** Once the review line is drawn, how many task cards and review lines the conversation shows. */
async function drawn() {
  await waitFor(() => expect(reviewLines().length).toBeGreaterThan(0), POPUP_READ);
  return { tasks: taskCards().length, reviews: reviewLines().length };
}

describe("a review that comes straight after its task", () => {
  it("takes the task line's place: one review line, where the task was filed", async () => {
    conversationWith([at(50, message("m0", "q0", "user", "Note the run")), filedTask]);
    expect(await drawn()).toEqual({ tasks: 0, reviews: 1 });
    // In the task's place: after what was said before it was filed.
    const text = document.querySelector("[data-column]")!.textContent!;
    expect(text.indexOf("Note the run")).toBeLessThan(text.indexOf(`Review: ${TITLE}`));
  });

  it("still takes it when only lines drawn as nothing came between", async () => {
    conversationWith([filedTask, at(150, boardPass("b1", "q0")), at(160, thought("r1", "q0"))]);
    expect(await drawn()).toEqual({ tasks: 0, reviews: 1 });
  });

  it("stays one line when a message lands after the review", async () => {
    conversationWith([filedTask, at(300, message("m1", "q1", "user", "Thanks"))]);
    expect(await drawn()).toEqual({ tasks: 0, reviews: 1 });
  });
});

describe("a review with something between it and its task", () => {
  it("keeps both, the start and the end, and both open the same task", async () => {
    const onOpen = conversationWith([filedTask, at(150, message("m1", "q0", "assistant", "Filed it; I'll tell you when it's done."))]);
    expect(await drawn()).toEqual({ tasks: 1, reviews: 1 });
    fireEvent.click(screen.getByRole("button", { name: `Coding task: ${TITLE}, on Cursor` }));
    fireEvent.click(within(reviewLines()[0] as HTMLElement).getByRole("button", { name: `Open review: ${TITLE}` }));
    expect(onOpen.mock.calls.map(([popup]) => popup)).toEqual([
      { kind: "task", sessionId: "s1", taskId: "t1" },
      { kind: "task", sessionId: "s1", taskId: "t1" },
    ]);
  });
});

describe("where each card goes", () => {
  const task = (id: string, asks: ReturnType<typeof hold>[]) =>
    codingTask({ id, assignee: "teammates.cursor", harness: "cursor", title: id, status: "running", run: { sessionId: `run-${id}`, requestId: "q1", attempt: 1 }, asks });
  /** A message after every hold, so each card is placed before a line. */
  const later = at(300, message("m9", "q1", "user", "Thanks"));
  const filedFor = (id: string, ts: number) => at(ts, filed(`k-${id}`, "q0", { taskId: id, title: id, assignee: "teammates.cursor" }));
  /** Each slot as the keys of its cards, so a card counted twice or lost shows. */
  const slots = (tasks: ReturnType<typeof task>[], items: object[], markAt = -1) => {
    const lines = linesOf(items);
    const { before, instead } = waitingCards(tasks, {}, lines, markAt);
    return {
      before: Object.fromEntries([...before].map(([i, ws]) => [i, ws.map((w) => w.task.id)])),
      instead: Object.fromEntries([...instead].map(([id, w]) => [lines.findIndex((line) => line.id === id), w.task.id])),
    };
  };

  it("keeps both when another task's card is drawn between, at a later line", () => {
    // t2's question opens at 150, so its card goes before the thinking at 160, after t1's line and before its review.
    const tasks = [task("t1", [hold("review", "Review t1", { openedAt: 200 })]), task("t2", [hold("question", "Which branch?", { id: "h2", taskId: "t2", openedAt: 150 })])];
    expect(slots(tasks, [filedFor("t1", 100), at(160, thought("r1", "q0")), later])).toEqual({ before: { 1: ["t2"], 2: ["t1"] }, instead: {} });
  });

  it("keeps both when another task's card at the same place was opened first", () => {
    const tasks = [task("t1", [hold("review", "Review t1", { openedAt: 200 })]), task("t2", [hold("question", "Which branch?", { id: "h2", taskId: "t2", openedAt: 150 })])];
    expect(slots(tasks, [filedFor("t1", 100), later])).toEqual({ before: { 1: ["t2", "t1"] }, instead: {} });
  });

  it("takes the line when the other card was opened after it", () => {
    const tasks = [task("t1", [hold("review", "Review t1", { openedAt: 200 })]), task("t2", [hold("question", "Which branch?", { id: "h2", taskId: "t2", openedAt: 250 })])];
    expect(slots(tasks, [filedFor("t1", 100), later])).toEqual({ before: { 1: ["t2"] }, instead: { 0: "t1" } });
  });

  // FIX-3574. A card stands where its wait began, which can be a day above the reply that says it needs you.
  describe("once a later reply shows it", () => {
    const review = [task("t1", [hold("review", "Review t1", { openedAt: 200 })])];
    const reply = (ts: number) => [at(ts, waitingCard(`w${ts}`, `q${ts}`, "t1")), at(ts + 1, message(`r${ts}`, `q${ts}`, "assistant", "It needs your review."))];

    it("moves there, and is drawn once", () => {
      expect(slots(review, [filedFor("t1", 100), later, ...reply(400)])).toEqual({ before: { 2: ["t1"] }, instead: {} });
    });

    it("goes to the newest reply that showed it", () => {
      expect(slots(review, [filedFor("t1", 100), later, ...reply(400), ...reply(500)])).toEqual({ before: { 4: ["t1"] }, instead: {} });
    });

    it("leaves a wait that began after it where that wait began", () => {
      const again = [task("t1", [hold("review", "Review t1", { openedAt: 450 })])];
      expect(slots(again, [filedFor("t1", 100), ...reply(400), at(500, message("m10", "q2", "user", "And now?"))])).toEqual({ before: { 3: ["t1"] }, instead: {} });
    });

    it("moves no other task's card", () => {
      const both = [...review, task("t2", [hold("question", "Which branch?", { id: "h2", taskId: "t2", openedAt: 250 })])];
      expect(slots(both, [filedFor("t1", 100), later, ...reply(400)])).toEqual({ before: { 1: ["t2"], 2: ["t1"] }, instead: {} });
    });

    it("draws nothing of its own there once the task no longer waits", () => {
      expect(linesOf([...reply(400)]).filter(drawsLine).map((line) => line.kind)).toEqual(["assistant"]);
      expect(slots([task("t1", [])], [filedFor("t1", 100), ...reply(400)])).toEqual({ before: {}, instead: {} });
    });
  });

  it("keeps both when the window's divider is drawn between", () => {
    const tasks = [task("t1", [hold("review", "Review t1", { openedAt: 200 })])];
    const items = [filedFor("t1", 100), at(150, thought("r1", "q0")), later];
    // The divider goes before the thinking, which draws nothing, between the task's line and its review.
    expect(slots(tasks, items, 1)).toEqual({ before: { 2: ["t1"] }, instead: {} });
    // Above the task's line, or under the review (before the message after it), it is not between them.
    expect(slots(tasks, items, 0)).toEqual({ before: {}, instead: { 0: "t1" } });
    expect(slots(tasks, items, 2)).toEqual({ before: {}, instead: { 0: "t1" } });
  });
});
