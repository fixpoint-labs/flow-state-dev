// @vitest-environment happy-dom
/**
 * The left side is driven by the `workstation` kit's slots, the built-in fills included. The
 * default sidebar is a stack of sections: a plugin's section sits in the same frame as the team
 * list (title, fold, remembered open state), its items open their sheets as a task opens, and an
 * app that withholds a built-in section doesn't get it. A plugin's own sidebar puts the rail
 * beside the panel, Team first and the plugin's icon after; with nothing but the default sidebar
 * there is no rail. The fills are stood in (`ui-fills.ts`); the real build and import are the goal
 * check's.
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

const sidebar = () => document.querySelector<HTMLElement>('nav[aria-label="Workers"]')!;
/** The sections drawn in the default sidebar, in order, by their frame's key. */
const sectionKeys = () => [...sidebar().querySelectorAll<HTMLElement>("[data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
const section = (key: string) => within(sidebar()).getByTestId(`sidebar-${key}`);
const rail = () => screen.getByRole("navigation", { name: "Rail" });
/** The sidebars on the rail, in order, by name. */
const railSidebars = () => [...rail().querySelectorAll<HTMLElement>("[data-rail-sidebar]")].map((el) => el.getAttribute("aria-label"));
/** Open the list panel on the sidebar named `name`. */
const openSidebar = async (name: string) => fireEvent.click(await within(await screen.findByRole("navigation", { name: "Rail" })).findByRole("button", { name }));
const pluginSidebar = (key: string) => sidebar().querySelector<HTMLElement>(`[data-plugin-sidebar="${key}"]`)!;

function renderApp() {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

const usageBody = () => <p>Spend this week: $12</p>;
const spendItem = () => <span>Spend by teammate</span>;
const spendSheet = () => <p>Lead spent $8, Researcher $4.</p>;

describe("the default sidebar's sections", () => {
  it("draws a plugin's section in the frame the built-in sections have, placed by its order, with no rail", async () => {
    setUiFills([{ slot: "sections", key: "usage", title: "Usage", fields: { order: 15 }, component: usageBody }]);
    renderApp();
    await waitFor(() => expect(sectionKeys()).toEqual(["workers", "usage", "contributors"]));
    expect(within(section("usage")).getByText("Spend this week: $12")).toBeTruthy();
    // A section is part of the default sidebar, so there is still only one thing to show: no rail.
    expect(screen.queryByRole("navigation", { name: "Rail" })).toBeNull();
    // The frame is Workstation': a header that folds the body away, remembered like the built-ins'.
    const header = within(section("usage")).getByRole("button", { name: "Usage" });
    const teamHeader = within(section("workers")).getByRole("button", { name: "Team" });
    expect(teamHeader.className).toBe(header.className);
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(JSON.parse(window.localStorage.getItem("workstation.sidebarSections") ?? "{}")).toEqual({ usage: false });
  });

  it("opens the sheet a plugin section's item names, as a sheet over the conversation", async () => {
    setUiFills([
      { slot: "sections", key: "usage", title: "Usage", component: usageBody },
      { slot: "sectionItems", key: "usage/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    expect(item.closest("[data-sidebar-section]")?.getAttribute("data-sidebar-section")).toBe("usage");
    fireEvent.click(item);
    const sheet = await screen.findByRole("dialog", { name: "Spend" });
    expect(await within(sheet).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
  });
  it("adds no Back step for a sheet: the page's address doesn't name one, so opening and closing it leaves the history as it was", async () => {
    setUiFills([
      { slot: "sectionItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    // The page has landed on its first teammate, so the address is settled.
    await screen.findByLabelText("Message Lead");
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
      { slot: "sectionItems", key: "workers/broken", fields: { opens: "usage/broken" }, component: () => <span>Broken report</span> },
      { slot: "sectionItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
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

  it("draws a plugin's item in a built-in section, under that section's own rows", async () => {
    setUiFills([
      { slot: "sectionItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: spendItem },
      { slot: "sheets", key: "usage/spend", title: "Spend", component: spendSheet },
    ]);
    renderApp();
    const item = await within(sidebar()).findByRole("button", { name: "Spend by teammate" });
    const workers = section("workers");
    expect(workers.contains(item)).toBe(true);
    // After the team list's rows.
    const lead = within(workers).getByRole("list", { name: "Team" });
    expect(lead.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(item);
    expect(await within(await screen.findByRole("dialog", { name: "Spend" })).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
  });

  it("leaves out a built-in section the app withholds, and draws the rest as before", async () => {
    setUiFills([], ["contributors"]);
    renderApp();
    // The team list as it is with Experts drawn: the lead, who hands work on.
    await waitFor(() => expect([...within(section("workers")).getByRole("list", { name: "Team" }).querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker)).toEqual(["Lead"]));
    expect(sectionKeys()).toEqual(["workers"]);
    expect(within(sidebar()).queryByRole("button", { name: /^Experts/ })).toBeNull();
  });

  it("doesn't draw an item whose section isn't drawn, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([{ slot: "sectionItems", key: "contributors/spend", component: spendItem }], ["contributors"]);
    renderApp();
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('"contributors/spend" names a section that isn\'t drawn')));
    expect(screen.queryByText("Spend by teammate")).toBeNull();
    warn.mockRestore();
  });

  it("draws a plugin section that throws as its error inside its own frame, and the team list carries on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([
      {
        slot: "sections",
        key: "broken",
        title: "Broken",
        component: () => {
          throw new Error("the plugin's section blew up");
        },
      },
    ]);
    renderApp();
    const alert = await within(sidebar()).findByRole("alert");
    expect(alert.closest("[data-sidebar-section]")?.getAttribute("data-sidebar-section")).toBe("broken");
    expect(alert.textContent).toContain("the plugin's section blew up");
    expect(within(section("workers")).getByRole("list", { name: "Team" })).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });
});

describe("a plugin's own sidebar", () => {
  it("puts the rail beside the panel, Team first and the plugin's sidebar after, and shows the one picked", async () => {
    setUiFills([{ slot: "sidebars", key: "usage", title: "Usage", component: usageBody }]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Team", "Usage"]));
    // Its icon is its title's initial.
    expect(within(rail()).getByRole("button", { name: "Usage" }).textContent).toBe("U");
    // Team is open first: the plugin's sidebar is drawn, out of sight.
    expect(pluginSidebar("usage").hidden).toBe(true);
    await openSidebar("Usage");
    expect(pluginSidebar("usage").hidden).toBe(false);
    expect(within(pluginSidebar("usage")).getByText("Spend this week: $12")).toBeTruthy();
    // The default sidebar's sections are out of sight, still drawn, so their rows keep reporting.
    expect(section("workers").closest("[hidden]")).not.toBeNull();
    await openSidebar("Team");
    expect(section("workers").closest("[hidden]")).toBeNull();
    expect(pluginSidebar("usage").hidden).toBe(true);
  });

  it("opens a plugin sidebar with Alt and its place on the rail, and remembers the open one across a reload", async () => {
    setUiFills([{ slot: "sidebars", key: "usage", title: "Usage", component: usageBody }]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Team", "Usage"]));
    fireEvent.keyDown(document.body, { key: "™", code: "Digit2", altKey: true });
    await waitFor(() => expect(pluginSidebar("usage").hidden).toBe(false));
    expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();
    renderApp();
    await waitFor(() => expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true"));
    expect(section("workers").closest("[hidden]")).not.toBeNull();
  });

  it("doesn't draw a plugin sidebar keyed as the default one, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([
      { slot: "sidebars", key: "team", title: "Impostor", component: usageBody },
      { slot: "sidebars", key: "usage", title: "Usage", component: usageBody },
    ]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Team", "Usage"]));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('keyed "team"'));
    expect(sidebar().querySelector('[data-plugin-sidebar="team"]')).toBeNull();
    warn.mockRestore();
  });

  it("draws a plugin sidebar that throws as its error inside its own sidebar, and Team carries on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([
      {
        slot: "sidebars",
        key: "broken",
        title: "Broken",
        component: () => {
          throw new Error("the plugin's sidebar blew up");
        },
      },
    ]);
    renderApp();
    await openSidebar("Broken");
    const alert = await within(pluginSidebar("broken")).findByRole("alert");
    expect(alert.textContent).toContain("the plugin's sidebar blew up");
    await openSidebar("Team");
    expect(within(section("workers")).getByRole("list", { name: "Team" })).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });
});
