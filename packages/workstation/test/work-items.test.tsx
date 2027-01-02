// @vitest-environment happy-dom
/**
 * The work items' screens, over records the test names: the list says what waits on you first and
 * folds what's closed, an item's page sends each press as itself and says a refusal in the server's
 * words, a question is answered wherever it's drawn, *New issue* adds and runs one, a section of
 * tasks is drawn by item, and a pull request reads as its shared record has it. The host and the
 * real views are the goal check's (`goals/work-items/follow-and-steer-an-item`).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/browser";
import { SessionOverlayArea, SessionOverlayProvider } from "@flow-state-dev/ui/components/session-overlay.tsx";
import { MOST_LISTED, type ListedWorkItem, type WorkItem } from "@flow-state-dev/work-items/browser";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { ItemWaits } from "../src/components/work/ItemWaits";
import { WorkPage } from "../src/components/work/WorkPage";
import { WorkSidebar } from "../src/components/work/WorkSidebar";
import { groupedByItem, LIST_PAGE } from "../src/lib/work-items";
import { AppProvider } from "../src/app";
import { rosterEntry } from "./scripted-server";
import { codingTask, lookById, POPUP_READ, Refused, stubServer, type Posted, type StubData } from "./stub-server";

const clear = () => {
  cleanup();
  window.localStorage.clear();
};
beforeEach(clear);
afterEach(clear);

const ME = "u";
const TYPES = [
  { name: "issue", hasSource: false, milestones: [{ name: "built", rounds: 3 }, { name: "checked", rounds: 2 }] },
  { name: "pull-request", hasSource: true, milestones: [] },
];
const listed = (over: Partial<ListedWorkItem> = {}): ListedWorkItem => ({ type: "issue", key: "a", status: "inProgress", outcome: null, title: "Fix the export", facts: null, priority: null, forUser: ME, holder: ME, milestone: "built", round: { now: 2, most: 3 }, partOf: null, waits: null, changedAt: "2027-01-01T00:00:00.000Z", ...over });
const item = (over: Partial<WorkItem> = {}): WorkItem =>
  ({
    type: "issue", key: "a", status: "inProgress", outcome: null, forUser: ME, facts: null, lookedAt: null, lookFailed: null, title: "Fix the export",
    goal: { text: "Exports open in Excel.", version: 1, by: ME, at: "2027-01-01T00:00:00.000Z" }, proposedGoal: null, criteria: null, proposedCriteria: null, results: [], priority: null, fields: {}, plan: null,
    milestone: "built", rounds: {}, judged: null, movedOn: {}, filed: {}, note: null, question: null, holder: ME, starts: 1, cancelled: null, requests: [], links: [], linkedFrom: [], blocked: false, history: [], ...over,
  }) as WorkItem;
const question = (over = {}) => ({ number: 3, text: "Which separator?", options: ["Comma", "Semicolon"], ownWords: true, at: "2027-01-01T00:00:00.000Z", ...over }) as unknown as WorkItem["question"];
const links = { openPage: vi.fn(), openTeammate: vi.fn(), openTask: vi.fn(), openSheet: vi.fn() };
/** What was sent to the work items' flow under `action`. */
const sent = (posts: readonly Posted[], action: string) => posts.filter(({ path }) => path.startsWith("/api/flows/work-item/") && path.endsWith(`/actions/${action}`)).map(({ body }) => body.input);
const draw = (ui: React.ReactNode, data: StubData = {}) => {
  const server = stubServer(data);
  const connection = { fetcher: server.fetcher };
  render(<AppProvider client={server.client} connection={connection} pollIntervalMs={100}>{ui}</AppProvider>);
  return server;
};

describe("the list", () => {
  it("puts what waits on you first, then by priority, under each type, and folds what's closed and what nobody here started", async () => {
    draw(<WorkSidebar {...links} />, {
      work: { list: {
        types: TYPES,
        open: [listed({ key: "low", title: "Low", priority: "P3" }), listed({ key: "high", title: "High", priority: "P1" }), listed({ key: "asks", title: "Asks", waits: "Which one?" }), listed({ type: "pull-request", key: "github.com/acme/app/7", title: "Bump", milestone: null, partOf: "High" })],
        closed: { items: [listed({ key: "gone", title: "Gone", status: "done", outcome: "done" })], more: true },
        observed: { items: [listed({ type: "pull-request", key: "github.com/acme/app/9", title: "A stranger's", forUser: null, holder: null })], more: false },
      } },
    });
    const issues = (await screen.findByRole("heading", { name: /^Issues/ }, POPUP_READ)).closest("section")!;
    expect(within(issues).getAllByRole("button").map((each) => each.querySelector("span span")!.textContent)).toEqual(["Asks", "High", "Low"]);
    expect(within(issues).getAllByText("Waits for you")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: /^Pull requests/ }).closest("section")!.textContent).toContain("For High");
    expect(screen.queryByText("Gone")).toBeNull();
    expect(screen.queryByText(/A stranger's/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Done and cancelled/ }));
    expect(screen.getByText("Gone")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Observed/ }));
    fireEvent.click(screen.getByText(/A stranger's/));
    expect(links.openPage).toHaveBeenLastCalledWith("work", "pull-request:github.com%2Facme%2Fapp%2F9");
  });

  it("offers more only up to the most one read may ask for", async () => {
    draw(<WorkSidebar {...links} />, { work: { list: { types: TYPES, closed: { items: [listed({ key: "gone", status: "done", outcome: "done" })], more: true } } } });
    fireEvent.click(await screen.findByRole("button", { name: /^Done and cancelled/ }, POPUP_READ));
    for (let asked = LIST_PAGE; asked < MOST_LISTED; asked += LIST_PAGE) fireEvent.click(await screen.findByRole("button", { name: "Show more" }, POPUP_READ));
    await screen.findByText("Fix the export", {}, POPUP_READ);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});

describe("an item's page", () => {
  const open = async (shown: WorkItem, data: StubData = {}) => {
    const server = draw(<WorkPage item={`issue:${shown.key}`} {...links} />, { records: { [shown.key]: shown }, work: { list: { types: TYPES } }, ...data });
    await screen.findByRole("article", { name: "Fix the export" }, POPUP_READ);
    return server;
  };

  it("stops what you run", async () => {
    const server = await open(item());
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(sent(server.posts, "press")).toEqual([{ type: "issue", key: "a", press: "stop" }]), POPUP_READ);
  });

  it("takes over somebody else's only after showing the goal it will run for", async () => {
    const server = await open(item({ forUser: "maya", holder: "maya" }));
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Exports open in Excel.");
    expect(sent(server.posts, "press")).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(sent(server.posts, "press")).toEqual([{ type: "issue", key: "a", press: "takeOver", seen: { goal: 1, criteria: 0 } }]), POPUP_READ);
  });

  it("takes over what was read, whatever changed while the dialog was open", async () => {
    const theirs = item({ forUser: "maya", holder: "maya" });
    const records = { a: theirs };
    const server = await open(theirs, { records });
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    const dialog = await screen.findByRole("dialog");
    records.a = item({ forUser: "maya", holder: null, goal: { ...theirs.goal!, text: "Exports open in Numbers.", version: 2 } });
    await waitFor(() => expect(document.querySelector("[data-item-holder]")!.textContent).toBe("Nobody has it"), POPUP_READ);
    expect(dialog.textContent).toContain("Take over from maya?");
    expect(dialog.textContent).toContain("Exports open in Excel.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Take over" }));
    // The server refuses a version that isn't the latest.
    await waitFor(() => expect(sent(server.posts, "press")).toMatchObject([{ press: "takeOver", seen: { goal: 1 } }]), POPUP_READ);
  });

  it("says a refusal in the server's words", async () => {
    await open(item({ holder: null }), { answer: () => ({ item: null, refused: "It waits on another issue." }) });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect((await screen.findByRole("alert", {}, POPUP_READ)).textContent).toBe("It waits on another issue.");
  });

  it("answers its question with one of its choices, and shows only its title and history when its type is gone", async () => {
    const server = await open(item({ question: question() }));
    fireEvent.click(screen.getByRole("button", { name: "Semicolon" }));
    await waitFor(() => expect(sent(server.posts, "answer")).toEqual([{ type: "issue", key: "a", number: 3, answer: "Semicolon" }]), POPUP_READ);
    cleanup();
    await open(item(), { work: { list: { types: [] } } });
    await screen.findByText(/no longer has the type/, {}, POPUP_READ);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.queryByText("Exports open in Excel.")).toBeNull();
  });

  it("says what GitHub has of a pull request, whose key ends in its number", async () => {
    const key = "github.com/acme/app/7";
    const pull = item({ type: "pull-request", key, title: null, facts: { title: "Bump", state: "open", url: "https://github.com/acme/app/pull/7", checks: "red", reviews: { said: "none", by: [] } } } as never);
    draw(<WorkPage item={`pull-request:${encodeURIComponent(key)}`} {...links} />, { records: { [key]: pull }, work: { list: { types: TYPES } } });
    expect((await screen.findByRole("region", { name: "Pull request #7" }, POPUP_READ)).textContent).toContain("GitHub checks");
  });

  it("keeps a stopped one's question, and doesn't say it waits for you, as the list doesn't", async () => {
    await open(item({ question: question(), holder: null }));
    expect(screen.getByRole("button", { name: "Semicolon" })).toBeTruthy();
    expect(screen.queryByText("Waits for you")).toBeNull();
  });
});

describe("a card in the lead's chat", () => {
  it("is drawn for what waits on you, answers it, and goes once the record says it's answered", async () => {
    const data: StubData = { records: { a: item({ question: question() }) }, work: { needs: [{ id: "issue:a:question-3", title: "Fix the export", why: "Which separator?", item: "issue:a" }] } };
    const server = draw(<ItemWaits />, data);
    const card = await screen.findByRole("region", { name: "Fix the export waits for you" }, POPUP_READ);
    fireEvent.click(within(card).getByRole("button", { name: "Comma" }));
    await waitFor(() => expect(sent(server.posts, "answer")).toEqual([{ type: "issue", key: "a", number: 3, answer: "Comma" }]), POPUP_READ);
    data.work!.needs = [];
    await waitFor(() => expect(screen.queryByRole("region", { name: /waits for you/ })).toBeNull(), POPUP_READ);
  });

  it("shows a stopped item's new goal and not its old question, and nothing once neither waits", async () => {
    const proposedGoal = { text: "Say it in one page.", why: null, by: "leo", at: "2027-01-01T00:00:00.000Z", replaces: 1 } as WorkItem["proposedGoal"];
    const records = { a: item({ question: question(), holder: null, proposedGoal }) };
    draw(<ItemWaits />, { records, work: { needs: [{ id: "issue:a:goal-1", title: "Fix the export", why: "A new goal", item: "issue:a" }] } });
    const card = await screen.findByRole("region", { name: "Fix the export waits for you" }, POPUP_READ);
    expect(card.textContent).toContain("Say it in one page.");
    expect(card.textContent).not.toContain("Which separator?");
    // The item is read before the list of what waits is.
    records.a = item();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Fix the export waits for you" })).toBeNull(), POPUP_READ);
  });
});

const CODERS = [rosterEntry({ id: "teammates.cursor", name: "Cursor", flow: CODER_FLOW }), rosterEntry({ id: "teammates.codex", name: "Codex", flow: CODER_FLOW })];

describe("New issue", () => {
  it("adds and starts one for the coder picked, remembers the coder, and opens it", async () => {
    const server = draw(<WorkPage {...links} />, { roster: CODERS, answer: () => ({ item: item({ key: "new" }) }) });
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Fix the export" } });
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: "Exports open in Excel." } });
    fireEvent.change(screen.getByLabelText(/^Criteria/), { target: { value: "- Opens with no warning\n\nKeeps the dates" } });
    const submit = screen.getByRole("button", { name: "Add and start" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    await screen.findByRole("option", { name: /Codex/ }, POPUP_READ);
    fireEvent.change(screen.getByLabelText(/^Coder/), { target: { value: "teammates.codex" } });
    fireEvent.click(submit);
    await waitFor(() => expect(links.openPage).toHaveBeenLastCalledWith("work", "issue:new"), POPUP_READ);
    expect(sent(server.posts, "create")).toEqual([{ type: "issue", title: "Fix the export", goal: "Exports open in Excel.", criteria: ["Opens with no warning", "Keeps the dates"], fields: { coder: "teammates.codex" }, start: true }]);
    cleanup();
    draw(<WorkPage {...links} />, { roster: CODERS });
    await waitFor(() => expect((screen.getByLabelText(/^Coder/) as HTMLSelectElement).value).toBe("teammates.codex"), POPUP_READ);
  });
});

describe("a teammate's panel", () => {
  const A = { id: "issue:a", name: "Fix the export" };
  const B = { id: "issue:b", name: "Other" };

  it("draws an item's tasks together from two on, and one alone with its name, unless it waits on you", () => {
    const tasks = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }];
    const under = (task: { id: string }) => ({ "1": A, "2": B, "4": A })[task.id];
    expect(groupedByItem(tasks, under, () => false)).toEqual([{ item: A, tasks: [{ id: "1" }, { id: "4" }] }, { task: { id: "2" }, item: B }, { task: { id: "3" } }]);
    expect(groupedByItem(tasks, under, (id) => id === B.id)[1]).toEqual({ item: B, tasks: [{ id: "2" }] });
  });

  const URL = "https://github.com/acme/app/pull/7";
  const KEY = "github.com/acme/app/7";
  const done = codingTask({ id: "t-a", assignee: "teammates.coder", harness: "codex", title: "Write it", status: "done", run: { sessionId: "run-a", requestId: "q", attempt: 1 } });
  const panel = (data: StubData) => {
    return draw(
      <SessionOverlayProvider><SessionOverlayArea>
        <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
      </SessionOverlayArea></SessionOverlayProvider>,
      { board: { s1: [done] }, recorded: { "run-a": { pullRequests: [{ number: 7, url: URL, title: "Old title", state: "open" }] } }, ...data },
    );
  };
  const openTab = async () => fireEvent.click(await screen.findByRole("tab", { name: /^Pull requests/ }, POPUP_READ));
  const pull = (state: string) => item({ type: "pull-request", key: KEY, title: null, facts: { title: "New title", state } } as never);

  it("says a pull request's state and title as its shared record has them, over what its run last saw", async () => {
    const server = panel({ records: { [KEY]: pull("merged") } });
    await openTab();
    fireEvent.click(await screen.findByRole("button", { name: /^Merged or closed/ }, POPUP_READ));
    expect(within(screen.getByRole("list", { name: "Merged or closed pull requests" })).getByRole("link", { name: /#7 New title/ })).toBeTruthy();
    expect(sent(server.posts, "follow")).toEqual([]);
  });

  it("gives an open one from before there were shared records one, once, as the tab opens", async () => {
    const server = panel({ answer: () => ({ item: pull("open") }) });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent(server.posts, "follow")).toEqual([]);
    await openTab();
    await waitFor(() => expect(sent(server.posts, "follow")).toEqual([{ type: "pull-request", key: KEY }]), POPUP_READ);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent(server.posts, "follow")).toHaveLength(1);
  });

  it("says why an open one couldn't be given one", async () => {
    panel({ answer: () => ({ item: null, refused: "A pull-request isn't at a source." }) });
    await openTab();
    expect((await screen.findByRole("alert", {}, POPUP_READ)).textContent).toContain("isn't at a source");
  });

  it("reads the open ones again on Refresh, and says why one couldn't be read", async () => {
    const server = panel({ records: { [KEY]: pull("open") }, answer: (posted) => {
      if (posted.path.endsWith("/actions/look")) throw new Refused(500, "gh is not signed in");
      return undefined;
    } });
    await openTab();
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }, POPUP_READ));
    expect((await screen.findByRole("alert", {}, POPUP_READ)).textContent).toMatch(/gh is not signed in/);
    expect(sent(server.posts, "look")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /#7 New title/ })).toBeTruthy();
  });
});
