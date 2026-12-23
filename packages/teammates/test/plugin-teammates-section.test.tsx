// @vitest-environment happy-dom
/**
 * The teammates plugins added are in one section of the sidebar, From plugins, under each plugin's
 * name, so installing one never moves or buries the user's own team. The section folds away, and
 * while it is folded its header still says that someone in it waits on you.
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
const section = () => within(sidebar()).getByTestId("sidebar-plugins");
const toggle = () => within(section()).getByRole("button", { name: /^From plugins/ });
const names = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker);

function renderApp(plugins: Record<string, string>) {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05, plugins })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

describe("the teammates plugins added", () => {
  it("are under their plugin's name after the user's own team, each once", async () => {
    renderApp({ "teammates.writer": "field-crew" });
    await waitFor(() => expect(names(section())).toEqual(["Writer"]));
    expect(within(section()).getByRole("list", { name: "Field Crew" })).toBeTruthy();
    expect(within(section()).getByRole("heading", { name: "Field Crew" })).toBeTruthy();
    expect(names(sidebar())).toEqual(["Lead", "Researcher", "Writer"]);
  });

  it("have no section while no plugin added one", async () => {
    renderApp({});
    await waitFor(() => expect(names(within(sidebar()).getByTestId("sidebar-contributors"))).toEqual(["Researcher", "Writer"]));
    expect(within(sidebar()).queryByTestId("sidebar-plugins")).toBeNull();
  });

  it("say on the folded header that one of them waits on you", async () => {
    renderApp({ "teammates.writer": "field-crew" });
    await waitFor(() => expect(names(section())).toEqual(["Writer"]));
    fireEvent.click(section().querySelector<HTMLElement>('[data-worker="Writer"]')!);
    const box = await screen.findByLabelText("Message Writer");
    await act(async () => {
      fireEvent.change(box, { target: { value: "Publish the draft." } });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    await waitFor(() => expect(section().querySelector("[data-needs-you]")).toBeTruthy());
    expect(within(toggle()).queryByText("you")).toBeNull();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(within(toggle()).getByText("you")).toBeTruthy();
  });

  it("are stepped to where the sidebar draws them: after everyone else", async () => {
    renderApp({ "teammates.researcher": "field-crew" });
    await waitFor(() => expect(names(section())).toEqual(["Researcher"]));
    await screen.findByLabelText("Message Lead");
    fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true });
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true });
    expect(await screen.findByLabelText("Message Researcher")).toBeTruthy();
  });
});
