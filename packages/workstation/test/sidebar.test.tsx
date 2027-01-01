// @vitest-environment happy-dom
/**
 * The left side is a list panel with a rail beside it. The panel folds: its toggle does it,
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
/** The fold, at the rail's foot. */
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

  it("shows the rail with nothing pinned and no plugin: the lead, the two lists, Plugins, Settings and the fold", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(within(rail()).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Lead", "Direct Reports", "Sessions", "Plugins", "Settings", "Collapse sidebar"]);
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
    // Folded, the rail is the way back.
    expect(rail().contains(fold())).toBe(true);

    // A reload on a wide window starts the way it was left.
    cleanup();
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(collapsed()).toBe(true);
    // Direct Reports on the rail, clicked while folded, opens the panel on it.
    fireEvent.click(within(rail()).getByRole("button", { name: "Direct Reports" }));
    expect(collapsed()).toBe(false);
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
    expect(await tipOn(pin("Writer"))).toBe("WriterDrafts and tightens copy. File it a task for a draft.");
    expect(await tipOn(pin("Lead"))).toMatch(/^Lead.*⌥0$/);
    expect(await tipOn(within(rail()).getByRole("button", { name: "Direct Reports" }))).toBe("Direct ReportsThe teammates you talk to all the time⌥1");
    expect(await tipOn(within(rail()).getByRole("button", { name: "Settings" }))).toBe("Settings");
  });

  it("pins a teammate from its header, opens it from the rail, and keeps the pins across a reload", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    expect(pins()).toEqual(["Lead"]);
    fireEvent.click(teammate("Writer"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    expect(pins()).toEqual(["Lead", "Writer"]);
    expect(screen.getByRole("button", { name: "Unpin from the rail" }).getAttribute("aria-pressed")).toBe("true");

    cleanup();
    renderApp();
    await waitFor(() => expect(pins()).toEqual(["Lead", "Writer"]));
    fireEvent.click(pin("Writer"));
    await waitFor(() => expect(teammate("Writer").getAttribute("aria-current")).toBe("true"));
    expect(pin("Writer").getAttribute("aria-current")).toBe("true");

    fireEvent.click(await screen.findByRole("button", { name: "Unpin from the rail" }));
    expect(pins()).toEqual(["Lead"]);
    // The lead stays: its header offers no Unpin.
    fireEvent.click(pin("Lead"));
    await screen.findByLabelText("Message Lead");
    expect(screen.queryByRole("button", { name: /from the rail|to the rail/ })).toBeNull();
  });

  it("puts the lead first for someone whose pins are from before it was always there", async () => {
    window.localStorage.setItem("workstation.railPins", '["teammates.writer"]');
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(pins()).toEqual(["Lead", "Writer"]));
  });

  it("Alt+0 opens the first pin, from the composer too", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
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
    expect(entries.contains(within(rail()).getByRole("button", { name: "Sessions" }))).toBe(true);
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

  it("dots a pin, and the list its teammate is in, when that teammate waits on you while its row is out of sight", async () => {
    fakeWindow(false);
    renderApp();
    await waitFor(() => expect(teammates().length).toBeGreaterThan(1));
    fireEvent.click(teammate("Writer"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin to the rail" }));
    await tell("Writer", "Publish the draft.");
    // Direct Reports is the open list: Writer is in the closed one.
    await waitFor(() => expect(pin("Writer").querySelector("[data-needs-you]")).toBeTruthy());
    expect(within(rail()).getByRole("button", { name: "Sessions" }).querySelector("[data-needs-you]")).toBeTruthy();
    expect(within(rail()).getByRole("button", { name: "Direct Reports" }).querySelector("[data-needs-you]")).toBeNull();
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
