/** The `night-shift` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import type { Night } from "../../../plugins/night-shift/ui/rules";
import { JOBS, nightModel, QUESTION } from "./example-night-shift-model";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin } from "./example-plugin-host";

const SLUG = "night-shift";
const SOON = { timeout: 15_000 };
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
// The test DOM has no locks. As the browser's: one holder at a time, across windows.
let held: Promise<unknown> = Promise.resolve();
const locks = { request: (_name: string, work: () => Promise<unknown>) => (held = held.catch(() => undefined).then(work)) };
beforeAll(() => Object.defineProperty(navigator, "locks", { value: locks, configurable: true }));
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const tasksOf = async (app: OpenedPlugin) => ((await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { goal: string; status: string }[] }).tasks;

async function open(model = nightModel()) {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadScreen(SLUG, "night-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (on: OpenedPlugin = app) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={on.fetcher}>
        <Launch />
        <Sheet />
      </FlowProvider>,
    );
  return { app, show };
}
const entry = (text: string) => within(screen.getByRole("listitem", { name: text }));
async function drop(text: string, who = "Researcher", button = "Drop it in the tray") {
  const pick = (await screen.findByLabelText("Who does it")) as HTMLSelectElement;
  await waitFor(() => expect(pick.options.length).toBeGreaterThan(0), SOON);
  fireEvent.change(pick, { target: { value: [...pick.options].find((one) => one.text === who)!.value } });
  fireEvent.change(screen.getByLabelText("What should be done by morning?"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: button }));
  await screen.findByRole("heading", { name: text }, SOON);
}
/** The words on the sky. A headline keeps its numbers with their words by a space that doesn't break. */
const headline = (text: string, window = document.body) => within(window).findByRole("heading", { level: 2, name: (name) => name.replace(/\s/g, " ") === text }, SOON);

describe("night-shift screens", () => {
  it("shows a labelled sample until it is hidden, and offers jobs only to teammates who take them", async () => {
    const { show } = await open();
    show();
    expect(await screen.findByText("Sample.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(screen.queryByText("Sample.")).toBeNull();
    const pick = screen.getByLabelText("Who does it") as HTMLSelectElement;
    await waitFor(() => expect(pick.options.length).toBeGreaterThan(3), SOON);
    const names = [...pick.options].map((one) => one.text);
    expect(names).toContain("Writer");
    expect(names.join()).not.toMatch(/Owl|Plugin/);
    // Coder can't start without a coding tool, so each one that is ready is a choice of its own.
    expect(names).not.toContain("Coder");
    expect(names).toContain("Coder, with Codex");
  });

  it("three jobs in the evening are one card in the morning: done, blocked, needs you", async () => {
    const { show } = await open();
    show();
    await drop(JOBS.done);
    expect(screen.queryByText("Sample.")).toBeNull();
    await drop(JOBS.blocked);
    await drop(JOBS.needs, "Writer");
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));

    await headline("1 done, 1 blocked, 1 needs you");
    expect(screen.getAllByRole("listitem").map((one) => within(one).getByRole("heading").textContent)).toEqual([JOBS.needs, JOBS.blocked, JOBS.done]);
    expect(entry(JOBS.blocked).getByText("It needs a newer Node.")).toBeTruthy();
    fireEvent.click(entry(JOBS.done).getByText("Read the full answer"));
    expect(entry(JOBS.done).getByText("The middle option fits best. It costs half as much.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("1 needs you")).toBeTruthy(), SOON);

    // The question is answered on the card, and the same job goes on to its end.
    fireEvent.change(entry(JOBS.needs).getByLabelText(`Your answer to: ${QUESTION}`), { target: { value: "They keep it" } });
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Answer" }));
    await headline("2 done, 1 blocked");

    // A blocked job goes back to the same teammate.
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Try again" }));
    await headline("All 3 done");
    fireEvent.click(screen.getByRole("button", { name: "Clear the card" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await headline("Drop in jobs tonight. Read one card in the morning.");
  }, 60_000);

  it("says a job broke, takes one more during the night, and calls one off", async () => {
    const model = nightModel();
    const { app, show } = await open(model);
    show();
    await drop(JOBS.fails);
    await drop(JOBS.slow, "Writer");
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));
    await waitFor(() => expect(entry(JOBS.fails).getByText("Blocked")).toBeTruthy(), SOON);
    expect(screen.queryByRole("button", { name: "Clear the card" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add another job" }));
    await drop(JOBS.done, "Researcher", "Add and start");
    await waitFor(() => expect(entry(JOBS.done).getByText("Done")).toBeTruthy(), SOON);

    await waitFor(() => expect((entry(JOBS.slow).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    await headline("1 done, 1 blocked");
    // Called off means stopped, not only out of sight.
    expect((await tasksOf(app)).find((task) => task.goal === JOBS.slow)?.status).toBe("cancelled");
    await waitFor(() => expect(model.stopped).toEqual([JOBS.slow]), SOON);
  }, 60_000);

  it("hands every job over once when two windows are open, and shows both the same card", async () => {
    const { app, show } = await open();
    const first = show();
    await drop(JOBS.done);
    const second = show();
    const buttons = await waitFor(() => {
      const found = [first, second].map((window) => within(window.container).getByRole("button", { name: "Start the night" }));
      return found;
    }, SOON);
    for (const button of buttons) fireEvent.click(button);
    for (const window of [first, second]) await headline("Done", window.container);
    expect(await tasksOf(app)).toHaveLength(1);
  }, 60_000);

  it("still follows, and can still stop, a job whose hand-over was never saved", async () => {
    const { app, show } = await open();
    const losing: typeof fetch = (input, init) => (String(init?.body).includes('"do":"filed"') ? Promise.reject(new Error("The connection dropped")) : app.fetcher(input, init));
    show({ ...app, fetcher: losing });
    await drop(JOBS.slow);
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));
    await waitFor(() => expect(entry(JOBS.slow).getByText("Researcher is working on it")).toBeTruthy(), SOON);
    await waitFor(() => expect((entry(JOBS.slow).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: JOBS.slow })).toBeNull(), SOON);
    expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]);
  }, 60_000);

  it("keeps a job on the card when its run couldn't be stopped, and stops it on the next press", async () => {
    const model = nightModel();
    const { app, show } = await open(model);
    let down = true;
    show({ ...app, fetcher: (input, init) => (down && String(input instanceof Request ? input.url : input).endsWith("/abort") ? Promise.reject(new Error("The connection dropped")) : app.fetcher(input, init)) });
    await drop(JOBS.slow);
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));
    await waitFor(() => expect(entry(JOBS.slow).getByText("Researcher is working on it")).toBeTruthy(), SOON);
    await waitFor(() => expect((entry(JOBS.slow).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    expect(await screen.findByText(/That didn't go through/, undefined, SOON)).toBeTruthy();
    expect(entry(JOBS.slow).getByText("Researcher is working on it")).toBeTruthy();
    expect(model.stopped).toEqual([]);
    // The question is still open, so one press tries again.
    down = false;
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: JOBS.slow })).toBeNull(), SOON);
    await waitFor(() => expect(model.stopped).toEqual([JOBS.slow]), SOON);
    expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]);
  }, 60_000);

  it("works a job again when it was taken off the card and put back in the same words", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.blocked);
    await drop(JOBS.done);
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));
    await headline("1 done, 1 blocked");
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Remove" }));
    await headline("Done");
    fireEvent.click(screen.getByRole("button", { name: "Add another job" }));
    await drop(JOBS.blocked, "Researcher", "Add and start");
    await headline("1 done, 1 blocked");
    expect((await tasksOf(app)).filter((task) => task.goal === JOBS.blocked)).toHaveLength(2);
  }, 60_000);

  it("says it can't reach Teammates, and comes back by itself", async () => {
    const { app, show } = await open();
    let down = true;
    show({ ...app, fetcher: (input, init) => (down ? Promise.reject(new Error("Failed to fetch")) : app.fetcher(input, init)) });
    await headline("Can't reach Teammates");
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await headline("Drop in jobs tonight. Read one card in the morning.");
  }, 30_000);

  it("hears a job that ends with no window open, and still has the card after a restart", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.done);
    fireEvent.click(screen.getByRole("button", { name: "Start the night" }));
    await waitFor(() => expect(entry(JOBS.done).queryByText("In the tray")).toBeNull(), SOON);
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Night).jobs[0]!.taskId).not.toBeNull(), SOON);
    cleanup();
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Night).jobs[0]!.signed?.as).toBe("done"), SOON);
    show(await app.restart());
    await headline("Done");
  }, 60_000);

  it("puts a job back in the box to edit, and keeps what was half-written", async () => {
    const { show } = await open();
    show();
    await drop(JOBS.done);
    fireEvent.change(screen.getByLabelText("What should be done by morning?"), { target: { value: "Half a thou" } });
    fireEvent.click(entry(JOBS.done).getByRole("button", { name: "Edit" }));
    await waitFor(() => expect((screen.getByLabelText("What should be done by morning?") as HTMLTextAreaElement).value).toBe(JOBS.done), SOON);
    await drop("Compare two hosting options");
    await waitFor(() => expect((screen.getByLabelText("What should be done by morning?") as HTMLTextAreaElement).value).toBe("Half a thou"), SOON);
  }, 30_000);
});
