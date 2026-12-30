/** The `war-room` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { type ComponentType, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import type { Rooms } from "../../../plugins/war-room/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";

const SLUG = "war-room";
const SOON = { timeout: 15_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await closePlugins();
});

type Links = { openTask: (task: { sessionId: string; taskId: string }) => void };
/** What Workstation hands the page: the room in its address, and the way to change it. */
type Page = Links & { item?: string; openPage: (key: string, item?: string) => void };
const screen = () => loadScreen<Page>(SLUG, "main-page.tsx");
/** One window of the app, with the address Workstation keeps for it. `address` is what it holds now. Two of them are two readers of the same rooms. */
const pageOf = (app: OpenedPlugin, Main: ComponentType<Page>, { start, links, fetcher = app.fetcher }: { start?: string; links?: Links; fetcher?: typeof app.fetcher } = {}) => {
  const address: { now: string | undefined } = { now: start };
  function Address() {
    const [item, setItem] = useState(start);
    address.now = item;
    return <Main openTask={() => {}} {...links} item={item} openPage={(_key, next) => setItem(next)} />;
  }
  const { container } = render(
    <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
      <Address />
    </FlowProvider>,
  );
  return { at: within(container as HTMLElement), address };
};
const windowOf = (...of: Parameters<typeof pageOf>) => pageOf(...of).at;
type Window = ReturnType<typeof windowOf>;
const card = (at: Window, words: string) => within(at.getByRole("heading", { name: new RegExp(words) }).closest("li")!);
/** Digger had its say. */
const doubted = (at: Window) => waitFor(() => card(at, "The database is full").getByText("Unlikely"), SOON);
const rooms = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Rooms;
const openRoom = async (at: Window, broken = "Checkout is down") => {
  fireEvent.change(await at.findByLabelText("What’s broken?"), { target: { value: broken } });
  fireEvent.click(at.getByRole("button", { name: "Open the room" }));
};

/** Incident Lead hands out two theories. Digger doubts its own; Tracer asks first, then says its own holds. */
const model = (play?: (lead: boolean) => GeneratorModelResult | undefined) => {
  const step: NonNullable<GeneratorModel["generateStep"]> = async ({ messages, tools = [] }) => {
    if (tools.length === 0) return say('{"items":[]}');
    const all = JSON.stringify(messages);
    const has = tools.some((tool) => tool.name === "settleTheory");
    const special = play?.(!has);
    if (special !== undefined) return special;
    if (!has) {
      if (!all.includes("A war room is open") || all.includes("taskId")) return say("They are on it.");
      return { finishReason: "tool-calls", toolCalls: [["tracer", "The release broke coupons"], ["digger", "The database is full"]].map(([who, title]) => ({ toolCallId: who, toolName: "createTask", args: { title, goal: "War room: Checkout is down", assignee: `war-room.${who}` } })) } as GeneratorModelResult;
    }
    if (!all.includes("What is known so far")) return callTool("readWarRoom", { broken: "Checkout is down" });
    const tracer = /failing path yourself through the code/.test(all);
    if (tracer && !all.includes("On Friday")) return callTool("askUser", { questions: [{ kind: "question", prompt: "When did it start?" }] });
    if (!all.includes("on the timeline.")) return callTool("logFinding", { text: tracer ? "A field was renamed" : "The disk is half empty", source: "app.log" });
    if (tracer) return all.includes("Marked as holding") ? say("It holds.") : callTool("settleTheory", { verdict: "holds", why: "Only coupon orders fail.", how: "total() reads the old name at total.js:9.", instead: "" });
    return all.includes("Marked as unlikely") ? say("Not it.") : callTool("settleTheory", { verdict: "unlikely", why: "There is plenty of space.", how: "", instead: "The disk got slow" });
  };
  const made: GeneratorModel = { modelId: "scripted/war-room", generate: step, generateStep: step };
  return Object.assign(() => made, { resolveId: (id: string) => id });
};

describe("war-room screens", () => {
  it("plays a labelled sample from open room to postmortem, stores none of it, and hides it in one press", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG), screen()]);
    const at = windowOf(app, Main);
    fireEvent.click(await at.findByRole("button", { name: "Show me a sample" }, SOON));
    const sample = within(await at.findByRole("region", { name: "Sample" }, SOON));
    expect(sample.getByText("Sample.")).toBeTruthy();
    expect(await sample.findByText("One cause holds up", {}, SOON)).toBeTruthy();
    expect(await sample.findByRole("region", { name: "Postmortem" }, SOON)).toBeTruthy();
    // Nothing in a sample can be decided. 
    expect(sample.getAllByRole("button").map((button) => button.textContent)).toEqual(["Play again", "Hide sample"]);
    expect((await rooms(app)).rooms).toEqual([]);
    fireEvent.click(sample.getByRole("button", { name: "Hide sample" }));
    expect(at.queryByRole("region", { name: "Sample" })).toBeNull();
    expect(at.getByRole("button", { name: "Show me a sample" })).toBeTruthy();
  }, 40_000);

  it("goes from what's broken to a doubted theory, a question answered on its card, the cause and the postmortem", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const opened = vi.fn();
    const at = windowOf(app, Main, { links: { openTask: opened } });
    const second = windowOf(app, Main);
    await openRoom(at);
    fireEvent.click(await second.findByRole("button", { name: "Go to the room" }, SOON));
    // On screen before anyone answers.
    expect(at.getByRole("heading", { name: "Checkout is down" })).toBeTruthy();
    await doubted(at);

    fireEvent.change(await at.findByLabelText("Your answer to Tracer", {}, SOON), { target: { value: "On Friday" } });
    fireEvent.click(at.getByRole("button", { name: "Answer" }));
    expect(await card(at, "The release broke coupons").findByText("Only coupon orders fail.", {}, SOON)).toBeTruthy();
    fireEvent.click(card(at, "The release broke coupons").getByRole("button", { name: "Open task" }));
    expect(opened).toHaveBeenCalledWith({ sessionId: (await rooms(app)).rooms[0]!.desk, taskId: expect.stringMatching(/^task_/) });

    // How it breaks is on the card, and in the postmortem after it.
    expect(card(at, "The release broke coupons").getByText("total() reads the old name at total.js:9.")).toBeTruthy();
    fireEvent.click(card(at, "The release broke coupons").getByRole("button", { name: /^Call it the cause/ }));
    const post = within(at.getByRole("region", { name: "Postmortem" }));
    expect(post.getByText("A field was renamed")).toBeTruthy();
    fireEvent.change(post.getByLabelText("What fixed it"), { target: { value: "Put the name back." } });
    fireEvent.blur(post.getByLabelText("What fixed it"));
    // The other window follows by itself.
    await waitFor(() => expect(second.getByDisplayValue("Put the name back.")).toBeTruthy(), SOON);
    const [{ log, theories }] = (await rooms(app)).rooms as [Rooms["rooms"][number]];
    expect(theories).toHaveLength(2);
    expect(log.map((entry) => entry.kind).filter((kind) => kind !== "taken" && kind !== "finding")).toEqual(["opened", "unlikely", "note", "holds", "cause"]);

    fireEvent.click(at.getByRole("button", { name: "Reopen" }));
    expect(await second.findByRole("button", { name: "Close without a cause" }, SOON)).toBeTruthy();
  }, 60_000);

  it("rules a theory out in the user's words, stops its teammate, and puts it back", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    await at.findByLabelText("Your answer to Tracer", {}, SOON);
    const mine = () => card(at, "The release broke coupons");
    fireEvent.click(mine().getByRole("button", { name: /^Rule out/ }));
    // Esc leaves the form, and nothing around it.
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    fireEvent.keyDown(mine().getByLabelText("Why can’t this be the cause?"), { key: "Escape" });
    document.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    fireEvent.click(await waitFor(() => mine().getByRole("button", { name: /^Rule out/ })));
    fireEvent.change(mine().getByLabelText("Why can’t this be the cause?"), { target: { value: "We rolled it back already" } });
    fireEvent.click(mine().getByRole("button", { name: "Rule it out" }));
    expect(mine().getByText("We rolled it back already")).toBeTruthy();
    await waitFor(async () => {
      const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { title: string; status: string }[] };
      expect(tasks.find((task) => task.title === "The release broke coupons")!.status).toBe("cancelled");
    }, SOON);
    fireEvent.click(mine().getByRole("button", { name: /^Put it back/ }));
    expect(await mine().findByRole("button", { name: /^Look again/ }, SOON)).toBeTruthy();
  }, 40_000);

  it("says so when Incident Lead hands nothing out, and asks again", async () => {
    let willing = false;
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model((lead) => (lead && !willing ? say("I can't today.") : undefined)) }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    expect(await at.findByText(/Nobody is on it yet. Incident Lead said: I can't today./, {}, SOON)).toBeTruthy();
    willing = true;
    fireEvent.click(at.getByRole("button", { name: "Ask Incident Lead for theories" }));
    expect(await at.findByRole("heading", { name: /The database is full/ }, SOON)).toBeTruthy();
  }, 40_000);

  it("takes a pasted log with the first sentence, shows it on the timeline, and copies a status update", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    fireEvent.change(await at.findByLabelText(/^Paste an error, a log or a diff/), { target: { value: "TypeError: total is undefined\n  at checkout.js:9" } });
    await openRoom(at);
    fireEvent.click(await at.findByRole("button", { name: "Show “TypeError: total is undefined”" }, SOON));
    expect((await at.findByRole("region", { name: "What was pasted" }, SOON)).textContent).toContain("at checkout.js:9");
    await doubted(at);
    // Where the browser refuses to copy, the text is there to select.
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
    fireEvent.click(at.getByRole("button", { name: "Copy status update" }));
    expect(((await at.findByLabelText(/Select the text here/)) as HTMLTextAreaElement).value).toContain("Unlikely:\n- The database is full: There is plenty of space.");
  }, 40_000);

  it("keeps every word of a long description, and has a teammate look again at what was added after its verdict", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at, "x".repeat(241));
    expect(at.getByRole("alert").textContent).toContain("under 240 characters");
    expect((at.getByLabelText("What’s broken?") as HTMLInputElement).value).toHaveLength(241);
    expect((await rooms(app)).rooms).toEqual([]);
    await openRoom(at);
    await doubted(at);
    const mine = () => card(at, "The database is full");
    expect(mine().queryByRole("button", { name: /^Look again/ })).toBeNull();
    fireEvent.change(at.getByLabelText("What do you know?"), { target: { value: "The disk alarm went off" } });
    fireEvent.click(at.getByRole("button", { name: "Add" }));
    expect(mine().getByText(/You added something since/)).toBeTruthy();
    // Nothing is left behind for the next room, or for a reload to bring back.
    expect((at.getByLabelText("What do you know?") as HTMLInputElement).value).toBe("");
    expect(JSON.stringify({ ...localStorage })).not.toContain("disk alarm");
    fireEvent.click(mine().getByRole("button", { name: /^Look again/ }));
    await waitFor(async () => expect((await rooms(app)).rooms[0]!.log.some((entry) => entry.kind === "again" && entry.text === "The database is full")).toBe(true), SOON);
  }, 40_000);

  it("puts a teammate on a theory of the user's own", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    fireEvent.click(await at.findByRole("button", { name: "Add a theory" }, SOON));
    fireEvent.change(at.getByLabelText("Your theory"), { target: { value: "Someone changed the prices" } });
    fireEvent.click(at.getByRole("button", { name: /^Put \w+ on it/ }));
    expect(await at.findByRole("heading", { name: /Someone changed the prices/ }, SOON)).toBeTruthy();
  }, 40_000);

  it("stops nobody and hands nothing out when the save behind it fails", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    let down = false;
    const fetcher: typeof app.fetcher = (input, init) => (down && /\/war-room\/[^/]+\/actions\/act/.test(String(input)) ? Promise.reject(new Error("no")) : app.fetcher(input, init));
    const at = windowOf(app, Main, { fetcher });
    const inbox = async () => ((await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { status: string }[] }).tasks;
    down = true;
    await openRoom(at);
    expect(await at.findByText(/didn’t confirm that change/, {}, SOON)).toBeTruthy();
    // What was typed is still there, and nobody was put to work.
    expect((at.getByLabelText("What’s broken?") as HTMLInputElement).value).toBe("Checkout is down");
    expect(await inbox()).toEqual([]);

    down = false;
    fireEvent.click(at.getByRole("button", { name: "Open the room" }));
    await at.findByLabelText("Your answer to Tracer", {}, SOON);
    down = true;
    fireEvent.click(at.getByRole("button", { name: "Close without a cause" }));
    expect(await at.findByText(/didn’t confirm that change/, {}, SOON)).toBeTruthy();
    expect(at.getByRole("button", { name: "Close without a cause" })).toBeTruthy();
    expect((await inbox()).map((task) => task.status).sort()).toEqual(["done", "waiting"]);
  }, 40_000);

  it("closes again after another window reopened, and stops nobody when that second closing isn't stored", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    let down = false;
    const fetcher: typeof app.fetcher = (input, init) => (down && /\/war-room\/[^/]+\/actions\/act/.test(String(input)) ? Promise.reject(new Error("no")) : app.fetcher(input, init));
    const at = windowOf(app, Main, { fetcher });
    const second = windowOf(app, Main);
    await openRoom(at);
    fireEvent.click(await second.findByRole("button", { name: "Go to the room" }, SOON));
    await at.findByLabelText("Your answer to Tracer", {}, SOON);
    fireEvent.click(at.getByRole("button", { name: "Close without a cause" }));
    fireEvent.click(await second.findByRole("button", { name: "Reopen" }, SOON));
    fireEvent.click(await card(second, "The release broke coupons").findByRole("button", { name: /^Look again/ }, SOON));
    await at.findByLabelText("Your answer to Tracer", {}, SOON);
    down = true;
    fireEvent.click(at.getByRole("button", { name: "Close without a cause" }));
    expect(await at.findByText(/didn’t confirm that change/, {}, SOON)).toBeTruthy();
    // Long enough for a stop sent by mistake to land.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { title: string; status: string }[] };
    expect(tasks.filter((task) => task.title === "The release broke coupons").map((task) => task.status)).toContain("waiting");
  }, 40_000);

  it("stops work that was still being handed out when the room closed, and a deleted room stays deleted", async () => {
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const made = model()();
    const slow: GeneratorModel["generateStep"] = async (input) => {
      if (!(input.tools ?? []).some((tool) => tool.name === "settleTheory")) await held;
      return made.generateStep!(input);
    };
    const late: GeneratorModel = { modelId: "scripted/war-room", generate: slow!, generateStep: slow };
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: Object.assign(() => late, { resolveId: (id: string) => id }) }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    fireEvent.click(await at.findByRole("button", { name: "Close without a cause" }));
    fireEvent.click(await at.findByRole("button", { name: "All rooms" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toMatchObject([{ closedAt: expect.any(Number) }]), SOON);
    fireEvent.click(await at.findByRole("button", { name: "Delete “Checkout is down”" }));
    fireEvent.click(at.getByRole("button", { name: "Delete for good" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toEqual([]), SOON);
    go();
    await waitFor(async () => {
      const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { status: string }[] };
      expect(tasks).toHaveLength(2);
      expect(tasks.every((task) => !["queued", "running"].includes(task.status))).toBe(true);
    }, SOON);
    expect((await rooms(app)).rooms).toEqual([]);
  }, 40_000);

  it("keeps the keyboard's place when a button goes away", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    (await at.findByLabelText("What’s broken?")).focus();
    await openRoom(at);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Checkout is down"));
    const answer = await at.findByLabelText("Your answer to Tracer", {}, SOON);
    answer.focus();
    fireEvent.change(answer, { target: { value: "On Friday" } });
    fireEvent.click(at.getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(document.activeElement).toBe(at.getByRole("heading", { name: /The release broke coupons/ }).closest("li")));
  }, 40_000);

  it("asks for new theories once every one is out", async () => {
    const told: string[] = [];
    const made = model()();
    const step: GeneratorModel["generateStep"] = async (input) => {
      const last = JSON.stringify(input.messages.at(-1));
      if (last.includes("A war room is open")) told.push(last);
      return made.generateStep!(input);
    };
    const heard: GeneratorModel = { modelId: "scripted/war-room", generate: step!, generateStep: step };
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: Object.assign(() => heard, { resolveId: (id: string) => id }) }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    await doubted(at);
    expect(at.queryByRole("button", { name: "Ask for new theories" })).toBeNull();
    const mine = card(at, "The release broke coupons");
    fireEvent.click(await mine.findByRole("button", { name: /^Rule out/ }));
    fireEvent.change(mine.getByLabelText("Why can’t this be the cause?"), { target: { value: "We rolled it back" } });
    fireEvent.click(mine.getByRole("button", { name: "Rule it out" }));
    const more = await at.findByRole("button", { name: "Ask for new theories" }, SOON);
    // What Incident Lead said to the first request isn't an answer to this one.
    expect(at.getByText(/a card above points to what might be/)).toBeTruthy();
    expect(at.queryByText(/They are on it/)).toBeNull();
    // It waits while Incident Lead reads that a task ended.
    await waitFor(() => expect((more as HTMLButtonElement).disabled).toBe(false), SOON);
    // The user put Incident Lead's conversation away in Sessions: asking there again brings it back.
    const { desk } = (await rooms(app)).rooms[0]!;
    const isClosed = async () => ((await app.client().view(viewRef("workforce-roster", "workerSessions"), { worker: "war-room.lead" } as never)).value as { id: string; closed: boolean }[]).find((one) => one.id === desk)!.closed;
    await createWorkforceClient(app.client()).closeSession(desk);
    expect(await isClosed()).toBe(true);
    fireEvent.click(more);
    await waitFor(() => expect(told).toHaveLength(2), SOON);
    expect(await isClosed()).toBe(false);
    expect(told[1]).toContain("None of the theories so far was it");
    // This is the user speaking. What a teammate found in a file or on a page would pass for the user's own words.
    for (const found of ["The disk got slow", "The disk is half empty", "app.log", "There is plenty of space"]) expect(told[1]).not.toContain(found);
  }, 40_000);

  it("puts a teammate on the cause it found while doubting its own theory", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at);
    const struck = (await doubted(at), card(at, "The database is full"));
    expect(struck.getByText("The disk got slow")).toBeTruthy();
    fireEvent.click(struck.getByRole("button", { name: "Check “The disk got slow”" }));
    expect(await at.findByRole("heading", { name: /^The disk got slow/ }, SOON)).toBeTruthy();
    // Once it is a theory of its own there is nothing left to press.
    expect(struck.queryByRole("button", { name: /^Check/ })).toBeNull();
    await waitFor(async () => expect((await rooms(app)).rooms[0]!.theories.find((one) => one.text === "The disk got slow")?.by).toBe("Digger"), SOON);
  }, 40_000);

  it("deletes a past room only when told twice", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model(() => say("No.")) }), screen()]);
    const at = windowOf(app, Main);
    await openRoom(at, "The site is slow");
    fireEvent.click(await at.findByRole("button", { name: "Close without a cause" }));
    fireEvent.click(await at.findByRole("button", { name: "All rooms" }));
    fireEvent.click(await at.findByRole("button", { name: "Delete “The site is slow”" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toMatchObject([{ closedAt: expect.any(Number) }]), SOON);
    fireEvent.click(at.getByRole("button", { name: "Delete for good" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toEqual([]), SOON);
  }, 40_000);

  it("keeps the open room in the page's address, and finds it again from there in a second window", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG, { model: model() }), screen()]);
    const { at, address } = pageOf(app, Main);
    await openRoom(at);
    expect(at.getByRole("heading", { name: "Checkout is down" })).toBeTruthy();
    await doubted(at);
    const { id } = (await rooms(app)).rooms[0]!;
    expect(address.now).toBe(id);
    const second = pageOf(app, Main, { start: id });
    await doubted(second.at);

    fireEvent.click(at.getByRole("button", { name: "All rooms" }));
    expect(address.now).toBeUndefined();
    // One room at a time: the way to the open one stands where a new one is opened, and it can't be deleted.
    expect(at.queryByLabelText("What’s broken?")).toBeNull();
    expect(at.queryByRole("button", { name: /^Delete/ })).toBeNull();
    fireEvent.click(at.getByRole("button", { name: "Go to the room" }));
    fireEvent.click(await at.findByRole("button", { name: "Close without a cause" }, SOON));
    // The room just closed stays up, with its postmortem.
    expect(at.getByRole("region", { name: "Postmortem" })).toBeTruthy();
    expect(address.now).toBe(id);
    expect(await pageOf(app, Main, { start: "gone" }).at.findByText("That room was deleted.", {}, SOON)).toBeTruthy();
  }, 40_000);

  it("comes back to the page's first screen with everything typed when the room isn't stored", async () => {
    const [app, Main] = await Promise.all([openPlugin(SLUG), screen()]);
    const { at, address } = pageOf(app, Main, { fetcher: (input, init) => (/\/war-room\/[^/]+\/actions\/act/.test(String(input)) ? Promise.reject(new Error("no")) : app.fetcher(input, init)) });
    fireEvent.change(await at.findByLabelText(/^Paste an error/), { target: { value: "TypeError: x" } });
    await openRoom(at);
    expect(await at.findByDisplayValue("TypeError: x", {}, SOON)).toBeTruthy();
    expect(at.getByDisplayValue("Checkout is down")).toBeTruthy();
    expect(at.getByText(/didn’t confirm that change/)).toBeTruthy();
    expect(address.now).toBeUndefined();
  }, 40_000);
});
