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
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { codingTask, stubServer, TestProvider } from "./stub-server";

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
