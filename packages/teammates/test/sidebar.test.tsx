// @vitest-environment happy-dom
/**
 * The left side is a list panel, and a rail beside it once there is more
 * than the default sidebar to show: a teammate pinned from its header, or a
 * folded or narrow panel to open again. The panel folds: its toggle does it,
 * a narrow window does it on its own, and a wide window opens it again unless
 * the viewer folded it there. The rail carries the pins and the dots that
 * say one waits on you, and every row stays mounted, so the tab's title
 * keeps counting. Opened on a narrow window, the panel lies over the conversation
 * and closes once a teammate is picked.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { AttentionBadges } from "../src/components/WorkersList";
import { NARROW_QUERY } from "../src/lib/sidebar";
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";

/** A window whose width the test sets: `matchMedia` answers the sidebar's one query and tells it when the answer changes. */
function fakeWindow(narrow: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return narrow;
    },
    media: NARROW_QUERY,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  window.matchMedia = ((media: string) => (media === NARROW_QUERY ? query : { matches: false, media, addEventListener() {}, removeEventListener() {} })) as never;
  return {
    resize: (to: boolean) =>
      act(() => {
        narrow = to;
        for (const listener of listeners) listener();
      }),
  };
}

const original = window.matchMedia;
beforeEach(() => window.localStorage.clear());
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

/** The list panel, found while folded too, when a screen reader has it as nameless. */
const sidebar = () => document.querySelector<HTMLElement>('nav[aria-label="Workers"]')!;
const rail = () => screen.getByRole("navigation", { name: "Rail" });
const noRail = () => screen.queryByRole("navigation", { name: "Rail" }) === null;
/** The fold: at the rail's foot, or in the panel's header while there is no rail. */
const fold = () => screen.getByRole("button", { name: /^(Open|Collapse) sidebar$/ });
/** Folded, as the toggle tells a screen reader: it is expanded only while the list panel is open. */
const collapsed = () => fold().getAttribute("aria-expanded") === "false";
const toggle = () => fireEvent.click(fold());
const teammates = () => [...sidebar().querySelectorAll<HTMLElement>("[data-worker]")];
const teammate = (name: string) => sidebar().querySelector<HTMLElement>(`[data-worker="${name}"]`)!;
const pins = () => [...rail().querySelectorAll<HTMLElement>("[data-rail-pin]")].map((pin) => pin.dataset.railPin);
const pin = (name: string) => rail().querySelector<HTMLElement>(`[data-rail-pin="${name}"]`)!;
const backdrop = () => document.querySelector<HTMLElement>("[data-sidebar-backdrop]");

async function tell(worker: string, text: string) {
  const box = await screen.findByLabelText(`Message ${worker}`);
  await act(async () => {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
  });
}

describe("the sidebar", () => {
  it("lists teammates directly, with no team group switcher until several teams can be chosen", async () => {
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    // Scripted roster sets teamName null, so the worker list's label is the default.
    expect(within(sidebar()).queryByText("Teams")).toBeNull();
    expect(sidebar().querySelector("[data-team]")).toBeNull();
    expect(within(sidebar()).queryByRole("button", { name: /^Hire into / })).toBeNull();
  });

  it("shows an id-derived role label only when it is not the same words as the name", async () => {
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(teammate("Lead").querySelector("[data-role]")).toBeTruthy();
    expect(teammate("Researcher").querySelector("[data-role]")).toBeNull();
    expect(teammate("Writer").querySelector("[data-role]")).toBeNull();
  });

  it("shows no rail while the default sidebar is all there is, and Settings and the fold sit in the panel's header", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(noRail()).toBe(true);
    expect(sidebar().contains(fold())).toBe(true);
    expect(within(sidebar()).getByRole("button", { name: "Settings" })).toBeTruthy();
  });

  it("folds the list panel to a rail that opens it again, and a wide window remembers it", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(collapsed()).toBe(false);
    const count = teammates().length;

    toggle();
    expect(collapsed()).toBe(true);
    // The list is out of sight but every row is still drawn, so what it reports keeps counting.
    expect(sidebar().hidden).toBe(true);
    expect(teammates()).toHaveLength(count);
    // Folded, the rail is the way back: Settings, the Team sidebar and the fold, and no pins yet.
    expect(pins()).toEqual([]);
    expect(within(rail()).getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(within(rail()).getByRole("button", { name: "Team" })).toBeTruthy();
    expect(rail().contains(fold())).toBe(true);

    // A reload on a wide window starts the way it was left.
    cleanup();
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(collapsed()).toBe(true);
    // Team on the rail, clicked while folded, opens the panel on it; with nothing else to show, the rail goes.
    fireEvent.click(within(rail()).getByRole("button", { name: "Team" }));
    expect(collapsed()).toBe(false);
    expect(noRail()).toBe(true);
  });

  it("previews each left-rail button on hover, as the rail shows only icons: a pin's name and role, a sidebar's name, and the key that opens it", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    fireEvent.click(teammate("Writer"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    const tipOn = async (button: HTMLElement) => {
      fireEvent.focus(button);
      const tip = (await screen.findByRole("tooltip")).textContent;
      fireEvent.blur(button);
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
      return tip;
    };
    // No browser title alongside it.
    expect(pin("Writer").getAttribute("title")).toBeNull();
    expect(await tipOn(pin("Writer"))).toBe("WriterDrafts and tightens copy when you or another worker asks.⌥0");
    expect(await tipOn(within(rail()).getByRole("button", { name: "Team" }))).toBe("TeamYour teammates and what each is doing⌥1");
    expect(await tipOn(within(rail()).getByRole("button", { name: "Settings" }))).toBe("Settings");
  });

  it("pins a teammate from its header, opens it from the rail, and keeps the pins across a reload", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    // Nothing pinned yet: no rail.
    expect(noRail()).toBe(true);
    fireEvent.click(teammate("Writer"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    // The first pin brings the rail.
    expect(pins()).toEqual(["Writer"]);
    expect(screen.getByRole("button", { name: "Unpin from the rail" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(teammate("Lead"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    expect(pins()).toEqual(["Writer", "Lead"]);

    cleanup();
    renderApp();
    await waitFor(() => expect(pins()).toEqual(["Writer", "Lead"]));
    fireEvent.click(pin("Writer"));
    await waitFor(() => expect(teammate("Writer").getAttribute("aria-current")).toBe("true"));
    expect(pin("Writer").getAttribute("aria-current")).toBe("true");

    // Unpinning both takes the rail away again, after a reload too.
    fireEvent.click(await screen.findByRole("button", { name: "Unpin from the rail" }));
    fireEvent.click(pin("Lead"));
    fireEvent.click(await screen.findByRole("button", { name: "Unpin from the rail" }));
    expect(noRail()).toBe(true);
    cleanup();
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(noRail()).toBe(true);
  });

  it("Alt+0 opens the first pin, from the composer too", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    fireEvent.click(teammate("Lead"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    fireEvent.click(teammate("Writer"));
    const box = await screen.findByLabelText("Message Writer");
    // Option+0 on a Mac types º: the key's code is what counts.
    fireEvent.keyDown(box, { key: "º", code: "Digit0", altKey: true });
    await waitFor(() => expect(teammate("Lead").getAttribute("aria-current")).toBe("true"));
  });

  it("collapses on its own on a narrow window, and opens again when the window widens", async () => {
    const window = fakeWindow(true);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(collapsed()).toBe(true);

    // Opened by hand on a narrow window: it opens, but isn't remembered, so narrowing again collapses it.
    toggle();
    expect(collapsed()).toBe(false);
    await window.resize(false);
    expect(collapsed()).toBe(false);
    await window.resize(true);
    expect(collapsed()).toBe(true);
    await window.resize(false);
    expect(collapsed()).toBe(false);
  });

  it("keeps a wide-window choice across resizes when browser storage refuses it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const window = fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    toggle();
    await window.resize(true);
    await window.resize(false);
    expect(collapsed()).toBe(true);
  });

  it("keeps the rail above the narrow window's backdrop, so its buttons still work while the panel is open", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    toggle();
    expect(backdrop()).not.toBeNull();
    expect(rail().className).toMatch(/\bz-30\b/);
    expect(rail().className).toMatch(/\brelative\b/);
  });

  it("puts the rail's pins and sidebars in a region that scrolls, with Settings and the fold outside it", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    toggle();
    const entries = rail().querySelector<HTMLElement>("[data-rail-entries]")!;
    expect(entries.className).toContain("overflow-y-auto");
    expect(entries.contains(within(rail()).getByRole("button", { name: "Team" }))).toBe(true);
    expect(entries.contains(fold())).toBe(false);
    expect(entries.contains(within(rail()).getByRole("button", { name: "Settings" }))).toBe(false);
  });

  it("opened on a narrow window, lies over the conversation and closes on a pick or a click outside", async () => {
    fakeWindow(true);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(backdrop()).toBeNull();

    toggle();
    expect(sidebar().className).toContain("absolute");
    expect(sidebar().hidden).toBe(false);
    fireEvent.click(backdrop()!);
    expect(collapsed()).toBe(true);
    expect(backdrop()).toBeNull();

    toggle();
    const other = teammates().find((t) => t.getAttribute("aria-current") !== "true")!;
    fireEvent.click(other);
    expect(collapsed()).toBe(true);
    await waitFor(() => expect(other.getAttribute("aria-current")).toBe("true"));
  });

  it("dots a pin, and the Team sidebar, when that teammate waits on you while its row is out of sight", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    fireEvent.click(teammate("Lead"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    fireEvent.click(teammate("Writer"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    await tell("Writer", "Publish the draft.");
    toggle();
    await waitFor(() => expect(pin("Writer").querySelector("[data-needs-you]")).toBeTruthy());
    expect(within(rail()).getByRole("button", { name: "Team" }).querySelector("[data-needs-you]")).toBeTruthy();
    // Lead has nothing waiting: no dot.
    expect(pin("Lead").querySelector("[data-needs-you]")).toBeNull();
  });
});

describe("a teammate's badges", () => {
  const badges = (props: { needsYou: boolean; unread: number }) => {
    const { container } = render(<AttentionBadges {...props} />);
    return { needsYou: container.querySelector("[data-needs-you]") !== null, unread: container.querySelector("[aria-label$='unread']")?.textContent };
  };

  it("show needs you and the whole unread count side by side", () => {
    expect(badges({ needsYou: true, unread: 12 })).toEqual({ needsYou: true, unread: "12" });
  });

});
