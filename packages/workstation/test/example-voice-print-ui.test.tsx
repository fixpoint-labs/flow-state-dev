/** The `voice-print` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { useState } from "react";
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
  sessionStorage.clear();
  localStorage.clear();
});

/** Teammates say `teammates` in order; reading edits finds that the first edit shows "No greeting.". */
function model(teammates: string[]) {
  const talk = scriptedModel(teammates.map(say));
  const base = (talk.resolver as unknown as () => GeneratorModel)();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) =>
{
    const prompt = JSON.stringify(options.messages);
    if (prompt.includes("Their edits to this draft:")) return say(JSON.stringify({ rules: [{ rule: "No greeting.", edits: [1], again: "" }] }));
    if (prompt.includes("Their writing:")) return say(JSON.stringify({ rules: [{ rule: "Write numbers as figures.", quotes: ["We found 2 bugs."], again: "" }] }));
    if (prompt.includes("The text to check:") && prompt.includes("No model today.")) throw new Error("No model today.");
    if (prompt.includes("The text to check:")) return say(JSON.stringify({ suggestions: [{ rule: 1, sentence: "", quote: "two", better: "2" }, { rule: 1, sentence: "", quote: "three", better: "3" }] }));
    return base.generateStep!(options);
  };
  const scripted: GeneratorModel = { modelId: "scripted/voice-print", generate: step, generateStep: step };
  return { resolver: Object.assign(() => scripted, { resolveId: (id: string) => id }) as ModelResolver, calls: talk.calls };
}
const open = async (resolver?: ModelResolver) => {
  const [app, Page] = await Promise.all([openPlugin(SLUG, resolver === undefined ? {} : { model: resolver }), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
  /** The page as Workstation draws it: what is open is held outside it, in the address. */
  function Opened({ item: first }: { item?: string }) {
    const [item, setItem] = useState(first);
    return <Page item={item} openPage={(_page: string, next?: string) => setItem(next)} />;
  }
  const show = (props: { item?: string } = {}, fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Opened {...props} />
      </FlowProvider>,
    );
  /** One window whose page can be closed and opened again, as in Workstation. */
  const window = (item?: string) => {
    const at = (there: boolean) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        {there ? <Opened item={item} /> : null}
      </FlowProvider>
    );
    const page = render(at(true));
    return { close: () => page.rerender(at(false)), reopen: () => page.rerender(at(true)) };
  };
  return { app, show, window };
};
let sessions = 0;
const act = async (app: OpenedPlugin, action: string, input: Record<string, unknown>) => (await app.client().flow(SLUG).send(action, input, { sessionId: `elsewhere-${(sessions += 1)}` })).result();
const later = { timeout: 8_000 };
const editor = () => screen.findByLabelText(/^The draft\. Edit it/, {}, later) as Promise<HTMLTextAreaElement>;

describe("voice-print screens", () => {
  const tab = (name: RegExp) => fireEvent.click(within(screen.getByRole("navigation", { name: "Voice Print" })).getByRole("button", { name }));

  it("opens on a labelled sample that one press removes for good, and stores none of it", async () => {
    localStorage.clear();
    const { app, show } = await open();
    const page = show();
    const sample = within(await screen.findByRole("region", { name: "Sample" }));
    expect(sample.getByRole("button", { name: /Checkout is fixed.*No edits/ })).toBeTruthy();
    fireEvent.click(sample.getByRole("button", { name: /Launch moves to Thursday.*12 edits/ }));
    fireEvent.click(sample.getByRole("button", { name: "No exclamation marks." }));
    expect(document.querySelectorAll(".vp-change[data-lit]")).toHaveLength(2);
    expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { drafts: unknown[] }).drafts).toEqual([]);
    fireEvent.click(sample.getByRole("button", { name: "Remove the sample" }));
    page.unmount();
    show();
    expect(await screen.findByLabelText("Paste something you wrote")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Sample" })).toBeNull();
    localStorage.clear();
  });

  it("learns a rule from pasted writing, checks a text by it, and gives back the text with what was accepted", async () => {
    const { show } = await open(model([]).resolver);
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    show();
    const learn = async () => {
      fireEvent.change(await screen.findByLabelText("Paste something you wrote"), { target: { value: "We found 2 bugs. Refunds go out today." } });
      fireEvent.click(screen.getByRole("button", { name: "Learn from it" }));
    };
    await learn();
    const rules = within(await screen.findByRole("region", { name: "Rules" }, later));
    expect(rules.getByText("Write numbers as figures.")).toBeTruthy();
    expect(rules.getByText("“We found 2 bugs.”")).toBeTruthy();
    expect(rules.getByText(/From your own writing/)).toBeTruthy();
    // Nothing is checked by it, or copied, until the user says yes.
    expect(rules.queryByRole("button", { name: "Copy as Markdown" })).toBeNull();
    tab(/Check a text/);
    expect(screen.getByText(/no rules in use yet/)).toBeTruthy();
    tab(/Rules/);
    fireEvent.click(within(screen.getByRole("region", { name: "New rules" })).getByRole("button", { name: "Use it" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "New rules" })).toBeNull(), later);
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(copied.at(-1)).toContain("- Write numbers as figures."));

    // A pasted text and a half-typed rule outlast another tab.
    fireEvent.click(screen.getByRole("button", { name: "Learn from your writing" }));
    if (screen.queryByLabelText("Paste something you wrote") === null) fireEvent.click(screen.getByRole("button", { name: "Learn from your writing" }));
    fireEvent.change(screen.getByLabelText("Paste something you wrote"), { target: { value: "A long memo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Change “/ }));
    fireEvent.change(screen.getByLabelText("The rule"), { target: { value: "Half a ru" } });
    tab(/Check a text/);
    tab(/Rules/);
    expect((screen.getByLabelText("Paste something you wrote") as HTMLTextAreaElement).value).toBe("A long memo");
    expect((screen.getByLabelText("The rule") as HTMLInputElement).value).toBe("Half a ru");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    tab(/Check a text/);
    // Too long is said, never cut short.
    const long = "word ".repeat(5_000);
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: long } });
    expect(screen.getByText(/That is 25,000 characters/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Check against your rule" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Paste a text to check") as HTMLTextAreaElement).value).toBe(long);
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: "We have two plans and three ideas." } });
    fireEvent.click(screen.getByRole("button", { name: "Check against your rule" }));
    // Leaving while it checks loses nothing.
    tab(/Rules/);
    tab(/Check a text/);
    expect(await screen.findByText("2 places to look at", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept “2”" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip “three”" }));
    // Another tab doesn't lose it.
    tab(/Rules/);
    tab(/Check a text/);
    expect(screen.getByText("All decided.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy the text" }));
    await waitFor(() => expect(copied.at(-1)).toBe("We have 2 plans and three ideas."));
    fireEvent.click(screen.getByRole("button", { name: "Edit and check again" }));
    expect((screen.getByLabelText("Paste a text to check") as HTMLTextAreaElement).value).toBe("We have 2 plans and three ideas.");
    // Starting on another can be taken back, until something is typed.
    fireEvent.click(screen.getByRole("button", { name: "Check against your rule" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check another" }, later));
    expect((screen.getByLabelText("Paste a text to check") as HTMLTextAreaElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: "x" } });
    expect(screen.queryByRole("button", { name: "Back to the last check" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to the last check" }));
    expect(screen.getByRole("button", { name: "Accept “3”" })).toBeTruthy();
    // A check that fails doesn't cost the user the one before it.
    fireEvent.click(screen.getByRole("button", { name: "Check another" }));
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: "No model today." } });
    fireEvent.click(screen.getByRole("button", { name: "Check against your rule" }));
    await screen.findByRole("alert", {}, later);
    fireEvent.change(screen.getByLabelText("Paste a text to check"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to the last check" }));
    expect(screen.getByRole("button", { name: "Accept “3”" })).toBeTruthy();
  }, 40_000);

  it("says so, and keeps the text to try again, when the model didn't quote the user's words", async () => {
    const { show } = await open(model([]).resolver);
    show();
    const field = (await screen.findByLabelText("Paste something you wrote")) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Nothing like it here." } });
    fireEvent.click(screen.getByRole("button", { name: "Learn from it" }));
    expect((await screen.findByRole("alert", {}, later)).textContent).toMatch(/didn’t quote your exact words.*try again/);
    expect(field.value).toBe("Nothing like it here.");
    expect(screen.queryByText("Nothing new came from it.")).toBeNull();
  });

  it("adds a rule the user types, and says when it is there already", async () => {
    const { app, show } = await open();
    await act(app, "add", { text: "No greeting." });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    const type = (text: string) => {
      fireEvent.change(screen.getByLabelText("A new rule"), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
    };
    type("no greeting");
    expect(await screen.findByText("You already have that rule.", {}, later)).toBeTruthy();
    type("Dates first.");
    expect(await screen.findByRole("button", { name: "Delete “Dates first.”" }, later)).toBeTruthy();
    expect(screen.queryByText("You already have that rule.")).toBeNull();
  }, 30_000);

  it("goes from a draft with edits, to the rule they show, to a draft that needs none", async () => {
    const { resolver, calls } = model(["Hi all! We ship today.", "We ship again tomorrow."]);
    const { show } = await open(resolver);
    show();
    fireEvent.change(await screen.findByLabelText("Or have a draft written, and edit it"), { target: { value: "A note: we ship today" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Write a draft" }) as HTMLButtonElement).disabled).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    fireEvent.change(await editor(), { target: { value: "We ship today." } });
    fireEvent.click(await screen.findByRole("button", { name: "Learn from 1 edit" }));
    expect(await screen.findByText("What this draft taught", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use it" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Use it" })).toBeNull(), later);
    // What was typed isn't saved once more after the draft is closed, which would be refused.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("region", { name: "Sample" })).toBeNull();
    tab(/Rules/);
    const rules = within(screen.getByRole("region", { name: "Rules" }));
    expect(rules.getByText("No greeting.")).toBeTruthy();
    expect(rules.getByText("Hi all!")).toBeTruthy();

    tab(/Drafts/);
    fireEvent.change(screen.getByLabelText("Have a draft written by your rule"), { target: { value: "A note: we ship tomorrow" } });
    fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    await waitFor(async () => expect((await editor()).value).toBe("We ship again tomorrow."), later);
    expect(calls.at(-1)!.prompt).toContain("1. No greeting.");
    fireEvent.click(screen.getByRole("button", { name: "Good as it is" }));
    expect(await screen.findByRole("heading", { name: "Your first draft took 1 edit. The last took none." }, later)).toBeTruthy();
  }, 40_000);

  it("holds what was typed when the page closes, and shows it in another window", async () => {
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

  it("still has the last words after a window closed before they were saved, unless another window saved newer ones", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    const lose = async (words: string) => {
      const page = show({ item: "d" }, (input, init) => (String(input).includes("typed") ? Promise.reject(new Error("closed")) : app.fetcher(input, init)));
      fireEvent.change(await editor(), { target: { value: words } });
      page.unmount();
    };
    await lose("My last words.");
    const next = show({ item: "d" });
    expect((await editor()).value).toBe("My last words.");
    const stored = async () => ((await app.client().view(viewRef(SLUG, "draft"), { id: "d" } as never)).value as { draft: { final: string } }).draft.final;
    await waitFor(async () => expect(await stored()).toBe("My last words."), later);
    next.unmount();
    await lose("Older words.");
    await act(app, "typed", { id: "d", final: "Newer words." });
    show({ item: "d" });
    await waitFor(async () => expect((await editor()).value).toBe("Newer words."), later);
  }, 30_000);

  it("doesn't start on what it last showed, when that was an empty page or an older text", async () => {
    const { app, window } = await open();
    const START = "Have your teammates write the way you do";
    const page = window();
    await screen.findByText(START, {}, later);
    page.close();
    await act(app, "add", { text: "No greeting." });
    page.reopen();
    // A press on the first page would be lost as the rules take its place.
    expect(screen.queryByText(START)).toBeNull();
    expect(await screen.findByText("No greeting.", {}, later)).toBeTruthy();
    page.close();
    cleanup();

    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    const draft = window("d");
    await editor();
    draft.close();
    await act(app, "typed", { id: "d", final: "Newer words." });
    draft.reopen();
    // Typed into the older text, a word would be saved over the newer one.
    expect(screen.queryByLabelText(/^The draft\. Edit it/)).toBeNull();
    expect((await editor()).value).toBe("Newer words.");
  }, 30_000);

  it("opens a finished draft again to edit, with its words", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "Some words." });
    show({ item: "d" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit again" }, later));
    expect((await editor()).value).toBe("Some words.");
    fireEvent.change(await editor(), { target: { value: "Words." } });
    fireEvent.click(await screen.findByRole("button", { name: /^Learn from/ }));
    expect(await screen.findByRole("button", { name: "Edit again" }, later)).toBeTruthy();
    expect(screen.queryByText(/another window/)).toBeNull();
  }, 30_000);

  it("still offers to bring back the only rule after its deletion and a visit elsewhere", async () => {
    const { app, show } = await open();
    await act(app, "add", { text: "No greeting." });
    const page = show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete “No greeting.”" }));
    await screen.findByRole("button", { name: "Undo" }, later);
    page.unmount();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }, later));
    expect(await screen.findByRole("button", { name: "Delete “No greeting.”" }, later)).toBeTruthy();
  }, 30_000);

  it("asks for a draft without pulling back someone who went elsewhere", async () => {
    const { app, show } = await open(model(["We ship today."]).resolver);
    await act(app, "add", { text: "No greeting." });
    let go: (() => void) | undefined;
    show({}, async (input, init) => {
      if (init?.method === "POST" && String(input).includes("asked")) await new Promise<void>((done) => (go = done));
      return app.fetcher(input, init);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Drafts" }));
    const field = await screen.findByLabelText(/^Have a draft written/);
    // A long request is said to be too long, never cut.
    fireEvent.change(field, { target: { value: "word ".repeat(1_000) } });
    expect(screen.getByText(/That is 5,000 characters/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "A note: we ship today" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Write a draft" }) as HTMLButtonElement).disabled).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    await waitFor(() => expect(go).toBeDefined(), later);
    tab(/Rules/);
    go!();
    await new Promise((done) => setTimeout(done, 1_500));
    expect(screen.getByRole("region", { name: "Rules" })).toBeTruthy();
    tab(/Drafts/);
    expect(await screen.findByRole("button", { name: /We ship today/ }, later)).toBeTruthy();
  }, 40_000);

  it("saves what was typed when the page closes, even after a save that failed", async () => {
    const { app, show } = await open();
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    let failing = true;
    let failed = 0;
    const page = show({ item: "d" }, (input, init) => {
      if (!failing || !String(init?.body ?? "").includes("Fewer words")) return app.fetcher(input, init);
      failed += 1;
      return Promise.reject(new Error("offline"));
    });
    fireEvent.change(await editor(), { target: { value: "Fewer words." } });
    await waitFor(() => expect(failed).toBeGreaterThan(0), later);
    await screen.findByText(/That wasn't confirmed/, {}, later);
    failing = false;
    page.unmount();
    show({ item: "d" });
    await waitFor(async () => expect((await editor()).value).toBe("Fewer words."), later);
  }, 30_000);

  it("saves what was typed when the page closes while a save is still on its way, and that save fails", async () => {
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
    const field = "Have a draft written";
    fireEvent.change(await screen.findByLabelText(field), { target: { value: "Half typed" } });
    fireEvent.change(await editor(), { target: { value: "We ship today." } });
    fireEvent.click(await screen.findByRole("button", { name: /^Learn from/ }));
    expect(((await screen.findByLabelText(/^Have a draft written/, {}, later)) as HTMLTextAreaElement).value).toBe("Half typed");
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
    await act(app, "learn", { id: "d" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change “No greeting.”" }));
    // Esc leaves the field, and the rule as it was.
    fireEvent.keyDown(screen.getByLabelText("The rule"), { key: "Escape" });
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
    fireEvent.click(screen.getByRole("button", { name: /^Drafts/ }));
    expect(screen.getByLabelText(/^Have a draft written/)).toBeTruthy();
  }, 30_000);

  it("says so when Workstation isn't answering, and keeps what is on screen", async () => {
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

describe("the page", () => {
  it("shows what the address says, and changes the address, never its own mind", async () => {
    const [{ app }, Page] = await Promise.all([open(), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
    await act(app, "add", { text: "No greeting." });
    await act(app, "take", { id: "d", text: "Some words that were written here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "Some words." });
    const openPage = vi.fn();
    const at = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={openPage} />
      </FlowProvider>
    );
    const page = render(at());
    expect(await screen.findByText("No greeting.", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Drafts" }));
    expect(openPage).toHaveBeenLastCalledWith("voice-print", "drafts");
    expect(screen.getByRole("region", { name: "Rules" })).toBeTruthy();
    page.rerender(at("drafts"));
    fireEvent.click(await screen.findByRole("button", { name: /Some words.*1 edit/ }));
    expect(openPage).toHaveBeenLastCalledWith("voice-print", "d");
    page.rerender(at("d"));
    expect(await screen.findByRole("button", { name: "Copy your version" }, later)).toBeTruthy();
  }, 30_000);
});

describe("the button under a reply", () => {
  const LONG = "We are moving the launch to Thursday because two bugs in checkout need more time, and refunds for everyone who was charged twice go out today before noon.";
  it("reads once for all the replies of a long conversation, not once per reply", async () => {
    const [{ app }, Button] = await Promise.all([open(), loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx")]);
    let reads = 0;
    const counted: typeof app.fetcher = (input, init) => ((reads += String(input instanceof Request ? input.url : input).includes(`${SLUG}`) ? 1 : 0), app.fetcher(input, init));
    const ReplyButton = (props: { onClick: () => void; children: React.ReactNode }) => <button {...props} />;
    const under = (at: number) => <Button key={at} workerId="teammates.writer" sessionId="s" replyId={`r${at}`} text={"One of many words here. ".repeat(8)} openPage={() => {}} ReplyButton={ReplyButton} />;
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
    const openPage = vi.fn();
    const ReplyButton = (props: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) => <button {...props} />;
    const under = (replyId: string, text: string) => <Button workerId="teammates.writer" sessionId="s" replyId={replyId} text={text} openPage={openPage} ReplyButton={ReplyButton} />;
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        {under("1", LONG)}
        {under("2", "Yes, done.")}
      </FlowProvider>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit as mine" }));
    await waitFor(() => expect(openPage).toHaveBeenCalledWith("voice-print", "reply-1"), later);
    await act(app, "finish", { id: "reply-1", final: LONG.replace("two", "2") });
    expect(await screen.findByRole("button", { name: "You made 1 edit" }, later)).toBeTruthy();
  }, 30_000);
});
