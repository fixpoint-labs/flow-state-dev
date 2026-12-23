/** The `office-plant` plugin's screens, built as the page builds them, over the real host: real tasks, real questions, real answers. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Inbox } from "../../../plugins/office-plant/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";

const SLUG = "office-plant";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const HEADLINE = "Which headline goes on the page?";
const NUMBERS = "Can I leave out last year's numbers?";
const DRAFT = "Who sees the draft first?";

/** Chief of Staff files what the message says; Writer finishes a plain task at once, and stops on "LAUNCH" to put questions first. */
function team(questions: object[]): { resolver: ModelResolver; prompts: string[] } {
  const prompts: string[] = [];
  const play: NonNullable<GeneratorModel["generateStep"]> = async (options): Promise<GeneratorModelResult> => {
    const tools = (options.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const words = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    const all = words.join("\n");
    prompts.push(all);
    const called = options.messages.some((m: { role?: string }) => m.role === "tool");
    const file = (title: string, goal: string) => callTool("createTask", { title, goal, assignee: "teammates.writer" });
    if (called) return say("Done.");
    if (all.includes("PLEASE TIDY")) return file("Tidy the notes", "Tidy the notes");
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

const open = async (questions: object[] = []) => {
  const { resolver, prompts } = team(questions);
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
    await title("A sprout, for now");
    await tell(app, "PLEASE START");
    await title("3 questions wait on you");
    await waitFor(() => expect(plants("curled")).toEqual(["3", "3"]), later);

    answer(HEADLINE, "The short one");
    await title("2 questions wait on you");
    // The row reads for itself, and agrees.
    await waitFor(() => expect(plants("curled")).toEqual(["2", "2"]), later);
    answer(NUMBERS, "Yes");
    await title("A question waits on you");
    answer(DRAFT, "Me");
    await waitFor(() => expect(plants("curled")).toEqual(["0", "0"]), later);

    await done(app, 1);
    await title("Standing tall");
    await waitFor(() => expect([plants("leaves"), plants("flowers")]).toEqual([["4", "4"], ["1", "1"]]), later);
    expect(prompts.some((one) => one.includes("The short one") && one.includes("Me"))).toBe(true);
  });

  it("grows with work finished anywhere, and is the same after a restart", { timeout: 40_000 }, async () => {
    const { app, show } = await open();
    await tell(app, "PLEASE TIDY");
    await done(app, 1);
    const again = await app.restart();
    show(again.fetcher);
    await title("Standing tall");
    expect(screen.getByText("Nothing waits on you. It has grown on 1 finished task, today.")).toBeTruthy();
    await waitFor(() => expect(plants("leaves")).toEqual(["4", "4"]), later);
  });

  it("keeps the leaf curled and the words written when an answer isn't taken", { timeout: 40_000 }, async () => {
    const { app, show } = await open([{ kind: "question", prompt: HEADLINE }]);
    await tell(app, "PLEASE START");
    const refuse = vi.fn(() => new Response(JSON.stringify({ error: "already_answered: Someone answered this first." }), { status: 409, headers: { "content-type": "application/json" } }));
    show((input, init) => (String(input).includes("updateTask") ? Promise.resolve(refuse()) : app.fetcher(input, init)));
    await title("A question waits on you");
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
    await title("A question waits on you");
    // This approval stopped a run, and Teammates doesn't say what a No does there.
    expect(screen.getByText("A No may cancel the task.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await done(app, 1);
    await title("Standing tall");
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
    await title("Standing tall");
    fireEvent.click(screen.getByRole("button", { name: "End the sample" }));
    await title("A sprout, for now");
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
    await title("A sprout, for now");
    const button = document.querySelector(".op-launch")!.closest("button")!;
    await waitFor(() => expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe("A sprout, for now. It grows a leaf when your team finishes its first task."));
    fireEvent.pointerEnter(button);
    expect((await screen.findByRole("tooltip")).textContent).toContain("It grows a leaf");
    fireEvent.pointerLeave(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
