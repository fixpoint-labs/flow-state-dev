/** The `my-work` example plugin's screens, built as the page builds them, over the real host. How it looks and what flies are tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { messageTeammate } from "../plugin-ui/data";
import { LEAD, type Waiting } from "../../../plugins/my-work/ui/rules";
import { callTool, closePlugins, loadScreen, type ModelCall, openPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "my-work";
const RESEARCHER = "teammates.researcher";
const WRITER = "teammates.writer";
/** The name of the teammate who hands out work, as its own file gives it. */
const CHIEF = /^name: (.+)$/m.exec(readFileSync(new URL(`../workforce/teams/teammates/workers/${LEAD.slice(LEAD.indexOf(".") + 1)}/WORKER.md`, import.meta.url), "utf8"))![1]!;
const later = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  startsOn = "floor";
  opened = [];
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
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

type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
/** The view a page opens on. Most of these are about the drawing; without an item, it opens on the list of work. */
let startsOn: string | undefined;
/** What the page opened, other than its own views. */
let opened: [page: string, item: string | undefined][] = [];
/** Leaves the page for another one, or comes back to it. */
let go!: (away: boolean) => void;
const open = async (model?: ModelResolver) => {
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadScreen<PageProps>(SLUG, "office.tsx")]);
  // Workstation holds which view is open, in the address.
  function Opened(links: Record<string, unknown>) {
    const [item, setItem] = useState(startsOn);
    const [away, setAway] = useState(false);
    go = (next) => act(() => setAway(next));
    if (away) return <p>Elsewhere</p>;
    return <Page {...links} item={item} openPage={(page, next) => (page === SLUG ? setItem(next) : void opened.push([page, next]))} />;
  }
  const show = (fetcher = app.fetcher, links: Record<string, unknown> = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Opened {...links} />
      </FlowProvider>,
    );
  return { app, show, Opened };
};
/** Longer than the page waits between two reads: this host sends it no notices, so it asks on a timer. */
const aWhile = () => act(() => new Promise<void>((done) => setTimeout(done, 3_000)));
/** A desk by what it says. By label: the drawing has no size here, so its buttons count as hidden. */
const desk = (says: RegExp) => screen.findByLabelText(says, {}, later);
/** A paragraph by its words, whatever is bold in it. */
const words = (text: string) => (_: string, node: Element | null) => node?.tagName === "P" && node.textContent === text;
const request = async (text: string) => {
  fireEvent.change(await screen.findByLabelText(/^Hand the team something big/), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Hand it over" }));
};

/** The browser's own storage, as much of it as the page uses, kept over a reload. */
const browserKeeps = () => {
  const kept = new Map<string, { key: string; user: string; at: number; text: string }>();
  const answer = (result: unknown) => {
    const request = { result } as { result: unknown; onsuccess?: () => void };
    setTimeout(() => request.onsuccess?.());
    return request;
  };
  const store = { getAll: () => answer([...kept.values()]), put: (entry: { key: string; user: string; at: number; text: string }) => kept.set(entry.key, entry), clear: () => kept.clear() };
  vi.stubGlobal("indexedDB", { open: () => answer({ transaction: () => ({ objectStore: () => store }) }) });
  return kept;
};
/** What is still waiting to be kept is, as on a reload. */
const close = async (page: { unmount: () => void }) => {
  window.dispatchEvent(new Event("pagehide"));
  await act(() => new Promise<void>((done) => setTimeout(done, 50)));
  page.unmount();
};
/** Lets nothing through that `held` names until it is let go. */
const holding = (fetcher: typeof fetch, held: (path: string) => boolean) => {
  const wait = gate();
  const through: typeof fetch = async (input, init) => {
    if (held(new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://x").pathname)) await wait.passed;
    return fetcher(input, init);
  };
  return { through, letGo: wait.open };
};
const sketch = () => screen.queryByRole("status", { name: "Loading your work" });
const aMoment = () => act(() => new Promise<void>((done) => setTimeout(done, 300)));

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

    await request("Launch week");
    await desk(/^Researcher\. At work: Size up rivals/);
    await desk(/^Writer\. At work: Draft the post/);
    await desk(new RegExp(`^${CHIEF}\\. Waiting for 2 others`));
    expect(screen.getByRole("heading", { name: "2 at work" })).toBeTruthy();
    // Nobody lights up who has nothing to do.
    expect(screen.getByLabelText(/^Plugin Builder\. Free/)).toBeTruthy();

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

  it("hands a request over once when the list of work opens while it is on its way", async () => {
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
    fireEvent.click(screen.getByRole("button", { name: "Work" }));
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Handing it over" });
    expect(button.disabled).toBe(true);
    slow.open();
    const field = screen.getByLabelText<HTMLInputElement>(/^Hand the team something big/);
    await waitFor(() => expect(field.value).toBe(""), later);
    expect(await screen.findByRole("heading", { name: /^1 new answer/ }, later)).toBeTruthy();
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
    expect(screen.getByRole("heading", { name: "1 needs you, 1 worth a look, 1 under way" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Green or blue for the banner?"), { target: { value: "Purple stripes" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    // What you answered is what the work goes on with.
    fireEvent.click(await screen.findByRole("button", { name: /^Get launch week ready.*New/ }, later));
    expect(screen.getByText(/the way you said: “Purple stripes”/)).toBeTruthy();
    // Simply finished, so there is nothing to press. The other one asks something, so it stays.
    expect(screen.getByRole("heading", { name: "1 worth a look" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
    // Marked done here, and forgotten with the sample.
    fireEvent.click(screen.getByRole("button", { name: /^Done with Which phone plan/ }));
    expect(screen.queryByRole("region", { name: "Worth a look" })).toBeNull();
    expect(posted.join()).not.toContain("Purple stripes");
    expect(localStorage.getItem("my-work.read")).toBeNull();
    // The drawing plays on its own tab.
    fireEvent.click(screen.getByRole("button", { name: "Office" }));
    await desk(/^Milo\. At work: Size up three rivals/);
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(await screen.findByText(/^Nothing is open\./)).toBeTruthy();
  }, 20_000);

  it("opens a conversation where Workstation offers it, and does without where it doesn't", async () => {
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
    beforeEach(() => void (startsOn = undefined));
    const section = (name: string) => screen.findByRole("region", { name }, { timeout: 15_000 });
    /** Finished work that wants nothing, opened. */
    const completed = async (title: string) => {
      const toggle = await within(await section("Recently completed")).findByRole("button", { name: new RegExp(`^${title}`) }, { timeout: 20_000 });
      if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
      return toggle.closest("li")!;
    };
    const buttons = (card: HTMLElement) => within(card).getAllByRole("button").filter((one) => one.closest(".of-people")).map((one) => one.textContent);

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
      expect(screen.queryByRole("region", { name: "Recently completed" })).toBeNull();

      facts.open();
      // It is finished and asks nothing, so it needs no press to be out of the way. It is news until you open it.
      expect(await screen.findByRole("heading", { name: "1 new answer" }, { timeout: 15_000 })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Worth a look" })).toBeNull();
      const ready = await completed("Launch week");
      expect(screen.getByRole("heading", { name: "All clear" })).toBeTruthy();
      expect(within(ready).getByText(words("Launch week is ready."))).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Under way" })).toBeNull();
      // The pieces are one line until you open it. The two were handed out at the same moment, so either may come first.
      expect(within(ready).queryByText("Size up rivals")).toBeNull();
      fireEvent.click(within(ready).getByRole("button", { name: /^Made from 2 pieces · (Researcher, Writer|Writer, Researcher)$/ }));
      fireEvent.click(within(ready).getByRole("button", { name: "Read the result of Size up rivals" }));
      expect(await within(ready).findByText(words("Rivals charge $20."), {}, later)).toBeTruthy();

      // One press takes it back into sight, and it stays there after the page is opened again.
      fireEvent.click(within(ready).getByRole("button", { name: "Keep Launch week in sight" }));
      await section("Worth a look");
      page.unmount();
      show();
      const kept = await section("Worth a look");
      expect(within(kept).getByText("You kept this here.")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Recently completed" })).toBeNull();
      expect(buttons(kept)).toEqual(["Done", "Ask for a change", "Copy"]);
      fireEvent.click(within(kept).getByRole("button", { name: "Done with Launch week" }));
      expect(await screen.findByRole("heading", { name: "All clear" }, later)).toBeTruthy();
      expect(within(await completed("Launch week")).getByText(words("Launch week is ready."))).toBeTruthy();
    }, 60_000);

    it("keeps the open view in the address", async () => {
      const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<PageProps>(SLUG, "office.tsx")]);
      const openPage = vi.fn();
      const page = (item?: string) => (
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <Page item={item} openPage={openPage} />
        </FlowProvider>
      );
      const { rerender } = render(page());
      expect(await screen.findByRole("heading", { name: "All clear" }, later)).toBeTruthy();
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
      expect(within(await completed("Find a venue")).getByText("Lisbon has three.")).toBeTruthy();
      expect(heard.some((all) => all.includes("Lisbon, for 40"))).toBe(true);
    }, 60_000);

    it("skips a question, and never calls one that ended without an answer answered", async () => {
      const { show } = await open(
        teamModel(({ last, steps, all }) => {
          if (last.includes("Never mind")) return steps === 0 ? callTool("cancelQuestion", { id: /- (\S+): Which city/.exec(all)?.[1] ?? "none" }) : say("Closed it.");
          if (last.includes("Find a") && steps === 0) return callTool("askUser", { questions: [{ kind: "question", prompt: `Which city for the ${last.includes("venue") ? "venue" : "hotel"}?` }] });
          return say(all.includes('"skipped":true') || all.includes("skipped") ? "I looked everywhere." : "I stopped there.");
        }),
      );
      show();
      await request("Find a venue");
      await screen.findByLabelText("Which city for the venue?", {}, { timeout: 15_000 });
      fireEvent.click(screen.getByRole("button", { name: "Skip" }));
      expect(await screen.findByText(`Skipped. ${CHIEF} goes on without your answer.`, {}, later)).toBeTruthy();
      expect(within(await completed("Find a venue")).getByText("I looked everywhere.")).toBeTruthy();
      // The teammate withdraws the next one, once told in words.
      await request("Find a hotel");
      await screen.findByLabelText("Which city for the hotel?", {}, { timeout: 15_000 });
      await request("Never mind, close that");
      await waitFor(() => expect(screen.queryByLabelText("Which city for the hotel?")).toBeNull(), { timeout: 15_000 });
      expect(screen.queryByText(/Answered/)).toBeNull();
      expect(screen.queryByText(/couldn’t answer/)).toBeNull();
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
      expect(await screen.findByRole("heading", { name: /^2 need you/ }, later)).toBeTruthy();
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
      ["wasn't confirmed, when the reply was lost", () => Promise.reject(new TypeError("Failed to fetch")), "Workstation didn’t confirm your answer. If the question stays here, send it again."],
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
      const ready = await completed("Launch week");
      expect(within(ready).getByText("Friday it is.")).toBeTruthy();

      fireEvent.click(within(ready).getByRole("button", { name: "Ask for a change" }));
      fireEvent.change(within(ready).getByLabelText(`What should ${CHIEF} change?`), { target: { value: "make it Monday" } });
      fireEvent.click(within(ready).getByRole("button", { name: "Send" }));
      expect(await screen.findByText("Monday it is.", {}, { timeout: 20_000 })).toBeTruthy();
      await completed("Launch week");
      // It is still the same card, with the new answer in place of the old one, and what was sent says which work it is about.
      expect(screen.queryByText("Friday it is.")).toBeNull();
      expect(within(await section("Recently completed")).getAllByRole("heading", { level: 4 })).toHaveLength(1);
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
      const poster = await completed("Make a poster");
      expect(within(poster).getByText("The poster is ready.")).toBeTruthy();
      fireEvent.click(within(poster).getByRole("button", { name: "Made from 1 piece · Researcher" }));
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
      await screen.findByText("The sheet needs a new password.", {}, { timeout: 20_000 });
      const card = await completed("Count");
      // The one line about its pieces says so before you open it.
      expect(within(card).getByRole("button", { name: "Made from 1 piece · Writer · 1 failed" })).toBeTruthy();
      // In another browser, which has nothing of its own, it can't be asked twice either.
      page.unmount();
      localStorage.clear();
      show();
      await screen.findByText("The sheet needs a new password.", {}, { timeout: 20_000 });
      const again = await completed("Count");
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

    it("still has what came back after the page was closed, also an answer with no pieces", async () => {
      const { show } = await open(teamModel(({ last, steps }) => (last.includes("Launch week") && steps === 0 ? hand([[WRITER, "Draft the post", "Write the post"]]) : say("There you go."))));
      const page = show();
      await request("Launch week");
      await section("Under way");
      await request("Say hello");
      page.unmount();
      show();
      expect(await screen.findByRole("heading", { name: /new answer/ }, { timeout: 20_000 })).toBeTruthy();
      expect(within(await completed("Launch week")).getByText("There you go.")).toBeTruthy();
      expect(within(await completed("Say hello")).getByText("There you go.")).toBeTruthy();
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

    /** An answer longer than a glance, with most of what Markdown has. */
    const REPORT = `## Findings\n\nThe **settings page** is slow.\n\n1. Load\n   - \`a.ts\` reads twice\n   - see https://example.com/a.\n\n2. Save\n\n> Ship it\n\nApprove the second read.\n\n\`\`\`diff\n@@ -1 +1 @@\n-old line\n+new line\n\`\`\`\n\n${"More detail. ".repeat(20)}`;
    /** Answers with `reply`, and writes summaries with `line`, and always says that it asks for the same thing. */
    const helped = (reply: string, line: () => string, ask = "Approve the second read."): ModelResolver => {
      const step: NonNullable<GeneratorModel["generateStep"]> = async ({ messages, tools }) => {
        const all = JSON.stringify(messages);
        if ((tools ?? []).length > 0) return say(reply);
        return say(all.includes("work inbox") ? JSON.stringify({ items: [{ number: 1, summary: line(), ask }] }) : '{"items":[]}');
      };
      const model: GeneratorModel = { modelId: "scripted/helped", generate: step, generateStep: step };
      return Object.assign(() => model, { resolveId: (id: string) => id });
    };

    it("folds a long answer to the helper model's line, writes it once, and opens it as it was meant", async () => {
      let written = 0;
      const { show } = await open(helped(REPORT, () => (written += 1, "The settings page loads twice.")));
      const page = show();
      await request("Look at the settings page");
      expect(await screen.findByText("The settings page loads twice.", {}, { timeout: 20_000 })).toBeTruthy();
      expect(screen.queryByText("Findings")).toBeNull();
      // It stays for the sentence that asks something, which stands on the card. Its buttons are in one place, folded or open.
      const folded = await section("Worth a look");
      expect(within(folded).getByText("Approve the second read.")).toBeTruthy();
      expect(buttons(folded)).toEqual(["Done", "Show all", "Ask for a change", "Copy"]);
      fireEvent.click(within(folded).getByRole("button", { name: "Show all of the answer to Look at the settings page" }));
      expect(buttons(folded)).toEqual(["Done", "Show less", "Ask for a change", "Copy"]);
      const card = screen.getByText("Findings").closest<HTMLElement>(".of-card")!;
      expect(card.textContent).not.toMatch(/\*\*|```|## /);
      expect(card.querySelectorAll("ol > li > ul > li")).toHaveLength(2);
      expect(card.querySelectorAll("ol")).toHaveLength(1);
      expect(within(card).getByRole("link", { name: "https://example.com/a" })).toBeTruthy();
      expect(card.querySelector("blockquote")!.textContent).toBe("Ship it");
      expect([...card.querySelectorAll(".of-diff [data-kind]")].map((line) => line.getAttribute("data-kind"))).toEqual(["place", "removed", "added"]);
      // It is kept, so another visit doesn't ask the model again.
      page.unmount();
      show();
      expect(await screen.findByText("The settings page loads twice.", {}, { timeout: 20_000 })).toBeTruthy();
      expect(written).toBe(1);
    }, 60_000);

    it("comes back to the list as it was left, and reads only what changed meanwhile", async () => {
      const { app, show } = await open(helped(REPORT, () => "The settings page loads twice."));
      const asked: string[] = [];
      const counted: typeof app.fetcher = (input, init) => {
        asked.push(new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://x").pathname);
        return app.fetcher(input, init);
      };
      const reads = () => asked.filter((path) => /\/views\/|\/state$/.test(path)).map((path) => path.split("/").at(-1));
      show(counted);
      expect(screen.getByRole("status", { name: "Loading your work" })).toBeTruthy();
      await request("Look at the settings page");
      await section("Worth a look");
      fireEvent.click(await screen.findByRole("button", { name: "Show all of the answer to Look at the settings page" }, { timeout: 20_000 }));

      go(true);
      expect(screen.queryByText("Findings")).toBeNull();
      go(false);
      // At once: the same card, still open, with nothing loading.
      expect(screen.getByText("Findings")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Loading your work" })).toBeNull();

      // Something is handed over from another window. Nobody looks at the list, so it isn't read until they do.
      go(true);
      await aWhile();
      const elsewhere = createClient({ userId: "alice", baseUrl: "", fetcher: app.fetcher });
      asked.length = 0;
      const title = "Look at the plugins page";
      const sent = await messageTeammate(elsewhere, LEAD, title);
      // As another window of the browser notes it.
      const handed = JSON.parse(localStorage.getItem("my-work.handed")!) as { at: number }[];
      localStorage.setItem("my-work.handed", JSON.stringify([...handed, { ...handed[0], id: sent.requestId, title, at: Date.now() }]));
      await elsewhere.flow(sent.flow).request(sent.requestId).result({ pollMs: 50 });
      await aWhile();
      expect(reads()).not.toContain("inbox");
      expect(reads()).not.toContain("sessionTurns");
      go(false);
      expect(screen.getByText("Findings")).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Done with Look at the plugins page" }, { timeout: 20_000 })).toBeTruthy();
      // The conversation is never read from its start again.
      expect(reads()).not.toContain("state");
    }, 90_000);

    it("shows what another plugin has for you until it takes it back, and opens it there", async () => {
      const { app, show } = await open();
      let offers: unknown = [
        { id: "a", title: "#12 Load the list once", why: "Ready to merge.", item: "12" },
        { id: "a", title: "The same one twice" },
        { id: "b", title: "#15 Fix the tab", why: "Ready to merge.", page: "other" },
        { id: "c", title: "Not yet", from: "2099-01-01" },
        { id: "d", title: "Overdue", from: "2020-01-01" },
        { title: "No id" },
        null,
      ];
      const tab = { slot: "workstation.sidebars", key: "pulls", title: "Pull requests", fields: { waiting: "pulls-flow/needsYouCount", opens: "pulls-page" }, url: "/x.js" };
      const other = { ...tab, key: "plain", title: "Plain", fields: { waiting: "plain/waiting" } };
      const asked: string[] = [];
      const withPlugin: typeof app.fetcher = async (input, init) => {
        const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://x").pathname;
        if (path.includes("/plain/")) asked.push(path);
        if (path.endsWith("/pulls-flow/views/needsYou")) return Response.json({ output: offers, topics: [] });
        if (path.endsWith("/app-ui/views/fills") && String(init?.body).includes("sidebars")) return Response.json({ output: [tab, other], topics: [] });
        return app.fetcher(input, init);
      };
      show(withPlugin);
      const needs = await section("Needs you");
      expect([...needs.querySelectorAll(".of-offer strong")].map((one) => one.textContent)).toEqual(["#12 Load the list once", "#15 Fix the tab", "Overdue"]);
      expect(screen.getByRole("heading", { name: "3 need you" })).toBeTruthy();
      fireEvent.click(within(needs).getByRole("button", { name: "Open #12 Load the list once" }));
      fireEvent.click(within(needs).getByRole("button", { name: "Open #15 Fix the tab" }));
      expect(opened).toEqual([["pulls-page", "12"], ["other", undefined]]);

      // Put aside here, and back again.
      fireEvent.click(within(needs).getByRole("button", { name: "Set aside #15 Fix the tab" }));
      expect(screen.getByRole("heading", { name: "2 need you" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Show what is set aside" }));
      fireEvent.click(screen.getByRole("button", { name: "Bring back #15 Fix the tab" }));
      expect(screen.getByRole("heading", { name: "3 need you" })).toBeTruthy();

      // Settled over there: it goes by itself. A plugin that only counts is never asked for items.
      offers = [{ id: "b", title: "#15 Fix the tab", why: "Ready to merge." }];
      expect(await screen.findByRole("heading", { name: "1 needs you" }, later)).toBeTruthy();
      expect(screen.queryByText("#12 Load the list once")).toBeNull();
      expect(asked).toEqual([]);
    }, 40_000);

    it("shows another user nothing of the list before", async () => {
      const { app, show, Opened } = await open(helped(REPORT, () => "The settings page loads twice."));
      const page = show();
      await request("Look at the settings page");
      await section("Worth a look");
      page.rerender(<FlowProvider userId="bob" baseUrl="" fetcher={app.fetcher}><Opened /></FlowProvider>);
      expect(screen.queryByText("Look at the settings page")).toBeNull();
      expect(screen.getByRole("status", { name: "Loading your work" })).toBeTruthy();
    }, 60_000);

    it("opens after a reload on the last list, before Workstation has said a word, and then brings it up to date", async () => {
      browserKeeps();
      const { app, show } = await open(helped(REPORT, () => "The settings page loads twice."));
      const page = show();
      await request("Look at the settings page");
      expect(await screen.findByText("The settings page loads twice.", {}, { timeout: 20_000 })).toBeTruthy();
      await close(page);

      const title = "Look at the plugins page";
      const sent = await messageTeammate(createClient({ userId: "alice", baseUrl: "", fetcher: app.fetcher }), LEAD, title);
      const handed = JSON.parse(localStorage.getItem("my-work.handed")!) as { at: number }[];
      localStorage.setItem("my-work.handed", JSON.stringify([...handed, { ...handed[0], id: sent.requestId, title, at: Date.now() }]));
      const { through, letGo } = holding(app.fetcher, () => true);
      show(through);
      await aMoment();
      expect(sketch()).toBeNull();
      expect(buttons(await section("Worth a look"))).toEqual(["Done", "Show all", "Ask for a change", "Copy"]);
      expect(screen.getByText("The settings page loads twice.")).toBeTruthy();
      // What isn't there may only not have been read yet.
      expect(screen.queryByText("Nothing else is under way.")).toBeNull();
      letGo();
      expect(await screen.findByText(title, {}, { timeout: 20_000 })).toBeTruthy();
      expect(sketch()).toBeNull();
    }, 90_000);

    it("doesn't say after a long break that what was at work then has stopped responding", async () => {
      const kept = browserKeeps();
      const working = gate();
      const { app, show } = await open(
        teamModel(async ({ last, steps }) => {
          if (last.includes("Find what rivals charge")) return await working.passed, say("$20.");
          return last.includes("Launch week") && steps === 0 ? hand([[RESEARCHER, "Size up rivals", "Find what rivals charge"]]) : say("I handed it out.");
        }),
      );
      const page = show();
      await request("Launch week");
      expect(await screen.findByText(/^At work for/, {}, later)).toBeTruthy();
      await close(page);
      // An hour goes by with the app closed. Workstation goes on with the task meanwhile.
      const hourOlder = (text: string) => text.replace(/"(updatedAt|startedAt|createdAt)":(\d+)/g, (_, name: string, at: string) => `"${name}":${Number(at) - 3_600_000}`);
      for (const [key, entry] of kept) kept.set(key, { ...entry, at: entry.at - 3_600_000, text: hourOlder(entry.text) });
      const { through, letGo } = holding(app.fetcher, () => true);
      show(through);
      await aMoment();
      expect(screen.getByText(/^At work for 1 h/)).toBeTruthy();
      expect(screen.queryByText(/^Not responding/)).toBeNull();
      letGo();
      working.open();
      expect(await section("Recently completed")).toBeTruthy();
    }, 60_000);

    it("says all is clear after a reload only once it has looked", async () => {
      browserKeeps();
      const { app, show } = await open();
      const page = show();
      await screen.findByRole("heading", { name: "All clear" }, later);
      await close(page);
      const { through, letGo } = holding(app.fetcher, () => true);
      show(through);
      await aMoment();
      expect(screen.getByRole("heading", { name: "Your team’s work" })).toBeTruthy();
      expect(screen.queryByText(/^Nothing is open/)).toBeNull();
      letGo();
      await screen.findByRole("heading", { name: "All clear" }, later);
      expect(screen.getByText(/^Nothing is open/)).toBeTruthy();
    }, 40_000);

    it("starts from nothing for another user, and when the last try to open on what was kept failed", async () => {
      const kept = browserKeeps();
      const { app, show, Opened } = await open();
      const page = show();
      await screen.findByRole("heading", { name: "All clear" }, later);
      await close(page);
      const before = new Map(kept);
      expect(before.size).toBeGreaterThan(0);
      const { through } = holding(app.fetcher, () => true);

      const bobs = render(<FlowProvider userId="bob" baseUrl="" fetcher={through}><Opened /></FlowProvider>);
      await aMoment();
      expect(sketch()).toBeTruthy();
      // Nor does it stay in the browser.
      expect(kept.size).toBe(0);
      bobs.unmount();

      for (const [key, entry] of before) kept.set(key, { ...entry, text: "{" });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const broken = show(through);
      await expect((async () => aMoment())()).rejects.toThrow();
      broken.unmount();
      errors.mockRestore();
      show(through);
      await aMoment();
      expect(sketch()).toBeTruthy();
    }, 40_000);

    it("shows no part of the page on the first open until all of it is there", async () => {
      const { app, show } = await open();
      const { through, letGo } = holding(app.fetcher, (path) => path.endsWith("/my-work/views/summaries"));
      show(through);
      await aWhile();
      expect(sketch()).toBeTruthy();
      expect(screen.queryByLabelText(/^Hand the team something big/)).toBeNull();
      letGo();
      await screen.findByRole("heading", { name: "All clear" }, later);
      expect(sketch()).toBeNull();
    }, 40_000);

    it("never keeps a report in sight, whatever the helper model says it asks", async () => {
      const said = "Codex’s four variations are on the UX Studio page: nested sessions, compact rows with dates, attention-first ordering and expandable session cards.";
      let read = 0;
      const { show } = await open(helped(said, () => (read += 1, "Four variations are ready."), said));
      show();
      await request("Can you also try some variations using Codex?");
      const done = await section("Recently completed");
      expect(await within(done).findByText("Four variations are ready.", {}, { timeout: 20_000 })).toBeTruthy();
      expect(read).toBe(1);
      expect(within(done).getByText("New")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Worth a look" })).toBeNull();
    }, 60_000);

    it("shows the first words and says why when the helper model can't write, without asking over and over", async () => {
      let tries = 0;
      const { show } = await open(helped(REPORT, () => { tries += 1; throw new Error("No key"); }));
      show();
      await request("Look at the settings page");
      expect(await screen.findByText(/The helper model couldn’t read these/, {}, { timeout: 30_000 })).toBeTruthy();
      expect(screen.getByText(/^Findings The settings page is slow\./)).toBeTruthy();
      const before = tries;
      await new Promise((soon) => setTimeout(soon, 3_000));
      expect(tries).toBe(before);
    }, 60_000);

    it("keeps a review by someone who left out of what needs you, and lets you set a question aside and bring it back", async () => {
      const { app, show } = await open(helped("Noted.", () => "A code review of one test file."));
      const review = (id: string, workerId: string, kind: string, prompt: string) => ({ id, task: null, since: 1, answerable: true, unanswerable: null, holds: [{ id, source: { kind: "suspension", flowId: "coder", sessionId: `s-${id}`, requestId: `r-${id}`, suspensionId: id }, ask: { kind, prompt }, openedAt: Date.now() - 11 * 86_400_000, answerable: true, unanswerable: null, detail: { workerId } }] });
      const old = review("old", "teammates.coder", "review", `Asked: You are performing a **Security** code review.\n\`\`\`diff\n${"+a line\n".repeat(30)}\`\`\`\n\n1 commit on teammates/x:\n- Look\n\nAccept the changes, or ask for changes in words.`);
      const asked = review("asked", RESEARCHER, "approval", "Send it today?");
      show(async (input, init) => {
        const answer = await app.fetcher(input, init);
        if (!String(input).includes("/views/inbox")) return answer;
        const body = (await answer.json()) as { output: { items: unknown[] } };
        body.output.items.push(old, asked);
        return new Response(JSON.stringify(body), { status: answer.status, headers: answer.headers });
      });
      expect(await screen.findByRole("heading", { name: /^1 needs you/ }, later)).toBeTruthy();
      expect(screen.queryByText(/Security/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Show what is set aside" }));
      const aside = await section("Set aside");
      expect(within(aside).getByText("Someone who left")).toBeTruthy();
      expect(await within(aside).findByText("A code review of one test file.", {}, { timeout: 15_000 })).toBeTruthy();
      expect(aside.textContent).not.toContain("+a line");
      fireEvent.click(within(aside).getByRole("button", { name: "Show all" }));
      expect(aside.querySelectorAll('[data-kind="added"]')).toHaveLength(30);
      expect(within(aside).queryByRole("button", { name: "Bring back" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Set aside the question from Researcher" }));
      await waitFor(() => expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull());
      fireEvent.click(within(await section("Set aside")).getByRole("button", { name: "Bring back" }));
      expect(within(await section("Needs you")).getByText("Send it today?")).toBeTruthy();
    }, 60_000);
  });

  describe("the history", () => {
    beforeEach(() => void (startsOn = "history"));
    const part = async (name: string) => within(await screen.findByRole("region", { name }, { timeout: 20_000 }));
    const view = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name }));
    /** What copying gives. While `refuse`, the browser doesn't let the page copy. */
    const clipboard = () => {
      const held = { copied: [] as string[], refuse: false };
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => (held.refuse ? Promise.reject(new Error("no")) : void held.copied.push(text)) } });
      return held;
    };
    afterEach(() => void Reflect.deleteProperty(navigator, "clipboard"));
    /** Writer asks whether to take a backup, is told to skip it, and fails for want of one. */
    const mover = () =>
      teamModel(({ last, steps, all }) => {
        if (all.includes("Take the whole list over") && all.includes("Skip it, no time")) throw new Error("No backup to restore from.");
        if (last.includes("Take the whole list over")) return steps === 0 ? callTool("askUser", { questions: [{ kind: "question", prompt: "Take a backup first?" }] }) : say("Waiting for you.");
        if (last.includes("Move the customers") && steps === 0) return hand([[WRITER, "Move the list", "Take the whole list over"]]);
        return say("On it.");
      });
    const moved = async () => {
      view("Work");
      await request("Move the customers");
      fireEvent.change(await screen.findByLabelText("Take a backup first?", {}, { timeout: 15_000 }), { target: { value: "Skip it, no time" } });
      fireEvent.click(screen.getByRole("button", { name: "Answer" }));
      await screen.findByRole("region", { name: "Worth a look" }, { timeout: 30_000 });
    };

    it("lists what was decided and what failed after it, finds it by its words, and copies it as an update", async () => {
      const { app, show } = await open(mover());
      const asked: string[] = [];
      const counted: typeof app.fetcher = (input, init) => {
        asked.push(String(input instanceof Request ? input.url : input));
        return app.fetcher(input, init);
      };
      const tasks: unknown[] = [];
      show(counted, { openTask: (task: unknown) => tasks.push(task) });
      expect(await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 })).toBeTruthy();
      // The request box belongs to the work.
      expect(screen.queryByLabelText(/^Hand the team something big/)).toBeNull();
      await moved();
      view("History");

      const failed = await part("Failed");
      expect(failed.getByText("No backup to restore from.")).toBeTruthy();
      expect(failed.getByText(/before, you said: “Skip it, no time”$/)).toBeTruthy();
      const decided = await part("Decided");
      expect(decided.getByText("“Skip it, no time”")).toBeTruthy();
      expect(decided.getByText(/^You answered Writer: Take a backup first\?/)).toBeTruthy();
      expect(screen.getByText(/^Since .+: 1 decision, 1 failed\.$/, { selector: ".of-history-sum" })).toBeTruthy();
      fireEvent.click(failed.getByRole("button", { name: "Move the list" }));
      const { tasks: closed } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { id: string; ownerSessionId: string }[] };
      expect(tasks).toEqual([{ sessionId: closed[0]!.ownerSessionId, taskId: closed[0]!.id }]);

      const board = clipboard();
      fireEvent.click(screen.getByRole("button", { name: "Copy as an update" }));
      expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
      expect(board.copied[0]).toContain("**Failed**\n- Move the list: No backup to restore from. (Writer, ");
      expect(board.copied[0]).toContain("**Decided**\n- Take a backup first? “Skip it, no time”");
      board.refuse = true;
      fireEvent.click(screen.getByRole("button", { name: "Copied" }));
      expect(((await screen.findByLabelText(/The browser didn’t allow copying/)) as HTMLTextAreaElement).value).toBe(board.copied[0]);

      const search = screen.getByRole("searchbox", { name: "Find a decision, a question or a task" });
      fireEvent.change(search, { target: { value: "BACKUP skip" } });
      expect((await part("Found")).getByText("“Skip it, no time”")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Failed" })).toBeNull();
      fireEvent.change(search, { target: { value: "umbrella" } });
      expect(screen.getByText("0 matches in the last 30 days.", { selector: ".of-history-sum" })).toBeTruthy();
      fireEvent.keyDown(search, { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: "Yesterday" }));

      // It is there at once on coming back, from the same day on, and nothing is read while it is left.
      await aWhile();
      go(true);
      asked.length = 0;
      await aWhile();
      expect(asked.filter((url) => /\/sessions(\?|$)|\/state/.test(url))).toEqual([]);
      go(false);
      expect(screen.getByRole("region", { name: "Failed" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Yesterday" }).getAttribute("aria-pressed")).toBe("true");
    }, 90_000);

    it("says so when a conversation can't be read, in the update too, and reads it on another try", async () => {
      const { app, show } = await open(mover());
      let broken = false;
      show((input, init) => (broken && String(input instanceof Request ? input.url : input).includes("/state") ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
      await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 });
      await moved();
      broken = true;
      view("History");
      expect(await screen.findByText(/couldn’t be read, so some of this may be missing/, {}, { timeout: 20_000 })).toBeTruthy();
      // The live list still knows the task, and that it failed.
      expect((await part("Failed")).getByText("Move the list")).toBeTruthy();
      const board = clipboard();
      fireEvent.click(screen.getByRole("button", { name: "Copy as an update" }));
      await screen.findByRole("button", { name: "Copied" });
      expect(board.copied[0]).toMatch(/^\*\*.+\*\*\n\n_\d+ conversations? couldn’t be read/);
      broken = false;
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.queryByText(/couldn’t be read/)).toBeNull(), { timeout: 10_000 });
    }, 90_000);

    it("opens after a reload on what it last told, and doesn't call an empty day empty before it has looked", async () => {
      browserKeeps();
      const { app, show } = await open(mover());
      const empty = show();
      expect(await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 })).toBeTruthy();
      await close(empty);
      const first = holding(app.fetcher, () => true);
      const page = show(first.through);
      await aMoment();
      expect(sketch()).toBeNull();
      expect(screen.getByText("Checking for anything new")).toBeTruthy();
      expect(screen.queryByText(/^Nothing here yet/)).toBeNull();
      first.letGo();
      expect(await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 })).toBeTruthy();

      await moved();
      view("History");
      await part("Failed");
      await close(page);
      const second = holding(app.fetcher, () => true);
      show(second.through);
      expect((await part("Decided")).getByText("“Skip it, no time”")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Reading your history" })).toBeNull();
      const board = clipboard();
      fireEvent.click(screen.getByRole("button", { name: "Copy as an update" }));
      await screen.findByRole("button", { name: "Copied" });
      expect(board.copied[0]).toContain("The newest was still being read");
      second.letGo();
      await waitFor(() => {
        fireEvent.click(screen.getByRole("button", { name: /^(Copied|Copy as an update)$/ }));
        expect(board.copied.at(-1)).not.toContain("The newest was still being read");
      }, { timeout: 20_000, interval: 500 });
    }, 120_000);

    it("shows another user nothing of the first one's history", async () => {
      const { app, show, Opened } = await open(mover());
      const page = show();
      await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 });
      await moved();
      view("History");
      expect((await part("Decided")).getByText("“Skip it, no time”")).toBeTruthy();
      // The host goes by who the request is from, not by what the page says.
      const asBob: typeof app.fetcher = (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-test-user", "bob");
        return app.fetcher(input, { ...init, headers });
      };
      page.rerender(<FlowProvider userId="bob" baseUrl="" fetcher={asBob}><Opened /></FlowProvider>);
      expect(screen.queryByText(/Skip it, no time|Move the/)).toBeNull();
      // Bob's own conversations are read to the end, and there are none.
      expect(await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 })).toBeTruthy();
      expect(screen.queryByText(/Skip it, no time|Move the/)).toBeNull();
    }, 90_000);

    it("stops reading when the page is left partway, and reads the rest on coming back", async () => {
      const { app, show } = await open(teamModel(() => say("Hello.")));
      // While `endless`, the list of conversations and each conversation go on for many pages, a step at a time.
      let endless: "/sessions" | "/state" | undefined;
      let step = gate();
      let read = 0;
      show(async (input, init) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
        if (endless === undefined || !url.pathname.endsWith(endless)) return app.fetcher(input, init);
        read += 1;
        await step.passed;
        const offset = Number(url.searchParams.get("offset") ?? 0);
        url.searchParams.set("offset", "0");
        const body = await (await app.fetcher(`${url.pathname}${url.search}`, init)).json();
        return Response.json(endless === "/state" ? { ...body, pagination: { ...body.pagination, hasMore: offset < 30, nextOffset: offset + 1 } } : body);
      });
      await screen.findByText(/^Nothing here yet/, {}, { timeout: 15_000 });
      view("Work");
      await request("Say hello");
      await screen.findByText("Hello.", {}, { timeout: 15_000 });
      await aWhile();
      for (const what of ["/state", "/sessions"] as const) {
        [endless, step, read] = [what, gate(), 0];
        view("History");
        await waitFor(() => expect(read).toBeGreaterThan(0), { timeout: 20_000 });
        go(true);
        const asked = read;
        step.open();
        await aWhile();
        expect(read).toBe(asked);
        endless = undefined;
        go(false);
        view("Work");
      }
      view("History");
      // Read to the end, a request without any task is no history.
      expect(await screen.findByText(/^Nothing here yet/, {}, { timeout: 20_000 })).toBeTruthy();
      expect(screen.queryByText(/couldn’t be read/)).toBeNull();
    }, 90_000);
  });
});
