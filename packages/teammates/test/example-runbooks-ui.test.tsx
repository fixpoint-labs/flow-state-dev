/** The `runbooks` example plugin's screens, built as the page builds them, over the real host. What a user does from the first press to the record of a finished run. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin } from "./example-plugin-host";
import { hands, RELEASE, scriptedTeam, SLUG } from "./example-runbooks-model";

const LONG = { timeout: 15_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

/** Teammates with the sidebar row and the sheet open, as one window has them. */
async function openWindow(app: OpenedPlugin, item?: string) {
  const [Sheet, Launch] = await Promise.all([loadScreen<{ item?: string }>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  return render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <nav>
        <Launch />
      </nav>
      <main>
        <Sheet {...(item === undefined ? {} : { item })} />
      </main>
    </FlowProvider>,
  );
}
const press = async (name: string | RegExp) => {
  const button = await screen.findByRole("button", { name }, LONG);
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false), LONG);
  fireEvent.click(button);
};
const write = async (label: string | RegExp, text: string) => fireEvent.change(await screen.findByLabelText(label, {}, LONG), { target: { value: text } });

describe("runbooks screens", () => {
  it("runs a runbook: teammates hand in their steps, it waits for each approval over a restart, and the user's step needs its proof", async () => {
    const { resolver, heard } = scriptedTeam({ step: (task) => (task.includes("List what changed") ? "- CSV export, change 412" : "CSV export is here.") });
    let app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
    await openWindow(app);

    await press("Product release");
    await press("Start a run");
    await write("Version", "1.8");
    await press("Start");

    // The first teammate's result, with the words that prove it, and nothing further until the user says so.
    await screen.findByText("Found in the result", {}, LONG);
    expect(screen.getByText("List what changed in 1.8")).toBeTruthy();
    expect((await hands(app.client()).shelf()).runs[0].entries[1].openedAt).toBeNull();

    cleanup();
    app = await app.restart();
    await openWindow(app);
    await waitFor(() => expect(within(screen.getByRole("navigation")).getByText("1 waiting for you")).toBeTruthy(), LONG);
    await press(/Product release 1\.8/);
    await press("Approve");

    // The next teammate gets the approved result, as material.
    await screen.findByText(/CSV export is here\./, { selector: ".rb-prose *" }, LONG);
    expect(heard.filter((one) => one.kind === "step").at(-1)!.prompt).toContain("change 412");
    await press("Approve");

    const done = await screen.findByRole("button", { name: "Mark as done" }, LONG);
    expect((done as HTMLButtonElement).disabled).toBe(true);
    await write(/Your proof/, "https://example.com/support/1");
    await press("Mark as done");
    expect((await screen.findAllByText(/^Finished/, {}, LONG)).length).toBeGreaterThan(0);

    // The run is beside the others on the runbook's own screen.
    await press("‹ Product release");
    const past = await screen.findByRole("region", { name: "The last runs, step by step" }, LONG);
    expect(within(past).getByText("Waited for you")).toBeTruthy();
    expect(within(past).getByRole("button", { name: "1.8" })).toBeTruthy();
  }, 60_000);

  it("sends a result back with a note, and keeps both results", async () => {
    let turn = 0;
    const { resolver, heard } = scriptedTeam({ step: () => ((turn += 1) === 1 ? "First try" : "Second try") });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await screen.findByText("Found in the result", {}, LONG);
    await press("Send back");
    await write(/What should Researcher change/, "Add the links");
    await press("Send it back");
    await waitFor(() => expect(screen.getByRole("region", { name: "Researcher’s result" }).textContent).toContain("Second try"), LONG);
    expect(screen.getByText(/Result 1, sent back: Add the links/)).toBeTruthy();
    expect(heard.filter((one) => one.kind === "step").at(-1)!.prompt).toContain("Add the links");
  }, 60_000);

  it("lets the user try a failed step again or do it themselves", async () => {
    let turn = 0;
    const { resolver } = scriptedTeam({
      step: () => {
        if ((turn += 1) === 1) throw new Error("The model is overloaded.");
        return "Now it worked";
      },
    });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await screen.findByText(/Researcher didn’t finish\./, {}, LONG);
    await press("Try again");
    await waitFor(() => expect(screen.getByRole("region", { name: "Researcher’s result" }).textContent).toContain("Now it worked"), LONG);
    await press("Do it myself");
    await write(/Your proof/, "I made the list");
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
    await within(screen.getByRole("navigation")).findByText("1 late, 2 waiting for you", {}, LONG);
    const names = () => screen.getAllByRole("button", { name: /^Product release (early|overdue)/ }).map((one) => /early|overdue/.exec(one.textContent!)![0]);
    // It was opened after the other, and still comes first.
    expect(names()).toEqual(["overdue", "early"]);
    await press(/Product release overdue/);
    expect(await screen.findByText(/^Step 2 is late, due Feb 1/, {}, LONG)).toBeTruthy();

    // The date is on the later step, which isn't open yet.
    await press(/List what changed/);
    fireEvent.click(await screen.findByRole("button", { name: "Change the due date" }, LONG));
    await write("Due", far);
    await press("Set the date");
    await waitFor(() => expect(screen.queryByText(/is late/)).toBeNull(), LONG);
    await within(screen.getByRole("navigation")).findByText("2 waiting for you", {}, LONG);
  }, 60_000);

  it("keeps a note for next time that is still being written when the step is marked as done", async () => {
    const { resolver } = scriptedTeam({ step: () => "" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save({ ...RELEASE, steps: [RELEASE.steps[2]!, RELEASE.steps[1]!] });
    await mine.start("run-1", {});
    await openWindow(app, "run.run-1");
    await write(/Your proof/, "https://example.com/support/1");
    await press("Add a note for next time");
    await write(/For next time/, "Tell them a day earlier");
    await press("Mark as done");
    await waitFor(async () => expect((await mine.run()).entries[0]).toMatchObject({ lesson: "Tell them a day earlier", done: { by: "you" } }), LONG);
  }, 60_000);

  it("shows the user's note from the last run on the step, and tells the teammate", async () => {
    const { resolver, heard } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    const mine = hands(app.client());
    await mine.save();
    await mine.start("run-old", { version: "1.7" });
    await mine.edit({ do: "lesson", at: 0, text: "Leave out internal changes" }, "run-old");
    await mine.edit({ do: "stop", why: "" }, "run-old");
    await mine.start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    expect(await screen.findByText(/Leave out internal changes/, { selector: ".rb-last" }, LONG)).toBeTruthy();
    await screen.findByText("Found in the result", {}, LONG);
    expect(heard.find((one) => one.kind === "step")!.prompt).toContain("Leave out internal changes");
  }, 60_000);

  it("says so when a result is approved without its proof, on the step and in the record", async () => {
    const { resolver } = scriptedTeam({ step: () => "I looked into it.", judge: () => ({ met: false, quote: "", missing: "There is no list." }) });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
    await hands(app.client()).start();
    await openWindow(app);
    await press(/Product release 1\.8/);
    await screen.findByText("Proof not found", {}, LONG);
    await press("Approve anyway");
    expect(await screen.findByText(/approved without its proof/, {}, LONG)).toBeTruthy();
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void (copied = text) } });
    await press("Copy the record");
    await waitFor(() => expect(copied).toContain("Approved without its proof: There is no list."));
  }, 60_000);

  it("gives a step to its teammate once, however many windows are open", async () => {
    const { resolver, heard } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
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
        steps: [
          { title: "Send the invoices", how: "", proof: "", owner: "you", quote: "sent the invoices" },
          { title: "Call the bank", how: "", proof: "", owner: "teammates.nobody", quote: "the bank asked for it" },
        ],
      }),
    });
    const app = await openPlugin(SLUG, { model: resolver });
    await openWindow(app);
    await press("Start from notes");
    await write(/How did it go last time/, "First I sent the invoices. Then I closed the books.");
    await press("Draft the steps");
    expect(await screen.findByText(/sent the invoices/, { selector: ".rb-from" }, LONG)).toBeTruthy();
    expect(screen.getAllByText("Not in your notes")).toHaveLength(1);
    expect((await hands(app.client()).shelf()).runbooks).toHaveLength(0);
    await press("Save the runbook");
    await waitFor(async () => expect((await hands(app.client()).shelf()).runbooks[0]).toMatchObject({ name: "Month end", steps: [{ owner: null }, { owner: null }] }), LONG);
  }, 60_000);

  it("starts with one line and a labelled sample that one press removes, and stores nothing of it", async () => {
    const app = await openPlugin(SLUG);
    await openWindow(app);
    await press("Show me a sample");
    expect(await screen.findByText("Sample.")).toBeTruthy();
    await press("Approve");
    await screen.findByRole("button", { name: "Mark as done" });
    expect(await hands(app.client()).shelf()).toEqual({ runbooks: [], runs: [] });
    await press("Remove sample");
    expect(await screen.findByRole("button", { name: "Start from notes" })).toBeTruthy();
  }, 60_000);

  it("as a page with a list beside it: opens what the list names, and moves the runs on while only the list is there", async () => {
    const { resolver } = scriptedTeam({ step: () => "The list" });
    const app = await openPlugin(SLUG, { model: resolver });
    await hands(app.client()).save();
    await hands(app.client()).start();
    const [Page, List] = await Promise.all([loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx"), loadScreen<Record<string, unknown>>(SLUG, "main-list.tsx")]);
    function Window() {
      const [page, setPage] = useState<{ key: string; item?: string }>();
      const openPage = (key: string, item?: string) => setPage({ key, ...(item === undefined ? {} : { item }) });
      return (
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <nav>
            <List page={page} openPage={openPage} />
          </nav>
          <main>{page === undefined ? null : <Page item={page.item} openPage={openPage} />}</main>
        </FlowProvider>
      );
    }
    render(<Window />);
    const list = within(screen.getByRole("navigation"));
    expect(await list.findByText("Waiting for you", {}, LONG)).toBeTruthy();
    expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(1);
    const entry = list.getByRole("button", { name: /Product release 1\.8/ });
    fireEvent.click(entry);
    await press("Approve");
    expect(entry.getAttribute("aria-current")).toBe("page");
    await press("‹ Product release");
    expect(await screen.findByRole("button", { name: "Start a run" })).toBeTruthy();
    expect(list.getByRole("button", { name: /Product release 3 steps/ }).getAttribute("aria-current")).toBe("page");
  }, 60_000);

  it("offers to make a runbook of a reply that lists steps, and of no other", async () => {
    const app = await openPlugin(SLUG);
    const Button = await loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx");
    const opened: unknown[] = [];
    const Plain = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => <button onClick={onClick}>{children}</button>;
    const of = (text: string) => <Button text={text} openSheet={(...said: unknown[]) => opened.push(said)} ReplyButton={Plain} />;
    const { rerender } = render(of("It went well."));
    expect(screen.queryByRole("button")).toBeNull();
    rerender(of("1. Pack\n2. Ship\n3. Tell them"));
    await press("Make a runbook");
    expect(opened).toEqual([["runbooks/main", "notes"]]);
    cleanup();
    await openWindow(app, "notes");
    expect(((await screen.findByLabelText(/How did it go last time/)) as HTMLTextAreaElement).value).toContain("2. Ship");
  }, 60_000);

  it("refuses a teammate's step with nothing to check it by, and says which", async () => {
    const app = await openPlugin(SLUG);
    await hands(app.client()).save({ ...RELEASE });
    await openWindow(app);
    await press("Product release");
    await press("Edit");
    await press(/Write the notes/);
    await write(/What proves it’s done/, "");
    await press("Save changes");
    expect(await screen.findByText(/Say what proves step 2 is done/)).toBeTruthy();
  }, 60_000);
});
