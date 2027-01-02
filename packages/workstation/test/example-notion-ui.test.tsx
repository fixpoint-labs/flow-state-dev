/** The `notion` example plugin's panel and sheet, built as the app builds them, over the real host and a stand-in for Notion. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin, scriptedModel } from "./example-plugin-host";
import { LAUNCH, notionStandIn, TASKS, type NotionStandIn } from "./notion-stand-in";

let notion: NotionStandIn;
beforeEach(async () => {
  localStorage.clear();
  // The host runs in this test's DOM, whose fetch would hold its calls to Notion to a page's same-origin rule.
  (window as unknown as { happyDOM: { settings: { fetch: { disableSameOriginPolicy: boolean } } } }).happyDOM.settings.fetch.disableSameOriginPolicy = true;
  notion = await notionStandIn();
  const real = globalThis.fetch;
  const origin = new URL(notion.url).origin;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(typeof input === "string" || input instanceof URL ? String(input).replace("https://mcp.notion.com", origin) : input, init));
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  await notion.close();
  vi.unstubAllGlobals();
});

/** Workstation's own opens the sheet; this one says which it would open. */
const SheetItem = ({ sheet, item, children }: { sheet: string; item?: string; children: ReactNode }) => (
  <button type="button" data-opens={`${sheet} ${item}`}>
    {children}
  </button>
);

async function open({ signIn = true } = {}) {
  const app = await openPlugin("notion", { model: scriptedModel([]).resolver });
  const act = (flow: string, action: string, input: Record<string, unknown>) => app.client().flow(flow).send(action, input, { sessionId: `run-${Math.random()}` }).then((sent) => sent.result({ pollMs: 50 }));
  if (signIn) {
    const started = await act("connectors", "startSignIn", { connector: "notion", returnTo: "http://localhost:4310/" });
    if (started.status !== "completed") throw new Error(JSON.stringify(started));
    const { page } = started.output as { page: string };
    const back = notion.approve(page).searchParams;
    await act("connectors", "finishSignIn", { connector: "notion", state: back.get("state"), code: back.get("code") });
  }
  const show = async (file: string, props: object = { SheetItem }) => {
    cleanup();
    const Part = await loadScreen<object>("notion", file);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Part {...props} />
      </FlowProvider>,
    );
  };
  return { show };
}
const soon = { timeout: 8_000 };

describe("notion panel", () => {
  it("says where to sign in, and asks Notion for nothing before", async () => {
    await (await open({ signIn: false })).show("panel-recent.tsx");
    expect((await screen.findByText(/Open/, undefined, soon)).textContent).toBe("Open Plugins at the bottom of the left bar, then Notion, and press Sign in to Notion.");
    expect(notion.calls).toEqual([]);
  });

  it("lists the pages viewed lately, and another part of the sidebar once chosen", async () => {
    await (await open()).show("panel-recent.tsx");
    const launch = (await screen.findByText("Launch plan", undefined, soon)).closest("button")!;
    expect(launch.dataset.opens).toBe(`notion-page ${LAUNCH}`);
    fireEvent.change(screen.getByLabelText("Which pages"), { target: { value: "private" } });
    expect(await screen.findByText("Team handbook", undefined, soon)).toBeTruthy();
    expect(screen.queryByText("Launch plan")).toBeNull();
    fireEvent.change(screen.getByLabelText("Which pages"), { target: { value: "favorites" } });
    expect(await screen.findByText("You have no favorites in Notion.", undefined, soon)).toBeTruthy();
  });

  it("pins a page, keeps it under Pinned pages, and unpins it", async () => {
    const { show } = await open();
    await show("panel-recent.tsx");
    const pin = await screen.findByRole("button", { name: "Pin Launch plan" }, soon);
    await vi.waitFor(() => expect(pin.hasAttribute("disabled")).toBe(false), soon);
    fireEvent.click(pin);
    await vi.waitFor(() => expect(pin.getAttribute("aria-pressed")).toBe("true"), soon);
    await show("panel-pinned.tsx");
    expect(await screen.findByText("Launch plan", undefined, soon)).toBeTruthy();
    const unpin = screen.getByRole("button", { name: "Pin Launch plan" });
    await vi.waitFor(() => expect(unpin.hasAttribute("disabled")).toBe(false), soon);
    fireEvent.click(unpin);
    expect(await screen.findByText(/Nothing is pinned yet/, undefined, soon)).toBeTruthy();
  });

  it("draws a page's text in the sheet, with Notion's own tags read and none shown", async () => {
    await (await open()).show("sheet-page.tsx", { item: LAUNCH });
    expect((await screen.findByText("March 3", undefined, soon)).tagName).toBe("B");
    expect(screen.getByRole("heading", { level: 4 }).textContent).toBe("Before the launch");
    expect(screen.getAllByRole("row").map((line) => line.textContent)).toEqual(["WhoWhat", "KimAnnouncement", "SamRollout"]);
    expect(screen.getByRole("link", { name: "Launch tasks" }).getAttribute("href")).toContain(TASKS);
    expect(screen.getByText("Load test at twice our peak").previousSibling!.textContent).toBe("☑");
    expect(document.body.textContent).not.toMatch(/<\/?\w/);
  });

  it.each(["\r\n", "\r", "\u2028", "\u2029"])("draws a page whose lines end in %j", async (end) => {
    const page = notion.pages.find((one) => one.id === LAUNCH)!;
    page.text = ["## Plan", "- First", "```", "code", "```", "Last"].join(end);
    await (await open()).show("sheet-page.tsx", { item: LAUNCH });
    expect((await screen.findByRole("heading", { level: 4 }, soon)).textContent).toBe("Plan");
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("code").tagName).toBe("PRE");
    expect(screen.getByText("Last").tagName).toBe("P");
  });

  it("draws a database's rows in the sheet", async () => {
    await (await open()).show("sheet-page.tsx", { item: TASKS });
    expect(await screen.findByRole("link", { name: "Write the help pages" }, soon)).toBeTruthy();
    expect(screen.getByText("In progress · High")).toBeTruthy();
  });
});
