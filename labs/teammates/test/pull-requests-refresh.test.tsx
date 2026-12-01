// @vitest-environment happy-dom
/**
 * A pull request merged or closed after its coding task ended reads as it is
 * now on GitHub. The record a run session keeps is written by the run and by
 * its task's wait, and both stop when the task ends, so the panel's *PRs* tab
 * listed a merged pull request under *Open* for good, and one recorded from a
 * bare link by its repository's name. While the page is visible, a run session
 * still holding an open pull request has it read again from GitHub.
 *
 * Red before this: the tab read only the record, so the pull request below
 * stayed under *Open*, untitled.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rosterEntry } from "./scripted-server";
import { codingTask, POPUP_READ, stubServer, TestProvider, type StubData } from "./stub-server";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { REFRESH_EVERY_MS } from "../src/lib/pull-requests";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

const failed = (id: string, sessionId: string): CodingBoardTask =>
  codingTask({ id, assignee: "teammates.cursor", harness: "cursor", title: `Task ${id}`, status: "failed", run: { sessionId, requestId: `q-${id}`, attempt: 1 } });

function renderPanel(data: StubData) {
  const server = stubServer(data);
  render(
    <TestProvider client={server.client}>
      <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} isCoding={() => true} onOpen={() => {}} />
    </TestProvider>,
  );
  return server;
}

const top = (name: string) => within(screen.getByRole("tablist", { name: "Panel" })).getByRole("tab", { name: new RegExp(`^${name}`) });

describe("a recorded pull request read again from GitHub", () => {
  it("lists one merged after its task failed as merged, under its real title, and no longer counts it open", async () => {
    // Recorded from a bare link while the task ran: open, no title.
    const recorded: NonNullable<StubData["recorded"]> = {
      "run-a": { pullRequests: [{ number: 5801, url: "https://github.com/o/r/pull/5801", title: null, state: "open" }] },
    };
    const server = renderPanel({
      board: { s1: [failed("t-a", "run-a")] },
      recorded,
      refreshPullRequests: (sessionId) => {
        for (const pr of recorded[sessionId]?.pullRequests ?? []) Object.assign(pr, { state: "merged", title: "Sub-task checklist" });
      },
    });
    fireEvent.click(top("Pull requests"));

    const closed = await screen.findByRole("list", { name: "Merged or closed pull requests" }, POPUP_READ);
    const item = within(closed).getByRole("listitem");
    expect(item.querySelector("[data-pr-state]")?.textContent).toBe("merged");
    expect(within(item).getByRole("link", { name: /#5801 Sub-task checklist/ })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Open pull requests" })).toBeNull();
    expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 0/);
    expect(server.refreshes).toEqual(["run-a"]);
  });

  it("asks GitHub nothing about a run session whose pull requests have all ended", async () => {
    const server = renderPanel({
      board: { s1: [failed("t-a", "run-a"), failed("t-b", "run-b")] },
      recorded: {
        "run-a": { pullRequests: [{ number: 5, url: "https://github.com/o/r/pull/5", title: "Bump", state: "merged" }] },
        "run-b": { pullRequests: [{ number: 6, url: "https://github.com/o/r/pull/6", title: "Drop", state: "closed" }, { number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] },
      },
    });
    await waitFor(() => expect(server.refreshes).toEqual(["run-b"]), POPUP_READ);
  });

  it("asks GitHub nothing while the page is hidden, and asks once it shows", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    const server = renderPanel({
      board: { s1: [failed("t-a", "run-a")] },
      recorded: { "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] } },
    });
    // The record is read (the tab counts its open pull request); GitHub isn't.
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 1/), POPUP_READ);
    expect(server.refreshes).toEqual([]);

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(server.refreshes).toEqual(["run-a"]), POPUP_READ);
  });

  it("asks again on its interval while one stays open, and stops once it has ended", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const recorded: NonNullable<StubData["recorded"]> = {
      "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] },
    };
    let answers = 0;
    const server = renderPanel({
      board: { s1: [failed("t-a", "run-a")] },
      recorded,
      // Open on the first ask, merged on the second.
      refreshPullRequests: () => {
        answers += 1;
        if (answers === 2) recorded["run-a"]!.pullRequests![0]!.state = "merged";
      },
    });
    await waitFor(() => expect(server.refreshes).toHaveLength(1), POPUP_READ);
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS);
    await waitFor(() => expect(server.refreshes).toHaveLength(2), POPUP_READ);
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS * 3);
    expect(server.refreshes).toHaveLength(2);
  });

  // A busy board re-reads the record on every status change; GitHub is still asked once per interval.
  it("asks no sooner when a task's status changes and the record is read again", async () => {
    const task = { ...failed("t-a", "run-a"), status: "in_progress" } as CodingBoardTask;
    const server = renderPanel({
      board: { s1: [task] },
      recorded: { "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] } },
    });
    await waitFor(() => expect(server.refreshes).toEqual(["run-a"]), POPUP_READ);
    const readsBefore = server.boardReads.length;
    server.board.s1![0] = { ...task, status: "failed" };
    await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(readsBefore + 1), POPUP_READ);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(server.refreshes).toEqual(["run-a"]);
  });

  // A status change while GitHub is still being asked re-reads the record; the answer still lands when it comes.
  it("shows the answer of a refresh still running when a task's status changes", async () => {
    const task = { ...failed("t-a", "run-a"), status: "in_progress" } as CodingBoardTask;
    const recorded: NonNullable<StubData["recorded"]> = {
      "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] },
    };
    let answer: () => void = () => {};
    const server = renderPanel({
      board: { s1: [task] },
      recorded,
      refreshPullRequests: () =>
        new Promise<void>((resolve) => {
          answer = () => {
            recorded["run-a"]!.pullRequests![0]!.state = "merged";
            resolve();
          };
        }),
    });
    await waitFor(() => expect(server.refreshes).toEqual(["run-a"]), POPUP_READ);
    const readsBefore = server.boardReads.length;
    server.board.s1![0] = { ...task, status: "failed" };
    await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(readsBefore + 1), POPUP_READ);
    answer();

    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 0/), POPUP_READ);
    expect(server.refreshes).toEqual(["run-a"]);
  });

  // App.tsx keys the panel by teammate, so switching away and back mounts it afresh.
  it("asks no sooner when the panel is mounted again, as switching teammates does", async () => {
    const server = stubServer({
      board: { s1: [failed("t-a", "run-a")] },
      recorded: { "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }] } },
    });
    const panel = () => (
      <TestProvider client={server.client}>
        <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} isCoding={() => true} onOpen={() => {}} />
      </TestProvider>
    );
    const first = render(panel());
    await waitFor(() => expect(server.refreshes).toEqual(["run-a"]), POPUP_READ);
    first.unmount();

    render(panel());
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 1/), POPUP_READ);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(server.refreshes).toEqual(["run-a"]);
  });

  it("keeps an open pull request, and asks again, when the record can't be read after a refresh", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const recordedEntries = [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Keep", state: "open" }];
    let unreadable = false;
    const run = {} as { pullRequests: typeof recordedEntries };
    Object.defineProperty(run, "pullRequests", {
      get: () => {
        if (unreadable) throw new Error("the record can't be read");
        return recordedEntries;
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = renderPanel({
      board: { s1: [failed("t-a", "run-a")] },
      recorded: { "run-a": run },
      // The first refresh's read of the record fails; the record still holds the open pull request.
      refreshPullRequests: () => {
        unreadable = server.refreshes.length === 1;
      },
    });
    await waitFor(() => expect(server.refreshes).toHaveLength(1), POPUP_READ);
    await waitFor(() => expect(warn).toHaveBeenCalled(), POPUP_READ);
    unreadable = false;
    expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 1/);

    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS);
    await waitFor(() => expect(server.refreshes).toHaveLength(2), POPUP_READ);
    warn.mockRestore();
  });
});
