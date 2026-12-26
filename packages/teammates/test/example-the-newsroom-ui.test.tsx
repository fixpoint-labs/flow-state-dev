/** The `the-newsroom` example plugin's screens, built as the page builds them, over the real host. The sidebar row starts the teammates. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { type Newsroom, PATIENCE } from "../../../plugins/the-newsroom/ui/rules";
import { callTool, closePlugins, loadScreen, type OpenedPlugin, openPlugin, say } from "./example-plugin-host";

const SLUG = "the-newsroom";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  await closePlugins();
});

type Turn = { readonly story: string; readonly prompt: string; readonly tools: readonly string[] };
/** A newsroom of models: each desk reads the story, does its one thing, then says it is done. `desks` overrides by the tool only that desk has. */
function staff(desks: Record<string, (turn: Turn) => GeneratorModelResult> = {}) {
  const starts: string[] = [];
  const back = (prompt: string) => prompt.includes("Sent back 1");
  const day = (prompt: string) => (back(prompt) ? "Thursday" : "Monday");
  const draft = (prompt: string) => ({ headline: `Library opens on ${day(prompt)}`, body: `The library opens on ${day(prompt)}. Everyone is welcome.` });
  const does: Record<string, (turn: Turn) => GeneratorModelResult> = {
    pitchNewsroomStory: ({ story }) => callTool("pitchNewsroomStory", { story, headline: "Library opens", angle: "It moved.", questions: ["When?"] }),
    fileNewsroomFacts: ({ story, prompt }) => callTool("fileNewsroomFacts", { story, facts: [{ text: `It opens on ${day(prompt)}.`, source: "https://library.example/notice" }], ...(back(prompt) ? { fix: "I read the new notice." } : {}) }),
    writeNewsroomDraft: ({ story, prompt }) => callTool("writeNewsroomDraft", { story, ...draft(prompt), ...(prompt.includes("own draft, to be checked") ? { fix: "Corrected the day." } : {}) }),
    passNewsroomCheck: ({ story, prompt }) =>
      back(prompt)
        ? callTool("passNewsroomCheck", { story, checks: [{ fact: "f1", holds: true, says: "Opening: Thursday" }] })
        : callTool("sendNewsroomStoryBack", { story, to: prompt.includes("own draft, to be checked") ? "write" : "report", problems: [{ quote: "opens on Monday", reason: "The notice says Thursday." }] }),
    finishNewsroomCopy: ({ story, prompt }) => callTool("finishNewsroomCopy", { story, ...draft(prompt) }),
    ...desks,
  };
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const tools = (options.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const messages = options.messages as { role: string; content: unknown }[];
    const prompt = messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    const answers = messages.slice(messages.map((m) => m.role).lastIndexOf("user")).filter((m) => m.role === "tool").length;
    const story = /story (newsroom-[0-9a-f]+)/.exec(prompt)![1]!;
    const desk = Object.keys(does).find((name) => tools.includes(name))!;
    if (answers === 0) {
      starts.push(desk);
      return callTool("readNewsroomStory", { story });
    }
    return answers === 1 ? does[desk]!({ story, prompt, tools }) : say("My part is done.");
  };
  const model: GeneratorModel = { modelId: "scripted/newsroom", generate: step, generateStep: step };
  return { model: Object.assign(() => model, { resolveId: (id: string) => id }) as ModelResolver, starts };
}

/** `model`, which answers nothing until `release`. Like a real one, it gives up when its turn is stopped. */
function held(model: ModelResolver) {
  let release = () => {};
  const free = new Promise<void>((done) => (release = done));
  const base = (model as unknown as () => GeneratorModel)();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    await Promise.race([free, new Promise((_, no) => options.signal?.addEventListener("abort", () => no(options.signal!.reason), { once: true }))]);
    return base.generateStep!(options);
  };
  return { model: Object.assign(() => ({ ...base, generate: step, generateStep: step }), { resolveId: (id: string) => id }) as ModelResolver, release: () => release() };
}

async function open(model?: ModelResolver) {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model }), loadScreen<{ openTeammate?: (id: string) => void }>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const window = (host: OpenedPlugin = app, openTeammate?: (id: string) => void) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={host.fetcher}>
        <Launch />
        <Sheet openTeammate={openTeammate} />
      </FlowProvider>,
    );
  const stories = async (host: OpenedPlugin = app) => ((await host.client().view(viewRef(SLUG, "show"), {} as never)).value as Newsroom).stories;
  return { app, window, stories };
}
const sendIn = async (tip = "The library moved") => {
  fireEvent.click(await screen.findByLabelText("Write it for me"));
  fireEvent.change(screen.getByLabelText("What should it say?"), { target: { value: tip } });
  fireEvent.click(screen.getByRole("button", { name: "Write it" }));
};
const LONG = { timeout: 25_000 };

describe("the-newsroom screens", () => {
  it("corrects the user's own draft without being asked twice: what changed, why, and the source's own words", async () => {
    const { model, starts } = staff();
    const { window } = await open(model);
    window();
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: "The library opens on Monday. Everyone is welcome." } });
    fireEvent.click(screen.getByRole("button", { name: "Check it" }));
    await screen.findByRole("button", { name: "Copy with sources" }, LONG);
    const text = screen.getByRole("article", { name: "The text" });
    expect([...text.querySelectorAll("del")].map((one) => one.textContent)).toContain("Monday.");
    expect([...text.querySelectorAll("ins")].map((one) => one.textContent)).toContain("Thursday.");
    expect(screen.getByText("The notice says Thursday.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Facts" })).getByText("Opening: Thursday")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show changes to your draft"));
    expect(text.querySelector("del")).toBeNull();
    expect(text.textContent).toContain("The library opens on Thursday.");
    // Nobody planned or wrote it again: it was looked up, checked, corrected once and checked again.
    expect(starts).toEqual(["fileNewsroomFacts", "passNewsroomCheck", "writeNewsroomDraft", "passNewsroomCheck", "finishNewsroomCopy"]);
  }, 40_000);

  it("has the fact-checker send a story back to the reporter by itself, and finishes it fixed", async () => {
    const { model, starts } = staff();
    const { window, stories } = await open(model);
    window();
    await sendIn();
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }, LONG).then(() => screen.getByRole("button", { name: "Ask for a change" })));
    const slip = within(screen.getByRole("list", { name: "Sent back" }));
    expect(slip.getByText("Fact-checker sent it back to Reporter")).toBeTruthy();
    expect(slip.getByText("opens on Monday")).toBeTruthy();
    expect(slip.getByText("The notice says Thursday.")).toBeTruthy();
    expect(slip.getByText(/I read the new notice/)).toBeTruthy();
    expect(screen.getByRole("article", { name: "The text" }).textContent).toContain("The library opens on Thursday.");
    // Each desk was started once for each time it had the story. The row and the sheet both could have.
    expect(starts).toEqual(["pitchNewsroomStory", "fileNewsroomFacts", "writeNewsroomDraft", "passNewsroomCheck", "fileNewsroomFacts", "writeNewsroomDraft", "passNewsroomCheck", "finishNewsroomCopy"]);
    expect((await stories())[0]).toMatchObject({ place: "done" });
    // The user's own send-back starts the desk they chose.
    fireEvent.change(screen.getByLabelText("What should change?"), { target: { value: "Say where it is." } });
    fireEvent.click(screen.getByRole("button", { name: "Send it back to Story writer" }));
    expect(await screen.findByText("You sent it back to Story writer", undefined, { timeout: 5_000 })).toBeTruthy();
  }, 40_000);

  it("reminds a teammate that only talks, then says so and lets the user try again", async () => {
    let talks = true;
    const { model, starts } = staff({ pitchNewsroomStory: ({ story }) => (talks ? say("What a lovely tip.") : callTool("pitchNewsroomStory", { story, headline: "Library opens", angle: "It moved.", questions: ["When?"] })), fileNewsroomFacts: () => say("Hm.") });
    const { window } = await open(model);
    window();
    await sendIn();
    expect(await screen.findByText("It said: What a lovely tip.", undefined, LONG)).toBeTruthy();
    expect(starts).toEqual(["pitchNewsroomStory", "pitchNewsroomStory"]);
    await waitFor(() => expect(screen.getAllByText("Pitch editor got stuck").length).toBeGreaterThan(1), { timeout: 5_000 });
    talks = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(starts).toContain("fileNewsroomFacts"), LONG);
  }, 40_000);

  it("goes on after a restart from the desk it was on, and two windows start it once", async () => {
    const { model, starts } = staff();
    const { app, window, stories } = await open(model);
    // Sent in with no window open: it waits.
    await (await app.client().flow(SLUG).send("edit", { edit: { do: "send", id: "newsroom-0a", kind: "update", tip: "The library moved" } }, { sessionId: "from-elsewhere" })).result();
    const again = await app.restart();
    expect((await stories(again))[0]).toMatchObject({ place: "pitch", run: null });
    expect(starts).toEqual([]);
    window(again);
    window(again);
    await waitFor(async () => expect((await stories(again))[0]).toMatchObject({ place: "done" }), LONG);
    expect(starts).toHaveLength(8);
  }, 40_000);

  it("stops a story, leaves it alone, and carries on when told", async () => {
    const { model: slow, release } = held(staff().model);
    const { app, window, stories } = await open(slow);
    const opened: string[] = [];
    window(undefined, (id) => opened.push(id));
    await sendIn();
    await screen.findByText("Pitch editor is finding the angle", undefined, LONG);
    fireEvent.click(screen.getByRole("button", { name: "Open Pitch editor" }));
    expect(opened).toEqual(["teammates.the-newsroom-pitch"]);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect((await screen.findAllByText("You stopped it at Pitch editor")).length).toBeGreaterThan(0);
    // The teammate's own turn ends too, not only the words on the screen.
    const { flow, requestId } = (await stories())[0]!.run!.sent!;
    await waitFor(async () => expect((await app.client().flow(flow).request(requestId).status()).status).toBe("aborted"), { timeout: 5_000 });
    await act(async () => release());
    expect((await stories())[0]).toMatchObject({ place: "pitch", halt: { by: "you" } });
    fireEvent.click(screen.getByRole("button", { name: "Carry on" }));
    await waitFor(async () => expect((await stories())[0]!.place).not.toBe("pitch"), LONG);
  }, 40_000);

  it("finds the turn a closed window had sent, and doesn't start the desk again", async () => {
    const { model, starts } = staff();
    const { model: slow, release } = held(model);
    const { app, window, stories } = await open(slow);
    const client = app.client();
    const edit = async (one: object) => (await client.flow(SLUG).send("edit", { edit: one }, { sessionId: "closed-window" })).result();
    const id = "newsroom-0b";
    // All a window does up to the moment it closes: it claimed the desk and sent the turn, and never said so.
    await edit({ do: "send", id, kind: "update", tip: "The library moved" });
    await edit({ do: "take", id, landing: 1, after: null });
    const worker = "teammates.the-newsroom-pitch";
    const flow = ((await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[]).find((one) => one.id === worker)!.flow;
    await client.flow(flow).createSession({ sessionId: `${id}-pitch`, state: { workerId: worker } });
    await client.flow(flow).send("respond", { message: `A story is on your desk (story ${id}).` }, { sessionId: `${id}-pitch`, requestId: `${id}-1-1` });
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + PATIENCE + 1_000);
    window();
    await waitFor(async () => expect((await stories())[0]!.run?.sent).toEqual({ flow, requestId: `${id}-1-1` }), LONG);
    release();
    await waitFor(async () => expect((await stories())[0]!.place).toBe("done"), LONG);
    expect(starts.filter((desk) => desk === "pitchNewsroomStory")).toHaveLength(1);
  }, 40_000);

  it("ends the old turn when a stop is taken back before the sidebar row saw it", async () => {
    const { model: slow, release } = held(staff().model);
    const { app, window, stories } = await open(slow);
    window();
    await sendIn();
    await screen.findByText("Pitch editor is finding the angle", undefined, LONG);
    const { id, run } = (await stories())[0]!;
    const { flow, requestId } = run!.sent!;
    const edit = async (one: object) => (await app.client().flow(SLUG).send("edit", { edit: one }, { sessionId: "elsewhere" })).result();
    await edit({ do: "stop", id });
    await edit({ do: "resume", id });
    await waitFor(async () => expect((await app.client().flow(flow).request(requestId).status()).status).toBe("aborted"), LONG);
    release();
    await waitFor(async () => expect((await stories())[0]!.place).toBe("done"), LONG);
  }, 40_000);

  it("opens on a labelled sample that sends itself back, stores nothing, and gives way to the first real story", async () => {
    const { window, stories } = await open(staff({ pitchNewsroomStory: () => say("Hm.") }).model);
    window();
    expect(await screen.findByText("Sample.")).toBeTruthy();
    expect(await screen.findByText("Fact-checker sent it back to Story writer", undefined, { timeout: 3_000 })).toBeTruthy();
    expect([...document.querySelectorAll("mark")].map((one) => one.textContent)).toEqual(["5 times faster", "included in every plan"]);
    expect(await stories()).toEqual([]);
    await sendIn("A real one");
    fireEvent.click(await screen.findByRole("button", { name: "← All texts" }));
    expect(await screen.findByRole("button", { name: /A real one/ })).toBeTruthy();
    expect(screen.queryByText("Sample.")).toBeNull();
    // What was sent in doesn't come back as half-written.
    expect((screen.getByLabelText("What should it say?") as HTMLTextAreaElement).value).toBe("");
  }, 20_000);

  it("keeps the last stories on screen when Teammates stops answering", async () => {
    const { app, window } = await open(staff({ pitchNewsroomStory: () => say("Hm.") }).model);
    let down = false;
    window({ ...app, fetcher: ((input, init) => (down ? Promise.reject(new Error("offline")) : app.fetcher(input, init))) as typeof fetch });
    await sendIn();
    await screen.findByRole("button", { name: "← All texts" });
    down = true;
    expect(await screen.findByText(/This may be out of date/, undefined, { timeout: 8_000 })).toBeTruthy();
    expect(screen.getAllByText("The library moved").length).toBeGreaterThan(0);
  }, 20_000);
});
