// @vitest-environment happy-dom
/**
 * The open sidebar moves the workers with no delegates of their own into a
 * Experts section you can fold away, drawn as the same entries the team list
 * draws, and leaves them out of the team list so nobody appears twice. A worker
 * that hands work on stays in the team list.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const section = () => within(sidebar()).getByTestId("sidebar-contributors");
const toggle = () => within(section()).getByRole("button", { name: /^Experts/ });
/** The names drawn as worker entries under `root`, shown or not. */
const names = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker);
/** The entries a viewer can see under `root`: a folded section keeps its entries mounted but hidden. */
const shown = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].filter((el) => el.closest("[hidden]") === null).map((el) => el.dataset.worker);
const teamList = () => within(sidebar()).getByRole("list", { name: "Team" });

function renderApp(server = scriptedServer({ speed: 0.05 })) {
  render(
    <TestProvider server={server} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

describe("the sidebar Experts section", () => {
  // The scripted lab: Lead declares delegates ("all"); researcher and writer declare none.
  it("moves the workers with no delegates of their own into it, as entries with a status, and out of the team list", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["Researcher", "Writer"]));
    for (const entry of section().querySelectorAll<HTMLElement>("[data-worker]")) expect(entry.querySelector("[data-status]")).toBeTruthy();
    // The worker that hands work on stays in the team list, and each worker is drawn once.
    expect(names(teamList())).toEqual(["Lead"]);
    expect(names(sidebar()).sort()).toEqual(["Lead", "Researcher", "Writer"]);
  });

  it("comes after the team list, so the teammates who hand work on are read first", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["Researcher", "Writer"]));
    expect(teamList().compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens a delegate's conversation from its entry", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toContain("Writer"));
    const writer = section().querySelector<HTMLElement>('[data-worker="Writer"]')!;
    fireEvent.click(writer);
    await waitFor(() => expect(writer.getAttribute("aria-current")).toBe("true"));
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
  });

  it("is walked after the team list by Alt+↓, whatever the roster's own order", async () => {
    // The roster reads Lead, Researcher, Writer. Writer hands work on too, so it is drawn in the team list, above Researcher.
    renderApp(scriptedServer({ speed: 0.05, delegates: { "teammates.chief-of-staff": "all", "teammates.writer": "all" } }));
    await waitFor(() => expect(names(sidebar())).toEqual(["Lead", "Writer", "Researcher"]));
    fireEvent.click(teamList().querySelector<HTMLElement>('[data-worker="Lead"]')!);
    for (const name of ["Writer", "Researcher"]) {
      fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true });
      expect(await screen.findByLabelText(`Message ${name}`)).toBeTruthy();
    }
    fireEvent.keyDown(document.body, { key: "ArrowUp", altKey: true });
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
  });

  it("folds away and keeps folded across a remount", async () => {
    renderApp();
    await waitFor(() => expect(shown(section())).toEqual(["Researcher", "Writer"]));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(shown(section())).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem("workstation.sidebarSections") ?? "{}")).toEqual({ contributors: false });

    cleanup();
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["Researcher", "Writer"]));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(shown(section())).toEqual([]);
    fireEvent.click(toggle());
    expect(shown(section())).toEqual(["Researcher", "Writer"]);
  });

  it("says on its folded header that a delegate waits on you", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toContain("Writer"));
    fireEvent.click(section().querySelector<HTMLElement>('[data-worker="Writer"]')!);
    const box = await screen.findByLabelText("Message Writer");
    await act(async () => {
      fireEvent.change(box, { target: { value: "Publish the draft." } });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    await waitFor(() => expect(section().querySelector('[data-worker="Writer"] [data-needs-you]')).toBeTruthy());
    expect(within(toggle()).queryByText("you")).toBeNull();
    fireEvent.click(toggle());
    expect(within(toggle()).getByText("you")).toBeTruthy();
  });

  it("keeps every entry mounted, in place, while the list panel is folded", async () => {
    renderApp();
    await waitFor(() => expect(names(section())).toEqual(["Researcher", "Writer"]));
    const contributors = section();
    const entry = contributors.querySelector<HTMLElement>('[data-worker="Writer"]')!;
    fireEvent.click(screen.getByRole("button", { name: /Collapse sidebar$/ }));
    await waitFor(() => expect(entry.closest("[hidden]")).not.toBeNull());
    // The same element: folding didn't remount it, so what it reports keeps counting.
    expect(entry.isConnected).toBe(true);
    expect(contributors.querySelector('[data-worker="Writer"]')).toBe(entry);
  });
});
