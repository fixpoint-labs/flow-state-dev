// @vitest-environment happy-dom
/**
 * A coding task whose work is a pull request (its run's own, or the one
 * **Open a PR** opened) stays open until the pull request merges or closes
 * (harness-manager's `awaitPullRequests`). The popup must say so, *PR open ·
 * #7* with the link, and say how to wake it, or the task reads as a run still
 * working while it only waits on a merge. The coding board view reads the
 * wait off the row (`pullRequests`, by number), never as a hold on you.
 * And it must say whether anything checks the pull request and when it last
 * did, or a stuck task reads the same as a slow review.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PopupView, PULL_REQUEST_HINT } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { codingTask, stubServer, TestProvider } from "./stub-server";

afterEach(cleanup);

const URL_7 = "https://github.com/acme/app/pull/7";

/** A coding row waiting on pull request 7, as the coding board view answers it: running, nothing asked of you. */
const waitingRow = codingTask({ id: "t-7", status: "waiting", assignee: "coder.cursor", harness: "cursor", title: "Add a welcome line", run: { sessionId: "run-7", requestId: "r-1", attempt: 1 }, pullRequests: [7] });

function drawPopup(task = waitingRow, routines?: unknown[], pullRequests: { number: number; url: string; title: string | null; repository?: string }[] = [{ number: 7, url: URL_7, title: "Add a welcome line" }]) {
  const { client } = stubServer({ board: { s1: [task] }, recorded: { "run-7": { pullRequests } }, ...(routines === undefined ? {} : { routines }) });
  render(
    <TestProvider client={client}>
      <PopupView popup={{ kind: "task", sessionId: "s1", taskId: task.id }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} harnesses={[]} onClose={() => {}} />
    </TestProvider>,
  );
  return screen.findByRole("dialog");
}

describe("a coding task waiting on its pull request", () => {
  it("shows PR open · #7, linked from the run session's record, and how to wake it, and never as waiting on you", async () => {
    const popup = await drawPopup();
    // The header says it: PR open in the status, and #7 in the line under the title, linked once the run session's record is read.
    await waitFor(() => expect(within(popup).getByRole("link", { name: "#7" }).getAttribute("href")).toBe(URL_7));
    expect(popup.querySelector("[data-overlay-status]")?.textContent).toBe("PR open");
    expect(popup.querySelector("[data-run-meta] [data-meta-pull-request]")?.textContent).toBe("#7");
    // How to wake it: the compose at the foot asks.
    expect(within(popup).getByLabelText("Steer this task").getAttribute("placeholder")).toBe(PULL_REQUEST_HINT);
    expect(within(popup).queryByRole("region", { name: "Waiting on you" })).toBeNull();
    expect(popup.textContent).toContain("PR open");
  });

  it("says when the pull request was last checked and how often, from the task's own follow", async () => {
    const follow = {
      id: "event:s-7",
      name: "github:acme/app#7",
      worker: "coder.cursor",
      paused: false,
      trigger: { event: { provider: "github", thread: "github:acme/app#7", screens: [], interest: "" } },
      follow: { taskId: "t-7", poll: { everyMinutes: 5, checkedAt: new Date(Date.now() - 3 * 60_000).toISOString() } },
    };
    const popup = await drawPopup(waitingRow, [follow, { ...follow, id: "event:other", follow: { taskId: "t-9", poll: null } }]);
    await waitFor(() => expect(popup.querySelector("[data-pull-request-check]")?.textContent).toBe("Checked 3 min ago · every 5 min"));
  });

  it("says nothing checks it when no follow is the task's", async () => {
    const popup = await drawPopup(waitingRow, []);
    await waitFor(() => expect(popup.querySelector("[data-pull-request-check]")?.textContent).toBe("Not checked automatically: send a message to check now"));
  });

  // A run's tools say where a pull request is, and an agent can steer what they return.
  it("names a pull request whose link isn't a github.com one as plain text", async () => {
    const popup = await drawPopup(waitingRow, undefined, [{ number: 7, url: "https://evil.example/acme/app/pull/7", title: "Add a welcome line" }]);
    await waitFor(() => expect(popup.querySelector("[data-meta-pull-request]")?.textContent).toBe("#7"));
    expect(within(popup).queryByRole("link", { name: "#7" })).toBeNull();
  });

  // The row names what it waits on by number alone, and a number is only unique in its repository.
  it("links two repositories' pull requests with one number each to its own", async () => {
    const other = "https://github.com/acme/lib/pull/7";
    const popup = await drawPopup({ ...waitingRow, pullRequests: [7, 7] }, undefined, [
      { number: 7, url: URL_7, title: "Add a welcome line", repository: "acme/app" },
      { number: 7, url: other, title: "Export the line", repository: "acme/lib" },
    ]);
    const links = await waitFor(() => within(popup).getAllByRole("link", { name: "#7" }));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([URL_7, other]);
  });

  it("shows none once the row settled", async () => {
    const popup = await drawPopup({ ...waitingRow, status: "done", pullRequests: [] });
    await waitFor(() => expect(popup.textContent).toContain("finished without writing a result"));
    expect(popup.querySelector("[data-overlay-status]")?.textContent).not.toBe("PR open");
    expect(popup.querySelector("[data-meta-pull-request]")).toBeNull();
  });
});
