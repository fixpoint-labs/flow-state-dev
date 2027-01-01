// @vitest-environment happy-dom
/**
 * A teammate's panel is three tabs, *Tasks*, *Routines* and *PRs* (named
 * *Pull requests* to a screen reader), each with its count, the last one picked
 * kept per teammate. *Tasks* carries a yellow pill counting what waits on you,
 * on the tab you are on too. *PRs* carries none: a pull request has nothing to
 * answer in the panel, it only links out. *PRs* lists the pull requests the runs
 * of this conversation's tasks recorded, open ones first, each linked and
 * naming the task that opened it; *Merged or closed* starts collapsed, and each
 * section shows ten, then ten more per *Load more*. A task card carries a `#N`
 * badge per open pull request its run recorded.
 *
 * Red before this: the panel stacked *Tasks* over *Routines* with no tabs and
 * listed no pull requests anywhere.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rosterEntry, scriptedServer } from "./scripted-server";
import { codingTask, hold, POPUP_READ, stubServer, TestProvider, type StubData, lookById } from "./stub-server";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { usePanelFolded } from "../src/lib/rail";
import type { Popup } from "../src/components/Popups";
import type { WorkstationPanelTabProps } from "../kit.mts";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const NOW = Date.now();
const MIN = 60_000;

const coding = (id: string, over: Partial<CodingBoardTask>, completedAt?: number): CodingBoardTask =>
  codingTask({ id, assignee: "teammates.cursor", harness: "cursor", title: `Task ${id}`, status: "running", startedAt: NOW - 10 * MIN, ...(completedAt === undefined ? {} : { completedAt }), ...over });

const TASKS: CodingBoardTask[] = [
  coding("t-open", { run: { sessionId: "run-a", requestId: "q-a", attempt: 1 }, pullRequests: [7] }),
  coding("t-asks", { run: { sessionId: "run-b", requestId: "q-b", attempt: 1 }, asks: [hold("review", "Review the work", { taskId: "t-asks" })] }),
  coding("t-merged", { status: "done", run: { sessionId: "run-c", requestId: "q-c", attempt: 1 } }, NOW - 5 * MIN),
  coding("t-none", { status: "done" }, NOW - 50 * MIN),
];

const RECORDED: StubData["recorded"] = {
  "run-a": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Add a welcome line", state: "open" }] },
  "run-b": { pullRequests: [{ number: 9, url: "https://github.com/o/r/pull/9", title: "Fix the footer", state: "draft" }] },
  "run-c": { pullRequests: [{ number: 5, url: "https://github.com/o/r/pull/5", title: "Bump the deps", state: "merged" }] },
};

const ROUTINES = [
  { id: "clock:daily", name: "daily", worker: "chief", paused: false, trigger: { clock: { cron: "0 9 * * *", timezone: "UTC", nextRunAt: null } } },
];

function renderPanel(data: StubData = { board: { s1: TASKS }, recorded: RECORDED, routines: ROUTINES }, onOpen: (popup: Popup) => void = () => {}, workerId = "chief", fills = false, openedSheet?: { sheet: string; item?: string }) {
  const { client } = stubServer(data);
  // A plugin's tab is read through the page's fills view, which the scripted server answers.
  return render(
    <TestProvider client={client} {...(fills ? { server: scriptedServer({ speed: 0.05 }) } : {})}>
      <FoldablePanel workerId={workerId} onOpen={onOpen} openedSheet={openedSheet} />
    </TestProvider>,
  );
}

/** The panel with its fold kept as the page keeps it, in this browser. */
function FoldablePanel({ workerId, onOpen, openedSheet }: { workerId: string; onOpen: (popup: Popup) => void; openedSheet?: { sheet: string; item?: string } }) {
  const { folded, setFolded } = usePanelFolded();
  return <TeammatePanel worker={rosterEntry({ id: workerId, name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} openedSheet={openedSheet} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={onOpen} folded={folded} onFold={setFolded} />;
}

const panelTabs = () => within(screen.getByRole("tablist", { name: "Panel" }));
const top = (name: string) => panelTabs().getByRole("tab", { name: new RegExp(`^${name}`) });
/** A tab's name and count, as a screen reader and its tooltip have them: the rail draws only its icon and count. */
const shown = (tab: HTMLElement) => tab.getAttribute("aria-label");
const waitingPill = (tab: HTMLElement) => tab.querySelector<HTMLElement>("[data-attention]");

describe("a teammate's panel tabs", () => {
  it("heads the open tab with its name and count, so the panel says which tab it is on though the rail shows only icons", async () => {
    renderPanel();
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 2/), POPUP_READ);
    const header = () => within(screen.getByRole("tabpanel"));
    expect(header().getByRole("heading", { level: 2 }).textContent).toBe("Tasks");
    expect(screen.getByRole("tabpanel").querySelector("[data-panel-header]")?.textContent).toBe("Tasks2 active");
    fireEvent.click(top("Pull requests"));
    expect(header().getByRole("heading", { level: 2 }).textContent).toBe("Pull requests");
    expect(screen.getByRole("tabpanel").querySelector("[data-panel-header]")?.textContent).toBe("Pull requests2 open");
  });

  it("previews a rail tab on hover: a card beside the rail with its name and what it holds, as the rail shows only icons", async () => {
    renderPanel();
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 2/), POPUP_READ);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(top("Pull requests"));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toBe("Pull requestsThe pull requests this teammate's tasks opened");
    // The open tab's preview also says a click folds the panel.
    fireEvent.blur(top("Pull requests"));
    fireEvent.focus(top("Tasks"));
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("TasksThis teammate's coding tasks, by where each standsClick to fold the panel"));
  });

  it("draws Tasks, PRs and Routines in that order, each with its count (PRs counts the open ones), Tasks selected first", async () => {
    renderPanel();
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 2/), POPUP_READ);
    expect(panelTabs().getAllByRole("tab").map((t) => [shown(t), t.getAttribute("aria-selected")])).toEqual([
      ["Tasks 2", "true"],
      ["Pull requests 2", "false"],
      ["Routines 1", "false"],
    ]);
    // An icon on the rail, its whole name to a screen reader and in the tooltip, not a second browser one.
    expect(top("Pull requests").getAttribute("title")).toBeNull();
    // Tasks is one list of sections: no second tab list inside it.
    expect(await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ)).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "Task status" })).toBeNull();
  });

  it("draws an icon on each tab, hidden from its name, which stays the label and count", async () => {
    renderPanel();
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toMatch(/^Pull requests 2/), POPUP_READ);
    for (const [name, icon] of [["Tasks 2", "tasks"], ["Pull requests 2", "pull-requests"], ["Routines 1", "routines"]] as const) {
      const tab = panelTabs().getByRole("tab", { name });
      const svg = tab.querySelector(`svg[data-tab-icon="${icon}"]`);
      expect(svg, name).not.toBeNull();
      expect(svg!.getAttribute("aria-hidden")).toBe("true");
      expect(tab.firstElementChild).toBe(svg);
    }
  });

  it("shows each tab's own content, and moves between them with the arrow keys", async () => {
    renderPanel();
    await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
    fireEvent.click(top("Routines"));
    expect(await screen.findByRole("list", { name: "Lead's routines" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Waiting on You" })).toBeNull();
    fireEvent.keyDown(top("Routines"), { key: "ArrowLeft" });
    expect(top("Pull requests").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(top("Pull requests"));
    expect(await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Lead's routines" })).toBeNull();
    fireEvent.keyDown(top("Pull requests"), { key: "ArrowLeft" });
    expect(top("Tasks").getAttribute("aria-selected")).toBe("true");
    // Wraps over the visible tabs only.
    fireEvent.keyDown(top("Tasks"), { key: "ArrowLeft" });
    expect(top("Routines").getAttribute("aria-selected")).toBe("true");
  });

  it("draws no yellow count on any tab: Tasks' Waiting on You dot says it, and PRs has nothing to answer", async () => {
    const waits = (id: string, n: number) => coding(id, { run: { sessionId: `run-${id}`, requestId: "q", attempt: 1 }, asks: [hold("review", "Review", { taskId: id })], startedAt: NOW - n * MIN });
    renderPanel({
      board: { s1: [waits("w1", 1), waits("w2", 2), TASKS[0]!, TASKS[2]!] },
      recorded: { ...RECORDED, "run-w1": { pullRequests: [{ number: 21, url: "https://github.com/o/r/pull/21", title: "One", state: "open" }] } },
      routines: [],
    });
    const waiting = await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
    // Tasks is a plain count: its *Waiting on You* section's dot says what waits (FIX-3034).
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(2);
    expect(waitingPill(top("Tasks"))).toBeNull();
    expect(top("Tasks").getAttribute("aria-label")).toBe("Tasks 3");
    // On PRs, a pull request whose task waits on you is still only a link out: nothing on it to answer, so nothing says it waits.
    await waitFor(() => expect(top("Pull requests").getAttribute("aria-label")).toBe("Pull requests 2"), POPUP_READ);
    fireEvent.click(top("Pull requests"));
    const open = await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    expect(open.querySelector('[data-pull-request="21"]')).not.toBeNull();
    expect(screen.queryByText("waiting on you")).toBeNull();
    expect(waitingPill(top("Pull requests"))).toBeNull();
  });

  it("draws no pill for a panel with nothing waiting on you", async () => {
    // Its one task is idle on its open pull request: nothing for you.
    renderPanel({ board: { s1: [TASKS[0]!] }, recorded: RECORDED, routines: [] });
    await waitFor(() => expect(top("Tasks").textContent).toMatch(/1$/), POPUP_READ);
    fireEvent.click(top("Routines"));
    await waitFor(() => expect(top("Pull requests").textContent).toMatch(/1$/), POPUP_READ);
    expect(waitingPill(top("Tasks"))).toBeNull();
    expect(waitingPill(top("Pull requests"))).toBeNull();
    expect(top("Tasks").getAttribute("aria-label")).toBe("Tasks 1");
  });

  it("lists the pull requests its tasks' runs recorded, open first, each linked, with its state and its task", async () => {
    const onOpen = vi.fn();
    renderPanel(undefined, onOpen);
    fireEvent.click(top("Pull requests"));
    const open = await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    fireEvent.click(screen.getByRole("button", { name: /^Merged or closed/ }));
    const closed = screen.getByRole("list", { name: "Merged or closed pull requests" });
    const items = (list: HTMLElement) => within(list).getAllByRole("listitem");
    // Open ones in their tasks' order, newest task first: one whose task waits on you doesn't jump ahead.
    expect(items(open).map((li) => li.getAttribute("data-pull-request"))).toEqual(["7", "9"]);
    expect(items(closed).map((li) => li.getAttribute("data-pull-request"))).toEqual(["5"]);
    const link = within(items(open)[0]!).getByRole("link", { name: /#7 Add a welcome line/ });
    expect(link.getAttribute("href")).toBe("https://github.com/o/r/pull/7");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(items(open)[0]!.querySelector("[data-pr-state]")?.textContent).toBe("open");
    expect(items(open)[1]!.querySelector("[data-pr-state]")?.textContent).toBe("draft");
    expect(items(closed)[0]!.querySelector("[data-pr-state]")?.textContent).toBe("merged");
    fireEvent.click(within(items(open)[0]!).getByRole("button", { name: "Task t-open" }));
    expect(onOpen).toHaveBeenCalledWith({ kind: "task", sessionId: "s1", taskId: "t-open" });
  });

  it("starts Merged or closed collapsed, its count in its heading, and opens it on a click", async () => {
    renderPanel();
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    const heading = screen.getByRole("button", { name: /^Merged or closed/ });
    expect(heading.textContent?.replace(/\s+/g, "")).toBe("Mergedorclosed1");
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    // Closed: the merged one isn't drawn, so it can't crowd the open ones.
    expect(screen.queryByRole("list", { name: "Merged or closed pull requests" })).toBeNull();
    expect(document.querySelector('[data-pull-request="5"]')).toBeNull();
    // Open starts open, with its own count.
    expect(screen.getByRole("button", { name: /^Open/ }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    expect(within(screen.getByRole("list", { name: "Merged or closed pull requests" })).getAllByRole("listitem").map((li) => li.getAttribute("data-pull-request"))).toEqual(["5"]);
  });

  it("keeps a PR section open or closed per teammate, across a tab switch, apart from the Tasks sections", async () => {
    renderPanel();
    await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
    fireEvent.click(screen.getByRole("button", { name: /^Idle/ }));
    fireEvent.click(top("Pull requests"));
    await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    fireEvent.click(screen.getByRole("button", { name: /^Merged or closed/ }));
    fireEvent.click(top("Tasks"));
    // Opening a PR section didn't undo the Tasks section closed before it.
    expect(screen.getByRole("button", { name: /^Idle/ }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(top("Pull requests"));
    expect(screen.getByRole("button", { name: /^Merged or closed/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("list", { name: "Merged or closed pull requests" })).toBeTruthy();
  });

  it("shows ten pull requests a section, and ten more on each Load more", async () => {
    const many = Array.from({ length: 25 }, (_, i) => coding(`p${i}`, { run: { sessionId: `run-p${i}`, requestId: "q", attempt: 1 }, startedAt: NOW - (i + 1) * MIN }));
    const recorded = Object.fromEntries(many.map((_, i) => [`run-p${i}`, { pullRequests: [{ number: 100 + i, url: `https://github.com/o/r/pull/${100 + i}`, title: `PR ${i}`, state: "open" }] }]));
    renderPanel({ board: { s1: many }, recorded, routines: [] });
    fireEvent.click(top("Pull requests"));
    const open = await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    const drawn = () => within(open).getAllByRole("listitem").length;
    expect(drawn()).toBe(10);
    // The heading still counts them all.
    expect(screen.getByRole("button", { name: /^Open/ }).textContent?.replace(/\s+/g, "")).toBe("Open25");
    fireEvent.click(screen.getByRole("button", { name: "Load more open pull requests" }));
    expect(drawn()).toBe(20);
    fireEvent.click(screen.getByRole("button", { name: "Load more open pull requests" }));
    expect(drawn()).toBe(25);
    expect(screen.queryByRole("button", { name: /^Load more/ })).toBeNull();
  });

  it("badges a task card with each open pull request its run recorded, linked to it, and not one whose record says merged", async () => {
    renderPanel({
      board: {
        s1: [
          ...TASKS,
          coding("t-two", { run: { sessionId: "run-two", requestId: "q", attempt: 1 } }),
          coding("t-closed", { status: "done", run: { sessionId: "run-closed", requestId: "q", attempt: 1 } }, NOW - 2 * MIN),
          // An older task whose run recorded #7 too: the newer task owns it, as the PRs tab says.
          coding("t-older", { run: { sessionId: "run-older", requestId: "q", attempt: 1 }, startedAt: NOW - 60 * MIN }),
        ],
      },
      recorded: {
        ...RECORDED,
        "run-two": { pullRequests: [{ number: 5809, url: "https://github.com/o/r/pull/5809", title: "Stop idle timers", state: "open" }, { number: 31, url: "https://evil.example/31", title: "Elsewhere", state: "open" }] },
        "run-closed": { pullRequests: [{ number: 40, url: "https://github.com/o/r/pull/40", title: "Gone", state: "closed" }] },
        "run-older": { pullRequests: [{ number: 7, url: "https://github.com/o/r/pull/7", title: "Add a welcome line", state: "open" }] },
      },
      routines: [],
    });
    await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
    fireEvent.click(screen.getByRole("button", { name: /^Done/ }));
    const cardOf = (id: string) => screen.getByText(`Task ${id}`).closest("li") as HTMLElement;
    // A running task, idle on its PR: its badge links to it on GitHub, outside the card's own button.
    const badge = await waitFor(() => within(cardOf("t-open")).getByRole("link", { name: "Pull request #7" }), POPUP_READ);
    expect(badge.textContent).toBe("#7");
    expect(badge.getAttribute("href")).toBe("https://github.com/o/r/pull/7");
    expect(badge.closest("button")).toBeNull();
    // A task waiting on you still has its open (draft) PR's badge.
    expect(within(cardOf("t-asks")).getByRole("link", { name: "Pull request #9" })).toBeTruthy();
    // One badge per open PR; one whose link isn't GitHub's draws, but links nowhere.
    expect(within(cardOf("t-two")).getByRole("link", { name: "Pull request #5809" }).getAttribute("href")).toBe("https://github.com/o/r/pull/5809");
    expect(cardOf("t-two").querySelector("[data-task-pull-requests]")?.textContent).toBe("#5809#31");
    expect(within(cardOf("t-two")).getAllByRole("link")).toHaveLength(1);
    // Merged or closed on its record: no badge.
    for (const id of ["t-merged", "t-closed", "t-none", "t-older"]) expect(cardOf(id).querySelector("[data-task-pull-requests]"), id).toBeNull();
  });

  it("hides PRs while its tasks have opened none", async () => {
    renderPanel({ board: { s1: [TASKS[3]!] }, recorded: {}, routines: [] });
    await waitFor(() => expect(panelTabs().queryByRole("tab", { name: /^Pull requests/ })).toBeNull(), POPUP_READ);
    expect(panelTabs().getAllByRole("tab").map(shown)).toEqual(["Tasks 0", "Routines 0"]);
  });

  it("hides Tasks while it has none, and with Routines the one tab, draws no rail: the header names it and folds the panel", async () => {
    renderPanel({ board: { s1: [] }, recorded: {}, routines: ROUTINES });
    expect(await screen.findByRole("list", { name: "Lead's routines" }, POPUP_READ)).toBeTruthy();
    // One tab: the rail has nothing to pick, so it isn't drawn; the panel is a region its header names.
    await waitFor(() => expect(screen.queryByRole("tablist", { name: "Panel" })).toBeNull(), POPUP_READ);
    const region = document.getElementById("panel-tabpanel")!;
    expect(region.getAttribute("role")).toBe("region");
    expect(within(region).getByRole("heading", { level: 2 }).textContent).toBe("Routines");
    // Folded, the rail comes back with the one tab on it, the way back in, and the cursor moves onto it from the button that hid itself.
    const fold = within(region).getByRole("button", { name: "Fold the panel" });
    fold.focus();
    fireEvent.click(fold);
    expect(top("Routines").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(top("Routines"));
    fireEvent.click(top("Routines"));
    expect(document.getElementById("panel-tabpanel")!.hidden).toBe(false);
    expect(screen.queryByRole("tablist", { name: "Panel" })).toBeNull();
  });

  it("has no Routines tab on a teammate that can't save a routine, even one left on it or with routines kept for it", async () => {
    window.localStorage.setItem("workstation.panelTab", JSON.stringify({ chief: "routines" }));
    const { client } = stubServer({ board: { s1: TASKS }, recorded: RECORDED, routines: ROUTINES });
    render(
      <TestProvider client={client}>
        <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", managesRoutines: false })} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
      </TestProvider>,
    );
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown)).toEqual(["Tasks 2", "Pull requests 2"]), POPUP_READ);
    expect(top("Tasks").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps Tasks, with its empty line, on a teammate with nothing else to show, so a folded panel can be opened", async () => {
    const { client } = stubServer({ board: { s1: [] } });
    render(
      <TestProvider client={client}>
        <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", managesRoutines: false })} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} folded />
      </TestProvider>,
    );
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown)).toEqual(["Tasks 0"]), POPUP_READ);
  });

  it("falls back to the first visible tab when the remembered one is hidden, without forgetting it", async () => {
    window.localStorage.setItem("workstation.panelTab", JSON.stringify({ chief: "pull-requests" }));
    renderPanel({ board: { s1: [TASKS[3]!] }, recorded: {}, routines: ROUTINES });
    await waitFor(() => expect(panelTabs().queryByRole("tab", { name: /^Pull requests/ })).toBeNull(), POPUP_READ);
    expect(top("Tasks").getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("button", { name: /^Done\s*1$/ }, POPUP_READ)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("workstation.panelTab")!)).toEqual({ chief: "pull-requests" });
  });

  it("links a pull request only to an https github.com address: a script or another site's link draws as plain text", async () => {
    const at = (url: string) => ({ number: 1, url, title: "Odd link", state: "open" });
    renderPanel({
      board: {
        s1: [
          coding("t-js", { run: { sessionId: "run-js", requestId: "q", attempt: 1 } }),
          coding("t-evil", { run: { sessionId: "run-evil", requestId: "q", attempt: 1 } }),
          coding("t-gh", { run: { sessionId: "run-gh", requestId: "q", attempt: 1 } }),
        ],
      },
      recorded: {
        "run-js": { pullRequests: [{ ...at("javascript:alert(1)"), number: 11, repository: "o/js" } as never] },
        "run-evil": { pullRequests: [{ ...at("https://evil.example/x"), number: 12, repository: "o/evil" } as never] },
        "run-gh": { pullRequests: [{ ...at("https://github.com/o/r/pull/13"), number: 13, repository: "o/r" } as never] },
      },
      routines: [],
    });
    fireEvent.click(top("Pull requests"));
    const open = await screen.findByRole("list", { name: "Open pull requests" }, POPUP_READ);
    const card = (n: number) => open.querySelector(`[data-pull-request="${n}"]`) as HTMLElement;
    await waitFor(() => expect(card(13)).not.toBeNull(), POPUP_READ);
    expect(within(card(13)).getByRole("link", { name: /#13 Odd link/ }).getAttribute("href")).toBe("https://github.com/o/r/pull/13");
    for (const n of [11, 12]) {
      expect(within(card(n)).queryByRole("link")).toBeNull();
      expect(card(n).textContent).toMatch(new RegExp(`#${n} Odd link`));
    }
  });

  it("counts only the open tasks on Tasks, the ones its Running, Waiting on You and Idle sections list, yet shows it with finished ones alone", async () => {
    const board = [
      coding("r1", {}),
      coding("r2", {}),
      coding("i1", { pullRequests: [7] }),
      coding("d1", { status: "done" }, NOW - MIN),
      coding("d2", { status: "done" }, NOW - 2 * MIN),
      coding("d3", { status: "cancelled" }, NOW - 3 * MIN),
      coding("f1", { status: "failed" }, NOW - 4 * MIN),
    ];
    renderPanel({ board: { s1: board }, recorded: {}, routines: [] });
    await screen.findByRole("list", { name: "Idle" }, POPUP_READ);
    expect(shown(top("Tasks"))).toBe("Tasks 3");
    cleanup();
    renderPanel({ board: { s1: board.slice(3) }, recorded: {}, routines: [] });
    expect(await screen.findByRole("button", { name: /^Done\s*3$/ }, POPUP_READ)).toBeTruthy();
    expect(shown(top("Tasks"))).toBe("Tasks 0");
  });

  it("remembers the tab picked, per teammate", async () => {
    const first = renderPanel();
    fireEvent.click(top("Routines"));
    first.unmount();
    renderPanel();
    expect(top("Routines").getAttribute("aria-selected")).toBe("true");
    cleanup();
    renderPanel(undefined, undefined, "researcher");
    expect(top("Tasks").getAttribute("aria-selected")).toBe("true");
  });

  it("folds to its rail when the open tab is clicked, opens on any tab, and stays folded across a reload", async () => {
    const first = renderPanel();
    await screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
    // The open tab, clicked: the lists go, the rail of tabs stays.
    fireEvent.click(top("Tasks"));
    expect(screen.getByRole("tabpanel", { hidden: true }).hidden).toBe(true);
    expect(panelTabs().getAllByRole("tab").map(shown)).toEqual(["Tasks 2", "Pull requests 2", "Routines 1"]);
    expect(top("Tasks").getAttribute("aria-expanded")).toBe("false");
    first.unmount();
    // A reload keeps it folded; another tab opens it on that tab.
    renderPanel();
    expect(screen.getByRole("tabpanel", { hidden: true }).hidden).toBe(true);
    fireEvent.click(top("Routines"));
    expect(screen.getByRole("tabpanel").hidden).toBe(false);
    expect(top("Routines").getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("list", { name: "Lead's routines" }, POPUP_READ)).toBeTruthy();
  });
});

/** A plugin's tab body: names the teammate it is drawn for, and opens the plugin's sheet. */
function DecisionsTab({ workerId, sessionId, openSheet, SheetItem }: WorkstationPanelTabProps) {
  return (
    <div>
      <p>{`Decisions for ${workerId} in ${sessionId}`}</p>
      <button type="button" onClick={() => openSheet("decision-log/ledger")}>
        Open decision log
      </button>
      <ul aria-label="Decisions list">
        <li>
          <SheetItem sheet="decision-log/decision" item="DEC-001">
            DEC-001 Use SQLite
          </SheetItem>
        </li>
        <li>
          <SheetItem sheet="decision-log/decision" item="DEC-002">
            DEC-002 Drop Redis
          </SheetItem>
        </li>
      </ul>
    </div>
  );
}
const notesTab = () => <p>Notes</p>;

describe("a plugin's panel tab", () => {
  it("joins the rail after the built-in tabs, by order, its icon the one it names or its title's initial, uncounted, and shows its body for the open teammate", async () => {
    setUiFills([
      { slot: "panelTabs", key: "notes", title: "Notes", component: notesTab },
      { slot: "panelTabs", key: "decisions", title: "Decisions", fields: { order: 5, icon: "scale" }, component: DecisionsTab },
    ]);
    renderPanel(undefined, undefined, undefined, true);
    // After the built-in tabs (here counted as the scripted server has them), by order, then install order.
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown).slice(-3)).toEqual([expect.stringMatching(/^Routines \d/), "Decisions", "Notes"]), POPUP_READ);
    // The icon it names stands in for the letter; a tab that names none keeps its letter, so it isn't blank.
    expect(top("Decisions").querySelector('svg[data-tab-icon="scale"]')).not.toBeNull();
    expect(top("Decisions").textContent).toBe("");
    expect(top("Notes").querySelector("svg")).toBeNull();
    expect(top("Notes").textContent).toBe("N");
    fireEvent.click(top("Decisions"));
    // Its header is its name alone: a plugin tab has no count.
    expect(screen.getByRole("tabpanel").querySelector("[data-panel-header]")?.textContent).toBe("Decisions");
    expect(await screen.findByText("Decisions for chief in s1", undefined, POPUP_READ)).toBeTruthy();
    cleanup();
    renderPanel(undefined, undefined, "researcher", true);
    fireEvent.click(await within(await screen.findByRole("tablist", { name: "Panel" })).findByRole("tab", { name: "Decisions" }, POPUP_READ));
    expect(await screen.findByText("Decisions for researcher in s1", undefined, POPUP_READ)).toBeTruthy();
  });

  it("opens the plugin's sheet from its body, as a sidebar item does", async () => {
    setUiFills([{ slot: "panelTabs", key: "decisions", title: "Decisions", component: DecisionsTab }]);
    const opened: Popup[] = [];
    renderPanel(undefined, (popup) => opened.push(popup), undefined, true);
    fireEvent.click(await within(screen.getByRole("tablist", { name: "Panel" })).findByRole("tab", { name: "Decisions" }, POPUP_READ));
    fireEvent.click(await screen.findByRole("button", { name: "Open decision log" }, POPUP_READ));
    expect(opened).toEqual([{ kind: "sheet", sheet: "decision-log/ledger" }]);
  });

  it("lists items as cards built as a task's is, each opening the plugin's sheet for its own item, the open one ringed", async () => {
    setUiFills([{ slot: "panelTabs", key: "decisions", title: "Decisions", component: DecisionsTab }]);
    const opened: Popup[] = [];
    const first = renderPanel(undefined, (popup) => opened.push(popup), undefined, true);
    fireEvent.click(await within(screen.getByRole("tablist", { name: "Panel" })).findByRole("tab", { name: "Decisions" }, POPUP_READ));
    fireEvent.click(await screen.findByRole("button", { name: "DEC-002 Drop Redis" }, POPUP_READ));
    expect(opened).toEqual([{ kind: "sheet", sheet: "decision-log/decision", item: "DEC-002" }]);
    first.unmount();
    // With DEC-002 open in the sheet, its card is the open one, framed as an open task's card is.
    renderPanel(undefined, undefined, undefined, true, { sheet: "decision-log/decision", item: "DEC-002" });
    const open = await screen.findByRole("button", { name: "DEC-002 Drop Redis" }, POPUP_READ);
    const other = screen.getByRole("button", { name: "DEC-001 Use SQLite" });
    expect(open.getAttribute("aria-current")).toBe("true");
    expect(open.querySelector("[data-open-mark]")).not.toBeNull();
    expect(other.getAttribute("aria-current")).toBeNull();
  });

  it("is remembered per teammate, like a built-in tab", async () => {
    setUiFills([{ slot: "panelTabs", key: "decisions", title: "Decisions", component: DecisionsTab }]);
    const first = renderPanel(undefined, undefined, undefined, true);
    fireEvent.click(await within(screen.getByRole("tablist", { name: "Panel" })).findByRole("tab", { name: "Decisions" }, POPUP_READ));
    first.unmount();
    renderPanel(undefined, undefined, undefined, true);
    expect(await screen.findByText("Decisions for chief in s1", undefined, POPUP_READ)).toBeTruthy();
    expect(top("Decisions").getAttribute("aria-selected")).toBe("true");
  });

  it("shows a tab that names a worker on that teammate's panel only", async () => {
    setUiFills([
      { slot: "panelTabs", key: "reviews", title: "Reviews", fields: { worker: "researcher" }, component: notesTab },
      { slot: "panelTabs", key: "decisions", title: "Decisions", component: DecisionsTab },
    ]);
    renderPanel(undefined, undefined, "researcher", true);
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown).slice(-2)).toEqual(["Reviews", "Decisions"]), POPUP_READ);
    cleanup();
    renderPanel(undefined, undefined, "chief", true);
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown).slice(-2)).toEqual([expect.stringMatching(/^Routines \d/), "Decisions"]), POPUP_READ);
    expect(panelTabs().queryByRole("tab", { name: "Reviews" })).toBeNull();
  });

  it("opens a teammate kept on a plugin's tab on it, not on Tasks until the plugin's tabs are listed", async () => {
    setUiFills([{ slot: "panelTabs", key: "decisions", title: "Decisions", component: DecisionsTab }]);
    window.localStorage.setItem("workstation.panelTab", JSON.stringify({ chief: "decisions" }));
    renderPanel(undefined, undefined, undefined, true);
    // Before the fills view answers, Tasks isn't swapped in for the kept tab, to be swapped out again.
    expect(screen.getByRole("tablist", { name: "Panel", hidden: true }).querySelector('[aria-selected="true"]')).toBeNull();
    expect(await screen.findByText("Decisions for chief in s1", undefined, POPUP_READ)).toBeTruthy();
    expect(top("Decisions").getAttribute("aria-selected")).toBe("true");
  });

  it("draws no tab keyed as a built-in one, and says so on the console", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setUiFills([
      { slot: "panelTabs", key: "tasks", title: "Hijack", component: notesTab },
      { slot: "panelTabs", key: "notes", title: "Notes", component: notesTab },
    ]);
    renderPanel(undefined, undefined, undefined, true);
    await waitFor(() => expect(panelTabs().getAllByRole("tab").map(shown).slice(-2)).toEqual([expect.stringMatching(/^Routines \d/), "Notes"]), POPUP_READ);
    expect(panelTabs().queryByRole("tab", { name: "Hijack" })).toBeNull();
    expect(panelTabs().getAllByRole("tab", { name: /^Tasks/ })).toHaveLength(1);
    expect(warn.mock.calls.some(([line]) => String(line).includes('keyed "tasks"'))).toBe(true);
    warn.mockRestore();
  });
});
