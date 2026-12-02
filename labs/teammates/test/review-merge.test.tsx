// @vitest-environment happy-dom
/**
 * A coding task's line and its review are a start and an end. When nothing on
 * screen came between them, there is nothing to bookend: the review takes the
 * task line's place, one line. When something you can see came between (a
 * message, another card), both stay. Lines the conversation draws as nothing
 * (a stretch of thinking, a board pass's record) don't count, and a line that
 * lands after the review doesn't split them. In the bookend case both Opens
 * open the same task.
 *
 * Red state produced before this was trusted: on `main` the task line and its
 * review line are both drawn whatever sits between them, so the merge cases
 * fail on finding the task card.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "../src/components/Conversation";
import type { Popup } from "../src/components/Popups";
import type { ConversationView } from "../src/lib/conversation";
import { lookOf } from "../src/lib/looks";
import { boardPass, filed, linesOf, message, thought } from "./lines";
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
