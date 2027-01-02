/**
 * The `resource-explorer` example plugin's screens, built as the page builds them. The debug reads answer
 * from here: which records they may give is the engine's to test (`debug-stored-routes.test.ts`). One test
 * asks the real host, whose debug reads are off, as in an ordinary install.
 */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "resource-explorer";
type At = { key: string; item?: string };
type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
type ListProps = { page?: At; openPage: (key: string, item?: string) => void };

beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await closePlugins();
});

const resource = (key: string, scope: "user" | "org", recordCount: number, more: object = {}) => ({
  flow: "agent", ref: key.split("/")[0], scope, key, isCollection: key.includes("*"), declaredBy: ["agent"], isolated: false, recordCount, bytes: recordCount * 100, secret: [], ...more,
});
const STORED = {
  generatedAt: "",
  resources: [resource("runs/**", "user", 2), resource("skills/*", "user", 0), resource("keys/*", "org", 1, { secret: ["value"] })],
  undeclared: [{ scope: "org", storageKey: "old-plugin/x", bytes: 10 }],
  undeclaredCount: 1,
};
const record = (storageKey: string, state: unknown, hasContent = false) => ({ storageKey, topic: storageKey, state, hasContent, ...(hasContent ? { contentByteLength: 12 } : {}) });
const RECORDS: Record<string, unknown[]> = {
  runs: [record("runs/one", { status: "done", checks: [{ name: "Tests" }] }, true), record("runs/two", null, true)],
  keys: [record("keys/linear", { setAt: "today" })],
};
const holding = (ref: string) => RECORDS[ref] as { storageKey: string; topic: string }[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asked: string[] = [];
const answers: typeof fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
  asked.push(`${init?.method ?? "GET"} ${url.pathname}`);
  const [, ref, what] = url.pathname.split("/debug/resources")[1]?.split("/").slice(1) ?? [];
  if (url.pathname.endsWith("/debug/resources")) return json(STORED);
  if (what === "content") return new Response("<b>the text</b>");
  if (what === "items") return json({ items: holding(ref!).filter((one) => one.storageKey.includes(url.searchParams.get("topic") ?? "")).map(({ storageKey, topic }) => ({ storageKey, topic, bytes: 1_500 })), nextCursor: null });
  const one = what === "record" ? holding(ref!).find((held) => held.storageKey === url.searchParams.get("key")) : undefined;
  if (what === "record") return one === undefined ? json({ error: "record_not_found" }, 404) : json(one);
  return json({ error: "not_found" }, 404);
};

async function show(fetcher: typeof fetch) {
  const [Page, List] = await Promise.all([loadScreen<PageProps>(SLUG, "main-page.tsx"), loadScreen<ListProps>(SLUG, "main-list.tsx")]);
  function Both() {
    const [at, setAt] = useState<At>({ key: SLUG });
    const openPage = (key: string, item?: string) => setAt({ key, item });
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <nav aria-label="List"><List page={at} openPage={openPage} /></nav>
        <main><Page item={at.item} openPage={openPage} /></main>
      </FlowProvider>
    );
  }
  render(<Both />);
  const main = within(screen.getByRole("main"));
  const list = within(screen.getByRole("navigation"));
  return { main, list };
}

describe("resource-explorer screens", () => {
  it("goes from the list to a resource to a record, data and text, and only reads", async () => {
    asked.length = 0;
    const { main, list } = await show(answers);
    expect(await main.findByRole("heading", { name: "3 records in 2 resources" })).toBeTruthy();

    fireEvent.click(await list.findByRole("button", { name: /^runs/ }));
    expect(await main.findByText("Pick a record to see what it holds.")).toBeTruthy();
    expect(await main.findAllByText("1.5 KB")).toHaveLength(2);
    // The list is names and sizes. Reading what each record holds is what made a large store never load.
    expect(asked.filter((path) => /\/(record|content)$/.test(path))).toEqual([]);
    fireEvent.click(await main.findByRole("button", { name: /^one/ }));
    const opened = within(await main.findByRole("article", { name: "one" }));
    expect(opened.getByText("done")).toBeTruthy();

    fireEvent.click(opened.getByRole("button", { name: /^Text/ }));
    // Drawn as text: markup in a record must never become part of the page.
    expect(await opened.findByText("<b>the text</b>")).toBeTruthy();

    // A record with text and no fields opens on its text.
    fireEvent.click(main.getByRole("button", { name: /^two/ }));
    expect(await main.findByText("<b>the text</b>")).toBeTruthy();
    // A view is a read too, sent as a POST: the page around a plugin asks a few.
    expect(asked.filter((one) => !one.startsWith("GET ") && !one.includes("/views/"))).toEqual([]);
  });

  it("says which fields are secret, and lists what is left behind by name only", async () => {
    const { main, list } = await show(answers);
    fireEvent.click(await list.findByRole("button", { name: /^keys/ }));
    expect((await main.findByText(/never shown here/)).textContent).toContain("value");
    fireEvent.click(list.getByRole("button", { name: /^No longer used/ }));
    expect(await main.findByText("old-plugin/x")).toBeTruthy();
  });

  it("hides empty resources until asked, and a search finds them", async () => {
    const { list } = await show(answers);
    await list.findByRole("button", { name: /^runs/ });
    expect(list.queryByRole("button", { name: /^skills/ })).toBeNull();
    fireEvent.change(list.getByLabelText("Search resources"), { target: { value: "SKI" } });
    expect(await list.findByRole("button", { name: /^skills/ })).toBeTruthy();
    expect(list.queryByRole("button", { name: /^runs/ })).toBeNull();
  });

  it("marks what is internal, filters by it, and says nothing where the server doesn't", async () => {
    const before = STORED.resources;
    STORED.resources = [resource("runs/**", "user", 2, { userVisible: false }), resource("notes/*", "user", 3, { userVisible: true }), resource("skills/*", "user", 0, { userVisible: true })];
    try {
      const { main, list } = await show(answers);
      expect((await main.findByRole("button", { name: "runs" })).closest("td")!.textContent).toContain("internal");
      expect(main.getByRole("button", { name: "notes" }).closest("td")!.textContent).not.toContain("internal");
      fireEvent.change(list.getByLabelText("Which resources"), { target: { value: "visible" } });
      expect(list.queryByRole("button", { name: /^runs/ })).toBeNull();
      // The empty one stays hidden, and is still counted.
      expect(list.getByRole("button", { name: "Show 1 empty" })).toBeTruthy();
      // Nothing says whether a record left behind was internal.
      expect(list.queryByRole("button", { name: /^No longer used/ })).toBeNull();
      fireEvent.change(list.getByLabelText("Which resources"), { target: { value: "internal" } });
      expect(list.queryByRole("button", { name: /^notes/ })).toBeNull();
      fireEvent.click(list.getByRole("button", { name: /^runs/ }));
      expect(await main.findByText(/· internal/)).toBeTruthy();
    } finally {
      STORED.resources = before;
    }
    cleanup();
    const old = await show(answers);
    await old.list.findByRole("button", { name: /^runs/ });
    expect(old.list.queryByLabelText("Which resources")).toBeNull();
    expect(old.main.queryByText(/internal/)).toBeNull();
  });

  it("says so when a record is gone", async () => {
    const { main, list } = await show(answers);
    fireEvent.click(await list.findByRole("button", { name: /^runs/ }));
    const button = await main.findByRole("button", { name: /^one/ });
    const kept = RECORDS.runs!.shift()!;
    try {
      fireEvent.click(button);
      expect(await main.findByText("This record isn’t stored any more.")).toBeTruthy();
    } finally {
      RECORDS.runs!.unshift(kept);
    }
  });

  // The timer used to start over every 15 seconds and drop the answer on its way, so a slow store never showed.
  it("waits for a slow answer, says for how long, and asks once for the list and the page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    asked.length = 0;
    const { main } = await show(async (input, init) => {
      const answer = await answers(input, init);
      await new Promise((go) => setTimeout(go, 40_000));
      return answer;
    });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(main.getByText(/Counting what is stored/).textContent).toMatch(/\d\d seconds so far/);
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(main.getByRole("heading", { name: "3 records in 2 resources" })).toBeTruthy();
    expect(asked.filter((path) => path.endsWith("/debug/resources"))).toHaveLength(1);
  });

  it("gives up on a server that never answers, and tries again when asked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let stuck = true;
    const { main } = await show((input, init) => (stuck ? new Promise(() => {}) : answers(input, init)));
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(main.getByRole("alert").textContent).toContain("took more than a minute");
    stuck = false;
    fireEvent.click(main.getByRole("button", { name: "Try again" }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(main.getByRole("heading", { name: "3 records in 2 resources" })).toBeTruthy();
  });

  it("says the DevTool is off on a host whose debug reads are closed", async () => {
    vi.stubEnv("FSDEV_DEBUG_ENDPOINTS", "");
    const { main } = await show((await openPlugin(SLUG)).fetcher);
    expect(await main.findByRole("heading", { name: "The DevTool is off" })).toBeTruthy();
  });

  it("says Workstation needs an update where the read doesn't exist", async () => {
    const { main } = await show(async () => json({ error: "not_found" }, 404));
    expect(await main.findByRole("heading", { name: "Workstation needs an update" })).toBeTruthy();
  });
});
