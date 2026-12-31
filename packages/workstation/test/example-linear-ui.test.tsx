/** The `linear` example plugin's page, built as the app builds it, over the real host and a stand-in for Linear. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel } from "./example-plugin-host";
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

async function show(key: string, steps = [say("Two issues.")]) {
  vi.stubEnv("LINEAR_API_KEY", key);
  const { resolver, calls } = scriptedModel(steps);
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<{ openTeammate: (id: string) => void }>(SLUG, "main-page.tsx")]);
  const openTeammate = vi.fn();
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Page openTeammate={openTeammate} />
    </FlowProvider>,
  );
  return { openTeammate, calls };
}

describe("linear page", () => {
  it("says how to add a key before anything else, and where the key is sent", async () => {
    await show("");
    expect(await screen.findByText(/It needs a key first, which is sent to mcp\.linear\.app and nowhere else/, undefined, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    expect(linear.calls).toEqual([]);
  });

  it("says whose Linear it is, and hands a question to Linear Assistant", async () => {
    const { openTeammate, calls } = await show(KEY);
    expect(await screen.findByText("Connected to Linear as Sam Rivera", undefined, { timeout: 5_000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Ask Linear Assistant"), { target: { value: "What's late?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await vi.waitFor(() => expect(openTeammate).toHaveBeenCalledWith("linear.assistant"), { timeout: 5_000 });
    await vi.waitFor(() => expect(calls[0]?.prompt).toContain("What's late?"), { timeout: 5_000 });
  });

  it("shows a change that waits, exactly as it will be sent, and takes the answer", async () => {
    const text = "Ships on **Friday**\n```\nnot the end";
    await show(KEY, [callTool("mcp__linear__PostComment", { body: text, target: { type: "Issue", id: linear.issues[1]!.id } }), say("Posted.")]);
    fireEvent.change(await screen.findByLabelText("Ask Linear Assistant", undefined, { timeout: 5_000 }), { target: { value: "Comment" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const approve = await screen.findByRole("button", { name: "Approve" }, { timeout: 8_000 });
    expect(document.querySelector("pre")!.textContent).toBe(`ENG-2 Send receipts by email\n\n${text}`);
    expect(linear.issues[1]!.comments).toEqual([]);
    fireEvent.click(approve);
    expect(await screen.findByText("Commented on", { exact: false }, { timeout: 8_000 })).toBeTruthy();
    await vi.waitFor(() => expect(linear.issues[1]!.comments).toEqual([{ by: "Sam Rivera", text }]), { timeout: 5_000 });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("asks before every kind of change until one is unticked, and keeps that", async () => {
    await show(KEY);
    const box = (name: RegExp) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    await screen.findByRole("group", { name: "Ask me before" }, { timeout: 5_000 });
    expect(screen.getAllByRole("checkbox").map((one) => (one as HTMLInputElement).checked)).toEqual([true, true, true]);
    fireEvent.click(box(/Commenting/));
    await vi.waitFor(() => expect(box(/Commenting/).checked).toBe(false), { timeout: 5_000 });
    expect(await screen.findByText(/could then lead to a change you didn't ask for/, undefined, { timeout: 5_000 })).toBeTruthy(); // Kept on the server.
    expect(box(/Creating/).checked && box(/Changing/).checked).toBe(true);
  });

  it("says so when Linear doesn't accept the key, and tries again on request", async () => {
    linear.set.refuse = true;
    await show(KEY);
    expect(await screen.findByText(/didn't accept the key/, undefined, { timeout: 5_000 })).toBeTruthy();
    linear.set.refuse = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Connected to Linear as Sam Rivera", undefined, { timeout: 5_000 })).toBeTruthy();
    expect(document.body.textContent).not.toContain(KEY);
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
    await draw("issue", { ...entry({ url: "javascript:alert(1)" }), description: "<img src=x> ![shot](https://uploads.example/a.png) [bad](javascript:alert(1))", cut: false, estimate: null, parent: null, created: null, subs: [], moreSubs: false, relations: [], pulls: [{ number: 1, title: "Fix", url: "javascript:alert(1)", status: "open" }], history: [], at: Date.now() });
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getAllByRole("link").map((one) => one.getAttribute("href"))).toEqual(["https://uploads.example/a.png"]);
  });

  it("never calls a change made that Linear didn't confirm", async () => {
    await draw("change", { id: "1", tool: "UpdateIssue", issue: "ENG-1", title: "Checkout fails", url: null, lines: ["State: Todo → Done"], by: null, at: 1, approved: true, outcome: "unsure" });
    expect(document.body.textContent).toContain("Linear didn't confirm this");
    expect(document.body.textContent).not.toContain("Changed");
  });
});
