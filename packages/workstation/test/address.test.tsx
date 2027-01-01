// @vitest-environment happy-dom
/**
 * What is open survives a reload, a link and Back. A reload here is the app
 * drawn afresh on the same lab with nothing but the page's address: every
 * case asserts on what is drawn, never on the address alone, so an app that
 * writes the address and ignores it on load fails.
 */
import { lookOf } from "../src/lib/looks";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import type { Client } from "@flow-state-dev/client";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { codingTask, stubServer, TestProvider, POPUP_READ } from "./stub-server";
import { PopupView } from "../src/components/Popups";
import { scriptedServer, ScriptedProvider, rosterReadsBy, type ScriptedServer } from "./scripted-server";
import { setUiFills } from "./ui-fills";
import { readAddress, writeAddress, writeSettingsSection } from "../src/lib/address";

const fast = () => scriptedServer({ speed: 0.05 });

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const workers = () => screen.getByRole("navigation", { name: "Workers" });
const workerRow = (name: string) => workers().querySelector<HTMLElement>(`[data-worker="${name}"]`)!;
const params = () => new URLSearchParams(window.location.search);
const TASK = "Coding task: Fix the typo in the README's first line";

/** The app drawn afresh on the same lab and server, as a reload draws it: only the address carries over. */
function reload(adapter: ScriptedServer, client?: Client) {
  cleanup();
  render(<TestProvider server={adapter} client={client}><App /></TestProvider>);
}

/** Back, as the browser does it: the address moves, then `popstate` fires. */
async function back() {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("the page's address", () => {
  it("opens Plugins when a connector's service sends the browser back, and for no other state", () => {
    const state = "notes.0f8fad5b-d9cb-469f-a165-70867728950e";
    const opened = (search: string) => (window.history.replaceState(null, "", `/?${search}`), readAddress().screen);
    expect([opened(`state=${state}&code=abc`), opened(`state=${state}&error=access_denied`), opened(`state=${state}`), opened("state=other&code=abc")]).toEqual(["plugins", "plugins", undefined, undefined]);
  });

  it("reopens the teammate that was open, not the first, after a reload", async () => {
    const adapter = fast();
    render(<ScriptedProvider server={adapter}><App /></ScriptedProvider>);
    await waitFor(() => expect(workerRow("Lead").getAttribute("aria-current")).toBe("true"));
    // Each section loads on its own, so one can be drawn after another.
    await waitFor(() => expect(workerRow("Writer")).toBeTruthy());
    fireEvent.click(workerRow("Writer"));
    await screen.findByLabelText("Message Writer");

    reload(adapter);
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(workerRow("Writer").getAttribute("aria-current")).toBe("true");
    expect(workerRow("Lead").getAttribute("aria-current")).not.toBe("true");
  });

  it("opens on the lead, at the top of the list, when the roster names another teammate first", async () => {
    // The roster reads a teammate you hired or a plugin's ahead of the built-in team, and the groups arrive after it.
    const lab = fast();
    const client = rosterReadsBy(lab, async (_, read) => {
      const { value, ...rest } = (await read()) as { value: RosterEntry[] };
      return { ...rest, value: [...value].reverse() };
    });
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    expect(await screen.findByLabelText("Message Lead")).toBeTruthy();
    expect(workerRow("Lead").getAttribute("aria-current")).toBe("true");
    expect(workers().querySelector("[data-worker]")).toBe(workerRow("Lead"));
  });

  it("reopens the task popup that was open, after a reload", async () => {
    const adapter = fast();
    const { client } = stubServer({
      board: {
        "conversation:teammates.chief-of-staff": [
          codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Fix the typo in the README's first line", status: "running", detail: { answer: "Fixed the typo.", answerCut: false } }),
        ],
      },
    });
    render(<TestProvider server={adapter} client={client}><App /></TestProvider>);
    const panel = await screen.findByRole("complementary", { name: "Lead's panel" });
    fireEvent.click(await within(panel).findByRole("button", { name: `${TASK}, on Cursor` }, POPUP_READ));
    await screen.findByRole("dialog", { name: TASK }, POPUP_READ);

    reload(adapter, client);
    const popup = await screen.findByRole("dialog", { name: TASK }, POPUP_READ);
    expect(await within(popup).findByRole("region", { name: "Result" }, { timeout: 2000 })).toBeTruthy();
  });

  it("goes Back to the teammate that was open before", async () => {
    render(<ScriptedProvider server={fast()}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead");
    fireEvent.click(workerRow("Writer"));
    await screen.findByLabelText("Message Writer");
    fireEvent.click(workerRow("Researcher"));
    await screen.findByLabelText("Message Researcher");

    // Not the first teammate, which any fallback would land on: the one before.
    await back();
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
  });

  it("opens the first teammate on a link whose teammate and task are gone, and drops them from the address", async () => {
    window.history.replaceState(null, "", "/?worker=teammates.gone&session=session-gone&task=task-gone");
    render(<ScriptedProvider server={fast()}><App /></ScriptedProvider>);
    expect(await screen.findByLabelText("Message Lead")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(params().get("worker")).toBe("teammates.chief-of-staff"));
    expect(params().has("session")).toBe(false);
    expect(params().has("task")).toBe(false);
  });

  it("opens the first teammate on a link naming a worker that isn't listed", async () => {
    window.history.replaceState(null, "", "/?worker=teammates.plugin-builder");
    render(<ScriptedProvider server={fast()}><App /></ScriptedProvider>);
    expect(await screen.findByLabelText("Message Lead")).toBeTruthy();
    await waitFor(() => expect(params().get("worker")).toBe("teammates.chief-of-staff"));
  });

  it("closes a task popup whose task is gone, and keeps the teammate", async () => {
    const adapter = fast();
    render(<ScriptedProvider server={adapter}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead");
    fireEvent.click(workerRow("Writer"));
    await screen.findByLabelText("Message Writer");
    // Opened once, so the conversation's session is in the address to name.
    const session = adapter.conversationOf("teammates.writer");
    window.history.replaceState(null, "", `/?worker=teammates.writer&session=${session}&task=task-gone`);

    reload(adapter);
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    await waitFor(() => expect(params().has("task")).toBe(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(params().get("worker")).toBe("teammates.writer");
  });

  it("opens the teammate Back names, when Back comes before the roster is read", async () => {
    const lab = fast();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    // The roster's first read lands only once the test releases it.
    const client = rosterReadsBy(lab, (_, read) => held.then(read));
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    await act(async () => {
      window.history.pushState(null, "", "/?worker=teammates.writer");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await act(async () => release());
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(params().get("worker")).toBe("teammates.writer");
  });

  describe("a pick made before the roster is read", () => {
    /** The app with its first roster read held until `land`, and a sidebar item that opens a plugin's sheet. */
    function heldApp() {
      setUiFills([
        { slot: "sectionItems", key: "workers/spend", fields: { opens: "usage/spend" }, component: () => <span>Spend by teammate</span> },
        { slot: "sheets", key: "usage/spend", title: "Spend", component: () => <p>Lead spent $8.</p> },
      ]);
      const lab = fast();
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const client = rosterReadsBy(lab, (_, read) => held.then(read));
      const steps = window.history.length;
      render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
      return { land: () => act(async () => release()), stepsAdded: () => window.history.length - steps };
    }

    it("adds no Back step for the first teammate when a sheet, which the address doesn't name, was opened", async () => {
      const app = heldApp();
      fireEvent.click(await within(workers()).findByRole("button", { name: "Spend by teammate" }));
      await screen.findByRole("dialog", { name: "Spend" });
      await app.land();
      await waitFor(() => expect(params().get("worker")).toBe("teammates.chief-of-staff"));
      expect(app.stepsAdded()).toBe(0);
    });

    it("keeps the Back step for Settings, which the address names", async () => {
      const app = heldApp();
      fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
      await app.land();
      await waitFor(() => expect(params().get("screen")).toBe("settings"));
      expect(app.stepsAdded()).toBe(1);
    });
  });

  it("keeps a task popup open when it moves to a task in another conversation and back", async () => {
    // Each conversation's tasks arrive as soon as they are watched, so only a
    // popup that judges one conversation's task by another's rows drops it.
    const { client } = stubServer({
      board: {
        "session-a": [codingTask({ id: "task-a", assignee: "teammates.writer", title: "Draft the notes", status: "running" })],
        "session-b": [codingTask({ id: "task-b", assignee: "teammates.researcher", title: "Look it up", status: "running" })],
      },
    });
    const adapter = fast();
    const missing: string[] = [];
    const draw = (sessionId: string, taskId: string) => (
      <TestProvider server={adapter} client={client}>
        <PopupView popup={{ kind: "task", sessionId, taskId }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onClose={() => {}} onMissing={() => missing.push(taskId)} />
      </TestProvider>
    );
    const { rerender } = render(draw("session-a", "task-a"));
    await screen.findByRole("dialog", { name: /draft the notes/i });
    rerender(draw("session-b", "task-b"));
    await screen.findByRole("dialog", { name: /look it up/i });
    rerender(draw("session-a", "task-a"));
    await screen.findByRole("dialog", { name: /draft the notes/i });
    expect(missing).toEqual([]);
  });
});

describe("the Settings section in the address", () => {
  it("is kept while Settings is open and dropped when anything else opens, so it never reopens a section elsewhere", () => {
    writeAddress({ worker: "w", screen: "settings" }, "replace");
    writeSettingsSection("accounts");
    writeAddress({ worker: "w", screen: "settings" }, "replace");
    expect(params().get("section")).toBe("accounts");
    writeAddress({ worker: "w", screen: "plugins" }, "replace");
    expect(params().get("section")).toBeNull();
    writeAddress({ worker: "w", screen: "settings" }, "replace");
    writeSettingsSection("coding");
    writeAddress({ worker: "w" }, "replace");
    expect(params().get("section")).toBeNull();
  });
});
