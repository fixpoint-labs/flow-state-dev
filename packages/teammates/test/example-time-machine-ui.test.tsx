/** The `time-machine` example plugin's screens, built as the page builds them, over the real host and work it really did. Dragging needs a real layout, so it is tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { viewRef } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Links } from "../../../plugins/time-machine/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";

const SLUG = "time-machine";
const CHIEF = "teammates.chief-of-staff";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});
const later = { timeout: 8_000 };

/** The scripted lead files the move with a question. The move fails. */
const team = (): ModelResolver => {
  const step = async (o: { tools?: unknown[]; messages: { role: string; content: unknown }[] }) => {
    if ((o.tools ?? []).length === 0) return say('{"items":[]}');
    const from = o.messages.map((one) => one.role).lastIndexOf("user");
    const last = JSON.stringify(o.messages[from]!.content);
    const acted = o.messages.slice(from).some((one) => one.role === "tool");
    if (last.includes("MOVE-NOW")) throw new Error("No backup to restore from.");
    if (last.includes("Please move")) return acted ? say("Filed.") : callTool("createTask", { assignee: "teammates.writer", title: "Move the list", goal: "MOVE-NOW", maxAttempts: 1, askUser: [{ kind: "question", prompt: "Take a backup first?" }] });
    if (last.includes("Please send")) return acted ? say("Filed.") : callTool("createTask", { assignee: "teammates.writer", title: "Send the offer", goal: "Send it.", askUser: [{ kind: "approval", prompt: "Send the offer to everyone?" }] });
    if (last.includes("Please pass it on")) return acted ? say("Told.") : callTool("tell", { to: "teammates.writer", text: "The words of a teammate." });
    return say("Noted.");
  };
  const model = { modelId: "scripted/team", generate: step, generateStep: step };
  return Object.assign(() => model, { resolveId: (id: string) => id }) as unknown as ModelResolver;
};

type Inbox = { items: { holds: { id: string; source: { action: string; taskId: string } }[] }[]; tasks: { id: string; ownerSessionId: string; status: string }[] };
const inbox = async (app: OpenedPlugin) => (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as Inbox;

/** Send the lead a message, as the user does, and wait for the reply. */
async function tell(app: OpenedPlugin, words: string) {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker: CHIEF });
  const flow = app.client().flow(session.flowId ?? session.flowKind);
  const { requestId } = await workforce.send(session.id, words);
  await flow.request(requestId).result();
  return { flow, session };
}
/** Answer the one question that is open. */
async function answer(app: OpenedPlugin, { flow, session }: Awaited<ReturnType<typeof tell>>, words: string, more = {}) {
  const hold = (await inbox(app)).items[0]!.holds[0]!;
  await (await flow.send(hold.source.action, { id: hold.source.taskId, message: words, answers: hold.id, ...more }, { sessionId: session.id })).result();
}
/** The month that matters: a request, a question, an answer, a failure. All of it before the plugin's screen is ever opened. */
async function failTheMove(app: OpenedPlugin) {
  await tell(app, "The old list is slow.");
  await answer(app, await tell(app, "Please move the list"), "Skip it, we're in a hurry.");
  await waitFor(async () => expect((await inbox(app)).tasks.map((task) => task.status)).toContain("failed"), later);
}

const open = async (options: Parameters<typeof openPlugin>[1] = {}) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, options), loadScreen<Record<string, unknown>>(SLUG, "time-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (props: Record<string, unknown> = {}, fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...props} />
      </FlowProvider>,
    );
  return { app, show };
};
const stored = async (app: OpenedPlugin) => ((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Links).links;
const landed = () => waitFor(() => expect(document.querySelector(".tm-trace[data-arrived]")).toBeTruthy(), later);
const part = (name: string) => within(screen.getByRole("region", { name }));

describe("time-machine screens", () => {
  it("opens on a labelled sample, follows its failure back to the answer, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.", {}, later);
    expect(screen.getByText("Nothing to rewind yet")).toBeTruthy();
    expect(part("Work").queryByText("Move the customer list")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Follow it back" }));
    await landed();
    const trace = part("What came before: Move the customer list");
    expect(trace.getByText("“Skip the backup, we’re in a hurry.”")).toBeTruthy();
    expect(trace.getByText("8 days later")).toBeTruthy();
    expect(trace.getByText("Your last answer in this task")).toBeTruthy();
    // The day itself: the failed task is under way again, and what came later is marked as later.
    expect(part("Work").getByText("Move the customer list")).toBeTruthy();
    expect(part("Work").getByText("Failed 8 days later")).toBeTruthy();
    expect(part("Open questions").getByText("You answered 2 days later")).toBeTruthy();

    fireEvent.click(trace.getByRole("button", { name: "Choose something else" }));
    fireEvent.click(trace.getByRole("button", { name: /Move the customer list over this week/ }));
    expect(await trace.findByText("Linked by you")).toBeTruthy();
    expect(await stored(app)).toEqual([]);

    // One press removes it, for good, and it can be asked back.
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(screen.getByText("Go back to any day")).toBeTruthy();
    cleanup();
    show();
    expect(await screen.findByText("Go back to any day", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show me a sample" }));
    expect(screen.getByRole("button", { name: "Follow it back" })).toBeTruthy();
  });

  it("shows real work from before it was opened, as it stood at each change", async () => {
    const { app, show } = await open({ model: team() });
    await failTheMove(app);
    const opened: unknown[] = [];
    show({ openTask: (task: unknown) => opened.push(task) });
    expect(await screen.findByText("Failed: Move the list", {}, later)).toBeTruthy();
    expect(screen.queryByText("Sample.")).toBeNull();
    expect(await screen.findByText("Rewind today", {}, later)).toBeTruthy();
    expect(part("Work").getByText("No backup to restore from.")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Follow it back" })[0]!);
    await landed();
    const trace = part("What came before: Move the list");
    expect(trace.getByText("“Skip it, we're in a hurry.”")).toBeTruthy();
    expect(trace.getByText(/You answered Writer: Take a backup first\?/)).toBeTruthy();
    fireEvent.click(trace.getByRole("button", { name: "Close" }));

    // One change earlier: the question is open, and the answer isn't there yet.
    const slider = screen.getByRole("slider", { name: "Day" });
    expect(document.activeElement).toBe(slider);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(part("Open questions").getByText("Take a backup first?")).toBeTruthy();
    expect(part("Open questions").getByText(/^You answered .* later$/)).toBeTruthy();
    expect(part("Decided").getByText("Nothing on record yet.")).toBeTruthy();
    expect(part("Work").getByText("Waiting on you")).toBeTruthy();
    expect(slider.getAttribute("aria-valuetext")).toContain("0 decisions, 1 open question, 1 task.");

    fireEvent.click(part("Work").getByRole("button", { name: "Move the list" }));
    const [task] = (await inbox(app)).tasks;
    expect(opened).toEqual([{ sessionId: task!.ownerSessionId, taskId: task!.id }]);

    // Moved onto the answer by hand, the same card is there, and leaves with the handle.
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(part("What came before: Move the list").getByText("“Skip it, we're in a hurry.”")).toBeTruthy();
    expect(document.activeElement).toBe(slider);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(screen.queryByRole("region", { name: "What came before: Move the list" })).toBeNull();

    // Opened with the button, the card still leaves with the handle.
    fireEvent.keyDown(slider, { key: "End" });
    fireEvent.click(screen.getAllByRole("button", { name: "Follow it back" })[0]!);
    await landed();
    fireEvent.keyDown(slider, { key: "End" });
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "What came before: Move the list" })).toBeNull();
  }, 30_000);

  it("keeps the user's own link, and shows it in a second window", async () => {
    const { app, show } = await open({ model: team() });
    await failTheMove(app);
    const first = show();
    fireEvent.click((await screen.findAllByRole("button", { name: "Follow it back" }, later))[0]!);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Choose something else" }));
    fireEvent.click(screen.getByRole("button", { name: /The old list is slow/ }));
    await screen.findByText("Linked by you");
    await waitFor(async () => expect(await stored(app)).toHaveLength(1), later);
    first.unmount();

    show();
    fireEvent.click((await screen.findAllByRole("button", { name: "Follow it back" }, later))[0]!);
    await landed();
    expect(screen.getByText("Linked by you")).toBeTruthy();
    // Linked, it counts as a decision of that time.
    expect(part("Decided").getByText("“The old list is slow.”")).toBeTruthy();
    // No way to open a task was handed over, so its name is plain text.
    expect(part("Work").queryByRole("button", { name: "Move the list" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(await screen.findByText("Your last answer in this task")).toBeTruthy();
    await waitFor(async () => expect(await stored(app)).toEqual([]), later);
  }, 30_000);

  it("counts a No as the user's decision, and never a teammate's words as theirs", async () => {
    const { app, show } = await open({ model: team() });
    await tell(app, "Please pass it on");
    await answer(app, await tell(app, "Please send the offer"), "Too risky.", { done: false });
    // Writer got the words, in a conversation of the user's.
    const sessions = await app.client().sessions.list({ limit: 200 });
    const said = async () => JSON.stringify(await Promise.all(sessions.map((one) => app.client().sessions.state(one.id, { includeItems: true, itemTypes: ["message"] }))));
    await waitFor(async () => expect(await said()).toContain("The words of a teammate."), later);
    await failTheMove(app);
    show();
    expect(await screen.findByText("“Too risky.”", {}, later)).toBeTruthy();
    expect(part("Decided").getByText(/You said no to Writer: Send the offer to everyone\?/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Follow it back" })[0]!);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Choose something else" }));
    expect(screen.getByRole("button", { name: /Please pass it on/ })).toBeTruthy();
    expect(screen.queryByText(/The words of a teammate/)).toBeNull();
  }, 30_000);

  it("says so when a conversation can't be read or a link isn't confirmed, and keeps what it has", async () => {
    const { app, show } = await open({ model: team() });
    await failTheMove(app);
    let broken = true;
    const flaky: typeof fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (broken && url.includes("/state")) return Promise.reject(new Error("offline"));
      if (url.includes("/actions/link")) return Promise.reject(new TypeError("Failed to fetch"));
      return app.fetcher(input, init);
    };
    show({}, flaky);
    expect(await screen.findByText(/couldn’t be read, so some days may miss things/, {}, later)).toBeTruthy();
    // The live list still knows the task and that it failed.
    expect(screen.getByText("Failed: Move the list")).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/couldn’t be read/)).toBeNull(), later);

    fireEvent.click(screen.getAllByRole("button", { name: "Follow it back" })[0]!);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Choose something else" }));
    fireEvent.click(screen.getByRole("button", { name: /The old list is slow/ }));
    expect(await screen.findByText(/didn't confirm that link. Teammates isn't answering/, {}, later)).toBeTruthy();
    expect(await screen.findByText("Your last answer in this task", {}, later)).toBeTruthy();
  }, 30_000);
});
