// @vitest-environment happy-dom
/**
 * Workforce's conversation lines as an app configures them: a message
 * received or sent, a task filed, a task's ending, and a task's brief folded,
 * drawn the way an app draws a conversation (React's model and
 * `ItemsRenderer`, the renderers spread into the registry's `data` slot).
 *
 * Why it matters: an app gets these lines by spreading them and saying, in
 * its line context, whose names and pictures to show and what a click opens.
 * Without that context the same lines draw and open nothing; without the
 * renderers none of them draws, and the sends' calls don't come back as steps.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DataItem, MessageItem, OutputItem, ToolOutputItem } from "@flow-state-dev/core/items";
import { conversationLines, FlowProvider, ItemsRenderer, type RendererRegistry } from "@flow-state-dev/react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  SENT_MESSAGE_DATA_TYPE,
  steerLineMetadata,
  TASK_RESULT_DATA_TYPE,
  taskBriefMetadata,
  type FiledTaskValue,
  type ReceivedMessageValue,
  type SentMessageValue,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
import { LineContext, type LineContextValue } from "../../registry/components/conversation-lines";
import { isTaskBrief, withBrief, workforceLineRenderers } from "../../registry/components/workforce-lines";

afterEach(cleanup);

const base = (id: string) => ({ id, requestId: "r1", itemIndex: 0, ts: 0, status: "completed" as const, provenance: { blockName: "gen", blockInstanceId: "r1:root:0", phase: "main" as const } });

/** A data item written inside the `sendMessage` call `callId`, keyed by that call, as the tool writes it. */
function sentIn(id: string, callId: string, value: SentMessageValue): DataItem {
  const path = `root/step[0]/tool[sendMessage][${callId}]`;
  return { ...base(id), type: "data", dataType: SENT_MESSAGE_DATA_TYPE, value, key: `r1:${path}`, provenance: { blockName: "sendMessage", blockInstanceId: `r1:${path}:0`, phase: "main" } } as DataItem;
}
const line = (id: string, dataType: string, value: unknown): DataItem => ({ ...base(id), type: "data", dataType, value }) as DataItem;
/** The `sendMessage` call `callId`, as its generator (at `root/step[0]`) records it. */
const sendCall = (id: string, callId: string): ToolOutputItem =>
  ({ ...base(id), provenance: { blockName: "gen", blockInstanceId: "r1:root/step[0]:0", phase: "main" as const }, type: "tool_output", blockName: "gen", output: { sent: "msg_1" }, toolCall: { callId, name: "sendMessage", arguments: "{}", generatorBlock: "gen" } }) as ToolOutputItem;

const items: OutputItem[] = [
  line("in", RECEIVED_MESSAGE_DATA_TYPE, { id: "msg_0", from: "ada", text: "Can you check the build?", budget: 3, replyRequested: true } satisfies ReceivedMessageValue),
  sendCall("c1", "tc_A"),
  sentIn("out", "tc_A", { to: "ada", text: "On it.", messageId: "msg_1" }),
  sendCall("c2", "tc_B"),
  sentIn("asked", "tc_B", { to: "bo", text: "Codename?", messageId: "msg_2", wait: { status: "answered", reply: "Bluebird." } }),
  sendCall("c3", "tc_C"),
  sentIn("refused", "tc_C", { to: "nobody", text: "Anyone?", refused: "no_worker: nobody is not on your roster." }),
  line("filed", FILED_TASK_DATA_TYPE, { taskId: "task_1", title: "Fix the build", assignee: "eng.tasker" } satisfies FiledTaskValue),
  line("done", TASK_RESULT_DATA_TYPE, { taskId: "task_1", from: "eng.tasker", title: "Fix the build", text: "Green again.", ending: "completed" } satisfies TaskResultValue),
];

const registry: RendererRegistry = { data: { ...workforceLineRenderers } };

/** The conversation as an app draws it, with `renderers` in the registry, on a screen with `screenOf`'s context. */
function draw(drawn: readonly OutputItem[] = items, screenOf?: LineContextValue, renderers: RendererRegistry = registry) {
  const lines = conversationLines([...drawn], [{ id: "r1", status: "completed" }], { renderers });
  const body = <ItemsRenderer lines={lines} />;
  return render(<FlowProvider renderers={renderers}>{screenOf === undefined ? body : <LineContext.Provider value={screenOf}>{body}</LineContext.Provider>}</FlowProvider>);
}

const linesOf = (container: HTMLElement) => [...container.querySelectorAll("[data-line]")].map((node) => node.getAttribute("data-line"));

describe("workforce's lines", () => {
  it("draw a message received, each send (sent, answered, refused), a task filed and its ending, by name", () => {
    const { container } = draw(items, { nameOf: (id) => id.toUpperCase() });
    expect(linesOf(container)).toEqual(["received", "sent", "sent", "sent", "task", "result"]);
    expect(screen.getByRole("region", { name: "From ADA" }).textContent).toContain("Can you check the build?");
    expect(container.querySelector('[data-line="received"]')!.textContent).toContain("asks for a reply");
    expect(container.querySelector('[data-message-id="msg_1"]')!.textContent).toContain("Messaged ADA");
    const asked = container.querySelector('[data-message-id="msg_2"]')!;
    expect(asked.textContent).toContain("Asked BO");
    const refused = container.querySelector('[data-line="sent"][data-state="refused"]')!;
    expect(refused.textContent).toContain("Not sent to NOBODY: Anyone?");
    fireEvent.click(within(refused as HTMLElement).getByRole("button"));
    expect(refused.querySelector("[data-part=reason]")!.textContent).toBe("no_worker: nobody is not on your roster.");
    expect(container.querySelector('[data-line="task"]')!.textContent).toContain("Filed a task for ENG.TASKER: Fix the build");
    expect(container.querySelector('[data-line="result"]')!.getAttribute("data-status")).toBe("done");
    expect(container.querySelector('[data-line="result"]')!.textContent).toContain("ENG.TASKER finished: Fix the build");
  });

  it("open what the screen says a click opens: a sent message's exchange, a task", () => {
    const opened: unknown[] = [];
    draw(items, { openMessage: (sent) => void opened.push(sent), openTask: (id) => void opened.push(id), avatarOf: (id) => <i data-avatar={id} /> });
    fireEvent.click(screen.getByRole("button", { name: "Messaged ada: On it." }));
    fireEvent.click(screen.getByRole("button", { name: "eng.tasker finished: Fix the build" }));
    fireEvent.click(screen.getByRole("button", { name: "Filed a task for eng.tasker: Fix the build" }));
    expect(opened).toEqual([{ to: "ada", messageId: "msg_1", text: "On it." }, "task_1", "task_1"]);
    // Each line about a worker carries that worker's picture.
    expect([...document.querySelectorAll("[data-avatar]")].map((a) => a.getAttribute("data-avatar"))).toEqual(["ada", "ada", "bo", "nobody", "eng.tasker", "eng.tasker"]);
  });

  it("show how a sent message stands, when the screen knows", () => {
    draw(items, { sentStatusOf: (id) => (id === "msg_1" ? "replied" : undefined) });
    expect(document.querySelector('[data-message-id="msg_1"] [data-sent-status]')!.textContent).toBe("replied");
  });

  // A popup shows the same lines with nowhere to go: their only buttons unfold them in place.
  const onlyFolds = () => expect(screen.queryAllByRole("button").filter((b) => !b.hasAttribute("aria-expanded"))).toEqual([]);
  it("open nothing outside a screen's context, and refused or task-addressed sends never open", () => {
    draw(items);
    onlyFolds();
    cleanup();
    draw([sentIn("t", "tc_T", { to: { task: "task_42" }, text: "Done yet?", messageId: "msg_9" })], { openMessage: () => undefined });
    onlyFolds();
    expect(document.querySelector('[data-line="sent"]')!.textContent).toContain("Messaged task task_42: Done yet?");
  });

  // Only a waited send is asked here: a reply asked for comes later as a message of its own, so nothing is drawn under the line.
  it("say a send that asks for a reply messaged, with no answer under it", () => {
    draw([sentIn("q", "tc_Q", { to: "pm", text: "The plan?", messageId: "msg_8", replyRequested: true })]);
    const line = document.querySelector('[data-line="sent"]')!;
    expect(line.textContent).toContain("Messaged pm: The plan?");
    expect(line.querySelector("[data-part=answer]")).toBeNull();
  });

  it("draw a waited send whose delivery failed as failed, with why, not as sent", () => {
    const failed = sentIn("lost", "tc_D", { to: "cy", text: "Ping?", messageId: "msg_3", wait: { status: "failed", error: "undeliverable: cy's session is gone." } });
    const { container } = draw([sendCall("c4", "tc_D"), failed]);
    const drawn = container.querySelector('[data-line="sent"]')!;
    expect(drawn.getAttribute("data-state")).toBe("failed");
    expect(drawn.textContent).toContain("Not answered by cy: Ping?");
    fireEvent.click(within(drawn as HTMLElement).getByRole("button"));
    expect(drawn.querySelector("[data-part=reason]")!.textContent).toBe("undeliverable: cy's session is gone.");
  });

  // The tool writes a waited send's line before it has a message id, and again if the wait fails: neither was refused.
  it("draw a waited send that has no message id yet as asking, and one whose wait failed as failed, with why", () => {
    const { container } = draw(
      [
        sendCall("c5", "tc_E"),
        sentIn("waiting", "tc_E", { to: "cy", text: "Codename?", wait: { status: "waiting" } }),
        sendCall("c6", "tc_F"),
        sentIn("lost", "tc_F", { to: "cy", text: "Ping?", wait: { status: "failed", error: "undeliverable: cy's session is gone." } }),
      ],
      { openMessage: () => undefined },
    );
    const [waiting, lost] = [...container.querySelectorAll('[data-line="sent"]')];
    expect(waiting!.getAttribute("data-state")).toBe("waiting");
    expect(waiting!.textContent).toContain("Asking cy…: Codename?");
    expect(lost!.getAttribute("data-state")).toBe("failed");
    // With no message there is no exchange to open.
    onlyFolds();
    fireEvent.click(within(lost as HTMLElement).getByRole("button"));
    expect(lost!.querySelector("[data-part=reason]")!.textContent).toBe("undeliverable: cy's session is gone.");
  });

  // A long ask once filled the conversation in two columns: every send is one row, its words cut to the line, the rest behind a click.
  const long = "First line of a long brief.\nSecond line with more detail.\nThird line, still going.";
  const states: [string, SentMessageValue][] = [
    ["sent", { to: "ada", text: long, messageId: "msg_1" }],
    ["waiting", { to: "ada", text: long, wait: { status: "waiting" } }],
    ["answered", { to: "ada", text: long, messageId: "msg_2", wait: { status: "answered", reply: "A long answer.\nOver two lines." } }],
    ["refused", { to: "ada", text: long, refused: "budget: you have sent 6 messages this turn." }],
    ["failed", { to: "ada", text: long, wait: { status: "failed", error: "undeliverable: ada's session is gone." } }],
    ["failed with its message", { to: "ada", text: long, messageId: "msg_3", wait: { status: "failed", error: "undeliverable: ada's session is gone." } }],
  ];
  it.each(states)("draw a send (%s) as one row, its words cut to the line and nothing under it until unfolded", (_, value) => {
    const { container } = draw([sendCall("c", "tc"), sentIn("s", "tc", value)], { openMessage: () => undefined });
    const drawn = container.querySelector('[data-line="sent"]')!;
    const text = drawn.querySelector('[data-part="text"]')!;
    expect(text.classList.contains("truncate")).toBe(true);
    expect(text.classList.contains("whitespace-pre-wrap")).toBe(false);
    expect(drawn.querySelector('[data-part="full-text"], [data-part="answer"], [data-part="reason"]')).toBeNull();
  });

  it("unfold a send with no exchange to open in place, to its whole words and why", () => {
    const opened: unknown[] = [];
    const { container } = draw(
      [sendCall("c1", "tc_W"), sentIn("w", "tc_W", { to: "ada", text: long, wait: { status: "waiting" } }), sendCall("c2", "tc_R"), sentIn("r", "tc_R", { to: "ada", text: long, refused: "budget: you have sent 6 messages this turn." })],
      { openMessage: (sent) => void opened.push(sent) },
    );
    const [waiting, refused] = [...container.querySelectorAll('[data-line="sent"]')];
    fireEvent.click(within(waiting as HTMLElement).getByRole("button", { name: `Asking ada…: ${long}` }));
    expect(waiting!.querySelector('[data-part="full-text"]')!.textContent).toBe(long);
    fireEvent.click(within(refused as HTMLElement).getByRole("button", { name: `Not sent to ada: ${long}` }));
    expect(refused!.querySelector('[data-part="full-text"]')!.textContent).toBe(long);
    expect(refused!.querySelector('[data-part="reason"]')!.textContent).toBe("budget: you have sent 6 messages this turn.");
    expect(opened).toEqual([]);
  });

  // FIX-3159: a pause is the workforce stopping a loop, not an error the user must read: one quiet row, the words
  // only when asked for, and never the reason written for the model.
  const pauses: [string, SentMessageValue, string][] = [
    ["no_progress", { to: "ada", text: long, refused: "paused: the last messages made no progress. Nothing was sent.", paused: "no_progress" }, "Paused: agents were going in circles, so reply to continue"],
    ["limit", { to: "ada", text: long, refused: "budget: this would be message 61. Nothing was sent.", paused: "limit" }, "Paused: agents reached their message limit, so reply to continue"],
  ];
  it.each(pauses)("draw a paused send (%s) as one muted row that unfolds to its words and no reason", (_, value, words) => {
    const { container } = draw([sendCall("c", "tc"), sentIn("p", "tc", value)], { openMessage: () => undefined });
    const drawn = container.querySelector('[data-line="sent"]')!;
    expect(drawn.getAttribute("data-state")).toBe("paused");
    expect(drawn.textContent).toBe(words);
    expect(drawn.querySelector(".text-destructive")).toBeNull();
    fireEvent.click(within(drawn as HTMLElement).getByRole("button", { name: words }));
    expect(drawn.querySelector('[data-part="full-text"]')!.textContent).toBe(long);
    expect(drawn.querySelector('[data-part="reason"]')).toBeNull();
    expect(drawn.textContent).not.toContain(value.refused!);
  });

  it("open a send's exchange from its row, and unfold its answer beside it", () => {
    const opened: unknown[] = [];
    const asked = sentIn("a", "tc_A", { to: "bo", text: "Codename?", messageId: "msg_2", wait: { status: "answered", reply: "Bluebird." } });
    const { container } = draw([sendCall("c", "tc_A"), asked], { openMessage: (sent) => void opened.push(sent) });
    fireEvent.click(screen.getByRole("button", { name: "Asked bo: Codename?" }));
    expect(opened).toEqual([{ to: "bo", messageId: "msg_2", text: "Codename?" }]);
    expect(container.querySelector('[data-part="answer"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more: Asked bo" }));
    expect(container.querySelector('[data-part="answer"]')!.textContent).toBe("Bluebird.");
    // The words themselves are the exchange's to show.
    expect(container.querySelector('[data-part="full-text"]')).toBeNull();
  });

  it("say a task that errored couldn't finish, and a cancelled one was cancelled, never failed", () => {
    draw([
      line("a", TASK_RESULT_DATA_TYPE, { taskId: "x", from: "cy", title: "Fix it", text: "…", ending: "errored" }),
      line("b", TASK_RESULT_DATA_TYPE, { taskId: "y", title: "Tidy", text: "…", ending: "cancelled" }),
    ]);
    const [errored, cancelled] = [...document.querySelectorAll('[data-line="result"]')];
    expect([errored!.getAttribute("data-status"), cancelled!.getAttribute("data-status")]).toEqual(["failed", "cancelled"]);
    expect(errored!.textContent).toContain("cy couldn't finish: Fix it");
    expect(cancelled!.textContent).toContain("The task was cancelled: Tidy");
  });

  it("are the only way those lines show: without them none draws, and the sends' calls don't come back as steps", () => {
    const { container } = draw(items, undefined, {});
    expect(container.querySelectorAll("[data-line]")).toHaveLength(0);
    expect(container.textContent).toBe("");
  });
});

describe("a task's brief", () => {
  const brief = { ...base("b1"), type: "message", role: "user", content: [{ type: "input_text", text: "Fix the flaky test." }], metadata: taskBriefMetadata({ taskId: "task_1" }) } as unknown as MessageItem;
  const said = { ...base("u1"), type: "message", role: "user", content: [{ type: "input_text", text: "Hello" }] } as unknown as MessageItem;
  const Mine = ({ item }: { item: MessageItem }) => <p data-mine>{(item.content[0] as { text: string }).text}</p>;

  // The words a worker was handed are not words the user typed.
  it("folds to one line that opens to the brief, drawn by the app's own message look", () => {
    expect(isTaskBrief(brief)).toBe(true);
    expect(isTaskBrief(said)).toBe(false);
    const renderers: RendererRegistry = { message: withBrief(Mine) };
    draw([brief, said], undefined, renderers);
    const fold = document.querySelector('[data-line="brief"]')!;
    expect(within(fold as HTMLElement).getByRole("button").textContent).toBe("Task brief");
    expect(fold.querySelector("[data-mine]")).toBeNull();
    fireEvent.click(within(fold as HTMLElement).getByRole("button"));
    expect(fold.querySelector("[data-mine]")!.textContent).toBe("Fix the flaky test.");
    // Every other message is the app's own, unfolded.
    expect([...document.querySelectorAll("[data-mine]")].map((p) => p.textContent)).toEqual(["Fix the flaky test.", "Hello"]);
  });
});

describe("a message sent into a running task", () => {
  const message = (id: string, text: string, extra: Record<string, unknown> = {}) =>
    ({ ...base(id), type: "message", role: "assistant", content: [{ type: "output_text", text }], ...extra }) as unknown as MessageItem;
  /** As `showTakenSteers` writes a filer's or the board's: the lead for the run, the marker for the screen. */
  const steer = (id: string, from: "filer" | "board", words: string, lead: string) =>
    message(id, `${lead}${words}`, { agentName: from, metadata: steerLineMetadata({ from, words }) });
  const Mine = ({ item }: { item: MessageItem }) => <p data-mine>{(item.content[0] as { text: string }).text}</p>;
  const renderers: RendererRegistry = { message: withBrief(Mine) };

  // The filer's words are not the worker's: drawn as its prose, nobody sent them.
  it("folds to one line under who sent it, opening to the words alone", () => {
    draw([steer("s1", "filer", "Drop the margin change.\nKeep the Delegates section.", "Whatever the run reads: ")], undefined, renderers);
    const fold = document.querySelector<HTMLElement>('[data-line="steer"]')!;
    expect(fold.dataset.from).toBe("filer");
    const toggle = within(fold).getByRole("button");
    expect(toggle.textContent).toBe("From the task's filerDrop the margin change.");
    expect(fold.querySelector("[data-mine]")).toBeNull();
    fireEvent.click(toggle);
    expect(fold.querySelector("[data-mine]")!.textContent).toBe("Drop the margin change.\nKeep the Delegates section.");
    expect(document.body.textContent).not.toContain("Whatever the run reads");
  });

  // A worker's name is a display name: one called `board` is still the worker talking.
  it("leaves a worker's own line as the app draws it, whatever its name", () => {
    draw([message("w1", "Reviewed the plan.", { agentName: "board" }), message("w2", "Done.", { agentName: "ada" })], undefined, renderers);
    expect(document.querySelector('[data-line="steer"]')).toBeNull();
    expect([...document.querySelectorAll("[data-mine]")].map((p) => p.textContent)).toEqual(["Reviewed the plan.", "Done."]);
  });
});
