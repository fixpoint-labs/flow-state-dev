// @vitest-environment happy-dom
/**
 * Where a task's popup draws follows what the panel shows, not what opened
 * it: while the panel shows a card or row for the task (its tab active, its
 * section open, the card within the section's first few), the popup docks
 * beside the panel, the card marked; otherwise it floats centred over the
 * conversation. It moves as the panel changes under it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { PopupView } from "../src/components/Popups";
import { TaskAnchor, TaskAnchorsProvider } from "../src/components/task-anchors";
import { lookOf } from "../src/lib/looks";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const open = (anchored: boolean) => {
  const server = stubServer({ board: { wks_cos: [codingTask({ id: "task_r", title: "Plan it", assignee: "researcher", status: "completed" })] } });
  render(
    <TestProvider client={server.client}>
      <TaskAnchorsProvider>
        {anchored ? <TaskAnchor sessionId="wks_cos" taskId="task_r" /> : null}
        <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} harnesses={[]} onClose={() => {}} />
      </TaskAnchorsProvider>
    </TestProvider>,
  );
  return screen.getByRole("dialog").closest("[data-overlay-backdrop]")!;
};

describe("a task popup's placement", () => {
  it("is centred over the conversation when the panel shows nothing for its task", () => {
    const backdrop = open(false);
    expect(backdrop.className).toContain("justify-center");
    expect(backdrop.className).not.toContain("justify-end");
  });

  it("control: docks beside the panel while the panel shows its task", () => {
    expect(open(true).className).toContain("justify-end");
  });

  it("stays centred when the panel shows a task of the same id from another conversation", () => {
    const server = stubServer({ board: { wks_cos: [codingTask({ id: "task_r", title: "Plan it", assignee: "researcher", status: "completed" })] } });
    render(
      <TestProvider client={server.client}>
        <TaskAnchorsProvider>
          <TaskAnchor sessionId="wks_other" taskId="task_r" />
          <PopupView popup={{ kind: "task", sessionId: "wks_cos", taskId: "task_r" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} harnesses={[]} onClose={() => {}} />
        </TaskAnchorsProvider>
      </TestProvider>,
    );
    expect(screen.getByRole("dialog").closest("[data-overlay-backdrop]")!.className).toContain("justify-center");
  });
});

describe("a task popup's anchor, in the app", () => {
  const LEAD = "teammates.chief-of-staff";
  const BOARD = `conversation:${LEAD}`;
  const NAME = "Coding task: Fix merge conflicts";

  /** Lead's conversation with one Cursor task waiting on your review: a card for it in the conversation and under *Waiting on You*. */
  const app = () => {
    const server = stubServer({
      board: {
        [BOARD]: [
          codingTask({
            id: "t1",
            assignee: "teammates.coder",
            harness: "cursor",
            title: "Fix merge conflicts",
            status: "in_progress",
            run: { sessionId: "run-1", requestId: "q1", attempt: 1 },
            asks: [hold("review", "Asked: fix merge conflicts\n\n1 commit on teammates/t1--merge")],
          }),
        ],
      },
    });
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
        <App />
      </TestProvider>,
    );
  };
  const panel = () => screen.findByRole("complementary", { name: "Lead's panel" }, { timeout: 3000 });
  const panelCard = async () => within(await panel()).findByRole("button", { name: (name) => name.startsWith(NAME) }, { timeout: 3000 });
  const placement = () => screen.getByRole("dialog", { name: NAME }).closest("[data-overlay-backdrop]")!.className;
  const openFromConversation = async () => {
    const asked = await screen.findByRole("region", { name: "Asks you" }, { timeout: 3000 });
    fireEvent.click(within(asked).getByRole("button", { name: /^Open review/ }));
    await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 });
  };
  const waitingToggle = async () => within(await panel()).findByRole("button", { name: /^Waiting on You/ }, { timeout: 3000 });
  const tab = async (name: RegExp) => within(await panel()).findByRole("tab", { name }, { timeout: 3000 });

  it("docks beside the panel when the conversation opens it while its card shows in the panel, and marks that card", async () => {
    app();
    const card = await panelCard();
    await openFromConversation();
    await waitFor(() => expect(placement()).toContain("justify-end"));
    expect(card.getAttribute("aria-current")).toBe("true");
  });

  it("centres over the conversation when its card is in a collapsed section", async () => {
    app();
    await panelCard();
    fireEvent.click(await waitingToggle());
    await waitFor(() => expect(document.querySelector("aside [data-section=waiting] [data-task]")).toBeNull());
    await openFromConversation();
    expect(placement()).toContain("justify-center");
    expect(document.querySelector("[data-open-mark]")).toBeNull();
  });

  it("re-centres when another tab takes the panel while it is open, and docks again when the card is back", async () => {
    app();
    fireEvent.click(await panelCard());
    await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 });
    await waitFor(() => expect(placement()).toContain("justify-end"));
    await act(async () => fireEvent.click(await tab(/^Routines/)));
    await waitFor(() => expect(placement()).toContain("justify-center"));
    await act(async () => fireEvent.click(await tab(/^Tasks/)));
    await waitFor(() => expect(placement()).toContain("justify-end"));
  });

  it("closes when its own docked card is picked again", async () => {
    app();
    const card = await panelCard();
    fireEvent.click(card);
    await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 });
    fireEvent.click(card);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: NAME })).toBeNull());
  });
});
