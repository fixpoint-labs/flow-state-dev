/** The `voice-print` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "voice-print";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  await closePlugins();
});

/** Teammates say `teammates` in order; reading edits finds that the first edit shows "No greeting.". */
function model(teammates: string[]) {
  const talk = scriptedModel(teammates.map(say));
  const base = (talk.resolver as unknown as () => GeneratorModel)();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) =>
    JSON.stringify(options.messages).includes("Their edits to this draft:") ? say(JSON.stringify({ rules: [{ rule: "No greeting.", edits: [1], again: null }] })) : base.generateStep!(options);
  const scripted: GeneratorModel = { modelId: "scripted/voice-print", generate: step, generateStep: step };
  return { resolver: Object.assign(() => scripted, { resolveId: (id: string) => id }) as ModelResolver, calls: talk.calls };
}
const open = async (resolver?: ModelResolver) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, resolver === undefined ? {} : { model: resolver }), loadScreen<{ item?: string }>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (props: { item?: string } = {}, fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...props} />
      </FlowProvider>,
    );
  return { app, show };
};
let sessions = 0;
const act = async (app: OpenedPlugin, action: string, input: Record<string, unknown>) => (await app.client().flow(SLUG).send(action, input, { sessionId: `elsewhere-${(sessions += 1)}` })).result();
const later = { timeout: 8_000 };
const editor = () => screen.findByLabelText(/^The draft\. Edit it/, {}, later) as Promise<HTMLTextAreaElement>;

describe("voice-print screens", () => {
  it("opens on one field and a labelled sample that goes from twelve edits to none, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    expect(await screen.findByLabelText("What do you need written?")).toBeTruthy();
    expect(screen.getByText("Sample.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Launch moves to Thursday.*12 edits/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Checkout is fixed.*No edits/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /12 edits/ }));
    fireEvent.click(screen.getByRole("button", { name: "No exclamation marks." }));
    expect(document.querySelectorAll(".vp-change[data-lit]")).toHaveLength(2);
    expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { drafts: unknown[] }).drafts).toEqual([]);
  });

  it("goes from a draft with edits, to the rule they show, to a draft that needs none", async () => {
    const { resolver, calls } = model(["Hi all! We ship today.", "We ship again tomorrow."]);
    const { show } = await open(resolver);
    show();
    fireEvent.change(await screen.findByLabelText("What do you need written?"), { target: { value: "A note: we ship today" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Write a draft" }) as HTMLButtonElement).disabled).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    fireEvent.change(await editor(), { target: { value: "We ship today." } });
    fireEvent.click(await screen.findByRole("button", { name: "Learn from 1 edit" }));
    const learned = await screen.findByRole("region", { name: "What it learned" }, later);
    await waitFor(() => expect(within(learned).getByText("No greeting.")).toBeTruthy(), later);
    expect(within(learned).getByText("Hi all!")).toBeTruthy();
    // What was typed isn't saved once more after the draft is closed, which would be refused.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Sample.")).toBeNull();

    fireEvent.change(screen.getByLabelText("Ask for another. Writer now follows this rule."), { target: { value: "A note: we ship tomorrow" } });
    fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    await editor();
    expect(calls.at(-1)!.prompt).toContain("1. No greeting.");
    fireEvent.click(screen.getByRole("button", { name: "Good as it is" }));
    expect(await screen.findByRole("heading", { name: "Your first draft took 1 edit. The last took none." }, later)).toBeTruthy();
    expect(await screen.findByText("Not one edit.", {}, later)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy as a picture" })).toBeTruthy();
  }, 40_000);

  it("holds what was typed when the sheet closes, and shows it in another window", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    const first = show({ item: "d" });
    fireEvent.change(await editor(), { target: { value: "Some words." } });
    first.unmount();
    show({ item: "d" });
    await waitFor(async () => expect((await editor()).value).toBe("Some words."), later);
    // Another window goes on from there.
    await act(app, "typed", { id: "d", final: "Fewer." });
    await waitFor(async () => expect((await editor()).value).toBe("Fewer."), later);
  }, 30_000);

  it("saves what was typed when the sheet closes, even after a save that failed", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    let failing = true;
    let failed = 0;
    const sheet = show({ item: "d" }, (input, init) => {
      if (!failing || !String(init?.body ?? "").includes("Fewer words")) return app.fetcher(input, init);
      failed += 1;
      return Promise.reject(new Error("offline"));
    });
    fireEvent.change(await editor(), { target: { value: "Fewer words." } });
    await waitFor(() => expect(failed).toBeGreaterThan(0), later);
    await screen.findByText(/That wasn't confirmed/, {}, later);
    failing = false;
    sheet.unmount();
    show({ item: "d" });
    await waitFor(async () => expect((await editor()).value).toBe("Fewer words."), later);
  }, 30_000);

  it("saves what was typed when the sheet closes while a save is still on its way, and that save fails", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    let fail: ((error: Error) => void) | undefined;
    const page = show({ item: "d" }, (input, init) => {
      if (fail === undefined && init?.method === "POST" && String(input).includes("typed")) return new Promise((_done, failed) => (fail = failed));
      return app.fetcher(input, init);
    });
    fireEvent.change(await editor(), { target: { value: "Some words." } });
    await waitFor(() => expect(fail).toBeDefined(), later);
    page.unmount();
    fail!(new Error("offline"));
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "draft"), { id: "d" } as never)).value as { draft: { final: string } }).draft.final).toBe("Some words."), later);
  }, 30_000);

  it("keeps an undo made just after a pause", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    show({ item: "d" });
    const box = await editor();
    fireEvent.change(box, { target: { value: "Fewer words." } });
    await new Promise((done) => setTimeout(done, 620));
    fireEvent.change(box, { target: { value: "Some words that were written here." } });
    await new Promise((done) => setTimeout(done, 3_000));
    expect((await editor()).value).toBe("Some words that were written here.");
    expect(((await app.client().view(viewRef(SLUG, "draft"), { id: "d" } as never)).value as { draft: { final: string } }).draft.final).toBe("Some words that were written here.");
  }, 30_000);

  it("fetches a draft after a check that failed, keeps the next request typed meanwhile, and says when one was lost", async () => {
    const { app, show } = await open(model(["We ship today, and that is the news.", "The second try."]).resolver);
    const session = await app.client().flow("agent").createSession({ state: { workerId: "teammates.writer" } });
    const sent = await app.client().flow("agent").send("respond", { message: "Write it" }, { sessionId: session.id });
    await sent.result();
    await act(app, "take", { id: "old", text: "Something short that is done.", by: "Writer" });
    await act(app, "finish", { id: "old", final: "Something short that is done." });
    await act(app, "asked", { id: "d", ask: "A note", by: "Writer", rules: 0, turn: { flow: "agent", request: sent.id } });
    await act(app, "asked", { id: "gone", ask: "Another", by: "Writer", rules: 0, turn: { flow: "agent", request: "no-such-request" } });
    let refusals = 1;
    show({}, (input, init) => (String(input).includes(sent.id) && refusals-- > 0 ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    const field = "What’s next to write?";
    fireEvent.change(await screen.findByLabelText(field), { target: { value: "Half typed" } });
    fireEvent.change(await editor(), { target: { value: "We ship today." } });
    expect(screen.queryByLabelText(field)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^Learn from/ }));
    expect(((await screen.findByLabelText(/What’s next to write|Ask for another/, {}, later)) as HTMLTextAreaElement).value).toBe("Half typed");
    fireEvent.click(await screen.findByRole("button", { name: /Another.*Didn’t come/ }, later));
    expect(await screen.findByText("The draft was lost.", {}, later)).toBeTruthy();
    // Asked again, it comes, and the lost one is gone.
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect((await editor()).value).toBe("The second try.");
    await waitFor(() => expect(screen.queryByText("Didn’t come")).toBeNull(), later);
  }, 40_000);

  it("opens an older draft that the short list leaves out", async () => {
    const { app, show } = await open();
    for (let i = 0; i < 10; i += 1) await act(app, "take", { id: `d${i}`, text: `Draft number ${i} is here.`, by: "Writer" });
    show({ item: "d0" });
    expect((await editor()).value).toBe("Draft number 0 is here.");
  }, 30_000);

  it("rewords a rule, deletes it, and brings it back with its edits", async () => {
    const { app, show } = await open(model([]).resolver);
    await act(app, "take", { id: "d", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "It is here." });
    await act(app, "learn", { id: "d", model: "any" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change “No greeting.”" }));
    // Esc leaves the field. The app's sheet listens on the document, before the field does, and must not hear it.
    const sheet = vi.fn();
    document.addEventListener("keydown", sheet, true);
    fireEvent.keyDown(screen.getByLabelText("The rule"), { key: "Escape" });
    document.removeEventListener("keydown", sheet, true);
    expect(sheet).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Change “No greeting.”" }));
    fireEvent.change(screen.getByLabelText("The rule"), { target: { value: "Start with the news." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete “Start with the news.”" }, later));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }, later));
    expect(await screen.findByRole("button", { name: "Delete “Start with the news.”" }, later)).toBeTruthy();
    expect(screen.getByText(/You reworded it from “No greeting\.”/)).toBeTruthy();
    // With its only draft removed, the next can still be asked for.
    await act(app, "remove", { id: "d" });
    await waitFor(() => expect(document.querySelector(".vp-line")).toBeNull(), later);
    expect(screen.getByLabelText(/Ask for another/)).toBeTruthy();
  }, 30_000);

  it("says so when Teammates isn't answering, and keeps what is on screen", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    let down = false;
    show({ item: "d" }, (input, init) => (down ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    await editor();
    down = true;
    expect(await screen.findByText(/This may be out of date/, {}, { timeout: 15_000 })).toBeTruthy();
    expect(await editor()).toBeTruthy();
  }, 30_000);
});

describe("the button under a reply", () => {
  const LONG = "We are moving the launch to Thursday because two bugs in checkout need more time, and refunds for everyone who was charged twice go out today before noon.";
  it("reads once for all the replies of a long conversation, not once per reply", async () => {
    const [{ app }, Button] = await Promise.all([open(), loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx")]);
    let reads = 0;
    const counted: typeof app.fetcher = (input, init) => ((reads += String(input instanceof Request ? input.url : input).includes(`${SLUG}`) ? 1 : 0), app.fetcher(input, init));
    const ReplyButton = (props: { onClick: () => void; children: React.ReactNode }) => <button {...props} />;
    const under = (at: number) => <Button key={at} workerId="teammates.writer" sessionId="s" replyId={`r${at}`} text={"One of many words here. ".repeat(8)} openSheet={() => {}} ReplyButton={ReplyButton} />;
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={counted}>
        {Array.from({ length: 20 }, (_, at) => under(at))}
      </FlowProvider>,
    );
    expect(await screen.findAllByRole("button")).toHaveLength(20);
    await new Promise((done) => setTimeout(done, 1_000));
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(5);
  });

  it("takes a reply long enough to be a draft, opens it, and then says how many edits it took", async () => {
    const [{ app }, Button] = await Promise.all([open(), loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx")]);
    const openSheet = vi.fn();
    const ReplyButton = (props: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) => <button {...props} />;
    const under = (replyId: string, text: string) => <Button workerId="teammates.writer" sessionId="s" replyId={replyId} text={text} openSheet={openSheet} ReplyButton={ReplyButton} />;
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        {under("1", LONG)}
        {under("2", "Yes, done.")}
      </FlowProvider>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit as mine" }));
    await waitFor(() => expect(openSheet).toHaveBeenCalledWith("voice-print/main", "reply-1"), later);
    await act(app, "finish", { id: "reply-1", final: LONG.replace("two", "2") });
    expect(await screen.findByRole("button", { name: "You made 1 edit" }, later)).toBeTruthy();
  }, 30_000);
});
