/** The `linear` example plugin's panels and cards, built as the app builds it, over the real host and a stand-in for Linear. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel } from "./example-plugin-host";
import { messageTeammate } from "../plugin-ui/data";
import { linearStandIn, more, type StandIn } from "./linear-stand-in";

const SLUG = "linear";
const KEY = "lin_api_stand_in_0123456789";
let linear: StandIn;
beforeEach(async () => {
  // The host runs in this test's DOM, whose fetch would hold its calls to Linear to a page's same-origin rule.
  (window as unknown as { happyDOM: { settings: { fetch: { disableSameOriginPolicy: boolean } } } }).happyDOM.settings.fetch.disableSameOriginPolicy = true;
  linear = await linearStandIn(KEY);
  // The plugin only ever calls Linear's own address; here the stand-in answers for it.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(String(input) === "https://mcp.linear.app/mcp" ? linear.url : input, init));
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  await linear.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Workstation's own opens the sheet; this one says which it would open. */
const SheetItem = ({ sheet, item, children }: { sheet: string; item?: string; children: ReactNode }) => (
  <button type="button" data-opens={`${sheet} ${item}`}>
    {children}
  </button>
);
type TabOf = { SheetItem: typeof SheetItem };

async function show(panel: string, key = KEY, steps = [say("Hello.")]) {
  vi.stubEnv("LINEAR_API_KEY", key);
  const [app, Panel] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(steps).resolver }), loadScreen<TabOf>(SLUG, `panel-${panel}.tsx`)]);
  const draw = () =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Panel SheetItem={SheetItem} />
      </FlowProvider>,
    );
  draw();
  return { app, draw };
}
const act = (app: Awaited<ReturnType<typeof openPlugin>>, action: string, input: object) => app.client().flow(SLUG).send(action, input as never, { sessionId: `run-${Math.random()}` }).then((sent) => sent.result({ pollMs: 50 }));
const soon = { timeout: 8_000 };

describe("linear panel", () => {
  beforeEach(() => localStorage.clear());

  it("says how to add a key, and where the key is sent", async () => {
    await show("recent", "");
    expect(await screen.findByText(/It needs a key first, which is sent to mcp\.linear\.app and nowhere else/, undefined, soon)).toBeTruthy();
    expect(linear.calls).toEqual([]);
  });

  it("lists the user's own issues by the day they last changed, and everyone's once chosen", async () => {
    linear.issues[2]!.updatedAt = "2020-03-04T12:00:00.000Z";
    await show("recent");
    await screen.findByText("Checkout fails on an expired card", undefined, soon);
    expect(screen.getAllByRole("heading", { level: 4 }).map((one) => one.textContent)).toEqual(["Today", "Mar 4, 2020"]);
    expect(screen.queryByText("Send receipts by email")).toBeNull();
    fireEvent.change(screen.getByLabelText("Changed last"), { target: { value: "all" } });
    expect(await screen.findByText("Send receipts by email", undefined, soon)).toBeTruthy();
  });

  it("pins an issue and unpins it, and the pin shows what Linear says now", async () => {
    const { app } = await show("recent");
    const pin = await screen.findByRole("button", { name: "Pin ENG-1" }, soon);
    await vi.waitFor(() => expect(pin.hasAttribute("disabled")).toBe(false), soon);
    fireEvent.click(pin);
    await vi.waitFor(() => expect(pin.getAttribute("aria-pressed")).toBe("true"), soon);
    cleanup();
    linear.issues[0]!.title = "Checkout fails on any card";
    const Pinned = await loadScreen<TabOf>(SLUG, "panel-pinned.tsx");
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Pinned SheetItem={SheetItem} />
      </FlowProvider>,
    );
    expect(await screen.findByText("Checkout fails on any card", undefined, soon)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pin ENG-1" }));
    expect(await screen.findByText(/Nothing is pinned yet/, undefined, soon)).toBeTruthy();
  });

  it("shows a tab opened again at once, and reads Linear again only when what it shows is over a minute old", async () => {
    vi.stubEnv("LINEAR_API_KEY", KEY);
    const [app, Recent] = await Promise.all([openPlugin(SLUG, { model: scriptedModel([]).resolver }), loadScreen<TabOf>(SLUG, "panel-recent.tsx")]);
    function Tabs() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button onClick={() => setOpen(!open)}>Other tab</button>
          {open ? <Recent SheetItem={SheetItem} /> : null}
        </>
      );
    }
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Tabs />
      </FlowProvider>,
    );
    const awayAndBack = () => [0, 1].forEach(() => fireEvent.click(screen.getByText("Other tab")));
    await screen.findByText("Checkout fails on an expired card", undefined, soon);
    linear.issues[0]!.title = "Checkout fails on any card";
    const asked = linear.calls.length;
    awayAndBack();
    expect(screen.getByText("Checkout fails on an expired card")).toBeTruthy();
    await new Promise((done) => setTimeout(done, 400));
    expect(linear.calls.length).toBe(asked);

    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    awayAndBack();
    expect(screen.getByText("Checkout fails on an expired card")).toBeTruthy(); // Still there while it is read again.
    expect(await screen.findByText("Checkout fails on any card", undefined, soon)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("opens an issue in the sheet, with what Linear says now", async () => {
    linear.issues[0]!.description = "Pay with **an expired card**.";
    const { app } = await show("recent");
    const line = (await screen.findByText("Checkout fails on an expired card", undefined, soon)).closest("button")!;
    expect(line.dataset.opens).toBe("linear-issue ENG-1");
    expect(line.querySelector("button")).toBeNull();
    cleanup();
    const Sheet = await loadScreen<{ item: string }>(SLUG, "sheet-issue.tsx");
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Sheet item="ENG-1" />
      </FlowProvider>,
    );
    expect((await screen.findByText("an expired card", undefined, soon)).tagName).toBe("B");
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("ENG-1 Checkout fails on an expired card");
    expect(screen.getByRole("button", { name: "Pin ENG-1" })).toBeTruthy();
  });

  it("keeps a pin Linear no longer has, or has under another number, and says so", async () => {
    linear.issues.push(...more(11));
    const { app } = await show("pinned");
    await screen.findByText(/Nothing is pinned yet/, undefined, soon);
    for (const one of [...linear.issues.slice(4), { identifier: "ENG-2", title: "Receipts" }, { identifier: "ENG-900", title: "Gone" }]) await act(app, "pin", { id: one.identifier, title: one.title, on: true });
    const moved = linear.issues[1]!;
    linear.moved.set("ENG-2", moved);
    moved.identifier = "PAY-7";
    expect(await screen.findByText(/Linear no longer has it/, undefined, soon)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read it from Linear again" }));
    expect(await screen.findByText(/now PAY-7/, undefined, soon)).toBeTruthy();
    expect(screen.getByText("Made-up issue 110")).toBeTruthy();
  });

  it("says so when Linear doesn't accept the key, and tries again on request", async () => {
    linear.set.refuse = true;
    await show("recent");
    expect(await screen.findByText(/didn't accept the key/, undefined, soon)).toBeTruthy();
    linear.set.refuse = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Checkout fails on an expired card", undefined, soon)).toBeTruthy();
    expect(document.body.textContent).not.toContain(KEY);
  });

  it("lists a change a teammate made, and reads the issues again once it is made", async () => {
    const { app } = await show("recent", KEY, [callTool("mcp__linear__UpdateIssue", { issue: { id: linear.issues[0]!.id }, title: "Cards fail" }), say("Done.")]);
    await screen.findByText("Checkout fails on an expired card", undefined, soon);
    await app.client().flow("connectors").send("setPermission", { connector: "linear", tool: "UpdateIssue", permission: "allow" }, { sessionId: "run-permit" }).then((sent) => sent.result({ pollMs: 50 }));
    await messageTeammate(app.client(), "linear.assistant", "Rename ENG-1");
    expect(await screen.findByText("Cards fail", undefined, { timeout: 15_000 })).toBeTruthy();
    const Changes = await loadScreen<object>(SLUG, "panel-changes.tsx");
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Changes />
      </FlowProvider>,
    );
    expect(await screen.findByText(/, without asking, Linear Assistant/, undefined, soon)).toBeTruthy();
  });
});

describe("linear cards", () => {
  const entry = (over: Record<string, unknown>) => ({ id: "ENG-1", title: "Checkout fails", url: "https://linear.app/example/issue/ENG-1", status: "Todo", type: "unstarted", priority: "High", assignee: "Sam Rivera", due: null, project: null, cycle: null, labels: [], updated: null, ...over });
  const query = { view: { type: "All" }, filter: { assignee: { $is: "current" } } };

  async function draw(name: string, value: object) {
    vi.stubEnv("LINEAR_API_KEY", KEY);
    const [app, CardOf] = await Promise.all([openPlugin(SLUG, { model: scriptedModel([]).resolver }), loadScreen<{ item: { id: string; dataType: string; value: object } }>(SLUG, `card-${name}.tsx`)]);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <CardOf item={{ id: "one", dataType: `linear:${name}`, value }} />
      </FlowProvider>,
    );
  }
  const headings = () => screen.getAllByRole("heading", { level: 4 }).map((one) => one.textContent);

  it("groups a list, regroups it, and opens an issue in place with what Linear says now", async () => {
    linear.issues[0]!.description = "Pay with **an expired card**.";
    await draw("issues", {
      title: "Assigned to you", query, first: null, groupBy: "priority", layout: "list", more: false, at: Date.now(),
      issues: [entry({ id: "ENG-7", title: "Slow page", priority: "Low", status: "In Review", type: "started" }), entry({}), entry({ id: "ENG-9", title: "Lost order", priority: "Urgent", due: "2020-01-01" })],
    });
    expect(headings()).toEqual(["Urgent1", "High1", "Low1"]);
    expect(screen.getByText(/^Was due/)).toBeTruthy();
    expect(screen.queryByText("Sam Rivera")).toBeNull(); // The same person on each: the title says it.
    fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "status" } });
    expect(headings()).toEqual(["In Review1", "Todo2"]);
    fireEvent.click(screen.getByRole("button", { name: /Checkout fails/ }));
    expect((await screen.findByText("an expired card", undefined, { timeout: 5_000 })).tagName).toBe("B");
    expect(screen.getByRole("link", { name: "Open ENG-1 in Linear" }).getAttribute("href")).toBe("https://linear.app/example/issue/ENG-1");
  });

  it("asks Linear the same again on request, says how much of it is shown, and never shows a part as the whole", async () => {
    linear.issues.push(...more(8));
    await draw("issues", { title: "Mine", query, first: null, groupBy: "none", layout: "list", more: true, at: Date.now(), issues: [entry({})] });
    expect(screen.getByText("first 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read it from Linear again" }));
    expect(await screen.findByText("Made-up issue 107", undefined, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByText(/^first/)).toBeNull();
    linear.set.refuse = true;
    linear.issues.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Read it from Linear again" }));
    expect(await screen.findByRole("alert", undefined, { timeout: 8_000 })).toBeTruthy();
    expect(screen.getByText("Made-up issue 107")).toBeTruthy();
  });

  it("puts the assistant's own groups first and everything it left out last, as a board", async () => {
    await draw("issues", { title: "Next", query, first: null, groupBy: "status", layout: "board", groups: [{ title: "Can start now", issues: ["ENG-2"] }], more: false, at: Date.now(), issues: [entry({}), entry({ id: "ENG-2", title: "Receipts" })] });
    expect(headings()).toEqual(["Can start now1", "Everything else1"]);
    expect(within(screen.getByRole("group", { name: "Board" })).getByText("Receipts")).toBeTruthy();
  });

  it("links to nothing but https, and draws outside text as text", async () => {
    await draw("issue", { ...entry({ url: "javascript:alert(1)" }), description: "> Said by a customer\n\n<img src=x> ![shot](https://uploads.example/a.png) [bad](javascript:alert(1))", cut: false, estimate: null, parent: null, created: null, subs: [], moreSubs: false, relations: [], pulls: [{ number: 1, title: "Fix", url: "javascript:alert(1)", status: "open" }], history: [], at: Date.now() });
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("blockquote")!.textContent).toBe("Said by a customer");
    expect(screen.getAllByRole("link").map((one) => one.getAttribute("href"))).toEqual(["https://uploads.example/a.png"]);
  });

  it("never calls a change made that Linear didn't confirm", async () => {
    await draw("change", { id: "1", tool: "UpdateIssue", issue: "ENG-1", title: "Checkout fails", url: null, lines: ["State: Todo → Done"], by: null, at: 1, approved: true, outcome: "unsure" });
    expect(document.body.textContent).toContain("Linear didn't confirm this");
    expect(document.body.textContent).not.toContain("Changed");
    cleanup();
    await draw("change", { id: "1", tool: "UpdateIssue", issue: "ENG-1", title: "Checkout fails", url: null, lines: [], by: null, at: 1, approved: true, outcome: "refused" });
    expect(document.body.textContent).toMatch(/Refused: .*Nothing was changed/);
    expect(document.body.textContent).not.toContain("Not confirmed");
  });
});
