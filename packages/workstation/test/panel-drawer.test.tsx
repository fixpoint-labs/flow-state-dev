// @vitest-environment happy-dom
/**
 * Below a wide window the teammate's panel gives up its column, so a phone keeps its conversation (the panel alone
 * is wider than a phone). As the left side does, its rail stays and the panel starts folded; a tab on the rail opens
 * it over the conversation. Escape, a click outside or the open tab folds it again with the cursor on that tab, and a
 * pick in it folds it so the task's sheet it opened is in sight. The rail's fold is the one fold: a narrow window's
 * fold isn't kept, and a wide window is a column again with what this viewer chose there.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { PANEL_NARROW_QUERY } from "../src/lib/rail";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider } from "./stub-server";

/** A window whose width the test sets: `matchMedia` answers the panel's query and tells it when the answer changes. */
function fakeWindow(narrow: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return narrow;
    },
    media: PANEL_NARROW_QUERY,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  window.matchMedia = ((media: string) => (media === PANEL_NARROW_QUERY ? query : { matches: false, media, addEventListener() {}, removeEventListener() {} })) as never;
  return {
    resize: (to: boolean) =>
      act(() => {
        narrow = to;
        for (const listener of listeners) listener();
      }),
  };
}

const original = window.matchMedia;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = original;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const NAME = "Coding task: Fix merge conflicts";

/** Lead's conversation, with one task on its board: the panel has a Tasks tab beside Routines, so its rail always shows. */
function renderApp() {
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
          asks: [hold("review", "Asked: fix merge conflicts\n\n1 commit on workstation/t1--merge")],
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
}

const aside = () => screen.getByRole("complementary", { name: /'s panel$/ });
const folded = () => aside().hasAttribute("data-folded");
/** The panel over the conversation, while it is open on a narrow window. */
const over = () => document.querySelector<HTMLElement>("[data-panel-drawer]");
const tab = (name: string) => within(screen.getByRole("tablist", { name: "Panel" })).getByRole("tab", { name: new RegExp(`^${name}`) });
const backdrop = () => document.querySelector<HTMLElement>("[data-panel-backdrop]");

describe("the teammate's panel on a narrow window", () => {
  it("starts folded to its rail, opens over the conversation from a rail tab, and folds back to that tab", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(tab("Tasks")).toBeTruthy(), { timeout: 3000 });
    // Folded, only its rail holds a column: a phone opens on the conversation, and the header has no second button.
    expect(folded()).toBe(true);
    expect(over()).toBeNull();
    expect(screen.queryByRole("button", { name: /^Open .+'s panel$/ })).toBeNull();

    fireEvent.click(tab("Tasks"));
    expect(folded()).toBe(false);
    expect(over()?.contains(aside())).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(over()));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(folded()).toBe(true);
    expect(over()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(tab("Tasks")));

    fireEvent.click(tab("Tasks"));
    fireEvent.click(backdrop()!);
    expect(folded()).toBe(true);

  });

  it("folds from its open tab with the cursor on that tab, though a click needn't focus it (Safari's doesn't)", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(tab("Tasks")).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(tab("Tasks"));
    await waitFor(() => expect(document.activeElement).toBe(over()));
    // The cursor is in the panel's body, which folds away; this test's click, like Safari's, leaves it there.
    const card = within(document.getElementById("panel-tabpanel")!).getAllByRole("button")[0]!;
    card.focus();
    fireEvent.click(tab("Tasks"));
    expect(folded()).toBe(true);
    expect(over()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(tab("Tasks")));
  });

  it("holds the cursor while open: the page's `/` leaves it be, and Tab past its last stop comes round to its first", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(tab("Tasks")).toBeTruthy(), { timeout: 3000 });
    expect(folded()).toBe(true);
    fireEvent.click(tab("Tasks"));
    const place = over()!;
    await waitFor(() => expect(document.activeElement).toBe(place));

    // `/` puts the cursor in the composer from the page, never from under a panel that covers it.
    fireEvent.keyDown(place, { key: "/" });
    // The composer takes the cursor a frame later, when it does.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(place.contains(document.activeElement)).toBe(true);

    const stops = [...place.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')].filter((el) => el.closest("[hidden]") === null);
    stops.at(-1)!.focus();
    fireEvent.keyDown(stops.at(-1)!, { key: "Tab" });
    expect(document.activeElement).toBe(stops[0]);
    fireEvent.keyDown(stops[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stops.at(-1));
    // Escape still folds it from anywhere inside: on a rail tab, the first one closes the tab's hover card, as it would any card on top.
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.keyDown(stops.at(-1)!, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(folded()).toBe(false);
    fireEvent.keyDown(stops.at(-1)!, { key: "Escape" });
    expect(folded()).toBe(true);
  });

  it("folds on a task picked in it, so the task's sheet is what shows, centred over the conversation", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(tab("Tasks")).toBeTruthy(), { timeout: 3000 });
    expect(folded()).toBe(true);
    fireEvent.click(tab("Tasks"));
    fireEvent.click(await within(aside()).findByRole("button", { name: (name) => name.startsWith(NAME) }, { timeout: 3000 }));
    expect(folded()).toBe(true);
    const dialog = await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 });
    // Nothing in a folded panel to dock beside.
    expect(dialog.closest("[data-overlay-backdrop]")!.className).toContain("justify-center");
  });

  it("is a column again on a wide window, as this viewer left it there; a narrow window's choice isn't kept", async () => {
    const window = fakeWindow(true);
    renderApp();
    await waitFor(() => expect(tab("Tasks")).toBeTruthy(), { timeout: 3000 });
    expect(folded()).toBe(true);
    fireEvent.click(tab("Tasks"));
    window.resize(false);
    // Open, as a wide window starts: beside the conversation, nothing over it.
    expect(folded()).toBe(false);
    expect(over()).toBeNull();
    expect(backdrop()).toBeNull();
    // Narrowing again folds it.
    window.resize(true);
    expect(folded()).toBe(true);
    // A fold on the wide window is remembered there, across a narrow spell.
    window.resize(false);
    fireEvent.click(tab("Tasks"));
    expect(folded()).toBe(true);
    window.resize(true);
    fireEvent.click(tab("Tasks"));
    expect(folded()).toBe(false);
    window.resize(false);
    expect(folded()).toBe(true);
  });
});
