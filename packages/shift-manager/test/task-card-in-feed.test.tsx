// @vitest-environment happy-dom
/**
 * One card per task the turn filed. Status comes from the board, so a task
 * the feed still holds as running can show errored.
 */
import { act, cleanup, fireEvent, render as draw, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutputItem } from "@flow-state-dev/core/items";
import { SessionScope, TaskBoardMeta } from "../src/components/TaskBoardMeta";
import { DirectoryProvider } from "../src/lib/directory";

const render = (ui: ReactElement) => draw(ui, { wrapper: DirectoryProvider });
import type { SubscribeOptions, WireNotice, WireTopic } from "@flow-state-dev/client";
import type { DirectoryFixture } from "./helpers/directory";

/** The view's own timer where push can miss a change: `useView`'s default. */
const VIEW_POLL_MS = 3_000;

type StoredTask = { id: string; goal: string; title?: string; status: string; assignee?: string; attempts: number };
let rows: StoredTask[] = [];
let failing = false;
const calls: string[] = [];
const subscriptions: Array<{ topics: readonly WireTopic[]; options: SubscribeOptions; closed: boolean }> = [];
/** The Lab's one client, its `subscribe` faked so a case delivers the notices. */
const subscribe = (topics: readonly WireTopic[], options: SubscribeOptions) => {
  const entry = { topics, options, closed: false };
  subscriptions.push(entry);
  return { close: () => void (entry.closed = true) };
};
/** The Lab's client's `view`, faked: the conversation board's rows as the conversation board view answers them. */
const view = async (ref: { flow: string; view: string }, input: unknown, options?: { sessionId?: string }) => {
  // The board is read at user scope, naming the conversation in its input: never on that conversation's session.
  calls.push(`${ref.view} ${ref.flow} ${(input as { sessionId?: string }).sessionId} ${options?.sessionId ?? "no session"}`);
  if (failing) throw new Error("network");
  const listed = rows.map((row) => ({ ...row }));
  const answer = { value: listed, topics: [{ scope: "session", id: (input as { sessionId: string }).sessionId }] as WireTopic[], keys: listed.map((task) => task.id) };
  // A case holding reads open answers each when it releases it.
  if (holdReads) return new Promise((resolve) => held.push(() => resolve(answer)));
  return answer;
};
const lab = { client: { userId: "alice", subscribe, view } };
vi.mock("../src/lib/lab-data", () => ({ useLab: () => lab }));
/** The directory the card reads its workers and sessions from; `undefined` until a case draws one. */
let directory: DirectoryFixture | undefined;
// FIX-2775: the directory the card reads its workers and sessions from: the case's fixture.
vi.mock("../src/lib/directory-reads", async () => {
  const { useFixedReads } = await import("./helpers/directory");
  return { useDirectoryReads: () => useFixedReads(() => directory) };
});
// The user's conversation with the Error Reporter, as the directory lists it; `null` before a first line.
let reporterConversation: string | null = null;
const conversationsAskedFor: unknown[] = [];
vi.mock("../src/lib/conversation", () => ({
  useConversationSession: (worker: unknown) => {
    conversationsAskedFor.push(worker);
    return worker === undefined ? null : reporterConversation;
  },
}));
const navigated: unknown[] = [];
vi.mock("../src/lib/routes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/routes")>()),
  navigate: (route: unknown) => void navigated.push(route),
}));

let holdReads = false;
const held: Array<() => void> = [];

beforeEach(() => {
  holdReads = false;
  held.length = 0;
  rows = [];
  failing = false;
  calls.length = 0;
  directory = undefined;
  reporterConversation = null;
  conversationsAskedFor.length = 0;
  navigated.length = 0;
  subscriptions.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** The board's open subscription. */
function open() {
  const live = subscriptions.filter((s) => !s.closed);
  if (live.length === 0) throw new Error("no open subscription");
  return live[live.length - 1]!;
}

/** Hand the open subscription a notice, or `null` for a connect, reconnect or tick. */
async function hear(notice: WireNotice | null) {
  act(() => open().options.onChange(notice));
  await tick(0);
}

const boardNotice: WireNotice = { topic: { scope: "session", id: "s1", resource: "tasks" }, kind: "board" };

const meta = (requestId: string) =>
  ({ id: `m-${requestId}`, type: "data", dataType: "task-board-meta", requestId, status: "completed", value: { collectionId: "tasks", status: "active" } }) as never;

const filed = (requestId: string, id: string, title: string, assignee: string): OutputItem =>
  ({
    id: `c-${id}`,
    type: "data",
    dataType: "task-change",
    requestId,
    status: "completed",
    value: { collectionId: "tasks", taskId: id, kind: "added", task: { id, goal: `${title}, in full`, title, status: "in_progress", assignee } },
  }) as unknown as OutputItem;

const scope = (items: OutputItem[], requestIds: string[]) => (
  <SessionScope sessionId="s1" items={items}>
    {requestIds.map((requestId) => (
      <TaskBoardMeta key={requestId} item={meta(requestId)} />
    ))}
  </SessionScope>
);

const cards = () =>
  screen.queryAllByTestId("task-card").map((card) => ({
    id: card.getAttribute("data-task-id"),
    status: card.getAttribute("data-status"),
    text: card.textContent,
  }));

describe("a delegated post's task in the feed", () => {
  it("is one card for the task its turn filed, not the conversation's list", async () => {
    const items = [filed("r1", "t1", "Post for eng.pm", "eng.pm"), filed("r2", "t2", "Post for eng.qa", "eng.qa")];
    rows = [
      { id: "t1", goal: "Post for eng.pm, in full", title: "Post for eng.pm", status: "completed", assignee: "eng.pm", attempts: 1 },
      { id: "t2", goal: "Post for eng.qa, in full", title: "Post for eng.qa", status: "in_progress", assignee: "eng.qa", attempts: 1 },
    ];
    render(scope(items, ["r2"]));
    await tick(0);
    expect(cards()).toEqual([{ id: "t2", status: "in_progress", text: expect.stringContaining("Post for eng.qa") }]);
    expect(cards()[0]!.text).toContain("eng.qa");
    expect(cards()[0]!.text).toContain("running");
    expect(screen.queryByText("Post for eng.pm")).toBeNull();
    expect(screen.getByTestId("task-open").getAttribute("aria-label")).toBe("Open Post for eng.qa");
  });

  it("shows a task that failed as failed, though the feed only holds it running", async () => {
    rows = [{ id: "t1", goal: "Post for eng.pm, in full", title: "Post for eng.pm", status: "errored", assignee: "eng.pm", attempts: 1 }];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(cards()).toEqual([{ id: "t1", status: "errored", text: expect.stringContaining("errored") }]);
    expect(document.querySelector(".animate-spin")).toBeNull();
  });

  it("names no topic: it listens, through the Lab's client, on the topics the view's answer named", async () => {
    rows = [{ id: "t1", goal: "g", title: "Post for eng.pm", status: "in_progress", assignee: "eng.pm", attempts: 1 }];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(open().topics).toEqual([{ scope: "session", id: "s1" }]);
  });

  it("follows the task as it moves on its board's notices, with no reload", async () => {
    rows = [{ id: "t1", goal: "g", title: "Post for eng.pm", status: "in_progress", assignee: "eng.pm", attempts: 1 }];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(cards()[0]!.status).toBe("in_progress");
    // Where push can miss a change, the view's own timer.
    expect(open().options.pollIntervalMs).toBe(VIEW_POLL_MS);
    rows = [{ ...rows[0]!, status: "completed" }];
    await hear(boardNotice);
    expect(cards()[0]).toMatchObject({ status: "completed", text: expect.stringContaining("completed") });
    // The task moved, and the card read nothing but its board's view: one way to keep it fresh.
    expect(new Set(calls)).toEqual(new Set([calls[0]]));
  });

  it("shows an ended task that took a message running again, on the view's own timer where push missed it", async () => {
    rows = [{ id: "t1", goal: "g", title: "Post for eng.pm", status: "completed", assignee: "eng.pm", attempts: 1 }];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(cards()[0]!.status).toBe("completed");
    rows = [{ ...rows[0]!, status: "in_progress" }];
    // The subscription's timer, which the view asked for, ticks: no notice came.
    expect(open().options.pollIntervalMs).toBe(VIEW_POLL_MS);
    await hear(null);
    expect(cards()[0]!.status).toBe("in_progress");
  });

  it("keeps its timer through a failed read, so a task that ended while the read failed still shows ended", async () => {
    rows = [{ id: "t1", goal: "g", title: "Post for eng.pm", status: "in_progress", assignee: "eng.pm", attempts: 1 }];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    failing = true;
    await hear(null);
    expect(cards()[0]!.status).toBe("in_progress");
    expect(open().options.pollIntervalMs).toBe(VIEW_POLL_MS);
    failing = false;
    rows = [{ ...rows[0]!, status: "errored" }];
    await hear(null);
    expect(cards()[0]!.status).toBe("errored");
  });

  it("reloads nothing when it unmounts with a read still in flight", async () => {
    rows = [{ id: "t1", goal: "g", title: "Post for eng.pm", status: "in_progress", assignee: "eng.pm", attempts: 1 }];
    const view = render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    holdReads = true;
    rows = [{ ...rows[0]!, status: "completed" }];
    await hear(boardNotice);
    expect(held.length).toBeGreaterThan(0);
    view.unmount();
    const before = calls.length;
    held.forEach((release) => release());
    await tick(0);
    expect(calls.length).toBe(before);
  });

  it("reads one board for every card in the feed", async () => {
    const items = [filed("r1", "t1", "Post for eng.pm", "eng.pm"), filed("r2", "t2", "Post for eng.qa", "eng.qa")];
    rows = [
      { id: "t1", goal: "g", title: "Post for eng.pm", status: "in_progress", assignee: "eng.pm", attempts: 1 },
      { id: "t2", goal: "g", title: "Post for eng.qa", status: "in_progress", assignee: "eng.qa", attempts: 1 },
    ];
    render(scope(items, ["r1", "r2"]));
    await tick(0);
    // One shared read for both cards: once, and once more on the answer's topics.
    expect(calls).toEqual(["conversationBoard workforce-roster s1 no session", "conversationBoard workforce-roster s1 no session"]);
  });
});

describe("a cancelled task's card", () => {
  const reporter = { id: "error-reporter", kind: "error-reporter", door: "run", rules: true, team: "general", name: "Error Reporter" };
  const withReporter = () => {
    directory = { inventory: { ok: true, value: { workers: [reporter] } }, sessions: [] } as unknown as DirectoryFixture;
  };
  const cancelledRow = { id: "t1", goal: "g", title: "Post for eng.pm", status: "cancelled", assignee: "eng.pm", attempts: 1 };

  it("tells the user to tell the Error Reporter, naming the task, if it was cancelled because something went wrong", async () => {
    // A cancel isn't reported on its own: the user is the only one who knows it hid a problem.
    withReporter();
    rows = [cancelledRow];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    const note = screen.getByTestId("task-cancelled-note");
    expect(note.textContent).toContain("Cancelled because something went wrong?");
    expect(note.textContent).toContain("Error Reporter");
    expect(note.textContent).toContain("t1");
    expect(conversationsAskedFor).toContainEqual(reporter);
  });

  it("opens the user's conversation with the Error Reporter from the note when they have one", async () => {
    withReporter();
    reporterConversation = "s-reporter";
    rows = [cancelledRow];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    fireEvent.click(screen.getByTestId("task-cancelled-report"));
    expect(navigated).toEqual([{ level: "session", sessionId: "s-reporter" }]);
  });

  it("names no worker to tell when the Lab has no Error Reporter", async () => {
    rows = [cancelledRow];
    render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(screen.queryByTestId("task-cancelled-note")).toBeNull();
  });

  it("isn't on a task that failed or finished: a failure is reported without asking", async () => {
    withReporter();
    rows = [{ ...cancelledRow, status: "errored" }];
    const { rerender } = render(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(screen.queryByTestId("task-cancelled-note")).toBeNull();
    rows = [{ ...cancelledRow, status: "completed" }];
    await hear(boardNotice);
    rerender(scope([filed("r1", "t1", "Post for eng.pm", "eng.pm")], ["r1"]));
    await tick(0);
    expect(cards()[0]!.status).toBe("completed");
    expect(screen.queryByTestId("task-cancelled-note")).toBeNull();
  });
});
