/** The `focus-group` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin, say, scriptedModel } from "./example-plugin-host";
import { customers, onlyKeys, send, SHOWS, showThem, startGroup, stored } from "./example-focus-group-model";

const SLUG = "focus-group";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  onlyKeys({ OPENAI_API_KEY: "test-only" });
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  vi.unstubAllEnvs();
});

const open = async (six = customers()) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: six.resolver }), loadScreen(SLUG, "group-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (links: Record<string, unknown> = {}, fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...links} />
      </FlowProvider>,
    );
  return { app, show, ...six };
};
const later = { timeout: 5_000 };
/** The words of whoever speaks. */
const speech = (said: string) => screen.findByText(said, { selector: "blockquote" }, later);

describe("focus-group screens", () => {
  it("plays the sample: six answer, Otto's chair is empty, and Marge has the last word with the proof under it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.");
    fireEvent.click(screen.getByRole("button", { name: "Show them today’s release" }));
    expect(await screen.findByRole("button", { name: "Marge, reading" })).toBeTruthy();
    expect(await screen.findByText(/^You still haven't fixed export\. I asked in/, { selector: "blockquote" }, { timeout: 16_000 })).toBeTruthy();
    expect(screen.getByText(/“export my invoices to a file”, after “Fresh colours”/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Otto, walked out over offline" })).toBeTruthy();
    // Nothing of it is stored, and one press puts it away.
    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(screen.queryByText("Sample.")).toBeNull();
    expect((await stored(app)).product).toBe("");
  }, 25_000); // The sample takes its time on purpose.

  it("stays at its top while what it shows arrives, and scrolls once you do", async () => {
    const { show } = await open();
    show();
    await screen.findByText("Sample.");
    // Teammates moves a sheet to its end whenever something is added to it.
    const sheet = document.querySelector(".fg-root")!.parentElement!;
    const pinned = () => {
      sheet.scrollTop = 500;
      fireEvent.scroll(sheet);
      return sheet.scrollTop;
    };
    await new Promise((done) => setTimeout(done, 400));
    expect(pinned()).toBe(0);
    fireEvent.wheel(sheet);
    expect(pinned()).toBe(500);
  });

  it("invites nobody while no model has a key, and says what to do", async () => {
    onlyKeys({});
    const { show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("What do you make?"), { target: { value: "Tally" } });
    expect(await screen.findByText("No model is ready to answer. Add a key for OpenAI, Anthropic or Google first.", {}, later)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite my six" }).hasAttribute("disabled")).toBe(true);
  });

  it("gives them different makers' models where it can, and lets you change one", async () => {
    onlyKeys({ AI_GATEWAY_API_KEY: "test-only" });
    const { app, show } = await open();
    await startGroup(app);
    await showThem(app, SHOWS.october);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Theo, / }, later));
    const pick = (await screen.findByRole("combobox", { name: /Answers on/ }, later)) as HTMLSelectElement;
    expect(pick.selectedOptions[0]!.text).toBe("Haiku 5.5");
    expect([...pick.options].map((one) => one.text)).toEqual(["GPT-6 Luna", "Haiku 5.5", "Gemini 3.8 Flash"]);
    fireEvent.change(pick, { target: { value: "google/gemini-3.8-flash" } });
    await waitFor(async () => expect((await stored(app)).people.find((one) => one.id === "theo")!.model).toBe("google/gemini-3.8-flash"), later);
  });

  it("goes from one line to a grudge: invite six, show October, show November, and settle it by hand", async () => {
    const { app, show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("What do you make?"), { target: { value: "Tally" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Invite my six" }).hasAttribute("disabled")).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Invite my six" }));
    await screen.findByText("They’re ready. Show them something.", {}, later);
    // Only one model in this app, and the screen says so.
    expect(screen.getByText(/^All six answer on GPT-6 Luna\. With a key for another maker/)).toBeTruthy();

    const fill = ({ name, date, text }: (typeof SHOWS)[keyof typeof SHOWS]) => {
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } });
      fireEvent.change(screen.getByLabelText("When did it come out?"), { target: { value: date } });
      fireEvent.change(screen.getByLabelText("What they read"), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Show it to them" }));
    };
    fill(SHOWS.october);
    fireEvent.click(await screen.findByRole("button", { name: "Marge, reading" }));
    await speech("I need my records.");
    expect(screen.getByText("get my records in a file")).toBeTruthy();

    await waitFor(() => expect(screen.getByRole("button", { name: "Show a release or idea" }).hasAttribute("disabled")).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Show a release or idea" }));
    // A date before the last one is refused in words, and nothing typed is lost.
    fill({ ...SHOWS.november, date: "2026-09-01" as never });
    expect(await screen.findByText(/^They've already seen “October”/)).toBeTruthy();
    expect(screen.getByDisplayValue("November notes: dark mode.")).toBeTruthy();
    fill(SHOWS.november);
    fireEvent.click(await screen.findByRole("button", { name: "Marge, reading" }));
    await speech("I asked in October.");
    expect(screen.getByText("Asked 14 October")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marge, waiting for export, 1 release since" })).toBeTruthy();
    // The sidebar row reads for itself.
    expect(await screen.findByText("Marge is still waiting", {}, later)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "We fixed it" }));
    await waitFor(async () => expect((await stored(app)).people[0]!.waiting).toBeNull(), later);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await stored(app)).people[0]!.waiting?.topic).toBe("export"), later);
  }, 30_000);

  it("shows an answer given in another window, and lets one who didn't answer try again", async () => {
    const six = customers();
    const { app, show } = await open(six);
    await startGroup(app);
    show();
    await screen.findByText("They’re ready. Show them something.");
    six.broken.add("Theo");
    await showThem(app, SHOWS.october);
    fireEvent.click(await screen.findByRole("button", { name: "Theo, didn't answer" }, later));
    expect(screen.getByText(/^Theo didn’t answer\./, { selector: "p" })).toBeTruthy();
    six.broken.clear();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await speech("Theo is fine.");
    await send(app, "edit", { edit: { do: "clear" } });
    expect(await screen.findByText("What do you make?", {}, later)).toBeTruthy();
  }, 20_000);

  it("says so when a change can't be saved, and shows what is", async () => {
    const { app, show } = await open();
    await startGroup(app);
    await showThem(app, SHOWS.october);
    await showThem(app, SHOWS.november);
    let down = false;
    show({}, (input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    await speech("I asked in October.");
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "We already have it" }));
    expect(await screen.findByText("That wasn't confirmed. Teammates isn't answering. Try again in a moment.", {}, later)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(await screen.findByRole("button", { name: "We already have it" })).toBeTruthy();
    // An Undo that isn't stored can be pressed again.
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "We fixed it" }));
    await waitFor(async () => expect((await stored(app)).people.find((one) => one.id === "marge")!.waiting).toBeNull(), later);
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/^That wasn't confirmed\./, {}, later)).toBeTruthy();
    down = false;
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await stored(app)).people.find((one) => one.id === "marge")!.waiting?.topic).toBe("export"), later);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("keeps the word with whom you settle, though you picked nobody, and puts the last release aside without replaying the one before", async () => {
    const { app, show } = await open();
    await startGroup(app);
    await showThem(app, SHOWS.october);
    await showThem(app, SHOWS.november);
    show();
    await speech("I asked in October.");
    fireEvent.click(screen.getByRole("button", { name: "We fixed it" }));
    expect(screen.getByText("I asked in October.", { selector: "blockquote" })).toBeTruthy();
    expect(screen.getByText("Settled")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove this release" }));
    // The careful answer has the keyboard.
    expect(document.activeElement?.textContent).toBe("Keep it");
    fireEvent.click(screen.getByRole("button", { name: "Remove it and what they said" }));
    expect(await screen.findByRole("heading", { name: "October" })).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /reading$/ })).toEqual([]);
  });

  it("keeps what you typed when it isn't stored, and clears it once it is", async () => {
    const { app, show } = await open();
    await startGroup(app);
    let down = false;
    show({}, (input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    const send = async () => {
      fireEvent.change(await screen.findByLabelText("When did it come out?"), { target: { value: SHOWS.october.date } });
      fireEvent.click(screen.getByRole("button", { name: "Show it to them" }));
    };
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "October" } });
    down = true;
    fireEvent.change(screen.getByLabelText("What they read"), { target: { value: SHOWS.october.text } });
    await send();
    await screen.findByText(/^That wasn't confirmed\./, {}, later);
    expect(await screen.findByDisplayValue(SHOWS.october.text)).toBeTruthy();
    down = false;
    await send();
    await waitFor(async () => expect((await stored(app)).shows).toHaveLength(1), later);
    await waitFor(() => expect(localStorage.getItem("focus-group.text")).toBeNull(), later);
  });

  it("talks back, asks Moderator, and links to its conversation only where Teammates allows", async () => {
    const { app, show } = await open(customers(scriptedModel([say("Fix export first."), say("Fix export first.")]).resolver));
    await startGroup(app);
    await showThem(app, SHOWS.october);
    const opened: string[] = [];
    const { unmount } = show({ openTeammate: (id: string) => opened.push(id) });
    const people = await screen.findByRole("group", { name: "Hear one of them" });
    fireEvent.click(within(people).getByRole("button", { name: /^Marge/ }));
    fireEvent.change(await screen.findByLabelText("Talk back to Marge"), { target: { value: "Soon!" } });
    fireEvent.click(screen.getByRole("button", { name: "Say it" }));
    expect(await screen.findByText(/I'll believe it when I see it\./, {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask what to fix first" }));
    await screen.findByText("Fix export first.", {}, later);
    fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
    expect(opened).toEqual(["teammates.focus-group-moderator"]);
    unmount();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Ask what to fix first" }));
    await screen.findByText("Fix export first.", {}, later);
    expect(screen.queryByRole("button", { name: "Open conversation" })).toBeNull();
  }, 20_000);
});
