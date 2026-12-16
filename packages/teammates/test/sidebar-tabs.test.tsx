// @vitest-environment happy-dom
/**
 * The sidebar's tabs are fills of the `teammates` kit's slots, the built-in ones included, so a
 * plugin's tab sits in the same frame as the team list (title, fold, remembered open state), its
 * items open their sheets as a task opens, and an app that withholds a built-in tab doesn't get
 * it. The rail shows Team, then one icon per plugin tab; the list panel shows the one picked. The fills are stood in (`ui-fills.ts`); the real build and import are the goal check's.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => window.localStorage.clear());

const sidebar = () => screen.getByRole("navigation", { name: "Workers" });
/** The tabs drawn in the sidebar, in order, by their frame's key. */
const tabKeys = () => [...sidebar().querySelectorAll<HTMLElement>("[data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
const tab = (key: string) => within(sidebar()).getByTestId(`sidebar-${key}`);
const rail = () => screen.getByRole("navigation", { name: "Rail" });
/** The rail's tabs, in order, by name. */
const railTabs = () => [...rail().querySelectorAll<HTMLElement>("[data-rail-tab]")].map((el) => el.getAttribute("aria-label"));
/** Open the list panel on the rail tab named `name`. */
const openRailTab = async (name: string) => fireEvent.click(await within(rail()).findByRole("button", { name }));

function renderApp() {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

const usageTab = () => <p>Spend this week: $12</p>;
const spendItem = () => <span>Spend by teammate</span>;
const spendSheet = () => <p>Lead spent $8, Researcher $4.</p>;

describe("the sidebar's tabs", () => {
  it("draws a plugin's tab in the frame the built-in tabs have, placed by its order", async () => {
    setUiFills([{ slot: "tabs", key: "usage", title: "Usage", fields: { order: 15 }, component: usageTab }]);
    renderApp();
    await waitFor(() => expect(tabKeys()).toEqual(["workers", "usage", "contributors"]));
    // On the rail: Team, which holds both built-ins, then the plugin's own icon, its title's initial.
    expect(railTabs()).toEqual(["Team", "Usage"]);
    expect(within(rail()).getByRole("button", { name: "Usage" }).textContent).toBe("U");
    await openRailTab("Usage");
    expect(within(tab("usage")).getByText("Spend this week: $12")).toBeTruthy();
    // One rail tab at a time: Team's list is out of sight, still drawn.
    expect(tab("workers").closest("[hidden]")).not.toBeNull();
    expect(tab("usage").closest("[hidden]")).toBeNull();
    // The frame is Teammates': a header that folds the body away, remembered like the built-ins'.
    const header = within(tab("usage")).getByRole("button", { name: "Usage" });
    // Team's header, out of sight behind the rail's Team tab, has the same frame.
    const teamHeader = tab("workers").querySelector<HTMLElement>("button[aria-expanded]")!;
    expect(teamHeader.textContent).toBe("Team");
    expect(teamHeader.className).toBe(header.className);
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(JSON.parse(window.localStorage.getItem("teammates.sidebarSections") ?? "{}")).toEqual({ usage: false });
  });

  it("opens the sheet a plugin tab's item names, as a sheet over the conversation", async () => {
    setUiFills([
      { slot: "tabs", key: "usage", title: "Usage", component: usageTab },
      { slot: "tabItems", key: "usage/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    await openRailTab("Usage");
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    expect(item.closest("[data-sidebar-section]")?.getAttribute("data-sidebar-section")).toBe("usage");
    fireEvent.click(item);
    const sheet = await screen.findByRole("dialog", { name: "Spend" });
    expect(await within(sheet).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
  });

  it("adds no Back step for a sheet: the page's address doesn't name one, so opening and closing it leaves the history as it was", async () => {
    setUiFills([
      { slot: "tabItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    const before = { length: window.history.length, href: window.location.href };
    fireEvent.click(item);
    const sheet = await screen.findByRole("dialog", { name: "Spend" });
    expect({ length: window.history.length, href: window.location.href }).toEqual(before);
    fireEvent.click(within(sheet).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Spend" })).toBeNull());
    expect({ length: window.history.length, href: window.location.href }).toEqual(before);
  });

  it("draws a sheet opened after one that threw, not the first sheet's error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([
      { slot: "tabItems", key: "workers/broken", fields: { opens: "usage/broken" }, component: () => <span>Broken report</span> },
      { slot: "tabItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
      {
        slot: "sheets",
        key: "usage/broken",
        title: "Broken",
        component: () => {
          throw new Error("the broken sheet blew up");
        },
      },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    fireEvent.click(await within(sidebar()).findByRole("button", { name: "Broken report" }));
    expect((await within(await screen.findByRole("dialog", { name: "Broken" })).findByRole("alert")).textContent).toContain("the broken sheet blew up");
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Spend by teammate" }));
    const sheet = await screen.findByRole("dialog", { name: "Spend" });
    expect(await within(sheet).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
    expect(within(sheet).queryByRole("alert")).toBeNull();
    vi.mocked(console.error).mockRestore();
  });

  it("draws a plugin's item in a built-in tab, under that tab's own rows", async () => {
    setUiFills([
      { slot: "tabItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    const workers = tab("workers");
    expect(workers.contains(item)).toBe(true);
    // After the team list's rows.
    const lead = within(workers).getByRole("list", { name: "Team" });
    expect(lead.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(item);
    expect(await within(await screen.findByRole("dialog", { name: "Spend" })).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
  });

  it("leaves out a built-in tab the app withholds, and draws the rest as before", async () => {
    setUiFills([], ["contributors"]);
    renderApp();
    // The team list as it is with Contributors drawn: the lead, who hands work on.
    await waitFor(() => expect([...within(tab("workers")).getByRole("list", { name: "Team" }).querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker)).toEqual(["Lead"]));
    expect(tabKeys()).toEqual(["workers"]);
    expect(within(sidebar()).queryByRole("button", { name: /^Contributors/ })).toBeNull();
  });

  it("doesn't draw an item whose tab isn't drawn, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([{ slot: "tabItems", key: "contributors/spend", component: spendItem }], ["contributors"]);
    renderApp();
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('"contributors/spend" names a tab that isn\'t drawn')));
    expect(screen.queryByText("Spend by teammate")).toBeNull();
    warn.mockRestore();
  });

  it("draws a plugin tab that throws as its error inside its own frame, and the team list carries on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([
      {
        slot: "tabs",
        key: "broken",
        title: "Broken",
        component: () => {
          throw new Error("the plugin's tab blew up");
        },
      },
    ]);
    renderApp();
    await openRailTab("Broken");
    const alert = await within(sidebar()).findByRole("alert");
    expect(alert.closest("[data-sidebar-section]")?.getAttribute("data-sidebar-section")).toBe("broken");
    expect(alert.textContent).toContain("the plugin's tab blew up");
    await openRailTab("Team");
    expect(within(tab("workers")).getByRole("list", { name: "Team" })).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });

  it("opens a plugin tab with Alt and its place on the rail, and remembers the open one across a reload", async () => {
    setUiFills([{ slot: "tabs", key: "usage", title: "Usage", component: usageTab }]);
    renderApp();
    await waitFor(() => expect(railTabs()).toEqual(["Team", "Usage"]));
    fireEvent.keyDown(document.body, { key: "™", code: "Digit2", altKey: true });
    await waitFor(() => expect(tab("usage").closest("[hidden]")).toBeNull());
    expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();
    renderApp();
    await waitFor(() => expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true"));
    expect(tab("workers").closest("[hidden]")).not.toBeNull();
  });
});
