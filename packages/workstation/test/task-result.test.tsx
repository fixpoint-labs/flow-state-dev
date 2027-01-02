// @vitest-environment happy-dom
/**
 * A teammate's task shows what it came back with. A teammate (researcher,
 * writer) answers a task in text, which the board stores as the row's output
 * as is; a coding run's output carries it as `answer`. The coding board view
 * reads either into the open task's `detail.answer`, on the popup's own read
 * by `taskId` (`packages/harness-manager/test/coding-board.spec.ts` pins both
 * shapes and the cut). Read only from a copy in the conversation's items, a
 * popup opened on a long conversation showed DONE with nothing under it.
 *
 * A task that ends done with nothing written says so in its popup, rather
 * than reading as a plain success with nothing under it.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { runReport, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { PopupView } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { codingTask, stubServer, TestProvider } from "./stub-server";

afterEach(cleanup);

const REVIEW = "Here are the 20 newest pull requests, reviewed:\n\n| PR | Verdict |\n| --- | --- |\n| #4735 | ready |";

/** A researcher's task as its run settled it: done, its answer on the open task's detail. */
const doneRow = (answer: string | null, fields: Partial<CodingBoardTask> = {}) =>
  codingTask({ id: "task_r", title: "Review 20 newest FSD pull requests", assignee: "researcher", status: "done", detail: { answer, answerCut: false }, ...fields });

const openTask = (row: CodingBoardTask) => {
  const server = stubServer({ board: { wks_cos: [row] } });
  render(
    <TestProvider client={server.client}>
      <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => {}} />
    </TestProvider>,
  );
  return { popup: screen.getByRole("dialog"), server };
};

describe("a teammate's finished task's popup", () => {
  it("shows the answer it wrote in its result box, read for that one task", async () => {
    const { popup, server } = openTask(doneRow(REVIEW));
    // The result box draws the answer as Markdown: its table is a table, not pipes.
    const box = await within(popup).findByRole("region", { name: "Result" });
    await waitFor(() => expect([...box.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["#4735", "ready"]));
    expect(box.textContent).toContain("Here are the 20 newest pull requests, reviewed:");
    expect(box.textContent).not.toContain("| --- |");
    expect(within(popup).queryByRole("region", { name: "No result" })).toBeNull();
    // The popup's read names its task: the board's answer for every other screen carries none. The only other read is
    // the conversation's (the panel's shared watch), which the popup follows until its own read lands.
    expect(server.boardReads.some((read) => read.taskId === "task_r")).toBe(true);
    expect(server.boardReads.filter((read) => read.taskId === undefined).every((read) => read.sessionId === "wks_cos")).toBe(true);
  });

  it("says when the answer was cut, so a long one never reads as whole", async () => {
    const { popup } = openTask(doneRow("a".repeat(100), { detail: { answer: "a".repeat(100), answerCut: true } }));
    const box = await within(popup).findByRole("region", { name: "Result" });
    expect(box.textContent).toContain("only its first 20,000 characters show");
  });

  it("says a done task wrote no result, rather than showing a success with nothing in it", async () => {
    const { popup } = openTask(doneRow(null));
    expect((await within(popup).findByRole("region", { name: "No result" })).textContent).toMatch(/researcher finished without writing a result/);
    expect(within(popup).queryByRole("region", { name: "Result" })).toBeNull();
  });

  it("draws a teammate's answer with a run report's headings as its own Markdown, nothing read as a check", async () => {
    // The board reads a report from any named task's answer; only a coding task's is a run's report.
    const { popup } = openTask(doneRow("## What changed\nRead the docs.\n\n## Checks\n- passed: pnpm test"));
    const box = await within(popup).findByRole("region", { name: "Result" });
    await waitFor(() => expect(box.textContent).toContain("passed: pnpm test"));
    expect(box.querySelector("[data-check]")).toBeNull();
  });

  it("control: a task still running says nothing about a result yet", async () => {
    const { popup } = openTask(doneRow(null, { status: "in_progress" }));
    await within(popup).findByText("Not started yet.");
    expect(within(popup).queryByRole("region", { name: "No result" })).toBeNull();
  });
});

describe("a task's popup before its own read answers", () => {
  // A running task whose line reads "working · 24m": its popup must never say it hasn't started.
  const started = doneRow(null, { status: "in_progress", run: { sessionId: "run_r", requestId: "q1", attempt: 1, startedAt: 1 }, leaseUntil: Date.now() + 60_000 });

  it("says it is loading, never \"Not started yet.\", while the read hasn't answered", async () => {
    const { popup } = openTask(started);
    expect(popup.textContent).not.toContain("Not started yet.");
    expect(within(popup).getByRole("status", { name: "Loading the task" })).toBeTruthy();
    // Once it answers, the task's own state shows: its run started.
    await within(popup).findByText("Starting…");
  });

  it("says the task couldn't be loaded when its read fails, never \"Not started yet.\"", async () => {
    const server = stubServer({ board: { wks_cos: [started] }, boardFails: true });
    render(
      <TestProvider client={server.client}>
        <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => {}} />
      </TestProvider>,
    );
    const popup = screen.getByRole("dialog");
    await within(popup).findByText("This task couldn't be loaded: The board can't be read.");
    expect(popup.textContent).not.toContain("Not started yet.");
  });
  it("shows the task from the conversation's board read when only its own read fails", async () => {
    const server = stubServer({ board: { wks_cos: [started] }, detailFails: true });
    render(
      <TestProvider client={server.client}>
        <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => {}} />
      </TestProvider>,
    );
    const popup = screen.getByRole("dialog");
    await within(popup).findByText("Starting…");
    expect(popup.textContent).not.toContain("couldn't be loaded");
  });
});

describe("a finished coding task's result", () => {
  const ANSWER = "## What changed\nFixed the typo.\n\n## Checks\n- passed: pnpm test — 12 tests passed";
  const checks = [{ command: "pnpm typecheck", exitCode: 0, timedOut: false, skipped: false, durationMs: 1200, tail: "" }];
  /** An earlier turn's review stop in the run's session, with the same checks: not what the task's result is read from. */
  const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "completed", requestId: "q_run", itemIndex: 0, ts: 1, data: { branch: "b", commits: 1, subjects: ["fix"], checks } };
  const open = (kept: Partial<CodingBoardTask>) => {
    const task = doneRow(ANSWER, { assignee: "coder", run: { sessionId: "run_c", requestId: "q_run", attempt: 1, startedAt: 1 }, ...kept });
    const server = stubServer({ board: { wks_cos: [task] }, items: { run_c: [stop] } });
    render(
      <TestProvider client={server.client}>
        <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={(id) => id === "coder"} onClose={() => {}} />
      </TestProvider>,
    );
    return screen.getByRole("dialog");
  };

  /** Each check line of the Result's report: its words, and whether the harness ran it. */
  const checkLines = (box: HTMLElement) => [...box.querySelectorAll("[data-check]")].map((line) => [line.querySelector("code")?.textContent ?? line.querySelector("p")?.textContent, line.hasAttribute("data-recorded")]);

  it("draws the checks the harness ran, kept with its result, before the run's own", async () => {
    const box = await within(open({ result: { answer: ANSWER, answerCut: false, report: runReport(ANSWER), branch: "b", checks, screenshots: null } })).findByRole("region", { name: "Result" });
    await waitFor(() => expect(checkLines(box)).toEqual([["pnpm typecheck", true], ["pnpm test", false]]));
  });

  it("control: never the checks of a review stop in its session, when the board keeps no result for it", async () => {
    const box = await within(open({})).findByRole("region", { name: "Result" });
    await waitFor(() => expect(box.querySelectorAll("[data-check]")).toHaveLength(1));
    expect(box.querySelector("[data-recorded]")).toBeNull();
  });
});

describe("where a finished task's work landed", () => {
  const landedAt = (url: string) => doneRow("Fixed the typo.", { landed: { kind: "pull-request", url, number: 7, branch: "b", base: "main", state: "merged" } });

  it("links its pull request", async () => {
    const { popup } = openTask(landedAt("https://github.com/acme/app/pull/7"));
    expect((await within(popup).findByRole("link", { name: "pull request #7" })).getAttribute("href")).toBe("https://github.com/acme/app/pull/7");
  });

  // The run says where its work landed, and an agent can steer that.
  it("names a pull request whose link isn't a github.com one, and links it nowhere", async () => {
    const { popup } = openTask(landedAt("https://evil.example/acme/app/pull/7"));
    await waitFor(() => expect(popup.querySelector("[data-landed]")?.textContent).toBe("PR #7 · merged"));
    expect(within(popup).queryByRole("link")).toBeNull();
  });
});

describe("a finished task's popup shows its result once, first", () => {
  // The run's last message is the answer the board stored: the Result on top shows it, so the steps leave it out.
  // Which message is left out is read by position in the task's own items, never by matching its text.
  // Long enough that a cut copy is still read as this answer: a short answer must equal the message.
  const PLAN = "## Plan: keeping PR state from going stale\n\nPoll the pull requests every minute, and mark a pull request stale after an hour.";
  const ran = (finalText: string) => [
    { id: "m1", type: "message", role: "assistant", status: "completed", requestId: "q_run", content: [{ type: "output_text", text: "Looking at the PR tab first." }] },
    { id: "m2", type: "message", role: "assistant", status: "completed", requestId: "q_run", content: [{ type: "output_text", text: finalText }] },
  ];
  const openRun = (finalText: string, fields: Partial<CodingBoardTask> = {}) => {
    const task = doneRow(PLAN, { run: { sessionId: "run_r", requestId: "q_run", attempt: 1, startedAt: 1 }, ...fields });
    const server = stubServer({ board: { wks_cos: [task] }, items: { run_r: ran(finalText) } });
    render(
      <TestProvider client={server.client}>
        <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => {}} />
      </TestProvider>,
    );
    return screen.getByRole("dialog");
  };
  const count = (popup: HTMLElement, text: string) => popup.textContent!.split(text).length - 1;

  it("draws the Result above the steps, and the run's final message only there", async () => {
    const popup = openRun(PLAN);
    const step = await within(popup).findByText("Looking at the PR tab first.");
    const result = await within(popup).findByRole("region", { name: "Result" });
    expect(count(popup, "Poll the pull requests every minute,")).toBe(1);
    expect(result.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves out the final message by its place, so a stored answer cut or reworded can't bring it back", async () => {
    const popup = openRun(`${PLAN}\n\nAnd one line the stored answer lost.`);
    await within(popup).findByText("Looking at the PR tab first.");
    await within(popup).findByRole("region", { name: "Result" });
    expect(popup.textContent).not.toContain("And one line the stored answer lost.");
  });

  it("control: a running task keeps its last message among its steps, with no Result yet", async () => {
    const popup = openRun("Still checking the tab.", { status: "in_progress", detail: { answer: null, answerCut: false } });
    await within(popup).findByText("Still checking the tab.");
    expect(within(popup).queryByRole("region", { name: "Result" })).toBeNull();
  });
});
