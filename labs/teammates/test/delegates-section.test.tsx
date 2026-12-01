// @vitest-environment happy-dom
/**
 * The sidebar lists who the lead delegates to, under the working folder, in a
 * section you can fold away.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { delegateLabel } from "../src/components/DelegatesSection";
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => window.localStorage.clear());

const sidebar = () => screen.getByRole("navigation", { name: "Workers" });
const section = () => within(sidebar()).getByTestId("sidebar-delegates");
const toggle = () => within(section()).getByRole("button", { name: "Delegates" });

function renderApp() {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

describe("the sidebar Delegates section", () => {
  it("names Researcher and Writer, capitalized, and folds away", async () => {
    renderApp();
    await waitFor(() => expect(section()).toBeTruthy());
    const names = [...section().querySelectorAll<HTMLElement>("[data-delegate]")].map((el) => el.textContent);
    expect(names).toEqual(["Researcher", "Writer"]);

    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(within(section()).queryByText("Researcher")).toBeNull();
    expect(within(section()).queryByText("Writer")).toBeNull();

    fireEvent.click(toggle());
    expect(within(section()).getByText("Researcher")).toBeTruthy();
  });

  it("keeps collapsed across a remount", async () => {
    renderApp();
    await waitFor(() => expect(section()).toBeTruthy());
    fireEvent.click(toggle());
    expect(JSON.parse(window.localStorage.getItem("teammates.sidebarSections") ?? "{}")).toEqual({ delegates: false });
    cleanup();
    renderApp();
    await waitFor(() => expect(section()).toBeTruthy());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("stays hidden on the rail", async () => {
    renderApp();
    await waitFor(() => expect(section()).toBeTruthy());
    fireEvent.click(within(sidebar()).getByRole("button", { name: /Collapse sidebar$/ }));
    await waitFor(() => expect(within(sidebar()).queryByTestId("sidebar-delegates")).toBeNull());
  });
});

describe("delegateLabel", () => {
  it("capitalizes the display name", () => {
    const entry = (name: string): RosterEntry => ({
      id: "t.x",
      flow: "agent",
      standard: true,
      description: null,
      name,
      teamName: null,
      forkedFrom: null,
      edited: false,
      settings: {},
    });
    expect(delegateLabel(entry("researcher"))).toBe("Researcher");
    expect(delegateLabel(entry("writer"))).toBe("Writer");
    expect(delegateLabel(entry("Lead"))).toBe("Lead");
  });
});