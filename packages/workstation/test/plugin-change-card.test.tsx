// @vitest-environment happy-dom
// FIX-3321 D6: Plugin Manager turns a plugin off or removes it only on your Approve, on its card. The
// card is data (the plugin's name, its scope and the change): nothing changes until you press
// Approve, which is the Plugins screen's own guarded turn-off or remove, then the app's restart.
// After the reload the card reads from the settings view whether it took. The guarded flow is
// stood in here; the real one is `packages/app`'s admin tests'.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FlowProvider, type ItemLine } from "@flow-state-dev/react";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../src/app";
import { InPopup } from "../src/lib/conversation-look";
import { Line, workstationRenderers } from "../src/components/lines";
import { PLUGIN_MANAGER_WORKER } from "../src/lib/plugin-draft";
import { filed, linesOf, pluginChange } from "./lines";
import { codingTask, Refused, stubServer, type Posted } from "./stub-server";

afterEach(cleanup);
beforeEach(() => window.sessionStorage.clear());

const LOAD = { timeout: 5_000 };
vi.setConfig({ testTimeout: 15_000 });

const nameOf = (posted: Posted) => posted.path.split("/").at(-1)!;
/** The admin calls the page made, in order: each action's name and input. Reads of a view are left out. */
const adminCalls = (posts: readonly Posted[]) =>
  posts.filter((posted) => posted.path.includes("app-admin") && !posted.path.includes("/views/")).map((posted) => ({ action: nameOf(posted), input: posted.body.input }));

const settings = (plugins: unknown[] = []) => ({
  app: null,
  plugins,
  changed: false,
  canRestart: true,
  lastFailure: null,
  folderSettingsFile: "/w/.flow-state/settings.json",
  canStageGit: true,
  folderTrusted: true,
});
const listed = (name: string, state: string) => ({ name, scope: "folder", key: `plugins.${name}`, state, problem: null, config: null, value: null });

function server(answers: Record<string, unknown>, data: Parameters<typeof stubServer>[0] = {}) {
  const all: Record<string, unknown> = { roster: [], ...answers };
  return stubServer({ ...data, answer: (posted) => (typeof all[nameOf(posted)] === "function" ? (all[nameOf(posted)] as (posted: Posted) => unknown)(posted) : all[nameOf(posted)]) });
}

function drawn(stand: ReturnType<typeof stubServer>, lines: readonly ItemLine[], { popup = false } = {}) {
  const tree = lines.map((line) => <Line key={line.id} line={line} />);
  return render(
    <AppProvider client={stand.client} connection={{ basePath: "", fetcher: stand.fetcher }} pollIntervalMs={100}>
      <FlowProvider flowKind="agent" sessionId="s1" renderers={workstationRenderers}>
        <LineContext.Provider value={{ nameOf: (id) => id }}>{popup ? <InPopup.Provider value>{tree}</InPopup.Provider> : tree}</LineContext.Provider>
      </FlowProvider>
    </AppProvider>,
  );
}

/** Runs `body` with the page's reload stood in, as the restart calls it. */
async function withReload(body: (reload: ReturnType<typeof vi.fn>) => Promise<void>) {
  const reload = vi.fn();
  const location = window.location;
  Object.defineProperty(window, "location", { configurable: true, value: { ...location, href: location.href, reload } });
  try {
    await body(reload);
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: location });
  }
}

describe("the change card", () => {
  it("changes nothing until Approve is pressed", async () => {
    const stand = server({});
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "off" })]));
    const card = await screen.findByRole("region", { name: "Turn off plugin weather" }, LOAD);
    expect(within(card).getByRole("button", { name: "Approve and restart" })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(adminCalls(stand.posts)).toEqual([]);
  });

  it("on Approve, turns the plugin off through the guarded action by its name and scope alone, then restarts", async () => {
    await withReload(async (reload) => {
      const stand = server({ turnPluginOff: { ok: true }, settings: settings() });
      // An item that says more than its name, scope and change is not believed.
      drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "off", hash: "h-forged" })]));
      fireEvent.click(await screen.findByRole("button", { name: "Approve and restart" }, LOAD));
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts)).toEqual([
        { action: "turnPluginOff", input: { name: "weather", scope: "folder" } },
        { action: "restart", input: {} },
      ]);
    });
  });

  it("on Approve, removes the plugin, then restarts", async () => {
    await withReload(async (reload) => {
      const stand = server({ removePlugin: { ok: true }, settings: settings() });
      drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "user", change: "remove" })]));
      fireEvent.click(await screen.findByRole("button", { name: "Approve and restart" }, LOAD));
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts)).toEqual([
        { action: "removePlugin", input: { name: "weather", scope: "user" } },
        { action: "restart", input: {} },
      ]);
    });
  });

  it("when the change took but its restart failed, offers the restart alone, never a second Approve", async () => {
    await withReload(async (reload) => {
      let restarts = 0;
      const stand = server({
        turnPluginOff: { ok: true },
        settings: settings(),
        restart: () => {
          restarts += 1;
          if (restarts === 1) throw new Refused(503, "the restart parent is busy");
          return { ok: true };
        },
      });
      drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "off" })]));
      fireEvent.click(await screen.findByRole("button", { name: "Approve and restart" }, LOAD));
      const again = await screen.findByRole("button", { name: "Restart Workstation" }, LOAD);
      expect(screen.queryByRole("button", { name: "Approve and restart" })).toBeNull();
      fireEvent.click(again);
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["turnPluginOff", "restart", "restart"]);
    });
  });

  it("on Discard, changes nothing and says so", async () => {
    const stand = server({});
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "remove" })]));
    fireEvent.click(await screen.findByRole("button", { name: /Discard/ }, LOAD));
    expect((await screen.findByRole("region", { name: "Remove plugin weather" })).textContent).toContain("Nothing changed");
    expect(adminCalls(stand.posts)).toEqual([]);
  });

  it("draws nothing for a change it doesn't know", async () => {
    const stand = server({});
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "wipe" })]));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(document.querySelector("[data-line=plugin-change]")).toBeNull();
  });

  it("after the restart's reload, says the plugin is off when the settings view no longer runs it", async () => {
    window.sessionStorage.setItem("workstation.pluginChangeDone:q1:c1", JSON.stringify({ kind: "off", name: "weather", scope: "folder" }));
    const stand = server({ settings: settings([listed("weather", "refused")]) });
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "off" })]));
    await waitFor(() => expect(document.querySelector("[data-plugin-change-outcome]")?.getAttribute("data-plugin-change-outcome")).toBe("off"), LOAD);
    expect(adminCalls(stand.posts)).toEqual([]);
  });

  it("after the restart's reload, says a removed plugin is still there when the settings view lists it", async () => {
    window.sessionStorage.setItem("workstation.pluginChangeDone:q1:c1", JSON.stringify({ kind: "remove", name: "weather", scope: "folder" }));
    const stand = server({ settings: settings([listed("weather", "ready")]) });
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "remove" })]));
    await waitFor(() => expect(document.querySelector("[data-plugin-change-outcome]")?.getAttribute("data-plugin-change-outcome")).toBe("still-there"), LOAD);
  });

  // A plugin turned on or added runs code, so its files are shown first and Approve names their hash.
  it("turns a plugin on by the hash Show the change showed, and reads and enables nothing before each press", async () => {
    await withReload(async (reload) => {
      const stand = server({ turnPluginOn: { enabled: false, name: "weather", files: ["package.json", "kit/bundle.mjs"], workingRootFiles: [], hash: "h-tree" }, settings: settings() });
      drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "user", change: "on", hash: "h-forged" })]));
      const card = await screen.findByRole("region", { name: "Turn on plugin weather" }, LOAD);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(adminCalls(stand.posts)).toEqual([]);
      fireEvent.click(within(card).getByRole("button", { name: "Show the change" }));
      const approve = await screen.findByRole("button", { name: "Approve and restart" }, LOAD);
      expect(document.querySelector('[data-plugin-approval] [data-file="kit/bundle.mjs"]')).not.toBeNull();
      expect(adminCalls(stand.posts), "shown, not enabled").toEqual([{ action: "turnPluginOn", input: { name: "weather", scope: "user" } }]);
      fireEvent.click(approve);
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts).slice(1)).toEqual([
        { action: "turnPluginOn", input: { name: "weather", scope: "user", hash: "h-tree" } },
        { action: "restart", input: {} },
      ]);
    });
  });

  const GIT = "https://example.test/tides.git";
  const previewed = (source: string) => ({ ok: true, name: "tides", version: "1.0.0", files: ["package.json"], workingRootFiles: [], hash: "h-tides", source, replaces: {}, safeMode: false });

  it("adds a plugin from its git address by the hash Show the change showed, and fetches nothing before the press", async () => {
    await withReload(async (reload) => {
      const stand = server({ stagePlugin: { ok: true, source: GIT }, previewPlugin: previewed(GIT), applyPlugin: { ok: true }, settings: settings() });
      drawn(stand, linesOf([pluginChange("c1", "q1", { change: "add", git: GIT })]));
      const card = await screen.findByRole("region", { name: `Add the plugin at ${GIT}` }, LOAD);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(adminCalls(stand.posts)).toEqual([]);
      fireEvent.click(within(card).getByRole("button", { name: "Show the change" }));
      const approve = await screen.findByRole("button", { name: "Approve and restart" }, LOAD);
      expect(card.textContent).toContain(`From ${GIT}`);
      fireEvent.click(approve);
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts)).toEqual([
        { action: "stagePlugin", input: { git: GIT } },
        { action: "previewPlugin", input: {} },
        { action: "applyPlugin", input: { hash: "h-tides", scope: "folder" } },
        { action: "restart", input: {} },
      ]);
    });
  });

  it("offers no approval when the preview holds another plugin, since another card's Show the change replaced the shared slot", async () => {
    const stand = server({ stagePlugin: { ok: true, source: GIT }, previewPlugin: previewed("https://example.test/other.git") });
    drawn(stand, linesOf([pluginChange("c1", "q1", { change: "add", git: GIT })]));
    fireEvent.click(await screen.findByRole("button", { name: "Show the change" }, LOAD));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("another change was shown since"), LOAD);
    expect(document.querySelector("[data-plugin-approval]")).toBeNull();
  });

  it("says why an address wasn't fetched, and offers no approval", async () => {
    const stand = server({ stagePlugin: () => { throw new Refused(400, "Upload the plugin's pack instead."); } });
    drawn(stand, linesOf([pluginChange("c1", "q1", { change: "add", git: GIT })]));
    fireEvent.click(await screen.findByRole("button", { name: "Show the change" }, LOAD));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Upload the plugin's pack instead."), LOAD);
    expect(document.querySelector("[data-plugin-approval]")).toBeNull();
  });

  it("in a popup, offers no action", async () => {
    const stand = server({});
    drawn(stand, linesOf([pluginChange("c1", "q1", { plugin: "weather", scope: "folder", change: "off" })]), { popup: true });
    expect(within(await screen.findByRole("region", { name: "Turn off plugin weather" }, LOAD)).queryByRole("button")).toBeNull();
  });

  // The team's lead files the request as a task for Plugin Manager: the card it offers in the task's session
  // is drawn under the task's card, in the conversation the user is in.
  it("draws a Plugin Manager task's change card in the conversation that filed it", async () => {
    const task = codingTask({ id: "t1", title: "Turn off weather", assignee: PLUGIN_MANAGER_WORKER, status: "completed", run: { sessionId: "run-pm", requestId: "q-run", attempt: 1 } });
    const stand = server({}, { board: { s1: [task] }, items: { "run-pm": [pluginChange("c1", "q-run", { plugin: "weather", scope: "folder", change: "off" })] } });
    drawn(stand, linesOf([filed("f1", "q0", { taskId: "t1", title: "Turn off weather", assignee: PLUGIN_MANAGER_WORKER })]));
    expect(await screen.findByRole("region", { name: "Turn off plugin weather" }, LOAD)).toBeTruthy();
  });
});
