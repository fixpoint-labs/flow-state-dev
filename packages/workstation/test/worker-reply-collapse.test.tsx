// @vitest-environment happy-dom
/**
 * Worker-originated conversation lines collapse by default when long; the
 * assistant's own messages stay fully visible.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FlowProvider } from "@flow-state-dev/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { Line, workstationRenderers } from "../src/components/lines";
import { PullRequestStatesProvider } from "../src/components/TaskResult";
import { drawLines, linesOf, message, received, result } from "./lines";
import { codingTask, stubServer, TestProvider, type StubData } from "./stub-server";
import { setConversationLook } from "../src/lib/conversation-look";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";

// The full-size drawings: at the smaller sizes a message is a line that opens (`conversation-entries.test.tsx`).
beforeEach(() => setConversationLook({ size: "large" }));
afterEach(() => {
  cleanup();
  setConversationLook({ size: "line" });
});

const WRITER = "teammates.writer";
const LONG =
  "Here is the research dump.\n\n" +
  "First finding goes into detail about the launch timeline and what depends on the relay module.\n\n" +
  "Second finding covers staffing and who signs off before we ship.";

/** The line's unfolded body, or null while folded: Radix keeps a hidden, empty element for the trigger's `aria-controls`. */
const shownBody = (line: Element) => line.querySelector<HTMLElement>('[data-part="body"]:not([hidden])');

describe("another worker's reply", () => {
  it("is collapsed by default when long, with a preview and an expand control", async () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_1", from: WRITER, text: LONG })]), { nameOf: () => "Writer" });
    const line = await waitFor(() => screen.getByRole("region", { name: "From Writer" }));
    expect(line.getAttribute("data-collapsed-default")).toBe("true");
    expect(line.getAttribute("data-state")).toBe("closed");
    expect(line.querySelector('[data-part="preview"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Show full message from Writer" }).getAttribute("aria-expanded")).toBe("false");
    const preview = line.querySelector('[data-part="preview"]')!;
    expect(preview.textContent).toContain("research dump");
    expect(preview.className).toContain("line-clamp-2");
  });

  it("expands to the full text per message, then folds again", async () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_1", from: WRITER, text: LONG })]), { nameOf: () => "Writer" });
    const line = screen.getByRole("region", { name: "From Writer" });
    const toggle = await screen.findByRole("button", { name: "Show full message from Writer" });
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(line.getAttribute("data-state")).toBe("open");
    expect(line.querySelector('[data-part="body"]')).not.toBeNull();
    expect(line.textContent).toContain("Second finding");
    expect(screen.getByRole("button", { name: "Collapse message from Writer" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse message from Writer" }));
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("false"));
    expect(line.getAttribute("data-state")).toBe("closed");
  });

  it("expands into the full Markdown, not the one-line preview's inline text", async () => {
    const text = `${LONG}\n\n## Next steps\n\nShip it.`;
    drawLines(linesOf([received("c", "q1", { id: "msg_3", from: WRITER, text })]), { nameOf: () => "Writer" });
    const line = screen.getByRole("region", { name: "From Writer" });
    fireEvent.click(await screen.findByRole("button", { name: "Show full message from Writer" }));
    await waitFor(() => expect(line.getAttribute("data-state")).toBe("open"));
    // The preview draws inline and unwraps a heading to its text: a heading in the body is the full Markdown.
    await waitFor(() => expect(line.querySelector('[data-part="body"] h2')?.textContent).toBe("Next steps"));
  });

  it("folds and unfolds from anywhere on its header, the chevron turning with it", async () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_1", from: WRITER, text: LONG })]), { nameOf: () => "Writer" });
    const line = screen.getByRole("region", { name: "From Writer" });
    const toggle = await screen.findByRole("button", { name: "Show full message from Writer" });
    fireEvent.click(line.querySelector('[data-part="label"]')!);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(line.getAttribute("data-state")).toBe("open");
    // The chevron turns on its trigger's own state, through a class written out whole (Tailwind generates no built one).
    expect(toggle.querySelector("svg")!.getAttribute("class")).toContain("group-data-[state=open]/fold-trigger:rotate-90");
    expect(toggle.getAttribute("data-state")).toBe("open");
    fireEvent.click(line.querySelector('[data-part="label"]')!);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("false"));
    expect(toggle.getAttribute("data-state")).toBe("closed");
  });

  it("shows short replies fully with no expand control", async () => {
    drawLines(linesOf([received("c", "q1", { id: "msg_2", from: WRITER, text: "Nov 12" })]), { nameOf: () => "writer" });
    const line = screen.getByRole("region", { name: "From writer" });
    await waitFor(() => expect(line.getAttribute("data-collapsed-default")).toBe("false"));
    expect(screen.queryByRole("button", { name: /Show full message/ })).toBeNull();
    expect(line.textContent).toContain("Nov 12");
  });
});

describe("a finished task's line", () => {
  // What the board said of the ending: the line's `text`, never the worker's reply.
  const ENDING = 'Task "Plan the PR tab" (task_a77ed7ba463f48a38320) completed.';
  const REPLY = "## Plan\n\nPoll the pull requests every minute, and mark a stale row.";
  const draw = (reply = REPLY, harness: string | null = null, extra: { task?: Partial<CodingBoardTask>; recorded?: StubData["recorded"] } = {}) => {
    // As the board's row carries them: its run session's recorded pull requests, when the test has records.
    const recordedPullRequests = (extra.recorded?.[extra.task?.run?.sessionId ?? ""]?.pullRequests ?? []).map((pr) => ({ host: "github.com", repository: null, ...pr, state: pr.state ?? null }));
    const task = codingTask({ id: "task_y", title: "Plan the PR tab", assignee: WRITER, status: "done", harness, detail: { answer: reply, answerCut: false }, ...extra.task, ...(extra.recorded === undefined ? {} : { recordedPullRequests }) });
    const server = stubServer({ board: { wks_cos: [task] } });
    // As the conversation does: the board's rows for every card, when the test has records.
    const lines = linesOf([result("r", "q1", { taskId: "task_y", from: WRITER, title: "Plan the PR tab", text: ENDING, ending: "completed" })]).map((line) => <Line key={line.id} line={line} />);
    const opened: string[] = [];
    render(
      <TestProvider client={server.client}>
        <FlowProvider sessionId="wks_cos" renderers={workstationRenderers}>
          <LineContext.Provider value={{ nameOf: () => "Writer", openTask: (id) => void opened.push(id) }}>
            {extra.recorded === undefined ? lines : <PullRequestStatesProvider tasks={[task]}>{lines}</PullRequestStatesProvider>}
          </LineContext.Provider>
        </FlowProvider>
      </TestProvider>,
    );
    return { line: screen.getByRole("region", { name: "Task result from Writer" }), opened };
  };

  it("is one clean line while collapsed: no second line, no board text, no task id", () => {
    const { line } = draw();
    expect(line.getAttribute("data-state")).toBe("closed");
    expect(line.querySelector('[data-part="preview"]')).toBeNull();
    expect(shownBody(line)).toBeNull();
    expect(line.textContent).not.toContain("task_a77ed7ba463f48a38320");
    expect(line.textContent).not.toContain('Task "Plan the PR tab"');
  });

  it("expands to the worker's reply, read for its task, and collapses again", async () => {
    const { line } = draw();
    const toggle = screen.getByRole("button", { name: "Show Writer's result" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(line.getAttribute("data-state")).toBe("open"));
    await waitFor(() => expect(line.querySelector('[data-part="body"]')?.textContent).toContain("mark a stale row"));
    expect(line.textContent).not.toContain("task_a77ed7ba463f48a38320");
    fireEvent.click(screen.getByRole("button", { name: "Hide Writer's result" }));
    await waitFor(() => expect(line.getAttribute("data-state")).toBe("closed"));
    expect(shownBody(line)).toBeNull();
  });

  // A run report's headings in a teammate's reply are its own Markdown; only a coding task's answer is a run's report.
  const REPORTED = "## What changed\nRead the docs.\n\n## Checks\n- passed: pnpm test";
  const unfold = async (harness: string | null) => {
    const { line } = draw(REPORTED, harness);
    fireEvent.click(screen.getByRole("button", { name: "Show Writer's result" }));
    await waitFor(() => expect(line.querySelector('[data-part="body"]')?.textContent).toContain("pnpm test"));
    return line;
  };

  it("draws a teammate's reply with a run report's headings as Markdown, nothing read as a check", async () => {
    expect((await unfold(null)).querySelector("[data-check]")).toBeNull();
  });

  it("control: a coding task's same answer is drawn as its run's report", async () => {
    expect((await unfold("claude-code")).querySelector("[data-check]")).not.toBeNull();
  });

  it("unfolds from a click on its header, not only its chevron", async () => {
    const { line } = draw();
    const toggle = screen.getByRole("button", { name: "Show Writer's result" });
    fireEvent.click(line.querySelector('[data-part="label"]')!);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(toggle.getAttribute("data-state")).toBe("open");
    fireEvent.click(line.querySelector('[data-part="label"]')!);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("false"));
  });

  // A finished coding task's work landed on a PR: the card names it while still folded, as the task card does.
  const run = { sessionId: "run-y", requestId: "q-y", attempt: 1 };
  const URL5999 = "https://github.com/fixpoint-labs/flow-state-dev/pull/5999";
  const onPullRequest = { kind: "pull-request", number: 5999, url: URL5999, branch: "fix", base: "main", state: "open" } as unknown as CodingBoardTask["landed"];
  const landedOf = (line: HTMLElement) => line.querySelector("[data-task-landed]");

  it("names a coding task's pull request while folded, its state the run's record's, as a link that doesn't unfold it", async () => {
    // Stamped open when the task settled; the run's follow has since heard it merge.
    const recorded = { "run-y": { pullRequests: [{ number: 5999, url: URL5999, title: "Delegates section", state: "merged" }] } };
    const { line } = draw(REPLY, "claude-code", { task: { run, landed: onPullRequest }, recorded });
    const link = await waitFor(() => within(line).getByRole("link", { name: "PR #5999 · merged" }));
    expect(link.getAttribute("href")).toBe(URL5999);
    expect(line.getAttribute("data-state")).toBe("closed");
    fireEvent.click(link);
    expect(line.getAttribute("data-state")).toBe("closed");
  });

  it("control: with no record read, the card names the state its landing was stamped with", async () => {
    const { line } = draw(REPLY, "claude-code", { task: { run, landed: onPullRequest } });
    await waitFor(() => expect(within(line).getByRole("link", { name: "PR #5999 · open" })).toBeTruthy());
  });

  it("says where a coding task's work went when it landed without a PR, never no PR", async () => {
    const { line } = draw(REPLY, "claude-code", { task: { run, landed: { kind: "merge", branch: "main", commit: "abc1234" } as unknown as CodingBoardTask["landed"] } });
    await waitFor(() => expect(landedOf(line)?.textContent).toBe("merged into main"));
    expect(line.textContent).not.toContain("no PR");
  });

  it("says no PR on a coding task whose work landed nowhere", async () => {
    const { line } = draw(REPLY, "claude-code", { task: { run } });
    await waitFor(() => expect(landedOf(line)?.textContent).toBe("no PR"));
    expect(line.getAttribute("data-state")).toBe("closed");
  });

  it("control: a plain teammate's task says nothing of where its work went", async () => {
    const { line } = draw(REPLY, null, { task: { run, landed: onPullRequest } });
    // The coding twin above draws its landing from the same read within this wait; a plain task's never does.
    await expect(waitFor(() => expect(landedOf(line)).not.toBeNull(), { timeout: 300 })).rejects.toThrow();
  });

  it("opens the task from its title, apart from the expand toggle", () => {
    const { opened } = draw();
    fireEvent.click(screen.getByRole("button", { name: "Writer finished: Plan the PR tab" }));
    expect(opened).toEqual(["task_y"]);
    expect(screen.getByRole("region", { name: "Task result from Writer" }).getAttribute("data-state")).toBe("closed");
  });
});

describe("the assistant's own message", () => {
  it("stays fully visible with no collapse chrome", () => {
    drawLines(linesOf([message("a", "q1", "assistant", LONG)]), { nameOf: () => "Lead" });
    const entry = document.querySelector('[data-entry="assistant"]')!;
    expect(entry.textContent).toContain("Second finding");
    expect(screen.queryByRole("button", { name: /Show full/ })).toBeNull();
    expect(document.querySelector('[data-line="received"]')).toBeNull();
  });
});

describe("a reply to a message this teammate sent", () => {
  // The teammate that asked sums the reply up in its own words, so the reply itself is a quiet line that unfolds.
  const REPLY = "**Short answer:** the rename is branding only.\n\n## What changed\n\nThe app's name. The SDK and env vars did not.";
  const draw = () => {
    drawLines(linesOf([received("c", "q1", { id: "a:msg_9", from: WRITER, text: REPLY, inReplyTo: "msg_9" })]), { nameOf: () => "Writer" });
    return screen.getByRole("region", { name: "Reply from Writer" });
  };

  it("is one quiet line while folded: who replied and when, none of the reply's text", () => {
    const line = draw();
    expect(line.getAttribute("data-state")).toBe("closed");
    expect(line.textContent).toContain("Writer replied");
    expect(line.textContent).not.toContain("Short answer");
    expect(line.querySelector('[data-part="preview"]')).toBeNull();
    expect(shownBody(line)).toBeNull();
  });

  it("points its toggle at the element that unfolds", async () => {
    const line = draw();
    const toggle = screen.getByRole("button", { name: "Show Writer's reply" });
    fireEvent.click(toggle);
    const body = await waitFor(() => shownBody(line)!);
    expect(toggle.getAttribute("aria-controls")).toBe(body.id);
  });

  it("unfolds to the whole reply as Markdown from anywhere on the line, and folds again", async () => {
    const line = draw();
    const toggle = screen.getByRole("button", { name: "Show Writer's reply" });
    fireEvent.click(toggle);
    await waitFor(() => expect(line.getAttribute("data-state")).toBe("open"));
    await waitFor(() => expect(shownBody(line)?.querySelector("h2")?.textContent).toBe("What changed"));
    fireEvent.click(screen.getByRole("button", { name: "Hide Writer's reply" }));
    await waitFor(() => expect(line.getAttribute("data-state")).toBe("closed"));
    expect(shownBody(line)).toBeNull();
  });
});
