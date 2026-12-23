/** The `office-plant` plugin's screens, built as the page builds them, over the real host: real tasks, real questions, real answers. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import * as flowStateClient from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { poseOf, shapesOf } from "../../../plugins/office-plant/ui/pose";
import { type Inbox, lookOf } from "../../../plugins/office-plant/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const { viewRef } = flowStateClient;
const SLUG = "office-plant";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const HEADLINE = "Which headline goes on the page?";
const NUMBERS = "Can I leave out last year's numbers?";
const DRAFT = "Who sees the draft first?";

/** A script for two teammates: one files the task a message names, the other finishes it, after putting `questions` to the user when it says LAUNCH. */
function team(questions: object[]): { resolver: ModelResolver; prompts: string[] } {
  const prompts: string[] = [];
  const play: NonNullable<GeneratorModel["generateStep"]> = async (options): Promise<GeneratorModelResult> => {
    const tools = (options.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const words = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    const all = words.join("\n");
    prompts.push(all);
    const roles = options.messages.map((m: { role?: string }) => m.role);
    const called = roles.lastIndexOf("tool") > roles.lastIndexOf("user");
    const file = (title: string, goal: string) => callTool("createTask", { title, goal, assignee: "teammates.writer" });
    if (called) return say("Done.");
    if (all.includes("PLEASE TIDY")) return file("Tidy the notes", "Tidy the notes");
    if (all.includes("PLEASE WONDER")) return callTool("askUser", { questions });
    if (all.includes("PLEASE START")) return file("Write the page", "LAUNCH the page");
    if (all.includes("LAUNCH") && prompts.filter((one) => one.includes("LAUNCH") && !one.includes("PLEASE START")).length === 1) return callTool("askUser", { questions });
    return say("Done.");
  };
  const model: GeneratorModel = { modelId: "scripted/office-plant", generate: play, generateStep: play };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), prompts };
}

const inboxOf = async (app: OpenedPlugin) => (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as Inbox;
const tell = async (app: OpenedPlugin, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
  await workforce.send(session.id, message);
};
const later = { timeout: 8_000 };
const done = (app: OpenedPlugin, count: number) => waitFor(async () => expect((await inboxOf(app)).tasks.filter((task) => task.status === "done")).toHaveLength(count), later);

const open = async (questions: object[] = [], script = team(questions)) => {
  const { resolver, prompts } = script;
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<object>(SLUG, "plant-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher, links: object = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <button type="button">
          <Launch />
        </button>
        <Sheet {...links} />
      </FlowProvider>,
    );
  return { app, prompts, show };
};
/** Every plant on the page, as counts: the row's, then the sheet's. */
const plants = (counted: "curled" | "leaves" | "flowers") => [...document.querySelectorAll<SVGElement>(".op-plant")].map((one) => one.dataset[counted]);
/** The stems as they are drawn, against how they are drawn under `questions` questions with `finished` tasks done. */
const stands = (questions: number, finished: number) => {
  const { stem } = shapesOf(poseOf(lookOf(Array.from({ length: questions }, () => ({ since: 0 })), finished, 0)));
  return waitFor(() => expect([...document.querySelectorAll(".op-stem")].map((one) => one.getAttribute("d"))).toEqual([stem, stem]), later);
};
const title = (name: string) => screen.findByRole("heading", { name }, later);
const answer = (prompt: string, text: string) => {
  const field = screen.getByLabelText(`Your answer to: ${prompt}`);
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
};

describe("office-plant screens", () => {
  it("droops under three real questions, opens a leaf for each answer, and the task goes on", { timeout: 40_000 }, async () => {
    const { app, prompts, show } = await open([HEADLINE, NUMBERS, DRAFT].map((prompt) => ({ kind: "question", prompt })));
    show();
    await title("Nothing finished yet");
    await tell(app, "PLEASE START");
    await title("3 questions wait on you");
    // Whichever of the two read it first, the row and the sheet never disagree.
    expect(plants("curled")).toEqual(["3", "3"]);
    await stands(3, 0);

    answer(HEADLINE, "The short one");
    await title("2 questions wait on you");
    // The row goes with it, at once.
    expect(plants("curled")).toEqual(["2", "2"]);
    await stands(2, 0);
    answer(NUMBERS, "Yes");
    await title("1 question waits on you");
    answer(DRAFT, "Me");
    await waitFor(() => expect(plants("curled")).toEqual(["0", "0"]), later);

    await done(app, 1);
    await title("You’re all caught up");
    await waitFor(() => expect([plants("leaves"), plants("flowers")]).toEqual([["4", "4"], ["1", "1"]]), later);
    await stands(0, 1);
    expect(prompts.some((one) => one.includes("The short one") && one.includes("Me"))).toBe(true);
  });

  it("grows with work finished anywhere, and is the same after a restart", { timeout: 40_000 }, async () => {
    const { resolver } = scriptedModel([callTool("createTask", { title: "Tidy the notes", goal: "Tidy the notes", assignee: "teammates.writer" })]);
    const { app, show } = await open([], { resolver, prompts: [] });
    await tell(app, "Have the notes tidied.");
    await done(app, 1);
    const again = await app.restart();
    show(again.fetcher);
    await title("You’re all caught up");
    expect(screen.getByText("Nothing waits on you. 1 task finished, today.")).toBeTruthy();
    await waitFor(() => expect(plants("leaves")).toEqual(["4", "4"]), later);
  });

  it("keeps the leaf curled and the words written when an answer isn't taken", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE START");
    const refuse = vi.fn(() => new Response(JSON.stringify({ error: "already_answered: Someone answered this first." }), { status: 409, headers: { "content-type": "application/json" } }));
    show((input, init) => (String(input).includes("updateTask") ? Promise.resolve(refuse()) : app.fetcher(input, init)));
    await title("1 question waits on you");
    answer(HEADLINE, "The short one");
    expect((await screen.findByRole("alert", {}, later)).textContent).toBe("That answer didn’t go through. Someone answered this first.");
    expect(refuse).toHaveBeenCalled();
    expect(plants("curled")).toEqual(["1", "1"]);
    expect((screen.getByLabelText(`Your answer to: ${HEADLINE}`) as HTMLTextAreaElement).value).toBe("The short one");
  });

  it("says that a No may cancel the task, and lets it go on after a Yes", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "approval", prompt: "Publish it?" }]);
    await tell(app, "PLEASE START");
    show();
    await title("1 question waits on you");
    // This approval stopped a run, and Teammates doesn't say what a No does there.
    expect(screen.getByText("A No may cancel the task.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await done(app, 1);
    await title("You’re all caught up");
  });

  it("cancels the task on a No, when Teammates says that is what it does", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "approval", prompt: "Publish it?" }]);
    await tell(app, "PLEASE START");
    show();
    await title("1 question waits on you");
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    await waitFor(async () => expect((await inboxOf(app)).tasks.map((task) => task.status)).toEqual(["cancelled"]), later);
    await title("Nothing finished yet");
  });

  it("answers a question a teammate stopped on in conversation", { timeout: 40_000 }, async () => {
    const { app, prompts, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE WONDER");
    show();
    await title("1 question waits on you");
    answer(HEADLINE, "The short one");
    await title("Nothing finished yet");
    await waitFor(() => expect(prompts.at(-1)).toContain("The short one"), later);
  });

  it("never moves what you are writing into another question", { timeout: 40_000 }, async () => {
    const { app, show } = await open([HEADLINE, NUMBERS].map((prompt) => ({ kind: "question", prompt })));
    await tell(app, "PLEASE START");
    const { unmount } = show();
    await title("2 questions wait on you");
    const field = screen.getByLabelText(`Your answer to: ${HEADLINE}`);
    field.focus();
    fireEvent.change(field, { target: { value: "Half an" } });
    // A reload closes the sheet; the words are still there.
    unmount();
    show();
    const again = (await screen.findByLabelText(`Your answer to: ${HEADLINE}`, {}, later)) as HTMLTextAreaElement;
    expect(again.value).toBe("Half an");
    again.focus();

    // Answered in another window.
    const hold = (await inboxOf(app)).items[0]!.holds.find((one) => one.ask.prompt === HEADLINE)!;
    const { flowId, sessionId, action, taskId } = hold.source;
    await app.client().flow(flowId!).send(action!, { id: taskId, answers: hold.id, message: "The long one" }, { sessionId: sessionId! });
    await title("1 question waits on you");
    expect(document.activeElement?.tagName).toBe("LI");
    expect((screen.getByLabelText(`Your answer to: ${NUMBERS}`) as HTMLTextAreaElement).value).toBe("");
  });

  it("doesn't call an answer refused when only the reply to it was lost", { timeout: 40_000 }, async () => {
    const { app, show } = await open([HEADLINE, NUMBERS].map((prompt) => ({ kind: "question", prompt })));
    await tell(app, "PLEASE START");
    let sent = false;
    show(async (input, init) => {
      const url = String(input);
      if (sent && url.includes("/requests/")) throw new Error("network down");
      if (url.includes("updateTask")) sent = true;
      return app.fetcher(input, init);
    });
    await title("2 questions wait on you");
    answer(HEADLINE, "The short one");
    // It was stored, so the next read takes the question away; nothing says it failed.
    await title("1 question waits on you");
    expect(screen.queryByText(/didn’t go through/)).toBeNull();
  });

  it.each([
    ["on a task", "PLEASE START"],
    ["in conversation", "PLEASE WONDER"],
  ])("says an answer %s wasn't confirmed, not refused, when it was stored and the reply was lost", { timeout: 40_000 }, async (_, message) => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, message);
    let answering = false;
    let cut = 0;
    show(async (input, init) => {
      const response = await app.fetcher(input, init);
      if (!answering || cut > 0 || init?.method !== "POST" || !/updateTask|\/answer$/.test(String(input))) return response;
      cut += 1;
      throw new TypeError("Failed to fetch");
    });
    await title("1 question waits on you");
    const said: string[] = [];
    const watching = new MutationObserver(() => said.push(document.querySelector(".op-card")?.textContent ?? ""));
    watching.observe(document.body, { childList: true, subtree: true, characterData: true });
    answering = true;
    answer(HEADLINE, "The short one");
    await waitFor(() => expect(screen.queryByLabelText(`Your answer to: ${HEADLINE}`)).toBeNull(), later);
    watching.disconnect();
    expect(cut).toBe(1);
    expect(said.join()).toContain("didn’t confirm your answer");
    expect(said.join()).not.toContain("didn’t go through");
  });

  it("gives up waiting for a reply that never comes, and keeps the words", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE WONDER");
    let held = 0;
    show((input, init) => {
      if (init?.method !== "POST" || !/\/answer$/.test(String(input))) return app.fetcher(input, init);
      held += 1;
      return new Promise(() => {});
    });
    await title("1 question waits on you");
    const wait = vi.spyOn(globalThis, "setTimeout");
    answer(HEADLINE, "The short one");
    await waitFor(() => expect(held).toBe(1), later);
    // Its own patience runs out, without the test sitting through it.
    const patience = wait.mock.calls.find(([, ms]) => ms === 30_000)![0] as () => void;
    wait.mockRestore();
    patience();
    expect((await screen.findByRole("alert", {}, later)).textContent).toContain("didn’t confirm your answer");
    const field = screen.getByLabelText(`Your answer to: ${HEADLINE}`) as HTMLTextAreaElement;
    expect([field.value, field.readOnly]).toEqual(["The short one", false]);
  });

  it("names the conversation for a question it can't answer, and links to it when Teammates can open one", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE START");
    // As Teammates marks one that needs more than words.
    const elsewhere: typeof app.fetcher = async (input, init) => {
      const response = await app.fetcher(input, init);
      if (!/\/inbox/.test(String(input))) return response;
      return new Response((await response.text()).replaceAll('"answerable":true', '"answerable":false'), { status: response.status, headers: response.headers });
    };
    const plain = show(elsewhere);
    await title("1 question waits on you");
    expect(await screen.findByText(/^This one needs more than words. Answer it in your conversation with \w/, {}, later)).toBeTruthy();
    expect([screen.queryByRole("textbox"), screen.queryByRole("button", { name: "Open conversation" })]).toEqual([null, null]);
    plain.unmount();

    const openTeammate = vi.fn();
    show(elsewhere, { openTeammate });
    fireEvent.click(await screen.findByRole("button", { name: "Open conversation" }, later));
    expect(openTeammate).toHaveBeenCalledWith("teammates.chief-of-staff");
  });

  it("reads the finished tasks every few seconds at most, however often it hears of a change", { timeout: 40_000 }, async () => {
    // This host pushes nothing, so the live read's own timer stands in for a busy team: a change heard every 50 ms.
    const createClient = (options: never) => {
      const client = flowStateClient.createClient(options);
      return { ...client, live: (topics: never, live: object) => client.live(topics, { ...live, pollIntervalMs: 50 } as never) };
    };
    provideHostLibraries({ "@flow-state-dev/client": { ...flowStateClient, createClient } });
    try {
      const { app } = await open();
      const Launch = await loadScreen(SLUG, "launch.tsx");
      let reads = 0;
      const fetcher: typeof app.fetcher = (input, init) => {
        if (/\/inbox/.test(String(input))) reads += 1;
        return app.fetcher(input, init);
      };
      const from = Date.now();
      render(
        <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
          <Launch />
        </FlowProvider>,
      );
      await waitFor(() => expect(plants("leaves")).toEqual(["3"]), later);
      await tell(app, "PLEASE TIDY");
      await waitFor(() => expect(plants("leaves")).toEqual(["4"]), later);
      expect(reads).toBeGreaterThan(1);
      expect(reads).toBeLessThanOrEqual(1 + Math.floor((Date.now() - from) / 5_000));
    } finally {
      provideHostLibraries({ "@flow-state-dev/client": flowStateClient });
    }
  });

  it("shows a labelled sample that droops, stands up answer by answer, and ends in one press", { timeout: 20_000 }, async () => {
    const { app, show } = await open();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Try it with three questions" }, later));
    expect(screen.getByText("Sample.")).toBeTruthy();
    for (const [left, say] of [["3", "The short one"], ["2", "Yes, leave them out"], ["1", "Send it to me"]] as const) {
      await waitFor(() => expect(plants("curled")).toEqual(["0", left]));
      fireEvent.click(screen.getByRole("button", { name: say }));
    }
    await title("You’re all caught up");
    fireEvent.click(screen.getByRole("button", { name: "End the sample" }));
    expect(document.activeElement).toBe(await title("Nothing finished yet"));
    expect(await inboxOf(app)).toEqual({ items: [], tasks: [] });
  });

  it("ends the sample when a real question comes", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Try it with three questions" }, later));
    await tell(app, "PLEASE START");
    await screen.findByText(HEADLINE, {}, later);
    expect(screen.queryByText("Sample.")).toBeNull();
  });

  it("lists what was finished and what failed, opens a task, and copies the day as it stands", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE START");
    await waitFor(async () => expect((await inboxOf(app)).items).toHaveLength(1), later);
    await tell(app, "PLEASE TIDY");
    await done(app, 1);
    // As Teammates reads once a task of the same board has failed.
    const withFailure: typeof app.fetcher = async (input, init) => {
      const response = await app.fetcher(input, init);
      if (!/\/inbox/.test(String(input))) return response;
      const body = await response.json();
      const tasks: Inbox["tasks"][number][] = body.output.tasks;
      const one = tasks.find((task) => task.status === "done")!;
      tasks.push({ ...one, id: "broken", title: "Check the links", status: "failed", error: "No network\n  at fetch" }, { ...one, id: "going", title: "Draw the chart", status: "running", completedAt: null });
      return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
    };
    const openTask = vi.fn();
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    try {
      show(withFailure, { openTask });
      await title("1 question waits on you");
      const failed = within(await screen.findByRole("region", { name: "Failed" }, later));
      expect(failed.getByText("No network")).toBeTruthy();
      const finished = within(screen.getByRole("region", { name: "Finished" }));
      await finished.findByText("Writer", {}, later);
      fireEvent.click(finished.getByRole("button", { name: "Tidy the notes" }));
      const task = (await inboxOf(app)).tasks.find((one) => one.title === "Tidy the notes")!;
      expect(openTask).toHaveBeenCalledWith({ sessionId: task.ownerSessionId, taskId: task.id });

      fireEvent.click(finished.getByRole("button", { name: "Copy update" }));
      await finished.findByText("Copied");
      expect(copied).toHaveBeenCalledWith(`**Finished, today**\n- Tidy the notes (Writer)\n\n**Failed, last 7 days**\n- Check the links (Writer): No network\n\n**In progress**\n- Draw the chart (Writer)\n\n**Waiting on me**\n- ${HEADLINE} (Writer)`);

      fireEvent.click(finished.getByRole("button", { name: "Yesterday" }));
      expect(finished.getByText("Nothing finished yesterday.")).toBeTruthy();

      copied.mockRejectedValueOnce(new Error("denied"));
      fireEvent.click(finished.getByRole("button", { name: /Cop/ }));
      expect((await finished.findByRole("alert")).textContent).toContain("didn’t allow copying");
    } finally {
      copied.mockRestore();
    }
  });

  it("answers from the page in the main area too", { timeout: 40_000 }, async () => {
    const { app } = await open([{ kind: "question", prompt: HEADLINE }]);
    const Page = await loadScreen<object>(SLUG, "main-page.tsx");
    await tell(app, "PLEASE START");
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page />
      </FlowProvider>,
    );
    await title("1 question waits on you");
    answer(HEADLINE, "The short one");
    await done(app, 1);
    await title("You’re all caught up");
    expect(await screen.findByText("Write the page", {}, later)).toBeTruthy();
  });

  it("draws only the pot until it has read, and says when it can't", { timeout: 20_000 }, async () => {
    const { show } = await open();
    show(() => Promise.resolve(new Response("{}", { status: 503 })));
    expect(await screen.findByRole("alert", {}, later)).toBeTruthy();
    expect(screen.getByText("May be out of date")).toBeTruthy();
    expect(document.querySelectorAll(".op-pot")).toHaveLength(1);
    expect(document.querySelectorAll(".op-stem")).toHaveLength(0);
  });

  it("ties the reason to the row's button", { timeout: 20_000 }, async () => {
    const { show } = await open();
    show();
    await title("Nothing finished yet");
    const button = document.querySelector(".op-launch")!.closest("button")!;
    await waitFor(() => expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe("Nothing finished yet. Questions from your team, failed tasks and finished work are listed here. The plant droops while questions wait on you."));
    fireEvent.pointerEnter(button);
    expect((await screen.findByRole("tooltip")).textContent).toContain("The plant droops");
    fireEvent.pointerLeave(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
