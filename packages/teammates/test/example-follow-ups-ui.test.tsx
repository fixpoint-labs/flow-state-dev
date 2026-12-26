/** The `follow-ups` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import type { ComponentType, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { plusDays } from "../../../plugins/follow-ups/ui/rules";
import { openedFollowUps, promised, reader, update } from "./example-follow-ups-reader";
import { closePlugins, loadScreen } from "./example-plugin-host";

const SLUG = "follow-ups";
const LONG = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const button = (name: string | RegExp) => screen.findByRole("button", { name }, LONG);
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
async function open(model = reader([]), windows = 1) {
  const [app, Sheet, Launch] = await Promise.all([openedFollowUps(model), loadScreen<{ item?: string }>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const views = Array.from({ length: windows }, () =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Launch />
        <Sheet />
      </FlowProvider>,
    ),
  );
  return { app, views };
}

describe("follow-ups screens", () => {
  it("takes notes in, has new promises confirmed, and closes one from later notes with one press", async () => {
    const promise = "Dana: I'll send finance the Q3 numbers.";
    const done = "Dana: the Q3 numbers went out.";
    await open(reader([{ promises: [promised(promise, { who: "Dana", what: "send the Q3 numbers" })], updates: [] }, { promises: [], updates: [update("p1", "done", done)] }]));
    fireEvent.change(await screen.findByLabelText("Meeting notes or transcript", {}, LONG), { target: { value: promise } });
    await press("Find follow-ups");
    // Whose promise "I" is depends on it, so it is asked for.
    expect((await screen.findByRole("alert")).textContent).toMatch(/Add your name/);
    fireEvent.change(screen.getByLabelText(/^Your name/), { target: { value: "Alex" } });
    await press("Find follow-ups");
    await press(/^Add: /);
    expect(await button(/^All open 1/)).toBeTruthy();

    await press("Add notes");
    fireEvent.change(screen.getByLabelText("Meeting notes or transcript"), { target: { value: done } });
    await press("Find follow-ups");
    expect(await screen.findByText("Looks done", {}, LONG)).toBeTruthy();
    // Both sentences, side by side, before anything closes.
    const card = screen.getByText("Looks done").closest("li")!;
    expect(within(card).getByText(promise)).toBeTruthy();
    expect(within(card).getByText(done)).toBeTruthy();
    await press(/^Close it: /);
    expect(await button(/^Closed 1/)).toBeTruthy();
    // Back as it was: open, with the news still to answer.
    await press("Undo");
    expect(await screen.findByText("Looks done", {}, LONG)).toBeTruthy();
    expect(await button(/^All open 1/)).toBeTruthy();
  }, 60_000);

  it("shows a labelled sample, opens a sentence in its notes, and removes the sample in one press", async () => {
    await open();
    await press("Show me a sample");
    expect(await screen.findByText("Sample.")).toBeTruthy();
    await press(/^Show in notes.*numbers went out/);
    expect((await screen.findByText(/the Q3 numbers went out to finance/, { selector: "mark" }, LONG)).tagName).toBe("MARK");
    await press("Back");
    await press("Remove sample");
    expect(await screen.findByText(/Keep track of what people promised/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Promises from meetings")).toBeTruthy(), LONG);
  }, 60_000);

  it("works as a page too: the address says which promise is open, and a link finds one that is closed", async () => {
    const [app, Page] = await Promise.all([openedFollowUps(reader([])), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
    await app.run("loadSample", { today: "2026-12-22" });
    const { promises, changes } = await app.show();
    const [here, closed] = [promises.find((one) => one.status === "open" && !changes.some((change) => change.promise === one.id))!, promises.find((one) => one.status === "done")!];
    const went: unknown[] = [];
    const page = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(...to) => went.push(to)} />
      </FlowProvider>
    );
    const { container, rerender } = render(page());
    const line = (id: string) => container.querySelector(`[data-id="${id}"] .fu-main`)!;
    await waitFor(() => expect(line(here.id)).toBeTruthy(), LONG);
    fireEvent.click(line(here.id));
    expect(went).toEqual([[SLUG, here.id]]);
    // The page opens it only once the address says so.
    expect(line(here.id).getAttribute("aria-expanded")).toBe("false");
    rerender(page(here.id));
    expect(line(here.id).getAttribute("aria-expanded")).toBe("true");
    rerender(page(closed.id));
    await waitFor(() => expect(line(closed.id).getAttribute("aria-expanded")).toBe("true"));
    rerender(page("add"));
    await press("Cancel");
    expect(went.at(-1)).toEqual([SLUG, undefined]);
    // The browser's Back leaves the form too.
    rerender(page());
    rerender(page("add"));
    await waitFor(() => expect(container.querySelector("[data-paste]")).toBeTruthy());
    rerender(page());
    await waitFor(() => expect(container.querySelector("[data-paste]")).toBeNull());
  }, 60_000);

  it("says once what a promise is now: news stands in place of its row, with no nudge", async () => {
    await open();
    await press("Show me a sample");
    const card = (await screen.findByText("Looks done")).closest("li")!;
    expect(within(card).getByText("Send the Q3 numbers to finance")).toBeTruthy();
    expect(screen.getAllByText("Send the Q3 numbers to finance")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Nudge Dana/ })).toBeNull();
    // Still late once the user says so.
    await press(/^Still open: Send the Q3 numbers/);
    expect(await button(/^Nudge Dana about/)).toBeTruthy();
  }, 60_000);

  it("keeps the meeting's day while the notes are fetched from another window, and what is typed while others are read", async () => {
    const model = reader([{ promises: [], updates: [] }]);
    const { app } = await open(model);
    fireEvent.change(await screen.findByLabelText("Held on", {}, LONG), { target: { value: "2026-12-01" } });
    fireEvent(window, new Event("focus"));
    expect((screen.getByLabelText("Held on") as HTMLInputElement).value).toBe("2026-12-01");
    fireEvent.change(screen.getByLabelText(/^Your name/), { target: { value: "Alex" } });
    fireEvent.change(screen.getByLabelText("Meeting notes or transcript"), { target: { value: "Notes A" } });
    await press("Find follow-ups");
    expect(localStorage.getItem("follow-ups.draft")).toBeNull();
    localStorage.setItem("follow-ups.draft", JSON.stringify({ text: "Notes B", title: "", day: null }));
    await waitFor(async () => expect((await app.show()).notes).toMatchObject([{ state: "read", day: "2026-12-01", title: "Notes A" }]), LONG);
    await press("Add notes");
    expect((screen.getByLabelText("Meeting notes or transcript") as HTMLTextAreaElement).value).toBe("Notes B");
  }, 60_000);

  it("writes one nudge for everything a person owes, and records it only when the user says it went out", async () => {
    const { app } = await open();
    await press("Show me a sample");
    await press(/^Keep .*: Get the Brightline/);
    await press(/^Nudge Sam about/);
    const text = (await screen.findByLabelText(/Nothing is sent from here/)) as HTMLTextAreaElement;
    expect(text.value).toMatch(/^Hi Sam,[^]*Get the Brightline contract signed \(was due/);
    expect((await app.show()).promises.find((one) => one.who === "Sam" && one.status === "open")!.nudged).toEqual([]);
    await press("I sent it");
    await waitFor(async () => expect((await app.show()).promises.find((one) => one.who === "Sam" && one.status === "open")!.nudged).toHaveLength(1), LONG);
  }, 60_000);

  it("saves only what this form changed, whatever another window changed while it was open", async () => {
    const { app } = await open();
    await press("Show me a sample");
    await press(/^Share the pricing one-pager/);
    await press("Edit");
    const { id, due: before } = (await app.show()).promises.find((one) => /pricing one-pager/.test(one.what))!;
    const due = plusDays(before!, 2);
    const shown = () => document.querySelector(`[data-id="${id}"] .fu-due`)!.textContent;
    const was = shown();
    await app.run("act", { act: { do: "edit", id, due } });
    // This window has seen it: only the form still has the old day.
    await waitFor(() => expect(shown()).not.toBe(was), LONG);
    fireEvent.change(screen.getByLabelText(/^Who/), { target: { value: "Bob" } });
    await press("Save");
    await waitFor(async () => expect((await app.show()).promises.find((one) => one.id === id)).toMatchObject({ who: "Bob", due }), LONG);
  }, 60_000);

  it("keeps two windows in step", async () => {
    const { views } = await open(reader([]), 2);
    const [one, two] = views.map((view) => within(view.container));
    fireEvent.click(await one!.findByRole("button", { name: "Show me a sample" }, LONG));
    fireEvent.click(await two!.findByRole("button", { name: "Done: Book five usability sessions" }, LONG));
    await waitFor(() => expect(one!.queryByRole("button", { name: "Done: Book five usability sessions" })).toBeNull(), LONG);
  }, 60_000);

  it("puts a teammate's reply below notes not sent yet, once, and opens the page or the sheet", async () => {
    type Props = { text: string; openPage?: (key: string, item?: string) => void; openSheet: (key: string, item?: string) => void; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> };
    const Find = await loadScreen<Props>(SLUG, "reply-button.tsx");
    const opened: unknown[] = [];
    const reply = "Summary of the call. ".repeat(6);
    localStorage.setItem("follow-ups.draft", JSON.stringify({ text: "My own notes" }));
    render(<Find text={reply} openSheet={(...to) => opened.push(to)} ReplyButton={({ onClick, children }) => <button onClick={onClick}>{children}</button>} />);
    await press("Find follow-ups");
    await press("Find follow-ups");
    expect(JSON.parse(localStorage.getItem("follow-ups.draft")!).text).toBe(`My own notes\n\n${reply}`);
    expect(opened[0]).toEqual(["follow-ups/main", "add"]);
    cleanup();
    render(<Find text={reply} openPage={(...to) => opened.push(to)} openSheet={() => undefined} ReplyButton={({ onClick, children }) => <button onClick={onClick}>{children}</button>} />);
    await press("Find follow-ups");
    expect(opened.at(-1)).toEqual(["follow-ups", "add"]);
  });
});
