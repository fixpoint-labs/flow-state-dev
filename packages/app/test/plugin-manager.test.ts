// @vitest-environment happy-dom
// FIX-3227: the Plugins screen. It changes nothing until the operator approves the batch it shows,
// and an approved batch is one Apply (named by the hash the preview showed) and one restart. The
// guarded flow's actions and routes are stood in here; the real ones are admin.test.ts's, and a real
// browser's against `flow-state start` is the goal check's.
import { ClientHttpError } from "@flow-state-dev/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedPlugin } from "../src/admin/contract";
import type { AppSettings } from "../src/react/index";

/** Each guarded action the page ran, in order, with its input. */
const ran: { action: string; input: unknown }[] = [];
/** What each guarded action answers; a function answers per input. */
let answers: Record<string, unknown> = {};
/** Each request the page sent through the provider's fetch. */
const fetched: { url: string; init?: RequestInit }[] = [];
let routeAnswer: (url: string) => Response = () => new Response("{}", { status: 404 });

vi.mock("@flow-state-dev/react", async (original) => {
  const actual = await original<typeof import("@flow-state-dev/react")>();
  const React = await import("react");
  return {
    ...actual,
    // As the real hook does, an unmount (StrictMode's included) aborts every execution still waiting on its result.
    useAction: ({ action }: { action: string }) => {
      const live = React.useRef(new Set<{ aborted: boolean }>());
      React.useEffect(() => {
        const waiting = live.current;
        return () => {
          for (const execution of waiting) execution.aborted = true;
          waiting.clear();
        };
      }, []);
      return {
      execute: async (input: unknown) => {
        const execution = { aborted: false };
        live.current.add(execution);
        ran.push({ action, input });
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (execution.aborted) throw new Error("This operation was aborted");
        const answer = typeof answers[action] === "function" ? (answers[action] as (input: unknown) => unknown)(input) : answers[action];
        if (answer instanceof Error) return { status: "failed", error: { message: answer.message } };
        return { status: "completed", output: answer ?? { ok: true } };
      },
      };
    },
    useFlowContext: () => ({
      baseUrl: "/base",
      fetcher: async (url: string, init?: RequestInit) => {
        fetched.push({ url, init });
        return routeAnswer(url);
      },
    }),
  };
});

const { PluginManager } = await import("../src/react/index");

const plugin = (name: string, state: ListedPlugin["state"], scope: ListedPlugin["scope"] = "folder"): ListedPlugin => ({
  name,
  scope,
  key: `plugins.${name}`,
  state,
  problem: state === "ready" ? null : `${name} is ${state}`,
  config: null,
  value: null,
});

const settings = (over: Partial<AppSettings> = {}): AppSettings => ({
  plugins: [],
  app: null,
  changed: false,
  lastFailure: null,
  folderSettingsFile: "/w/.flow-state/settings.json",
  failure: undefined,
  canStageGit: false,
  canDiscover: false,
  folderTrusted: true,
  refresh: vi.fn(),
  ...over,
});

beforeEach(() => {
  ran.length = 0;
  fetched.length = 0;
  answers = {};
  routeAnswer = () => new Response("{}", { status: 404 });
});
afterEach(cleanup);

/** What the screen draws for one plugin. */
const drawnPlugin = (container: HTMLElement, name: string) => container.querySelector(`[data-plugin-row="${name}"]`) as HTMLElement;
const buttons = (element: HTMLElement | null) => [...(element?.querySelectorAll("button") ?? [])].map((b) => b.textContent);

describe("PluginManager", () => {
  it("offers off, remove and export on an enabled plugin, on and remove on one that isn't, and nothing on an untrusted one", () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [plugin("ready-one", "ready"), plugin("off-one", "refused"), plugin("far", "untrusted")] }) }));
    expect(buttons(drawnPlugin(container, "ready-one"))).toEqual(["Turn off", "Remove", "Export"]);
    expect(buttons(drawnPlugin(container, "off-one"))).toEqual(["Turn on", "Remove"]);
    expect(buttons(drawnPlugin(container, "far"))).toEqual([]);
    expect(drawnPlugin(container, "far").textContent).toContain("far is untrusted");
  });

  // FIX-3337 D3: a developer plugin loads from its author's folder: marked so, and only unlinked from here, never removed or exported.
  it("marks a plugin linked in developer mode, and offers only turning it off", () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [{ ...plugin("mine", "ready"), developer: true }, { ...plugin("edited", "refused"), developer: true }] }) }));
    expect(buttons(drawnPlugin(container, "mine"))).toEqual(["Turn off"]);
    expect(buttons(drawnPlugin(container, "edited"))).toEqual(["Turn off"]);
    expect(drawnPlugin(container, "mine").querySelector("[data-developer]")?.textContent).toBe("developer");
  });

  // FIX-3368: as an image, never as markup, so what is in the file can't run in the page.
  it("draws a plugin's own icon as an image on its row and on each change to it, and one mark for every plugin without", async () => {
    const icon = "data:image/svg+xml;base64,PHN2Zy8+";
    answers = { turnPluginOn: { enabled: false, name: "off-one", icon, files: [], workingRootFiles: [], hash: "h" } };
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [{ ...plugin("ready-one", "ready"), icon }, plugin("plain", "ready"), plugin("off-one", "refused")] }) }));
    const drawn = (within: Element | null) => within?.querySelector("[data-plugin-icon]");
    expect(drawn(drawnPlugin(container, "ready-one"))?.tagName).toBe("IMG");
    expect(drawn(drawnPlugin(container, "ready-one"))?.getAttribute("src")).toBe(icon);
    expect(drawn(drawnPlugin(container, "plain"))?.outerHTML).toBe(drawn(drawnPlugin(container, "off-one"))?.outerHTML);
    fireEvent.click(screen.getAllByRole("button", { name: "Turn off" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await vi.waitFor(() => expect(container.querySelectorAll("[data-plugin-approval] img")).toHaveLength(2));
  });

  // `unreadable` is an enabled plugin whose files don't read: it can still be turned off, keeping its files.
  it("offers off and remove on an enabled plugin whose files don't read", () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [plugin("broken", "unreadable")] }) }));
    expect(buttons(drawnPlugin(container, "broken"))).toEqual(["Turn off", "Remove"]);
  });

  it("stages a picked pack through the upload route, shows its files and hash, applies nothing until approved, then one Apply by that hash and one restart", async () => {
    const preview = { ok: true, name: "release-notes", version: "1.2.0", files: ["kit/bundle.mjs", "package.json"], workingRootFiles: [], hash: "h-shown", source: "release-notes-1.2.0.fsd-plugin", replaces: { folder: "h-old" } };
    answers = { previewPlugin: preview, applyPlugin: { ok: true, name: "release-notes", hash: "h-shown", scope: "folder" } };
    routeAnswer = () => new Response(JSON.stringify({ ok: true, source: "release-notes-1.2.0.fsd-plugin" }), { status: 200 });
    const onRestart = vi.fn(async () => {});
    const { container } = render(createElement(PluginManager, { settings: settings(), onRestart }));
    const pack = new File([new Uint8Array([1, 2, 3])], "release-notes-1.2.0.fsd-plugin");
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [pack] } });

    const approval = await vi.waitFor(() => {
      const found = container.querySelector("[data-plugin-approval]");
      if (found === null) throw new Error("no approval yet");
      return found as HTMLElement;
    });
    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.url).toBe("/base/api/flows/app-admin-plugin-upload?name=release-notes-1.2.0.fsd-plugin");
    expect(fetched[0]!.init?.method).toBe("POST");
    expect(approval.textContent).toContain("h-shown");
    expect(approval.textContent).toContain("h-old");
    expect([...approval.querySelectorAll("[data-file]")].map((file) => [file.getAttribute("data-file"), file.getAttribute("data-change"), file.textContent])).toEqual([
      ["kit/bundle.mjs", "added", "kit/bundle.mjs (added)"],
      ["package.json", "added", "package.json (added)"],
    ]);
    expect(ran.map((call) => call.action)).toEqual(["previewPlugin"]);
    expect(onRestart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran).toEqual([
      { action: "previewPlugin", input: {} },
      { action: "applyPlugin", input: { hash: "h-shown", scope: "folder" } },
    ]);
  });

  // FIX-3337: the one preview carries every tree a plugin pulls in, and one Apply names every hash shown.
  it("shows each plugin a staged one pulls in, with its hash and who needs it, and each folder dependency it waits on, and Apply names every hash", async () => {
    const preview = {
      ok: true,
      name: "notes-extra",
      version: "1.0.0",
      files: ["package.json"],
      workingRootFiles: [],
      hash: "h-top",
      source: "notes-extra-1.0.0.fsd-plugin",
      replaces: {},
      dependencies: [
        { name: "tally", version: "2.1.3", files: ["kit/bundle.mjs", "package.json"], workingRootFiles: [], hash: "h-tally", source: "npm:tally@2.1.3", turnsOn: false, pulledInBy: ["notes-extra"] },
        { name: "board", version: "1.0.0", files: ["package.json"], workingRootFiles: [], hash: "h-board", turnsOn: true, pulledInBy: ["notes-extra"] },
      ],
      waiting: [{ name: "base", from: "file:../base", by: "notes-extra" }],
    };
    answers = { previewPlugin: preview, applyPlugin: { ok: true, name: "notes-extra", hash: "h-top", scope: "folder" } };
    routeAnswer = () => new Response(JSON.stringify({ ok: true, source: "notes-extra-1.0.0.fsd-plugin" }), { status: 200 });
    const onRestart = vi.fn(async () => {});
    const { container } = render(createElement(PluginManager, { settings: settings(), onRestart }));
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([new Uint8Array([1])], "notes-extra-1.0.0.fsd-plugin")] } });
    const approval = await vi.waitFor(() => {
      const found = container.querySelector("[data-plugin-approval]");
      if (found === null) throw new Error("no approval yet");
      return found as HTMLElement;
    });
    const pulled = [...approval.querySelectorAll("[data-dependency]")].map((section) => [section.getAttribute("data-dependency"), section.querySelector("[data-hash]")?.getAttribute("data-hash"), section.textContent]);
    expect(pulled).toEqual([
      ["tally", "h-tally", expect.stringMatching(/Pulls in tally 2\.1\.3, needed by notes-extra.*From npm:tally@2\.1\.3/)],
      ["board", "h-board", expect.stringMatching(/Turns on board 1\.0\.0, needed by notes-extra/)],
    ]);
    expect(approval.querySelector("[data-waiting]")?.textContent).toMatch(/notes-extra needs base \(file:\.\.\/base\), which isn't installed and on: it won't load until it is/);
    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran.at(-1)).toEqual({ action: "applyPlugin", input: { hash: "h-top", scope: "folder", dependencies: ["h-tally", "h-board"] } });
  });

  // FIX-3337 D3: the card lists each tree's libraries, marks the ones with an install script, and has a switch per plugin.
  it("lists each plugin's libraries, marks install scripts, and Apply names the plugins whose script switch is on", async () => {
    const preview = {
      ok: true,
      name: "notes-extra",
      version: "1.0.0",
      files: ["package-lock.json", "package.json"],
      workingRootFiles: [],
      hash: "h-top",
      source: "notes-extra-1.0.0.fsd-plugin",
      replaces: {},
      libraries: [
        { name: "stamp", version: "1.0.0", installScript: true },
        { name: "plain", version: "2.0.0", installScript: false },
      ],
      dependencies: [
        { name: "tally", version: "2.1.3", files: ["package.json"], workingRootFiles: [], hash: "h-tally", source: "npm:tally@2.1.3", turnsOn: false, pulledInBy: ["notes-extra"], libraries: [{ name: "beep", version: "3.0.0", installScript: true }], scriptsAllowed: true },
      ],
      safeMode: true,
    };
    answers = { previewPlugin: preview, applyPlugin: { ok: true, name: "notes-extra", hash: "h-top", scope: "folder" } };
    routeAnswer = () => new Response(JSON.stringify({ ok: true, source: "notes-extra-1.0.0.fsd-plugin" }), { status: 200 });
    const onRestart = vi.fn(async () => {});
    const { container } = render(createElement(PluginManager, { settings: settings(), onRestart }));
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([new Uint8Array([1])], "notes-extra-1.0.0.fsd-plugin")] } });
    const approval = await vi.waitFor(() => {
      const found = container.querySelector("[data-plugin-approval]");
      if (found === null) throw new Error("no approval yet");
      return found as HTMLElement;
    });
    const libraries = [...approval.querySelectorAll("[data-library]")].map((line) => [line.getAttribute("data-library"), line.hasAttribute("data-install-script")]);
    expect(libraries).toEqual([
      ["stamp", true],
      ["plain", false],
      ["beep", true],
    ]);
    const switches = Object.fromEntries([...approval.querySelectorAll<HTMLInputElement>("[data-scripts-switch] input")].map((input) => [input.closest("[data-scripts-switch]")!.getAttribute("data-scripts-switch"), input.checked]));
    // One switch per plugin with an install script, set as its enable stored it for the same tree.
    expect(switches).toEqual({ "notes-extra": false, tally: true });
    expect(approval.textContent).toContain("Safe mode is on");
    fireEvent.click(approval.querySelector<HTMLInputElement>('[data-scripts-switch="notes-extra"] input')!);
    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran.at(-1)).toEqual({ action: "applyPlugin", input: { hash: "h-top", scope: "folder", dependencies: ["h-tally"], scripts: ["tally", "notes-extra"] } });
  });

  it("collects off, remove and on into one batch, the on by the tree it showed, and approving makes each in order, then one restart", async () => {
    answers = { turnPluginOn: (input: { hash?: string }) => (input.hash === undefined ? { enabled: false, name: "dormant", files: ["package.json"], workingRootFiles: [], hash: "h-dormant" } : { enabled: true, name: "dormant", files: ["package.json"], workingRootFiles: [], hash: input.hash }) };
    const onRestart = vi.fn(async () => {});
    const listed = settings({ plugins: [plugin("noisy", "ready"), plugin("old", "ready", "user"), plugin("dormant", "refused")] });
    const { container } = render(createElement(PluginManager, { settings: listed, onRestart }));
    const click = (name: string, label: string) => fireEvent.click([...drawnPlugin(container, name).querySelectorAll("button")].find((b) => b.textContent === label)!);
    click("noisy", "Turn off");
    click("old", "Remove");
    click("dormant", "Turn on");
    await vi.waitFor(() => expect(container.querySelector('[data-change-kind="on"] [data-hash="h-dormant"]')).not.toBeNull());
    // Shown, not enabled: only the read that shows the tree ran.
    expect(ran).toEqual([{ action: "turnPluginOn", input: { scope: "folder", name: "dormant" } }]);
    expect([...container.querySelectorAll('[data-change-kind="on"] [data-file]')].map((file) => [file.getAttribute("data-file"), file.getAttribute("data-change"), file.textContent])).toEqual([
      ["package.json", "in-tree", "package.json (in tree)"],
    ]);
    expect([...container.querySelectorAll("[data-change-kind]")].map((c) => [c.getAttribute("data-change-kind"), c.getAttribute("data-plugin")])).toEqual([
      ["off", "noisy"],
      ["remove", "old"],
      ["on", "dormant"],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran.slice(1)).toEqual([
      { action: "turnPluginOff", input: { scope: "folder", name: "noisy" } },
      { action: "removePlugin", input: { scope: "user", name: "old" } },
      { action: "turnPluginOn", input: { scope: "folder", name: "dormant", hash: "h-dormant" } },
    ]);
    expect(container.querySelector("[data-plugin-approval]")).toBeNull();
  });

  // FIX-3337 "Removal": the cards name the plugins that stop loading, and a remove offers what add pulled in for it.
  it("names the plugins that stop loading on off and remove, and offers removing what add pulled in with it", async () => {
    const listed = settings({
      plugins: [
        { ...plugin("tally", "ready"), stopsLoading: ["notes-extra"] },
        { ...plugin("notes-extra", "ready"), removeOffers: ["tally"] },
      ],
    });
    const onRestart = vi.fn(async () => {});
    const { container } = render(createElement(PluginManager, { settings: listed, onRestart }));
    expect(buttons(drawnPlugin(container, "notes-extra"))).toEqual(["Turn off", "Remove", "Remove with tally", "Export"]);
    const click = (name: string, label: string) => fireEvent.click([...drawnPlugin(container, name).querySelectorAll("button")].find((b) => b.textContent === label)!);
    click("tally", "Turn off");
    click("notes-extra", "Remove with tally");
    expect(container.querySelector('[data-change-kind="off"] [data-stops-loading]')?.textContent).toBe("notes-extra stops loading with it.");
    expect(container.querySelector('[data-change-kind="remove"] h4')?.textContent).toBe("Remove notes-extra (folder) with tally: their files are deleted");
    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran).toEqual([
      { action: "turnPluginOff", input: { scope: "folder", name: "tally" } },
      { action: "removePlugin", input: { scope: "folder", name: "notes-extra", alsoRemove: ["tally"] } },
    ]);
  });

  it("stops at a change the server refuses, says why, keeps what wasn't made, and restarts nothing", async () => {
    answers = { previewPlugin: { ok: true, name: "p", version: "1.0.0", files: ["package.json"], workingRootFiles: [], hash: "h1", source: "p.fsd-plugin", replaces: {} }, applyPlugin: new Error("The staged tree changed since its preview.") };
    routeAnswer = () => new Response(JSON.stringify({ ok: true, source: "p.fsd-plugin" }), { status: 200 });
    const onRestart = vi.fn(async () => {});
    const listed = settings({ plugins: [plugin("noisy", "ready")] });
    const { container } = render(createElement(PluginManager, { settings: listed, onRestart }));
    fireEvent.click([...drawnPlugin(container, "noisy").querySelectorAll("button")].find((b) => b.textContent === "Turn off")!);
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([new Uint8Array([1])], "p.fsd-plugin")] } });
    await vi.waitFor(() => expect(container.querySelector('[data-change-kind="install"]')).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(container.querySelector("[data-approval-problem]")?.textContent).toContain("changed since its preview"));
    expect(onRestart).not.toHaveBeenCalled();
    expect([...container.querySelectorAll("[data-change-kind]")].map((c) => c.getAttribute("data-change-kind"))).toEqual(["install"]);
    expect(listed.refresh).toHaveBeenCalled();
  });

  it("exports an enabled plugin through the export route as a download named by the server, changing nothing", async () => {
    routeAnswer = () => new Response(new Uint8Array([9, 9]), { status: 200, headers: { "content-disposition": 'attachment; filename="noisy-1.0.0.fsd-plugin"' } });
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [plugin("noisy", "ready", "user")] }) }));
    fireEvent.click([...drawnPlugin(container, "noisy").querySelectorAll("button")].find((b) => b.textContent === "Export")!);
    await vi.waitFor(() => expect(saved).toEqual(["noisy-1.0.0.fsd-plugin"]));
    expect(fetched.map((f) => [f.url, f.init?.method ?? "GET"])).toEqual([["/base/api/flows/app-admin-plugin-export?scope=user&name=noisy", "GET"]]);
    expect(ran).toEqual([]);
    expect(container.querySelector("[data-plugin-approval]")).toBeNull();
    click.mockRestore();
  });

  it("offers a git address only where the server is this machine's own, and stages it through the guarded action before the preview", async () => {
    const hidden = render(createElement(PluginManager, { settings: settings({ canStageGit: false }) }));
    expect(hidden.container.querySelector('input[name="git"]')).toBeNull();
    hidden.unmount();
    answers = { previewPlugin: { ok: true, name: "g", version: "1.0.0", files: ["package.json"], workingRootFiles: [], hash: "h-git", source: "https://example.test/g.git", replaces: {} } };
    const { container } = render(createElement(PluginManager, { settings: settings({ canStageGit: true }) }));
    fireEvent.change(container.querySelector('input[name="git"]')!, { target: { value: "https://example.test/g.git" } });
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    await vi.waitFor(() => expect(container.querySelector('[data-hash="h-git"]')).not.toBeNull());
    expect(ran).toEqual([
      { action: "stagePlugin", input: { git: "https://example.test/g.git" } },
      { action: "previewPlugin", input: {} },
    ]);
  });

  // The store keeps an action's input: an address carrying a credential never leaves the page.
  it("refuses a git address carrying a credential before sending it", async () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ canStageGit: true }) }));
    fireEvent.change(container.querySelector('input[name="git"]')!, { target: { value: "https://someone:ghp_token@example.test/g.git" } });
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    await vi.waitFor(() => expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain("credential"));
    expect(ran).toEqual([]);
  });

  // A malformed address can still hold a token, and the store keeps what is sent: it never leaves the page.
  it("refuses a git address that doesn't parse before sending it", async () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ canStageGit: true }) }));
    fireEvent.change(container.querySelector('input[name="git"]')!, { target: { value: "https://someone:ghp_token@example.test:bad/g.git" } });
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    await vi.waitFor(() => expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain("isn't a usable git address"));
    expect(ran).toEqual([]);
  });

  // A token in any other spelling still reaches the store, and git hands it to ssh: the check fails closed.
  it.each([
    ["a one-slash scheme", "https:/someone:ghp_token@example.test/g.git", "credential"],
    ["an scp user holding a colon", "someone:ghp_token@example.test:g.git", "credential"],
    ["a port that doesn't parse", "https://someone:ghp_token@example.test:99999/g.git", "isn't a usable git address"],
    ["a leading byte-order mark", "\uFEFFhttps://someone:ghp_token@example.test/g.git", "credential"],
    ["an invisible character inside it", "https\u200B://someone:ghp_token@example.test/g.git", "isn't a usable git address"],
  ])("refuses %s before sending it", async (_, git, problem) => {
    const { container } = render(createElement(PluginManager, { settings: settings({ canStageGit: true }) }));
    fireEvent.change(container.querySelector('input[name="git"]')!, { target: { value: git } });
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    await vi.waitFor(() => expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain(problem));
    expect(ran).toEqual([]);
  });

  it("when every change is made but the restart fails, says the changes are saved and a restart applies them", async () => {
    const onRestart = vi.fn(async () => {
      throw new Error("the new server never answered");
    });
    const listed = settings({ plugins: [plugin("noisy", "ready")] });
    const { container } = render(createElement(PluginManager, { settings: listed, onRestart }));
    fireEvent.click([...drawnPlugin(container, "noisy").querySelectorAll("button")].find((b) => b.textContent === "Turn off")!);
    fireEvent.click(screen.getByRole("button", { name: "Approve and restart" }));
    await vi.waitFor(() => expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain("saved"));
    expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain("the new server never answered");
    expect(container.querySelector("[data-restart-needed]")).not.toBeNull();
  });

  it("with no restart of the app's to call, reads the list again and says the next restart applies the batch", async () => {
    const listed = settings({ plugins: [plugin("noisy", "ready")] });
    const { container } = render(createElement(PluginManager, { settings: listed }));
    fireEvent.click([...drawnPlugin(container, "noisy").querySelectorAll("button")].find((b) => b.textContent === "Turn off")!);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await vi.waitFor(() => expect(container.querySelector("[data-restart-needed]")?.textContent).toContain("restart"));
    expect(listed.refresh).toHaveBeenCalled();
  });

  // An empty section read as a broken one: it says there is nothing yet, and a pack is chosen through a button, not the browser's bare file field.
  it("with no plugin yet, says so and offers a pack through a button", () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [] }) }));
    expect(container.querySelector("[data-plugin-empty]")?.textContent).toContain("No plugins");
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.hidden).toBe(true);
    const picked = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: "Choose a plugin pack" }));
    expect(picked).toHaveBeenCalled();
  });

  // Another window (the desktop's drop) stages a pack and opens this screen on it: the screen previews
  // what is staged and offers it behind the same one Approve, so nothing installs without the operator.
  it("opened at a preview, shows what is staged as the batch's install and runs nothing more", async () => {
    answers = { previewPlugin: { ok: true, name: "dropped", version: "2.0.0", files: ["package.json"], workingRootFiles: [], hash: "h-dropped", source: "dropped-2.0.0.fsd-plugin", replaces: {} } };
    const { container } = render(createElement(PluginManager, { settings: settings(), openPreview: true }));
    await vi.waitFor(() => expect(container.querySelector('[data-plugin-approval] [data-plugin="dropped"] [data-hash]')?.getAttribute("data-hash")).toBe("h-dropped"));
    expect(ran).toEqual([{ action: "previewPlugin", input: {} }]);
  });

  // Workstation renders under StrictMode: its remount aborts the first preview's wait, so the remounted effect must ask again.
  it("opened at a preview under StrictMode, still shows the staged install and no problem", async () => {
    answers = { previewPlugin: { ok: true, name: "dropped", version: "2.0.0", files: ["package.json"], workingRootFiles: [], hash: "h-dropped", source: "dropped-2.0.0.fsd-plugin", replaces: {} } };
    const { container } = render(createElement(StrictMode, null, createElement(PluginManager, { settings: settings(), openPreview: true })));
    await vi.waitFor(() => expect(container.querySelector('[data-plugin-approval] [data-plugin="dropped"] [data-hash]')?.getAttribute("data-hash")).toBe("h-dropped"));
    expect(container.querySelector("[data-plugin-problem]")).toBeNull();
  });

  it("opened at a preview with nothing staged, says why and offers no approval", async () => {
    answers = { previewPlugin: { ok: false, reason: "Nothing is staged." } };
    const { container } = render(createElement(PluginManager, { settings: settings(), openPreview: true }));
    await vi.waitFor(() => expect(container.querySelector("[data-plugin-problem]")?.textContent).toContain("Nothing is staged."));
    expect(container.querySelector("[data-plugin-approval]")).toBeNull();
  });

  // FIX-3161 D3/D4: a draft Plugin Builder wrote is read as code before Apply. Each file's lines show,
  // what its code reaches outside the app is listed with file and line, and Approve waits for the
  // operator's tick while that list isn't empty. Apply lands it in the draft's own scope.
  it("opened at a staged draft, shows each file's lines and what its code reaches, holds Approve until the tick, and applies in the draft's scope", async () => {
    const reach = {
      network: [{ what: "calls fetch on api.example.test", file: "kit/index.ts", line: 7 }],
      machine: [],
      env: [{ what: "reads WEATHER_TOKEN (a key or token)", file: "kit/index.ts", line: 3 }],
      libraries: [{ what: "uses @flow-state-dev/core", file: "kit/index.ts", line: 1 }],
    };
    const draft = {
      name: "weather",
      scope: "user",
      base: "h-installed",
      changes: [
        { path: "kit/index.ts", status: "modified", patch: "@@ -1 +1 @@\n-old line\n+const token = process.env.WEATHER_TOKEN;", cut: false, builtHere: false },
        { path: "kit/bundle.mjs", status: "modified", patch: "", cut: false, builtHere: true },
      ],
      reach,
    };
    answers = {
      previewPlugin: { ok: true, name: "weather", version: "0.2.0", files: ["kit/bundle.mjs", "kit/index.ts", "package.json"], workingRootFiles: [], hash: "h-draft", source: "draft weather", replaces: { user: "h-installed" }, draft },
      applyPlugin: { ok: true, name: "weather", hash: "h-draft", scope: "user" },
    };
    const onRestart = vi.fn(async () => {});
    const { container } = render(createElement(PluginManager, { settings: settings(), onRestart, openPreview: true, appName: "Workstation" }));
    const approval = await vi.waitFor(() => {
      const found = container.querySelector("[data-plugin-approval]");
      if (found === null) throw new Error("no approval yet");
      return found as HTMLElement;
    });
    expect(approval.querySelector('[data-file="kit/index.ts"] pre')?.textContent).toContain("+const token = process.env.WEATHER_TOKEN;");
    expect(approval.querySelector('[data-file="kit/bundle.mjs"]')?.textContent).toMatch(/built here/i);
    expect(approval.querySelector('[data-file="kit/bundle.mjs"] pre')).toBeNull();
    expect([...approval.querySelectorAll("[data-reach-finding]")].map((f) => [f.getAttribute("data-reach-finding"), f.textContent])).toEqual([
      ["network", "calls fetch on api.example.test (kit/index.ts:7)"],
      ["env", "reads WEATHER_TOKEN (a key or token) (kit/index.ts:3)"],
      ["libraries", "uses @flow-state-dev/core (kit/index.ts:1)"],
    ]);
    const approve = screen.getByRole("button", { name: "Approve and restart" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    fireEvent.click(approve);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ran.map((call) => call.action)).toEqual(["previewPlugin"]);

    fireEvent.click(screen.getByRole("checkbox", { name: /I've read what this plugin can reach/ }));
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(ran.slice(1)).toEqual([{ action: "applyPlugin", input: { hash: "h-draft", scope: "user" } }]);
  });

  it("says a draft reaching nothing outside the app does, with no tick to press", async () => {
    const reach = { network: [], machine: [], env: [], libraries: [{ what: "uses @flow-state-dev/core", file: "kit/index.ts", line: 1 }] };
    answers = {
      previewPlugin: { ok: true, name: "time-teller", version: "0.1.0", files: ["package.json"], workingRootFiles: [], hash: "h-time", source: "draft time-teller", replaces: {}, draft: { name: "time-teller", scope: "folder", base: null, changes: [], reach } },
    };
    const { container } = render(createElement(PluginManager, { settings: settings(), onRestart: vi.fn(async () => {}), openPreview: true, appName: "Workstation" }));
    await vi.waitFor(() => expect(container.querySelector("[data-reach-none]")?.textContent).toBe("Reaches nothing outside Workstation"));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect((screen.getByRole("button", { name: "Approve and restart" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("offers no install on a folder nobody trusted, and still lists its plugins", () => {
    const { container } = render(createElement(PluginManager, { settings: settings({ folderTrusted: false, canStageGit: true, plugins: [plugin("far", "untrusted")] }) }));
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(container.querySelector('input[name="git"]')).toBeNull();
    expect(drawnPlugin(container, "far")).not.toBeNull();
    expect(container.textContent).toContain("init");
  });

  // The approval is under the list: with many plugins it is off the screen, and a press that shows it there seems to do nothing.
  it("goes to the approval when it first appears, and marks the row of each change that waits in it", () => {
    const seen: Element[] = [];
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this);
    });
    try {
      const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [plugin("one", "ready"), plugin("two", "ready")] }) }));
      const press = (name: string, label: string) => fireEvent.click([...drawnPlugin(container, name).querySelectorAll("button")].find((b) => b.textContent === label)!);
      const waits = (name: string) => drawnPlugin(container, name).querySelector("[data-waits-for-approval]") !== null;
      expect(seen).toEqual([]);
      press("one", "Remove");
      expect(seen).toHaveLength(1);
      expect(seen[0]!.querySelector("[data-approve]")).not.toBeNull();
      expect(document.activeElement).toBe(seen[0]);
      expect([waits("one"), waits("two")]).toEqual([true, false]);
      // Going through the list, a second one doesn't take you away from it: its row says it waits.
      press("two", "Turn off");
      expect(seen).toHaveLength(1);
      expect([waits("one"), waits("two")]).toEqual([true, true]);
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      expect([waits("one"), waits("two")]).toEqual([false, false]);
    } finally {
      scrolled.mockRestore();
    }
  });

  it("says why the server refused a change, not only its status", async () => {
    const said = "This change needs the start secret: open the app from the address its start command opened or printed.";
    answers = {
      removePlugin: () => {
        throw new ClientHttpError("Request failed (401) Unauthorized", { status: 401, body: { error: said } });
      },
    };
    const { container } = render(createElement(PluginManager, { settings: settings({ plugins: [plugin("one", "ready")] }) }));
    fireEvent.click([...drawnPlugin(container, "one").querySelectorAll("button")].find((b) => b.textContent === "Remove")!);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("alert")).textContent).toBe(said);
  });
});
