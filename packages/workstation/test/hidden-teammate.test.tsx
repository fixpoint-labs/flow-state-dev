// @vitest-environment happy-dom
// FIX-3593, FIX-3596.
/**
 * A plugin's teammate that is on neither list (`userSession: none`) has its plugin's page in the
 * list's place, so nothing it needs from the user may go unseen: a link to it opens the page, what
 * waits with it is counted on the page's tab and in the browser tab's title and is notified, and its
 * settings open from the Plugins screen. Writer stands in for it, brought by a plugin whose page is
 * *Contracts*.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import type { WorkstationPageProps } from "../src/components/fill-props";
import { hiddenTeammates } from "../src/lib/hidden-teammates";
import { rosterEntry, scriptedServer, ScriptedProvider } from "./scripted-server";
import { setUiFills, type TestFill } from "./ui-fills";

const WRITER = "teammates.writer";
const WAIT = { timeout: 5_000 };

const PAGE: TestFill = { slot: "pages", key: "contracts", title: "Contracts", component: ({ item }: WorkstationPageProps) => <p>Contracts page {item ?? "front"}</p> };
const ASK: TestFill = {
  slot: "pages",
  key: "other",
  title: "Other",
  component: ({ openTeammate }: WorkstationPageProps) => (
    <>
      <button onClick={() => openTeammate(WRITER)}>Ask Writer</button>
      <button onClick={() => openTeammate("teammates.fired")}>Ask nobody</button>
    </>
  ),
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "visibilityState");
});

/** Contracts as the Plugins screen lists it. */
const INSTALLED = {
  app: null, changed: false, canRestart: true, lastFailure: null, folderSettingsFile: "/w/.flow-state/settings.json", canStageGit: true, folderTrusted: true,
  plugins: [{ name: "contracts", scope: "folder", key: "plugins.contracts", state: "ready", problem: null, config: null, value: null, version: "1.0.0", category: "productivity", enabled: { hash: "aaaa1111" } }],
};

async function open() {
  const server = scriptedServer({
    speed: 0.05,
    appSettings: INSTALLED,
    userSessions: { [WRITER]: "none" },
    plugins: { [WRITER]: "contracts" },
    pluginAdds: { contracts: [{ kind: "page", key: "contracts", title: "Contracts" }] },
  });
  render(<ScriptedProvider server={server}><App /></ScriptedProvider>);
  const rail = await screen.findByRole("navigation", { name: "Rail" });
  await within(rail).findByRole("button", { name: "Contracts" }, WAIT);
  return { server, rail };
}
const tab = (rail: HTMLElement, name: string) => within(rail).getByRole("button", { name });

describe("a plugin's teammate on no list", () => {
  it("opens its plugin's page where a link names it, and an id nobody has still opens nothing", async () => {
    setUiFills([PAGE, ASK]);
    const { rail } = await open();
    expect(screen.getByRole("navigation", { name: "Workers" }).querySelector('[data-worker="Writer"]')).toBeNull();
    fireEvent.click(tab(rail, "Other"));
    fireEvent.click(await screen.findByRole("button", { name: "Ask nobody" }, WAIT));
    expect(screen.getByRole("button", { name: "Ask Writer" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask Writer" }));
    expect(await screen.findByText("Contracts page front", undefined, WAIT)).toBeTruthy();
  });

  it("waiting on your yes: counted on its page's tab and in the title, and notified, until it is answered", { timeout: 15_000 }, async () => {
    const sent: string[] = [];
    vi.stubGlobal("Notification", Object.assign(function (_title: string, options: { body: string }) { sent.push(options.body); }, { permission: "granted", requestPermission: async () => "granted" }));
    setUiFills([PAGE, ASK]);
    const { server, rail } = await open();
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Notify me when tasks finish" })));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => void (await server.send(server.conversationOf(WRITER), "Publish the draft.")));
    expect((await within(tab(rail, "Contracts")).findByLabelText("1 waiting on you", undefined, WAIT)).textContent).toBe("1");
    expect(rail.querySelectorAll("[data-rail-waiting]")).toHaveLength(1);
    await waitFor(() => expect(document.title).toBe("(1) Workstation"), WAIT);
    expect(sent).toEqual(["Writer needs your OK: Publish the draft to the team page?"]);
  });

  it("waiting in a conversation its page no longer opens: answered from its plugin's panel, and then nothing waits", { timeout: 15_000 }, async () => {
    setUiFills([PAGE, ASK]);
    const { server, rail } = await open();
    fireEvent.click(tab(rail, "Plugins"));
    fireEvent.click(await within(await screen.findByRole("region", { name: "Productivity" }, WAIT)).findByText("Contracts"));
    await screen.findByRole("button", { name: "Edit Writer" }, WAIT);
    expect(screen.queryByRole("button", { name: "Answer Writer" })).toBeNull();
    await act(async () => void (await server.send(server.conversationOf(WRITER), "Publish the draft.")));
    fireEvent.click(await screen.findByRole("button", { name: "Answer Writer" }, WAIT));
    const dialog = await screen.findByRole("dialog", { name: "Writer" }, WAIT);
    fireEvent.click(await within(dialog).findByRole("button", { name: "Approve" }, WAIT));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Answer Writer", hidden: true })).toBeNull(), WAIT);
    await waitFor(() => expect(document.title).toBe("Workstation"), WAIT);
    // What the answer set off is still there to read.
    expect(screen.getByRole("dialog", { name: "Writer" })).toBeTruthy();
  });

  it("a tab whose plugin counts for itself shows the larger of the two, so one thing is never counted twice", { timeout: 15_000 }, async () => {
    setUiFills([{ ...PAGE, fields: { waiting: "contracts-flow/waiting" } }, ASK], [], { "contracts-flow/waiting": 3 });
    const { server, rail } = await open();
    await within(tab(rail, "Contracts")).findByLabelText("3 waiting on you", undefined, WAIT);
    await act(async () => void (await server.send(server.conversationOf(WRITER), "Publish the draft.")));
    await waitFor(() => expect(document.title).toBe("(1) Workstation"), WAIT);
    expect(within(tab(rail, "Contracts")).getByLabelText("3 waiting on you")).toBeTruthy();
  });
});

it("is a worker some plugin brought: Workstation's own on no list, and a listed one, have no page in their place", () => {
  const workers = [rosterEntry({ id: "a.maker", userSession: "none" }), rosterEntry({ id: "a.listed", userSession: "ongoing" }), rosterEntry({ id: "coder", userSession: "none" }), rosterEntry({ id: "b.clerk", userSession: "none" })];
  const found = hiddenTeammates(workers, { "a.maker": "a", "a.listed": "a", "b.clerk": "b" }, { a: [{ kind: "sidebar", key: "list", title: "A" }, { kind: "page", key: "a-page", title: "A" }] });
  expect(found.map(({ worker, page }) => [worker.id, page])).toEqual([["a.maker", "a-page"], ["b.clerk", undefined]]);
});
