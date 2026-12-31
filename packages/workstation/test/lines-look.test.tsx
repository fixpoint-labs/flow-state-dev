// @vitest-environment happy-dom
/**
 * How the lab draws each line React's conversation model hands it. The lab
 * decides no line itself: workforce writes a message sent, a task filed and a
 * task's ending as their own lines, and the lab only gives each its look. A
 * task's ending names its task and how it ended (a cancelled task never reads
 * as failed), and opens the task. A message the worker sent opens its
 * exchange; one it couldn't send says so, and why, and opens nothing. A
 * filed task is its card from the filing, before the board's task arrives. A
 * `user_approval` stop is a card until answered. A run of tool calls is one
 * line, open while it runs, and a call its turn left running reads failed
 * once the turn is over.
 */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkerMessageResourceState } from "@flow-state-dev/workforce/browser";
import { answerIn } from "../src/components/Popups";
import { linesNames } from "../src/components/lines";
import { lookOf } from "../src/lib/looks";
import { exchangeOf } from "../src/lib/talk";
import { answered, approval, call, drawLines, filed, linesOf, message, received, result, sent } from "./lines";

afterEach(cleanup);

const CODER = "teammates.cursor";
const WRITER = "teammates.writer";

describe("a task's ending", () => {
  it("names the task and the worker that ran it, and opens the task", () => {
    const opened: string[] = [];
    drawLines(linesOf([result("r", "q1", { taskId: "task_y", from: WRITER, title: "Draft the post", text: "writer finished: Draft the post", ending: "completed" })]), { openTask: (id) => void opened.push(id), nameOf: () => "writer" });
    const line = screen.getByRole("button", { name: "writer finished: Draft the post" });
    expect(line.closest("[data-line=result]")?.getAttribute("data-status")).toBe("done");
    fireEvent.click(line);
    expect(opened).toEqual(["task_y"]);
  });

  it("says a task that errored couldn't finish, and a cancelled one was cancelled, never failed", () => {
    drawLines(linesOf([
      result("a", "q1", { taskId: "task_x", from: CODER, title: "Fix it", text: "…", ending: "errored" }),
      result("b", "q1", { taskId: "task_c", from: CODER, title: "Tidy", text: "…", ending: "cancelled" }),
    ]), { ...linesNames((id) => id, (id) => lookOf({ id, name: id }), (id) => id === CODER), openTask: () => undefined });
    expect(screen.getByRole("button", { name: "Coding task couldn't finish: Fix it" }).closest("[data-line=result]")?.getAttribute("data-status")).toBe("failed");
    expect(screen.getByRole("button", { name: "Coding task was cancelled: Tidy" }).closest("[data-line=result]")?.getAttribute("data-status")).toBe("cancelled");
  });
});

describe("a reply", () => {
  it("says under it when another account answered, and why", () => {
    const reply = message("m", "q1", "assistant", "Done.");
    drawLines(linesOf([{ ...reply, model: { actual: "anthropic/claude-sonnet-5-6", gateway: "openrouter", fellBackFrom: [{ model: "anthropic/claude-sonnet-5-6", via: "direct", reason: "out of budget (402)" }] } }]));
    expect(screen.getByText("Answered through OpenRouter. Your Anthropic key: out of budget (402).")).toBeTruthy();
  });
});

describe("a message the worker sent", () => {
  it("is one line that opens its exchange, with how it stands", () => {
    const opened: unknown[] = [];
    drawLines(linesOf([sent("s", "q1", { to: WRITER, text: "Draft it.", messageId: "msg_1" })]), {
      nameOf: () => "writer",
      sentStatusOf: (id) => (id === "msg_1" ? "replied" : undefined),
      openMessage: (m) => void opened.push(m),
    });
    const line = screen.getByRole("button", { name: "Messaged writer: Draft it." });
    expect(line.closest("[data-line=sent]")!.querySelector("[data-task-status]")?.textContent).toBe("replied");
    fireEvent.click(line);
    expect(opened).toEqual([{ to: WRITER, messageId: "msg_1", text: "Draft it." }]);
  });

  it("says one it couldn't send wasn't sent, and why, and opens nothing", () => {
    drawLines(linesOf([sent("s", "q1", { to: WRITER, text: "Hi.", refused: "no_worker: Nothing was sent." })]), { nameOf: () => "writer", openMessage: () => undefined });
    // Its only button unfolds it in place, to why.
    const fold = screen.getByRole("button", { name: "Show details: Not sent to writer: Hi." });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    const line = document.querySelector("[data-line=sent]")!;
    expect(line.getAttribute("data-state")).toBe("refused");
    fireEvent.click(fold);
    expect(line.querySelector("[data-part=reason]")!.textContent).toBe("no_worker: Nothing was sent.");
  });

  it("names a task or a conversation it went to, as workforce words it, not another worker", () => {
    drawLines(linesOf([sent("s1", "q1", { to: { task: "task_42" }, text: "Done yet?", messageId: "msg_1" }), sent("s2", "q2", { to: { session: "s_other" }, text: "FYI", messageId: "msg_2" })]), { nameOf: (id) => id, openMessage: () => undefined });
    // Neither went to a worker, so neither has an exchange to open: each only unfolds in place.
    const buttons = screen.getAllByRole("button");
    expect(buttons.every((button) => button.hasAttribute("aria-expanded"))).toBe(true);
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Show details: Messaged task task_42: Done yet?", "Show details: Messaged conversation s_other: FYI"]);
  });
});

describe("a message another worker sent", () => {
  it("lands under the sender's name, marked as a reply", () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_2", from: WRITER, text: "Nov 12", budget: 3 })]), { nameOf: () => "writer" });
    const line = screen.getByRole("region", { name: "From writer" });
    // Its header names the sender; the message is under it.
    const header = line.querySelector("[data-part=label]")!;
    expect(header.textContent).toContain("writer");
    expect(line.textContent).toContain("Nov 12");
  });

  it("a reply to one this worker sent is one quiet line that says who replied, and opens to the words", () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_2", from: WRITER, text: "Nov 12", inReplyTo: "msg_1", budget: 3 })]), { nameOf: () => "writer" });
    const line = screen.getByRole("region", { name: "Reply from writer" });
    expect(line.textContent).toContain("writer replied");
    expect(line.textContent).not.toContain("Nov 12");
    fireEvent.click(within(line).getByRole("button", { name: "Show writer's reply" }));
    expect(line.textContent).toContain("Nov 12");
  });
});

describe("a task the worker filed", () => {
  // From the board's task once it is read: `task-panel.test.tsx` draws the same card in a conversation over a board.
  it("is its card from the filing, before the board's task arrives", () => {
    drawLines(linesOf([filed("f", "q1", { taskId: "task_1", title: "Draft the post", assignee: WRITER })]), { nameOf: () => "writer" });
    expect(screen.getByRole("button", { name: "Asked writer to draft the post" }).closest("[data-entry=task]")?.getAttribute("data-status")).toBe("running");
  });
});

describe("a worker waiting for your yes", () => {
  it("is a card with Approve and Reject until answered, and then says how", () => {
    const stop = approval("s1", "r1", "sus_1", "Publish the draft?");
    drawLines(linesOf([stop]), { who: "Writer", canAnswer: true });
    const card = screen.getByRole("region", { name: "Writer asks" });
    expect(within(card).getByRole("button", { name: "Approve" })).toBeTruthy();
    cleanup();
    drawLines(linesOf([stop, answered("s2", "r1", "sus_1", "approved")]), { who: "Writer", canAnswer: true });
    expect(screen.getByRole("region", { name: "Writer asks" }).getAttribute("data-resolution")).toBe("approved");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("is the same card when a store kept it from core 0.2.0, under its old reason", () => {
    drawLines(linesOf([approval("s1", "r1", "sus_1", "Publish the draft?", "human_approval")]), { who: "Writer", canAnswer: true }); // retired-name-refusal: a stop core 0.2.0 stored
    expect(within(screen.getByRole("region", { name: "Writer asks" })).getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  // A popup has no flow to answer through: buttons there would do nothing.
  it("offers no Approve or Reject on a screen that can't answer it (a popup), and says it waits", () => {
    drawLines(linesOf([approval("s1", "r1", "sus_1", "Publish the draft?")]), { who: "Writer" });
    expect(screen.getByRole("region", { name: "Writer asks" }).textContent).toContain("Waiting for you");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a worker's tool steps", () => {
  const read = (id: string, path: string, status = "completed", requestId = "r1") =>
    call(id, requestId, "readProjectSource", { path }, status, status === "completed" ? { kind: "read", status: "ok", path, content: "x" } : undefined);
  const run = () => document.querySelector("details")!;

  it("are one line, folded and summed up, while a step runs and once done", () => {
    drawLines(linesOf([read("t1", "docs/launch.md"), read("t2", "src/config/release.ts", "in_progress")]));
    expect(run().open).toBe(false);
    expect(run().querySelector("summary")?.textContent).toBe("Read 2 files");
    cleanup();
    const grep = call("t3", "r1", "grepProjectSource", { pattern: "LAUNCH" }, "completed", { kind: "grep", matches: [{ path: "a", line: 1, text: "x" }] });
    drawLines(linesOf([read("t1", "docs/launch.md"), read("t2", "src/release.ts"), grep]));
    expect(run().open).toBe(false);
    expect(run().querySelector("summary")?.textContent).toBe("Read 2 files and searched the code");
  });

  it("start a new run for a new turn, and for a call after a line the worker wrote", () => {
    const lines = linesOf([read("t1", "a.md"), message("a1", "r1", "assistant", "Looking."), read("t2", "b.md"), read("t3", "c.md", "completed", "r2")]);
    expect(lines.map((line) => line.kind)).toEqual(["steps", "assistant", "steps", "steps"]);
  });

  it("say a step its turn left running failed once the turn is over", () => {
    const items = [read("t1", "a.md"), read("t2", "b.md", "in_progress")];
    drawLines(linesOf(items, [{ id: "r1", status: "failed" }]));
    expect(run().open).toBe(false);
    expect(run().querySelector("summary")?.textContent).toBe("Read 2 files (1 failed)");
  });
});

describe("how a sent message stands", () => {
  const logEntry = (fields: Partial<WorkerMessageResourceState> & Pick<WorkerMessageResourceState, "id" | "from" | "to" | "text" | "at">): WorkerMessageResourceState => ({
    exchange: fields.id, fromSession: "s_from", fromFlow: "agent", toSession: "s_to", toFlow: "agent", hop: 1, status: "delivered", ...fields,
  });
  const out = logEntry({ id: "msg_1", from: "teammates.chief-of-staff", to: "teammates.researcher", text: "Launch date?", at: 1 });
  const reply = logEntry({ id: "msg_2", from: out.to, to: out.from, text: "Nov 12", at: 2, inReplyTo: "msg_1" });

  it("is replied when a message answers it, a waited send's answer included", () => {
    expect(answerIn([out, reply], "msg_1")).toBe("replied");
    expect(answerIn([{ ...out, deadlineAt: 99 }, reply], "msg_1")).toBe("replied");
  });

  // A tell gets no automatic answer: once it lands, "working" would never clear.
  it("is delivered once a tell lands, and working only while it hasn't or while its sender waits on it", () => {
    expect(answerIn([out], "msg_1")).toBe("delivered");
    expect(answerIn([{ ...out, status: "unconfirmed" }], "msg_1")).toBe("working");
    expect(answerIn([{ ...out, deadlineAt: 99 }], "msg_1")).toBe("working");
  });
});

describe("the turn a message's popup shows", () => {
  it("follows the turn that took a message over after its first taker died", () => {
    const lines = linesOf([received("c1", "r1", { id: "msg_1", from: WRITER, text: "Launch date?" }), received("c2", "r2", { id: "msg_1", from: WRITER, text: "Launch date?" }), message("a2", "r2", "assistant", "Nov 12")]);
    expect(exchangeOf(lines, "msg_1").map((line) => line.id)).toEqual(["c2", "a2"]);
  });
});
