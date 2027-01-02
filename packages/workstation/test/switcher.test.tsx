// @vitest-environment happy-dom
/**
 * ⌘K is how a person gets anywhere, and how they tell the lead something without leaving what they
 * are reading. Each case fails if a result lands in the wrong group, if narrowing leaves another
 * group's results in, or if a line written after `>` is sent twice, sent elsewhere, or lost.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer, ScriptedProvider, type ScriptedServer } from "./scripted-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  setUiFills([]);
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const WRITER = "teammates.writer";
const workers = () => screen.getByRole("navigation", { name: "Workers" });
const press = (key: string, init: KeyboardEventInit = {}, on: Element = document.activeElement ?? document.body) => act(() => void fireEvent.keyDown(on, { key, ...init }));
const palette = async () => {
  press("k", { metaKey: true });
  return screen.findByRole<HTMLInputElement>("combobox");
};
const options = () => screen.getAllByRole("option").map((option) => option.querySelector(".font-medium")!.textContent);
const groups = () => [...document.querySelectorAll("[cmdk-group]:not([hidden]) [cmdk-group-heading]")].map((heading) => heading.textContent);
const scope = () => within(screen.getByRole("group", { name: "Show" })).getByRole("button", { pressed: true }).textContent;

async function openApp(server: ScriptedServer) {
  render(<ScriptedProvider server={server}><App /></ScriptedProvider>);
  await screen.findByLabelText("Message Lead");
}

describe("⌘K's results", () => {
  it("come in a group each, and Tab narrows them to one, keeping what was typed", async () => {
    setUiFills([{ slot: "pages", key: "contracts", title: "Writs", component: () => null }]);
    const server = scriptedServer({ speed: 0.05 });
    server.startSession(WRITER, "Writing the release notes");
    await openApp(server);
    await screen.findByRole("button", { name: "Writs" });
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    await within(workers()).findByText("Writing the release notes", undefined, { timeout: 5_000 });
    const input = await palette();
    expect(groups()).toEqual(["Teammates", "Sessions", "Pages", "Actions"]);
    // Nothing typed: each group narrowed to still has its first result marked for Enter.
    for (const first of ["Lead", "Writing the release notes", "Writs", "Lead"]) {
      press("Tab", {}, input);
      await waitFor(() => expect(screen.getByRole("option", { selected: true }).querySelector(".font-medium")!.textContent).toBe(first));
    }
    expect(scope()).toBe("All");
    press("Tab", { shiftKey: true }, input);
    await waitFor(() => expect(options()).toEqual(["Writs", "Plugins", "Settings"]));
    press("Tab", {}, input);
    fireEvent.change(input, { target: { value: "writ" } });
    await waitFor(() => expect(groups()).toEqual(["Teammates", "Sessions", "Pages"]));
    press("Tab", {}, input);
    expect(scope()).toBe("Teammates");
    await waitFor(() => expect(options()).toEqual(["Writer"]));
    press("Tab", {}, input);
    await waitFor(() => expect(options()).toEqual(["Writing the release notes", "Main"]));
    press("Tab", {}, input);
    await waitFor(() => expect(options()).toEqual(["Writs"]));
    press("Tab", {}, input);
    expect(scope()).toBe("All");
    press("Tab", { shiftKey: true }, input);
    expect(scope()).toBe("Pages");
    press("Tab", { shiftKey: true }, input);
    expect(input.value).toBe("writ");
    // Enter takes the first of what is left: nothing of the group before is still picked.
    await waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toContain("Writing the release notes"));
    press("Enter", {}, input);
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
  });

  it("finds a session by its teammate and its name together", async () => {
    const server = scriptedServer({ speed: 0.05 });
    server.startSession(WRITER, "Release notes");
    server.startSession(WRITER, "Pricing page");
    await openApp(server);
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    await within(workers()).findByText("Pricing page", undefined, { timeout: 5_000 });
    fireEvent.change(await palette(), { target: { value: "writer notes" } });
    await waitFor(() => expect(options()).toEqual(["Release notes"]));
  });
});

describe("⌘K's pages", () => {
  it("hold Workstation's own screens with no plugin installed, and picking one puts the cursor in it", async () => {
    await openApp(scriptedServer({ speed: 0.05 }));
    for (const title of ["Plugins", "Settings"]) {
      const input = await palette();
      expect(groups()).toEqual(["Teammates", "Pages", "Actions"]);
      fireEvent.change(input, { target: { value: title.toLowerCase() } });
      await waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toBe(title));
      press("Enter", {}, input);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main", { name: title })));
    }
  });
});

describe("> in ⌘K", () => {
  /** On Writer, with the line box open. */
  async function write(server: ScriptedServer) {
    await openApp(server);
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    fireEvent.click(within(workers()).getByRole("button", { name: /^Writer/ }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Message Writer")));
    fireEvent.change(await palette(), { target: { value: ">" } });
    const box = within(screen.getByRole("dialog")).getByLabelText<HTMLTextAreaElement>("Message Lead");
    expect(document.activeElement).toBe(box);
    return box;
  }

  it("sends the lead a line with Enter, once, and leaves you where you were", async () => {
    const server = scriptedServer({ speed: 0.05 });
    const box = await write(server);
    press("Enter", {}, box);
    expect(server.sends).toEqual([]);
    fireEvent.change(box, { target: { value: "Move the launch to Friday" } });
    press("Enter", {}, box);
    press("Enter", {}, box);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sends.map(({ sessionId, text }) => ({ sessionId, text }))).toEqual([{ sessionId: server.conversationOf(LEAD), text: "Move the launch to Friday" }]);
    expect(screen.getByText("Sent to Lead")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Message Writer")));
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(await screen.findByLabelText("Message Lead")).toBeTruthy();
    expect(screen.queryByText("Sent to Lead")).toBeNull();
  });

  it("sends and opens the lead's conversation with ⌘Enter", async () => {
    const server = scriptedServer({ speed: 0.05 });
    const box = await write(server);
    fireEvent.change(box, { target: { value: "What is left?" } });
    press("Enter", { metaKey: true }, box);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Message Lead")));
    expect(server.sends).toHaveLength(1);
  });

  it("doesn't open the conversation once you closed the box while the line was going", async () => {
    const server = scriptedServer({ speed: 0.05 });
    const box = await write(server);
    let land!: () => void;
    server.holdDoor(() => new Promise((resolve) => (land = resolve)));
    fireEvent.change(box, { target: { value: "What is left?" } });
    press("Enter", { metaKey: true }, box);
    await waitFor(() => expect(land).toBeTruthy());
    press("Escape", {}, box);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => land());
    expect(await screen.findByText("Sent to Lead")).toBeTruthy();
    expect(screen.getByLabelText("Message Writer")).toBeTruthy();
  });

  it("keeps the words when the send fails, and says so even after you closed it", async () => {
    const server = scriptedServer({ speed: 0.05 });
    const box = await write(server);
    server.holdDoor(async () => { throw new Error("the server is away"); });
    fireEvent.change(box, { target: { value: "Move the launch" } });
    press("Enter", {}, box);
    expect((await within(screen.getByRole("dialog")).findByRole("alert")).textContent).toContain("the server is away");
    expect(box.value).toBe("Move the launch");

    let fail!: (error: Error) => void;
    server.holdDoor(() => new Promise((_, reject) => (fail = reject)));
    press("Enter", {}, box);
    await waitFor(() => expect(fail).toBeTruthy());
    press("Escape", {}, box);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => fail(new Error("the line dropped")));
    expect(screen.getByText(/Not sent to Lead: .*the line dropped/)).toBeTruthy();
    server.holdDoor(undefined);
    fireEvent.change(await palette(), { target: { value: ">" } });
    expect(within(screen.getByRole("dialog")).getByLabelText<HTMLTextAreaElement>("Message Lead").value).toBe("Move the launch");
    // A line pasted over the kept one goes after it: neither is lost, and the cursor is at the end.
    press("k", { metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.change(await palette(), { target: { value: "> Ship it" } });
    const kept = within(screen.getByRole("dialog")).getByLabelText<HTMLTextAreaElement>("Message Lead");
    expect(kept.value).toBe("Move the launch\n\nShip it");
    expect(kept.selectionStart).toBe(kept.value.length);
  });

  it("takes a whole pasted line, and Backspace in an empty box goes back to the search", async () => {
    await openApp(scriptedServer({ speed: 0.05 }));
    fireEvent.change(await palette(), { target: { value: "> Ship it" } });
    const box = within(screen.getByRole("dialog")).getByLabelText<HTMLTextAreaElement>("Message Lead");
    expect(box.value).toBe("Ship it");
    press("Backspace", {}, box);
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(box, { target: { value: "" } });
    press("Backspace", {}, box);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
  });
});
