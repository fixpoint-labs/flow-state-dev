// @vitest-environment happy-dom
/**
 * A worker that stops its turn for your answer (`askUser` with no task, an input,
 * as Lead does when it asks which role to hire) waits on you until you answer.
 * So the conversation draws the question as a card you can answer, counts it
 * as something you owe, and says so plainly when the stop came with no way to
 * send an answer: a dim "(waiting)" step with nothing to answer leaves the
 * turn stuck with no sign of why.
 */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { inboxItems } from "@flow-state-dev/orchestration/inbox";
import type { InboxSuspensionDetail } from "@flow-state-dev/workforce/browser";
import { needsOf } from "../src/lib/status";
import { answered, approval, drawLines, linesOf } from "./lines";

afterEach(cleanup);

const PROMPT = "What should the new contributor work on?";
/** Lead's stop for input, as `askUser` with no task writes it: free text, answered with `submit`. */
const question = (allow: string[] = ["submit"]) => ({ ...approval("s1", "r1", "sus_1", PROMPT, "user_input"), kind: "input", title: "Contributor role", allow });

describe("a question a worker stops its turn on", () => {
  it("is a card with a box for your answer in the conversation", () => {
    drawLines(linesOf([question()]), { who: "Lead", canAnswer: true });
    const card = screen.getByRole("region", { name: "Lead asks" });
    expect(card.textContent).toContain(PROMPT);
    expect(screen.getByPlaceholderText("Type your answer…")).toBeTruthy();
  });

  it("stays answered once you answered it, read from the conversation, so a reload doesn't ask again", () => {
    drawLines(linesOf([question(), answered("a1", "r1", "sus_1", "submitted")]), { who: "Lead", canAnswer: true });
    const card = screen.getByRole("region", { name: "Lead asks" });
    expect(card.textContent).toContain("Submitted");
    expect(card.textContent).toContain(PROMPT);
    expect(screen.queryByPlaceholderText("Type your answer…")).toBeNull();
  });

  it("says it can't be answered, and how to move on, when it offers no way to send an answer", () => {
    drawLines(linesOf([question([])]), { who: "Lead", canAnswer: true });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Contributor role");
    expect(alert.textContent).toContain("can't be answered here");
    expect(alert.textContent).toContain("Stop the turn");
  });

  it("draws nothing on a screen that doesn't answer: a task's waits are its popup's", () => {
    drawLines(linesOf([question()]), { who: "Lead" });
    expect(screen.queryByRole("region", { name: "Lead asks" })).toBeNull();
  });

  it("is something the teammate needs from you until you answer it", () => {
    const items = inboxItems<InboxSuspensionDetail>({
      rows: [],
      suspensions: [{ sessionId: "s1", flowId: "agent", requestId: "q1", suspensionId: "sus_1", kind: "input", prompt: PROMPT, since: 1, detail: { sessionId: "s1" } as InboxSuspensionDetail }],
      flowOf: () => "agent",
    });
    expect(needsOf({ items, tasks: [] })).toEqual([{ key: "question:sus_1", text: PROMPT, kind: "question", sessionId: "s1" }]);
  });
});
