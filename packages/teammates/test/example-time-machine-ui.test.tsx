/** The `time-machine` example plugin's screens, built as the page builds them, over the real host and work it really did. Dragging needs a real layout, so it is tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { viewRef } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Links } from "../../../plugins/time-machine/kit/links";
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
    if (last.includes("two questions")) return acted ? say("Filed.") : callTool("createTask", { assignee: "teammates.writer", title: "Move the list", goal: "MOVE-NOW", maxAttempts: 1, askUser: [{ kind: "question", prompt: "Take a backup first?" }, { kind: "question", prompt: "What color?" }] });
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
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole("button", { name })[0]!);
/** Go from the failure in "What changed" to the day of what was said before it. */
const goBack = async () => {
  fireEvent.click((await screen.findAllByRole("button", { name: /^Go to that (day|moment)$/ }, later))[0]!);
  await landed();
};

describe("time-machine screens", () => {
  it("opens on what changed in the last week of a labelled sample, goes back to the answer before its failure, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.", {}, later);
    expect(screen.getByText("What changed, and when")).toBeTruthy();
    expect(screen.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("2 decisions, 3 finished, 1 failed, 1 stopped, 2 under way, 1 waiting on you.")).toBeTruthy();
    // Open work is counted, and listed only in the copy: Teammates shows it itself.
    expect(screen.queryByText("Should we offer them a free month?")).toBeNull();
    expect(part("Failed").getByText(/8 days before, you said: “Skip the backup/)).toBeTruthy();
    // A shorter time holds less.
    press("Yesterday");
    expect(screen.getByText("1 finished, 2 under way, 1 waiting on you.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Failed" })).toBeNull();
    press("7 days");

    await goBack();
    const trace = part("What came before: Move the customer list");
    expect(trace.getByText("“Skip the backup, we’re in a hurry.”")).toBeTruthy();
    expect(trace.getByText("8 days later")).toBeTruthy();
    expect(trace.getByText("Answered in this task before it failed")).toBeTruthy();
    // The day itself: the failed task is under way again, and what came later is marked as later.
    expect(part("Work").getByText("Move the customer list")).toBeTruthy();
    expect(part("Work").getByText("Failed 8 days later")).toBeTruthy();

    fireEvent.click(trace.getByRole("button", { name: "Choose something else" }));
    fireEvent.click(trace.getByRole("button", { name: /Move the customer list over this week/ }));
    expect(await trace.findByText("Linked by you")).toBeTruthy();
    expect(await stored(app)).toEqual([]);

    // One press removes it, for good, and it can be asked back.
    press("Remove sample");
    expect(screen.getByText("See what changed since any day")).toBeTruthy();
    cleanup();
    show();
    expect(await screen.findByText("See what changed since any day", {}, later)).toBeTruthy();
    press("Show me a sample");
    expect(screen.getByRole("button", { name: "Go to that day" })).toBeTruthy();
  });

  it("finds a decision by its words and shows how things stood when it was made", async () => {
    const { show } = await open();
    show();
    const search = await screen.findByRole("searchbox", { name: "Find a decision, question or task" }, later);
    fireEvent.change(search, { target: { value: "yearly" } });
    const found = part("Found");
    expect(found.getByText("“The yearly plan.”")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Failed" })).toBeNull();
    fireEvent.click(found.getByRole("button", { name: /see how it stood then/ }));
    expect((search as HTMLInputElement).value).toBe("");
    expect(screen.getByText("You said: The yearly plan.")).toBeTruthy();
    expect(part("Work").getByText("Finished 27 hours later")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("slider"));
    // Escape clears the search, and doesn't reach the sheet, which would close.
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => void heard.push(event.key);
    document.addEventListener("keydown", listen, true);
    fireEvent.change(search, { target: { value: "writer pricing" } });
    expect(part("Found").getByText("Rewrite the pricing page")).toBeTruthy();
    fireEvent.keyDown(search, { key: "Escape" });
    expect((search as HTMLInputElement).value).toBe("");
    expect(heard).toEqual([]);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(heard).toEqual(["Escape"]);
    document.removeEventListener("keydown", listen, true);
    fireEvent.change(search, { target: { value: "zebra" } });
    expect(screen.getByText(/Nothing in the last 30 days has those words/)).toBeTruthy();
  });

  it("keeps the day being looked at in the page's address, and follows it on Back", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
    const opened: [string, string | undefined][] = [];
    const page = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(...to) => opened.push([to[0], to[1]])} />
      </FlowProvider>
    );
    const shown = render(page());
    await goBack();
    await waitFor(() => expect(opened).toHaveLength(1), later);
    const [[key, day] = []] = opened;
    expect([opened.length, key, Number.isFinite(Number(day))]).toEqual([1, SLUG, true]);
    // The app hands the address back: nothing moves again.
    shown.rerender(page(day));
    expect(screen.getByRole("region", { name: "What came before: Move the customer list" })).toBeTruthy();
    // Moved by hand, the address goes along once the handle rests.
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
    await waitFor(() => expect(opened).toHaveLength(2), later);
    expect(Number(opened[1]![1])).toBeGreaterThan(Number(day));
    shown.rerender(page(opened[1]![1]));
    // Back.
    shown.rerender(page());
    expect(screen.getByRole("button", { name: "What changed" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: /^Since / })).toBeTruthy();
    cleanup();
    // A link to the day opens on it, and one to nothing opens as usual.
    render(page(day));
    expect(await screen.findByRole("region", { name: "What came before: Move the customer list" }, later)).toBeTruthy();
    cleanup();
    render(page("no-day"));
    expect(await screen.findByRole("heading", { name: /^Since / }, later)).toBeTruthy();
    cleanup();
    // One the history doesn't reach says so.
    render(page("1"));
    expect(await screen.findByText(/The day in that link is from before your history here/, {}, later)).toBeTruthy();
    expect(opened).toHaveLength(2);
  });

  it("copies an update, and shows it to copy by hand where the browser refuses", async () => {
    const { show } = await open();
    show();
    const copied: string[] = [];
    let refuse = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (words: string) => (refuse ? Promise.reject(new Error("no")) : void copied.push(words)) } });
    try {
      fireEvent.click(await screen.findByRole("button", { name: "Copy as an update" }, later));
      expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
      expect(copied[0]).toContain("**Decided**");
      expect(copied[0]).toContain("**Under way**\n- Shorten the sign-up form");
      expect(copied[0]).toContain("**Waiting on me**\n- Should we offer them a free month?");
      refuse = true;
      press("Copied");
      expect(((await screen.findByLabelText(/The browser didn’t allow copying/)) as HTMLTextAreaElement).value).toBe(copied[0]);
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("shows real work from before it was opened, as it stood at each change", async () => {
    const { app, show } = await open({ model: team() });
    await failTheMove(app);
    const opened: unknown[] = [];
    show({ openTask: (task: unknown) => opened.push(task) });
    expect(await screen.findByText("1 decision, 1 failed.", {}, later)).toBeTruthy();
    expect(screen.queryByText("Sample.")).toBeNull();
    expect(await screen.findByText("1 failed since yesterday", {}, later)).toBeTruthy();
    expect(part("Failed").getByText("No backup to restore from.")).toBeTruthy();
    expect(part("Decided").getByText(/You answered (?!Writer).+: Take a backup first\?/)).toBeTruthy();

    await goBack();
    const trace = part("What came before: Move the list");
    expect(trace.getByText("“Skip it, we're in a hurry.”")).toBeTruthy();
    // Closed, it stays closed while the handle rests on the answer.
    fireEvent.click(trace.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "What came before: Move the list" })).toBeNull();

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
    fireEvent.click(part("What came before: Move the list").getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "What came before: Move the list" })).toBeNull();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    // Its failure can be gone to from there, and the card comes along.
    fireEvent.click(part("What came before: Move the list").getByRole("button", { name: /Failed: Move the list/ }));
    await waitFor(() => expect(slider.getAttribute("aria-valuetext")).toContain("Failed: Move the list."), later);
    await landed();

    // At the end it is now, and asking what changed from there starts where the history does.
    fireEvent.keyDown(slider, { key: "End" });
    expect(screen.getByRole("heading", { name: "Now" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "What came before: Move the list" })).toBeNull();
    press("What changed");
    expect(screen.getByText("1 decision, 1 failed.")).toBeTruthy();
  }, 30_000);

  it("keeps the user's own link, and shows it in a second window", async () => {
    const { app, show } = await open({ model: team() });
    await failTheMove(app);
    const first = show();
    await goBack();
    press("Choose something else");
    press(/The old list is slow/);
    await screen.findByText("Linked by you");
    await waitFor(async () => expect(await stored(app)).toHaveLength(1), later);
    first.unmount();

    show();
    await waitFor(() => expect(part("Failed").getByText(/you said: “The old list is slow/)).toBeTruthy(), later);
    await goBack();
    expect(screen.getByText("Linked by you")).toBeTruthy();
    // Linked, it is still a message, not a decision.
    expect(part("Decided").queryByText("“The old list is slow.”")).toBeNull();
    press("Remove link");
    expect(await screen.findByText("Answered in this task before it failed")).toBeTruthy();
    // No way to open a task was handed over, so its name is plain text.
    expect(part("Work").queryByRole("button", { name: "Move the list" })).toBeNull();
    await waitFor(async () => expect(await stored(app)).toEqual([]), later);
  }, 30_000);

  it("shows both answers a failed task had, goes to the one picked, and lets the user say which it was", async () => {
    const { app, show } = await open({ model: team() });
    const turn = await tell(app, "Please move with two questions");
    await answer(app, turn, "Skip it.");
    await answer(app, turn, "Green.");
    await waitFor(async () => expect((await inbox(app)).tasks.map((task) => task.status)).toContain("failed"), later);
    show();
    await screen.findByText("Said in this task before it failed:", {}, later);
    expect(part("Failed").getByRole("button", { name: /“Green\.”.*What color\?/ })).toBeTruthy();
    fireEvent.click(part("Failed").getByRole("button", { name: /“Skip it\.”.*Take a backup first\?/ }));
    await landed();
    const trace = () => part("What came before: Move the list");
    expect(trace().getByText("One of 2 things said before it failed")).toBeTruthy();
    expect(document.querySelector(".tm-trace blockquote")!.textContent).toBe("“Skip it.”");
    fireEvent.click(trace().getByRole("button", { name: /“Green\.”/ }));
    await waitFor(() => expect(document.querySelector(".tm-trace blockquote")!.textContent).toBe("“Green.”"), later);
    fireEvent.click(trace().getByRole("button", { name: /“Skip it\.”/ }));
    await landed();
    fireEvent.click(trace().getByRole("button", { name: "This one led to it" }));
    expect(await screen.findByText("Linked by you")).toBeTruthy();
    expect(trace().queryByText("Also said before it failed:")).toBeNull();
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
    expect(part("Decided").getByText(/You said no to (?!Writer).+: Send the offer to everyone\?/)).toBeTruthy();
    await goBack();
    press("Choose something else");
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
    expect(part("Failed").getByText("Move the list")).toBeTruthy();
    // Nor does the copy hide it from whoever reads it.
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (words: string) => void copied.push(words) } });
    press("Copy as an update");
    await screen.findByRole("button", { name: "Copied" });
    Reflect.deleteProperty(navigator, "clipboard");
    expect(copied[0]).toMatch(/_\d+ conversations? couldn’t be read/);
    broken = false;
    press("Try again");
    await waitFor(() => expect(screen.queryByText(/couldn’t be read/)).toBeNull(), later);

    await goBack();
    press("Choose something else");
    press(/The old list is slow/);
    expect(await screen.findByText(/didn't confirm that link. Teammates isn't answering/, {}, later)).toBeTruthy();
    expect(await screen.findByText("Answered in this task before it failed", {}, later)).toBeTruthy();
  }, 30_000);
});
