// @vitest-environment happy-dom
/**
 * The sidebar's two lists. Each teammate is in the one its own `userSession` names, wherever it came
 * from and whatever it hands on, and only the picked list shows. The ones plugins added are at
 * the end of either list under their plugin's name, so installing one never moves or buries the
 * user's own team, and the section's folded header still says that someone in it waits on you.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { teammateLists } from "../src/lib/roster";
import { rosterEntry, scriptedServer, type ScriptedOptions } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => window.localStorage.clear());

const LEAD = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
const WRITER = "teammates.writer";

function renderApp(options: ScriptedOptions = {}) {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05, ...options })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}

const sidebar = () => screen.getByRole("navigation", { name: "Workers" });
const list = (name: "default" | "sessions") => sidebar().querySelector<HTMLElement>(`[data-${name}-sidebar]`)!;
/** The names drawn as worker entries under `root`, shown or not. */
const names = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-worker]")].map((el) => el.dataset.worker);
/** The names a viewer can see: a closed list and a folded section keep their entries mounted but hidden. */
const shown = () => [...sidebar().querySelectorAll<HTMLElement>("[data-worker]")].filter((el) => el.closest("[hidden]") === null).map((el) => el.dataset.worker);
const pickTab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Rail" })).getByRole("button", { name }));
const entry = (name: string) => sidebar().querySelector<HTMLElement>(`[data-worker="${name}"]`)!;

async function publish() {
  fireEvent.click(entry("Writer"));
  const box = await screen.findByLabelText("Message Writer");
  await act(async () => {
    fireEvent.change(box, { target: { value: "Publish the draft." } });
    fireEvent.keyDown(box, { key: "Enter" });
  });
  await waitFor(() => expect(entry("Writer").querySelector("[data-needs-you]")).toBeTruthy());
}

describe("which list a teammate is in", () => {
  const ids = (from: Record<string, string> = {}) => {
    const lists = teammateLists([rosterEntry({ id: "a", userSession: "ongoing" }), rosterEntry({ id: "b" }), rosterEntry({ id: "c", userSession: "ongoing" }), rosterEntry({ id: "d" })], from);
    return Object.fromEntries(Object.entries(lists).map(([key, each]) => [key, each.all.map((w) => w.id)]));
  };

  it("is the one its setting names, a plugin's teammate's too, after the user's own", () => {
    expect(ids()).toEqual({ "direct-reports": ["a", "c"], sessions: ["b", "d"] });
    expect(ids({ a: "crew", b: "crew" })).toEqual({ "direct-reports": ["c", "a"], sessions: ["d", "b"] });
  });
});

describe("the two lists", () => {
  it("put a teammate that hands nothing on under Direct Reports and one that does under Sessions, when each says so", async () => {
    // Lead hands work on and Writer doesn't: a list drawn from who delegates gets both wrong.
    renderApp({ userSessions: { [LEAD]: "as-needed", [WRITER]: "ongoing" } });
    await waitFor(() => expect(names(list("default"))).toEqual(["Writer"]));
    expect(names(list("sessions"))).toEqual(["Lead", "Researcher"]);
  });

  it("show one at a time, the one picked on the rail, after a reload too", async () => {
    renderApp();
    await waitFor(() => expect(shown()).toEqual(["Lead"]));
    pickTab("Sessions");
    expect(shown()).toEqual(["Researcher", "Writer"]);
    cleanup();
    renderApp();
    await waitFor(() => expect(shown()).toEqual(["Researcher", "Writer"]));
    pickTab("Direct Reports");
    expect(shown()).toEqual(["Lead"]);
  });

  it("open on Direct Reports for someone whose open list was the one Team", async () => {
    window.localStorage.setItem("workstation.openSidebar", "team");
    renderApp();
    await waitFor(() => expect(shown()).toEqual(["Lead"]));
  });

  it("say how a teammate gets there while none of the user's own is in one", async () => {
    renderApp({ userSessions: { [RESEARCHER]: "ongoing", [WRITER]: "ongoing" } });
    await waitFor(() => expect(shown()).toEqual(["Lead", "Researcher", "Writer"]));
    pickTab("Sessions");
    expect(within(list("sessions")).getByText(/A teammate you hire starts here/)).toBeTruthy();
  });

  it("opens the list a new teammate is in, picked in the form", async () => {
    renderApp();
    await waitFor(() => expect(shown()).toEqual(["Lead"]));
    const hire = async (name: string, as?: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Hire a teammate" }));
      const form = await screen.findByRole("form", { name: "Hire a teammate" });
      fireEvent.change(within(form).getByLabelText("Teammate name"), { target: { value: name } });
      fireEvent.change(within(form).getByLabelText("Teammate role"), { target: { value: "Helps" } });
      if (as !== undefined) fireEvent.change(within(form).getByLabelText("List for the new teammate"), { target: { value: as } });
      await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Hire" })));
      await screen.findByLabelText(`Message ${name}`);
    };
    await hire("scout");
    expect(shown()).toEqual(["Researcher", "Writer", "scout"]);
    await hire("deputy", "ongoing");
    expect(shown()).toEqual(["Lead", "deputy"]);
  });

  it("move a teammate when Edit changes its list", async () => {
    renderApp();
    await waitFor(() => expect(names(list("sessions"))).toEqual(["Researcher", "Writer"]));
    fireEvent.contextMenu(entry("Writer"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const form = await screen.findByRole("form", { name: "Edit Writer" });
    expect((within(form).getByLabelText("List for Writer") as HTMLSelectElement).value).toBe("as-needed");
    fireEvent.change(within(form).getByLabelText("List for Writer"), { target: { value: "ongoing" } });
    await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(names(list("default"))).toEqual(["Lead", "Writer"]));
    expect(names(list("sessions"))).toEqual(["Researcher"]);
  });
});

describe("the teammates plugins added", () => {
  const plugins = { [LEAD]: "newsroom", [WRITER]: "field-crew" };
  const section = () => within(sidebar()).getByTestId("sidebar-sessions-plugins");
  const toggle = () => within(section()).getByRole("button", { name: /^From plugins/ });

  it("are at the end of the list each is in, under its plugin's name", async () => {
    renderApp({ plugins });
    await waitFor(() => expect(names(section())).toEqual(["Writer"]));
    pickTab("Sessions");
    expect(within(section()).getByRole("list", { name: "Field Crew" })).toBeTruthy();
    expect(names(list("sessions"))).toEqual(["Researcher", "Writer"]);
    await waitFor(() => expect(names(within(list("default")).getByTestId("sidebar-plugins"))).toEqual(["Lead"]));
  });

  it("have no section while no plugin added one", async () => {
    renderApp();
    await waitFor(() => expect(names(list("sessions"))).toEqual(["Researcher", "Writer"]));
    expect(sidebar().querySelector('[data-testid$="plugins"]')).toBeNull();
  });

  it("say on the folded header that one of them waits on you", async () => {
    renderApp({ plugins });
    await waitFor(() => expect(names(section())).toEqual(["Writer"]));
    pickTab("Sessions");
    await publish();
    expect(within(toggle()).queryByText("you")).toBeNull();
    fireEvent.click(toggle());
    expect(shown()).toEqual(["Researcher"]);
    expect(within(toggle()).getByText("you")).toBeTruthy();
  });

  it("are stepped to where the open list draws them: after everyone else", async () => {
    renderApp({ plugins: { [RESEARCHER]: "field-crew" } });
    await waitFor(() => expect(names(list("sessions"))).toEqual(["Writer", "Researcher"]));
    pickTab("Sessions");
    fireEvent.click(entry("Writer"));
    await screen.findByLabelText("Message Writer");
    fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true });
    expect(await screen.findByLabelText("Message Researcher")).toBeTruthy();
  });
});
