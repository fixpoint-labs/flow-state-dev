// @vitest-environment happy-dom
/**
 * The left side is driven by the `workstation` kit's slots, the built-in fills included. The
 * default sidebar is a stack of sections: a plugin's section sits in the same frame as the team
 * list (title, fold, remembered open state), its items open their sheets as a task opens, and an
 * app that withholds a built-in section doesn't get it. A plugin's own sidebar has its icon on the
 * rail, after the two built-in lists' until the user moves it. The fills are stood in (`ui-fills.ts`); the real build and import are the goal
 * check's.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { LEAD_WORKER } from "../src/lib/roster";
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
const sectionKeys = () => [...sidebar().querySelectorAll<HTMLElement>("[data-default-sidebar] [data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
const section = (key: string) => within(sidebar()).getByTestId(`sidebar-${key}`);
const rail = () => screen.getByRole("navigation", { name: "Rail" });
/** The sidebars on the rail, in order, by name. */
const railSidebars = () => [...rail().querySelectorAll<HTMLElement>("[data-rail-sidebar]")].map((el) => el.getAttribute("aria-label"));
/** Open the list panel on the sidebar named `name`. */
const openSidebar = async (name: string) => fireEvent.click(await within(await screen.findByRole("navigation", { name: "Rail" })).findByRole("button", { name }));
const pluginSidebar = (key: string) => sidebar().querySelector<HTMLElement>(`[data-plugin-sidebar="${key}"]`)!;

function renderApp(plugins: Record<string, string> = {}) {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05, plugins })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

const usageBody = () => <p>Spend this week: $12</p>;
const spendItem = () => <span>Spend by teammate</span>;
const spendSheet = () => <p>Lead spent $8, Researcher $4.</p>;

describe("the default sidebar's sections", () => {
  it("draws a plugin's section in the frame the built-in sections have, placed by its order", async () => {
    setUiFills([{ slot: "sections", key: "usage", title: "Usage", fields: { order: 15 }, component: usageBody }]);
    renderApp({ [LEAD_WORKER]: "newsroom" });
    await waitFor(() => expect(sectionKeys()).toEqual(["workers", "usage", "plugins"]));
    expect(within(section("usage")).getByText("Spend this week: $12")).toBeTruthy();
    // A section is part of the default sidebar: it has no place of its own on the rail.
    expect(railSidebars()).toEqual(["Direct Reports", "Sessions"]);
    // The frame is Workstation': a header that folds the body away, remembered like the built-ins'.
    const header = within(section("usage")).getByRole("button", { name: "Usage" });
    const teamHeader = within(section("workers")).getByRole("button", { name: "Direct Reports" });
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
    const lead = within(workers).getByRole("list", { name: "Direct Reports" });
    expect(lead.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(item);
    expect(await within(await screen.findByRole("dialog", { name: "Spend" })).findByText("Lead spent $8, Researcher $4.")).toBeTruthy();
  });

  it("leaves out a built-in section the app withholds, and draws the rest as before", async () => {
    setUiFills([], ["plugins"]);
    renderApp({ [LEAD_WORKER]: "newsroom" });
    await waitFor(() => expect(sidebar().querySelector('[data-sessions-sidebar] [data-worker="Writer"]')).toBeTruthy());
    expect(sectionKeys()).toEqual(["workers"]);
  });

  it("doesn't draw an item whose section isn't drawn, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([{ slot: "sectionItems", key: "plugins/spend", component: spendItem }], ["plugins"]);
    renderApp();
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('"plugins/spend" names a section that isn\'t drawn')));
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
    expect(within(section("workers")).getByRole("list", { name: "Direct Reports" })).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });
});

describe("a plugin's own sidebar", () => {
  it("has its place on the rail, after the built-in lists, and shows the one picked", async () => {
    setUiFills([{ slot: "sidebars", key: "usage", title: "Usage", component: usageBody }]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Direct Reports", "Sessions", "Usage"]));
    // Its icon is its title's initial.
    expect(within(rail()).getByRole("button", { name: "Usage" }).textContent).toBe("U");
    // Direct Reports is open first: the plugin's sidebar is drawn, out of sight.
    expect(pluginSidebar("usage").hidden).toBe(true);
    await openSidebar("Usage");
    expect(pluginSidebar("usage").hidden).toBe(false);
    expect(within(pluginSidebar("usage")).getByText("Spend this week: $12")).toBeTruthy();
    // The default sidebar's sections are out of sight, still drawn, so their rows keep reporting.
    expect(section("workers").closest("[hidden]")).not.toBeNull();
    await openSidebar("Direct Reports");
    expect(section("workers").closest("[hidden]")).toBeNull();
    expect(pluginSidebar("usage").hidden).toBe(true);
  });

  it("opens a plugin sidebar with Alt and its place on the rail, and remembers the open one across a reload", async () => {
    setUiFills([{ slot: "sidebars", key: "usage", title: "Usage", component: usageBody }]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Direct Reports", "Sessions", "Usage"]));
    fireEvent.keyDown(document.body, { key: "£", code: "Digit3", altKey: true });
    await waitFor(() => expect(pluginSidebar("usage").hidden).toBe(false));
    expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();
    renderApp();
    await waitFor(() => expect(within(rail()).getByRole("button", { name: "Usage" }).getAttribute("aria-pressed")).toBe("true"));
    expect(section("workers").closest("[hidden]")).not.toBeNull();
  });

  it("doesn't draw a plugin sidebar keyed as a built-in list, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([
      { slot: "sidebars", key: "sessions", title: "Impostor", component: usageBody },
      { slot: "sidebars", key: "usage", title: "Usage", component: usageBody },
    ]);
    renderApp();
    await waitFor(() => expect(railSidebars()).toEqual(["Direct Reports", "Sessions", "Usage"]));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('keyed "sessions"'));
    expect(sidebar().querySelector('[data-plugin-sidebar="sessions"]')).toBeNull();
    warn.mockRestore();
  });

  it("draws a plugin sidebar that throws as its error inside its own sidebar, and Direct Reports carries on", async () => {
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
    await openSidebar("Direct Reports");
    expect(within(section("workers")).getByRole("list", { name: "Direct Reports" })).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });
});
