// @vitest-environment happy-dom
/**
 * A screen is never half drawn. What was shown before shows again at once, while it is read anew
 * behind it, and the first time there is one shape for the whole of it, never its empty state or some
 * of its parts. Here the page's three places that showed halves: the app's own first load, a task's
 * popup, and the conversation with its review lines.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { PopupView } from "../src/components/Popups";
import { workerMessagesViewRef } from "@flow-state-dev/workforce/browser";
import { historyRead, workRead } from "../src/lib/task-rounds";
import { lookOf } from "../src/lib/looks";
import { setUiFills } from "./ui-fills";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider, POPUP_READ } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const TITLE = "Remove the inspector placeholder";

/** A gate each read waits at while it is shut. */
function gate() {
  let waiting: (() => void)[] = [];
  let shut = false;
  return {
    wait: () => (shut ? new Promise<void>((resolve) => waiting.push(resolve)) : Promise.resolve()),
    shut: () => void (shut = true),
    open: () => {
      shut = false;
      for (const go of waiting.splice(0)) go();
    },
  };
}

/** Lead's conversation with one coding task that waits for your review. */
function page(address = `/?worker=${LEAD}&session=${BOARD}`) {
  const detail = gate();
  const run = gate();
  const talk = gate();
  const team = gate();
  const data = { branch: "workstation/t1", commits: 1, subjects: ["Remove it"], checks: null, lands: [], landFailed: null, answer: "Removed the placeholder." };
  const server = stubServer({
    board: {
      [BOARD]: [codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: TITLE, status: "running", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, asks: [hold("review", "The raw prompt.", { id: "stop-1" })] })],
    },
    items: {
      "run-1": [{ id: "item-stop-1", type: "suspension", suspensionId: "stop-1", kind: "review", status: "pending", requestId: "q1", itemIndex: 1, ts: 2, data }],
    },
    detailWait: detail.wait,
    historyWait: (sessionId) => (sessionId === "run-1" ? run.wait() : Promise.resolve()),
  });
  // The conversation itself is the scripted server's.
  const scripted = scriptedServer({ speed: 0.05 });
  const sessions = scripted.client.sessions as { state: (...args: unknown[]) => Promise<unknown> };
  const readState = sessions.state;
  sessions.state = async (...args) => {
    if (args[0] === BOARD) await talk.wait();
    return readState(...args);
  };
  const readView = scripted.client.view;
  scripted.client.view = (async (ref: { view: string }, ...rest: unknown[]) => {
    if (ref.view === "roster") await team.wait();
    return (readView as (...args: unknown[]) => unknown)(ref, ...rest);
  }) as typeof readView;
  window.history.replaceState(null, "", address);
  const draw = () =>
    render(
      <TestProvider server={scripted} client={server.client}>
        <App />
      </TestProvider>,
    );
  return { server, detail, run, talk, team, draw };
}

const card = () => document.querySelector<HTMLElement>("[data-hold-ask]");
const reviewRead = () => waitFor(() => expect(card()?.querySelector("[data-review-loading]")).toBeNull(), POPUP_READ);
const openTask = () => fireEvent.click(within(card()!).getByRole("button", { name: /^Open/, hidden: true }));

describe("the app's first load", () => {
  it("shows the shape of the team and of the conversation until the team is read", async () => {
    const { team, draw } = page();
    team.shut();
    draw();
    expect(await screen.findByRole("status", { name: "Loading the team" }, POPUP_READ)).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("status", { name: "Loading the conversation" })).toBeTruthy();
    team.open();
    await waitFor(() => expect(document.querySelector('[data-worker="Lead"]')).not.toBeNull(), POPUP_READ);
    expect(screen.queryByRole("status", { name: "Loading the team" })).toBeNull();
  });
});

describe("a plugin's page named by the address", () => {
  afterEach(() => setUiFills());

  it("opens while the team is still being read, and stays as it is once the team is in", async () => {
    setUiFills([{ slot: "pages", key: "notes", title: "Notes", component: ({ item }: { item?: string }) => <input aria-label={`Note ${item}`} /> }]);
    const { team, draw } = page("/?page=notes&item=first");
    team.shut();
    draw();
    const note = (await screen.findByRole("textbox", { name: "Note first" }, POPUP_READ)) as HTMLInputElement;
    expect(screen.queryByRole("status", { name: "Loading the conversation" })).toBeNull();
    fireEvent.change(note, { target: { value: "typed early" } });
    team.open();
    await waitFor(() => expect(document.querySelector('[data-worker="Lead"]')).not.toBeNull(), POPUP_READ);
    // The same field, not one drawn afresh: what was typed is still there.
    expect((screen.getByRole("textbox", { name: "Note first" }) as HTMLInputElement).value).toBe("typed early");
  });
});

describe("a conversation", () => {
  it("says nothing of itself until its history is read: no first words and no card on its own", async () => {
    const { talk, draw } = page();
    talk.shut();
    draw();
    await waitFor(() => expect(screen.queryByRole("status", { name: "Loading the team" })).toBeNull(), POPUP_READ);
    // The board's read has landed: the panel lists the task, and the conversation still holds its card back.
    await screen.findAllByText(new RegExp(TITLE), {}, POPUP_READ);
    expect(screen.getByRole("status", { name: "Loading the conversation" })).toBeTruthy();
    expect(screen.queryByTestId("conversation-empty")).toBeNull();
    expect(card()).toBeNull();
    talk.open();
    await waitFor(() => expect(card()).not.toBeNull(), POPUP_READ);
    expect(screen.queryByRole("status", { name: "Loading the conversation" })).toBeNull();
  }, 20_000);

  it("comes back with its review lines whole, and reads a review it has no second time", async () => {
    const { server, run, draw } = page();
    draw();
    await waitFor(() => expect(card()).not.toBeNull(), POPUP_READ);
    await reviewRead();
    const reads = () => server.historyReads.filter((read) => read.sessionId === "run-1").length;
    const before = reads();
    run.shut();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(card()).toBeNull();
    fireEvent.click(document.querySelector('[data-list-panel] [data-worker="Lead"]')!);
    await waitFor(() => expect(card()).not.toBeNull(), POPUP_READ);
    expect(card()!.querySelector("[data-review-loading]")).toBeNull();
    expect(reads()).toBe(before);
  }, 20_000);
});

describe("a task's popup", () => {
  it("names the task at once, with one shape for the rest, and opened again it is whole from the start", async () => {
    const { detail, run, draw } = page();
    draw();
    await waitFor(() => expect(card()).not.toBeNull(), POPUP_READ);
    await reviewRead();
    detail.shut();
    run.shut();
    openTask();
    const first = await screen.findByRole("dialog", {}, POPUP_READ);
    expect(first.textContent).toContain(TITLE);
    expect(within(first).getByTestId("review-skeleton")).toBeTruthy();
    expect(first.querySelector("[data-review-body]")).toBeNull();
    // The task's own read alone draws no part of the body.
    await act(async () => detail.open());
    expect(within(first).getByTestId("review-skeleton")).toBeTruthy();
    run.open();
    await waitFor(() => expect(first.querySelector("[data-review-body]")).not.toBeNull(), POPUP_READ);

    fireEvent.keyDown(first, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), POPUP_READ);
    detail.shut();
    run.shut();
    openTask();
    const again = await screen.findByRole("dialog", {}, POPUP_READ);
    expect(within(again).queryByTestId("review-skeleton")).toBeNull();
    expect(again.querySelector("[data-review-body]")).not.toBeNull();
  }, 30_000);
});

describe("a message's popup", () => {
  it("doesn't say the message is unread before it has looked", async () => {
    const scripted = scriptedServer({ speed: 0.05 });
    const messages = gate();
    const readView = scripted.client.view as (...args: unknown[]) => Promise<unknown>;
    scripted.client.view = (async (ref: { view: string }, ...rest: unknown[]) => {
      if (ref.view === workerMessagesViewRef().view) await messages.wait();
      return readView(ref, ...rest);
    }) as typeof scripted.client.view;
    messages.shut();
    const open = () => render(
      <TestProvider server={scripted}>
        <PopupView popup={{ kind: "message", from: LEAD, to: "writer", messageId: "m1", text: "Draft the intro." }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => undefined} />
      </TestProvider>,
    );
    const shown = open();
    const popup = await screen.findByRole("dialog", {}, POPUP_READ);
    expect(popup.textContent).toContain("Draft the intro.");
    expect(popup.textContent).not.toContain("hasn't read it yet");
    messages.open();
    await waitFor(() => expect(popup.textContent).toContain("writer hasn't read it yet."), POPUP_READ);

    // Opened again, what was read before can't say so either: it may have been read since.
    shown.unmount();
    messages.shut();
    open();
    const again = await screen.findByRole("dialog", {}, POPUP_READ);
    expect(again.textContent).toContain("Draft the intro.");
    expect(again.textContent).not.toContain("hasn't read it yet");
    messages.open();
    await waitFor(() => expect(again.textContent).toContain("writer hasn't read it yet."), POPUP_READ);
  });
});

describe("a run's history", () => {
  const feed = (fields: object) => ({ items: [{}], state: "live", kept: false, error: null, ...fields });

  it("is read only by this screen's own read: what was kept can be drawn, and says nothing is missing from it", () => {
    expect(historyRead(feed({ kept: true }))).toBe(false);
    expect(historyRead(feed({}))).toBe(true);
    expect(historyRead(feed({ kept: true, state: "stopped" }))).toBe(true);
    const waits = codingTask({ id: "t1", assignee: "a", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, asks: [hold("review", "", { id: "stop-2" })] });
    const kept = (reviewStop: string) => workRead(feed({ kept: true }), { lines: [{}], reviewStop }, waits).loaded;
    expect([kept("of an earlier round"), kept(waits.asks[0]!.id)]).toEqual([false, true]);
  });
});
