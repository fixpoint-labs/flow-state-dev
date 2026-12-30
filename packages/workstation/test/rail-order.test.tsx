// @vitest-environment happy-dom
/**
 * The rail in the user's own order: the pins and the tabs are two groups, and an item is dragged, or
 * moved with Alt+Shift and an arrow, among its own. The order outlives a reload, and a tab under
 * More still says that a teammate in its list waits on you.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { RailTabs } from "../src/components/RailTabs";
import { RailTips } from "../src/components/RailTip";
import { BUILT_IN_LISTS, tabId, type RailTab } from "../src/components/rail-tabs";
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
const rail = () => screen.getByRole("navigation", { name: "Rail" });
const item = (name: string) => within(rail()).getByRole("button", { name });
const labels = (selector: string) => [...rail().querySelectorAll(selector)].map((el) => el.getAttribute("aria-label"));
const tabs = () => labels("[data-rail-sidebar], [data-rail-page]");
const pins = () => labels("[data-rail-pin]");
const drag = (name: string, onto: string) => {
  fireEvent.dragStart(item(name));
  fireEvent.dragOver(item(onto));
  fireEvent.drop(item(onto));
  fireEvent.dragEnd(item(name));
};
const step = (name: string, key: "ArrowUp" | "ArrowDown") => {
  item(name).focus();
  fireEvent.keyDown(item(name), { key, altKey: true, shiftKey: true });
};
const USAGE = { slot: "sidebars", key: "usage", title: "Usage", component: () => null } as const;

describe("the rail's tabs", () => {
  it("go where they are dragged, built-in lists and plugins' alike, and stay there after a reload", async () => {
    setUiFills([USAGE]);
    renderApp();
    await waitFor(() => expect(tabs()).toEqual(["Direct Reports", "Sessions", "Usage"]));
    drag("Usage", "Direct Reports");
    expect(tabs()).toEqual(["Usage", "Direct Reports", "Sessions"]);
    cleanup();
    renderApp();
    await waitFor(() => expect(tabs()).toEqual(["Usage", "Direct Reports", "Sessions"]));
    // ⌥1 is the first tab now.
    fireEvent.keyDown(document.body, { key: "¡", code: "Digit1", altKey: true });
    await waitFor(() => expect(item("Usage").getAttribute("aria-pressed")).toBe("true"));
  });

  it("move from the keyboard, keeping the cursor, and stop at the ends", async () => {
    setUiFills([USAGE]);
    renderApp();
    await waitFor(() => expect(tabs()).toEqual(["Direct Reports", "Sessions", "Usage"]));
    step("Direct Reports", "ArrowDown");
    expect(tabs()).toEqual(["Sessions", "Direct Reports", "Usage"]);
    await waitFor(() => expect(document.activeElement).toBe(item("Direct Reports")));
    step("Sessions", "ArrowUp");
    expect(tabs()).toEqual(["Sessions", "Direct Reports", "Usage"]);
    // It moved an item; it opened nothing and stepped to no teammate.
    expect(item("Direct Reports").getAttribute("aria-pressed")).toBe("true");
  });

  it("come back to their place when their plugin is turned off and on, and a new plugin's goes last", async () => {
    setUiFills([USAGE]);
    renderApp();
    await waitFor(() => expect(tabs()).toHaveLength(3));
    drag("Usage", "Direct Reports");
    cleanup();
    setUiFills([]);
    renderApp();
    await waitFor(() => expect(tabs()).toEqual(["Direct Reports", "Sessions"]));
    step("Sessions", "ArrowUp");
    cleanup();
    setUiFills([{ ...USAGE, key: "alpha", title: "Alpha", fields: { order: 1 } }, USAGE]);
    renderApp();
    await waitFor(() => expect(tabs()).toEqual(["Usage", "Sessions", "Direct Reports", "Alpha"]));
  });
});

describe("the pins", () => {
  it("are ordered on their own: a drop on a tab moves nothing, and the lead moves among them", async () => {
    window.localStorage.setItem("workstation.railPins", '["teammates.writer"]');
    renderApp();
    await waitFor(() => expect(pins()).toEqual(["Lead", "Writer"]));
    drag("Lead", "Sessions");
    expect([pins(), tabs()]).toEqual([["Lead", "Writer"], ["Direct Reports", "Sessions"]]);
    drag("Lead", "Writer");
    expect(pins()).toEqual(["Writer", "Lead"]);
    cleanup();
    renderApp();
    await waitFor(() => expect(pins()).toEqual(["Writer", "Lead"]));
  });
});

it("says on More that a teammate waits on you in a list that is under it", async () => {
  const tabs: RailTab[] = [...Array.from({ length: 3 }, (_, at): RailTab => ({ key: `p${at}`, kind: "page", title: `Plugin ${at}` })), ...BUILT_IN_LISTS];
  // A column two tabs tall.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(80);
  const draw = (needsYou: (list: string) => boolean) => (
    <RailTips>
      <div>
        <RailTabs tabs={tabs} isOn={() => false} onPick={() => undefined} onMove={() => undefined} needsYou={needsYou} />
      </div>
    </RailTips>
  );
  const { rerender } = render(draw(() => false));
  const more = await screen.findByRole("button", { name: "More" });
  expect(more.querySelector("[data-needs-you]")).toBeNull();
  rerender(draw((list) => list === "sessions"));
  expect(more.querySelector("[data-needs-you]")).toBeTruthy();
});

it("moves the open tab from its own place in the order when it stands in for one that didn't fit", async () => {
  const initial = ["a", "b", "c", "d"].map((key): RailTab => ({ key, kind: "page", title: key.toUpperCase() }));
  // A column two tabs tall, More included: D, the last and open, is drawn in B's place.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(80);
  const onMove = vi.fn();
  render(
    <RailTips>
      <div>
        <RailTabs tabs={initial} isOn={(tab) => tab.key === "d"} onPick={() => undefined} onMove={onMove} needsYou={() => false} />
      </div>
    </RailTips>,
  );
  await screen.findByRole("button", { name: "More" });
  const open = screen.getByRole("button", { name: "D" });
  // Last in the order: there is nothing to step down past.
  fireEvent.keyDown(open, { key: "ArrowDown", altKey: true, shiftKey: true });
  expect(onMove).not.toHaveBeenCalled();
  fireEvent.keyDown(open, { key: "ArrowUp", altKey: true, shiftKey: true });
  expect(onMove).toHaveBeenCalledExactlyOnceWith(tabId(initial[3]!), tabId(initial[2]!));
});
