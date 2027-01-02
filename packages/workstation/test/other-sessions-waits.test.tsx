// @vitest-environment happy-dom
/**
 * What the lead's tasks wait on you for in its other sessions reaches its main conversation. A group chat the
 * lead works in files tasks on a board of its own, in a session no list shows, so an approval there waited for
 * most of a day with nothing in the main conversation to say so.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const MAIN = `conversation:${LEAD}`;
const GROUP = "wks_group";
/** Where an approval of `t-group`'s run is answered. */
const ANSWER = "/api/flows/agent/requests/t-group/answer";
/** A task its worker's run stopped in, to have a change approved. */
const waitingTask = (id: string, prompt: string) =>
  codingTask({
    id,
    assignee: "linear.assistant",
    harness: null,
    title: id,
    status: "in_progress",
    run: { sessionId: `run-${id}`, requestId: id, attempt: 1 },
    asks: [{ ...hold("approval", prompt, { id: `hold-${id}` }), source: { kind: "suspension", flowId: "agent", sessionId: `run-${id}`, requestId: id, suspensionId: `stop-${id}` } }],
  });

/** Lead's conversation open at `session`, with `other` on the board of a group chat `owner` works in and `main` on its own. */
function openLead({ other = [waitingTask("t-group", "Mark the issue done?")], main = [] as ReturnType<typeof waitingTask>[], owner = LEAD } = {}) {
  const server = stubServer({
    board: { [MAIN]: main, [GROUP]: other },
    owners: { [MAIN]: LEAD, [GROUP]: owner },
    answer: (posted) => {
      if (posted.path === ANSWER) server.board[GROUP] = server.board[GROUP]!.slice(1);
      return { ok: true };
    },
  });
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${MAIN}`);
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <App />
    </TestProvider>,
  );
  return server;
}

const elsewhere = () => screen.findByRole("region", { name: "Waiting on you in other sessions" }, { timeout: 3000 });
const cards = () => within(screen.getByRole("main", { name: "Conversation" })).queryAllByRole("region", { name: "Asks you" });
const leadNeeds = () => [...document.querySelectorAll("[data-worker] [data-status]")].map((line) => line.textContent).find((text) => text?.startsWith("Needs you"));

describe("a task waiting in another of the lead's sessions", () => {
  it("is answered from the main conversation, by one card, which goes once the board has the answer", async () => {
    const server = openLead();
    const shown = await elsewhere();
    const asked = await within(shown).findByRole("region", { name: "Asks you" });
    expect(asked.textContent).toContain("Mark the issue done?");
    expect(cards()).toHaveLength(1);
    // The sidebar counts it too: the conversation it points to is where it is answered.
    await waitFor(() => expect(leadNeeds()).toBe("Needs you · 1"));
    await act(async () => fireEvent.click(within(asked).getByRole("button", { name: "Approve" })));
    const sent = server.posts.filter((p) => p.path === ANSWER);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({ suspensionId: "stop-t-group" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Waiting on you in other sessions" })).toBeNull());
    await waitFor(() => expect(leadNeeds()).toBeUndefined());
  });

  it("draws the conversation's own waits once, never again among the others", async () => {
    openLead({ main: [waitingTask("t-main", "Start it here?")] });
    const shown = await elsewhere();
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(shown.textContent).toContain("Mark the issue done?");
    expect(shown.textContent).not.toContain("Start it here?");
  });

  it("leaves another worker's tasks to that worker", async () => {
    openLead({ owner: "teammates.researcher", main: [waitingTask("t-main", "Start it here?")] });
    await waitFor(() => expect(cards()).toHaveLength(1), { timeout: 3000 });
    expect(screen.queryByRole("region", { name: "Waiting on you in other sessions" })).toBeNull();
  });
});
