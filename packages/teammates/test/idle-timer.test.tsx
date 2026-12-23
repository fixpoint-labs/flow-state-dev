// @vitest-environment happy-dom
/**
 * A task waiting on you is not working: its clock stops where it asked. The panel's card,
 * the task popup and the conversation card show the time the attempt ran before the hold
 * opened, and none of them counts up while it waits. A task no hold stops still counts.
 */
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { CODER_FLOW, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PopupView } from "../src/components/Popups";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { TaskCard } from "../src/components/TaskCard";
import { rosterEntry } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider, lookById } from "./stub-server";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const MIN = 60_000;
const worker = rosterEntry({ id: "lead", name: "Lead", description: "Runs the team" });

/** A coding task whose attempt started ten minutes ago, its run still holding a lease. */
const task = (over: Partial<CodingBoardTask> = {}): CodingBoardTask => {
  const now = Date.now();
  return codingTask({
    id: "t1",
    assignee: "coder",
    title: "Ship the change",
    status: "in_progress",
    harness: "claude-code",
    runFlow: CODER_FLOW,
    run: { sessionId: "run-1", requestId: "req-1", attempt: 1, startedAt: now - 10 * MIN },
    leaseUntil: now + 60 * MIN,
    ...over,
  });
};

describe("a task waiting on you shows a stopped clock", () => {
  // Before: the panel's clock counted on from the attempt's start, a second at a time, while the task waited on you.
  it("on the panel's card: the time before it asked, standing still, even while its run still holds a lease", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const waiting = task({ asks: [hold("review", "Please review", { openedAt: Date.now() - 5 * MIN })] });
    const { client } = stubServer({ board: { s1: [waiting] } });
    render(
      <TestProvider client={client}>
        <TeammatePanel worker={worker} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
      </TestProvider>,
    );
    const panel = await screen.findByRole("complementary", { name: "Lead's panel" });
    const card = await within(panel).findByRole("button", { name: /Ship the change/ });
    const elapsed = () => card.querySelector("[data-elapsed]")?.textContent;
    expect(elapsed()).toBe("5m 0s");
    act(() => vi.advanceTimersByTime(10_000));
    expect(elapsed()).toBe("5m 0s");
  });

  it("on the panel's card, a running task with no hold still counts up", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const { client } = stubServer({ board: { s1: [task()] } });
    render(
      <TestProvider client={client}>
        <TeammatePanel worker={worker} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
      </TestProvider>,
    );
    const panel = await screen.findByRole("complementary", { name: "Lead's panel" });
    const card = await within(panel).findByRole("button", { name: /Ship the change/ });
    const elapsed = () => card.querySelector("[data-elapsed]")?.textContent;
    expect(elapsed()).toBe("10m 0s");
    act(() => vi.advanceTimersByTime(10_000));
    expect(elapsed()).toBe("10m 10s");
  });

  it("in the task popup: the attempt's time stops at the hold", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const waiting = task({ asks: [hold("question", "Which file?", { openedAt: Date.now() - 2 * MIN })] });
    const { client } = stubServer({ board: { conversation: [waiting] } });
    render(
      <TestProvider client={client}>
        <PopupView popup={{ kind: "task", sessionId: "conversation", taskId: "t1" }} nameOf={(id) => id} lookOf={() => ({}) as never} isCoding={() => true} harnesses={[]} onClose={() => {}} />
      </TestProvider>,
    );
    const popup = await screen.findByRole("dialog");
    const total = () => popup.querySelector("[data-run-total]")?.textContent ?? null;
    await waitFor(() => expect(total()).toBe("8m 0s"));
    act(() => vi.advanceTimersByTime(60_000));
    expect(total()).toBe("8m 0s");
  });

  it("on the conversation card: the attempt's time stops at the hold", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const waiting = task({ asks: [hold("review", "Review", { openedAt: Date.now() - 2 * MIN })] });
    const { container, rerender } = render(<TaskCard task={waiting} coding nameOf={(id) => id} onOpen={() => {}} />);
    const since = () => container.querySelector("[data-task-since]")?.textContent;
    expect(since()).toBe("· 8m");
    act(() => vi.advanceTimersByTime(5 * MIN));
    rerender(<TaskCard task={waiting} coding nameOf={(id) => id} onOpen={() => {}} />);
    expect(since()).toBe("· 8m");
  });
});
