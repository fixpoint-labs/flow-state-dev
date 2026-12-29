// @vitest-environment happy-dom
/**
 * A pull request merged or closed after its coding task ended reads as it is
 * now. The run session's follow hears the merge (on the routines' poll, or the
 * webhook) and writes it to the session's record; the coding board carries
 * that record on the task and its read hears the write, so the panel's
 * *PRs* tab moves it under *Merged or closed* with its real title, without a
 * task's status changing.
 *
 * Red before this: the tab read the record only when a task's status changed,
 * so a failed task's pull request stayed under *Open*, untitled. And the tab
 * reads no run session's record itself: a read per run session, repeated while
 * a pull request stayed open, used up the browser's connections.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { rosterEntry } from "./scripted-server";
import { codingTask, POPUP_READ, stubServer, TestProvider, type StubData, lookById } from "./stub-server";
import { TeammatePanel } from "../src/components/TeammatePanel";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const failed = (id: string, sessionId: string): CodingBoardTask =>
  codingTask({ id, assignee: "teammates.cursor", harness: "cursor", title: `Task ${id}`, status: "failed", run: { sessionId, requestId: `q-${id}`, attempt: 1 } });

function renderPanel(data: StubData) {
  const server = stubServer(data);
  render(
    <TestProvider client={server.client}>
      <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
    </TestProvider>,
  );
  return server;
}

const top = (name: string) => within(screen.getByRole("tablist", { name: "Panel" })).getByRole("tab", { name: new RegExp(`^${name}`) });

describe("a recorded pull request its follow heard merge", () => {
  it("moves under merged with its real title once the record says so, though its task's status never changed", async () => {
    // Recorded from a bare link while the task ran: open, no title.
    const recorded: NonNullable<StubData["recorded"]> = {
      "run-a": { pullRequests: [{ number: 5801, url: "https://github.com/o/r/pull/5801", title: null, state: "open" }] },
    };
    renderPanel({ board: { s1: [failed("t-a", "run-a")] }, recorded });
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);

    // The follow hears the merge and writes it, with the title GitHub names.
    Object.assign(recorded["run-a"]!.pullRequests![0]!, { state: "merged", title: "Sub-task checklist" });

    // Merged or closed is folded at first.
    fireEvent.click(await screen.findByRole("button", { name: /^Merged or closed/ }, POPUP_READ));
    const closed = await screen.findByRole("list", { name: "Merged or closed pull requests" }, POPUP_READ);
    const item = within(closed).getByRole("listitem");
    expect(item.querySelector("[data-pr-state]")?.textContent).toBe("merged");
    expect(within(item).getByRole("link", { name: /#5801 Sub-task checklist/ })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Open pull requests" })).toBeNull();
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 0/), POPUP_READ);
  });

  it("keeps an open pull request through board reads that fail, and shows its merge once one answers", async () => {
    const entry = { number: 7, url: "https://github.com/o/r/pull/7", title: "Fix the poll", state: "open" };
    const data: StubData = { board: { s1: [failed("t-a", "run-a")] }, recorded: { "run-a": { pullRequests: [entry] } } };
    const server = renderPanel(data);
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);

    // The board can't be read for a while: the pull request stays listed, open.
    data.boardFails = true;
    const reads = server.boardReads.length;
    await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(reads + 2), POPUP_READ);
    expect(within(screen.getByRole("list", { name: "Open pull requests" })).getByRole("link", { name: /#7 Fix the poll/ })).toBeTruthy();

    // Its follow wrote the merge meanwhile; the next read that answers says so.
    entry.state = "merged";
    data.boardFails = false;
    fireEvent.click(await screen.findByRole("button", { name: /^Merged or closed/ }, POPUP_READ));
    const closed = await screen.findByRole("list", { name: "Merged or closed pull requests" }, POPUP_READ);
    expect(within(closed).getByRole("link", { name: /#7 Fix the poll/ })).toBeTruthy();
  });

  it("reads no run session's record itself, however long a pull request stays open", async () => {
    const server = renderPanel({ board: { s1: [failed("t-a", "run-a"), failed("t-b", "run-b")] }, recorded: { "run-a": { pullRequests: [{ number: 5, url: "https://github.com/o/r/pull/5", title: "Bump", state: "open" }] } } });
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 1/), POPUP_READ);
    const reads = server.boardReads.length;
    await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(reads + 4), POPUP_READ);
    expect(server.recordReads).toEqual([]);
  });
});
