// @vitest-environment happy-dom
/**
 * Tasks and messages as a conversation draws them at each size this viewer
 * can choose, and how a task and its result, or a message and its answer, are
 * one entry. A result right under its own task said the same thing twice, and
 * an answer right under its message read as two things that happened. So the
 * first entry says how it ended and opens to all of it, and a line of its own
 * stands only where something came in between.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { Conversation } from "../src/components/Conversation";
import { ConversationSample } from "../src/components/ConversationSample";
import { MessageSentLine } from "../src/components/lines";
import type { Popup } from "../src/components/Popups";
import { TaskCard } from "../src/components/TaskCard";
import { toldOnce } from "../src/components/told-once";
import { setConversationLook, SIZES, type ConversationLook } from "../src/lib/conversation-look";
import { lookOf } from "../src/lib/looks";
import { call, filed, linesOf, message, received, result, sent, thought } from "./lines";
import { rosterEntry, scriptedServer } from "./scripted-server";
import { codingTask, hold, POPUP_READ, standInFollower, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  setConversationLook({ size: "line", line: "icon" });
  window.localStorage.clear();
});

const CODER = "teammates.cursor";
const task = (id: string, over: Partial<CodingBoardTask> = {}) => codingTask({ id, assignee: CODER, harness: "cursor", title: `Fix ${id}`, status: "done", detail: { answer: `**All of ${id}** is in.`, answerCut: false }, ...over });
const file = (id: string) => filed(`f-${id}`, "q0", { taskId: id, title: `Fix ${id}`, assignee: CODER });
const end = (id: string) => result(`r-${id}`, "q1", { taskId: id, from: CODER, title: `Fix ${id}`, text: "…", ending: "completed" });
const reply = (id: string, text = "On it.") => message(id, "q0", "assistant", text);

describe("which results stand on their own", () => {
  const BOARD = [task("a"), task("b")];
  /** The tasks whose result isn't drawn, with a divider drawn before the line of item `divided`. */
  const folded = (items: object[], { board = BOARD, divided }: { board?: CodingBoardTask[]; divided?: string } = {}) =>
    [...toldOnce(linesOf(items), board, (line) => divided !== undefined && line.id.includes(divided)).folded].map((id) => id.replace(/^.*r-/, ""));

  it("folds a result with nothing between it and its task", () => {
    expect(folded([file("a"), end("a"), reply("m", "It is in.")])).toEqual(["a"]);
  });

  it("folds each of several started together, the messages, the starting calls and the thinking between them counting as nothing", () => {
    const between = [thought("t", "q0"), call("c", "q0", "createTask"), file("b"), call("d", "q0", "tell"), sent("s", "q0", { to: "writer", text: "Hold on.", messageId: "m1" }), received("w", "q1", { id: "m2", from: "writer", text: "Fine.", inReplyTo: "m1" })];
    // `w`, the answer to the message between them, is told by that message.
    expect(folded([file("a"), ...between, end("b"), end("a")])).toEqual(["b", "a", "w"]);
  });

  it.each([
    ["a reply", [reply("m")]],
    ["a line of yours", [message("u", "q1", "user", "And the docs?")]],
    ["other work", [call("c", "q0", "read_file")]],
  ])("keeps one that came after %s", (_what, between) => {
    expect(folded([file("a"), ...between, end("a")])).toEqual([]);
  });

  it("keeps one under a divider: a new day, or where the summarized turns end", () => {
    expect(folded([file("a"), end("a")], { divided: "r-a" })).toEqual([]);
    // Above the task it is not between them.
    expect(folded([file("a"), end("a")], { divided: "f-a" })).toEqual(["a"]);
  });

  it("keeps one whose task isn't here to say it: filed before what is loaded, or gone from the board", () => {
    expect(folded([end("a")])).toEqual([]);
    expect(folded([file("a"), end("a")], { board: [task("b")] })).toEqual([]);
  });

  it("keeps the ending of an attempt the task's entry no longer tells: it was tried again since", () => {
    const failed = { ...result("r-a", "q1", { taskId: "a", from: CODER, title: "Fix a", text: "…", ending: "errored" }), ts: 1000 };
    expect(folded([file("a"), failed], { board: [task("a", { status: "queued", updatedAt: 2000 })] })).toEqual([]);
    expect(folded([file("a"), failed, { ...end("a"), id: "r-again", ts: 3000 }], { board: [task("a", { updatedAt: 2900 })] })).toEqual(["again"]);
    // A board read from before the ending is only late: nothing flashes by while the next read comes.
    expect(folded([file("a"), failed], { board: [task("a", { status: "in_progress", updatedAt: 500 })] })).toEqual(["a"]);
  });
});

const from = (id: string, over: Record<string, unknown> = {}) => received(id, "q0", { id, from: "writer", text: `Words of ${id}.`, budget: 3, ...over });
const to = (id: string, over: Record<string, unknown> = {}) => sent(id, "q0", { to: "writer", text: `Words of ${id}.`, messageId: id, ...over });
const read = (id: string) => call(id, "q0", "read_file");

describe("which messages one entry tells", () => {
  /** Each message drawn, with the ones it tells after its own; a divider is drawn before the line of item `divided`. */
  const told = (items: object[], divided?: string) => {
    const lines = linesOf(items);
    const { folded, later } = toldOnce(lines, [task("t1", { assignee: "writer" })], (line) => line.kind === "data" && line.item.id === divided);
    return lines.flatMap((line) => (line.kind !== "data" || folded.has(line.id) ? [] : [[line.item.id, (later.get(line.item.id) ?? []).map((item) => item.id)]]));
  };

  it("is the message and its answer, however long the back and forth", () => {
    expect(told([from("a"), to("b", { inReplyTo: "a" }), from("c", { inReplyTo: "b" })])).toEqual([["a", ["b", "c"]]]);
    expect(told([to("a"), from("b", { inReplyTo: "a" })])).toEqual([["a", ["b"]]]);
  });

  it("counts what this teammate did before it answered as part of answering, and not what it did while it waited", () => {
    expect(told([from("a"), thought("t", "q0"), read("s"), to("b", { inReplyTo: "a" })])).toEqual([["a", ["b"]]]);
    expect(told([to("a"), read("s"), from("b", { inReplyTo: "a" })])).toEqual([["a", ["b"]], ["b", []]]);
  });

  it("leaves a line where the answer came once something came in between, and that line tells what follows it", () => {
    const after = (between: object[], divided?: string) => told([to("a"), ...between, from("b", { inReplyTo: "a" }), to("c", { inReplyTo: "b" })], divided);
    const apart = [["a", ["b", "c"]], ["b", ["c"]]];
    expect(after([reply("m")])).toEqual(apart);
    expect(after([message("u", "q1", "user", "And the docs?")])).toEqual(apart);
    expect(after([], "b")).toEqual(apart);
    expect(after([])).toEqual([["a", ["b", "c"]]]);
  });

  it("takes one that names no message as the answer to the last that went the other way between the two", () => {
    expect(told([from("a"), to("b")])).toEqual([["a", ["b"]]]);
    // Two in a row the same way are two messages, and another teammate's is not this one's answer.
    expect(told([from("a"), from("b")])).toEqual([["a", []], ["b", []]]);
    expect(told([from("a"), to("b", { to: "analyst" })])).toEqual([["a", []], ["b", []]]);
    // The answer it waited for in the same call is theirs already: what they write next is new.
    expect(told([to("a", { wait: { status: "answered", reply: "Nov 12." } }), from("b")])).toEqual([["a", []], ["b", []]]);
    expect(told([to("a"), reply("m"), from("b")])).toEqual([["a", []], ["b", []]]);
  });

  it("counts one sent to a task as sent to the teammate on it", () => {
    const toTask = (id: string, on: string) => to(id, { to: { task: on } });
    expect(told([toTask("a", "t1"), from("b", { inReplyTo: "a" })])).toEqual([["a", ["b"]]]);
    expect(told([from("a"), toTask("b", "t1")])).toEqual([["a", ["b"]]]);
    // A task the board doesn't have: whose it is can't be told, so only an answer that names the message joins.
    expect(told([toTask("a", "gone"), from("b"), from("c", { inReplyTo: "a" })])).toEqual([["a", ["c"]], ["b", []]]);
  });

  it("never folds away one that was not sent", () => {
    expect(told([from("a"), to("b", { messageId: undefined, inReplyTo: "a", refused: "The chain is at its limit." })])).toEqual([["a", []], ["b", []]]);
  });
});

let server: ReturnType<typeof stubServer>;
/** Draws the same conversation with `items` as its lines now. */
let goesOn: (items: object[]) => void;
/** The tasks whose own detail was read, one entry a read. */
const detailReads = () => server.boardReads.flatMap(({ taskId }) => taskId ?? []);

/** The conversation with `items` as its lines, over a board of `tasks`. */
function conversationWith(items: object[], tasks: CodingBoardTask[]) {
  server = stubServer({ board: { s1: tasks } });
  const onOpen = vi.fn<(popup: Popup) => void>();
  const at = (now: object[]) => ({ lines: linesOf(now), running: false, stopping: false, backgroundRunning: 0 });
  const { Follower, show } = standInFollower("s1", at(items));
  goesOn = (now) => act(() => show(at(now)));
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <Follower />
      <Conversation worker={rosterEntry({ id: "chief", name: "Lead" })} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={(id) => id === CODER} onFire={async () => {}} onOpen={onOpen} />
    </TestProvider>,
  );
  return onOpen;
}
const results = () => document.querySelectorAll("[data-line=result]");
const entry = async (id: string) => (await screen.findByRole("button", { name: `Coding task: Fix ${id}, on Cursor` }, POPUP_READ)).closest<HTMLElement>("[data-entry=task]")!;
const LABEL = "Coding task: Fix a, on Cursor";

describe("a finished task in the conversation", () => {
  it.each(["line", "large"] as const)("is one entry when nothing came in between, at size %s", async (size) => {
    setConversationLook({ size });
    conversationWith([file("a"), end("a"), reply("m", "It is in.")], [task("a")]);
    const drawn = await entry("a");
    await waitFor(() => expect(drawn.querySelector("[data-task-status]")?.textContent).toBe("done"));
    expect(results()).toHaveLength(0);
  });

  it("opens in place to its result and where its work went, read only then", async () => {
    const endedAt = new Date(2026, 0, 5, 7, 34).getTime();
    conversationWith([file("a"), end("a")], [task("a", { completedAt: endedAt })]);
    const drawn = await entry("a");
    expect(drawn.textContent).not.toContain("All of a");
    expect(detailReads()).toEqual([]);
    fireEvent.click(within(drawn).getByRole("button", { name: `Show details: ${LABEL}` }));
    await waitFor(() => expect(drawn.textContent).toContain("All of a is in."), POPUP_READ);
    expect(new Set(detailReads())).toEqual(new Set(["a"]));
    expect(drawn.querySelector("[data-task-landed]")?.textContent).toBe("no PR");
    expect(drawn.querySelector("time")?.getAttribute("datetime")).toBe(new Date(endedAt).toISOString());
  });

  it("has a quiet line too once something came in between, at every size, that opens the same task", async () => {
    setConversationLook({ size: "large" });
    const onOpen = conversationWith([file("a"), reply("m"), end("a"), reply("n", "It is in.")], [task("a")]);
    await entry("a");
    expect(results()).toHaveLength(1);
    expect(results()[0]!.className).not.toContain("border");
    fireEvent.click(screen.getByRole("button", { name: "Coding task finished: Fix a" }));
    expect(onOpen).toHaveBeenCalledWith({ kind: "task", sessionId: "s1", taskId: "a" });
  });
});

describe("a message and its answer in the conversation", () => {
  const drawn = () => [...document.querySelectorAll<HTMLElement>("[data-line=received], [data-line=sent]")];
  const state = (entry: Element) => entry.querySelector("[data-task-status]")?.textContent;
  const parts = (entry: Element) => [...entry.querySelectorAll("[data-part=message]")].map((part) => part.textContent!);

  it.each(["line", "small"] as const)("are one entry that says it was answered, and opens to both in order, at size %s", async (size) => {
    setConversationLook({ size });
    conversationWith([from("a"), read("s"), to("b", { inReplyTo: "a" }), reply("m", "Told them.")], []);
    await screen.findByText("Told them.");
    expect(drawn()).toHaveLength(1);
    const [entry] = drawn();
    expect(state(entry!)).toBe("answered");
    fireEvent.click(within(entry!).getByRole("button", { expanded: false }));
    expect(parts(entry!)).toEqual([expect.stringMatching(/^writer.*Words of a\.$/), expect.stringMatching(/^Lead.*Words of b\.$/)]);
  });

  it("say when the last one still waits for its answer, and show it once it is there", async () => {
    const asked = (wait: object) => to("b", { inReplyTo: "a", wait });
    conversationWith([from("a"), asked({ status: "waiting" })], []);
    await waitFor(() => expect(drawn()).toHaveLength(1));
    const [entry] = drawn();
    expect(state(entry!)).toBe("asking");
    fireEvent.click(within(entry!).getByRole("button", { expanded: false }));
    goesOn([from("a"), asked({ status: "answered", reply: "Nov 12, per the plan." })]);
    expect(state(entry!)).toBe("replied");
    expect(entry!.textContent).toContain("Nov 12, per the plan.");
  });

  it("say how many there are once it is more than an answer", async () => {
    conversationWith([from("a"), to("b", { inReplyTo: "a" }), from("c", { inReplyTo: "b" })], []);
    await waitFor(() => expect(drawn()).toHaveLength(1));
    expect(state(drawn()[0]!)).toBe("replied");
    expect(drawn()[0]!.textContent).toContain("3 messages");
  });

  it("have a quiet line too when the answer came later, and the first one says it was answered all the same", async () => {
    conversationWith([to("a"), reply("m"), from("b", { inReplyTo: "a" })], []);
    await waitFor(() => expect(drawn()).toHaveLength(2));
    const [first, later] = drawn();
    expect(state(first!)).toBe("replied");
    expect(later!.textContent).toMatch(/^writer replied/);
    expect(later!.textContent).not.toContain("Words of b.");
    fireEvent.click(within(later!).getByRole("button", { name: "Show writer's reply" }));
    expect(later!.textContent).toContain("Words of b.");
  });

  it.each(["line", "large"] as const)("name the teammate on a task, not the task's id, and open that message, at size %s", async (size) => {
    setConversationLook({ size });
    const onOpen = conversationWith([to("a", { to: { task: "t1" } })], [task("t1", { assignee: "writer" })]);
    const words = await screen.findByRole("button", { name: "Messaged writer: Words of a." }, POPUP_READ);
    expect(drawn()[0]!.textContent).not.toContain("t1");
    fireEvent.click(words);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: "message", to: "writer", messageId: "a" }));
  });

  it("are told once each at full size, where the later one keeps its own line", async () => {
    setConversationLook({ size: "large" });
    conversationWith([from("a"), to("b", { inReplyTo: "a" }), reply("m"), from("c", { inReplyTo: "b" })], []);
    await waitFor(() => expect(drawn().map((entry) => entry.getAttribute("data-message-id"))).toEqual(["a", "b", "c"]));
  });

  it("keep the message whole at full size, with the answer as a quiet line under it", async () => {
    setConversationLook({ size: "large" });
    conversationWith([from("a"), to("b", { inReplyTo: "a" })], []);
    await waitFor(() => expect(drawn()).toHaveLength(2));
    const [card, answer] = drawn();
    expect(card!.textContent).toContain("Words of a.");
    expect(answer!.textContent).toMatch(/^Answered writer/);
    fireEvent.click(within(answer!).getByRole("button", { name: "Show the answer to writer" }));
    expect(answer!.textContent).toContain("Words of b.");
  });
});

describe("opening a task from its line", () => {
  const line = (over: Partial<CodingBoardTask>) => {
    const opened: string[] = [];
    const { container } = render(<TestProvider><TaskCard task={task("a", over)} coding nameOf={(id) => id} onOpen={(id) => void opened.push(id)} /></TestProvider>);
    return { opened, icon: container.querySelector<HTMLElement>("[data-entry-open]")!, fold: screen.getByRole("button", { name: `Show details: ${LABEL}` }) };
  };
  const RUNNING = { status: "in_progress", leaseUntil: Date.now() + 3_600_000, startedAt: Date.now() - 60_000 } as Partial<CodingBoardTask>;

  it("takes one press on its icon or its words, and unfolds nothing", () => {
    const { opened, icon, fold } = line(RUNNING);
    fireEvent.click(icon);
    fireEvent.click(screen.getByRole("button", { name: LABEL }));
    expect(opened).toEqual(["a", "a"]);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    // One tab stop for one action: the words.
    expect(icon.tabIndex).toBe(-1);
  });

  it("keeps the icon in sight while the task runs or waits on you, and on the rest until pointed at or unfolded", () => {
    const hidden = (over: Partial<CodingBoardTask>) => {
      const { icon } = line(over);
      const out = icon.className.includes("opacity-0");
      cleanup();
      return out;
    };
    expect(hidden(RUNNING)).toBe(false);
    expect(hidden({ ...RUNNING, asks: [hold("question", "Which branch?")] })).toBe(false);
    expect(hidden({ status: "done" })).toBe(true);
    const { icon, fold } = line({ status: "done" });
    fireEvent.click(fold);
    expect(icon.className).not.toContain("opacity-0");
  });
});

describe("a task that waits on its pull request", () => {
  it.each(SIZES)("says so with an icon at size %s, and the conversation stands", (size) => {
    setConversationLook({ size, line: "icon" });
    const { container } = render(
      <TestProvider>
        <TaskCard task={task("p", { status: "waiting", pullRequests: [5661] })} coding nameOf={(id) => id} onOpen={() => {}} />
      </TestProvider>,
    );
    const mark = container.querySelector("[data-task-pill]")!;
    expect(mark.textContent).toBe("Waiting on PR");
    expect(mark.querySelector("svg")).not.toBeNull();
  });
});

describe("the sizes and the line's styles", () => {
  /** A coding task, a teammate's task and a message, at `look`: the size of each entry. */
  const sizesAt = (look: Partial<ConversationLook>) => {
    setConversationLook(look);
    const { container, unmount } = render(
      <TestProvider>
        <LineContext.Provider value={{ nameOf: (id) => id }}>
          <TaskCard task={task("a")} coding nameOf={(id) => id} onOpen={() => {}} />
          <TaskCard task={task("b", { harness: null, assignee: "writer" })} nameOf={(id) => id} onOpen={() => {}} />
          <MessageSentLine item={sent("s", "q1", { to: "writer", text: "Hold on.", messageId: "m1" }) as never} />
        </LineContext.Provider>
      </TestProvider>,
    );
    // The full-size card and the registry's own line aren't `WorkEntry`'s.
    const sizes = [...container.querySelectorAll("[data-entry=task], [data-line=sent]")].map((each) => each.getAttribute("data-entry-size") ?? "large");
    unmount();
    return sizes;
  };

  it("draw every entry at the chosen size, or each kind at its own", () => {
    expect(SIZES.map((size) => [size, sizesAt({ size })])).toEqual([
      ["line", ["line", "line", "line"]],
      ["small", ["small", "small", "small"]],
      ["large", ["large", "large", "large"]],
      ["kind", ["large", "small", "line"]],
    ]);
  });

  it("say how a line stands with an icon, in words alone, or at its end with the worker as a tag", () => {
    const { container } = render(<TaskCard task={task("a")} coding nameOf={(id) => id} onOpen={() => {}} />);
    const state = () => container.querySelector("[data-task-pill]")!;
    const at = (line: ConversationLook["line"]) => {
      act(() => setConversationLook({ line }));
      return { icon: state().querySelector("svg") !== null, says: state().textContent, tag: container.querySelector("[data-entry-who]")?.textContent };
    };
    expect(at("icon")).toEqual({ icon: true, says: "done", tag: undefined });
    expect(at("text")).toEqual({ icon: false, says: "done", tag: undefined });
    expect(at("end")).toEqual({ icon: true, says: "done", tag: "Cursor" });
  });

  it("are kept in this browser, and followed when another tab chooses", () => {
    const { container } = render(<TestProvider><ConversationSample /></TestProvider>);
    const size = () => container.querySelector("[data-entry=task]")!.getAttribute("data-entry-size");
    act(() => setConversationLook({ size: "small" }));
    expect(size()).toBe("small");
    const key = Object.keys(window.localStorage).find((name) => name.includes("conversationLook"))!;
    expect(JSON.parse(window.localStorage.getItem(key)!)).toMatchObject({ size: "small" });
    act(() => {
      window.localStorage.setItem(key, JSON.stringify({ size: "line", line: "a style of a later version" }));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
    expect(size()).toBe("line");
  });
});
