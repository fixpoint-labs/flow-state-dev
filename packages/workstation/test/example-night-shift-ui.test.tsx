/** The `night-shift` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { JobList } from "../../../plugins/night-shift/ui/rules";
import { JOBS, jobsModel, QUESTION } from "./example-night-shift-model";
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await closePlugins();
});

const tasksOf = async (app: OpenedPlugin) => ((await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { goal: string; status: string; assignee: string }[] }).tasks;

type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
/** The page, with the line that stands in the sidebar while a job waits */
async function open(model = jobsModel()) {
  const [app, Side, Main] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadScreen(SLUG, "waits.tsx"), loadScreen<PageProps>(SLUG, "list-page.tsx")]);
  const show = (on: OpenedPlugin = app) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={on.fetcher}>
        <Side />
        <Main openPage={() => undefined} />
      </FlowProvider>,
    );
  return { app, show };
}
const startJobs = () => fireEvent.click(screen.getByRole("button", { name: /^Start \d jobs?$/ }));
const entry = (text: string) => within(screen.getByRole("listitem", { name: text }));
async function drop(text: string, who = "Researcher", button = "Add job") {
  const pick = (await screen.findByLabelText("Who does it")) as HTMLSelectElement;
  await waitFor(() => expect(pick.options.length).toBeGreaterThan(0), SOON);
  fireEvent.change(pick, { target: { value: [...pick.options].find((one) => one.text === who)!.value } });
  fireEvent.change(screen.getByLabelText("What needs doing?"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: button }));
  await screen.findByRole("heading", { name: text }, SOON);
}
/** What the list says at the top. A headline keeps its numbers with their words by a space that doesn't break. */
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
    expect(names.join()).not.toMatch(/Checker|Plugin/);
    expect(names).toContain("Codex");
  });

  it("runs three jobs and says of each: done, blocked, or needs you", async () => {
    const { show } = await open();
    show();
    await drop(JOBS.done);
    expect(screen.queryByText("Sample.")).toBeNull();
    await drop(JOBS.blocked);
    await drop(JOBS.needs, "Writer");
    startJobs();

    await headline("1 done, 1 blocked, 1 needs you");
    expect(screen.getAllByRole("listitem").map((one) => within(one).getByRole("heading").textContent)).toEqual([JOBS.needs, JOBS.blocked, JOBS.done]);
    expect(entry(JOBS.blocked).getByText("It needs a newer Node.")).toBeTruthy();
    fireEvent.click(entry(JOBS.done).getByText(/^Read the full answer/));
    expect(entry(JOBS.done).getByText("The middle option fits best. It costs half as much.")).toBeTruthy();
    expect(entry(JOBS.done).getByText("“costs half as much”")).toBeTruthy();
    expect((await screen.findByRole("link", { name: /1 needs you/ }, SOON)).getAttribute("href")).toBe("?page=night-shift");

    // The question is answered on the list, and the same job goes on to its end.
    fireEvent.change(entry(JOBS.needs).getByLabelText(`Your answer to: ${QUESTION}`), { target: { value: "They keep it" } });
    // Its task may still be being named on the list, when nothing can be sent yet.
    fireEvent.click(await entry(JOBS.needs).findByRole("button", { name: "Answer" }, SOON));
    await headline("2 done, 1 blocked");
    await waitFor(() => expect(screen.queryByRole("link", { name: /needs you/ })).toBeNull(), SOON);

    // A blocked job goes back to the same teammate.
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Try again" }));
    await headline("All 3 done");
    fireEvent.click(screen.getByRole("button", { name: "Clear finished" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await headline("Hand over several jobs at once");
  }, 60_000);

  it("says a job broke, takes one more while others run, and calls one off", async () => {
    const model = jobsModel();
    const { app, show } = await open(model);
    show();
    await drop(JOBS.fails);
    await drop(JOBS.slow, "Writer");
    startJobs();
    await waitFor(() => expect(entry(JOBS.fails).getByText("Blocked")).toBeTruthy(), SOON);
    expect(screen.queryByRole("button", { name: "Clear finished" })).toBeNull();

    await drop(JOBS.done, "Researcher", "Add and start");
    await waitFor(() => expect(entry(JOBS.done).getByText("Done")).toBeTruthy(), SOON);

    await waitFor(() => expect((entry(JOBS.slow).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    await headline("1 done, 2 blocked");
    expect(entry(JOBS.slow).getByText("Called off before it finished")).toBeTruthy();
    // Called off means stopped, not only out of sight.
    expect((await tasksOf(app)).find((task) => task.goal === JOBS.slow)?.status).toBe("cancelled");
    await waitFor(() => expect(model.stopped).toEqual([JOBS.slow]), SOON);
  }, 60_000);

  it("hands every job over once when two windows are open, and shows both the same list", async () => {
    const { app, show } = await open();
    const first = show();
    await drop(JOBS.done);
    const second = show();
    const buttons = await waitFor(() => {
      const found = [first, second].map((window) => within(window.container).getByRole("button", { name: "Start 1 job" }));
      return found;
    }, SOON);
    for (const button of buttons) fireEvent.click(button);
    for (const window of [first, second]) await headline("1 done", window.container);
    expect(await tasksOf(app)).toHaveLength(1);
  }, 60_000);

  it("still follows, and can still stop, a job whose hand-over was never saved", async () => {
    const { app, show } = await open();
    const losing: typeof fetch = (input, init) => (String(init?.body).includes('"do":"filed"') ? Promise.reject(new Error("The connection dropped")) : app.fetcher(input, init));
    show({ ...app, fetcher: losing });
    await drop(JOBS.slow);
    startJobs();
    await waitFor(() => expect(entry(JOBS.slow).getByText("Researcher is working on it")).toBeTruthy(), SOON);
    await waitFor(() => expect((entry(JOBS.slow).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Stop it" }));
    await waitFor(() => expect(entry(JOBS.slow).getByText("Called off before it finished")).toBeTruthy(), SOON);
    expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]);
  }, 60_000);

  it("keeps a job on the list when its run couldn't be stopped, and stops it on the next press", async () => {
    const model = jobsModel();
    const { app, show } = await open(model);
    let down = true;
    show({ ...app, fetcher: (input, init) => (down && String(input instanceof Request ? input.url : input).endsWith("/abort") ? Promise.reject(new Error("The connection dropped")) : app.fetcher(input, init)) });
    await drop(JOBS.slow);
    startJobs();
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
    await waitFor(() => expect(entry(JOBS.slow).getByText("Called off before it finished")).toBeTruthy(), SOON);
    await waitFor(() => expect(model.stopped).toEqual([JOBS.slow]), SOON);
    expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]);
  }, 60_000);

  it("sends a done job back with the user's note, and shows whose word a status is", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.done);
    await drop(JOBS.blocked);
    startJobs();
    await headline("1 done, 1 blocked");
    expect(entry(JOBS.done).getByText("Checked by Job Checker")).toBeTruthy();

    // The user overrules the checker, and can take it back.
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Mark as done" }));
    await headline("All 2 done");
    expect(entry(JOBS.blocked).getByText("Marked done by you")).toBeTruthy();
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Undo mark as done" }));
    await headline("1 done, 1 blocked");

    fireEvent.click(entry(JOBS.done).getByRole("button", { name: "Send back" }));
    const note = entry(JOBS.done).getByLabelText(`What should change in: ${JOBS.done}`);
    expect(document.activeElement).toBe(note);
    fireEvent.change(note, { target: { value: "Which is quickest to set up?" } });
    fireEvent.click(entry(JOBS.done).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(entry(JOBS.done).getByText("Option B is quicker to set up.")).toBeTruthy(), SOON);
    expect(entry(JOBS.done).getByText("“Option B takes an hour”")).toBeTruthy();
    expect((await tasksOf(app)).map((task) => task.goal)).toContainEqual(expect.stringContaining("Which is quickest to set up?"));
  }, 60_000);

  it("never shows a result whose words aren't in the answer", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.lie);
    startJobs();
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as JobList).jobs[0]!.ending).not.toBeNull(), SOON);
    // The checker claims 14 and quotes words nobody wrote. It is refused each time, so the job stays unchecked.
    await new Promise((done) => setTimeout(done, 3_000));
    expect(screen.queryByText(/14/)).toBeNull();
    expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as JobList).jobs[0]!.signed).toBeNull();
  }, 30_000);

  it("copies the list, and says so when the browser won't", async () => {
    const { show } = await open();
    show();
    await drop(JOBS.done);
    startJobs();
    await headline("1 done");
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void (copied = text) }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(copied).toContain(`## ${JOBS.done}`);
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    expect(await screen.findByText(/didn't allow copying/)).toBeTruthy();
  }, 30_000);

  it("hands a coding job to the coder that was picked, and keeps its work on this computer", async () => {
    const { app, show } = await open();
    show();
    await drop("Add a line to the README", "Codex");
    startJobs();
    // The test's working folder has no commit to start a change from, so the coder takes the task and says why it stopped.
    await headline("1 blocked");
    expect((await tasksOf(app)).map((task) => task.assignee)).toEqual(["teammates.codex"]);
    // Nobody asked for a pull request, and Workstation opens one by default: a job's work stays on this computer.
    const [{ ownerSessionId: sessionId }] = (await tasksOf(app)) as unknown as [{ ownerSessionId: string }];
    const board = (await app.client().view(viewRef("harnesses", "codingBoard"), { sessionId } as never)).value as { destination: unknown }[];
    expect(board.map((task) => task.destination)).toEqual([{ workIn: "worktree", landOn: "local-branch", pullRequest: null }]);
  }, 60_000);

  it("gives the checker nothing to act with when an answer tells it to", async () => {
    const model = jobsModel();
    const { app, show } = await open(model);
    show();
    await drop(JOBS.trap);
    startJobs();
    // It reads the answer, and tries what the answer says.
    await waitFor(() => expect(model.offered.length).toBeGreaterThan(1), SOON);
    for (const tools of model.offered) expect(tools).toEqual(["getTask", "listDelegates", "listTasks", "readJobList", "signOffJob"]);
    expect((await tasksOf(app)).map((task) => task.goal)).toEqual([JOBS.trap]);
  }, 30_000);

  it("sends a job back whose task is in another conversation, where an earlier version of the list filed it", async () => {
    const { app, show } = await open();
    const client = app.client();
    const edit = async (one: Record<string, unknown>) => ((await (await client.flow(SLUG).send("edit", { edit: one }, { sessionId: "earlier" })).result({ pollMs: 50 })).output as { list: JobList }).list;
    await edit({ do: "add", job: { id: "job-old", text: JOBS.blocked, to: "teammates.researcher", toName: "Researcher" } });
    const job = (await edit({ do: "start" })).jobs[0]!;
    const checker = await createWorkforceClient(client).ensureWorkerSession({ worker: "night-shift.checker" });
    const sent = await client.flow(checker.flowId ?? checker.flowKind).send("createTask_tasks", { goal: job.text, assignee: job.to, labels: [`${job.id}:${job.next}`], metadata: { nightShift: { job: job.id, key: job.next } } }, { sessionId: checker.id });
    const { taskId } = (await sent.result({ pollMs: 50 })).output as { taskId: string };
    await edit({ do: "filed", id: job.id, turn: 1, taskId });
    show();
    await headline("1 blocked");
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Try again" }));
    await headline("1 done");
  }, 30_000);

  it("takes off a waiting job that nobody can answer any more, as the teammate that filed it left the team", async () => {
    const { app, show } = await open();
    const client = app.client();
    const edit = async (one: Record<string, unknown>) => ((await (await client.flow(SLUG).send("edit", { edit: one }, { sessionId: "earlier" })).result({ pollMs: 50 })).output as { list: JobList }).list;
    await edit({ do: "add", job: { id: "job-old", text: JOBS.needs, to: "teammates.writer", toName: "Writer" } });
    const job = (await edit({ do: "start" })).jobs[0]!;
    const team = createWorkforceClient(client);
    const { id } = await team.hire({ id: "filer", settings: { delegates: ["teammates.writer"] } });
    const filer = await team.ensureWorkerSession({ worker: id });
    const sent = await client.flow(filer.flowId ?? filer.flowKind).send("createTask_tasks", { goal: job.text, assignee: job.to, labels: [`${job.id}:${job.next}`], metadata: { nightShift: { job: job.id, key: job.next } } }, { sessionId: filer.id });
    const { taskId } = (await sent.result({ pollMs: 50 })).output as { taskId: string };
    await edit({ do: "filed", id: job.id, turn: 1, taskId });
    show();
    await headline("1 needs you");
    await team.fire(id);
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Stop it" }));
    await headline("Hand over several jobs at once");
  }, 60_000);

  it("fills a page with the list and the open job beside it, and leaves which one is open to the address", async () => {
    // The test DOM measures nothing: a page as wide as a laptop gives it.
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1_100);
    const { app } = await open();
    const Page = await loadScreen<PageProps>(SLUG, "list-page.tsx");
    function Window() {
      const [item, setItem] = useState<string>();
      return (
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <output>{item}</output>
          <Page item={item} openPage={(key, to) => key === SLUG && setItem(to)} />
        </FlowProvider>
      );
    }
    render(<Window />);
    const line = (text: string) => screen.findByRole("button", { name: new RegExp(text) }, SOON);
    const add = async (text: string) => {
      await waitFor(() => expect((screen.getByLabelText("Who does it") as HTMLSelectElement).options.length).toBeGreaterThan(0), SOON);
      fireEvent.change(screen.getByLabelText("What needs doing?"), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Add job" }));
      await line(text);
    };
    await screen.findByLabelText("What needs doing?", undefined, SOON);
    await add(JOBS.done);
    await add(JOBS.blocked);
    startJobs();
    await headline("1 done, 1 blocked");
    const beside = () => within(screen.getByRole("region", { name: "The open job" }));
    // Nobody picked one yet, so the first stays open however the list is sorted.
    expect(beside().getByRole("heading", { name: JOBS.done })).toBeTruthy();
    expect(beside().getByText("The middle option fits best. It costs half as much.")).toBeTruthy();
    fireEvent.click(await line(JOBS.blocked));
    expect(beside().getByRole("heading", { name: JOBS.blocked })).toBeTruthy();
    expect(document.querySelector("output")!.textContent).toMatch(/^job-/);
    expect((await line(JOBS.blocked)).getAttribute("aria-current")).toBe("true");
    fireEvent.click(beside().getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(beside().getByRole("heading", { name: JOBS.done })).toBeTruthy(), SOON);
  }, 60_000);

  it("stops a job that another window started, though this one still shows it as ready", async () => {
    const { app, show } = await open();
    let stale = false;
    show({ ...app, fetcher: (input, init) => (stale && /night-shift/.test(String(input instanceof Request ? input.url : input)) && /views|stream/.test(String(input instanceof Request ? input.url : input)) ? Promise.reject(new Error("Held back")) : app.fetcher(input, init)) });
    await drop(JOBS.slow);
    stale = true;
    const client = app.client();
    const edit = async (one: Record<string, unknown>) => ((await (await client.flow(SLUG).send("edit", { edit: one }, { sessionId: "other-window" })).result({ pollMs: 50 })).output as { list: JobList }).list;
    const job = (await edit({ do: "start" })).jobs[0]!;
    const checker = await createWorkforceClient(client).ensureWorkerSession({ worker: "night-shift.checker" });
    const sent = await client.flow(checker.flowId ?? checker.flowKind).send("createTask_tasks", { goal: job.text, assignee: job.to, labels: [`${job.id}:${job.next}`] }, { sessionId: checker.id });
    const { taskId } = (await sent.result({ pollMs: 50 })).output as { taskId: string };
    await edit({ do: "filed", id: job.id, turn: 1, taskId });
    expect(entry(JOBS.slow).getByText("Ready")).toBeTruthy();
    fireEvent.click(entry(JOBS.slow).getByRole("button", { name: "Remove" }));
    await waitFor(async () => expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]), SOON);
  }, 60_000);

  it("calls off a job that waits for an answer, and keeps it to try again or remove", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.needs, "Writer");
    startJobs();
    await headline("1 needs you");
    // The question can come before the save that names the task.
    await waitFor(() => expect((entry(JOBS.needs).getByRole("button", { name: "Call off" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Call off" }));
    // The second press of a double-click on "Call off" lands here, and stops nothing.
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Stop it" }), { detail: 2 });
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Keep it going" }));
    expect(entry(JOBS.needs).getByText("Needs you")).toBeTruthy();
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Call off" }));
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Stop it" }));
    await headline("1 blocked");
    expect(screen.queryByText(/didn't go through/)).toBeNull();
    expect((await tasksOf(app)).map((task) => task.status)).toEqual(["cancelled"]);
    await waitFor(() => expect((entry(JOBS.needs).getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(false), SOON);
    fireEvent.click(entry(JOBS.needs).getByRole("button", { name: "Try again" }));
    await headline("1 needs you");
  }, 60_000);

  it("starts the jobs that a closed page left behind", async () => {
    const { app, show } = await open();
    const edit = async (one: Record<string, unknown>) => (await app.client().flow(SLUG).send("edit", { edit: one }, { sessionId: "closed-window" })).result({ pollMs: 50 });
    for (const text of [JOBS.done, JOBS.blocked]) await edit({ do: "add", job: { id: text.slice(0, 7).trim(), text, to: "teammates.writer", toName: "Writer" } });
    await edit({ do: "start" });
    const early = show();
    await headline("Handing out the jobs");
    expect(screen.queryByText(/You can close this page/)).toBeNull();
    early.unmount();
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + 61_000);
    show();
    await headline("1 done, 1 blocked");
    expect(await tasksOf(app)).toHaveLength(2);
  }, 60_000);

  it("starts the jobs by itself once Workstation is back from an outage during the hand-out", async () => {
    const { app, show } = await open();
    let away = false;
    show({ ...app, fetcher: (input, init) => (away ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)) });
    await drop(JOBS.done);
    await drop(JOBS.blocked);
    const real = Date.now.bind(Date);
    let late = 0;
    vi.spyOn(Date, "now").mockImplementation(() => real() + late);
    const { fetcher } = app;
    // The start goes through; everything after it doesn't.
    app.fetcher = async (input, init) => {
      const answer = await fetcher(input, init);
      if (String(init?.body).includes('"do":"start"')) away = true;
      return answer;
    };
    startJobs();
    await waitFor(() => expect(away).toBe(true), SOON);
    app.fetcher = fetcher;
    late = 61_000;
    await screen.findAllByText(/Workstation isn't answering/, undefined, SOON);
    // Long enough for a try that fails.
    await new Promise((done) => setTimeout(done, 11_000));
    expect(screen.queryByText(/You can close this page/)).toBeNull();
    away = false;
    late = 90_000;
    await waitFor(() => expect(screen.getByRole("heading", { level: 2 }).textContent!.replace(/\s/g, " ")).toBe("1 done, 1 blocked"), { timeout: 40_000 });
    expect(await tasksOf(app)).toHaveLength(2);
  }, 90_000);

  it("keeps the box and the words in it when the list fills up, and never moves the keyboard into another job's answer", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.needs, "Writer");
    startJobs();
    await headline("1 needs you");
    const edit = async (one: Record<string, unknown>) => (await app.client().flow(SLUG).send("edit", { edit: one }, { sessionId: "setup" })).result({ pollMs: 50 });
    for (let n = 1; n <= 6; n++) await edit({ do: "add", job: { id: `more-${n}`, text: `More ${n}`, to: "teammates.writer", toName: "Writer" } });
    await screen.findByRole("heading", { name: "More 6" }, SOON);
    const box = screen.getByLabelText("What needs doing?") as HTMLTextAreaElement;
    box.focus();
    await drop("The eighth", "Writer", "Add and start");
    expect(await screen.findByText(/The list holds 8 jobs/, undefined, SOON)).toBeTruthy();
    fireEvent.change(box, { target: { value: "The ninth" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("The ninth");
    expect(entry(JOBS.needs).getByLabelText(/^Your answer to/)).toHaveProperty("value", "");
  }, 60_000);

  it("gives back every job that couldn't be added, one after the other", async () => {
    const { app, show } = await open();
    let down = false;
    show({ ...app, fetcher: (input, init) => (down && String(init?.body).includes('"do":"add"') ? Promise.reject(new Error("Failed to fetch")) : app.fetcher(input, init)) });
    const box = (await screen.findByLabelText("What needs doing?", undefined, SOON)) as HTMLTextAreaElement;
    await waitFor(() => expect((screen.getByLabelText("Who does it") as HTMLSelectElement).options.length).toBeGreaterThan(0), SOON);
    const enter = (text?: string) => {
      if (text !== undefined) fireEvent.change(box, { target: { value: text } });
      fireEvent.keyDown(box, { key: "Enter" });
    };
    down = true;
    enter("First job");
    enter("Second job");
    await waitFor(() => expect(box.value).toBe("First job"), SOON);
    await waitFor(() => expect(localStorage.getItem("night-shift.set-aside")).toContain("Second job"), SOON);
    down = false;
    enter();
    await waitFor(() => expect(box.value).toBe("Second job"), SOON);
    enter();
    await screen.findByRole("heading", { name: "Second job" }, SOON);
    expect(box.value).toBe("");
  }, 30_000);

  it("works a job again when it was taken off the list and put back in the same words", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.blocked);
    await drop(JOBS.done);
    startJobs();
    await headline("1 done, 1 blocked");
    fireEvent.click(entry(JOBS.blocked).getByRole("button", { name: "Remove" }));
    await headline("1 done");
    await drop(JOBS.blocked, "Researcher", "Add and start");
    await headline("1 done, 1 blocked");
    expect((await tasksOf(app)).filter((task) => task.goal === JOBS.blocked)).toHaveLength(2);
  }, 60_000);

  it("says it can't reach Workstation, and comes back by itself", async () => {
    const { app, show } = await open();
    let down = true;
    show({ ...app, fetcher: (input, init) => (down ? Promise.reject(new Error("Failed to fetch")) : app.fetcher(input, init)) });
    await headline("Can't reach Workstation");
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await headline("Hand over several jobs at once");
  }, 30_000);

  it("hears a job that ends with no window open, and still has the list after a restart", async () => {
    const { app, show } = await open();
    show();
    await drop(JOBS.done);
    startJobs();
    await waitFor(() => expect(entry(JOBS.done).queryByText("Ready")).toBeNull(), SOON);
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as JobList).jobs[0]!.taskId).not.toBeNull(), SOON);
    cleanup();
    await waitFor(async () => expect(((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as JobList).jobs[0]!.signed?.as).toBe("done"), SOON);
    show(await app.restart());
    await headline("1 done");
  }, 60_000);

  it("puts a job back in the box to edit, and keeps what was half-written", async () => {
    const { show } = await open();
    show();
    await drop(JOBS.done);
    fireEvent.change(screen.getByLabelText("What needs doing?"), { target: { value: "Half a thou" } });
    fireEvent.click(entry(JOBS.done).getByRole("button", { name: "Edit" }));
    await waitFor(() => expect((screen.getByLabelText("What needs doing?") as HTMLTextAreaElement).value).toBe(JOBS.done), SOON);
    await drop("Compare two hosting options");
    await waitFor(() => expect((screen.getByLabelText("What needs doing?") as HTMLTextAreaElement).value).toBe("Half a thou"), SOON);
  }, 30_000);
});
