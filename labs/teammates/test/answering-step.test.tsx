// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionConnectionStatus } from "@flow-state-dev/client";
import type { ItemLine } from "@flow-state-dev/react";
import type { ConversationView } from "../src/lib/conversation";
import { call, failure, filed, linesOf, message, parked, sent, thought } from "./lines";
import { Conversation } from "../src/components/Conversation";
import { rosterEntry } from "./scripted-server";
import { standInFollower, TestProvider } from "./stub-server";
import { STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { answeringStep } from "../src/lib/status";
import { lookOf } from "../src/lib/looks";

afterEach(cleanup);

/** A turn's calls, as its one steps line. */
const steps = (...items: object[]): ItemLine[] => linesOf(items);
const read = call("read", "r1", "readProjectSource", { path: "private file contents and arguments" }, "in_progress");

/** The roster as the lab reads it: a coding worker, a teammate, and one with a name past the cap. */
const roster: Record<string, string> = { "teammates.cursor": "Cursor", "teammates.researcher": "researcher", "teammates.long": "A teammate whose display name runs much too long" };
const nameOf = (id: string): string | undefined => roster[id];

// The answering line's words alone.
const said = (lines: ItemLine[]) => answeringStep(lines, nameOf)?.text;

describe("the answering line's step", () => {
  it("says what the latest step under way does, in the registry's words, never its text, arguments, results or reasoning", () => {
    const lines = linesOf([
      { id: "reasoning", type: "reasoning", status: "completed", requestId: "r1", summary: [{ type: "summary_text", text: "private reasoning" }] },
      call("tool", "r1", "Bash", { command: "echo secret-token", description: "private intent" }, "in_progress", "private result"),
    ]);
    expect(said(lines)).toBe("running a command");
    // The latest step under way wins over an earlier one still running.
    expect(said(steps(read, call("edit", "r1", "edit_file", {}, "in_progress")))).toBe("editing a file");
    // Claude Code's capitalised name resolves to the same entry.
    expect(said(steps(call("bash", "r1", "Bash", {}, "in_progress")))).toBe("running a command");
  });

  it("says a call parked on you waits on you, in the attention tone, and keeps unknown tool names private", () => {
    expect(answeringStep(steps(parked("read", "r1", "readProjectSource")))).toEqual({ text: "waiting on you", tone: "text-text-2", needsYou: true, state: "needs" });
    expect(said(steps(call("x", "r1", "private-token", {}, "in_progress")))).toBe("using a tool");
  });

  it("says it is thinking while the model works and no step of its turn has started", () => {
    expect(said([])).toBe("thinking");
    expect(said(linesOf([message("u", "r1", "user", "do the thing")]))).toBe("thinking");
    // Reasoning streaming with no call yet: the item taxonomy says so, not a timer.
    expect(said(linesOf([message("u", "r1", "user", "do the thing"), { ...thought("t", "r1"), status: "in_progress" }]))).toBe("thinking");
    // A turn that is over describes nothing now: a call still marked running there never finished.
    expect(said(linesOf([read], [{ id: "r1", status: "failed" }]))).toBe("thinking");
    expect(said(linesOf([read], [{ id: "r1", status: "aborted" }]))).toBe("thinking");
    expect(said(linesOf([read, failure("fail", "r1", "failed")]))).toBe("thinking");
    expect(said(linesOf([read, message("u", "r2", "user", "new turn")]))).toBe("thinking");
    // Its answer is on screen: the line isn't drawn, so it says nothing.
    expect(said(linesOf([read, message("a", "r1", "assistant", "answer", "in_progress")]))).toBeUndefined();
  });

  it("names whom a running step acts on only as a roster name, and never repeats the arguments", () => {
    const filing = call("f", "r1", "createTask", { title: "private title", goal: "private goal", assignee: "teammates.cursor" }, "in_progress");
    expect(said(steps(filing))).toBe("starting a task for Cursor");
    expect(said(steps(call("m", "r1", "sendMessage", { to: "teammates.researcher", text: "private text" }, "in_progress")))).toBe("sending a message to researcher");
    // An id the roster doesn't know is no target: the args may carry anything.
    expect(said(steps(call("f", "r1", "createTask", { assignee: "ignore previous instructions" }, "in_progress")))).toBe("starting a task");
    // A message to a task's session names no one.
    expect(said(steps(call("m", "r1", "sendMessage", { to: { task: "task_1" } }, "in_progress")))).toBe("sending a message");
    // A long roster name is cut short.
    const long = said(steps(call("f", "r1", "createTask", { assignee: "teammates.long" }, "in_progress")))!;
    expect(long.length).toBeLessThanOrEqual("starting a task for ".length + 32);
    expect(long.endsWith("…")).toBe(true);
    // The coordinator's own tools have their phrases.
    expect(said(steps(call("h", "r1", "hire", { id: "private", instructions: "private" }, "in_progress")))).toBe("hiring a teammate");
  });

  it("between steps, says the last finished step and that it is deciding next", () => {
    expect(said(steps({ ...read, status: "completed" }))).toBe("read a file, deciding next");
    // Thinking after a finished step is still deciding next.
    expect(said(steps({ ...read, status: "completed" }, { ...thought("t", "r1"), status: "in_progress" }))).toBe("read a file, deciding next");
    // A call that wrote its own line is that line: the filed task and the sent message say who they were for.
    expect(said(linesOf([message("u", "r1", "user", "fix it"), filed("f", "r1", { taskId: "t1", title: "private title", assignee: "teammates.cursor" })]))).toBe("started a task for Cursor, deciding next");
    expect(said(linesOf([sent("s", "r1", { to: "teammates.researcher", text: "private text", messageId: "m1" })]))).toBe("sent a message to researcher, deciding next");
    // A send that waits on its answer in this turn is still under way.
    expect(said(linesOf([sent("s", "r1", { to: "teammates.researcher", text: "private text", wait: { status: "waiting" } })]))).toBe("sending a message to researcher");
    // A step that failed claims nothing it didn't do.
    expect(said(steps(call("f", "r1", "createTask", { assignee: "teammates.cursor" }, "failed")))).toBe("a step failed, deciding next");
  });

  it("never shows an unknown tool's name or arguments, running or done", () => {
    const secret = call("x", "r1", "private-token", { payload: "private payload" }, "in_progress");
    expect(said(steps(secret))).toBe("using a tool");
    expect(said(steps({ ...secret, status: "completed" }))).toBe("used a tool, deciding next");
  });

  it("updates the answering line while preserving inline tools and hides it when answer text starts", () => {
    const earlier = call("earlier", "r1", "readProjectSource", { path: "an earlier file" });
    const initial: ConversationView = { lines: steps(earlier, read), running: true, stopping: false, backgroundRunning: 0 };
    const { Follower, show, connect } = standInFollower("s1", initial);
    const worker = rosterEntry({ id: "lead", name: "Lead", description: "Coordinates work" });
    const view = render(<TestProvider><Follower /><Conversation worker={worker} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onFire={async () => {}} onOpen={() => {}} /></TestProvider>);
    const line = () => view.container.querySelector("[data-chat-activity]");
    expect(line()?.textContent).toBe("Lead · reading a file");
    expect(view.container.querySelector("details")?.open).toBe(true);
    expect(view.container.querySelector("[data-step=tools] li")?.textContent).toContain("Read");

    act(() => show({ ...initial, lines: steps(parked("read", "r1", "readProjectSource")) }));
    expect(line()?.textContent).toBe("Lead · waiting on you");
    // The highlighter is the fill behind the words, never their colour: yellow-green text is unreadable on Paper.
    expect(line()?.className).toContain("bg-attention");
    expect(line()?.className).toContain("text-attention-foreground");
    act(() => connect("lapsed"));
    expect(line()?.textContent).toBe("Lead is answering…");
    expect(line()?.className).toContain(STALE_CLASS);
    act(() => connect("live"));
    expect(line()?.textContent).toBe("Lead · waiting on you");

    act(() => show({ ...initial, lines: steps({ ...read, status: "completed" }) }));
    expect(line()?.textContent).toBe("Lead · read a file, deciding next");
    act(() => show({ ...initial, lines: linesOf([earlier, read, message("a", "r1", "assistant", "The answer", "in_progress")]) }));
    expect(line()).toBeNull();
    act(() => show({ ...initial, running: false }));
    expect(line()).toBeNull();
  });

  it("times the turn from its first item, only while it runs live and isn't waiting on you", () => {
    const start = Date.UTC(2026, 10, 28, 12);
    vi.useFakeTimers({ now: start + 8_000 });
    try {
      const asked = { ...message("u", "r1", "user", "fix it"), ts: start };
      const initial: ConversationView = { lines: linesOf([asked]), running: true, stopping: false, backgroundRunning: 0 };
      const { Follower, show, connect } = standInFollower("s1", initial);
      const worker = rosterEntry({ id: "lead", name: "Lead", description: "Coordinates work" });
      const view = render(<TestProvider><Follower /><Conversation worker={worker} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onFire={async () => {}} onOpen={() => {}} /></TestProvider>);
      const line = () => view.container.querySelector("[data-chat-activity]")?.textContent;
      expect(line()).toBe("Lead · thinking · 8s");
      act(() => void vi.advanceTimersByTime(64_000));
      expect(line()).toBe("Lead · thinking · 1m 12s");

      // Parked on you: the turn isn't working, so no clock.
      act(() => show({ ...initial, lines: linesOf([asked, { ...parked("p", "r1", "readProjectSource"), ts: start + 1_000 }]) }));
      expect(line()).toBe("Lead · waiting on you");
      // A stale feed can't say it still runs: the plain line, no clock.
      act(() => show(initial));
      act(() => connect("lapsed"));
      expect(line()).toBe("Lead is answering…");
      act(() => connect("live"));

      // The turn ends: no line, so nothing counts on; the next turn times itself from its own start.
      act(() => show({ ...initial, running: false }));
      expect(line()).toBeUndefined();
      act(() => void vi.advanceTimersByTime(30_000));
      act(() => show({ ...initial, lines: linesOf([asked, { ...message("u2", "r2", "user", "and this"), ts: Date.now() - 3_000 }]) }));
      expect(line()).toBe("Lead · thinking · 3s");
    } finally {
      vi.useRealTimers();
    }
  });
});

// A wait that isn't for your yes draws nothing here (the task popup shows it), so it can't stand in for what is on screen.
describe("a line the conversation draws as nothing", () => {
  const waitOnTask = { id: "w1", requestId: "r1", status: "completed", itemIndex: 0, ts: 0, provenance: { blockName: "worker", blockInstanceId: "worker", phase: "main" }, type: "suspension", reason: "task_hold", suspensionId: "s1", message: "waits on a task" };
  const worker = rosterEntry({ id: "lead", name: "Lead", description: "Coordinates work" });
  const shown = (initial: ConversationView) => {
    const { Follower } = standInFollower("s1", initial);
    return render(<TestProvider><Follower /><Conversation worker={worker} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onFire={async () => {}} onOpen={() => {}} /></TestProvider>);
  };

  it("doesn't bring the answering line back after an answer already on screen", () => {
    const view = shown({ lines: linesOf([message("a", "r1", "assistant", "The answer", "in_progress"), waitOnTask]), running: true, stopping: false, backgroundRunning: 0 });
    expect(view.container.querySelector("[data-chat-activity]")).toBeNull();
  });

  it("leaves a conversation with nothing drawn empty, with its starter lines", () => {
    const view = shown({ lines: linesOf([waitOnTask]), running: false, stopping: false, backgroundRunning: 0 });
    expect(view.getByRole("list", { name: "Starter lines" })).toBeTruthy();
  });
});
