/** The `fact-stamp` example plugin's screens, built as the page builds them, over the real host. Where stamps sit needs a real layout, so that is tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import type { Desk } from "../../../plugins/fact-stamp/ui/rules";
import { keyless, type Ruling, twoModels, write } from "./example-fact-stamp-host";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";

const SLUG = "fact-stamp";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  keyless();
  localStorage.clear();
});
afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await closePlugins();
});

const TEXT = "The queue holds 500 jobs. It retries three times. Everyone we know loves it.";
type Sheet = { item?: string; openTeammate?: (id: string) => void };
type Button = { workerId: string; sessionId: string; replyId: string; text: string; openSheet: (key: string, item?: string) => void; ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }> };
const open = async (models = twoModels([])) => {
  const [app, Desk, Launch, Reply] = await Promise.all([openPlugin(SLUG, { model: models.resolver }), loadScreen<Sheet>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx"), loadScreen<Button>(SLUG, "reply-button.tsx")]);
  const page = (children: ReactNode, fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        {children}
      </FlowProvider>,
    );
  return { app, Desk, Launch, Reply, page };
};
const stored = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Desk;
const add = async (app: OpenedPlugin) => (await app.client().flow(SLUG).send("edit", { do: "add", id: "d", text: TEXT, writer: null, reply: null, conversation: "talk", team: "openai/gpt-6-luna" }, { sessionId: "elsewhere" })).result();
const later = { timeout: 8_000 };

const idIn = (prompt: string) => [...prompt.matchAll(/Check draft (draft-\w+|d)\b/g)].at(-1)?.[1];
const outline = (draft: string) => callTool("outlineFactClaims", { draft, claims: ["holds 500 jobs", "retries three times", "Everyone we know loves it"] });
const put = (draft: string, claim: string, passage: string) => callTool("stampFactClaim", { draft, claim, passage });
const READ = callTool("readProjectSource", { path: "notes.md" });
const NOTES = "The queue holds 500 jobs. It retries five times.\n";
const SAME: Ruling = { verdict: "supports", why: "The notes say the same.", swaps: [] };
const FIVE: Ruling = { verdict: "contradicts", why: "The notes say five.", swaps: [{ wrong: "three", right: "five" }] };

describe("fact-stamp screens", () => {
  it("shows a sample to work through, one disputed and one without a source, and stores none of it", async () => {
    const { app, Desk, page } = await open();
    page(<Desk />);
    await screen.findByText("Sample.");
    expect(screen.getByRole("button", { name: /with 60 days' notice ?, not checked yet/ })).toBeTruthy();
    const slip = () => screen.getByRole("region", { name: "Why this stamp" });
    await screen.findByRole("region", { name: "Why this stamp" }, later);
    expect(within(slip()).getByText("Disputed")).toBeTruthy();
    expect(within(slip()).getByText("Call notes, March 12")).toBeTruthy();
    fireEvent.click(within(slip()).getByRole("button", { name: "Use this and check again" }));
    expect(await screen.findByRole("button", { name: /with 30 days' notice ?, Checked/ }, later)).toBeTruthy();

    // The one nobody can confirm: the writer answers for it, and it is never called checked.
    fireEvent.click(screen.getByRole("button", { name: /onboarding time by a third ?, No source/ }));
    fireEvent.click(within(slip()).getByRole("button", { name: "Keep as is" }));
    fireEvent.change(within(slip()).getByLabelText(/What it rests on/), { target: { value: "Our survey" } });
    fireEvent.click(within(slip()).getByRole("button", { name: "Keep it" }));
    expect(await screen.findByRole("button", { name: /onboarding time by a third ?, Kept by you/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(document.activeElement?.id).toBe("fs-text");
    expect(screen.queryByText("Sample.")).toBeNull();
    expect((await stored(app)).drafts).toEqual([]);
  }, 15_000);

  it("checks a draft against a source given with it, goes from one claim to the next, and copies it with its sources", async () => {
    const steps = (id: string) => [outline(id), put(id, "c1", "The queue holds 500 jobs."), put(id, "c2", "It retries five times."), callTool("stampNoSource", { draft: id, claim: "c3", why: "The notes don't say." }), say("One is disputed."), put(id, "c2", "It retries five times."), say("Settled.")];
    const { app, Desk, Launch, page } = await open(twoModels((step, prompt) => steps(idIn(prompt)!)[step], [SAME, FIVE, SAME]));
    let copied = "";
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void (copied = text));
    page(
      <>
        <Launch />
        <Desk />
      </>,
    );
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: TEXT } });
    fireEvent.click(screen.getByLabelText("A source of yours"));
    // Nothing to check it against yet.
    expect((screen.getByRole("button", { name: "Check this draft" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Source file"), { target: { files: [new File([NOTES], "queue-notes.md")] } });
    await waitFor(() => expect((screen.getByLabelText("The source") as HTMLTextAreaElement).value).toBe(NOTES));
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    expect(await screen.findByRole("heading", { name: "1 disputed, 1 without a source, 1 checked" }, { timeout: 12_000 })).toBeTruthy();
    expect(await screen.findByText("2 to review", {}, later)).toBeTruthy();
    expect(screen.getByText(/Checked against queue-notes.md, and nothing else/)).toBeTruthy();

    const slip = await screen.findByRole("region", { name: "Why this stamp" }, later);
    fireEvent.click(within(slip).getByRole("button", { name: "Change the words" }));
    fireEvent.change(within(slip).getByLabelText("Your words for it"), { target: { value: "retries up to five times" } });
    fireEvent.click(within(slip).getByRole("button", { name: "Check these words" }));
    expect(await screen.findByRole("heading", { name: "1 without a source, 2 checked" }, { timeout: 12_000 })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Everyone we know loves it ?, No source/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep as is" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(await screen.findByRole("heading", { name: "1 kept by you, 2 checked" }, later)).toBeTruthy();
    expect(await screen.findByText("All settled", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy with sources" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(copied).toContain("It retries up to five times [2].");
    expect(copied).toContain("1. “The queue holds 500 jobs.” queue-notes.md");
    expect(copied).toContain("- “Everyone we know loves it” No source found.");
    expect((await stored(app)).drafts[0]!.against).toEqual({ name: "queue-notes.md", text: "" });
  }, 40_000);

  it("stamps a pasted draft, keeps what was typed until it is sent, and checks a new wording again", async () => {
    const steps = (id: string) => [outline(id), READ, put(id, "c1", "The queue holds 500 jobs."), put(id, "c2", "It retries five times."), READ, callTool("stampNoSource", { draft: id, claim: "c3", why: "The notes don't say." }), say("One is disputed."), put(id, "c2", "It retries five times."), say("Settled.")];
    const { app, Desk, Launch, page } = await open(twoModels((step, prompt) => steps(idIn(prompt)!)[step], [SAME, FIVE, SAME]));
    write("notes.md", NOTES);
    const first = page(<Desk />);
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: TEXT } });
    first.unmount();
    page(
      <>
        <Launch />
        <Desk />
      </>,
    );
    expect(((await screen.findByLabelText("Your draft")) as HTMLTextAreaElement).value).toBe(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    expect(await screen.findByRole("heading", { name: "1 disputed, 1 without a source, 1 checked" }, { timeout: 12_000 })).toBeTruthy();
    expect(await screen.findByText("2 to review", {}, later)).toBeTruthy();
    // No other model has a key here, and the screen says so.
    expect(screen.getByText(/GPT-6 Luna decides each stamp. It is the only model set up here\./)).toBeTruthy();
    expect(localStorage.getItem("fact-stamp.draft")).toBe("");

    fireEvent.click(await screen.findByRole("button", { name: "Use this and check again" }));
    expect(await screen.findByRole("heading", { name: "1 without a source, 2 checked" }, { timeout: 12_000 })).toBeTruthy();
    expect((await stored(app)).drafts[0]!.text).toBe("The queue holds 500 jobs. It retries five times. Everyone we know loves it.");
    fireEvent.click(screen.getByRole("button", { name: "Put the old words back" }));
    expect(await screen.findByRole("heading", { name: /^1 disputed/ }, later)).toBeTruthy();
  }, 40_000);

  it("uses all the suggested words in one press, checks only those again, and shows what changed", async () => {
    const TEN: Ruling = { verdict: "contradicts", why: "The notes say 100.", swaps: [{ wrong: "500", right: "100" }] };
    const steps = (id: string) => [outline(id), put(id, "c1", "The queue holds 100 jobs."), put(id, "c2", "It retries five times."), callTool("stampNoSource", { draft: id, claim: "c3", why: "The notes don't say." }), say("Two are disputed."), put(id, "c1", "The queue holds 100 jobs."), put(id, "c2", "It retries five times."), say("Settled.")];
    const { Desk, page } = await open(twoModels((step, prompt) => steps(idIn(prompt)!)[step], [TEN, FIVE, SAME, SAME]));
    page(<Desk />);
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: TEXT } });
    fireEvent.click(screen.getByLabelText("A source of yours"));
    fireEvent.change(screen.getByLabelText("The source"), { target: { value: "The queue holds 100 jobs. It retries five times." } });
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use all 2 suggestions and check again" }, { timeout: 15_000 }));
    expect(await screen.findByRole("heading", { name: "1 without a source, 2 checked" }, { timeout: 15_000 })).toBeTruthy();
    const struck = () => [...document.querySelectorAll("del")].map((one) => one.textContent);
    expect(struck()).toEqual(["Before: holds 500 jobs", "Before: retries three times"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide changes" }));
    expect(struck()).toEqual([]);
  }, 40_000);

  it("is a page too: the open draft is its address, and its tab counts the newest draft's claims to review", async () => {
    const { app, page } = await open(twoModels([outline("d"), READ, put("d", "c2", "It retries five times."), say("Stopped.")], [FIVE]));
    const Page = await loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx");
    write("notes.md", NOTES);
    await add(app);
    const went: (string | undefined)[][] = [];
    const openPage = (...to: [string, string?]) => void went.push(to);
    const list = page(<Page openPage={openPage} />);
    fireEvent.click(await screen.findByRole("button", { name: /^The queue holds 500 jobs/ }, later));
    expect(went).toEqual([["fact-stamp", "d"]]);
    list.unmount();
    page(<Page item="d" openPage={openPage} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check this draft" }, { timeout: 10_000 }));
    await screen.findByRole("button", { name: /retries three times ?, Disputed/ }, { timeout: 15_000 });
    expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /All drafts/ }));
    expect(went.at(-1)).toEqual(["fact-stamp", undefined]);
  }, 45_000);

  it("asks Checker to go on once when it stops early, then says so and leaves it to the user; a draft removed elsewhere leaves the list", async () => {
    const models = twoModels([callTool("outlineFactClaims", { draft: "d", claims: ["holds 500 jobs"] }), say("I stopped."), say("I stopped again."), READ, put("d", "c1", "The queue holds 500 jobs."), say("Done.")], [SAME]);
    const { app, Desk, page } = await open(models);
    write("notes.md", NOTES);
    await add(app);
    const opened: string[] = [];
    page(<Desk item="d" openTeammate={(id: string) => opened.push(id)} />);
    // Kept, but Checker was never told.
    fireEvent.click(await screen.findByRole("button", { name: "Check this draft" }, { timeout: 10_000 }));
    await screen.findByText("Checker stopped before the end.", {}, { timeout: 20_000 });
    expect(models.finder).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Open Checker" }));
    expect(opened).toEqual(["teammates.fact-stamp-checker"]);
    fireEvent.click(screen.getByRole("button", { name: "Check the rest" }));
    expect(await screen.findByRole("heading", { name: "1 checked" }, { timeout: 12_000 })).toBeTruthy();

    await (await app.client().flow(SLUG).send("edit", { do: "remove", id: "d" }, { sessionId: "elsewhere" })).result();
    expect(await screen.findByText("That draft isn’t here any more.", {}, later)).toBeTruthy();
  }, 60_000);

  it("says so when a change can't be saved, and keeps the draft typed", async () => {
    const { app, Desk, page } = await open();
    let down = false;
    page(<Desk />, (input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: TEXT } });
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    expect((await screen.findByRole("alert", {}, later)).textContent).toContain("Teammates isn't answering. Try again in a moment.");
    await waitFor(() => expect((screen.getByLabelText("Your draft") as HTMLTextAreaElement).value).toBe(TEXT));
    expect((await stored(app)).drafts).toEqual([]);
  });

  it("keeps one draft when the answer to sending it gets lost and it is sent again", async () => {
    const { app, Desk, page } = await open();
    let lost = false;
    page(<Desk />, async (input, init) => {
      const answer = await app.fetcher(input, init);
      if (lost && String(input).includes("/actions/edit")) {
        lost = false;
        await waitFor(async () => expect((await stored(app)).drafts).toHaveLength(1), later);
        throw new Error("offline");
      }
      return answer;
    });
    fireEvent.change(await screen.findByLabelText("Your draft"), { target: { value: TEXT } });
    lost = true;
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    await screen.findByRole("alert", {}, later);
    fireEvent.click(screen.getByRole("button", { name: "Check this draft" }));
    await screen.findByRole("button", { name: "Copy draft" }, later);
    expect((await stored(app)).drafts).toHaveLength(1);
  }, 25_000);

  it("sends a teammate's reply from the button under it, once, and then says how it came out", async () => {
    const { app, Reply, page } = await open(twoModels((step, prompt) => [outline(idIn(prompt)!), say("Later.")][step]));
    const sheets: (string | undefined)[][] = [];
    const Plain: Button["ReplyButton"] = ({ children, ...rest }) => (
      <button type="button" {...rest}>
        {children}
      </button>
    );
    const under = (replyId: string, text: string, workerId = "teammates.writer") => <Reply workerId={workerId} sessionId="s" replyId={replyId} text={text} openSheet={(...to) => sheets.push(to)} ReplyButton={Plain} />;
    page(
      <>
        {under("r1", TEXT)}
        {under("r2", "Done.")}
        {under("r3", TEXT, "teammates.fact-stamp-checker")}
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Check the facts" }));
    await waitFor(() => expect(sheets).toHaveLength(1), later);
    const [draft] = (await stored(app)).drafts;
    expect(sheets).toEqual([["fact-stamp/main", draft!.id]]);
    expect(draft).toMatchObject({ reply: "r1", writer: { name: "Writer", model: "" } });
    // That reply isn't on record, so nothing is claimed about the model behind it.
    expect(draft!.stamper).toEqual({ model: "openai/gpt-6-luna", same: true });
    fireEvent.click(await screen.findByRole("button", { name: "Open fact check" }, later));
    expect(sheets).toHaveLength(2);
    expect((await stored(app)).drafts).toHaveLength(1);
  }, 20_000);

  it("reads the drafts once for all the buttons in a conversation, however many replies it has", async () => {
    const { app, Reply, page } = await open();
    const Plain: Button["ReplyButton"] = ({ children }) => <button type="button">{children}</button>;
    let reads = 0;
    page(
      Array.from({ length: 12 }, (_, at) => <Reply key={at} workerId="teammates.writer" sessionId="s" replyId={`r${at}`} text={TEXT} openSheet={() => undefined} ReplyButton={Plain} />),
      (input, init) => {
        if (/fact-stamp\/.*show/.test(String(input))) reads += 1;
        return app.fetcher(input, init);
      },
    );
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Check the facts" })).toHaveLength(12), later);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(6);
  }, 15_000);
});
