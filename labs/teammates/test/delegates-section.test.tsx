// @vitest-environment happy-dom
/**
 * The open sidebar moves the workers with no delegates of their own into a
 * Delegates section you can fold away, drawn as the same entries the team list
 * draws, and leaves them out of the team list so nobody appears twice. A worker
 * that hands work on stays in the team list. The rail draws everyone.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => window.localStorage.clear());

const sidebar = () => screen.getByRole("navigation", { name: "Workers" });
const section = () => within(sidebar()).getByTestId("sidebar-delegates");
const toggle = () => within(section()).getByRole("button", { name: "Delegates" });
/** The names drawn as worker entries under `root`, shown or not. */
const names = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker);
/** The entries a viewer can see under `root`: a folded section keeps its entries mounted but hidden. */
const shown = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].filter((el) => el.closest("[hidden]") === null).map((el) => el.dataset.worker);
const teamList = () => within(sidebar()).getByRole("list", { name: "Team" });

function renderApp() {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

describe("the sidebar Delegates section", () => {
  // The scripted lab: Lead declares delegates ("all"); researcher and writer declare none.
  it("moves the workers with no delegates of their own into it, as entries with a status, and out of the team list", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["researcher", "writer"]));
    // Named as the roster names them, not relabelled.
    expect(section().textContent).not.toContain("Researcher");
    for (const entry of section().querySelectorAll<HTMLElement>("[data-worker]")) expect(entry.querySelector("[data-status]")).toBeTruthy();
    // The worker that hands work on stays in the team list, and each worker is drawn once.
    expect(names(teamList())).toEqual(["Lead"]);
    expect(names(sidebar()).sort()).toEqual(["Lead", "researcher", "writer"]);
  });

  it("opens a delegate's conversation from its entry", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toContain("writer"));
    const writer = section().querySelector<HTMLElement>('[data-worker="writer"]')!;
    fireEvent.click(writer);
    await waitFor(() => expect(writer.getAttribute("aria-current")).toBe("true"));
    expect(await screen.findByLabelText("Message writer")).toBeTruthy();
  });

  it("folds away and keeps folded across a remount", async () => {
    renderApp();
    await waitFor(() => expect(shown(section())).toEqual(["researcher", "writer"]));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(shown(section())).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem("teammates.sidebarSections") ?? "{}")).toEqual({ delegates: false });

    cleanup();
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["researcher", "writer"]));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(shown(section())).toEqual([]);
    fireEvent.click(toggle());
    expect(shown(section())).toEqual(["researcher", "writer"]);
  });

  it("gives way to one list of every worker on the rail", async () => {
    renderApp();
    await waitFor(() => expect(section()).toBeTruthy());
    fireEvent.click(within(sidebar()).getByRole("button", { name: /Collapse sidebar$/ }));
    await waitFor(() => expect(within(sidebar()).queryByTestId("sidebar-delegates")).toBeNull());
    expect(names(sidebar()).sort()).toEqual(["Lead", "researcher", "writer"]);
  });
});
