/** The `runbooks` example plugin's screens, built as the page builds them, over the real host. What a user does from the first press to the record of a finished run. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ComponentType, useState } from "react";
import { bundleEntry } from "@flow-state-dev/app/kit";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, onPage, openPlugin, type OpenedPlugin } from "./example-plugin-host";
import { hands, RELEASE, REVIEW, scriptedTeam, SLUG, step } from "./example-runbooks-model";

const LONG = { timeout: 15_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

/** One window: the list, and the page on `item`. With `null` only the list is there, as when the user is in a conversation. */
async function openWindow(app: OpenedPlugin, item?: string | null) {
  const [Page, List] = await Promise.all([loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx"), loadScreen<Record<string, unknown>>(SLUG, "main-list.tsx")]);
  function Window() {
    const [page, setPage] = useState<{ key: string; item?: string } | undefined>(item === null ? undefined : { key: SLUG, item });
    const openPage = (key: string, next?: string) => setPage({ key, item: next });
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <nav>
          <List page={page} openPage={openPage} openTeammate={() => {}} />
        </nav>
        <main>{page === undefined ? null : <Page item={page.item} openPage={openPage} openTeammate={() => {}} />}</main>
      </FlowProvider>
    );
  }
  return render(<Window />);
}
const page = () => within(screen.getByRole("main"));
const list = () => within(screen.getByRole("navigation"));
const press = async (name: string | RegExp, on: Pick<typeof screen, "findByRole"> = page()) => {
  const button = await on.findByRole("button", { name }, LONG);
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false), LONG);
  fireEvent.click(button);
};
const write = async (label: string | RegExp, text: string) => fireEvent.change(await page().findByLabelText(label, {}, LONG), { target: { value: text } });

/** The reads that a screen opened again shows its earlier answer for. */
const HELD = /\/views\/(shelf|run|inbox)\b/;
/** The page on `item`, closed with `null`, while what is around it stays: Workstation keeps its one client, and the client the answers. `loadScreen` makes a client each time. */
async function openPageAlone(fetcher: typeof fetch) {
  const outDir = mkdtempSync(join(tmpdir(), "runbooks-alone-"));
  await loadScreen(SLUG, "main-page.tsx"); // Supplies the libraries it is built against.
  const built = await bundleEntry({ entry: resolve(import.meta.dirname, "../../../plugins/runbooks/ui/main-page.tsx"), platform: "browser", outDir });
  if (!built.ok) throw new Error(built.error);
  const source = readFileSync(built.files.find((name) => name.endsWith(".js"))!, "base64");
  rmSync(outDir, { recursive: true });
  const { default: Page } = (await import(/* @vite-ignore */ `data:text/javascript;base64,${source}`)) as { default: ComponentType<Record<string, unknown>> };
  const Around = await onPage(({ item }: { item?: string | null }) => (item === null ? null : <Page item={item} openPage={() => {}} openTeammate={() => {}} />));
  const at = (item?: string | null) => (
    <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
      <main><Around item={item} /></main>
    </FlowProvider>
  );
  const { rerender } = render(at(null));
  return (item?: string | null) => rerender(at(item));
}

/** The release, where the first teammate's result waits for the user's word. */
const ASKING = { ...RELEASE, steps: [{ ...RELEASE.steps[0]!, approval: true }, ...RELEASE.steps.slice(1)] };

describe("runbooks screens", () => {
  it("asks for the pull request, then runs to its findings with nothing pressed, and says who did each step and why", async () => {
    const said = ["Written by Claude Code", "Finding: cells aren't escaped", "Finding: rows are loaded twice", "Fix the cells first, then the rows."];
    let turn = 0;
    const { resolver } = scriptedTeam({ step: () => said[turn++]!, choose: (asked) => (asked.includes('<step number="4">') ? { worker: "teammates.writer", why: "It writes one clear text." } : { worker: "teammates.researcher", why: "It reads code." }) });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(REVIEW);
    await openWindow(app);
    await press("Pull request review");
    await press("Start a run");
    expect(((await page().findByRole("button", { name: "Start" }, LONG)) as HTMLButtonElement).disabled).toBe(true);
    await write("Pull request number", "6933");
    await press("Start");

    const outcome = await page().findByRole("region", { name: "What came of it" }, LONG);
    expect(outcome.textContent).toContain("Fix the cells first");
    expect(page().queryByLabelText(/proof/i)).toBeNull();
    await press(/Put both reviews into one list/);
    expect(await page().findByText("Why Writer", {}, LONG)).toBeTruthy();
    expect(page().getByText(/It writes one clear text\./)).toBeTruthy();

    // The run is beside the others on the runbook's own screen, by the number it was given.
    await press("‹ Pull request review");
    const past = await page().findByRole("region", { name: "The last runs, step by step" }, LONG);
    expect(within(past).getByRole("button", { name: "6933" })).toBeTruthy();
    expect(within(past).getByText("not at all")).toBeTruthy();
  }, 60_000);

  it("stops for an approval that was asked for, over a restart, and for the user's own step, which takes no proof", async () => {
    const { resolver, heard } = scriptedTeam({ step: (task) => (task.includes("List what changed") ? "- CSV export, change 412" : "CSV export is here.") });
    let app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await page().findByText("Found in the result", {}, LONG);
    expect((await hands(app.client()).shelf()).runs[0].entries[1].openedAt).toBeNull();

    cleanup();
    app = await app.restart();
    await openWindow(app);
    await list().findByText("Waiting for you", {}, LONG);
    await press(/Product release 1\.8/);
    await press("Approve");
    await press("Mark as done");
    expect(heard.filter((one) => one.kind === "step").at(-1)!.prompt).toContain("change 412");
    expect((await page().findAllByText(/^Finished/, {}, LONG)).length).toBeGreaterThan(0);
  }, 60_000);

  it("sends a result back with a note, and keeps both results", async () => {
    let turn = 0;
    const { resolver, heard } = scriptedTeam({ step: () => ((turn += 1) === 1 ? "First try" : "Second try") });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await page().findByText("Found in the result", {}, LONG);
    await press("Send back");
    await write(/What should Researcher change/, "Add the links");
    await press("Send it back");
    await waitFor(() => expect(page().getByRole("region", { name: "Researcher’s result" }).textContent).toContain("Second try"), LONG);
    expect(page().getByText(/Result 1, sent back: Add the links/)).toBeTruthy();
    expect(heard.filter((one) => one.kind === "step").at(-1)!.prompt).toContain("Add the links");
  }, 60_000);

  it("lets the user try a failed step again or do it themselves", async () => {
    let turn = 0;
    const { resolver } = scriptedTeam({
      step: () => {
        // A task has two tries of its own before it counts as failed.
        if ((turn += 1) <= 2) throw new Error("The model is overloaded.");
        return "Now it worked";
      },
    });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await page().findByText(/Researcher didn’t finish\./, {}, LONG);
    await press("Try again");
    await waitFor(() => expect(page().getByRole("region", { name: "Researcher’s result" }).textContent).toContain("Now it worked"), LONG);
    await press("Do it myself");
    await write(/Anything the next step should know/, "I made the list");
    await press("Mark as done");
    await waitFor(async () => expect((await hands(app.client()).run()).entries[0].done).toMatchObject({ by: "you", evidence: "I made the list" }), LONG);
  }, 60_000);

  it("puts a run with a late step before what waits for the user, until the date is moved", async () => {
    const { resolver } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    // The first step is the user's, so both runs wait for them.
    const [changes, notes, support] = RELEASE.steps;
    await mine.save({ ...RELEASE, steps: [{ ...support, days: null }, changes, notes] });
    const far = "2999-01-01";
    await mine.start("run-a", { version: "early" });
    await mine.start("run-b", { version: "overdue" });
    await mine.edit({ do: "due", at: 1, day: "2026-02-01" }, "run-b");
    await openWindow(app);
    await list().findByText("Late or due today", {}, LONG);
    const names = () => page().getAllByRole("button", { name: /^Product release (early|overdue)/ }).map((one) => /early|overdue/.exec(one.textContent!)![0]);
    // It was opened after the other, and still comes first.
    expect(names()).toEqual(["overdue", "early"]);
    await press(/Product release overdue/);
    expect(await page().findByText(/^Step 2 is late, due Feb 1/, {}, LONG)).toBeTruthy();

    // The date is on the later step, which isn't open yet.
    await press(/List what changed/);
    fireEvent.click(await page().findByRole("button", { name: "Change the due date" }, LONG));
    await write("Due", far);
    await press("Set the date");
    await waitFor(() => expect(page().queryByText(/is late/)).toBeNull(), LONG);
    await waitFor(() => expect(list().queryByText("Late or due today")).toBeNull(), LONG);
  }, 60_000);

  it("keeps a note for next time that is still being written when the step is marked as done", async () => {
    const { resolver } = scriptedTeam({ step: () => "" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save({ ...RELEASE, steps: [RELEASE.steps[2]!, RELEASE.steps[1]!] });
    await mine.start("run-1", {});
    await openWindow(app, "run.run-1");
    await press("Add a note for next time");
    await write(/For next time/, "Tell them a day earlier");
    await press("Mark as done");
    await waitFor(async () => expect((await mine.run()).entries[0]).toMatchObject({ lesson: "Tell them a day earlier", done: { by: "you" } }), LONG);
  }, 60_000);

  it("shows the user's note from the last run on the step, and tells the teammate", async () => {
    const { resolver, heard } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save(ASKING);
    await mine.start("run-old", { version: "1.7" });
    await mine.edit({ do: "lesson", at: 0, text: "Leave out internal changes" }, "run-old");
    await mine.edit({ do: "stop", why: "" }, "run-old");
    await mine.start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    expect(await page().findByText(/Leave out internal changes/, { selector: ".rb-last" }, LONG)).toBeTruthy();
    await page().findByText("Found in the result", {}, LONG);
    expect(heard.filter((one) => one.kind === "step").at(-1)!.prompt).toContain("Leave out internal changes");
  }, 60_000);

  it("says so when a result is approved although something is missing, on the step and in the record", async () => {
    const { resolver } = scriptedTeam({ step: () => "I looked into it.", judge: () => ({ met: false, quote: "", missing: "There is no list." }) });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await page().findByText("Still missing", {}, LONG);
    await press("Approve anyway");
    expect(await page().findByText(/approved anyway/, {}, LONG)).toBeTruthy();
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void (copied = text) } });
    await press("Copy the record");
    await waitFor(() => expect(copied).toContain("Approved although this was missing: There is no list."));
  }, 60_000);

  it("gives a step to its teammate once, however many windows are open", async () => {
    const { resolver, heard } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await Promise.all([openWindow(app), openWindow(app), openWindow(app)]);
    await hands(app.client()).start();
    await waitFor(async () => expect((await hands(app.client()).run()).entries[0].attempts[0].check).not.toBeNull(), LONG);
    expect(heard.filter((one) => one.kind === "step")).toHaveLength(1);
  }, 60_000);

  it("drafts steps from notes, shows the notes' own words, and marks a step that isn't in them", async () => {
    const { resolver } = scriptedTeam({
      step: () => "",
      draft: () => ({
        name: "Month end",
        about: "",
        needs: ["Month"],
        steps: [
          { title: "Send the invoices", how: "", proof: "", owner: "you", quote: "sent the invoices" },
          { title: "Call the bank", how: "", proof: "", owner: "team", quote: "the bank asked for it" },
        ],
      }),
    });
    const app = await openPlugin(SLUG, { model: resolver });
    await openWindow(app);
    await press("Start from notes");
    await write(/What should your team do each time/, "First I sent the invoices. Then I closed the books.");
    await press("Draft the steps");
    expect(await page().findByText(/sent the invoices/, { selector: ".rb-from" }, LONG)).toBeTruthy();
    expect(page().getAllByText("Not in your notes")).toHaveLength(1);
    expect((await hands(app.client()).shelf()).runbooks).toHaveLength(0);
    await press("Save the runbook");
    await waitFor(async () => expect((await hands(app.client()).shelf()).runbooks[0]).toMatchObject({ name: "Month end", needs: ["Month"], steps: [{ owner: null }, { owner: "auto" }] }), LONG);
  }, 60_000);

  it("keeps a draft that is ready after the user left, offers it, and moves them nowhere", async () => {
    let ready = (): void => {};
    const waiting = new Promise<void>((resolve) => (ready = resolve));
    const { resolver } = scriptedTeam({ step: () => "", draft: () => waiting.then(() => ({ name: "Month end", about: "", needs: [], steps: [{ title: "Close the books", how: "", proof: "", owner: "team", quote: "" }] })) });
    const app = await openPlugin(SLUG, { model: resolver });
    await openWindow(app);
    await press("Start from notes");
    await write(/What should your team do each time/, "Then I closed the books.");
    await press("Draft the steps");
    await press("‹ Runbooks");
    expect(await page().findByText("Drafting the steps from your notes.")).toBeTruthy();
    // Gone from Runbooks altogether, as when another plugin's page is open.
    cleanup();
    ready();
    await waitFor(() => expect(localStorage.getItem("runbooks.writing.new")).toContain("Close the books"), LONG);
    expect(localStorage.getItem("runbooks.notes")).toBeNull();
    await openWindow(app);
    expect(await page().findByText("“Month end” isn’t saved yet.")).toBeTruthy();
    await press("Go on");
    expect(await page().findByDisplayValue("Month end")).toBeTruthy();
  }, 60_000);

  it("asks for one draft at a time, and never puts it over what the user wrote since", async () => {
    let ready = (): void => {};
    const waiting = new Promise<void>((resolve) => (ready = resolve));
    const { resolver, heard } = scriptedTeam({ step: () => "", draft: () => waiting.then(() => ({ name: "Old", about: "", needs: [], steps: [{ title: "Old step", how: "", proof: "", owner: "team", quote: "" }] })) });
    const app = await openPlugin(SLUG, { model: resolver });
    await openWindow(app);
    await press("Start from notes");
    await write(/What should your team do each time/, "The first notes.");
    await press("Draft the steps");
    await press("‹ Runbooks");
    await press("Start from notes");
    expect((await page().findByRole("button", { name: "Drafting the steps" })) as HTMLButtonElement).toHaveProperty("disabled", true);
    await press("‹ Runbooks");
    await press("Write the steps");
    await write(/^Name/, "My own");
    ready();
    await press("‹ Runbooks");
    expect(await page().findByText(/You wrote something else in the meantime/, {}, LONG)).toBeTruthy();
    expect(page().getByText("“My own” isn’t saved yet.")).toBeTruthy();
    expect(heard.filter((one) => one.kind === "draft")).toHaveLength(1);
  }, 60_000);

  it("shows what the step before came to inside a step the user checks", async () => {
    const { resolver } = scriptedTeam({ step: () => "Three parcels are late." });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save({ ...RELEASE, steps: [step("sum", "Write the summary", "Writer"), step("check", "Check the summary before it goes anywhere", null)] });
    await hands(app.client()).start();
    await openWindow(app, null);
    await list().findByText("Waiting for you", {}, LONG);
    fireEvent.click(list().getByRole("button", { name: /Product release 1\.8/ }));
    expect((await page().findByRole("region", { name: "From step 1" }, LONG)).textContent).toContain("Three parcels are late.");
    expect(page().getByText(/From step 1, by Writer/)).toBeTruthy();
    expect(page().getByRole("button", { name: "Mark as done" })).toBeTruthy();
  }, 60_000);

  it("opened again, doesn't say a new runbook is gone before it has read anew", async () => {
    const { resolver } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save();
    let open = (): void => {};
    let gate = Promise.resolve();
    const fetcher: typeof fetch = async (...asked) => (HELD.test(String(asked[0])) && (await gate), app.fetcher(...asked));
    const hold = () => void (gate = new Promise((resolve) => (open = resolve)));
    const show = await openPageAlone(fetcher);
    show();
    await page().findByRole("button", { name: RELEASE.name }, LONG);
    show(null);
    await mine.save({ ...RELEASE, id: "book-new", name: "Brand new" });
    hold();
    show("book.book-new");
    expect(await page().findByRole("status", { name: "Loading" }, LONG)).toBeTruthy();
    expect(page().queryByText(/no longer kept/)).toBeNull();
    open();
    expect(await page().findByRole("heading", { name: "Brand new" }, LONG)).toBeTruthy();
    show("book.never-was");
    expect(await page().findByText("This runbook is no longer kept.", {}, LONG)).toBeTruthy();
  }, 60_000);

  it("opened again, shows a teammate's earlier question but takes no answer until it has read anew", async () => {
    let finish = (_: string): void => {};
    const { resolver } = scriptedTeam({ step: () => new Promise<string>((resolve) => (finish = resolve)) });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save({ ...RELEASE, steps: [step("a", "List it", "Researcher")] });
    await hands(app.client()).start();
    const task = await waitFor(async () => {
      const id = (await hands(app.client()).run("run-1")).entries[0].attempts[0]?.taskId;
      expect(id).toBeTruthy();
      return id as string;
    }, LONG);
    let open = (): void => {};
    let gate = Promise.resolve();
    // The team's Inbox with a question for the user about that task.
    const fetcher: typeof fetch = async (...asked) => {
      if (HELD.test(String(asked[0]))) await gate;
      const answer = await app.fetcher(...asked);
      if (!String(asked[0]).includes("inbox")) return answer;
      const body = await answer.json();
      body.output.items = [{ task: { taskId: task }, holds: [{ id: "h1", answerable: true, source: { kind: "task" }, ask: { kind: "approval", prompt: "May I go on?" } }] }];
      return Response.json(body, { status: answer.status });
    };
    const show = await openPageAlone(fetcher);
    show("run.run-1");
    const yes = async () => (await page().findByRole("button", { name: "Yes" }, LONG)) as HTMLButtonElement;
    await waitFor(async () => expect((await yes()).disabled).toBe(false), LONG);
    show(null);
    gate = new Promise((resolve) => (open = resolve));
    show("run.run-1");
    expect((await yes()).disabled).toBe(true);
    open();
    await waitFor(async () => expect((await yes()).disabled).toBe(false), LONG);
    finish("The list");
    await waitFor(async () => expect((await hands(app.client()).run("run-1")).ended).not.toBeNull(), LONG);
  }, 60_000);

  it("has a run's own conversation beside its steps, and none beside a runbook or the sample", async () => {
    const { resolver } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save({ ...RELEASE, steps: [step("a", "Sign it", null)] });
    await openWindow(app, "sample");
    await page().findByRole("button", { name: /Remove sample/ }, LONG);
    const box = () => page().queryByLabelText("Message to Runbook Clerk") as HTMLTextAreaElement | null;
    expect(box()).toBeNull();
    fireEvent.click(await list().findByRole("button", { name: /Product release/ }, LONG));
    await press("Start a run");
    expect(box()).toBeNull();
    await press("Start");
    await page().findByRole("button", { name: "Mark as done" }, LONG);
    await waitFor(() => expect(box()).not.toBeNull(), LONG);
    fireEvent.change(box()!, { target: { value: "What waits for me?" } });
    fireEvent.click(page().getByRole("button", { name: "Send" }));
    expect(await page().findByText("Noted.", {}, LONG)).toBeTruthy();
    // It is this run's, by its name: what is asked there is about these steps.
    const run = (await hands(app.client()).shelf()).runs[0]!.id as string;
    expect(box()!.dataset.sessionId).toBe(`runbook-of-${run}`);
    await press("Hide Runbook Clerk");
    expect(page().getByRole("button", { name: "Show Runbook Clerk" })).toBeTruthy();
  }, 60_000);

  it("starts with one line and a labelled sample that one press removes, and stores nothing of it", async () => {
    const app = await openPlugin(SLUG);
    await openWindow(app);
    await press("Show me a sample");
    expect(await page().findByText("Sample.")).toBeTruthy();
    await press("Have a teammate do it");
    expect(await page().findByRole("region", { name: "What came of it" }, LONG)).toBeTruthy();
    expect(await hands(app.client()).shelf()).toEqual({ runbooks: [], runs: [] });
    await press("Remove sample");
    expect(await page().findByRole("button", { name: "Start from notes" })).toBeTruthy();
  }, 60_000);

  it("opens what the list names, with the run already where it waits", async () => {
    const { resolver } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save(ASKING);
    await hands(app.client()).start();
    await openWindow(app, null);
    expect(await list().findByText("Waiting for you", {}, LONG)).toBeTruthy();
    expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(1);
    const entry = list().getByRole("button", { name: /Product release 1\.8/ });
    fireEvent.click(entry);
    await press("Approve");
    expect(entry.getAttribute("aria-current")).toBe("page");
    await press("‹ Product release");
    expect(await page().findByRole("button", { name: "Start a run" })).toBeTruthy();
    expect(list().getByRole("button", { name: /Product release 3 steps/ }).getAttribute("aria-current")).toBe("page");
  }, 60_000);

  it("offers to make a runbook of a reply that lists steps, and of no other", async () => {
    const app = await openPlugin(SLUG);
    const Button = await loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx");
    const opened: unknown[] = [];
    const Plain = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => <button onClick={onClick}>{children}</button>;
    const of = (text: string) => <Button text={text} openPage={(...said: unknown[]) => opened.push(said)} ReplyButton={Plain} />;
    const { rerender } = render(of("It went well."));
    expect(screen.queryByRole("button")).toBeNull();
    rerender(of("1. Pack\n2. Ship\n3. Tell them"));
    await press("Make a runbook", screen);
    expect(opened).toEqual([["runbooks", "notes"]]);
    cleanup();
    await openWindow(app, "notes");
    expect(((await page().findByLabelText(/What should your team do each time/)) as HTMLTextAreaElement).value).toContain("2. Ship");
  }, 60_000);

  it("turns a runbook that leaves every step to the user into one their team runs, and keeps its past", async () => {
    const mineOnly = { ...RELEASE, steps: [step("review", "Review the pull request", null, { days: 2 }), step("share", "Share the findings", null)] };
    const { resolver, heard } = scriptedTeam({
      step: () => "",
      draft: () => ({ name: "Product release", about: "", needs: ["Pull request number"], steps: [{ title: "Review the pull request", how: "", proof: "", owner: "team", quote: "" }, { title: "Put the findings in one list", how: "", proof: "", owner: "team", quote: "" }] }),
    });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save(mineOnly);
    await openWindow(app);
    await press("Product release");
    await press("Let my team run it");
    await page().findByText(/nothing is saved yet/, {}, LONG);
    expect((await mine.shelf()).runbooks[0].steps[0].owner).toBeNull();
    await press("Save changes");
    await waitFor(async () => expect((await mine.shelf()).runbooks[0]).toMatchObject({ needs: ["Pull request number"], steps: [{ id: "review", owner: "auto", days: 2 }, { owner: "auto" }] }), LONG);
    expect(heard.find((one) => one.kind === "draft")!.prompt).toContain("Share the findings");
  }, 60_000);

  it("refuses a step that says nothing, and opens it", async () => {
    const app = await openPlugin(SLUG);
    await hands(app.client()).save();
    await openWindow(app);
    await press("Product release");
    await press("Edit");
    await press(/Write the notes/);
    await write(/What has to be done/, "");
    await press("Save changes");
    expect(await page().findByRole("alert", {}, LONG)).toBeTruthy();
    expect((await hands(app.client()).shelf()).runbooks[0].version).toBe(1);
  }, 60_000);
});
