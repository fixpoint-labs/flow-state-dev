/** The `war-room` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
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

type Links = { openTask?: (task: { sessionId: string; taskId: string }) => void };
const screens = () => Promise.all([loadScreen<Links>(SLUG, "room-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
/** One window of the app. Two of them are two readers of the same rooms. */
const windowOf = (app: OpenedPlugin, [Sheet, Launch]: Awaited<ReturnType<typeof screens>>, links: Links = {}) => {
  const { container } = render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Launch />
      <Sheet {...links} />
    </FlowProvider>,
  );
  return within(container as HTMLElement);
};
type Window = ReturnType<typeof windowOf>;
const card = (at: Window, words: string) => within(at.getByRole("heading", { name: new RegExp(words) }).closest("li")!);
const rooms = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Rooms;
const openRoom = async (at: Window, broken = "Checkout is down") => {
  fireEvent.change(await at.findByLabelText("What’s broken?"), { target: { value: broken } });
  fireEvent.click(at.getByRole("button", { name: "Open the room" }));
};

/** Chief of Staff hands out two theories. Digger strikes its own; Tracer asks first, then says its own holds. */
const model = (play?: (chief: boolean) => GeneratorModelResult | undefined) => {
  const step: NonNullable<GeneratorModel["generateStep"]> = async ({ messages, tools = [] }) => {
    if (tools.length === 0) return say('{"items":[]}');
    const all = JSON.stringify(messages);
    const has = tools.some((tool) => tool.name === "settleTheory");
    const special = play?.(!has);
    if (special !== undefined) return special;
    if (!has) {
      if (!all.includes("A war room is open") || all.includes("taskId")) return say("They are on it.");
      return { finishReason: "tool-calls", toolCalls: [["tracer", "The release broke coupons"], ["digger", "The database is full"]].map(([who, title]) => ({ toolCallId: who, toolName: "createTask", args: { title, goal: "War room: Checkout is down", assignee: `teammates.war-room-${who}` } })) } as GeneratorModelResult;
    }
    if (!all.includes("What is known so far")) return callTool("readWarRoom", { broken: "Checkout is down" });
    const tracer = /Follow the failing path/.test(all);
    if (tracer && !all.includes("On Friday")) return callTool("askUser", { questions: [{ kind: "question", prompt: "When did it start?" }] });
    if (!all.includes("on the timeline.")) return callTool("logFinding", { text: tracer ? "A field was renamed" : "The disk is half empty", source: "app.log" });
    if (tracer) return all.includes("Marked as holding") ? say("It holds.") : callTool("settleTheory", { verdict: "holds", why: "Only coupon orders fail." });
    return all.includes("is struck out") ? say("Not it.") : callTool("settleTheory", { verdict: "ruled out", why: "There is plenty of space." });
  };
  const made: GeneratorModel = { modelId: "scripted/war-room", generate: step, generateStep: step };
  return Object.assign(() => made, { resolveId: (id: string) => id });
};

describe("war-room screens", () => {
  it("plays a labelled sample from open room to postmortem, stores none of it, and hides it in one press", async () => {
    const [app, built] = await Promise.all([openPlugin(SLUG), screens()]);
    const at = windowOf(app, built);
    const sample = within(await at.findByRole("region", { name: "Sample" }, SOON));
    expect(sample.getByText("Sample.")).toBeTruthy();
    expect(await sample.findByText("One left standing", {}, SOON)).toBeTruthy();
    expect(await sample.findByRole("region", { name: "Postmortem" }, SOON)).toBeTruthy();
    // Nothing in a sample can be pressed but the playing itself.
    expect(sample.getAllByRole("button").map((button) => button.textContent)).toEqual(["Play again", "Hide sample"]);
    expect((await rooms(app)).rooms).toEqual([]);
    fireEvent.click(sample.getByRole("button", { name: "Hide sample" }));
    expect(at.queryByRole("region", { name: "Sample" })).toBeNull();
    expect(at.getByRole("button", { name: "Show me a sample" })).toBeTruthy();
  }, 40_000);

  it("goes from what's broken to struck theories, a question answered on its card, the cause and the postmortem", async () => {
    const [app, built] = await Promise.all([openPlugin(SLUG, { model: model() }), screens()]);
    const opened = vi.fn();
    const at = windowOf(app, built, { openTask: opened });
    const second = windowOf(app, built);
    await openRoom(at);
    // On screen before anyone answers.
    expect(at.getByRole("heading", { name: "Checkout is down" })).toBeTruthy();
    expect(await at.findByRole("heading", { name: "The database is full (ruled out)" }, SOON)).toBeTruthy();

    fireEvent.change(await at.findByLabelText("Your answer to Tracer", {}, SOON), { target: { value: "On Friday" } });
    // The sidebar row says so too.
    expect(at.getByText("Needs your answer")).toBeTruthy();
    fireEvent.click(at.getByRole("button", { name: "Answer" }));
    expect(await card(at, "The release broke coupons").findByText("Only coupon orders fail.", {}, SOON)).toBeTruthy();
    fireEvent.click(card(at, "The release broke coupons").getByRole("button", { name: "Open task" }));
    expect(opened).toHaveBeenCalledWith({ sessionId: (await rooms(app)).rooms[0]!.desk, taskId: expect.stringMatching(/^task_/) });
    // Without the link there is no dead button.
    expect(second.queryByRole("button", { name: "Open task" })).toBeNull();

    fireEvent.click(at.getByRole("button", { name: "Call it the cause" }));
    const post = within(at.getByRole("region", { name: "Postmortem" }));
    expect(post.getByText("A field was renamed")).toBeTruthy();
    fireEvent.change(post.getByLabelText("What fixed it"), { target: { value: "Put the name back." } });
    fireEvent.blur(post.getByLabelText("What fixed it"));
    // The other window follows by itself.
    await waitFor(() => expect(second.getByDisplayValue("Put the name back.")).toBeTruthy(), SOON);
    const [{ log, theories }] = (await rooms(app)).rooms as [Rooms["rooms"][number]];
    expect(theories).toHaveLength(2);
    expect(log.map((entry) => entry.kind).filter((kind) => kind !== "taken" && kind !== "finding")).toEqual(["opened", "out", "note", "holds", "cause"]);

    fireEvent.click(at.getByRole("button", { name: "Reopen" }));
    expect(await second.findByRole("button", { name: "Close without a cause" }, SOON)).toBeTruthy();
  }, 60_000);

  it("rules a theory out in the user's words, stops its teammate, and puts it back", async () => {
    const [app, built] = await Promise.all([openPlugin(SLUG, { model: model() }), screens()]);
    const at = windowOf(app, built);
    await openRoom(at);
    await at.findByLabelText("Your answer to Tracer", {}, SOON);
    const mine = () => card(at, "The release broke coupons");
    fireEvent.click(mine().getByRole("button", { name: /^Rule out/ }));
    // Esc leaves the form, and never reaches the sheet, which would close.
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
    fireEvent.click(mine().getByRole("button", { name: "Put it back" }));
    expect(await mine().findByRole("button", { name: "Look again" }, SOON)).toBeTruthy();
  }, 40_000);

  it("says so when Chief of Staff hands nothing out, and asks again", async () => {
    let willing = false;
    const [app, built] = await Promise.all([openPlugin(SLUG, { model: model((chief) => (chief && !willing ? say("I can't today.") : undefined)) }), screens()]);
    const at = windowOf(app, built);
    await openRoom(at);
    expect(await at.findByText(/Nobody is on it yet. Chief of Staff said: I can't today./, {}, SOON)).toBeTruthy();
    willing = true;
    fireEvent.click(at.getByRole("button", { name: "Ask Chief of Staff for theories" }));
    expect(await at.findByRole("heading", { name: /The database is full/ }, SOON)).toBeTruthy();
  }, 40_000);

  it("puts a teammate on a theory of the user's own", async () => {
    const [app, built] = await Promise.all([openPlugin(SLUG, { model: model() }), screens()]);
    const at = windowOf(app, built);
    await openRoom(at);
    fireEvent.click(await at.findByRole("button", { name: "Add a theory" }, SOON));
    fireEvent.change(at.getByLabelText("Your theory"), { target: { value: "Someone changed the prices" } });
    fireEvent.click(at.getByRole("button", { name: /^Put \w+ on it/ }));
    expect(await at.findByRole("heading", { name: /Someone changed the prices/ }, SOON)).toBeTruthy();
  }, 40_000);

  it("deletes a past room only when told twice", async () => {
    const [app, built] = await Promise.all([openPlugin(SLUG, { model: model(() => say("No.")) }), screens()]);
    const at = windowOf(app, built);
    await openRoom(at, "The site is slow");
    fireEvent.click(at.getByRole("button", { name: "Close without a cause" }));
    fireEvent.click(at.getByRole("button", { name: "All rooms" }));
    fireEvent.click(await at.findByRole("button", { name: "Delete “The site is slow”" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toMatchObject([{ closedAt: expect.any(Number) }]), SOON);
    fireEvent.click(at.getByRole("button", { name: "Delete for good" }));
    await waitFor(async () => expect((await rooms(app)).rooms).toEqual([]), SOON);
  }, 40_000);
});
