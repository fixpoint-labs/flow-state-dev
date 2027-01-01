// @vitest-environment happy-dom
/**
 * A teammate's panel says at a glance what is running, what
 * failed and why, and what finished (FIX-2395); a task's line
 * in the conversation uses the same word and colour as its panel row, so the
 * two never disagree on how a task stands. Every ended task stays findable
 * under *Done*: completed, cancelled (marked so), and failed ones you cleared.
 *
 * Red states produced before this was trusted: on `main` (filing order, no
 * order by time, *Failed* collapsed with no reason, *Done* uncapped) every panel case
 * fails; read `asks` out of `taskPresentation` and the card case fails; read the
 * task's own start for this attempt's and the row case fails.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import type { ConversationView } from "../src/lib/conversation";
import { scriptedServer, rosterEntry } from "./scripted-server";
import { Conversation } from "../src/components/Conversation";
import { attemptStartedAt, taskStanding, timeSignalOf } from "../src/lib/task";
import { codingTask, hold, POPUP_READ, standInFollower, stubServer, TestProvider, lookById } from "./stub-server";
import { TaskCard } from "../src/components/TaskCard";
import { taskPresentation } from "../src/lib/task-presentation";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { setConversationLook } from "../src/lib/conversation-look";
import { lookOf } from "../src/lib/looks";
import { filed, linesOf } from "./lines";

afterEach(() => {
  setConversationLook({ size: "line" });
  cleanup();
  window.localStorage.clear();
});

const NOW = Date.now();
const MIN = 60_000;

/** A coding board row, running for researcher unless `over` says otherwise, with the board's `createdAt` / `startedAt` / `completedAt`. */
const task = (id: string, over: Partial<CodingBoardTask>, times: { createdAt?: number; startedAt?: number; completedAt?: number } = {}): CodingBoardTask =>
  codingTask({ id, assignee: "researcher", title: `Task ${id}`, status: "running", ...over, ...times });

/** The board's own hold on a task parked on work it filed. */
const CHILDREN = { id: "board:children", actor: "system", openedAt: NOW - MIN, source: { kind: "board" }, ask: { kind: "children", prompt: "Waits on work it filed." } } as NonNullable<CodingBoardTask["holds"]>[number];

/** A run's wait on its pull request, as a row parked before the board read it into `pullRequests` holds it. */
const EXTERNAL_PR = {
  id: "wait-pr",
  actor: "system",
  openedAt: NOW - MIN,
  source: { kind: "task", closedBy: [{ by: "event", event: "pull-request", key: "github.com/acme/repo/6606" }] },
  ask: { kind: "external", prompt: "Waiting for pull request #6606 to merge or close. A message in this task's thread wakes it to check.", title: "Waiting on its pull request" },
} as NonNullable<CodingBoardTask["holds"]>[number];

/** A run holds it now: its lease runs an hour past the test's start. */
const LIVE: Partial<CodingBoardTask> = { leaseUntil: NOW + 60 * MIN };

const TASKS: CodingBoardTask[] = [
  task("r-old", LIVE, { startedAt: NOW - 42 * MIN }),
  task("r-asks", { asks: [hold("question", "Which branch?")] }, { startedAt: NOW - 3 * MIN }),
  // Its run opened a pull request and waits on it to merge or close: open, but nothing runs.
  task("i-pr", { status: "waiting", pullRequests: [5512], updatedAt: NOW - 2 * 24 * 60 * MIN }, { startedAt: NOW - 3 * 24 * 60 * MIN }),
  task("f-old", { status: "failed", error: "Tests did not pass\nstack…" }, { completedAt: NOW - 50 * MIN }),
  task("f-new", { status: "failed", error: "No sign-in found" }, { completedAt: NOW - 5 * MIN }),
  ...Array.from({ length: 7 }, (_, i) => task(`d${i}`, { status: "done" }, { completedAt: NOW - (10 + i) * MIN })),
  task("c1", { status: "cancelled" }, { completedAt: NOW - MIN }),
];

const worker = rosterEntry({ id: "chief", name: "Lead", description: "Routes work" });

/** The panel over a stand-in board holding `tasks`, once its rows are drawn. */
async function renderPanel(tasks: CodingBoardTask[] = TASKS, workerEntry = worker) {
  const { client } = stubServer({ board: { s1: tasks } });
  render(
    <TestProvider client={client}>
      <TeammatePanel worker={workerEntry} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => false} onOpen={() => {}} />
    </TestProvider>,
  );
  const panel = screen.getByRole("complementary", { name: `${workerEntry.name}'s panel` });
  await waitFor(() => expect(panel.querySelector("[data-section]")).not.toBeNull(), POPUP_READ);
  return panel;
}

const rows = (list: HTMLElement) => within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
const statusOf = (list: HTMLElement, i: number) => within(list).getAllByRole("button")[i]!.querySelector("[data-status]")?.textContent ?? null;
/** A section's header: the button that opens and closes it. */
const header = (panel: HTMLElement, name: string) => within(panel).getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`) });
/** Each section drawn, in order: its header's text and whether it is open. */
const sections = (panel: HTMLElement) =>
  [...panel.querySelectorAll("[data-section]")].map((s) => {
    const button = s.querySelector("[aria-expanded]")!;
    return [button.textContent, button.getAttribute("aria-expanded")];
  });

describe("a teammate's tasks in its panel", () => {
  it("totals the open ones in the heading, and sections them Running, Waiting on You, Idle, Failed, Done, each counted, Failed and Done closed", async () => {
    const panel = await renderPanel();
    expect(within(panel).getByRole("tab", { name: "Tasks 3" })).toBeTruthy();
    // One list of sections, no second tab bar to flip through. Done counts completed and cancelled alike.
    expect(within(panel).queryByRole("tablist", { name: "Task status" })).toBeNull();
    expect(sections(panel)).toEqual([
      ["Running1", "true"],
      ["Waiting on You1", "true"],
      ["Idle1", "true"],
      ["Failed2", "false"],
      ["Done8", "false"],
    ]);
    // A closed section lists nothing until it is opened.
    expect(within(panel).queryByRole("list", { name: "Failed" })).toBeNull();
    expect(within(panel).queryByRole("list", { name: "Done" })).toBeNull();
  });

  it("draws no section with no tasks in it, open kinds and ended ones alike", async () => {
    const panel = await renderPanel([task("r1", LIVE, { startedAt: NOW - MIN }), task("d1", { status: "done" }, { completedAt: NOW - MIN })]);
    expect(sections(panel).map(([text]) => text)).toEqual(["Running1", "Done1"]);
  });

  it("lists a task waiting on you under Waiting on You, its card marked by a yellow dot, never a waiting-on-you badge", async () => {
    const panel = await renderPanel();
    const waiting = within(panel).getByRole("list", { name: "Waiting on You" });
    expect(rows(waiting)).toEqual(["Asked researcher to task r-asks"]);
    expect(statusOf(waiting, 0)).toBeNull();
    expect(waiting.textContent).not.toMatch(/waiting on/i);
    // The one mark is a small dot (FIX-3034); a card in any other section has none.
    expect(within(waiting).getByRole("button").querySelector("[data-attention-dot]")).not.toBeNull();
    expect(within(panel).getByRole("list", { name: "Running" }).querySelector("[data-attention-dot]")).toBeNull();
    // Its now line is just the question: no "Waiting on your answer:" before it.
    expect(waiting.querySelector("[data-now]")?.textContent).toBe("Which branch?");
    const running = within(panel).getByRole("list", { name: "Running" });
    expect(rows(running)).toEqual(["Asked researcher to task r-old"]);
    // A running task with nothing for you says nothing more than its clock.
    expect(statusOf(running, 0)).toBeNull();
  });

  it("puts a task in Running only while a run holds it: queued and parked ones are Idle, and a lapsed lease moves it there", async () => {
    const lapsesAt = Date.now() + 1_500;
    const panel = await renderPanel([
      task("queued", { status: "queued" }, { createdAt: NOW - MIN }),
      // Open, owing a turn, no run on it: nothing is running.
      task("parked", { updatedAt: NOW - 3 * MIN }, { startedAt: NOW - 5 * MIN }),
      task("lapsing", { leaseUntil: lapsesAt }, { startedAt: NOW - 2 * MIN }),
    ]);
    expect(rows(within(panel).getByRole("list", { name: "Running" }))).toEqual(["Asked researcher to task lapsing"]);
    expect(rows(within(panel).getByRole("list", { name: "Idle" })).sort()).toEqual(["Asked researcher to task parked", "Asked researcher to task queued"]);
    // Its lease lapses: the run stopped, so on the card's next tick it is Idle, and Running goes.
    await waitFor(() => expect(within(panel).queryByRole("list", { name: "Running" })).toBeNull(), { timeout: 4_000 });
    expect(rows(within(panel).getByRole("list", { name: "Idle" }))).toContain("Asked researcher to task lapsing");
    expect(within(panel).getByRole("tab", { name: "Tasks 3" })).toBeTruthy();
  });

  it("lists a task parked on work it filed under Running while that work runs, saying what the work is doing, not its own stopped turn", async () => {
    const panel = await renderPanel([
      task(
        "parent",
        { status: "waiting", holds: [CHILDREN], statusNote: "Reading SKILL.md", filedWork: { leaseUntil: NOW + 60 * MIN, statusNote: "Reading ui/topics-harness.ts" } },
        { startedAt: NOW - 10 * MIN },
      ),
    ]);
    const running = within(panel).getByRole("list", { name: "Running" });
    expect(rows(running)).toEqual(["Asked researcher to task parent"]);
    expect(within(panel).queryByRole("list", { name: "Idle" })).toBeNull();
    expect(within(running).getAllByRole("button")[0]!.querySelector("[data-now]")?.textContent).toBe("Reading ui/topics-harness.ts");
  });

  it("keeps a steered parent under Running while its filed work runs: the steer took its children hold off, and it says the work's note, not Queued", async () => {
    const panel = await renderPanel([
      task("steered", { status: "queued", filedWork: { leaseUntil: NOW + 60 * MIN, statusNote: "Running the tests" } }, { startedAt: NOW - 10 * MIN }),
    ]);
    const running = within(panel).getByRole("list", { name: "Running" });
    expect(within(running).getAllByRole("button")[0]!.querySelector("[data-now]")?.textContent).toBe("Running the tests");
  });

  it("lists a task parked on work that is only queued or held under Idle: nothing works on it, so its card shows what it waits on and no clock or old note", async () => {
    const panel = await renderPanel([
      // The board names no running work under it: its filed task is queued, held or stuck.
      task("parent", { status: "waiting", holds: [CHILDREN], statusNote: "Reading SKILL.md", filedWork: null }, { startedAt: NOW - 6 * 24 * 60 * MIN }),
    ]);
    expect(within(panel).queryByRole("list", { name: "Running" })).toBeNull();
    const card = within(within(panel).getByRole("list", { name: "Idle" })).getAllByRole("button")[0]!;
    expect(card.querySelector("[data-waits-on]")?.textContent).toBe("Waiting on work it filed");
    expect(card.textContent).not.toContain("Reading SKILL.md");
    expect(card.querySelector("[data-elapsed]")).toBeNull();
    expect(card.querySelector("[data-long-running]")).toBeNull();
  });

  it("reads rows stored under the board's older words by what they meant, with no write: completed is Done, errored Failed, in_progress with nothing running Idle with no stale note", async () => {
    const panel = await renderPanel([
      task("old-done", { status: "completed", statusNote: "Checking the work…" }, { startedAt: NOW - 6 * 24 * 60 * MIN }),
      task("old-failed", { status: "errored", statusNote: "Checking the work…" }, { startedAt: NOW - 6 * 24 * 60 * MIN }),
      task("old-open", { status: "in_progress", statusNote: "Checking the work…" }, { startedAt: NOW - 6 * 24 * 60 * MIN }),
      task("old-pr", { status: "in_progress", statusNote: "Checking the work…", holds: [EXTERNAL_PR] }, { startedAt: NOW - 6 * 24 * 60 * MIN }),
    ]);
    expect(sections(panel)).toEqual([
      ["Idle2", "true"],
      ["Failed1", "false"],
      ["Done1", "false"],
    ]);
    const idle = within(panel).getByRole("list", { name: "Idle" });
    expect(idle.textContent).not.toContain("Checking the work");
    expect(idle.querySelector("[data-elapsed]")).toBeNull();
    expect(idle.querySelector("[data-long-running]")).toBeNull();
    const line = (id: string) => within(idle).getByRole("button", { name: `Asked researcher to task ${id}` }).querySelector("[data-waits-on]")?.textContent ?? null;
    // With nothing named, an idle card says nothing; a wait outside the board says what it waits on in its own words.
    expect(line("old-open")).toBeNull();
    expect(line("old-pr")).toBe("Waiting for pull request #6606 to merge or close.");
    expect(within(panel).getByRole("tab", { name: "Tasks 2" })).toBeTruthy();
  });

  it("keeps a held task under Waiting on You whether or not a run holds it", async () => {
    const panel = await renderPanel([
      task("held-live", { ...LIVE, asks: [hold("question", "Ship it?")] }, { startedAt: NOW - MIN }),
      task("held-queued", { status: "queued", asks: [hold("review", "Look it over")] }, { createdAt: NOW - MIN }),
    ]);
    expect(sections(panel).map(([text]) => text)).toEqual(["Waiting on You2"]);
  });

  it("keeps a task waiting on its pull request out of Running: Idle lists it on one slim line saying what it waits on, with no clock or Long-running", async () => {
    const panel = await renderPanel();
    expect(rows(within(panel).getByRole("list", { name: "Running" }))).not.toContain("Asked researcher to task i-pr");
    const idle = within(panel).getByRole("list", { name: "Idle" });
    expect(rows(idle)).toEqual(["Asked researcher to task i-pr"]);
    const card = within(idle).getAllByRole("button")[0]!;
    // Its section says it is idle: the card carries no status pill of its own.
    expect(card.querySelector("[data-status]")).toBeNull();
    // It is doing nothing, so it shows no time at all, only what it waits on.
    expect(card.querySelector("[data-elapsed]")).toBeNull();
    expect(card.querySelector("[data-waits-on]")?.textContent).toBe("Waiting on PR #5512");
    expect(card.querySelector("[data-progress]")).toBeNull();
    expect(card.querySelector("[data-long-running]")).toBeNull();
  });

  it("keeps a task waiting on you under Waiting on You even while its pull request is open: the next move is yours", async () => {
    const panel = await renderPanel([task("both", { pullRequests: [7], asks: [hold("review", "Review the work")] }, { startedAt: NOW - MIN })]);
    expect(rows(within(panel).getByRole("list", { name: "Waiting on You" }))).toEqual(["Asked researcher to task both"]);
    expect(sections(panel).map(([text]) => text)).toEqual(["Waiting on You1"]);
  });

  it("lists the failed ones newest first once Failed is opened, each with its reason's first line", async () => {
    const panel = await renderPanel();
    fireEvent.click(header(panel, "Failed"));
    expect(header(panel, "Failed").getAttribute("aria-expanded")).toBe("true");
    const failed = within(panel).getByRole("list", { name: "Failed" });
    expect(rows(failed)).toEqual(["Asked researcher to task f-new", "Asked researcher to task f-old"]);
    expect(statusOf(failed, 0)).toBe("failed · No sign-in found");
    expect(statusOf(failed, 1)).toBe("failed · Tests did not pass");
  });

  it("closes and reopens a section from its header, and remembers that per teammate", async () => {
    let panel = await renderPanel();
    fireEvent.click(header(panel, "Running"));
    expect(header(panel, "Running").getAttribute("aria-expanded")).toBe("false");
    expect(within(panel).queryByRole("list", { name: "Running" })).toBeNull();
    fireEvent.click(header(panel, "Done"));
    cleanup();
    // The same teammate again: Running stays closed, Done stays open.
    panel = await renderPanel();
    expect(header(panel, "Running").getAttribute("aria-expanded")).toBe("false");
    expect(header(panel, "Done").getAttribute("aria-expanded")).toBe("true");
    cleanup();
    // Another teammate keeps its own: the defaults.
    panel = await renderPanel(TASKS, rosterEntry({ id: "other", name: "Other", description: "Another" }));
    expect(header(panel, "Running").getAttribute("aria-expanded")).toBe("true");
    expect(header(panel, "Done").getAttribute("aria-expanded")).toBe("false");
  });

  it("opens on the defaults when storage is blocked", async () => {
    window.localStorage.setItem("workstation.taskSections", "not json");
    const panel = await renderPanel();
    expect(sections(panel).map(([, open]) => open)).toEqual(["true", "true", "true", "false", "false"]);
    fireEvent.click(header(panel, "Failed"));
    expect(header(panel, "Failed").getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps finished work findable under Done: newest first, a cancelled task marked as cancelled", async () => {
    // Without a Done section a completed task left the panel entirely, and a cancelled one sat apart from it.
    const panel = await renderPanel();
    fireEvent.click(header(panel, "Done"));
    const done = within(panel).getByRole("list", { name: "Done" });
    expect(rows(done)).toEqual(["c1", "d0", "d1", "d2", "d3"].map((id) => `Asked researcher to task ${id}`));
    expect(statusOf(done, 0)).toBe("cancelled");
    // A completed one needs no word: being under Done says it.
    expect(statusOf(done, 1)).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Show 3 more" }));
    expect(rows(within(panel).getByRole("list", { name: "Done" }))).toHaveLength(8);
  });

  it("has no other filter: no status tabs, no Show cleared, no All, no New task", async () => {
    const panel = await renderPanel();
    expect(within(panel).queryByRole("tablist", { name: "Task status" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /cleared|^All/ })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /New task/ })).toBeNull();
  });
});

/** A busy conversation: six running tasks and seven failed ones. */
const BUSY: CodingBoardTask[] = [
  ...Array.from({ length: 6 }, (_, i) => task(`r${i}`, LIVE, { startedAt: NOW - (i + 1) * MIN })),
  ...Array.from({ length: 7 }, (_, i) =>
    task(`f${i}`, { status: "failed", error: "boom" }, { completedAt: NOW - (i + 1) * MIN }),
  ),
];

describe("a busy panel stays short", () => {
  it("shows a section's first five, and Show N more / Show fewer for the rest, Running too", async () => {
    const panel = await renderPanel(BUSY);
    const runningIds = () => rows(within(panel).getByRole("list", { name: "Running" }));
    expect(runningIds()).toEqual(["r0", "r1", "r2", "r3", "r4"].map((id) => `Asked researcher to task ${id}`));
    fireEvent.click(within(panel).getByRole("button", { name: "Show 1 more" }));
    expect(runningIds()).toHaveLength(6);
    fireEvent.click(within(panel).getByRole("button", { name: "Show fewer" }));
    expect(runningIds()).toHaveLength(5);
  });

  it("shows the newest five failed, and Show N more / Show fewer to reach the older ones", async () => {
    const panel = await renderPanel(BUSY);
    fireEvent.click(header(panel, "Failed"));
    const failedIds = () => rows(within(panel).getByRole("list", { name: "Failed" }));
    expect(failedIds()).toEqual(["f0", "f1", "f2", "f3", "f4"].map((id) => `Asked researcher to task ${id}`));
    fireEvent.click(within(panel).getByRole("button", { name: "Show 2 more" }));
    expect(failedIds()).toHaveLength(7);
    fireEvent.click(within(panel).getAllByRole("button", { name: "Show fewer" }).at(-1)!);
    expect(failedIds()).toHaveLength(5);
  });

  it("doesn't remember Show N more: a reload shows the first five again", async () => {
    let panel = await renderPanel(BUSY);
    fireEvent.click(within(panel).getByRole("button", { name: "Show 1 more" }));
    cleanup();
    panel = await renderPanel(BUSY);
    expect(rows(within(panel).getByRole("list", { name: "Running" }))).toHaveLength(5);
  });

  it("Clear moves failed tasks to Done, not out of reach: the heading still counts them, Failed goes", async () => {
    const panel = await renderPanel(BUSY);
    fireEvent.click(within(panel).getByRole("button", { name: "Clear failed (7)" }));
    expect(within(panel).queryByRole("button", { name: /^Failed/ })).toBeNull();
    // Clearing moves no open task: the Tasks tab still counts the six running ones.
    expect(within(panel).getByRole("tab", { name: "Tasks 6" })).toBeTruthy();
    // Clear was a dead end; now a cleared failure is under Done, still saying it failed and why.
    expect(sections(panel).map(([text]) => text)).toEqual(["Running6", "Done7"]);
    fireEvent.click(header(panel, "Done"));
    const done = within(panel).getByRole("list", { name: "Done" });
    expect(rows(done)[0]).toBe("Asked researcher to task f0");
    expect(statusOf(done, 0)).toBe("failed · boom");
  });

  it("remembers a clear across a reload, but shows a task again when it fails anew", async () => {
    let panel = await renderPanel(BUSY);
    fireEvent.click(within(panel).getByRole("button", { name: "Clear failed (7)" }));
    cleanup();
    panel = await renderPanel(BUSY);
    expect(within(panel).queryByRole("button", { name: /^Failed/ })).toBeNull();
    cleanup();
    // f0 was retried and failed again: it ended at a new time, so it shows.
    const refailed = BUSY.map((t) => (t.id === "f0" ? task("f0", { status: "failed" }, { completedAt: NOW }) : t));
    panel = await renderPanel(refailed);
    fireEvent.click(header(panel, "Failed"));
    expect(rows(within(panel).getByRole("list", { name: "Failed" }))).toEqual(["Asked researcher to task f0"]);
  });
});

describe("a task's line in the conversation", () => {
  it("draws a filed task the moment it is filed and fills it in place from its board row: the same card from filing to done", async () => {
    // The conversation names the filing; the board has no row for it yet.
    const view: ConversationView = { lines: linesOf([filed("k1", "q1", { taskId: "t1", title: "Fix the typo", assignee: "teammates.cursor" })]), running: false, stopping: false, backgroundRunning: 0 };
    // The scripted server answers the roster and the conversation's other package views; its conversation is this one line.
    const { Follower } = standInFollower("s1", view);
    const server = stubServer({ board: { s1: [] } });
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
        <Follower />
        <Conversation worker={worker} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} onFire={async () => {}} onOpen={() => {}} />
      </TestProvider>,
    );
    // Which worker codes is the roster's: the app's own roster watch shares that read, so the card is a coding task's as it is filed.
    // It names no harness yet: the server fills the task's coder, and only the board's row says which.
    const card = (await screen.findByRole("button", { name: "Coding task: Fix the typo" }, POPUP_READ)).closest("[data-entry=task]")!;
    // Filed, and nothing works on it yet: it reads queued, not running.
    expect(card.querySelector("[data-task-status]")?.textContent).toBe("queued");
    // The row arrives, then ends: the same card reads it.
    server.board.s1!.push(codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Fix the typo", status: "done" }));
    await waitFor(() => expect(card.querySelector("[data-task-status]")?.textContent).toBe("done"), POPUP_READ);
    expect(screen.getByRole("button", { name: "Coding task: Fix the typo, on Cursor" }).closest("[data-entry=task]")).toBe(card);
  });

  it("uses its panel row's word and colour", () => {
    const byId = (id: string) => TASKS.find((t) => t.id === id)!;
    // The highlighter only for the task that waits on you; blue running, red failed, a dashed ring for an open PR.
    const cases: [CodingBoardTask, string, string][] = [
      [byId("r-asks"), "waiting on you", "bg-attention"],
      [byId("f-new"), "failed", "text-destructive"],
      [byId("r-old"), "running", "text-brand"],
      [byId("i-pr"), "Waiting on PR", "border-dashed"],
    ];
    for (const [t, text, pill] of cases) {
      // On a line it is coloured text, the same tone, and only the one that waits on you is filled.
      setConversationLook({ size: "line" });
      const line = render(<TaskCard task={t} nameOf={(id) => id} onOpen={() => {}} />);
      expect(line.container.querySelector("[data-task-status]")!.textContent).toBe(text);
      expect(line.container.querySelector("[data-task-pill]")!.className).toContain(text === "waiting on you" ? pill : taskPresentation(t).tone);
      expect(line.container.querySelector("[data-task-pill]")!.className.includes("rounded-full")).toBe(text === "waiting on you");
      line.unmount();
      setConversationLook({ size: "large" });
      const { unmount } = render(<TaskCard task={t} nameOf={(id) => id} onOpen={() => {}} />);
      const word = document.querySelector("[data-task-status]")!;
      expect(word.textContent).toBe(text);
      expect(document.querySelector("[data-task-pill]")!.className).toContain(pill);
      // The same pill as the task's own reader, which the panel's card draws too.
      expect(document.querySelector("[data-task-pill]")!.className).toContain(taskPresentation(t).pill);
      // An idle task doesn't count up as if it were working.
      if (t.id === "i-pr") expect(document.querySelector("[data-task-since]")).toBeNull();
      unmount();
    }
  });

  it("says running only while something works on it, the panel's rule: its run, or work it filed; parked on queued work it is idle, and an old completed row is done", () => {
    const cases: [CodingBoardTask, string][] = [
      [task("child-runs", { status: "waiting", holds: [CHILDREN], filedWork: { leaseUntil: NOW + 60 * MIN, statusNote: null } }, { startedAt: NOW - MIN }), "running"],
      [task("child-queued", { status: "waiting", holds: [CHILDREN], filedWork: null }, { startedAt: NOW - MIN }), "idle"],
      [task("legacy-open", { status: "in_progress", statusNote: "Checking the work…" }, { startedAt: NOW - MIN }), "idle"],
      [task("legacy-done", { status: "completed" }, { completedAt: NOW - MIN }), "done"],
    ];
    for (const [t, text] of cases) {
      const { unmount } = render(<TaskCard task={t} nameOf={(id) => id} onOpen={() => {}} />);
      expect([t.id, document.querySelector("[data-task-status]")!.textContent]).toEqual([t.id, text]);
      // Only a task something works on counts up.
      expect([t.id, document.querySelector("[data-task-since]") !== null]).toEqual([t.id, text === "running"]);
      unmount();
    }
  });

  it("leaves running on its own clock when its run's lease lapses, as the panel does, with no new read of the board", async () => {
    const lapsesAt = Date.now() + 1_500;
    render(<TaskCard task={task("lapsing", { leaseUntil: lapsesAt }, { startedAt: NOW - MIN })} nameOf={(id) => id} onOpen={() => {}} />);
    expect(document.querySelector("[data-task-status]")!.textContent).toBe("running");
    await waitFor(() => expect(document.querySelector("[data-task-status]")!.textContent).toBe("idle"), { timeout: 4_000 });
  });

  it("is one control as a card: a keyboard reaches it once, and one press opens it once", () => {
    setConversationLook({ size: "large" });
    // A clickable card wrapping its own Open button gave two targets for one action, the card itself mouse-only.
    const opened: string[] = [];
    const { container } = render(<TaskCard task={TASKS[0]!} nameOf={(id) => id} onOpen={(id) => opened.push(id)} />);
    const buttons = within(container).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(opened).toEqual([TASKS[0]!.id]);
    // The card's own box has no handler: in a browser the button's ::after covers it, so a click there is the button's.
    fireEvent.click(container.querySelector("[data-entry=task]")!);
    expect(opened).toHaveLength(1);
  });
});

describe("how a task stands, the one rule every reader takes", () => {
  it("is waiting while it holds something for you, running while its run or its filed work's run holds a lease, idle otherwise, and an ending by its word", () => {
    const at = (over: Partial<CodingBoardTask>, stale = false) => taskStanding(task("t", over), NOW, { stale });
    expect(at({ asks: [hold("question", "Which?")], leaseUntil: NOW + MIN })).toBe("waiting");
    expect(at({ leaseUntil: NOW + MIN })).toBe("running");
    expect(at({ status: "waiting", filedWork: { leaseUntil: NOW + MIN, statusNote: null } })).toBe("running");
    expect(at({ status: "queued", filedWork: { leaseUntil: NOW + MIN, statusNote: null } })).toBe("running");
    expect(at({ status: "waiting", filedWork: null })).toBe("idle");
    expect(at({ leaseUntil: NOW })).toBe("idle");
    // A stale feed doesn't read a lease as lapsed.
    expect(at({ leaseUntil: NOW - MIN }, true)).toBe("running");
    expect(at({ status: "in_progress" })).toBe("idle");
    expect(at({ status: "completed" })).toBe("done");
    expect(at({ status: "errored" })).toBe("failed");
    expect(at({ status: "cancelled" })).toBe("cancelled");
  });

  it("gives the time signal the lease of whatever works on it, so a parent its filed work runs under is never called quiet", () => {
    const parent = task("p", { leaseUntil: NOW - MIN, filedWork: { leaseUntil: NOW + MIN, statusNote: null } });
    expect(timeSignalOf(parent).run.leaseUntil).toBe(NOW + MIN);
  });
});

describe("a board row's times, as the screen reads them", () => {
  it("passes when it ended through to its time signal", () => {
    const row = codingTask({ id: "t1", status: "done", createdAt: 1, startedAt: 2, completedAt: 3, updatedAt: 4 });
    expect(timeSignalOf(row).view).toEqual({ status: "done", times: { updatedAt: 4, completedAt: 3 } });
  });

  it("keeps the feed's start on this attempt, not the task's first start", () => {
    // A retried task: its first run started at 2, this attempt at 5.
    const row = codingTask({ id: "t1", status: "running", createdAt: 1, startedAt: 2, run: { sessionId: "r", requestId: "q", attempt: 2, startedAt: 5 } });
    expect(attemptStartedAt(row)).toBe(5);
    expect(timeSignalOf(row).run.startedAt).toBe(5);
    expect(row.startedAt).toBe(2);
  });
});
