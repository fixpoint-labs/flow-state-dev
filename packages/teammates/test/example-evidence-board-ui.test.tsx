/** The `evidence-board` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { viewRef } from "@flow-state-dev/client";
import type { Board, Edit } from "../../../plugins/evidence-board/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "evidence-board";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const open = async (options: Parameters<typeof openPlugin>[1] = {}) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, options), loadScreen(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher, links: Record<string, unknown> = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...links} />
      </FlowProvider>,
    );
  return { app, show };
};
const edit = async (app: OpenedPlugin, edits: Edit[]) => (await app.client().flow(SLUG).send("edit", { edits }, { sessionId: "from-elsewhere" })).result();
const stored = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Board;
const AS_STORED: Edit[] = [
  { do: "open", id: "q", text: "Why was it slow?" },
  { do: "addAnswer", question: "q", answer: { id: "a", text: "The queue filled up" } },
  { do: "addAnswer", question: "q", answer: { id: "b", text: "A bad deploy" } },
  { do: "addEvidence", question: "q", evidence: { id: "1", text: "Full from 9 to 11", source: "https://www.example.com/graph", weight: "strong", marks: { a: "for" }, doubt: { by: "Analyst", why: "Wrong server." } } },
  { do: "addEvidence", question: "q", evidence: { id: "2", text: "Deployed at 9", source: "https://[broken", marks: { b: "for" } } },
];
const later = { timeout: 5_000 };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Open the stored question from the list. */
const enter = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /^Why was it slow\?/ }));
  return screen.getByRole("region", { name: "Where it stands" });
};

describe("evidence-board screens", () => {
  it("opens on a sample whose answer changes when its doubted evidence is set aside, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample, with made-up data.");
    const stands = screen.getByRole("region", { name: "Where it stands" });
    expect(within(stands).getByText("Favors “The new signup form is broken”")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Set aside" })[0]!);
    expect(within(stands).getByText("Favors “The price change put people off”")).toBeTruthy();
    expect(screen.getByText("Set aside. “The price change put people off” leads now.")).toBeTruthy();
    press("Undo");
    expect(within(stands).getByText("Favors “The new signup form is broken”")).toBeTruthy();

    press("Hide sample");
    expect(screen.queryByText("Sample, with made-up data.")).toBeNull();
    expect((await stored(app)).questions).toEqual([]);
  });

  it("goes from a question to a decision, and says when later evidence turns against it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample, with made-up data.");
    fill("What do you need to decide or work out?", "Which database?");
    press("Start");
    press("Add an answer");
    for (const text of ["Postgres", "SQLite"]) {
      fill("One possible answer", text);
      press("Add");
    }
    press("Add evidence");
    fill("What you found", "One writer at a time");
    fill("Where it comes from", "sqlite.org");
    fireEvent.click(screen.getByRole("radio", { name: "Strong" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Postgres" })).getByRole("radio", { name: "Supports" }));
    fireEvent.click(within(screen.getByRole("group", { name: "SQLite" })).getByRole("radio", { name: "Argues against" }));
    press("Add it");
    press("Decide");
    expect((screen.getByRole("radio", { name: "Postgres" }) as HTMLInputElement).checked).toBe(true);
    fill("Why, in a sentence or two", "We write a lot.");
    press("Save decision");
    expect(screen.getByText("Decided: Postgres")).toBeTruthy();
    // The sidebar row reads for itself.
    expect(await screen.findByText("Everything is decided", {}, later)).toBeTruthy();

    const [question] = (await stored(app)).questions;
    expect(question).toMatchObject({ evidence: [{ weight: "strong", source: "sqlite.org" }], decision: { note: "We write a lot." } });
    const sqlite = question!.answers[1]!.id;
    await edit(app, ["x", "y"].map((id) => ({ do: "addEvidence", question: question!.id, evidence: { id, text: id, weight: "strong", marks: { [sqlite]: "for", [question!.answers[0]!.id]: "against" } } }) as const));
    expect(await screen.findByText("The evidence now favors “SQLite”. You may want to look at this again.", {}, later)).toBeTruthy();
    expect(await screen.findByText("1 decision to look at again", {}, later)).toBeTruthy();
  }, 15_000);

  it("stays at its beginning while a slow read brings the board in, and lets go once the user does something", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    let answer = () => {};
    const slow = new Promise<void>((done) => (answer = done));
    const { container } = show(async (...sent: Parameters<typeof app.fetcher>) => {
      await slow;
      return app.fetcher(...sent);
    });
    // What Teammates does to a sheet that grows: it goes to the end, as a conversation does.
    const toEnd = () => {
      container.scrollTop = 500;
      fireEvent.scroll(container);
      return container.scrollTop;
    };
    await new Promise((done) => setTimeout(done, 400));
    answer();
    await screen.findByRole("list", { name: "Your questions" });
    expect(toEnd()).toBe(0);
    fireEvent.wheel(container);
    expect(toEnd()).toBe(500);
    // A question opened from the list starts at its beginning too.
    fireEvent.pointerDown(container);
    await enter();
    expect(toEnd()).toBe(0);
  });

  it("changes a mark, a weight and the words of evidence, and takes each back", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    const stands = await enter();
    // An address that doesn't parse is drawn as words, not as a link.
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["example.com"]);
    expect(screen.getByText("https://[broken")).toBeTruthy();

    press("“Full from 9 to 11” supports answer A, The queue filled up");
    expect(screen.getByText("It argues against A now. “A bad deploy” leads now.")).toBeTruthy();
    press("Undo");
    expect(within(stands).getByText("Favors “The queue filled up”")).toBeTruthy();
    press("Weak");
    expect(within(stands).getByText("The evidence is split")).toBeTruthy();
    press("Undo");
    press("Deployed at 9");
    fill("What you found", "Deployed at 9:05");
    press("Save");
    expect(await screen.findByRole("button", { name: "Deployed at 9:05" })).toBeTruthy();
    press("Keep counting it");
    await waitFor(async () => expect((await stored(app)).questions[0]!.evidence).toMatchObject([{ doubt: null, marks: { a: "for" } }, { text: "Deployed at 9:05", weight: "weak" }]), later);
  });

  it("removes an answer or a whole question, and puts it back as it was", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    const before = (await stored(app)).questions;
    show();
    await enter();
    fireEvent.click(screen.getAllByTitle("Change or remove this answer")[0]!);
    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Answer removed. “A bad deploy” leads now.")).toBeTruthy();
    press("Undo");
    press("Remove");
    expect(await screen.findByText("Question removed.")).toBeTruthy();
    await waitFor(async () => expect((await stored(app)).questions).toEqual([]), later);
    press("Undo");
    await waitFor(async () => expect((await stored(app)).questions).toEqual(before), later);
  });

  it("puts the board back and says so when a change can't be saved", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    const stands = await enter();
    const setAside = () => fireEvent.click(screen.getAllByRole("button", { name: "Set aside" })[0]!);
    down = true;
    setAside();
    expect(within(stands).getByText("Favors “A bad deploy”")).toBeTruthy();
    expect(await screen.findByText(/didn't confirm that change.*Teammates isn't answering/, {}, later)).toBeTruthy();
    await waitFor(() => expect(within(stands).getByText("Favors “The queue filled up”")).toBeTruthy());
    // Nothing changed, so there is nothing to take back.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // An Undo that isn't saved can be tried again.
    down = false;
    setAside();
    const counts = async () => (await stored(app)).questions[0]!.evidence.filter((piece) => !piece.aside).length;
    await waitFor(async () => expect(await counts()).toBe(1), later);
    down = true;
    press("Undo");
    expect(await screen.findByText(/didn't confirm that change/, {}, later)).toBeTruthy();
    down = false;
    press("Undo");
    await waitFor(async () => expect(await counts()).toBe(2), later);

    // Words the user typed aren't lost with the form: the change can be made again.
    press("Add evidence");
    fill("What you found", "A long note");
    down = true;
    press("Add it");
    await screen.findByText(/didn't confirm that change/, {}, later);
    await waitFor(() => expect(screen.queryByRole("button", { name: "A long note" })).toBeNull());
    down = false;
    press("Save again");
    await waitFor(async () => expect((await stored(app)).questions[0]!.evidence[2]).toMatchObject({ text: "A long note" }), later);
  }, 20_000);

  it("saves a question and what was added to it again, when neither could be saved", async () => {
    const { app, show } = await open();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let down = false;
    show(async (input, init) => {
      if (!down || init?.method !== "POST") return app.fetcher(input, init);
      await held;
      throw new TypeError("Failed to fetch");
    });
    await screen.findByText("Sample, with made-up data.");
    down = true;
    fill("What do you need to decide or work out?", "Which database?");
    press("Start");
    press("Add an answer");
    fill("One possible answer", "Postgres");
    press("Add");
    release();
    // Both are gone from the screen before either can be made again.
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Which database?" })).toBeNull(), later);
    await screen.findByRole("button", { name: "Save again" }, later);
    await new Promise((resolve) => setTimeout(resolve, 200));
    down = false;
    press("Save again");
    await waitFor(async () => expect((await stored(app)).questions).toMatchObject([{ text: "Which database?", answers: [{ text: "Postgres" }] }]), later);
  }, 15_000);

  it("keeps the open question in the page's address, and the keyboard near a control that went away", async () => {
    const { app } = await open();
    await edit(app, [...AS_STORED, { do: "open", id: "q2", text: "Another?" }]);
    const Page = (await loadScreen(SLUG, "main-page.tsx")) as ComponentType<Record<string, unknown>>;
    const opened: unknown[][] = [];
    const page = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(...sent: unknown[]) => opened.push(sent)} />
      </FlowProvider>
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: /^Why was it slow\?/ }));
    expect(opened).toEqual([["evidence-board", "q"]]);
    rerender(page("q"));
    const aside = screen.getAllByRole("button", { name: "Set aside" })[0]!;
    aside.focus();
    fireEvent.click(aside);
    await waitFor(() => expect(document.activeElement?.closest("[role=row]")?.textContent).toContain("Full from 9 to 11"));
    // Undo is for the question it was made on, not for the next one opened.
    rerender(page("q2"));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    press("← All questions");
    expect(opened.at(-1)).toEqual(["evidence-board", undefined]);
  });

  it("copies the write-up, or shows it where the browser won't copy", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    await enter();
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    press("Copy write-up");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText.mock.calls[0]![0]).toContain("**Not decided.** The evidence favors: The queue filled up");
    writeText.mockRejectedValueOnce(new Error("no"));
    press("Copied");
    expect(((await screen.findByLabelText(/Copy it from here/)) as HTMLTextAreaElement).value).toContain("# Why was it slow?");
  });

  it("has Analyst challenge the answer in a conversation apart from finding, and says what it said", async () => {
    const { resolver, calls } = scriptedModel([say("Found nothing."), callTool("doubtEvidence", { question: "q", evidence: "2", why: "A guess." }), say("The graph is weak.")]);
    const { app, show } = await open({ model: resolver });
    await edit(app, AS_STORED);
    const opened: string[] = [];
    show(app.fetcher, { openTeammate: (id: string) => opened.push(id) });
    await enter();
    press("Find evidence");
    await screen.findByText("Found nothing.", {}, later);
    press("Challenge the answer");
    await screen.findByText("The graph is weak.", {}, later);
    expect(await screen.findByText("Analyst doubts it: A guess.", {}, later)).toBeTruthy();
    expect(calls[1]!.prompt).toContain("Challenge the leading answer to question q on my evidence board.");
    expect(calls[1]!.prompt).not.toContain("Find up to four facts");
    expect(screen.queryByText("Found nothing.")).toBeNull(); // One word of Analyst at a time, so the table stays in sight.
    press("Open Analyst");
    expect(opened).toEqual(["teammates.evidence-board-analyst"]);
  }, 15_000);

  it("takes a reply to a new question: Analyst gets it once the question is stored, and the reply is not in the message", async () => {
    const { resolver, calls } = scriptedModel([say("Checked.")]);
    const { app, show } = await open({ model: resolver });
    const Weigh = (await loadScreen(SLUG, "reply-button.tsx")) as ComponentType<Record<string, unknown>>;
    const opened: unknown[][] = [];
    const ReplyButton = ({ onClick, children }: { onClick: () => void; children: string }) => <button onClick={onClick}>{children}</button>;
    const props = { workerId: "teammates.writer", replyId: "r1", text: "Use **Postgres**. See [the docs](https://example.com).", openSheet: (...sent: unknown[]) => opened.push(sent), ReplyButton };
    const { unmount } = render(<Weigh {...props} />);
    press("Weigh the evidence");
    expect(opened).toEqual([["evidence-board/main", "r1"]]);
    unmount();
    // Analyst's own replies are about the board already.
    expect(render(<Weigh {...props} workerId="teammates.evidence-board-analyst" />).container.textContent).toBe("");

    show(app.fetcher, { item: "r1" });
    expect(await screen.findByText("Use Postgres. See the docs.", { selector: "blockquote" })).toBeTruthy();
    await screen.findByText("Weigh what Writer said", {}, later);
    fill("The question", "Which database?");
    press("Check this reply");
    await screen.findByText("Checked.", {}, later);
    // Without a way to open a teammate, there is no button for it.
    expect(screen.queryByRole("button", { name: "Open Analyst" })).toBeNull();
    const [question] = (await stored(app)).questions;
    expect(question).toMatchObject({ text: "Which database?", reply: { from: "Writer", text: props.text } });
    // A message counts as the user's own words, so nothing a model wrote may be in it.
    expect(calls[0]!.prompt).toContain(`Check the reply that is with question ${question!.id} on my evidence board.`);
    expect(calls[0]!.prompt).not.toContain("Postgres");
  }, 15_000);

  it("adds a reply to an open question as weak evidence, in the words the user kept", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    sessionStorage.setItem("evidence-board.reply", JSON.stringify({ replyId: "r2", workerId: "teammates.writer", text: "Long story. The **disk** was full.", picked: "The disk was full" }));
    show(app.fetcher, { item: "r2" });
    await screen.findByText("Weigh what Writer said", {}, later);
    expect(screen.getByDisplayValue("The disk was full")).toBeTruthy();
    press("Add as weak evidence");
    expect(await screen.findByRole("button", { name: "The disk was full" })).toBeTruthy();
    await waitFor(async () => expect((await stored(app)).questions[0]!.evidence[2]).toMatchObject({ text: "The disk was full", weight: "weak", source: expect.stringContaining("Writer's reply") }), later);
  });
});
