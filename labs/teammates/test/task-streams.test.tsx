// @vitest-environment happy-dom
/**
 * A browser holds six connections to a host, and every stream the page keeps
 * open takes one: past six, every other request on the page waits unsent (a
 * task's detail, a file's patch). So a task on the board costs no stream of
 * its own, however many run at once. Only the one task open in its popup is
 * followed: its run session, live over the client's push socket (no
 * connection of its own), and, while it runs, its run request's stream for
 * the call in flight.
 *
 * Red state this guards: follow a running task from its row (its run session,
 * or its request's stream) and the first case fails with one follow or stream
 * per task.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const RUNNING = 8;

/** Lead's board with {@link RUNNING} coding tasks, each running in its own run session, as the page lands on `query`. */
function board(query: string) {
  const server = stubServer({
    board: {
      [BOARD]: Array.from({ length: RUNNING }, (_, i) =>
        codingTask({ id: `t${i}`, assignee: "teammates.cursor", harness: "cursor", title: `Working ${i}`, status: "in_progress", run: { sessionId: `run-${i}`, requestId: `q${i}`, attempt: 1 }, runFlow: "coder", leaseUntil: Date.now() + 60 * 60_000 }),
      ),
    },
  });
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}${query}`);
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <App />
    </TestProvider>,
  );
  return server;
}

/** What was opened for a task's run: its run session's follow (`run-…`) or its run request's stream (`q…`). */
const taskStreams = (opened: readonly string[]) => opened.filter((followed) => /^(run-|q)\d/.test(followed));

describe("the tasks on the board hold no connection each", () => {
  it("lists every running task without opening a stream for any of them", async () => {
    const server = board("");
    // The running tasks are on the page (the task panel's rows), so a stream per task would have opened by now.
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Coding task: Working \d/ }).length).toBeGreaterThanOrEqual(5), { timeout: 5000 });
    // A few board reads later (it polls every 100 ms here), a row's stream would be open too.
    const reads = server.boardReads.length;
    await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(reads + 3), { timeout: 5000 });
    expect(taskStreams(server.streamsOpened)).toEqual([]);
    expect(taskStreams(server.followsOpened)).toEqual([]);
  }, 20_000);

  it("follows only the task open in its popup: its run session on the socket and its run request's one stream, whatever the board holds", async () => {
    const server = board("&task=t3");
    await waitFor(() => expect(taskStreams(server.streamsOpened)).toContain("q3"), { timeout: 5000 });
    await waitFor(() => expect(taskStreams(server.followsOpened)).toContain("run-3"), { timeout: 5000 });
    // Each once: a stream opened twice holds two connections, and the run session holds none.
    expect(taskStreams(server.streamsOpened)).toEqual(["q3"]);
    expect(taskStreams(server.followsOpened)).toEqual(["run-3"]);
  }, 20_000);
});

const WAITING = 6;
const ENDED = 6;
const prOf = (n: number) => ({ number: 100 + n, url: `https://github.com/acme/app/pull/${100 + n}` });

/**
 * Lead's board as it froze the page: {@link WAITING} coding tasks waiting on your review, each on an
 * open pull request in its own run session, and {@link ENDED} failed ones whose run sessions each
 * recorded an open pull request too.
 */
function waitingBoard() {
  const review = (i: number) => ({ branch: `teammates/t${i}`, commits: 1, subjects: ["fix"], judge: null, checks: null, lands: [], answer: "Done.", pullRequests: [prOf(i)], openPullRequest: prOf(i), pullRequest: { ...prOf(i), state: "open" } });
  const run = (i: number) => ({ sessionId: `run-${i}`, requestId: `q${i}`, attempt: 1 });
  const server = stubServer({
    board: {
      [BOARD]: [
        ...Array.from({ length: WAITING }, (_, i) =>
          codingTask({ id: `t${i}`, assignee: "teammates.cursor", harness: "cursor", title: `Waiting ${i}`, status: "in_progress", run: run(i), runFlow: "coder", asks: [hold("review", "Review the run's changes", { id: `stop-${i}`, taskId: `t${i}`, requestId: `q${i}` })] }),
        ),
        ...Array.from({ length: ENDED }, (_, at) => WAITING + at).map((i) => codingTask({ id: `t${i}`, assignee: "teammates.cursor", harness: "cursor", title: `Failed ${i}`, status: "failed", run: run(i) })),
      ],
    },
    items: Object.fromEntries(Array.from({ length: WAITING }, (_, i) => [`run-${i}`, [{ id: `item-${i}`, type: "suspension", suspensionId: `stop-${i}`, kind: "review", status: "in_progress", requestId: `q${i}`, itemIndex: 0, ts: 1, data: review(i) }]])),
    recorded: Object.fromEntries(Array.from({ length: WAITING + ENDED }, (_, i) => [`run-${i}`, { pullRequests: [{ ...prOf(i), title: `PR of ${i}`, state: "open" }] }])),
  });
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <App />
    </TestProvider>,
  );
  return server;
}

/** Waits until the board was read `more` times again: a per-task stream, or a read on a timer, would have happened by then. */
async function boardReadsOn(server: ReturnType<typeof stubServer>, more: number) {
  const reads = server.boardReads.length;
  await waitFor(() => expect(server.boardReads.length).toBeGreaterThan(reads + more), { timeout: 5000 });
}

/**
 * The page froze once tasks waited: each Waiting card held a stream on its run session, and each run
 * session's pull-request record was read by two components and again every poll while one stayed
 * open. Both grew with the board. Red before this: the first case opened {@link WAITING} streams, and
 * the second counted record reads of all twelve run sessions, more on every poll.
 */
describe("the tasks waiting on you, and the board's pull requests, cost no connection or read each", () => {
  it("draws every Waiting card's review from one read of its run's stops, and opens no stream for any", async () => {
    const server = waitingBoard();
    // Every card drew its review's pull request, so every card's read of its stops landed.
    await waitFor(() => expect([...document.querySelectorAll("[data-review-line] [data-review-pull-request]")].map((el) => el.textContent).sort()).toEqual(Array.from({ length: WAITING }, (_, i) => `PR #${100 + i} · open`)), { timeout: 5000 });
    await boardReadsOn(server, 3);
    expect(taskStreams(server.streamsOpened)).toEqual([]);
    // One read a card, of its stops alone, and none again while its hold stays the same.
    const stopReads = server.historyReads.filter((read) => /^run-\d/.test(read.sessionId));
    expect(stopReads.map((read) => read.sessionId).sort()).toEqual(Array.from({ length: WAITING }, (_, i) => `run-${i}`));
    expect(new Set(stopReads.map((read) => read.itemTypes))).toEqual(new Set(["suspension"]));
  }, 20_000);

  it("reads every task's pull requests with the board: no read of a run session's record, from any component or on a timer", async () => {
    const server = waitingBoard();
    // The panel counts them, so they were read: every task's open pull request, the ended tasks' too.
    const tab = () => within(screen.getByRole("tablist", { name: "Panel" })).getByRole("tab", { name: /^Pull requests/ });
    await waitFor(() => expect(tab().getAttribute("aria-label")).toMatch(new RegExp(`^Pull requests ${WAITING + ENDED}\\b`)), { timeout: 5000 });
    await boardReadsOn(server, 5);
    expect(server.recordReads).toEqual([]);
  }, 20_000);
});
