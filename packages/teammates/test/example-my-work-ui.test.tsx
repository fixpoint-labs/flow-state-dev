/** The `my-work` example plugin's screens, built as the page builds them, over the real host. How it looks and what flies are tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { LEAD, type Waiting } from "../../../plugins/my-work/ui/rules";
import { callTool, closePlugins, loadScreen, type ModelCall, openPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "my-work";
const RESEARCHER = "teammates.researcher";
const WRITER = "teammates.writer";
/** The name of the teammate who hands out work, as its own file gives it. */
const CHIEF = /^name: (.+)$/m.exec(readFileSync(new URL(`../workforce/teams/teammates/workers/${LEAD.slice(LEAD.indexOf(".") + 1)}/WORKER.md`, import.meta.url), "utf8"))![1]!;
const later = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
// Most of these are about the drawing. The office itself opens on the list of work.
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("my-work.view", "floor");
});
afterEach(async () => {
  cleanup();
  await closePlugins();
});

type Turn = { last: string; steps: number; all: string };
/** A model that answers by what it was told, since a team's turns run side by side. */
function teamModel(reply: (turn: Turn) => Promise<GeneratorModelResult> | GeneratorModelResult): ModelResolver {
  const text = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content));
  const step: NonNullable<GeneratorModel["generateStep"]> = async ({ messages, tools }) => {
    if ((tools ?? []).length === 0) return say('{"items":[]}');
    const said = messages as readonly { role: string; content?: unknown }[];
    const from = said.map((message) => message.role).lastIndexOf("user");
    return reply({ last: text(said[from]?.content), steps: said.length - from - 1, all: said.map((message) => text(message.content)).join("\n") });
  };
  const model: GeneratorModel = { modelId: "scripted/office", generate: step, generateStep: step };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}
/** A promise to hold a teammate at work until the test lets it finish. */
function gate() {
  let open!: () => void;
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { passed, open };
}
const hand = (tasks: readonly [assignee: string, title: string, goal: string][]): GeneratorModelResult =>
  ({ finishReason: "tool-calls", toolCalls: tasks.map(([assignee, title, goal], i) => ({ toolCallId: `call-${i}`, toolName: "createTask", args: { assignee, title, goal } })) }) as GeneratorModelResult;

const open = async (model?: ModelResolver) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model }), loadScreen(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher, links: Record<string, unknown> = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...links} />
      </FlowProvider>,
    );
  return { app, show };
};
/** A desk by what it says. By label: the drawing has no size here, so its buttons count as hidden. */
const desk = (says: RegExp) => screen.findByLabelText(says, {}, later);
/** A paragraph by its words, whatever is bold in it. */
const words = (text: string) => (_: string, node: Element | null) => node?.tagName === "P" && node.textContent === text;
const request = async (text: string) => {
  fireEvent.change(await screen.findByLabelText(/^Hand the team something big/), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Hand it over" }));
};

describe("my-work screens", () => {
  it("comes alive desk by desk from one big request, goes quiet, and opens the answer", async () => {
    const facts = gate();
    const post = gate();
    const { app, show } = await open(
      teamModel(async ({ last, steps, all }) => {
        if (last.includes("Find what rivals charge")) return await facts.passed, say("Rivals charge **$20**.");
        if (last.includes("Write the post")) return await post.passed, say("Meet the launch.");
        if (last.includes("Launch week") && steps === 0) return hand([[RESEARCHER, "Size up rivals", "Find what rivals charge"], [WRITER, "Draft the post", "Write the post"]]);
        return say(all.includes("Meet the launch") || steps > 4 ? "Launch week is ready." : "I handed it out.");
      }),
    );
    show();
    await desk(/^Researcher\. Free/);
    expect(screen.getByRole("heading", { name: "All quiet" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Try this one:.*Researcher.*Writer/ }));
    expect(screen.getByLabelText<HTMLInputElement>(/^Hand the team something big/).value).toMatch(/^Write a short welcome note/);
    expect(screen.getByText("Nothing needs you")).toBeTruthy();

    await request("Launch week");
    await desk(/^Researcher\. At work: Size up rivals/);
    await desk(/^Writer\. At work: Draft the post/);
    await desk(new RegExp(`^${CHIEF}\\. Waiting for 2 others`));
    expect(screen.getByRole("heading", { name: "2 at work" })).toBeTruthy();
    // Nobody lights up who has nothing to do.
    expect(screen.getByLabelText(/^Plugin Builder\. Free/)).toBeTruthy();
    expect(await screen.findByText("1 under way", {}, later)).toBeTruthy();

    facts.open();
    await desk(/^Researcher\. Just finished/);
    expect(screen.getByLabelText(/^Writer\. At work/)).toBeTruthy();
    post.open();
    await desk(/^Writer\. Just finished/);
    // It opens by itself, on the desk the request went to.
    const chief = await screen.findByRole("region", { name: `${CHIEF}'s desk` }, later);
    expect(await within(chief).findByText("Here’s your answer", {}, later)).toBeTruthy();
    expect(await within(chief).findByText(words("Launch week is ready."), {}, later)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your answer is ready" })).toBeTruthy();
    // It is still that answer in the full window, and back.
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    expect(await screen.findByText("Here’s your answer", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Exit full window" }));
    expect(await screen.findByText("Here’s your answer", {}, later)).toBeTruthy();

    // What a desk finished can be read there.
    fireEvent.click(screen.getByLabelText(/^Researcher\. Just finished/));
    const researcher = screen.getByRole("region", { name: "Researcher's desk" });
    fireEvent.click(within(researcher).getByRole("button", { name: "Read the result of Size up rivals" }));
    expect(await within(researcher).findByText(words("Rivals charge $20."), {}, later)).toBeTruthy();

    // The office keeps nothing, so a restart has nothing to lose, and nobody else sees it.
    cleanup();
    const again = await app.restart();
    show(again.fetcher);
    fireEvent.click(await desk(/^Researcher\. (Just finished|Free)/));
    expect(await screen.findByRole("button", { name: "Read the result of Size up rivals" })).toBeTruthy();
  }, 40_000);

  it("takes an answer at the desk that asked, and the work goes on", async () => {
    const { show } = await open(
      teamModel(({ last, steps, all }) => {
        if (all.includes("Pick a color") && all.includes("Teal, please")) return say("Painted it teal.");
        if (last.includes("Pick a color")) return steps === 0 ? callTool("askUser", { questions: [{ kind: "question", prompt: "Green or blue?" }] }) : say("Waiting for you.");
        if (last.includes("Paint it") && steps === 0) return hand([[WRITER, "Paint the banner", "Pick a color"]]);
        return say("On it.");
      }),
    );
    show();
    await request("Paint it");
    fireEvent.click(await desk(/^Writer\. Has a question/));
    expect(screen.getByRole("heading", { name: /^Writer needs you/ })).toBeTruthy();
    expect(await screen.findByText("1 thing needs you", {}, later)).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Green or blue?"), { target: { value: "Teal, please" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    await desk(/^Writer\. Just finished/);
    fireEvent.click(await screen.findByRole("button", { name: "Read the result of Paint the banner" }));
    expect(await screen.findByText("Painted it teal.", {}, later)).toBeTruthy();
  }, 40_000);

  it("says before you press that a No cancels the task, and it does", async () => {
    const { show } = await open(
      teamModel(({ last, steps }) =>
        last.includes("Publish") && steps === 0
          ? callTool("createTask", { assignee: WRITER, title: "Publish the post", goal: "Send it out", askUser: [{ kind: "approval", prompt: "Publish it today?" }] })
          : say("On it."),
      ),
    );
    show();
    await request("Publish");
    // Asked when it was filed, so it is on the desk that filed it. The writer hasn't started.
    fireEvent.click(await desk(new RegExp(`^${CHIEF}\\. Needs your OK`)));
    await desk(/^Writer\. Task on hold/);
    fireEvent.click(await screen.findByRole("button", { name: "No, cancel the task" }));
    fireEvent.click(await desk(/^Writer\. Free/));
    expect(await screen.findByText(/^Cancelled /)).toBeTruthy();
  }, 40_000);

  it("takes a Yes to something a teammate stopped to ask, and the work goes on", async () => {
    const { show } = await open(
      teamModel(({ last, steps }) => {
        if (last.includes("Send it out")) return steps === 0 ? callTool("askUser", { questions: [{ kind: "approval", prompt: "Publish it today?" }] }) : say("Published.");
        if (last.includes("Publish") && steps === 0) return hand([[WRITER, "Publish the post", "Send it out"]]);
        return say("On it.");
      }),
    );
    show();
    await request("Publish");
    fireEvent.click(await desk(/^Writer\. Needs your OK/));
    expect(await screen.findByText("A No usually cancels the task.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, go ahead" }));
    await desk(/^Writer\. Just finished/);
  }, 40_000);

  it("shows a failed task as stuck, says why, and hands it back in one press", async () => {
    const heard: string[] = [];
    const { show } = await open(
      teamModel(({ last, steps }) => {
        heard.push(last);
        if (last.includes("Open the sheet")) throw new Error("The sheet is locked.");
        if (last.includes("Count") && steps === 0 && !last.includes("failed")) return hand([[WRITER, "Count sign-ups", "Open the sheet"]]);
        return say("Noted.");
      }),
    );
    show();
    await request("Count");
    // It is tried twice before it counts as failed.
    fireEvent.click(await screen.findByLabelText(/^Writer\. Last task failed/, {}, { timeout: 20_000 }));
    const panel = screen.getByRole("region", { name: "Writer's desk" });
    expect(within(panel).getByText("The sheet is locked.")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: `Ask ${CHIEF} to sort it out` }));
    expect(await within(panel).findByText(`You asked ${CHIEF} to sort it out.`, {}, later)).toBeTruthy();
    await waitFor(() => expect(heard.some((last) => /Task \S+ failed\. Work out why/.test(last))).toBe(true), later);
  }, 60_000);

  it("says so when the teammate who hands out work can't answer", async () => {
    const { show } = await open(
      teamModel(() => {
        throw new Error("No key");
      }),
    );
    show();
    await request("Launch week");
    expect(await screen.findByText(new RegExp(`^${CHIEF} couldn’t answer\\.`), {}, later)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /answer is ready/ })).toBeNull();
  }, 20_000);

  it("follows the newest of two requests with the same words, and shows its answer and not the other's", async () => {
    const [first, second] = [gate(), gate()];
    let told = 0;
    const { show } = await open(
      teamModel(async ({ last }) => {
        if (!last.includes("Same words")) return say("Noted.");
        told += 1;
        if (told === 1) return await first.passed, say("The first answer.");
        return await second.passed, say("The second answer.");
      }),
    );
    show();
    await request("Same words");
    await waitFor(() => expect(told).toBe(1), later);
    await request("Same words");
    await waitFor(() => expect(told).toBe(2), later);
    second.open();
    // It is through, and the first one writes later than it.
    await new Promise((soon) => setTimeout(soon, 1_000));
    expect(screen.queryByRole("heading", { name: /answer is ready/ })).toBeNull();
    first.open();
    expect(await screen.findByRole("heading", { name: "Your answer is ready" }, later)).toBeTruthy();
    expect(await screen.findByText("The second answer.", {}, later)).toBeTruthy();
    expect(screen.queryByText("The first answer.")).toBeNull();
  }, 30_000);

  it("keeps following a request that stops to ask you something, and opens its answer", async () => {
    const { show } = await open(
      teamModel(({ last, steps }) => (last.includes("Launch week") && steps === 0 ? callTool("askUser", { questions: [{ kind: "approval", prompt: "Launch on Friday?" }] }) : say("**Friday** it is, says [the plan](https://example.com/plan)."))),
    );
    show();
    await request("Launch week");
    fireEvent.click(await desk(new RegExp(`^${CHIEF}\\. Needs your OK`)));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, go ahead" }));
    expect(await screen.findByRole("heading", { name: "Your answer is ready" }, later)).toBeTruthy();
    expect(await screen.findByText(words("Friday it is, says the plan."), {}, later)).toBeTruthy();
    expect(screen.queryByText(/couldn’t answer/)).toBeNull();
  }, 30_000);

  it("stops asking after a request once the office closes, and leaves the request running", async () => {
    const held = gate();
    let through = false;
    const { app, show } = await open(teamModel(async () => (await held.passed, (through = true), say("Noted."))));
    let asked = 0;
    const page = show((input, init) => {
      if (/\/requests\/[^/]+\/status/.test(String(input))) asked += 1;
      return app.fetcher(input, init);
    });
    await request("Launch week");
    await waitFor(() => expect(asked).toBeGreaterThan(1), later);
    page.unmount();
    const before = asked;
    await new Promise((soon) => setTimeout(soon, 1_600));
    expect(asked - before).toBeLessThanOrEqual(1);
    held.open();
    await waitFor(() => expect(through).toBe(true), later);
  }, 20_000);

  it("hands a request over once when the full window opens while it is on its way", async () => {
    const { resolver, calls } = scriptedModel([say("Noted.")]);
    const { app, show } = await open(resolver);
    const slow = gate();
    let sends = 0;
    show(async (input, init) => {
      if (init?.method === "POST" && String(init.body).includes("Launch week")) {
        sends += 1;
        await slow.passed;
      }
      return app.fetcher(input, init);
    });
    await request("Launch week");
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Handing it over" });
    expect(button.disabled).toBe(true);
    slow.open();
    const field = screen.getByLabelText<HTMLInputElement>(/^Hand the team something big/);
    await waitFor(() => expect(field.value).toBe(""), later);
    expect(await screen.findByRole("heading", { name: "Your answer is ready" }, later)).toBeTruthy();
    expect(sends).toBe(1);
    const toldOf = (call: ModelCall) => call.prompt.includes("Launch week");
    expect(calls.filter(toldOf)).toHaveLength(1);
  }, 20_000);

  it("sends a request made while the last one is still on its way, after it", async () => {
    const { app, show } = await open(teamModel(() => say("Noted.")));
    const slow = gate();
    const sent: string[] = [];
    show(async (input, init) => {
      const which = init?.method === "POST" ? /First one|Second one/.exec(String(init.body))?.[0] : undefined;
      if (which === "First one") await slow.passed;
      if (which !== undefined) sent.push(which);
      return app.fetcher(input, init);
    });
    await request("First one");
    await request("Second one");
    expect(screen.getByLabelText<HTMLInputElement>(/^Hand the team something big/).value).toBe("");
    slow.open();
    await waitFor(() => expect(sent).toEqual(["First one", "Second one"]), later);
  }, 20_000);

  it("plays a labelled sample with an invented team, and one press brings yours back", async () => {
    const { show } = await open();
    show();
    await desk(/^Researcher\. Free/);
    fireEvent.click(screen.getByRole("button", { name: "Watch a sample" }));
    expect(screen.getByText("Sample.")).toBeTruthy();
    await desk(/^Milo\. At work: Size up three rivals/);
    // Yours is out of sight, and nothing here can be sent.
    expect(screen.queryByLabelText(/^Researcher\./)).toBeNull();
    expect(screen.queryByRole("button", { name: "Hand it over" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    await desk(/^Researcher\. Free/);
    expect(screen.queryByLabelText(/^Milo\./)).toBeNull();
    expect(screen.getByRole("heading", { name: "All quiet" })).toBeTruthy();
  }, 20_000);

  it("shows in the sample what the list is for: a question to answer, finished work and work under way", async () => {
    const { app, show } = await open();
    const posted: string[] = [];
    show(async (input, init) => {
      if (init?.method === "POST") posted.push(String(init.body));
      return app.fetcher(input, init);
    });
    await desk(/^Researcher\. Free/);
    fireEvent.click(screen.getByRole("button", { name: "Work" }));
    fireEvent.click(await screen.findByRole("button", { name: "Watch a sample" }));
    expect(screen.getByRole("heading", { name: "1 needs you, 1 ready for you, 1 under way" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Green or blue for the banner?"), { target: { value: "Purple stripes" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    // What you answered is what the work goes on with.
    expect(await screen.findByText(/the way you said: “Purple stripes”/, {}, later)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2 ready for you" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
    // Marked done here, and forgotten with the sample.
    fireEvent.click(screen.getByRole("button", { name: "Mark all done" }));
    expect(screen.getByRole("region", { name: "Earlier" })).toBeTruthy();
    expect(posted.join()).not.toContain("Purple stripes");
    expect(localStorage.getItem("my-work.read")).toBeNull();
    // The drawing plays on its own tab.
    fireEvent.click(screen.getByRole("button", { name: "Office" }));
    await desk(/^Milo\. At work: Size up three rivals/);
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(await screen.findByText(/^Nothing is open\./)).toBeTruthy();
  }, 20_000);

  it("opens a conversation where Teammates offers it, and does without where it doesn't", async () => {
    const { app, show } = await open();
    show();
    fireEvent.click(await desk(/^Writer\. Free/));
    expect(screen.queryByRole("button", { name: "Open conversation" })).toBeNull();
    expect(screen.getByLabelText("Message Writer")).toBeTruthy();
    cleanup();
    const openTeammate = vi.fn();
    show(app.fetcher, { openTeammate });
    fireEvent.click(await desk(/^Writer\. Free/));
    fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
    expect(openTeammate).toHaveBeenCalledWith(WRITER);
  }, 20_000);

  it("keeps the request when it couldn't be handed over, and says so", async () => {
    const { app, show } = await open();
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    await desk(/^Researcher\. Free/);
    down = true;
    await request("Launch week");
    expect(await screen.findByText(new RegExp(`^${CHIEF} didn’t get that`), {}, later)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^Hand the team something big/).value).toBe("Launch week");
    // A reload keeps it too.
    cleanup();
    show();
    expect((await screen.findByLabelText<HTMLInputElement>(/^Hand the team something big/)).value).toBe("Launch week");
  }, 20_000);

  it("says when the office can't be read, with a way to try again", async () => {
    const { app, show } = await open();
    let down = true;
    show((input, init) => (down ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    expect(await screen.findByText("Your work didn't load.", {}, later)).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await desk(/^Researcher\. Free/);
  }, 20_000);

  describe("the list of work", () => {
    beforeEach(() => localStorage.removeItem("my-work.view"));
    const section = (name: string) => screen.findByRole("region", { name }, { timeout: 15_000 });

    it("follows a request from its pieces to its answer, until you are done with it", async () => {
      const facts = gate();
      const { show } = await open(
        teamModel(async ({ last, steps, all }) => {
          if (last.includes("Find what rivals charge")) return await facts.passed, say("Rivals charge **$20**.");
          if (last.includes("Write the post")) return say("Meet the launch.");
          if (last.includes("Launch week") && steps === 0) return hand([[RESEARCHER, "Size up rivals", "Find what rivals charge"], [WRITER, "Draft the post", "Write the post"]]);
          return say(all.includes("Rivals charge") ? "Launch week is **ready**." : "I handed it out.");
        }),
      );
      const page = show();
      expect(await screen.findByRole("heading", { name: "All clear" }, later)).toBeTruthy();
      await request("Launch week");
      const going = await section("Under way");
      await within(going).findByText("Draft the post", {}, later);
      await within(going).findByText(/1 of 2 done/, {}, later);
      expect(within(going).getByText(/^At work for/)).toBeTruthy();
      // Not ready while a piece is out, though the first reply is in.
      expect(screen.queryByRole("region", { name: "Ready for you" })).toBeNull();

      facts.open();
      const ready = await section("Ready for you");
      expect(within(ready).getByRole("heading", { name: "Launch week" })).toBeTruthy();
      expect(within(ready).getByText(words("Launch week is ready."))).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Under way" })).toBeNull();
      fireEvent.click(within(ready).getByRole("button", { name: "Read the result of Size up rivals" }));
      expect(await within(ready).findByText(words("Rivals charge $20."), {}, later)).toBeTruthy();

      fireEvent.click(within(ready).getByRole("button", { name: "Done with Launch week" }));
      expect(await screen.findByRole("heading", { name: "All clear" }, later)).toBeTruthy();
      // It stays done after the page is opened again, and can still be found.
      page.unmount();
      show();
      const read = await section("Earlier");
      expect(screen.queryByRole("region", { name: "Ready for you" })).toBeNull();
      fireEvent.click(within(read).getByRole("button", { name: "Show" }));
      expect(within(read).getByText(words("Launch week is ready."))).toBeTruthy();
    }, 60_000);

    it("is a page of its own where Teammates has pages, with the open view in the address", async () => {
      const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
      const openPage = vi.fn();
      const page = (item?: string) => (
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <Page item={item} openPage={openPage} />
        </FlowProvider>
      );
      const { rerender } = render(page());
      expect(await screen.findByRole("heading", { name: "All clear" }, later)).toBeTruthy();
      // It is as wide as it gets already.
      expect(screen.queryByRole("button", { name: "Full window" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Office" }));
      expect(openPage).toHaveBeenLastCalledWith(SLUG, "floor");
      rerender(page("floor"));
      await desk(/^Researcher\. Free/);
      fireEvent.click(screen.getByRole("button", { name: "Work" }));
      expect(openPage).toHaveBeenLastCalledWith(SLUG, undefined);
    }, 20_000);

    it("takes a typed answer to a question a teammate stopped to ask", async () => {
      const heard: string[] = [];
      const { show } = await open(
        teamModel(({ last, steps, all }) => (last.includes("Find a venue") && steps === 0 ? callTool("askUser", { questions: [{ kind: "question", prompt: "Which city?" }] }) : (heard.push(all), say("Lisbon has three.")))),
      );
      show();
      await request("Find a venue");
      fireEvent.change(await screen.findByLabelText("Which city?", {}, { timeout: 15_000 }), { target: { value: "Lisbon, for 40" } });
      // Several may be open, so it says which request it is about.
      expect(screen.getByText("For your request “Find a venue”")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Answer" }));
      expect(within(await section("Ready for you")).getByText("Lisbon has three.")).toBeTruthy();
      expect(heard.some((all) => all.includes("Lisbon, for 40"))).toBe(true);
    }, 60_000);

    /** Two questions on one task. */
    const twice = () =>
      open(teamModel(({ last, steps }) => (last.includes("Find a venue") && steps === 0 ? callTool("createTask", { assignee: WRITER, title: "Find a venue", goal: "Search", askUser: ["Which city?", "How many?"].map((prompt) => ({ kind: "question", prompt })) }) : say("On it."))));
    const field = (label: string) => screen.findByLabelText<HTMLInputElement>(label, {}, { timeout: 15_000 });

    it("keeps a half-written answer over a reload, and never moves it to another question", async () => {
      const { app, show } = await twice();
      const page = show();
      await request("Find a venue");
      fireEvent.change(await field("Which city?"), { target: { value: "Lis" } });
      // Two questions on one task are two.
      expect(await screen.findByText("2 things need you", {}, later)).toBeTruthy();
      page.unmount();
      show();
      const city = await field("Which city?");
      expect(city.value).toBe("Lis");
      city.focus();
      // Answered in another window.
      const { items } = (await app.client().view(viewRef("workforce-roster", "inbox"))).value as { items: Waiting[] };
      const { id, source } = items.flatMap(({ holds }) => holds).find(({ ask }) => ask.prompt === "Which city?")!;
      await app.client().flow(source.flowId!).send(source.action!, { id: source.taskId, answers: id, message: "Porto" }, { sessionId: source.sessionId! });
      await waitFor(() => expect(screen.queryByLabelText("Which city?")).toBeNull(), later);
      expect((await field("How many?")).value).toBe("");
      // The keyboard is still in the list, and in no field.
      expect(document.activeElement?.className).toBe("of-work");
    }, 60_000);

    it.each([
      ["was refused, and why", () => new Response(JSON.stringify({ error: "already_answered: Someone answered this first." }), { status: 409, headers: { "content-type": "application/json" } }), "Someone answered this first."],
      ["wasn't confirmed, when the reply was lost", () => Promise.reject(new TypeError("Failed to fetch")), "Teammates didn’t confirm your answer. If the question stays here, send it again."],
    ])("says when an answer %s, and keeps the words", async (_, reply, words) => {
      const { app, show } = await twice();
      show(async (input, init) => (init?.method === "POST" && String(input).includes("updateTask") ? reply() : app.fetcher(input, init)));
      await request("Find a venue");
      const city = await field("Which city?");
      fireEvent.change(city, { target: { value: "Lisbon" } });
      fireEvent.click(within(city.closest("form")!).getByRole("button", { name: "Answer" }));
      expect(await screen.findByText(words, {}, later)).toBeTruthy();
      expect([city.value, city.readOnly]).toEqual(["Lisbon", false]);
    }, 60_000);

    it("puts a question where you see it, and takes a change back to whoever did the work", async () => {
      const told: string[] = [];
      const { show } = await open(
        teamModel(({ last, steps }) => {
          if (last.includes("make it Monday")) return told.push(last), say("Monday it is.");
          return last.includes("Launch week") && steps === 0 ? callTool("askUser", { questions: [{ kind: "approval", prompt: "Launch on Friday?" }] }) : say("Friday it is.");
        }),
      );
      show();
      await request("Launch week");
      const needs = await section("Needs you");
      expect(within(needs).getByText("Launch on Friday?")).toBeTruthy();
      fireEvent.click(within(needs).getByRole("button", { name: "Yes, go ahead" }));
      const ready = await section("Ready for you");
      expect(within(ready).getByText("Friday it is.")).toBeTruthy();

      fireEvent.click(within(ready).getByRole("button", { name: "Ask for a change" }));
      fireEvent.change(within(ready).getByLabelText(`What should ${CHIEF} change?`), { target: { value: "make it Monday" } });
      fireEvent.click(within(ready).getByRole("button", { name: "Send" }));
      expect(await screen.findByText("Monday it is.", {}, { timeout: 20_000 })).toBeTruthy();
      // It is still the same card, with the new answer in place of the old one, and what was sent says which work it is about.
      expect(screen.queryByText("Friday it is.")).toBeNull();
      expect(within(await section("Ready for you")).getAllByRole("heading", { level: 4 }).map((one) => one.textContent)).toEqual(["Launch week"]);
      expect(screen.getByText("You then said: “make it Monday”")).toBeTruthy();
      expect(told[0]).toContain("about your answer to my request “Launch week”. Change that answer, not the request: make it Monday");
      // Only your own words go out as yours.
      expect(told[0]).not.toContain("Friday it is");
    }, 60_000);

    it("files a piece under the request it came from when a newer request was made before it was handed out", async () => {
      const slow = gate();
      let told = 0;
      const { show } = await open(
        teamModel(async ({ last, steps, all }) => {
          if (last.includes("List our offers")) return say("Two loaves for one.");
          if (last.includes("Make a poster") && steps === 0) return await slow.passed, hand([[RESEARCHER, "Collect the offers", "List our offers"]]);
          if (all.includes("Two loaves")) return say("The poster is ready.");
          if (last.includes("Late cake")) return (told += 1), say("Dear customer, sorry.");
          return say("I handed it out.");
        }),
      );
      show();
      await request("Make a poster");
      await section("Under way");
      await request("Late cake");
      await waitFor(() => expect(told).toBe(1), later);
      slow.open();
      const poster = (await screen.findByText("The poster is ready.", {}, { timeout: 20_000 })).closest<HTMLElement>(".of-card")!;
      expect(within(poster).getByRole("heading", { name: "Make a poster" })).toBeTruthy();
      expect(within(poster).getByText("Collect the offers")).toBeTruthy();
    }, 60_000);

    it("keeps a failed piece, and what came of asking about it, on the card of the request", async () => {
      const { show } = await open(
        teamModel(({ last, steps }) => {
          if (last.includes("Open the sheet")) throw new Error("The sheet is locked.");
          if (/Task \S+ failed\. Work out why/.test(last)) return say("The sheet needs a new password.");
          return last.includes("Count") && steps === 0 ? hand([[WRITER, "Count sign-ups", "Open the sheet"]]) : say("It didn’t work.");
        }),
      );
      const page = show();
      await request("Count");
      fireEvent.click(await screen.findByRole("button", { name: `Ask ${CHIEF} to sort it out` }, { timeout: 30_000 }));
      const card = (await screen.findByText("The sheet needs a new password.", {}, { timeout: 20_000 })).closest<HTMLElement>(".of-card")!;
      expect(within(card).getByRole("heading", { name: "Count" })).toBeTruthy();
      // In another browser, which has nothing of its own, it can't be asked twice either.
      page.unmount();
      localStorage.clear();
      show();
      const again = (await screen.findByText("The sheet needs a new password.", {}, { timeout: 20_000 })).closest<HTMLElement>(".of-card")!;
      expect(within(again).getByText("You asked for what failed to be sorted out.")).toBeTruthy();
      expect(within(again).queryByRole("button", { name: /sort it out/ })).toBeNull();
    }, 90_000);

    it("says why a request couldn't be answered, also after a reload", async () => {
      const { show } = await open(
        teamModel(() => {
          throw new Error("No key");
        }),
      );
      const page = show();
      await request("Launch week");
      expect(await screen.findByText(/couldn’t answer: .*No key/, {}, { timeout: 20_000 })).toBeTruthy();
      page.unmount();
      show();
      expect(await screen.findByText(/couldn’t answer: .*No key/, {}, { timeout: 20_000 })).toBeTruthy();
    }, 60_000);

    it("says in the sidebar how much is ready, also for an answer with no pieces, and takes the keyboard when it opens", async () => {
      const app = await openPlugin(SLUG, { model: teamModel(({ last, steps }) => (last.includes("Launch week") && steps === 0 ? hand([[WRITER, "Draft the post", "Write the post"]]) : say("There you go."))) });
      const [Sheet, Launch] = await Promise.all([loadScreen(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
      const page = (open: boolean) => (
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <Launch />
          {open ? <Sheet /> : null}
        </FlowProvider>
      );
      const { rerender } = render(page(true));
      expect(document.activeElement?.className).toBe("of-root");
      await request("Launch week");
      await section("Under way");
      rerender(page(false));
      expect(await screen.findByText("1 ready for you", {}, { timeout: 20_000 })).toBeTruthy();
      rerender(page(true));
      await request("Say hello");
      await screen.findByRole("heading", { name: /1 under way/ }, later);
      rerender(page(false));
      expect(await screen.findByText("2 ready for you", {}, { timeout: 20_000 })).toBeTruthy();
      rerender(page(true));
      fireEvent.click(await screen.findByRole("button", { name: "Mark all done" }, later));
      expect(await screen.findByText("Nothing needs you", {}, later)).toBeTruthy();
    }, 60_000);

    it("says that a No cancelled the task, and never that the work goes on", async () => {
      const { app, show } = await open(teamModel(({ last, steps }) => (last.includes("Publish") && steps === 0 ? callTool("createTask", { assignee: WRITER, title: "Publish the post", goal: "Send it out", askUser: [{ kind: "approval", prompt: "Publish it today?" }] }) : say("On it."))));
      let stopped = false;
      // The list is read no more once the answer is in, so its last words stay.
      show((input, init) => (stopped && init?.method !== "POST" && String(input).includes("inbox") ? new Promise(() => undefined) : app.fetcher(input, init)));
      await request("Publish");
      const no = await screen.findByRole("button", { name: "No, cancel the task" }, { timeout: 15_000 });
      stopped = true;
      fireEvent.click(no);
      expect(await screen.findByText("Answered. The task is cancelled.", {}, later)).toBeTruthy();
    }, 60_000);
  });
});
