// @vitest-environment happy-dom
/**
 * The Plugins screen over the plugins Workstation's own folder has. What each case guards:
 *
 * - **Discover is the folder.** A card each, with why one can't be installed; no tab without a folder.
 * - **Nothing changes on a click.** An install or an update joins the one batch, and one approval
 *   and one restart make them all.
 * - **Each row says why a version isn't in**, in words that name what it asks for, and a changed
 *   copy's approval says its changes are replaced.
 * - ***Update all* never takes a lower version.** A copy from a file that runs ahead has its own button.
 *
 * The server is stood in for (`stub-server.ts`); what it answers is `packages/app`'s `offered-plugins` tests'.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppProvider } from "../src/app";
import { PluginsScreen } from "../src/components/PluginsScreen";
import { lookOf } from "../src/lib/looks";
import { stubServer, type Posted } from "./stub-server";

afterEach(cleanup);
beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 15_000 });
const LOAD = { timeout: 5_000 };

const actionOf = (posted: Posted) => posted.path.split("/").at(-1)!;
const follows = { follows: true, autoUpdate: true, changed: false };
const installed = (name: string, standing?: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  name, scope: "folder", key: `plugins.${name}`, state: "ready", problem: null, config: null, value: null, version: "1.0.0", source: `plugins/${name}`, enabled: { hash: `was-${name}` }, ...(standing === undefined ? {} : { standing }), ...over,
});

/** The screen over `plugins` and the folder's `offered`, its server staging one plugin at a time as the real one does. */
function opened(plugins: unknown[], offered: unknown[] = [], { canDiscover = true, unreadable = "" } = {}) {
  let slot = { name: "", scope: "" };
  const calls: [string, unknown][] = [];
  const answers: Record<string, (input: never) => unknown> = {
    settings: () => ({ app: null, plugins, changed: false, canRestart: true, lastFailure: null, folderSettingsFile: "/w/.flow-state/settings.json", canStageGit: true, folderTrusted: true, canDiscover }),
    discover: () => ({ plugins: offered }),
    context: () => ({ plugins: {} }),
    adds: () => ({}),
    stagePlugin: (input: { offered: string; scope: string }) => {
      slot = { name: input.offered, scope: input.scope };
      return { ok: true, source: `plugins/${input.offered}` };
    },
    previewPlugin: () =>
      slot.name === unreadable
        ? { ok: false, reason: "it holds a link." }
        : { ok: true, name: slot.name, version: "1.1.0", files: ["package.json"], workingRootFiles: [], hash: `new-${slot.name}`, source: `plugins/${slot.name}`, replaces: {}, safeMode: true, offered: { scope: slot.scope, replacesChanges: slot.name === "changed" } },
    applyPlugin: () => ({ ok: true }),
    setPluginUpdates: () => ({ ok: true }),
  };
  const stand = stubServer({
    answer: (posted) => {
      const action = actionOf(posted);
      if (posted.path.includes("app-admin") && !posted.path.includes("/views/")) calls.push([action, posted.body.input]);
      return answers[action]?.(posted.body.input as never);
    },
  });
  render(
    <AppProvider client={stand.client} connection={{ basePath: "", fetcher: stand.fetcher }} pollIntervalMs={100}>
      <PluginsScreen nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} />
    </AppProvider>,
  );
  return { calls, applied: () => calls.filter(([action]) => action === "applyPlugin").map(([, input]) => input) };
}
const pluginEntry = async (name: string) => waitFor(() => document.querySelector<HTMLElement>(`[data-plugin-row="${name}"]`) ?? Promise.reject(new Error(`no ${name}`)), LOAD);
const approveAll = async () => {
  const review = await screen.findByRole("dialog", { name: "Review and restart" }, LOAD);
  fireEvent.click(within(review).getByRole("button", { name: "Approve and restart" }));
};

it("lists the folder's plugins on Discover, and installs several with one approval and one restart", async () => {
  const { calls, applied } = opened(
    [installed("alpha")],
    [
      { name: "alpha", version: "1.0.0", installed: true },
      { name: "beta", version: "1.1.0", description: "Keeps a list.", category: "productivity", installed: false },
      { name: "gamma", version: "1.1.0", installed: false },
      { name: "delta", version: "3.0.0", installed: false, problem: "it holds a link." },
    ],
  );
  fireEvent.click(await screen.findByRole("tab", { name: "Discover" }, LOAD));
  const card = async (name: string) => waitFor(() => document.querySelector<HTMLElement>(`[data-discover="${name}"]`)!, LOAD).then((el) => el ?? Promise.reject(new Error(name)));
  await screen.findByText("Keeps a list.", undefined, LOAD);
  expect((await card("beta")).textContent).toContain("beta · 1.1.0");
  expect((await card("alpha")).textContent).toContain("Installed");
  expect(within(await card("alpha")).queryByRole("button")).toBeNull();
  expect((await card("delta")).textContent).toContain("Can't be installed here: it holds a link.");
  expect(within(await card("delta")).queryByRole("button")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Install Beta" }));
  await screen.findByText(/1 change waits/, undefined, LOAD);
  fireEvent.click(screen.getByRole("button", { name: "Install Gamma" }));
  await screen.findByText(/2 changes wait/, undefined, LOAD);
  expect(applied()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Review and restart" }));
  await approveAll();
  await waitFor(() => expect(calls.at(-1)![0]).toBe("restart"), LOAD);
  expect(applied()).toEqual([{ hash: "new-beta", scope: "folder" }, { hash: "new-gamma", scope: "folder" }]);
  expect(calls.filter(([action]) => action === "restart")).toHaveLength(1);
});

it("has no Discover tab without a folder of its own", async () => {
  opened([installed("alpha")], [], { canDiscover: false });
  await pluginEntry("alpha");
  expect(screen.queryByRole("tab", { name: "Discover" })).toBeNull();
});

it("says on each row how it stands against the folder's version", async () => {
  const update = (why: string, over: Record<string, unknown> = {}) => ({ version: "1.1.0", older: false, why, ...over });
  opened([
    installed("updated", { ...follows, updatedFrom: "0.9.0" }),
    installed("next", { ...follows, update: update("next-start") }),
    installed("asks", { ...follows, update: update("asks", { asks: ["the key NOTES_API_KEY. It says it sends it to api.notes.example."] }) }),
    installed("changed", { ...follows, changed: true, update: update("changed") }),
    installed("undone", { ...follows, update: update("undone") }, { state: "refused", enabled: undefined }),
    installed("trial", { follows: false, autoUpdate: true, changed: false, update: { version: "1.0.0", older: true, why: "file" } }, { version: "2.1.2", source: "trial-2.1.2.fsd-plugin" }),
    installed("offline", { ...follows, failure: "npm answered nothing.", update: update("next-start") }),
    installed("unfit", { ...follows, update: update("next-start", { problem: "not compatible." }) }),
  ]);
  const said = async (name: string) => (await pluginEntry(name)).querySelector("[data-plugin-update]")?.textContent;
  const button = async (name: string) => [...(await pluginEntry(name)).querySelectorAll("button")].map((el) => el.textContent).filter((text) => /Update|Review|Replace|Switch|Turn on/.test(text ?? "") && !text!.includes("·"));
  expect(await said("updated")).toBe("Updated from 0.9.0 on this start.");
  expect(await said("next")).toBe("1.1.0 goes in when Workstation next starts.");
  expect(await said("asks")).toBe("1.1.0 needs your OK. It asks for the key NOTES_API_KEY. It says it sends it to api.notes.example.");
  expect(await said("changed")).toBe("Changed here, so not updated. 1.1.0 replaces your changes.");
  expect(await said("undone")).toBe("The restart that updated it to 1.1.0 failed, so it came back off.");
  expect(await said("trial")).toBe("From trial-2.1.2.fsd-plugin, 2.1.2 · the folder has 1.0.0.");
  expect(await said("offline")).toBe("1.1.0 wasn't installed: npm answered nothing.");
  expect(await said("unfit")).toBe("1.1.0 can't be installed here: not compatible.");
  expect([await button("updated"), await button("next"), await button("asks"), await button("changed"), await button("undone"), await button("trial"), await button("unfit")]).toEqual([[], ["Update"], ["Review"], ["Replace"], ["Turn on again"], ["Switch to 1.0.0"], []]);
});

it("takes every version on offer with Update all, never a lower one, and names one that can't be read", async () => {
  const update = { version: "1.1.0", older: false, why: "next-start" };
  const { calls, applied } = opened(
    [
      installed("next", { ...follows, update }),
      installed("mine", { ...follows, update }, { scope: "user" }),
      installed("changed", { ...follows, changed: true, update: { ...update, why: "changed" } }),
      installed("linked", { ...follows, update }),
      installed("trial", { follows: false, autoUpdate: true, changed: false, update: { version: "1.0.0", older: true, why: "file" } }, { version: "2.1.2" }),
      installed("unfit", { ...follows, update: { ...update, problem: "not compatible." } }),
    ],
    [],
    { unreadable: "linked" },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Update all (4)" }, LOAD));
  const review = await screen.findByRole("dialog", { name: "Review and restart" }, LOAD);
  expect([...review.querySelectorAll("[data-replaces-changes]")].map((el) => el.closest("[data-plugin]")!.getAttribute("data-plugin"))).toEqual(["changed"]);
  expect(document.querySelector('[data-plugin-unread="linked"]')!.textContent).toBe("Linked wasn't added: it holds a link.");
  await approveAll();
  await waitFor(() => expect(calls.at(-1)![0]).toBe("restart"), LOAD);
  expect(applied()).toEqual([{ hash: "new-next", scope: "folder" }, { hash: "new-mine", scope: "user" }, { hash: "new-changed", scope: "folder" }]);
});

it("turns a plugin's automatic updates off in its panel, at once, and offers no switch for a copy from a file", async () => {
  const { calls } = opened([installed("next", follows), installed("trial", { follows: false, autoUpdate: true, changed: false })]);
  fireEvent.click(within(await pluginEntry("next")).getByText("Next"));
  fireEvent.click(await screen.findByRole("switch", { name: "Update automatically" }));
  await waitFor(() => expect(calls).toEqual([["setPluginUpdates", { scope: "folder", name: "next", on: false }]]), LOAD);
  fireEvent.click(within(await pluginEntry("trial")).getByText("Trial"));
  await waitFor(() => expect(document.querySelector("[data-plugin-panel='trial']")).not.toBeNull());
  expect(screen.queryByRole("switch", { name: "Update automatically" })).toBeNull();
});
