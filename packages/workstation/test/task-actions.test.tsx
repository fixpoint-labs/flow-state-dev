// @vitest-environment happy-dom
/**
 * A coding task's popup is where you stop, steer and re-run it, with no model
 * turn in between. Its buttons follow the row's board status: Cancel and a
 * Steer box while it runs, Retry and one Re-run per other coder the
 * conversation can hand work to once it failed or was cancelled: the board
 * takes no other. A failed task's reason shows as an error, never in
 * the Result box. Without these, the only way to stop a run going wrong, or
 * to try a failed task on another coder, is to type it to Lead
 * and hope its turn does what you meant.
 *
 * Each button sends the board's own action on the conversation that filed
 * the task, through orchestration's Inbox client; the stand-in server here
 * plays the board, and a re-run reads the task's brief whole (`getTask`)
 * before it files it again.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { STOP_CONFIRM, STUCK_LINE, STUCK_STEER_NOTE } from "../src/components/Popups";
import { isStuck } from "../src/lib/task";
import { scriptedServer } from "./scripted-server";
import { codingTask, stubServer, TestProvider, type Posted, POPUP_READ } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const TASK = "Coding task: Fix the typo in the README's first line";
const BRIEF = "Only the first line. ".repeat(1_200);

/** A coding task of Lead's conversation that runs on `harness`, with a long brief the board keeps whole. */
const coding = (id: string, harness: string, fields: Partial<CodingBoardTask> = {}) =>
  codingTask({ id, assignee: `teammates.${harness}`, harness, title: "Fix the typo in the README's first line", goal: "Fix the typo in the README's first line.", status: "running", ...fields });

/** The board's action a POST sent, and its input. */
const actionOf = (posted: Posted) => ({ action: posted.path.split("/").at(-1)!, input: posted.body.input as Record<string, any> });
/** What the screen posted to the board: all but the page's start-up pull-request refresh (harness-manager's). */
const boardPosts = (posts: readonly Posted[]) => posts.filter((posted) => !posted.path.startsWith("/api/flows/harnesses/"));

/** The lab on a stand-in board that holds `rows` and answers each action as the board would. */
function onBoard(rows: CodingBoardTask[]) {
  const server = stubServer({
    board: { [BOARD]: rows },
    answer: (posted) => {
      const { action, input } = actionOf(posted);
      const board = server.board[BOARD]!;
      const at = board.findIndex((task) => task.id === input.id);
      if (action === "getTask_tasks") return { ok: true, task: { ...board[at], context: BRIEF, labels: ["docs"], priority: 2 } };
      if (action === "updateTask_tasks" && input.status === "cancelled") board[at] = { ...board[at]!, status: "cancelled", completedAt: Date.now() };
      if (action === "createTask_tasks") {
        const same = board.find((task) => task.assignee === input.assignee && task.goal === input.goal && task.status === "running");
        if (same !== undefined) return { ok: false, error: `already_open: task "${same.title}" (${same.id}) is this same work for ${input.assignee}. Nothing was filed.` };
        board.push(coding(`t${board.length + 1}`, input.assignee.replace("teammates.", "")));
        return { ok: true, taskId: `t${board.length}` };
      }
      return { ok: true };
    },
  });
  return server;
}

/** The task's popup, opened by its address over the stand-in board. */
function openTask(server: ReturnType<typeof onBoard>, taskId = "t1", lab = scriptedServer({ speed: 0.05 })) {
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}&task=${taskId}`);
  render(<TestProvider server={lab} client={server.client}><App /></TestProvider>);
  return screen.findByRole("dialog", { name: TASK }, POPUP_READ);
}

const buttons = (popup: HTMLElement) => [...popup.querySelectorAll<HTMLElement>('[data-testid="task-action-row"] button')].map((b) => b.textContent ?? "");

describe("a coding task's popup has its buttons", () => {
  it("while it waits on its pull request, offers quick replies that each send as they read, and leave what you typed", async () => {
    const server = onBoard([coding("t1", "cursor", { status: "waiting", pullRequests: [7] })]);
    const popup = await openTask(server);
    const replies = await within(popup).findByRole("group", { name: "Quick replies" }, POPUP_READ);
    fireEvent.change(within(popup).getByLabelText("Steer this task"), { target: { value: "half a thought" } });
    fireEvent.click(within(replies).getByRole("button", { name: "It's merged" }));
    expect((await within(popup).findByTestId("task-action-outcome")).textContent).toBe("Sent to the task.");
    expect(server.posts.map(actionOf)).toContainEqual({ action: "updateTask_tasks", input: { id: "t1", message: "It's merged" } });
    expect((within(popup).getByLabelText("Steer this task") as HTMLTextAreaElement).value).toBe("half a thought");
  });

  it("tells you when the board kept your steer but no turn started for it, instead of saying it was sent", async () => {
    // Otherwise you'd assume the teammate is acting on words nothing is running on.
    const note = "The message was recorded on the task, but no turn could be started for it.";
    const server = stubServer({ board: { [BOARD]: [coding("t1", "cursor")] }, answer: () => ({ ok: true, note }) });
    const popup = await openTask(server);
    const steer = await within(popup).findByRole("region", { name: "Steer" }, POPUP_READ);
    fireEvent.change(within(steer).getByLabelText("Steer this task"), { target: { value: "Keep the old wording." } });
    fireEvent.keyDown(within(steer).getByLabelText("Steer this task"), { key: "Enter" });
    expect((await within(popup).findByTestId("task-action-note")).textContent).toBe(note);
    expect(within(popup).queryByTestId("task-action-outcome")).toBeNull();
  });

  it("offers no quick replies to a run that isn't waiting on a pull request", async () => {
    const popup = await openTask(onBoard([coding("t1", "cursor", { leaseUntil: Date.now() + 600_000 })]));
    await within(popup).findByRole("region", { name: "Steer" }, POPUP_READ);
    expect(within(popup).queryByRole("group", { name: "Quick replies" })).toBeNull();
  });

  it("while it runs: Stop in view in the header, and the Steer compose at the popup's foot; once cancelled: Retry and a Re-run on each other coder, never its own", async () => {
    const server = onBoard([coding("t1", "cursor", { leaseUntil: Date.now() + 600_000 })]);
    const popup = await openTask(server);
    const stop = await within(popup).findByRole("button", { name: "Stop" }, { timeout: 2000 });
    expect(buttons(popup)).toEqual([]);

    // Steer: a compose at the foot, below the feed, not in the row at the top.
    const steer = within(popup).getByRole("region", { name: "Steer" });
    expect(steer.closest("footer")).not.toBeNull();
    // The words go to the board's updateTask on the conversation that filed it; Enter sends.
    fireEvent.change(within(steer).getByLabelText("Steer this task"), { target: { value: "Keep the old wording." } });
    fireEvent.keyDown(within(steer).getByLabelText("Steer this task"), { key: "Enter" });
    expect((await within(popup).findByTestId("task-action-outcome")).textContent).toBe("Sent to the task.");
    expect(server.posts.map(actionOf)).toContainEqual({ action: "updateTask_tasks", input: { id: "t1", message: "Keep the old wording." } });
    expect(boardPosts(server.posts).every((posted) => posted.path.startsWith(`/api/flows/agent/${encodeURIComponent(BOARD)}/actions/`))).toBe(true);

    // Esc closes its question, never the popup under it.
    fireEvent.click(stop);
    fireEvent.keyDown(within(popup).getByRole("button", { name: "Keep it" }), { key: "Escape" });
    expect(within(popup).queryByRole("dialog", { name: "Stop task?" })).toBeNull();
    expect(screen.getByRole("dialog", { name: TASK })).toBe(popup);
    expect(document.activeElement).toBe(stop);
    // A press outside closes it; a blur alone (Safari doesn't focus a clicked button) doesn't.
    fireEvent.click(stop);
    fireEvent.blur(within(popup).getByRole("button", { name: "Keep it" }), { relatedTarget: null });
    expect(within(popup).getByRole("dialog", { name: "Stop task?" })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(within(popup).queryByRole("dialog", { name: "Stop task?" })).toBeNull();

    // Stop asks once, saying what it keeps and what goes with it; then the task reads cancelled, and the buttons follow it.
    fireEvent.click(stop);
    expect(within(popup).getByRole("dialog", { name: "Stop task?" }).textContent).toContain(STOP_CONFIRM);
    expect(STOP_CONFIRM).toMatch(/branch and any PR stay as they are.*Tasks waiting on it are cancelled too/);
    fireEvent.click(within(popup).getByRole("button", { name: "Stop task" }));
    await waitFor(() => expect(popup.querySelector("[data-overlay-status]")?.textContent).toBe("cancelled"));
    await waitFor(() => expect(buttons(popup)).toEqual(["Retry", "Re-run on Claude Code", "Re-run on Codex"]));
    // Retry and Re-run sit in the pinned foot, not the scrolling body; an ended task has no Stop.
    expect(popup.querySelector('[data-testid="task-action-row"]')!.closest("footer")).not.toBeNull();
    expect(within(popup).queryByRole("button", { name: "Stop" })).toBeNull();
    // An ended task can't be steered: the compose is gone.
    expect(within(popup).queryByRole("region", { name: "Steer" })).toBeNull();
  });

  // Such a task sat on "Checking the work…" for days under a "running" badge, with nothing to press but the X.
  it.each([
    ["its lease lapsed", { leaseUntil: Date.now() - 60_000 }],
    ["it holds no lease", {}],
  ])("a task whose run stopped partway (%s) says so, and offers Stop and Try again in view", async (_name, lease) => {
    const server = onBoard([coding("t1", "cursor", { statusNote: "Checking the work…", ...lease })]);
    const popup = await openTask(server);
    fireEvent.click(await within(popup).findByRole("button", { name: "Try again" }, { timeout: 2000 }));
    expect(within(popup).getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(popup.querySelector("[data-overlay-status]")?.textContent).toBe("stopped partway");
    expect(popup.textContent).toContain(STUCK_LINE);
    await waitFor(() => expect(boardPosts(server.posts).map(actionOf)).toEqual([{ action: "retryTask_tasks", input: { id: "t1" } }]));
    // Words sent to it are kept, but nothing reads them yet: it says that, not "sent".
    fireEvent.change(within(popup).getByLabelText("Steer this task"), { target: { value: "Skip the docs." } });
    fireEvent.keyDown(within(popup).getByLabelText("Steer this task"), { key: "Enter" });
    expect((await within(popup).findByTestId("task-action-note")).textContent).toBe(STUCK_STEER_NOTE);
  });

  it("offers no Try again to a task that is working, queued, or waiting on its pull request or on work it filed", async () => {
    const now = Date.now();
    const base = coding("t1", "cursor", { leaseUntil: now + 60_000 });
    const children = { source: { kind: "board" }, ask: { kind: "children", prompt: "Its filed work." }, id: "h", openedAt: now } as never;
    expect(isStuck(base, now)).toBe(false);
    expect(isStuck({ ...base, leaseUntil: now }, now)).toBe(true);
    expect(isStuck({ ...base, leaseUntil: now }, now, { stale: true })).toBe(false);
    expect(isStuck({ ...base, leaseUntil: undefined, status: "queued" }, now)).toBe(false);
    expect(isStuck({ ...base, leaseUntil: undefined, status: "waiting", pullRequests: [7] }, now)).toBe(false);
    expect(isStuck({ ...base, leaseUntil: undefined, status: "waiting", holds: [children] }, now)).toBe(false);
  });

  it("starts the row afresh when the popup moves to another task, so a draft never carries to it", async () => {
    const server = onBoard([coding("t1", "cursor"), coding("t2", "codex", { title: "Bump the version" })]);
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}&task=t2`);
    render(<TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}><App /></TestProvider>);
    const popup = await screen.findByRole("dialog", { name: "Coding task: Bump the version" }, POPUP_READ);
    await within(popup).findByLabelText("Steer this task", undefined, { timeout: 2000 });
    fireEvent.change(within(popup).getByLabelText("Steer this task"), { target: { value: "Meant for Codex." } });

    // The conversation's other task opens in the same popup, which keeps no draft of the first.
    const panel = screen.getByRole("complementary", { name: "Lead's panel" });
    fireEvent.click(within(panel).getByRole("button", { name: `${TASK}, on Cursor` }));
    await waitFor(() => expect(popup.textContent).toMatch(/Cursor/));
    expect((within(popup).getByLabelText("Steer this task") as HTMLTextAreaElement | HTMLInputElement).value).toBe("");
  });

  it("a failed task shows its reason as an error, not as its result", async () => {
    const server = onBoard([coding("t1", "cursor", { status: "failed", error: "Cursor isn't set up on this machine: no sign-in found." })]);
    const popup = await openTask(server);
    const error = await within(popup).findByRole("alert", { name: "Error" }, { timeout: 2000 });
    expect(error.textContent).toMatch(/Cursor isn't set up on this machine/);
    expect(within(popup).queryByRole("region", { name: "Result" })).toBeNull();
    await waitFor(() => expect(buttons(popup)).toEqual(["Retry", "Re-run on Claude Code", "Re-run on Codex"]));
  });

  it("offers no Re-run for a failed task whose worker left the roster: it is nobody's coding task any more", async () => {
    const server = onBoard([coding("t1", "cursor", { assignee: "teammates.coder", status: "failed", error: "Cursor isn't set up on this machine." })]);
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}&task=t1`);
    render(<TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}><App /></TestProvider>);
    const popup = await screen.findByRole("dialog", undefined, POPUP_READ);
    await within(popup).findByRole("alert", { name: "Error" }, { timeout: 2000 });
    expect(buttons(popup).filter((label) => label.startsWith("Re-run"))).toEqual([]);
  });

  it("offers a Re-run only on the coders the conversation can hand work to: one taken off its teammate has none", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    await lab.client.resource({ scope: "user", pattern: "workers/*" }).send("edit", { id: LEAD, settingsPatch: { delegatesExcept: ["teammates.codex"] } });
    const server = onBoard([coding("t1", "cursor", { status: "failed", error: "Cursor isn't set up on this machine." })]);
    const popup = await openTask(server, "t1", lab);
    await waitFor(() => expect(buttons(popup)).toEqual(["Retry", "Re-run on Claude Code"]));
  });

  it("Re-run files one new task for that coder with the brief whole, the old one unchanged; pressed again, the board's refusal shows", async () => {
    const server = onBoard([coding("t1", "codex", { status: "failed", error: "Codex has no credential." })]);
    const popup = await openTask(server);
    await within(popup).findByRole("alert", { name: "Error" }, { timeout: 2000 });
    const old = { ...server.board[BOARD]![0]! };

    fireEvent.click(await within(popup).findByRole("button", { name: "Re-run on Claude Code" }));
    expect((await within(popup).findByTestId("task-action-outcome")).textContent).toBe("Filed again on Claude Code.");
    const sent = boardPosts(server.posts).map(actionOf);
    // The brief is read whole first; then the task is filed again, a line naming the task it re-runs added.
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks", "createTask_tasks"]);
    const filed = sent[1]!.input;
    expect(filed).toMatchObject({ goal: old.goal, title: old.title, assignee: "teammates.claude-code", labels: ["docs"], priority: 2 });
    expect(filed.context.startsWith(BRIEF)).toBe(true);
    expect(filed.context.slice(BRIEF.length)).toBe('\n\nThis re-runs the task "Fix the typo in the README\'s first line", which failed on Codex.');
    const [before, ...after] = server.board[BOARD]!;
    expect(before).toEqual(old);
    expect(after).toHaveLength(1);

    // The same work is open on Claude Code now: the board refuses, and nothing is filed.
    fireEvent.click(within(popup).getByRole("button", { name: "Re-run on Claude Code" }));
    expect((await within(popup).findByTestId("task-action-refusal")).textContent).toMatch(/^already_open: /);
    expect(server.board[BOARD]).toHaveLength(2);
  });
});
