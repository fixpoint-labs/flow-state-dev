// @vitest-environment happy-dom
/**
 * A coding task whose work is a pull request (its run's own, or the one an
 * accept's Open a PR opened) stays open until the pull request merges or
 * closes (harness-manager's `awaitPullRequests`). The conversation's task line
 * must say so, *PR open · #7* with the link, and whether anything checks it,
 * or the task reads as plain `in_progress` while it only waits on
 * a merge, and a stuck one reads the same as a slow review.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TasksPanel } from "../src/components/TasksPanel";
import { pullRequestsWaitedOn, type ConversationTask } from "../src/lib/conversation-tasks";
import { toWorker } from "../src/lib/workers";

const URL_7 = "https://github.com/acme/app/pull/7";

const WAITING: ConversationTask = {
  id: "t-7",
  goal: "Add a welcome line",
  status: "in_progress",
  assignee: "dev.coder",
  attempts: 1,
  run: { sessionId: "run-7", requestId: "r-1", attempt: 1 },
  holds: [
    {
      id: "wait_1",
      actor: "system",
      openedAt: 1,
      source: { kind: "task", closedBy: [{ by: "event", event: "pull-request", key: "github.com/acme/app/7" }] },
      ask: { kind: "external", prompt: "Waiting for pull request #7 to merge or close." },
    },
  ],
};

/** The routines view's answer: t-7's follow, its poll answered three minutes ago; `undefined` while it isn't served. */
const routines: { value: unknown } = { value: undefined };
const followOf7 = () => ({
  id: "event:s-7",
  name: "github:acme/app#7",
  worker: "dev.coder",
  paused: false,
  trigger: { event: { provider: "github", thread: "github:acme/app#7", screens: [], interest: "" } },
  follow: { taskId: "t-7", poll: { everyMinutes: 5, checkedAt: new Date(Date.now() - 3 * 60_000).toISOString() } },
});

vi.mock("../src/lib/lab-data", () => {
  // The conversation board's view answers the two tasks; the routines view, `routines`.
  const view = async (ref: { view: string }) => {
    if (ref.view === "routines") {
      if (routines.value === undefined) throw Object.assign(new Error("not served"), { status: 404 });
      return { value: routines.value, topics: [] };
    }
    const value = [WAITING, { ...WAITING, id: "t-8", holds: undefined }];
    return { value, topics: [], keys: value.map((task) => task.id) };
  };
  const client = { userId: "alice", subscribe: () => ({ close: () => {} }), view };
  return { useLab: () => ({ client, refresh: async () => {} }) };
});
vi.mock("../src/lib/conversation-tasks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/conversation-tasks")>()),
  readPullRequestLinks: async () => new Map([[7, URL_7]]),
}));

afterEach(() => {
  cleanup();
  routines.value = undefined;
});

describe("a conversation's task waiting on its pull request", () => {
  it("is read off the row's open external hold, by number, with its run session", () => {
    expect(pullRequestsWaitedOn(WAITING)).toEqual({ numbers: [7], runSessionId: "run-7" });
    expect(pullRequestsWaitedOn({ ...WAITING, status: "completed" })).toBeUndefined();
    expect(pullRequestsWaitedOn({ ...WAITING, holds: undefined })).toBeUndefined();
  });

  it("shows PR open · #7 on its line, linked, with how to wake it; a task waiting on none shows neither", async () => {
    const worker = toWorker({ id: "shift-coordinator", kind: "coordinator", door: "run" })!;
    render(<TasksPanel worker={worker} sessionId="conv-1" />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const lines = screen.getAllByTestId("shift-coordinator-task");
    expect(lines).toHaveLength(2);
    expect(lines[0]!.querySelector('[data-testid="pull-request-wait"]')?.textContent).toBe("PR open · #7");
    expect(screen.getByRole("link", { name: "#7" }).getAttribute("href")).toBe(URL_7);
    expect(lines[0]!.querySelector('[data-testid="pull-request-hint"]')?.textContent).toBe("Merged? Say so here and I'll check.");
    expect(lines[1]!.querySelector('[data-testid="pull-request-wait"]')).toBeNull();
  });

  it("says when its pull request was last checked and how often, from the task's own follow", async () => {
    routines.value = { routines: [followOf7()] };
    const worker = toWorker({ id: "shift-coordinator", kind: "coordinator", door: "run" })!;
    render(<TasksPanel worker={worker} sessionId="conv-1" />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const [line] = screen.getAllByTestId("shift-coordinator-task");
    expect(line!.querySelector("[data-pull-request-check]")?.textContent).toBe("Checked 3 min ago · every 5 min");
    expect(line!.querySelector('[data-testid="pull-request-hint"]')).toBeNull();
  });

  it("says nothing checks it when no follow is the task's", async () => {
    routines.value = { routines: [{ ...followOf7(), follow: { taskId: "another" } }] };
    const worker = toWorker({ id: "shift-coordinator", kind: "coordinator", door: "run" })!;
    render(<TasksPanel worker={worker} sessionId="conv-1" />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const [line] = screen.getAllByTestId("shift-coordinator-task");
    expect(line!.querySelector("[data-pull-request-check]")?.textContent).toBe("Not checked automatically: send a message to check now");
  });
});
