// @vitest-environment happy-dom
/**
 * Where a task's popup draws is part of the request that opens it: its
 * `anchor`, decided by the opener. The panel's task cards open it docked
 * against the panel, so the list it came from stays beside it. Opened from the
 * conversation (a finished-task line, a filed task's card, the waiting card),
 * it floats centred over the conversation: docked there, it read as if it came
 * from the panel's list. The panel marks a card as the sheet's anchor (ring and
 * caret) only when the sheet is docked beside it.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { PopupView, type Popup } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const open = (popup: Popup) => {
  const server = stubServer({ board: { wks_cos: [codingTask({ id: "task_r", title: "Plan it", assignee: "researcher", status: "completed" })] } });
  render(
    <TestProvider client={server.client}>
      <PopupView popup={popup} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} coders={[]} onClose={() => {}} />
    </TestProvider>,
  );
  return screen.getByRole("dialog").closest("[data-overlay-backdrop]")!;
};

describe("a task popup's placement", () => {
  it("is centred over the conversation when its anchor is the conversation", () => {
    const backdrop = open({ kind: "task", sessionId: "wks_cos", taskId: "task_r", anchor: "conversation" });
    expect(backdrop.className).toContain("justify-center");
    expect(backdrop.className).not.toContain("justify-end");
  });

  it("control: stays docked beside the panel when its anchor is the panel", () => {
    const backdrop = open({ kind: "task", sessionId: "wks_cos", taskId: "task_r", anchor: "panel" });
    expect(backdrop.className).toContain("justify-end");
  });
});

describe("a task popup's anchor, in the app", () => {
  const LEAD = "teammates.chief-of-staff";
  const BOARD = `conversation:${LEAD}`;
  const NAME = "Coding task: Fix merge conflicts";

  /** Lead's conversation with one Cursor task waiting on you: a card for it in the conversation and under *Waiting on You*. */
  const app = () => {
    const server = stubServer({
      board: {
        [BOARD]: [
          codingTask({
            id: "t1",
            assignee: "teammates.cursor",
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
  const panelCard = async () => {
    const panel = await screen.findByRole("complementary", { name: "Lead's panel" }, { timeout: 3000 });
    return within(panel).findByRole("button", { name: (name) => name.startsWith(NAME) }, { timeout: 3000 });
  };
  const backdropOf = async () => (await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 })).closest("[data-overlay-backdrop]")!;
  const openFromConversation = async () => {
    const asked = await screen.findByRole("region", { name: "Asks you" }, { timeout: 3000 });
    fireEvent.click(within(asked).getByRole("button", { name: "Open review" }));
  };

  it("docks beside the panel when a panel card opens it, and marks that card", async () => {
    app();
    const card = await panelCard();
    fireEvent.click(card);
    expect((await backdropOf()).className).toContain("justify-end");
    expect(card.getAttribute("aria-current")).toBe("true");
  });

  it("centres over the conversation when the conversation opens it, with no panel card marked as its anchor", async () => {
    app();
    await openFromConversation();
    expect((await backdropOf()).className).toContain("justify-center");
    expect((await panelCard()).getAttribute("aria-current")).toBeNull();
    expect(document.querySelector("[data-open-mark]")).toBeNull();
  });

  it("docks, not closes, when a panel card picks the task the conversation opened", async () => {
    app();
    await openFromConversation();
    expect((await backdropOf()).className).toContain("justify-center");
    const card = await panelCard();
    fireEvent.click(card);
    await waitFor(() => expect(screen.getByRole("dialog", { name: NAME }).closest("[data-overlay-backdrop]")!.className).toContain("justify-end"));
    expect(card.getAttribute("aria-current")).toBe("true");
  });
});
