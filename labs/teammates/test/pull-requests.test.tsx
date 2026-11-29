// @vitest-environment happy-dom
/**
 * The teammate panel's pull requests: grouping, safe links, and reading each run
 * session again from GitHub while the *Pull Requests* tab is open.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { hasOpenRecordedPullRequest, teammatePullRequests } from "../src/lib/pull-requests";
import { codingTask, stubServer, TestProvider, type StubData } from "./stub-server";
import { rosterEntry } from "./scripted-server";
import type { SessionPullRequest } from "@flow-state-dev/harness-manager/browser";

const worker = rosterEntry({ id: "cursor", name: "Cursor", description: "Codes" });

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
});

describe("teammatePullRequests", () => {
  it("groups merged and closed pull requests after open ones", () => {
    const task = codingTask({ id: "t1", title: "Ship it", status: "in_progress", pullRequests: [7] });
    const recorded = new Map<string, readonly SessionPullRequest[]>([
      [
        "run-1",
        [
          { number: 9, url: "https://github.com/acme/app/pull/9", title: "Nine", state: "merged", host: "github.com", repository: "acme/app" },
          { number: 7, url: "https://github.com/acme/app/pull/7", title: "Seven", state: "open", host: "github.com", repository: "acme/app" },
        ],
      ],
    ]);
  const pulls = teammatePullRequests([{ ...task, run: { sessionId: "run-1", requestId: "q1", attempt: 1 } }], recorded);
    expect(pulls.map((r) => r.number)).toEqual([7, 9]);
    expect(pulls[1]?.state).toBe("merged");
  });

  it("knows when every recorded pull request has ended", () => {
    expect(hasOpenRecordedPullRequest([{ number: 1, url: "https://github.com/a/b/pull/1", title: null, state: "merged", host: null, repository: null }])).toBe(false);
    expect(hasOpenRecordedPullRequest([{ number: 1, url: "https://github.com/a/b/pull/1", title: null, state: "open", host: null, repository: null }])).toBe(true);
  });
});

describe("the Pull Requests tab", () => {
  it("reads each run session again from GitHub when the tab opens, so a merged pull request leaves Open", async () => {
    const recorded: NonNullable<StubData["recorded"]> = {
      "run-merge": {
        pullRequests: [{ number: 5801, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/5801", title: "Sub-task checklist", state: "open" }],
      },
    };
    const task = codingTask({
      id: "i-pr",
      title: "Sub-task checklist",
      status: "failed",
      pullRequests: [5801],
      run: { sessionId: "run-merge", requestId: "q-merge", attempt: 1 },
    });
    const { client } = stubServer({
      board: { s1: [task] },
      recorded,
      refreshPullRequests: (sessionId) => {
        const run = recorded[sessionId];
        if (run?.pullRequests?.[0] !== undefined) run.pullRequests[0].state = "merged";
      },
    });
    render(
      createElement(
        TestProvider,
        { client },
        createElement(TeammatePanel, {
          sessionId: "s1",
          worker,
          openTask: undefined,
          nameOf: (id: string) => id,
          isCoding: () => true,
          onOpen: () => {},
        }),
      ),
    );
    const panel = await screen.findByRole("complementary");
    fireEvent.click(within(panel).getByRole("tab", { name: /Pull Requests/ }));
    await waitFor(() => expect(within(panel).getByRole("list", { name: "Merged or closed pull requests" })).toBeTruthy());
    const item = within(panel).getByRole("listitem");
    expect(within(item).getByText("merged")).toBeTruthy();
    expect(within(panel).queryByRole("list", { name: "Open pull requests" })).toBeNull();
  });

  it("shows the tab from what a finished task's run recorded, and reads GitHub only once the tab is opened", async () => {
    const refreshed: string[] = [];
    // A failed task waits on nothing, so the board names no pull request: only its run's record does.
    const task = codingTask({ id: "i-done", title: "Done", status: "failed", run: { sessionId: "run-done", requestId: "q-done", attempt: 1 } });
    const { client } = stubServer({
      board: { s1: [task] },
      recorded: { "run-done": { pullRequests: [{ number: 42, url: "https://github.com/o/r/pull/42", title: "Recorded", state: "open" }] } },
      refreshPullRequests: (sessionId) => {
        refreshed.push(sessionId);
      },
    });
    render(
      createElement(
        TestProvider,
        { client },
        createElement(TeammatePanel, { sessionId: "s1", worker, openTask: undefined, nameOf: (id: string) => id, isCoding: () => true, onOpen: () => {} }),
      ),
    );
    const panel = await screen.findByRole("complementary");
    // The record has been read (the tab counts its open pull request), and GitHub has not.
    await waitFor(() => expect(within(panel).getByRole("tab", { name: /^Pull Requests/ }).textContent).toMatch(/1$/));
    expect(refreshed).toEqual([]);
    fireEvent.click(within(panel).getByRole("tab", { name: /^Pull Requests/ }));
    await waitFor(() => expect(refreshed).toEqual(["run-done"]));
  });
});