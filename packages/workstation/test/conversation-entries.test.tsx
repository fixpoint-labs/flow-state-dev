// @vitest-environment happy-dom
/**
 * Tasks and messages as a conversation draws them at each size this viewer
 * can choose, and how a task and its result are one entry. A result right
 * under its own task said the same thing twice, so the task's entry says how
 * it ended and opens to the result, and a line of its own stands only where
 * something came in between, over the answer about it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { Conversation, foldedResults } from "../src/components/Conversation";
import { ConversationSample } from "../src/components/ConversationSample";
import { MessageSentLine } from "../src/components/lines";
import type { Popup } from "../src/components/Popups";
import { TaskCard } from "../src/components/TaskCard";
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
    [...foldedResults(linesOf(items), board, (line) => divided !== undefined && line.id.includes(divided))].map((id) => id.replace(/^.*r-/, ""));

  it("folds a result with nothing between it and its task", () => {
    expect(folded([file("a"), end("a"), reply("m", "It is in.")])).toEqual(["a"]);
  });

  it("folds each of several started together, the messages, the starting calls and the thinking between them counting as nothing", () => {
    const between = [thought("t", "q0"), call("c", "q0", "createTask"), file("b"), call("d", "q0", "tell"), sent("s", "q0", { to: "writer", text: "Hold on.", messageId: "m1" }), received("w", "q1", { id: "m2", from: "writer", text: "Fine.", inReplyTo: "m1" })];
    expect(folded([file("a"), ...between, end("b"), end("a")])).toEqual(["b", "a"]);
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

/** The conversation with `items` as its lines, over a board of `tasks`. */
function conversationWith(items: object[], tasks: CodingBoardTask[]) {
  const onOpen = vi.fn<(popup: Popup) => void>();
  const { Follower } = standInFollower("s1", { lines: linesOf(items), running: false, stopping: false, backgroundRunning: 0 });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({ board: { s1: tasks } }).client}>
      <Follower />
      <Conversation worker={rosterEntry({ id: "chief", name: "Lead" })} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} onFire={async () => {}} onOpen={onOpen} />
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
    fireEvent.click(within(drawn).getByRole("button", { name: `Show details: ${LABEL}` }));
    await waitFor(() => expect(drawn.textContent).toContain("All of a is in."), POPUP_READ);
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
    const { container } = render(<ConversationSample />);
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
