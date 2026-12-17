// @vitest-environment happy-dom
/**
 * Below a wide window the teammate's panel gives up its column, so a phone keeps its conversation (the panel's
 * 22rem alone is wider than a phone). It opens as a drawer from a button in the conversation's header, starts
 * closed, closes on Escape or a click outside with the cursor back on that button, and closes on a pick so the
 * task's sheet it opened is in sight. A wide window draws it as a column again, with no button.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { PANEL_NARROW_QUERY } from "../src/lib/panel";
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

function renderApp() {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

const panel = () => screen.queryByRole("complementary", { name: /'s panel$/ });
const opener = () => screen.queryByRole("button", { name: /^Open .+'s panel$/ });
const backdrop = () => document.querySelector<HTMLElement>("[data-panel-backdrop]");

describe("the teammate's panel on a narrow window", () => {
  it("leaves the conversation the width, and opens as a drawer from the header with the cursor in it", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(opener()).not.toBeNull());
    await screen.findByLabelText(/^Message /);
    // Closed, it takes no column: a phone opens on the conversation.
    expect(panel()).toBeNull();
    expect(screen.getByRole("main", { name: "Conversation" })).toBeTruthy();

    fireEvent.click(opener()!);
    expect(panel()).not.toBeNull();
    // The cursor goes into it, where Tab reaches its tabs and cards first.
    expect(document.activeElement?.contains(panel())).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener());

    fireEvent.click(opener()!);
    fireEvent.click(backdrop()!);
    expect(panel()).toBeNull();

    // Folding the panel inside the drawer closes the drawer: a drawer has nowhere to fold to.
    fireEvent.click(opener()!);
    fireEvent.click(within(panel()!).getByRole("button", { name: "Fold the panel" }));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it("holds the cursor while open: the page's `/` leaves it be, and Tab past its last stop comes round to its first", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(opener()).not.toBeNull());
    await screen.findByLabelText(/^Message /);
    fireEvent.click(opener()!);
    const drawer = document.querySelector<HTMLElement>("[data-panel-drawer]")!;
    await waitFor(() => expect(document.activeElement).toBe(drawer));

    // `/` puts the cursor in the composer from the page, never from under a drawer that covers it.
    fireEvent.keyDown(drawer, { key: "/" });
    // The composer takes the cursor a frame later, when it does.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(drawer.contains(document.activeElement)).toBe(true);

    const stops = [...drawer.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')].filter((el) => el.closest("[hidden]") === null);
    stops.at(-1)!.focus();
    fireEvent.keyDown(stops.at(-1)!, { key: "Tab" });
    expect(document.activeElement).toBe(stops[0]);
    fireEvent.keyDown(stops[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stops.at(-1));
    // Escape still closes it from anywhere inside.
    fireEvent.keyDown(stops.at(-1)!, { key: "Escape" });
    expect(panel()).toBeNull();
  });

  it("closes on a task picked in it, so the task's sheet is what shows, centred over the conversation", async () => {
    fakeWindow(true);
    const LEAD = "teammates.chief-of-staff";
    const BOARD = `conversation:${LEAD}`;
    const NAME = "Coding task: Fix merge conflicts";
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
    fireEvent.click(await screen.findByRole("button", { name: "Open Lead's panel" }, { timeout: 3000 }));
    fireEvent.click(await within(panel()!).findByRole("button", { name: (name) => name.startsWith(NAME) }, { timeout: 3000 }));
    expect(panel()).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: NAME }, { timeout: 3000 });
    // Nothing in a closed drawer to dock beside.
    expect(dialog.closest("[data-overlay-backdrop]")!.className).toContain("justify-center");
  });

  it("is a column again on a wide window, with no button to open it", async () => {
    const window = fakeWindow(true);
    renderApp();
    await waitFor(() => expect(opener()).not.toBeNull());
    fireEvent.click(opener()!);
    window.resize(false);
    expect(opener()).toBeNull();
    expect(panel()).not.toBeNull();
    expect(backdrop()).toBeNull();
    // Narrowing again starts it closed.
    window.resize(true);
    expect(panel()).toBeNull();
  });
});
