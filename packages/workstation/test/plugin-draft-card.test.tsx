// @vitest-environment happy-dom
// FIX-3161 D1: you approve a plugin Plugin Manager wrote on its card, in the conversation you asked
// in. The card is data (the draft's name and scope): nothing is staged until you press *Show the
// change*, what it draws comes from the guarded preview's answer and never from its item, Apply
// waits for your tick while the code reaches outside Workstation, and Apply is the app kit's one
// Apply by the hash shown, then the app's restart. After the reload, the card reads how the
// restart went from the settings view. The guarded flow is stood in here; the real one is
// `packages/app`'s admin tests', and a real browser's against `flow-state start` the goal check's.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FlowProvider, type ItemLine } from "@flow-state-dev/react";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../src/app";
import { InPopup } from "../src/lib/conversation-look";
import { Line, workstationRenderers } from "../src/components/lines";
import { PLUGIN_MANAGER_WORKER } from "../src/lib/plugin-draft";
import { filed, linesOf, pluginDraft } from "./lines";
import { codingTask, Refused, stubServer, type Posted } from "./stub-server";

afterEach(cleanup);
beforeEach(() => window.sessionStorage.clear());

const LOAD = { timeout: 5_000 };
vi.setConfig({ testTimeout: 15_000 });

/** A guarded action's or view's name, from the path the page posted to. */
const nameOf = (posted: Posted) => posted.path.split("/").at(-1)!;
/** The admin calls the page made, in order: each action's name and input. Reads of a view are left out. */
const adminCalls = (posts: readonly Posted[]) =>
  posts.filter((posted) => posted.path.includes("app-admin") && !posted.path.includes("/views/")).map((posted) => ({ action: nameOf(posted), input: posted.body.input }));

const REACHES = {
  network: [{ what: "calls fetch on api.example.test", file: "kit/index.ts", line: 7 }],
  machine: [],
  env: [],
  libraries: [],
};
const NOTHING = { network: [], machine: [], env: [], libraries: [] };

/** The preview's answer for the staged draft `time-teller`, at hash `h-shown`, reaching `reach`. */
const shown = (reach: typeof REACHES | typeof NOTHING) => ({
  ok: true,
  name: "time-teller",
  version: "0.1.0",
  files: ["package.json", "workers/clock/WORKER.md"],
  workingRootFiles: [],
  hash: "h-shown",
  source: "draft time-teller",
  replaces: {},
  draft: {
    name: "time-teller",
    scope: "folder",
    base: null,
    changes: [{ path: "workers/clock/WORKER.md", status: "added", patch: "+---\n+name: Clock\n+---", cut: false, builtHere: false }],
    reach,
  },
});

/** The settings view's answer: `plugins` listed, and `lastFailure`. */
const settings = (plugins: unknown[] = [], lastFailure: unknown = null) => ({
  app: null,
  plugins,
  changed: false,
  canRestart: true,
  lastFailure,
  folderSettingsFile: "/w/.flow-state/settings.json",
  canStageGit: true,
  folderTrusted: true,
});
const listed = (name: string, state: string) => ({ name, scope: "folder", key: `plugins.${name}`, state, problem: null, config: null, value: null });

/** A stand-in answering the guarded flow and the settings view as `answers` says, by name. */
function server(answers: Record<string, unknown>, data: Parameters<typeof stubServer>[0] = {}) {
  // The roster view answers no one: a filed task's card asks it whether its worker codes.
  const all: Record<string, unknown> = { roster: [], ...answers };
  return stubServer({ ...data, answer: (posted) => (typeof all[nameOf(posted)] === "function" ? (all[nameOf(posted)] as (posted: Posted) => unknown)(posted) : all[nameOf(posted)]) });
}

/** `lines` drawn as conversation `sessionId` draws them, on the page's one client (the stand-in's). */
function drawn(stand: ReturnType<typeof stubServer>, lines: readonly ItemLine[], { sessionId = "s1", popup = false } = {}) {
  const tree = lines.map((line) => <Line key={line.id} line={line} />);
  return render(
    <AppProvider client={stand.client} connection={{ basePath: "", fetcher: stand.fetcher }} pollIntervalMs={100}>
      <FlowProvider flowKind="agent" sessionId={sessionId} renderers={workstationRenderers}>
        <LineContext.Provider value={{ nameOf: (id) => id }}>{popup ? <InPopup.Provider value>{tree}</InPopup.Provider> : tree}</LineContext.Provider>
      </FlowProvider>
    </AppProvider>,
  );
}

/** The draft card the conversation draws for `time-teller`. */
const card = () => screen.findByRole("region", { name: "Plugin draft time-teller" }, LOAD);

describe("the draft card", () => {
  it("stages nothing until Show the change is pressed", async () => {
    const stand = server({ previewPlugin: shown(NOTHING) });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    const drawnCard = await card();
    expect(within(drawnCard).getByRole("button", { name: "Show the change" })).toBeTruthy();
    // Long enough for any read on render to have gone out.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(adminCalls(stand.posts)).toEqual([]);
    expect(drawnCard.querySelector("[data-plugin-approval]")).toBeNull();
  });

  it("on Show the change, stages the draft through the guarded stage and draws the approval from the preview's answer, never from its item", async () => {
    const stand = server({ stagePlugin: { ok: true, source: "draft time-teller" }, previewPlugin: shown(NOTHING) });
    // An item that says more than its name and scope is not believed: the hash Apply names is the preview's.
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder", hash: "h-forged" })]));
    fireEvent.click(within(await card()).getByRole("button", { name: "Show the change" }));
    const approval = await waitFor(() => {
      const found = document.querySelector("[data-plugin-approval]");
      if (found === null) throw new Error("no approval yet");
      return found as HTMLElement;
    }, LOAD);
    expect(adminCalls(stand.posts)).toEqual([
      { action: "stagePlugin", input: { draft: "time-teller", scope: "folder" } },
      { action: "previewPlugin", input: {} },
    ]);
    expect(approval.querySelector("[data-hash]")?.getAttribute("data-hash")).toBe("h-shown");
    expect(approval.textContent).not.toContain("h-forged");
    expect(approval.querySelector("[data-reach-none]")?.textContent).toBe("Reaches nothing outside Workstation");
    expect(approval.querySelector('[data-file="workers/clock/WORKER.md"] pre')?.textContent).toContain("+name: Clock");
    // The same draft, on the Plugins screen: the preview the slot now holds.
    const link = within(await card()).getByRole("link", { name: /Plugins screen/ }) as HTMLAnchorElement;
    expect(new URL(link.href).searchParams.get("screen")).toBe("plugins");
    expect(new URL(link.href).searchParams.get("plugins")).toBe("preview");
  });

  it("says a stage was refused, previews nothing and shows no approval", async () => {
    const stand = server({ stagePlugin: () => { throw new Refused(400, "kit/index.ts:3 calls eval, which Workstation can't read."); } });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    fireEvent.click(within(await card()).getByRole("button", { name: "Show the change" }));
    await waitFor(() => expect(document.querySelector("[data-plugin-draft-problem]")?.textContent ?? "").toContain("kit/index.ts:3 calls eval, which Workstation can't read."), LOAD);
    expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["stagePlugin"]);
    expect(document.querySelector("[data-plugin-approval]")).toBeNull();
  });

  it("holds Apply while the code reaches outside Workstation until the tick, then applies by the hash shown and restarts", async () => {
    const reload = vi.fn();
    const location = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...location, href: location.href, reload } });
    try {
      const stand = server({ stagePlugin: { ok: true, source: "draft time-teller" }, previewPlugin: shown(REACHES), applyPlugin: { ok: true, name: "time-teller", hash: "h-shown", scope: "folder" }, settings: settings() });
      drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
      fireEvent.click(within(await card()).getByRole("button", { name: "Show the change" }));
      const apply = (await screen.findByRole("button", { name: "Approve and restart" }, LOAD)) as HTMLButtonElement;
      expect(document.querySelector('[data-reach-finding="network"]')?.textContent).toBe("calls fetch on api.example.test (kit/index.ts:7)");
      expect(apply.disabled).toBe(true);
      fireEvent.click(apply);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["stagePlugin", "previewPlugin"]);

      fireEvent.click(screen.getByRole("checkbox", { name: /I've read what this plugin can reach/ }));
      fireEvent.click(apply);
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      // The Plugins screen's own steps: Apply by the hash the preview showed, then the app's restart.
      expect(adminCalls(stand.posts)).toEqual([
        { action: "stagePlugin", input: { draft: "time-teller", scope: "folder" } },
        { action: "previewPlugin", input: {} },
        { action: "applyPlugin", input: { hash: "h-shown", scope: "folder" } },
        { action: "restart", input: {} },
      ]);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: location });
    }
  }, 15_000);

  it("offers no approval when the preview holds another draft, since another card's Show the change replaced the shared slot", async () => {
    const other = { ...shown(NOTHING), name: "weather", draft: { ...shown(NOTHING).draft, name: "weather" } };
    const stand = server({ stagePlugin: { ok: true, source: "draft time-teller" }, previewPlugin: other });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    fireEvent.click(within(await card()).getByRole("button", { name: "Show the change" }));
    await waitFor(() => expect(document.querySelector("[data-plugin-draft-problem]")?.textContent ?? "").toContain("weather"), LOAD);
    expect(document.querySelector("[data-plugin-approval]")).toBeNull();
  });

  it("when Apply took but its restart failed, offers the restart alone, never a second Apply", async () => {
    const reload = vi.fn();
    const location = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...location, href: location.href, reload } });
    try {
      let restarts = 0;
      const stand = server({
        stagePlugin: { ok: true, source: "draft time-teller" },
        previewPlugin: shown(NOTHING),
        applyPlugin: { ok: true, name: "time-teller", hash: "h-shown", scope: "folder" },
        settings: settings(),
        restart: () => {
          restarts += 1;
          if (restarts === 1) throw new Refused(503, "the restart parent is busy");
          return { ok: true };
        },
      });
      drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
      fireEvent.click(within(await card()).getByRole("button", { name: "Show the change" }));
      fireEvent.click((await screen.findByRole("button", { name: "Approve and restart" }, LOAD)) as HTMLButtonElement);
      const again = await screen.findByRole("button", { name: "Restart Workstation" }, LOAD);
      expect(document.querySelector("[data-plugin-approval]")).toBeNull();
      fireEvent.click(again);
      await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8_000 });
      expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["stagePlugin", "previewPlugin", "applyPlugin", "restart", "restart"]);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: location });
    }
  }, 15_000);

  it("after the restart's reload, isn't moved by a later failed start that left this plugin running", async () => {
    window.sessionStorage.setItem("workstation.pluginDraftApplied:q1:d1", JSON.stringify({ name: "time-teller", scope: "folder", hash: "h-shown", failureBefore: null }));
    const failure = { message: "weather's kit threw at start", at: "2026-12-16T11:00:00Z", plugins: [{ scope: "folder", name: "weather", outcome: "off" }] };
    const stand = server({ settings: settings([listed("time-teller", "ready")], failure) });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    await waitFor(() => expect(document.querySelector("[data-plugin-draft-outcome]")?.getAttribute("data-plugin-draft-outcome")).toBe("applied"), LOAD);
  });

  it("after the restart's reload, says the plugin is applied when the settings view lists it running", async () => {
    window.sessionStorage.setItem("workstation.pluginDraftApplied:q1:d1", JSON.stringify({ name: "time-teller", scope: "folder", hash: "h-shown", failureBefore: null }));
    const stand = server({ settings: settings([listed("time-teller", "ready")]) });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    await waitFor(() => expect(document.querySelector("[data-plugin-draft-outcome]")?.getAttribute("data-plugin-draft-outcome")).toBe("applied"), LOAD);
    expect(document.querySelector("[data-plugin-draft-outcome]")?.textContent).toContain("h-shown");
    expect(adminCalls(stand.posts)).toEqual([]);
  });

  it("after the restart's reload, says the plugin was put back when the start failed on it", async () => {
    window.sessionStorage.setItem("workstation.pluginDraftApplied:q1:d1", JSON.stringify({ name: "time-teller", scope: "folder", hash: "h-shown", failureBefore: null }));
    const failure = { message: "time-teller's kit threw at start", at: "2026-12-16T10:00:00Z", plugins: [{ scope: "folder", name: "time-teller", outcome: "off" }] };
    const stand = server({ settings: settings([listed("time-teller", "refused")], failure) });
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]));
    await waitFor(() => expect(document.querySelector("[data-plugin-draft-outcome]")?.getAttribute("data-plugin-draft-outcome")).toBe("put-back"), LOAD);
    expect(document.querySelector("[data-plugin-draft-outcome]")?.textContent).toContain("time-teller's kit threw at start");
  });

  it("in a popup, offers no action", async () => {
    const stand = server({});
    drawn(stand, linesOf([pluginDraft("d1", "q1", { draft: "time-teller", scope: "folder" })]), { popup: true });
    const drawnCard = await card();
    expect(within(drawnCard).queryByRole("button")).toBeNull();
  });
});

describe("where the card is", () => {
  // The team's lead files the request as a task for Plugin Manager, whose turn runs in the task's own
  // session: the card it offers there is drawn in the conversation that filed the task, the one
  // the user is in, under the task's card.
  it("draws a Plugin Manager task's card in the conversation that filed it, from the task's run", async () => {
    const task = codingTask({ id: "t1", title: "A teammate that says the time", assignee: PLUGIN_MANAGER_WORKER, status: "completed", run: { sessionId: "run-pb", requestId: "q-run", attempt: 1 } });
    const other = codingTask({ id: "t2", title: "Find the docs", assignee: "teammates.researcher", status: "completed", run: { sessionId: "run-other", requestId: "q-other", attempt: 1 } });
    const stand = server({}, {
      board: { s1: [task, other] },
      items: {
        "run-pb": [pluginDraft("d1", "q-run", { draft: "time-teller", scope: "folder" })],
        "run-other": [pluginDraft("d9", "q-other", { draft: "not-this-one", scope: "folder" })],
      },
    });
    drawn(stand, linesOf([
      filed("f1", "q0", { taskId: "t1", title: "A teammate that says the time", assignee: PLUGIN_MANAGER_WORKER }),
      filed("f2", "q0", { taskId: "t2", title: "Find the docs", assignee: "teammates.researcher" }),
    ]));
    expect(within(await card()).getByRole("button", { name: "Show the change" })).toBeTruthy();
    // Only Plugin Manager's tasks are read for a card: another worker's run is never read.
    expect(stand.historyReads.map((read) => read.sessionId)).not.toContain("run-other");
    expect(screen.queryByRole("region", { name: "Plugin draft not-this-one" })).toBeNull();
  });
});
