// @vitest-environment happy-dom
/**
 * The foot of a task's sheet sends what its button says, once, and never loses
 * words: they leave the box only when the server took them. Running a task
 * again with words is two sends, and either can fail alone, which is where a
 * reply could vanish while the screen says it was sent.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskFoot, type TaskFootCalls, type TaskLink } from "../src/components/TaskFoot";
import { codingTask, hold } from "./stub-server";

afterEach(cleanup);

const RUN = { sessionId: "run-1", requestId: "q1", attempt: 1 };
const failed = codingTask({ id: "t1", status: "failed", run: RUN });
const running = codingTask({ id: "t1", status: "running", run: RUN });

function draw(task: CodingBoardTask, over: Partial<TaskFootCalls> = {}, { stuck = false, links = [] as TaskLink[] } = {}) {
  const sent: string[] = [];
  const calls: TaskFootCalls = {
    steer: vi.fn(async (words: string) => (sent.push(`steer ${words}`), undefined)),
    answer: vi.fn(async (words: string) => void sent.push(`answer ${words}`)),
    decide: vi.fn(async (approved: boolean) => void sent.push(`decide ${approved}`)),
    verdict: vi.fn(async (answer) => void sent.push(`verdict ${answer.verdict}`)),
    start: vi.fn(async () => void sent.push("start")),
    retry: vi.fn(async () => void sent.push("retry")),
    ...over,
  };
  function Held({ of, stuck }: { of: CodingBoardTask; stuck: boolean }) {
    const [words, setWords] = useState("");
    return <TaskFoot task={of} review={undefined} loading={false} stuck={stuck} words={words} setWords={setWords} suggestions={[{ label: "Do lint", text: "Do this check: lint" }]} calls={calls} links={links} />;
  }
  const view = render(<Held of={task} stuck={stuck} />);
  return { sent, calls, redraw: (next: CodingBoardTask, nowStuck = stuck) => view.rerender(<Held of={next} stuck={nowStuck} />) };
}
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const type = (words: string) => fireEvent.change(box(), { target: { value: words } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const button = () => document.querySelector<HTMLButtonElement>("[data-task-button]")!;

describe("the foot of a task's sheet", () => {
  it.each([["Approve", "decide true"], ["Don't", "decide false"]])("shows what an approval is for, and sends %s", async (label, sends) => {
    const { sent } = draw(codingTask({ id: "t1", status: "running", run: RUN, asks: [{ ...hold("question", ""), ask: { kind: "approval", prompt: "Use Notes: Add note?" } } as never] }));
    expect(screen.getByText("Use Notes: Add note?")).toBeTruthy();
    press(label);
    await screen.findByText("Sent.");
    expect(sent).toEqual([sends]);
  });

  it("runs a failed task again, then gives the new run the words: the board takes none for an ended task", async () => {
    const { sent } = draw(failed);
    type("Use the old API.");
    press("Try again");
    await screen.findByText("Sent back to run again.");
    expect(sent).toEqual(["retry", "steer Use the old API."]);
    expect(box().value).toBe("");
  });

  it("gives a task that stopped partway the words first, then runs it again", async () => {
    const { sent } = draw(running, {}, { stuck: true });
    type("Use the old API.");
    press("Try again");
    await screen.findByText("Sent back to run again.");
    expect(sent).toEqual(["steer Use the old API.", "retry"]);
  });

  it("keeps the words and says so when the task runs again but the words weren't taken", async () => {
    draw(failed, { steer: async () => Promise.reject(new Error("The board is busy.")) });
    type("Use the old API.");
    press("Try again");
    expect((await screen.findByRole("alert")).textContent).toMatch(/runs again, but without your words: The board is busy/);
    expect(box().value).toBe("Use the old API.");
  });

  it("keeps the words when the run didn't start, and a second press doesn't give them to the task twice", async () => {
    const sent: string[] = [];
    let starts = false;
    draw(running, { steer: async (words) => (sent.push(words), undefined), retry: async () => (starts ? undefined : Promise.reject(new Error("No room."))) }, { stuck: true });
    type("Use the old API.");
    press("Try again");
    expect((await screen.findByRole("alert")).textContent).toMatch(/kept for its next run, but it didn't start: No room/);
    expect(box().value).toBe("Use the old API.");
    starts = true;
    press("Try again");
    await screen.findByText("Sent back to run again.");
    expect(sent).toEqual(["Use the old API."]);
  });

  it("doesn't send words the board already took when the task moves on before the run starts", async () => {
    const { sent, redraw } = draw(running, { retry: async () => Promise.reject(new Error("No room.")) }, { stuck: true });
    type("Use the old API.");
    press("Try again");
    await screen.findByRole("alert");
    redraw(running, false);
    press("Send");
    await screen.findByText("Sent to the task.");
    expect(sent).toEqual(["steer Use the old API."]);
  });

  it("sends one verdict however often it is pressed, until the task moves on", async () => {
    const reviewed = codingTask({ id: "t1", status: "running", run: RUN, asks: [hold("review", "1 commit", { id: "stop-1" })] });
    const { sent, redraw } = draw(reviewed);
    fireEvent.click(button());
    fireEvent.click(button());
    await screen.findByText("Sent.");
    fireEvent.click(button());
    expect(sent).toEqual(["verdict accepted"]);
    expect(button().disabled).toBe(true);
    // The next round is a new ask.
    redraw({ ...reviewed, asks: [hold("review", "2 commits", { id: "stop-2" })] });
    expect(button().disabled).toBe(false);
    expect(screen.queryByText("Sent.")).toBeNull();
  });

  it("Enter sends words to a running task, and never answers or judges work; Cmd with Enter does", async () => {
    const { sent, redraw } = draw(running);
    type("Keep it short.");
    fireEvent.keyDown(box(), { key: "Enter" });
    await screen.findByText("Sent to the task.");
    expect(sent).toEqual(["steer Keep it short."]);
    redraw({ ...running, asks: [hold("review", "1 commit")] });
    type("Shorter still.");
    fireEvent.keyDown(box(), { key: "Enter" });
    await act(async () => {});
    expect(sent).toHaveLength(1);
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(sent).toEqual(["steer Keep it short.", "verdict revise"]));
  });

  it("a chip fills the box and turns Accept into Ask for changes; it sends nothing", () => {
    const { sent } = draw(codingTask({ id: "t1", status: "running", run: RUN, asks: [hold("review", "1 commit")] }));
    expect(button().textContent).toBe("Accept");
    press("Do lint");
    expect(box().value).toBe("Do this check: lint");
    expect(button().textContent).toBe("Ask for changes");
    expect(screen.queryByRole("group", { name: "Suggested changes" })).toBeNull();
    type("");
    expect(button().textContent).toBe("Accept");
    expect(sent).toEqual([]);
  });

  it("passes the typed words to another coder, and keeps them when it refuses", async () => {
    const given: string[] = [];
    let ok = false;
    draw(failed, {}, { links: [{ label: "Try again with Codex", press: async (words) => {
          given.push(words);
          if (!ok) throw new Error("already_open");
          return "Filed again for Codex.";
        } }] });
    type("Use the old API.");
    press("Try again with Codex");
    expect((await screen.findByRole("alert")).textContent).toBe("already_open");
    expect(box().value).toBe("Use the old API.");
    ok = true;
    press("Try again with Codex");
    await screen.findByText("Filed again for Codex.");
    expect([given, box().value]).toEqual([["Use the old API.", "Use the old API."], ""]);
  });
});
