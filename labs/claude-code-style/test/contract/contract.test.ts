// @vitest-environment happy-dom
/**
 * The lab's contract: what the screen reads, through `src/app/`'s hooks
 * and calls, over the lab's own host (`host.mts`, in process, with only the
 * model scripted). A package change that alters what the hooks hand the
 * screen fails here. The Teammates lab runs the same scenarios on its own
 * adapter.
 *
 * A gap the lab will close is listed in `GAPS` with its issue: that
 * assertion runs as `it.fails`, so it stays green while the gap is there and
 * turns red the day the issue lands, and that PR removes the mark.
 */
import { renderHook } from "@testing-library/react";
import { createElement, useEffect, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { ClientFetch } from "@flow-state-dev/client";
import type { FileContent, MessageItem } from "@flow-state-dev/core/items";
import { conversationLines, type ItemLine } from "@flow-state-dev/react";
import { TASK_RESULT_DATA_TYPE, type TaskResultValue } from "@flow-state-dev/workforce/browser";
import { waitFor } from "../../../test-support/contract";
import { useApp, useTasks, useThread, type AppCalls, type CodingBoardTask, type ThreadView } from "../../src/app";
import { claudeCodeRenderers, textOf, WorkLines } from "../../src/components/lines";
import type { ModeId } from "../../src/modes";
import { closeApps, openTestApp, type Script, type TestApp } from "../app-host";

/** The lab on its own host, and what a scenario does to the server behind it. */
interface Target {
  lab: TestApp;
  /** A new session in `mode`, in a project you may work in. */
  open(mode: ModeId): Promise<string>;
  /** The next turn's model call fails. */
  failNextTurn(): void;
  /** The host stops answering; `restore` brings it back. */
  lose(): void;
  restore(): void;
  /** The next abort is answered 409 and goes no further, as when an answer resumed the turn first. */
  refuseNextAbort(): void;
  /** Lets the research the stop scenario holds finish. */
  releaseResearch(): void;
  /** The abort calls the screen posted, by URL. */
  aborts: string[];
  /** How many of the session's turns the server holds `in_progress` now, from its request rows. */
  turnsRunning(sessionId: string): Promise<number>;
  close(): Promise<void>;
}

/** The reason a failed turn's model call gives, which the thread should show. */
const FAILURE = "The model provider is down.";
/** The question a thread holds on. */
const QUESTION = "Which region matters, EU or US?";
const ASK = {
  midTurn: "Compare Acme and Globex for us.",
  long: "Write the long version of the notes.",
  failing: "Summarize the notes.",
  question: "Find where Vendor B hosts.",
  /** A turn that files two research tasks, then works on until it is stopped. */
  stopWithTasks: "Research both vendors, then draft the comparison.",
  /** A turn after a stopped one. */
  after: "Thanks, carry on later.",
  /** Lines sent while a turn runs: each one's turn works on until it is stopped. */
  beside: ["Meanwhile, add a risks section.", "Meanwhile, list the open questions."],
  /** A line sent as a turn ends. */
  next: "Add a risks section.",
  /** A line sent with a screenshot. */
  shot: "What does this screenshot show?",
};

/** What the main session says when its model was handed the line's image: only a turn that got it can say it. */
const SAW_IMAGE = "I see the screenshot.";

/** A tiny PNG, as the composer would upload it. */
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
/** A research task's goal carries this while the stop scenario holds it running. */
const HELD = "[held]";

/** The last user message of a step's messages: what this turn answers, not what an earlier one did. */
const lastUserLine = (said: string) => said.slice(said.lastIndexOf('"role":"user"'));

/** The workers' turns, by the worker a step is for. Only the model is scripted; every tool runs for real. */
function appScript(failing: { next: boolean }, held: Promise<void>): Record<string, Script> {
  let researched: () => void = () => {};
  const research = new Promise<void>((resolve) => (researched = resolve));
  const worker = (said: string) => /You are ([\w-]+)/.exec(said)?.[1];
  return {
      "agent-answer": async ({ said, step, signal }) => {
        const who = worker(said);
        if (who === "researcher") {
          researched();
          if (said.includes(HELD)) await Promise.race([held, waitFor(30_000, signal)]);
          return { text: "Acme: $40 per user, 24-hour support." };
        }
        if (who === "thread") {
          if (step === 0) return { call: { name: "askUser", args: { questions: [{ kind: "question", prompt: QUESTION }] } } };
          return { text: "Vendor B hosts in the EU." };
        }
        // desk.main
        if (failing.next) {
          failing.next = false;
          throw new Error(FAILURE);
        }
        // The line's image, as the model is handed it: a file part of its type.
        if (lastUserLine(said).includes(ASK.shot)) return { text: lastUserLine(said).includes("image/png") ? SAW_IMAGE : "I see no image." };
        if (lastUserLine(said).includes(ASK.stopWithTasks)) {
          if (step < 2) {
            const vendor = step === 0 ? "Acme" : "Globex";
            return { call: { name: "createTask", args: { assignee: "desk.researcher", title: `Research ${vendor}`, goal: `${HELD} Find ${vendor}'s price.` } } };
          }
          await waitFor(30_000, signal);
          if (signal?.aborted) throw new DOMException("The turn was stopped.", "AbortError");
          return { text: "The comparison, finished." };
        }
        if (lastUserLine(said).includes(ASK.long) || lastUserLine(said).includes("Meanwhile,")) {
          await waitFor(30_000, signal);
          // A stopped model call ends with no text, as a provider's cut stream does.
          if (signal?.aborted) throw new DOMException("The turn was stopped.", "AbortError");
          return { text: "The long version, finished." };
        }
        if (said.includes(ASK.midTurn) && step === 0) return { call: { name: "createTask", args: { assignee: "desk.researcher", title: "Research Acme", goal: "Find Acme's price and support hours." } } };
        if (said.includes(ASK.midTurn) && step === 1) {
          // The turn is still running when the task settles, so the main worker takes the result into it.
          // It runs on past the client's 1.5 s read of the running turn: in process there is no
          // socket, so `client.subscribe` reads on its timer, and a shorter turn could end unseen.
          await research;
          await waitFor(3_000);
          return { text: "Outline written. Acme's research is in: section 1 now has its price." };
        }
        return { text: "Noted." };
      },
      // Each session is titled after its turn; the title is not what these rows check.
      "auto-title:generate": () => ({ output: { title: "Vendor notes" } }),
      "coordinator-judgment": ({ step }) =>
        step === 0 ? { call: { name: "createTask", args: { assignee: "desk.thread", title: "Vendor B regions", goal: "Find where Vendor B hosts. Ask the user which region matters." } } } : { text: "I've started a thread for it." },
  };
}

async function realTarget(): Promise<Target> {
  const failing = { next: false };
  let releaseResearch: () => void = () => {};
  const held = new Promise<void>((resolve) => (releaseResearch = resolve));
  const aborts: string[] = [];
  const refuse = { next: false };
  // Every call goes to the host as it is; an abort is noted on the way. A refused one is the
  // abort route's 409 for a turn an answer resumed first (`already-resolved`): it never reaches the
  // host, so the turn runs on, and only the request record says so.
  const noting = (inner: ClientFetch): ClientFetch =>
    (async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (init?.method === "POST" && url.endsWith("/abort")) {
        aborts.push(url);
        if (refuse.next) {
          refuse.next = false;
          return new Response(JSON.stringify({ error: "Request was resumed before the stop reached it" }), { status: 409, headers: { "content-type": "application/json" } });
        }
      }
      return inner(input, init);
    }) as ClientFetch;
  const lab = await openTestApp({ scripts: appScript(failing, held), intercept: noting });
  return {
    lab,
    open: async (mode) => (await lab.calls.openSession(mode, lab.project!.id)).id,
    failNextTurn: () => (failing.next = true),
    lose: () => lab.pull(),
    restore: () => lab.restore(),
    releaseResearch: () => releaseResearch(),
    refuseNextAbort: () => (refuse.next = true),
    aborts,
    turnsRunning: async (sessionId) =>
      (await lab.client.sessions.requests(sessionId, { limit: 20 })).filter((r) => r.actionName === "respond" && r.status === "in_progress").length,
    close: async () => {
      releaseResearch();
      await closeApps();
    },
  };
}

/** Assertions the lab can't meet yet, with the issue that closes each. */
const GAPS: Record<string, string> = {};

const stops: (() => void)[] = [];
let target: Target | undefined;
afterEach(async () => {
  stops.splice(0).forEach((stop) => stop());
  await target?.close();
  target = undefined;
});

/** One watch, followed: its latest value, and a wait until a check holds for it. */
interface Followed<T> {
  latest(): T | undefined;
  until(check: (value: T) => boolean, ms?: number): Promise<T>;
}

/** A thread's line, as these scenarios read it: what it is, its turn, and what it says. */
type Entry = { kind: ItemLine["kind"] | "result"; id: string; requestId: string; line: ItemLine; text?: string; files?: FileContent[]; taskId?: string; status?: string; duringTurn?: boolean };

/** A thread as the screen draws it: the view, with its lines as the lab's registry draws them. */
type Shown = ThreadView & { entries: Entry[] };

/** The view's lines, as the thread draws them (`useLines`), each with what the scenarios read of it. */
function shownOf(view: ThreadView): Shown {
  const lines = conversationLines(view.items, view.turns, { renderers: claudeCodeRenderers });
  const entries = lines.map((line): Entry => {
    const base = { id: line.id, requestId: line.requestId, line };
    if (line.kind === "user" || line.kind === "assistant") {
      const files = line.item.content.filter((part): part is FileContent => part.type === "file");
      return { ...base, kind: line.kind, text: textOf(line.item as MessageItem), ...(files.length > 0 ? { files } : {}) };
    }
    if (line.kind === "data" && line.item.dataType === TASK_RESULT_DATA_TYPE) {
      const value = line.item.value as TaskResultValue;
      return { ...base, kind: "result", taskId: value.taskId, status: value.ending, duringTurn: lines.some((other) => other.kind === "user" && other.requestId === line.requestId) };
    }
    return { ...base, kind: line.kind };
  });
  return { ...view, entries };
}

/** What a screen watching session `sessionId` reads: its thread and its tasks, and the calls under the same provider. */
function watch(sessionId: string) {
  const thread = followed<Shown>();
  const tasks = followed<CodingBoardTask[]>();
  const drawn: Shown[] = [];
  const hook = renderHook(
    () => {
      const view = useThread(sessionId);
      const board = useTasks(sessionId).value;
      useEffect(() => {
        if (view === undefined) return;
        const shown = shownOf(view);
        drawn.push(shown);
        thread.tell(shown);
      }, [view]);
      useEffect(() => {
        if (board !== undefined) tasks.tell(board);
      }, [board]);
      return useApp();
    },
    { wrapper: ({ children }: { children: ReactNode }) => target!.lab.wrap(children) as never },
  );
  stops.push(hook.unmount);
  return { thread, tasks, drawn, calls: (): AppCalls => hook.result.current };
}

function followed<T>(): Followed<T> & { tell(value: T): void } {
  let last: T | undefined;
  const waiters = new Set<(value: T) => void>();
  return {
    tell: (value) => {
      last = value;
      for (const waiter of [...waiters]) waiter(value);
    },
    latest: () => last,
    until: (check, ms = 15_000) =>
      new Promise((resolve, reject) => {
        const waiter = (value: T) => {
          if (!check(value)) return;
          waiters.delete(waiter);
          clearTimeout(timer);
          resolve(value);
        };
        const timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error(`condition never held; last value: ${JSON.stringify(last)?.slice(0, 1500)}`));
        }, ms);
        waiters.add(waiter);
        if (last !== undefined) waiter(last);
      }),
  };
}

/** Reads `read` every 100 ms until `check` holds for it, or fails after `ms`. */
async function readUntil<T>(read: () => Promise<T>, check: (value: T) => boolean, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  let last = await read();
  while (!check(last)) {
    if (Date.now() > end) throw new Error(`condition never held; last read: ${JSON.stringify(last)}`);
    await waitFor(100);
    last = await read();
  }
  return last;
}

/** What a user line may carry: anything more is a state the screen could draw. */
const USER_LINE_KEYS = new Set(["kind", "id", "item", "requestId"]);

/**
 * A line of yours says only what you typed: it carries no field past its text, and the thread draws
 * nothing more for it, such as a mark that it waits.
 */
function expectPlainLine(view: Shown, text: string) {
  const line = view.entries.find((e) => e.kind === "user" && e.text === text)?.line;
  expect(line, `the line "${text}" is in the thread`).toBeDefined();
  expect(Object.keys(line!).filter((key) => !USER_LINE_KEYS.has(key))).toEqual([]);
  const drawn = renderToStaticMarkup(createElement(WorkLines, { lines: [line!] })).replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  expect(drawn).toBe(text);
}
describe("the lab's screen reads", () => {
  const make = realTarget;
  /** `it`, or `it.fails` when the lab has a gap named for `name`. */
  const check = (name: string, run: () => Promise<void>) => {
    const gap = GAPS[name];
    return gap === undefined ? it(name, run, 60_000) : it.fails(`${name} (gap: ${gap})`, run, 60_000);
  };

  describe("a result that lands mid-turn", () => {
    check("shows the result while the turn runs, then the turn's own text after it", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      const board = screen.tasks;
      await screen.calls().send(id, ASK.midTurn);
      // The result shows while the turn's working indicator is still on.
      const during = await view.until((v) => v.running && v.entries.some((e) => e.kind === "result" && e.duringTurn && e.status === "completed"));
      const result = during.entries.find((e) => e.kind === "result") as { id: string; taskId: string };
      // The same turn goes on to write about it.
      await view.until((v) => v.entries.slice(v.entries.findIndex((e) => e.id === result.id) + 1).some((e) => e.kind === "assistant"));
      await board.until((r) => r.some((t) => t.id === result.taskId && t.status === "completed"));
    });
  });

  describe("a line sent mid-turn", () => {
    check("starts its own turn at once, beside the running one, and nothing says it waits", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      // Every view the thread draws, not only the latest: a mark drawn for a moment counts.
      const drawn = screen.drawn;
      await screen.calls().send(id, ASK.long);
      await view.until((v) => v.running);
      for (const line of ASK.beside) await screen.calls().send(id, line);
      // Both lines are in the thread while it reads running.
      await view.until((v) => v.running && ASK.beside.every((line) => v.entries.some((e) => e.kind === "user" && e.text === line)));
      // On the server all three turns run at once: none waits to start.
      await readUntil(() => target!.turnsRunning(id), (count) => count === 3);
      // Then past the thread's next read of the turns, so it has drawn all three running.
      await waitFor(2_000);
      expect(view.latest()!.running).toBe(true);
      // No line was ever drawn with a mark, in any view.
      for (const v of drawn) for (const e of v.entries) if (e.kind === "user") expectPlainLine(v, e.text!);
      // Stopped, so the host can close. A Stop stops the turns the thread had read as running at the
      // press, and its request read can trail the sends, so Stop is pressed until none runs.
      for (let press = 0; press < 10 && view.latest()!.running; press++) {
        await screen.calls().interrupt(id);
        await waitFor(1_000);
      }
      await view.until((v) => !v.running, 20_000);
    });

    check("a line sent as a turn ends is answered too, and nothing says it waited", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await screen.calls().send(id, ASK.after);
      // The turn's text is in: it is ending.
      await view.until((v) => v.entries.some((e) => e.kind === "assistant"));
      await screen.calls().send(id, ASK.next);
      const answered = (v: Shown) => v.entries.slice(v.entries.findIndex((e) => e.kind === "user" && e.text === ASK.next) + 1).some((e) => e.kind === "assistant");
      const ended = await view.until((v) => !v.running && v.entries.some((e) => e.kind === "user" && e.text === ASK.next) && answered(v), 20_000);
      expectPlainLine(ended, ASK.after);
      expectPlainLine(ended, ASK.next);
    });
  });

  describe("a failed turn", () => {
    /** A turn whose model call failed, ended. */
    const failed = async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      target.failNextTurn();
      await screen.calls().send(id, ASK.failing);
      await view.until((v) => v.entries.some((e) => e.kind === "user"));
      await waitFor(1_500);
      return view.until((v) => !v.running);
    };
    check("stops running and shows no reply", async () => {
      const view = await failed();
      expect(view.entries.filter((e) => e.kind === "assistant")).toEqual([]);
    });
    check("shows why the turn failed", async () => {
      const view = await failed();
      expect(JSON.stringify(view.entries.filter((e) => e.kind !== "user"))).toContain(FAILURE);
    });
  });

  describe("a held question and its answer", () => {
    check("shows the thread waiting on its question, and the answer clears it", async () => {
      target = await make();
      const id = await target.open("threads");
      const screen = watch(id);
      const board = screen.tasks;
      await screen.calls().send(id, ASK.question);
      const held = await board.until((r) => r.some((t) => t.asks[0]?.ask.kind === "question"));
      const task = held.find((t) => t.asks[0]?.ask.kind === "question")!;
      expect(task.asks[0]!.ask.prompt).toBe(QUESTION);
      // The view says it waits on you, from the same ask: the time signal and the counts read this.
      expect(task.state).toBe("waiting");
      expect(["in_progress", "held"]).toContain(task.status);
      await screen.calls().sayInThread(id, task, "EU");
      await board.until((r) => r.some((t) => t.id === task.id && t.asks.length === 0 && t.status !== "held"));
    });
  });

  describe("a stop", () => {
    /** A session whose running turn was stopped, and how many replies it held then. */
    const stopped = async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await screen.calls().send(id, ASK.long);
      const running = await view.until((v) => v.running);
      const before = running.entries.filter((e) => e.kind === "assistant").length;
      await screen.calls().interrupt(id);
      await view.until((v) => !v.running);
      await waitFor(1_500);
      return { view: view.latest()!, before };
    };
    check("ends the running turn, and nothing more of it is written", async () => {
      const { view, before } = await stopped();
      expect(view.running).toBe(false);
      expect(view.entries.filter((e) => e.kind === "assistant").length).toBe(before);
    });
    check("shows that the turn was stopped, after its last entry, and says stopping until it ended", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await screen.calls().send(id, ASK.long);
      const running = await view.until((v) => v.running);
      const turn = running.requestId;
      const pressed = screen.calls().interrupt(id);
      await view.until((v) => v.stopping);
      await pressed;
      const ended = await view.until((v) => !v.running && !v.stopping && v.entries.some((e) => e.kind === "stopped"));
      const stopped = ended.entries.filter((e) => e.kind === "stopped");
      expect(stopped).toHaveLength(1);
      // After the stopped turn's own line, and last: nothing came after it.
      const at = ended.entries.indexOf(stopped[0]!);
      expect(ended.entries.findIndex((e) => e.kind === "user" && e.text === ASK.long)).toBeLessThan(at);
      expect(at).toBe(ended.entries.length - 1);
      // One abort, for the turn that ran; the line names that turn, from its record.
      expect(target.aborts).toEqual([expect.stringContaining(`/requests/${turn}/abort`)]);
      expect(stopped[0]!.requestId).toBe(turn);
      expect(ended.entries[at - 1]!.requestId).toBe(turn);
    });

    check("a stop the server refuses while the turn runs on clears stopping, says why, and draws no stopped line", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await screen.calls().send(id, ASK.long);
      await view.until((v) => v.running);
      target.refuseNextAbort();
      await expect(screen.calls().interrupt(id)).rejects.toThrow(/went on before the stop reached it\. Stop it again/);
      // The record still reads running: no stopped line, and Stop is offered again.
      await waitFor(300);
      const after = view.latest()!;
      expect(after.running).toBe(true);
      expect(after.stopping).toBe(false);
      expect(after.entries.some((e) => e.kind === "stopped")).toBe(false);
      // Pressed again, it stops.
      await screen.calls().interrupt(id);
      await view.until((v) => !v.running && v.entries.some((e) => e.kind === "stopped"));
    });

    check("counts the background work the stopped turn left running, from the session's runs", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      const board = screen.tasks;
      await screen.calls().send(id, ASK.stopWithTasks);
      await board.until((r) => r.filter((t) => t.status === "in_progress").length === 2);
      await view.until((v) => v.running);
      await screen.calls().interrupt(id);
      await view.until((v) => !v.running && v.entries.some((e) => e.kind === "stopped"));
      // The count is the work still running, whichever turn filed it: the board's running rows.
      // Stop stops the turn only: both tasks it filed still run, until their own end. The runs are read on the
      // session's notices, so a read can land between the two runs' starts and count one first.
      const counted = await view.until((v) => v.backgroundRunning === 2);
      expect(counted.backgroundRunning).toBe(2);
      target.releaseResearch();
      await view.until((v) => v.backgroundRunning === 0, 20_000);
    });

    check("keeps the stopped line after the stopped turn when a newer turn completes", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await screen.calls().send(id, ASK.long);
      const turn = (await view.until((v) => v.running)).requestId;
      await screen.calls().interrupt(id);
      await view.until((v) => !v.running && v.entries.some((e) => e.kind === "stopped"));
      await screen.calls().send(id, ASK.after);
      const later = await view.until((v) => !v.running && v.entries.at(-1)?.kind === "assistant" && v.entries.some((e) => e.kind === "user" && e.text === ASK.after));
      const stopped = later.entries.filter((e) => e.kind === "stopped");
      expect(stopped).toHaveLength(1);
      const at = later.entries.indexOf(stopped[0]!);
      expect(later.entries.findIndex((e) => e.kind === "user" && e.text === ASK.after)).toBeGreaterThan(at);
      expect(later.entries[at - 1]!.requestId).toBe(turn);
    });
  });

  describe("a line with files", () => {
    check("carries the file to the main session, draws it on your line, and reads its bytes back", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      const shot = await screen.calls().upload({ data: new Blob([PNG], { type: "image/png" }), mediaType: "image/png", filename: "bug.png" });
      expect(shot.data).toMatch(/^fsd-blob:/);
      await screen.calls().send(id, ASK.shot, [shot]);
      const sent = await view.until((v) => v.entries.some((e) => e.kind === "user" && e.text === ASK.shot), 30_000);
      const line = sent.entries.find((e) => e.kind === "user" && e.text === ASK.shot)!;
      // A reference on the line, never the bytes.
      expect(line.files).toEqual([{ type: "file", data: shot.data, mediaType: "image/png", filename: "bug.png" }]);
      expect(new Uint8Array(await (await screen.calls().readFile(line.files![0])).arrayBuffer())).toEqual(PNG);
      // The answer says the turn was handed the image.
      const answered = await view.until((v) => !v.running && v.entries.some((e) => e.kind === "assistant" && e.text === SAW_IMAGE), 30_000);
      expect(answered.entries.some((e) => e.kind === "assistant" && e.text === SAW_IMAGE)).toBe(true);
    });
  });

  describe("a lapsed connection", () => {
    check("says lapsed while the host is gone, and live once it is back", async () => {
      target = await make();
      const id = await target.open("session");
      const screen = watch(id);
      const view = screen.thread;
      await view.until((v) => v.connection === "live");
      target.lose();
      await view.until((v) => v.connection === "lapsed");
      target.restore();
      await view.until((v) => v.connection === "live", 40_000);
    });
  });
});
