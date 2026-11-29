// @vitest-environment happy-dom
/**
 * What a run's review hold needs from you, read as its parts. harness-manager's
 * review prompt joins them into one text ("Asked: <the task's goal>", "The
 * run's summary: <its answer>", then its commits, pull requests, checks and
 * judge), and Markdown drew that as one paragraph: the goal, the summary's
 * `##` headings, links and bullets flattened into prose. The cards a hold
 * shows on (the conversation's card, the popup's question card, the review
 * foot before its stop is read) draw it as a headline, the goal on one line
 * that opens, the summary as a run's compact answer, and the rest as compact
 * Markdown. A prompt in no such shape (a question) stays Markdown, whole.
 *
 * Red states: on the commit before this, the card holds the summary's
 * "## What changed" as text and has no Checks chips, so the card cases fail.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HoldPrompt } from "../src/components/TaskReview";
import { reviewPromptParts } from "../src/lib/task";
import { needsOf } from "../src/lib/status";
import { codingTask, hold } from "./stub-server";

afterEach(cleanup);

const GOAL = "Make the dev server boot on a fresh clone. It fails on the missing env file.\nKeep the old flag working.";
const SUMMARY = [
  "## What changed",
  "Pushed [`dd35eace3a`](https://github.com/acme/widgets/commit/dd35eace3a) to `teammates/t1/boot`. No merge.",
  "- Fixed boot on a missing `.env`",
  "",
  "## Checks",
  "- passed: pnpm test — 12 tests passed",
].join("\n");
const TAIL = ["2 commits on teammates/t1/boot:", "- fix: boot without .env", "- test: boot", "", "Checks 1/1 passed.", "The judge: done (0.91): It boots."].join("\n");
/** The prompt as harness-manager's `reviewPrompt` joins it. */
const PROMPT = [`Asked: ${GOAL}`, `The run's summary: ${SUMMARY}`, "", TAIL].join("\n");

describe("a review prompt's parts", () => {
  it("reads the goal, the summary and the rest, with blank lines inside the summary kept", () => {
    expect(reviewPromptParts(PROMPT)).toEqual({ goal: GOAL, summary: SUMMARY, rest: TAIL });
  });

  it("reads one with no summary, one this round's commits lead, and one whose commits couldn't be read", () => {
    expect(reviewPromptParts("Asked: Fix it\n\n2 commits on b:\n- a")).toEqual({ goal: "Fix it", summary: null, rest: "2 commits on b:\n- a" });
    const round = "1 commit this round:\n- c\n3 commits on b:\n- a";
    expect(reviewPromptParts(`Asked: Fix it\nThe run's summary: Done.\n\n${round}`)).toEqual({ goal: "Fix it", summary: "Done.", rest: round });
    expect(reviewPromptParts("The run's summary: Done.\n\nThe run's commits couldn't be read, so its changes wait.")).toEqual({
      goal: null,
      summary: "Done.",
      rest: "The run's commits couldn't be read, so its changes wait.",
    });
  });

  it("is null for a prompt in no such shape: a question stays whole", () => {
    expect(reviewPromptParts("Should the hire take tasks at once?")).toBeNull();
  });
});

describe("a hold's ask, drawn", () => {
  it("leads with the headline, keeps the goal to one line that opens, and draws the summary as a run's answer", () => {
    const { container } = render(<HoldPrompt prompt={PROMPT} headline="Review the run's changes" />);
    expect(container.querySelector("[data-hold-headline]")?.textContent).toBe("Review the run's changes");
    const goal = container.querySelector<HTMLDetailsElement>("details[data-hold-asked]")!;
    expect(goal.open).toBe(false);
    expect(goal.querySelector("summary")?.textContent).toContain("Make the dev server boot on a fresh clone.");
    expect(goal.textContent).toContain("Keep the old flag working.");
    // The summary is the run's report: its sections and chips, never "## " as text, its link drawn, not its Markdown.
    expect(screen.getByRole("region", { name: "What changed" }).querySelector("[data-streamdown=link]")?.textContent).toBe("dd35eace3a");
    expect(container.textContent).not.toContain("](https://");
    expect(screen.getByRole("region", { name: "Checks" }).querySelector('[data-check-chip="passed"]')?.textContent).toBe("pnpm test");
    expect(container.textContent).not.toContain("## ");
    expect(container.textContent).not.toContain("The run's summary:");
    // The rest stays, as Markdown: the commits as a list.
    expect(within(container.querySelector<HTMLElement>("[data-hold-rest]")!).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["fix: boot without .env", "test: boot"]);
  });

  it("draws a prompt in no such shape as Markdown, whole", () => {
    const { container } = render(<HoldPrompt prompt={"Should the hire **take tasks**?\n\n- yes\n- no"} />);
    expect(container.querySelector("[data-streamdown=strong]")?.textContent).toBe("take tasks");
    expect(container.querySelector("details")).toBeNull();
  });

  it("opens the goal on click", () => {
    const { container } = render(<HoldPrompt prompt={PROMPT} />);
    const goal = container.querySelector<HTMLDetailsElement>("details[data-hold-asked]")!;
    fireEvent.click(goal.querySelector("summary")!);
    expect(goal.open).toBe(true);
  });
});

describe("what a review needs from you, as a line", () => {
  it("is the headline, never the joined prompt", () => {
    const task = codingTask({ id: "t1", assignee: "teammates.cursor", status: "in_progress", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, asks: [hold("review", PROMPT)] });
    const [need] = needsOf({ lines: [], tasks: [task] });
    expect(need?.text).toBe("Review the run's changes");
  });
});
