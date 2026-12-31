// @vitest-environment happy-dom
/**
 * A plugin's page fills the main area, with a tab of its own on the left rail. The address names
 * the page and what it was opened on, so a reload, a link and Back land on the same record; a
 * plugin's sidebar is the list beside it, and says which one is open. The fills are stood in
 * (`ui-fills.ts`); the real build and page are the goal check's
 * (`goals/app-kit/a-plugin-page-in-workstation`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workstation } from "../kit.mts";
import { App } from "../src/components/App";
import type { WorkstationPageProps, WorkstationReplyButtonProps, WorkstationSheetProps, WorkstationSidebarProps } from "../src/components/fill-props";
import { fitTabs } from "../src/components/RailTabs";
import { BUILT_IN_LISTS, type RailTab } from "../src/components/rail-tabs";
import { NARROW_QUERY } from "../src/lib/sidebar";
import { scriptedServer } from "./scripted-server";
import { codingTask, POPUP_READ, stubServer, TestProvider } from "./stub-server";
import { setUiFills, type TestFill } from "./ui-fills";

const LEAD = "teammates.chief-of-staff";
const WRITER = "teammates.writer";
const TASK = { sessionId: `conversation:${LEAD}`, taskId: "t1" };

const original = window.matchMedia;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.matchMedia = original;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** A page that keeps a draft of its own, so a remount shows. */
function Contracts({ item, openPage, openTeammate, openTask, openSheet }: WorkstationPageProps) {
  const [draft, setDraft] = useState("");
  return (
    <>
      <p>Reading {item ?? "every contract"}</p>
      <input aria-label="Draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <button onClick={() => openPage("contracts", "globex")}>Next contract</button>
      <button onClick={() => openTeammate(WRITER)}>Its author</button>
      <button onClick={() => openTask(TASK)}>Its task</button>
      <button onClick={() => openSheet("contracts/cell", "renewal")}>Renewal</button>
    </>
  );
}
const PAGE: TestFill = { slot: "pages", key: "contracts", title: "Contracts", fields: { icon: "table" }, component: Contracts };
const CELL: TestFill = {
  slot: "sheets",
  key: "contracts/cell",
  title: "Cell",
  component: ({ item, openPage }: WorkstationSheetProps) => (
    <>
      <p>Cell {item}</p>
      <button onClick={() => openPage("contracts", "initech")}>Its contract</button>
    </>
  ),
};
const SIDEBAR: TestFill = {
  slot: "sidebars",
  key: "contracts",
  title: "Contracts",
  fields: { opens: "contracts" },
  component: ({ openPage, openTeammate, page }: WorkstationSidebarProps) => (
    <>
      {["acme", "globex"].map((id) => (
        <button key={id} aria-current={page?.item === id ? "page" : undefined} onClick={() => openPage("contracts", id)}>
          {id}
        </button>
      ))}
      <button onClick={() => openTeammate(WRITER)}>Ask Writer</button>
    </>
  ),
};

/** The app on what the address names, with one task Lead's conversation filed. */
function renderApp() {
  const { client } = stubServer({ board: { [TASK.sessionId]: [codingTask({ id: TASK.taskId, assignee: "teammates.researcher", title: "Plan it", status: "done" })] } });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={client}>
      <App />
    </TestProvider>,
  );
}
const rail = () => screen.findByRole("navigation", { name: "Rail" });
const tabs = async () => [...(await rail()).querySelectorAll<HTMLElement>("[data-rail-sidebar], [data-rail-page]")].map((el) => el.getAttribute("aria-label"));
const pickTab = async (name: string) => fireEvent.click(await within(await rail()).findByRole("button", { name }));
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));

describe("a plugin's page", () => {
  it("is the one tab filled in on the rail while it is open, though the list beside it still shows", async () => {
    setUiFills([PAGE]);
    renderApp();
    await screen.findByLabelText("Message Lead");
    const filled = async () => [...(await rail()).querySelectorAll("[data-rail-sidebar], [data-rail-page]")].filter((el) => el.classList.contains("bg-foreground")).map((el) => el.getAttribute("aria-label"));
    expect(await filled()).toEqual(["Direct Reports"]);
    await pickTab("Contracts");
    expect(await filled()).toEqual(["Contracts"]);
    expect(within(await rail()).getByRole("button", { name: "Direct Reports" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens from its tab in the conversation's place, and picking a teammate brings the conversation back", async () => {
    setUiFills([PAGE]);
    renderApp();
    await screen.findByLabelText("Message Lead");
    await pickTab("Contracts");
    expect(await within(screen.getByRole("main", { name: "Contracts" })).findByText("Reading every contract")).toBeTruthy();
    // The teammate's panel goes with its conversation, and no teammate is marked open.
    expect(screen.queryByLabelText("Message Lead")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Panel" })).toBeNull();
    expect(within(await rail()).getByRole("button", { name: "Contracts" }).getAttribute("aria-current")).toBe("page");
    expect(address()).toMatchObject({ page: "contracts" });
    await press("Its author");
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(screen.queryByRole("main", { name: "Contracts" })).toBeNull();
    await waitFor(() => expect(address()).toEqual({ worker: WRITER }));
  });

  it("lands on the page and item an address names, and Back returns to the item before", async () => {
    window.history.replaceState(null, "", "/?page=contracts&item=acme");
    setUiFills([PAGE]);
    renderApp();
    expect(await screen.findByText("Reading acme")).toBeTruthy();
    // A draft outlives a move to another item: the page is the same one, handed the new item.
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "check the notice period" } });
    await press("Next contract");
    expect(await screen.findByText("Reading globex")).toBeTruthy();
    expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("check the notice period");
    await waitFor(() => expect(address()).toMatchObject({ page: "contracts", item: "globex" }));
    act(() => {
      window.history.replaceState(null, "", "/?page=contracts&item=acme");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText("Reading acme")).toBeTruthy();
  });

  it("opens a task or a sheet over the page, and a sheet opens the page in its own place", async () => {
    window.history.replaceState(null, "", "/?page=contracts&item=acme");
    setUiFills([PAGE, CELL]);
    renderApp();
    await press("Its task");
    expect(await screen.findByRole("dialog", { name: "Asked Researcher to plan it" }, POPUP_READ)).toBeTruthy();
    expect(screen.getByText("Reading acme")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await press("Renewal");
    expect(await screen.findByText("Cell renewal")).toBeTruthy();
    await press("Its contract");
    expect(await screen.findByText("Reading initech")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens from a button under a reply, on the reply's own record", async () => {
    setUiFills([
      PAGE,
      { slot: "replyButtons", key: "save", component: ({ openPage, ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => openPage("contracts", "from-a-reply")}>Open contract</ReplyButton> },
    ]);
    renderApp();
    fireEvent.click((await screen.findAllByRole("button", { name: "Open contract" }))[0]!);
    expect(await screen.findByText("Reading from-a-reply")).toBeTruthy();
  });

  it("says so when the address names a page no plugin adds, and the team is still there", async () => {
    window.history.replaceState(null, "", "/?page=gone");
    setUiFills([]);
    renderApp();
    expect(await screen.findByText(/No page "gone" is installed/)).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLElement>('button[data-worker="Writer"]')!);
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
  });

  it("draws a page that throws as its error in the main area, and the rest carries on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([{ ...PAGE, component: () => { throw new Error("the page blew up"); } }]);
    renderApp();
    await pickTab("Contracts");
    expect((await within(screen.getByRole("main", { name: "Contracts" })).findByRole("alert")).textContent).toContain("the page blew up");
    fireEvent.click(document.querySelector<HTMLElement>('button[data-worker="Writer"]')!);
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });

  it("is found by its title with ⌘K", async () => {
    setUiFills([PAGE]);
    renderApp();
    await screen.findByLabelText("Message Lead");
    await waitFor(async () => expect(await tabs()).toEqual(["Direct Reports", "Sessions", "Contracts"]));
    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    fireEvent.change(await screen.findByPlaceholderText("A teammate or a page…"), { target: { value: "contr" } });
    fireEvent.click(await screen.findByRole("option", { name: "Contracts" }));
    expect(await screen.findByText("Reading every contract")).toBeTruthy();
  });
});

it("opens with ⌘K and Enter by its exact name, over a teammate whose name holds it", async () => {
  // Writer holds the word too, and teammates are listed first.
  setUiFills([{ ...PAGE, title: "Write" }]);
  renderApp();
  await screen.findByLabelText("Message Lead");
  await waitFor(async () => expect(await tabs()).toEqual(["Direct Reports", "Sessions", "Write"]));
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  const search = await screen.findByPlaceholderText("A teammate or a page…");
  fireEvent.change(search, { target: { value: "write" } });
  await waitFor(() => expect(screen.getAllByRole("option").map((option) => option.textContent)).toHaveLength(2));
  fireEvent.keyDown(search, { key: "Enter" });
  expect(await screen.findByText("Reading every contract")).toBeTruthy();
});

describe("how far down a page is", () => {
  const box = () => document.querySelector<HTMLElement>("[data-page-body]")!;
  const scrollTo = (top: number) => {
    box().scrollTop = top;
    fireEvent.scroll(box());
  };
  /** A list, and the open record in its place or, `beside`, next to it. */
  const listing = (beside: boolean): TestFill => ({
    ...PAGE,
    component: ({ item, openPage }: WorkstationPageProps) => (
      <>
        {item === undefined || beside ? ["acme", "globex"].map((id) => <button key={id} onClick={() => openPage("contracts", id)}>{id}</button>) : null}
        {item === undefined ? null : <><p>Reading {item}</p><button onClick={() => openPage("contracts")}>All</button></>}
      </>
    ),
  });
  const open = async (beside: boolean) => {
    setUiFills([listing(beside)]);
    renderApp();
    await pickTab("Contracts");
    await screen.findByRole("button", { name: "globex" });
    scrollTo(900);
    await press("globex");
    await screen.findByText("Reading globex");
  };

  it("opens a record that takes the list's place at its top, and brings the list back where it was", async () => {
    await open(false);
    expect(box().scrollTop).toBe(0);
    scrollTo(40);
    await press("All");
    await screen.findByRole("button", { name: "acme" });
    expect(box().scrollTop).toBe(900);
  });

  it("keeps still when the record is shown beside its list, so the row that was pressed stays in sight", async () => {
    await open(true);
    expect(box().scrollTop).toBe(900);
    scrollTo(1200);
    await press("All");
    await waitFor(() => expect(screen.queryByText("Reading globex")).toBeNull());
    expect(box().scrollTop).toBe(1200);
  });
});

describe("a plugin's tabs on the left rail", () => {
  it("stand in one order, pages and sidebars alike, each with its icon or its title's first letter", async () => {
    setUiFills([
      { slot: "sidebars", key: "notes", title: "Notes", fields: { order: 2 }, component: () => null },
      { ...PAGE, fields: { order: 1, icon: "table" } },
      { slot: "pages", key: "last", title: "Last", component: () => null },
      { slot: "pages", key: "report", title: "Report", fields: { rail: false }, component: () => null },
    ]);
    renderApp();
    await waitFor(async () => expect(await tabs()).toEqual(["Direct Reports", "Sessions", "Contracts", "Notes", "Last"]));
    expect((await rail()).querySelector('[data-rail-page="contracts"] [data-tab-icon="table"]')).toBeTruthy();
    expect(within(await rail()).getByRole("button", { name: "Notes" }).textContent).toBe("N");
    // ⌥3 is the third tab, whatever kind it is.
    fireEvent.keyDown(document.body, { key: "£", code: "Digit3", altKey: true });
    expect(await screen.findByText("Reading every contract")).toBeTruthy();
  });

  it("show the plugin's own logo where a tab names no icon, on the rail and over the page, and never another plugin's", async () => {
    const LOGO = "data:image/svg+xml;base64,PHN2Zy8+";
    setUiFills([{ ...PAGE, fields: {} }, { slot: "pages", key: "report", title: "Report", component: () => null }, { slot: "sidebars", key: "notes", title: "Notes", fields: { icon: "table" }, component: () => null }]);
    const adds = { legal: [{ kind: "page" as const, key: "contracts", title: "Contracts" }, { kind: "sidebar" as const, key: "notes", title: "Notes", icon: "table" }], plain: [{ kind: "page" as const, key: "report", title: "Report" }] };
    const { client } = stubServer();
    render(
      <TestProvider server={scriptedServer({ speed: 0.05, pluginAdds: adds, pluginIcons: { legal: LOGO } })} client={client}>
        <App />
      </TestProvider>,
    );
    await waitFor(async () => expect((await rail()).querySelector('[data-rail-page="contracts"] img')?.getAttribute("src")).toBe(LOGO));
    expect((await rail()).querySelector('[data-rail-page="report"]')?.textContent).toBe("R");
    expect((await rail()).querySelector('[data-rail-sidebar="notes"] [data-tab-icon="table"]')).toBeTruthy();
    fireEvent.click(within(await rail()).getByRole("button", { name: "Contracts" }));
    await waitFor(() => expect(document.querySelector('[data-page="contracts"] header img')?.getAttribute("src")).toBe(LOGO));
  });

  it("give a sidebar and the page it opens one tab, and the sidebar marks the item that is open", async () => {
    setUiFills([PAGE, SIDEBAR]);
    renderApp();
    await waitFor(async () => expect(await tabs()).toEqual(["Direct Reports", "Sessions", "Contracts"]));
    await pickTab("Contracts");
    expect(await screen.findByText("Reading every contract")).toBeTruthy();
    await press("acme");
    expect(await screen.findByText("Reading acme")).toBeTruthy();
    expect(screen.getByRole("button", { name: "acme" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "globex" }).getAttribute("aria-current")).toBeNull();
    // Away to a teammate and back by the tab: the page opens again, where the open sidebar alone would have folded.
    await press("Ask Writer");
    await screen.findByLabelText("Message Writer");
    await pickTab("Contracts");
    expect(await screen.findByText("Reading every contract")).toBeTruthy();
    // Both already open: the tab folds the list, as a built-in list's does, and the page stays.
    await pickTab("Contracts");
    await waitFor(() => expect(document.querySelector<HTMLElement>("[data-list-panel]")!.hidden).toBe(true));
    expect(screen.getByText("Reading every contract")).toBeTruthy();
  });

  it("count what waits on you, as the view a tab names answers, and show nothing at zero", async () => {
    const fills: TestFill[] = [
      { ...PAGE, fields: { waiting: "contracts-flow/waiting" } },
      { slot: "pages", key: "quiet", title: "Quiet", fields: { waiting: "quiet-flow/waiting" }, component: () => null },
    ];
    setUiFills(fills, [], { "contracts-flow/waiting": 4, "quiet-flow/waiting": 0 });
    renderApp();
    expect((await within(await rail()).findByLabelText("4 waiting on you")).textContent).toBe("4");
    expect((await rail()).querySelectorAll("[data-rail-waiting]")).toHaveLength(1);
  });

  it("close the list that lies over the page on a narrow window, so what was opened shows", async () => {
    window.matchMedia = ((query: string) => ({ matches: query === NARROW_QUERY, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    setUiFills([PAGE, SIDEBAR]);
    renderApp();
    await pickTab("Contracts");
    const panel = document.querySelector<HTMLElement>("[data-list-panel]")!;
    await waitFor(() => expect(panel.hidden).toBe(false));
    await press("acme");
    expect(await screen.findByText("Reading acme")).toBeTruthy();
    expect(panel.hidden).toBe(true);
  });
});

it("opens a page from an item of a section, and marks the item while its page is open", async () => {
  setUiFills([PAGE, { slot: "sectionItems", key: "workers/contracts", fields: { page: "contracts" }, component: () => <span>All contracts</span> }]);
  renderApp();
  await press("All contracts");
  expect(await screen.findByText("Reading every contract")).toBeTruthy();
  expect(screen.getByRole("button", { name: "All contracts" }).getAttribute("aria-current")).toBe("page");
});

it("refuses an icon Workstation doesn't have, naming the ones it does, and a count that names no view", () => {
  const slots = workstation().definition.slots as unknown as Record<string, { schema: { safeParse: (value: unknown) => { success: boolean; error?: { message: string } } } }>;
  const page = slots.pages!.schema;
  const panelTab = slots.panelTabs!.schema;
  const fill = { title: "Contracts", entry: "/ui/contracts.tsx" };
  expect(page.safeParse({ ...fill, icon: "table", waiting: "contracts-flow/waiting", rail: false }).success).toBe(true);
  expect(page.safeParse({ ...fill, icon: "tabel" }).error?.message).toContain("clipboard-list");
  // A right panel tab takes the same names, and refuses the same.
  expect(panelTab.safeParse({ ...fill, icon: "table" }).success).toBe(true);
  expect(panelTab.safeParse({ ...fill, icon: "tabel" }).error?.message).toContain("clipboard-list");
  expect(page.safeParse({ ...fill, waiting: "contracts-flow" }).error?.message).toContain("<flow>/<view>");
});

describe("a page and the sidebar that opens it", () => {
  const list = (key: string): TestFill => ({ slot: "sidebars", key, title: `${key} list`, fields: { opens: key }, component: () => <p>Every one of {key}</p> });
  const page = (key: string): TestFill => ({ slot: "pages", key, title: key, component: ({ item }: WorkstationPageProps) => <p>{key} on {item ?? "none"}</p> });

  it("stand together however the page came to be open: a link in a fresh browser, and Back", async () => {
    window.history.replaceState(null, "", "/?page=alpha&item=a1");
    setUiFills([page("alpha"), list("alpha"), page("beta"), list("beta")]);
    renderApp();
    expect(await screen.findByText("alpha on a1")).toBeTruthy();
    expect(await screen.findByText("Every one of alpha")).toBeTruthy();
    await pickTab("beta list");
    expect(await screen.findByText("Every one of beta")).toBeTruthy();
    act(() => {
      window.history.replaceState(null, "", "/?page=alpha&item=a1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText("alpha on a1")).toBeTruthy();
    expect(within(await rail()).getByRole("button", { name: "alpha list" }).getAttribute("aria-pressed")).toBe("true");
    // Another sidebar, picked while the page stays, is left alone.
    await pickTab("Direct Reports");
    expect(within(await rail()).getByRole("button", { name: "Direct Reports" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("alpha on a1")).toBeTruthy();
  });
});

describe("a page with no sidebar of its own", () => {
  it("has Direct Reports beside it, never another page's list", async () => {
    setUiFills([PAGE, SIDEBAR, { slot: "pages", key: "report", title: "Report", component: () => <p>The report</p> }]);
    renderApp();
    await pickTab("Contracts");
    await screen.findByRole("button", { name: "Ask Writer" });
    await pickTab("Report");
    expect(await screen.findByText("The report")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Ask Writer" })).toBeNull());
    expect(within(await rail()).getByRole("button", { name: "Direct Reports" }).getAttribute("aria-pressed")).toBe("true");
  });
});

it("takes the cursor to the page when ⌥3 opens a sidebar and its page, as the composer it was in is gone", async () => {
  setUiFills([PAGE, SIDEBAR]);
  renderApp();
  const composer = await screen.findByLabelText("Message Lead");
  await waitFor(async () => expect(await tabs()).toEqual(["Direct Reports", "Sessions", "Contracts"]));
  composer.focus();
  fireEvent.keyDown(composer, { key: "£", code: "Digit3", altKey: true });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main", { name: "Contracts" })));
});

describe("more tabs than the window is tall enough for", () => {
  const plugins = Array.from({ length: 19 }, (_, at): RailTab => ({ key: `p${at}`, kind: "page", title: `Plugin ${at}` }));
  const all = [...BUILT_IN_LISTS, ...plugins];
  const keys = (tabs: readonly RailTab[]) => tabs.map((tab) => tab.key);

  it("keeps every tab on the rail or under More, and the button's own place free", () => {
    const { shown, more } = fitTabs(all, 10 * 40, () => false);
    expect(keys([...shown, ...more])).toEqual(keys(all));
    expect(shown).toHaveLength(9);
    // Exactly as many as fit need no button.
    expect(fitTabs(all.slice(0, 10), 10 * 40, () => false).more).toEqual([]);
  });

  it("puts the open tab on the rail, in the last place, so it is never only under More", () => {
    const { shown, more } = fitTabs(all, 10 * 40, (tab) => tab.key === "p15");
    expect(shown.at(-1)?.key).toBe("p15");
    expect(shown).toHaveLength(9);
    expect(keys(more)).toContain("p6");
    expect(new Set([...shown, ...more]).size).toBe(all.length);
  });

  it("keeps the first two tabs in a window too short for any", () => {
    expect(keys(fitTabs(all, 40, () => false).shown)).toEqual(BUILT_IN_LISTS.map((tab) => tab.key));
  });
});
