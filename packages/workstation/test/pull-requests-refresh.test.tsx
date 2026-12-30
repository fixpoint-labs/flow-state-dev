// @vitest-environment happy-dom
/**
 * A pull request merged or closed while its close never reached its run
 * session read *open* in the panel for good: the record changes only when the
 * follow's close is delivered, and nothing read a recorded-open pull request
 * again. So the page asks the server to read every still-open one again from
 * GitHub once as it starts, and the *Pull requests* tab has *Refresh* to ask
 * again; the board view hears what the pass writes, so the list moves by itself.
 *
 * Red before this: no send of `refreshPullRequests` at start, no *Refresh*, and
 * a pull request merged on GitHub stayed under *Open*.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { rosterEntry, scriptedServer, ScriptedProvider } from "./scripted-server";
import { codingTask, lookById, POPUP_READ, Refused, stubServer, TestProvider, type Posted, type StubData } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const REFRESH = "/actions/refreshPullRequests";
const isRefresh = (posted: Posted) => posted.path.startsWith("/api/flows/harnesses/") && posted.path.endsWith(REFRESH);

const done = (id: string, sessionId: string): CodingBoardTask =>
  codingTask({ id, assignee: "teammates.coder", harness: "claude-code", title: `Task ${id}`, status: "done", run: { sessionId, requestId: `q-${id}`, attempt: 1 } });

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

describe("the Pull requests tab's Refresh", () => {
  it("asks the server to read the open ones again, and moves one GitHub says merged under Merged or closed", async () => {
    const entry = { number: 6524, url: "https://github.com/o/r/pull/6524", title: "Clarify plugin directories", state: "open" };
    // The server's pass: GitHub says it merged, and the pass writes that to the record the board reads.
    const server = renderPanel({ board: { s1: [done("t-a", "run-a")] }, recorded: { "run-a": { pullRequests: [entry] } }, answer: (posted) => {
      if (isRefresh(posted)) entry.state = "merged";
      return { read: 1, unreadable: 0 };
    } });
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    const before = server.posts.filter(isRefresh).length;

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(server.posts.filter(isRefresh).length).toBe(before + 1), POPUP_READ);
    // In a run of its own, never a conversation's session.
    expect(server.posts.filter(isRefresh).at(-1)!.path).not.toContain("/s1/");
    await waitFor(() => expect(screen.queryByRole("list", { name: "Open pull requests" })).toBeNull(), POPUP_READ);
    fireEvent.click(screen.getByRole("button", { name: /^Merged or closed/ }));
    const ended = screen.getByRole("list", { name: "Merged or closed pull requests" });
    expect(within(ended).getByRole("listitem").querySelector("[data-pr-state]")?.textContent).toBe("merged");
  });

  it("says the refresh failed, and keeps the list as it was", async () => {
    renderPanel({ board: { s1: [done("t-a", "run-a")] }, recorded: { "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Fix", state: "open" }] } }, answer: (posted) => {
      if (isRefresh(posted)) throw new Refused(500, "gh is not signed in");
      return undefined;
    } });
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect((await screen.findByRole("alert", {}, POPUP_READ)).textContent).toMatch(/^Couldn't refresh: /);
    expect(within(screen.getByRole("list", { name: "Open pull requests" })).getByRole("link", { name: /#7 Fix/ })).toBeTruthy();
  });

  // Another open tab's refresh, or the page's own start-up one: nothing went wrong.
  it("shows nothing when a refresh is already running", async () => {
    const server = renderPanel({ board: { s1: [done("t-a", "run-a")] }, recorded: { "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Fix", state: "open" }] } }, answer: (posted) => {
      if (isRefresh(posted)) throw new Refused(409, "Another refresh is running.");
      return undefined;
    } });
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    const before = server.posts.filter(isRefresh).length;

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(server.posts.filter(isRefresh).length).toBe(before + 1), POPUP_READ);
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(false), POPUP_READ);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the page starting", () => {
  it("asks the server to read every still-open pull request again, once, however often the screens draw", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    const { unmount } = render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead", undefined, { timeout: 3_000 });

    expect(lab.pullRequestRefreshes).toHaveLength(1);
    // A run of its own, not any teammate's conversation.
    expect(lab.pullRequestRefreshes[0]).not.toBe(lab.conversationOf("teammates.chief-of-staff"));

    // The same page drawing its app again sends no second one.
    unmount();
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead", undefined, { timeout: 3_000 });
    expect(lab.pullRequestRefreshes).toHaveLength(1);
  });
});
