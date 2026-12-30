/**
 * What a task is called: its chosen title, else a short title derived from
 * its goal when it is read.
 *
 * Why: anywhere a task is listed or headed shows its title, and its goal is
 * the full brief. A follow-up filed from a popup, or any task filed without a
 * title, used to show that whole brief as its header. Deriving at read time
 * keeps `title` meaning only what the filer chose, and names tasks stored
 * before the rule the same way.
 */
import { describe, expect, it } from "vitest";
import { taskView, type TaskViewInput } from "../src/inbox";
import { DERIVED_TITLE_MAX_LENGTH, derivedTitle, taskTitle } from "../src/tasks";

const BRIEF =
  "Draft the reply to the customer about the refund. Check the order history first, then\n" +
  "quote the policy section that applies.\n\nKeep it under 200 words.";

describe("derivedTitle", () => {
  it("takes the first sentence of the first line", () => {
    expect(derivedTitle(BRIEF)).toBe("Draft the reply to the customer about the refund.");
  });

  it("takes the whole first line when it has no sentence end", () => {
    expect(derivedTitle("  Fix the export button\nOn Safari it does nothing.")).toBe("Fix the export button");
  });

  it("doesn't end a sentence at an abbreviation or a dotted name", () => {
    expect(derivedTitle("Check e.g. the logs for the failed upload")).toBe("Check e.g. the logs for the failed upload");
    expect(derivedTitle("Ask Dr. Lee about it. Then book the venue.")).toBe("Ask Dr. Lee about it.");
    expect(derivedTitle("Bump to v1.2 in package.json")).toBe("Bump to v1.2 in package.json");
  });

  it("cuts a long first sentence at a word, within the limit, with an ellipsis", () => {
    const title = derivedTitle("lengthy ".repeat(20))!;
    expect(title.length).toBeLessThanOrEqual(DERIVED_TITLE_MAX_LENGTH);
    expect(title).toMatch(/^(lengthy )*lengthy…$/);
  });

  it("gives no title for a goal with no text", () => {
    expect(derivedTitle("  \n ")).toBeUndefined();
  });
});

describe("taskTitle", () => {
  it("names a task by the title its filer chose", () => {
    expect(taskTitle({ goal: BRIEF, title: "Refund reply" })).toBe("Refund reply");
  });

  it("names a task filed without a title by its goal's derived title, never the whole brief", () => {
    expect(taskTitle({ goal: BRIEF })).toBe("Draft the reply to the customer about the refund.");
    expect(taskTitle({ goal: BRIEF, title: null })).toBe("Draft the reply to the customer about the refund.");
  });

  it("falls back to the goal as it is when it has no text to title, and to nothing without a goal", () => {
    expect(taskTitle({ goal: "  " })).toBe("  ");
    expect(taskTitle({})).toBeUndefined();
  });

  it("follows the goal: an edited goal is named by its own first sentence", () => {
    expect(taskTitle({ goal: "Close the duplicate ticket. It was filed twice." })).toBe("Close the duplicate ticket.");
  });
});

describe("a task's view, as Workstation and Inbox show it", () => {
  const viewed = (over: Partial<TaskViewInput>): TaskViewInput => ({ board: "b", id: "t1", goal: BRIEF, status: "queued", ...over });

  it("heads an untitled task with its derived title, including one stored before the rule", () => {
    expect(taskView(viewed({})).title).toBe("Draft the reply to the customer about the refund.");
  });

  it("keeps a chosen title", () => {
    expect(taskView(viewed({ title: "Refund reply" })).title).toBe("Refund reply");
  });
});
