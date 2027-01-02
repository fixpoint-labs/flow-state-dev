/** The `living-spec` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type ComponentType, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { type Edit, type Spec, stampOf } from "../../../plugins/living-spec/ui/rules";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "living-spec";
/** The folder Workstation is open on: its data folder is what tells the plugin where the project is, as in the real app. */
let project: string;
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, dataRoot: join(project, ".flow-state/data/workstation") }) };
});

beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  project = mkdtempSync(join(tmpdir(), "living-spec-ui-"));
  writeFileSync(join(project, "limits.ts"), "MAX_ROWS = 10_000");
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  rmSync(project, { recursive: true, force: true });
});

const open = async (options: Parameters<typeof openPlugin>[1] = {}) => {
  const [app, Page] = await Promise.all([openPlugin(SLUG, options), loadScreen(SLUG, "main-page.tsx") as Promise<ComponentType<Record<string, unknown>>>]);
  /** The page, with the open line kept where the real one keeps it: outside, in the address. */
  const Main = ({ links }: { links: Record<string, unknown> }) => {
    const [item, setItem] = useState<string>();
    return (
      <>
        <output>{item ?? "none"}</output>
        <Page {...links} item={item} openPage={(_key: string, next?: string) => setItem(next)} />
      </>
    );
  };
  const show = (fetcher = app.fetcher, links: Record<string, unknown> = { openTeammate: () => {}, openTask: () => {} }) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Main links={links} />
      </FlowProvider>,
    );
  return { app, show };
};
const stored = async (app: OpenedPlugin) => ((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { spec: Spec }).spec;
const edit = async (app: OpenedPlugin, edits: Edit[]) => (await app.client().flow(SLUG).send("edit", { edits }, { sessionId: "from-elsewhere" })).result();
/** Two lines, both proven by the same file, the second leaning on the first. */
const seed = async (app: OpenedPlugin) => {
  await edit(app, [{ do: "start", title: "Exports", lines: [{ id: "a", text: "Holds 10,000 rows." }, { id: "b", text: "Takes 10 seconds." }] }]);
  await edit(app, [{ do: "lean", id: "b", on: "a", is: true }]);
  const spec = await stored(app);
  await edit(app, spec.lines.map((line) => ({ do: "check", id: line.id, stamp: stampOf(spec, line), says: "yes", note: "", path: "limits.ts", quote: "MAX_ROWS = 10_000" })));
};
const line = (at: number) => within(document.querySelectorAll<HTMLElement>(".ls-line")[at]!);
/** The open line, beside the list. */
const pane = (at: number) => within(screen.getByRole("region", { name: `Line ${at + 1}` }));
const colors = () => [...document.querySelectorAll<HTMLElement>(".ls-line")].map((node) => node.dataset.state);
const change = (from: string, to: string) => {
  fireEvent.click(screen.getByRole("button", { name: from }));
  const box = screen.getByDisplayValue(from);
  fireEvent.change(box, { target: { value: to } });
  return box;
};
const later = { timeout: 5_000 };

describe("living-spec screens", () => {
  it("opens on a sample where one change turns two green lines grey and offers two tasks, and Undo turns them back", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.");
    expect(colors()).toEqual(["proven", "proven", "proven", "broken", "yours", "open"]);
    fireEvent.click(screen.getByRole("button", { name: "Change line 2 to 50,000" }));
    expect(colors()).toEqual(["proven", "open", "open", "broken", "yours", "open"]);
    expect(screen.getByText("Lines 2 and 3 lost their proof.")).toBeTruthy();
    expect(screen.getByText("Line 2 changed, and this was proven with its old words.")).toBeTruthy();
    expect(screen.getByText("Then check that line 3 still holds.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start 2 tasks" }));
    expect(screen.getByText(/nothing was started/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(colors()).toEqual(["proven", "proven", "proven", "broken", "yours", "open"]);
    expect(screen.getByText("Undone. Lines 2 and 3 are proven again.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("An export holds at most 10,000 rows.");
    // Ready to be shown again.
    expect(screen.getByRole("button", { name: "Change line 2 to 50,000" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(screen.queryByText("Sample.")).toBeNull();
    expect((await stored(app)).title).toBe("");
  });

  it("starts a spec from pasted text, and proves a line from the keyboard with text in a file", async () => {
    const { show } = await open();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Write or paste a list" }, later));
    fireEvent.change(await screen.findByLabelText(/^Requirements/), { target: { value: "# Exports\n- Holds 10,000 rows.\n- Opens in Excel." } });
    fireEvent.click(screen.getByRole("button", { name: "Create with 2 lines" }));
    expect(await screen.findByRole("heading", { name: "Exports" })).toBeTruthy();
    expect(colors()).toEqual(["open", "open"]);

    fireEvent.click(line(0).getByRole("button", { name: /Not proven/ }));
    fireEvent.click(pane(0).getByRole("button", { name: "Add proof" }));
    fireEvent.change(pane(0).getByLabelText(/^The file/), { target: { value: "limits.ts" } });
    fireEvent.change(pane(0).getByLabelText(/^The text in it/), { target: { value: "MAX = 1" } });
    fireEvent.click(pane(0).getByRole("button", { name: "Save proof" }));
    expect((await pane(0).findByRole("alert", {}, later)).textContent).toContain("doesn't say that");
    expect(colors()[0]).toBe("open");
    fireEvent.change(pane(0).getByLabelText(/^The text in it/), { target: { value: "MAX_ROWS = 10_000" } });
    fireEvent.click(pane(0).getByRole("button", { name: "Save proof" }));
    await waitFor(() => expect(colors()).toEqual(["proven", "open"]), later);

    // Your own word is another mark, and counted apart.
    fireEvent.click(line(1).getByRole("button", { name: /Not proven/ }));
    fireEvent.click(pane(1).getByRole("button", { name: "Add proof" }));
    fireEvent.click(pane(1).getByRole("radio", { name: "I checked it myself" }));
    fireEvent.change(pane(1).getByLabelText(/^What did you try/), { target: { value: "Opened one." } });
    fireEvent.click(pane(1).getByRole("button", { name: "Save proof" }));
    expect(await screen.findByText("1 proven, 1 on your word", {}, later)).toBeTruthy();
  }, 20_000);

  it("shows only what needs work when asked, and copies the whole spec with its evidence", async () => {
    const { app, show } = await open();
    await seed(app);
    await edit(app, [{ do: "add", id: "c", text: "Opens in Excel." }]);
    show();
    await waitFor(() => expect(colors()).toEqual(["proven", "proven", "open"]), later);
    fireEvent.click(screen.getByRole("button", { name: "Needs work 1" }));
    expect(colors()).toEqual(["open"]);
    let copied = "";
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (text: string) => void (copied = text) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await screen.findByRole("button", { name: "Copied" });
    vi.unstubAllGlobals();
    expect(copied).toMatch(/# Exports\n\n- \[x\] Holds 10,000 rows\.\n  - Proven: .*MAX_ROWS = 10_000.*limits\.ts/);
    expect(copied).toContain("- [ ] Opens in Excel.\n  - Not proven: Not checked yet.");
  }, 20_000);

  it("says what saving costs before it is saved, and Esc keeps everything as it was", async () => {
    const { app, show } = await open();
    await seed(app);
    show();
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    const box = change("Holds 10,000 rows.", "Holds 50,000 rows.");
    expect(screen.getByText("Saving takes the proof from lines 1 and 2.")).toBeTruthy();
    box.focus();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByDisplayValue("Holds 50,000 rows.")).toBeNull();
    expect(colors()).toEqual(["proven", "proven"]);

    fireEvent.keyDown(change("Holds 10,000 rows.", "Holds 50,000 rows."), { key: "Enter" });
    expect(colors()).toEqual(["open", "open"]);
    await waitFor(async () => expect((await stored(app)).lines[0]!.text).toBe("Holds 50,000 rows."));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(colors()).toEqual(["proven", "proven"]);
    await waitFor(async () => expect((await stored(app)).lines[0]!.text).toBe("Holds 10,000 rows."));
  }, 20_000);

  it("turns a line red by itself when its file changes, and follows another window", async () => {
    const { app, show } = await open();
    await seed(app);
    show();
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    writeFileSync(join(project, "limits.ts"), "MAX_ROWS = 5");
    await waitFor(() => expect(colors()).toEqual(["broken", "broken"]), later);
    await edit(app, [{ do: "add", id: "c", text: "From another window." }]);
    expect(await screen.findByText("From another window.", {}, later)).toBeTruthy();
  }, 25_000);

  it("keeps the draft and says so when another window changed the line first", async () => {
    const { app, show } = await open();
    await seed(app);
    show();
    await screen.findByText("Holds 10,000 rows.", {}, later);
    const box = change("Holds 10,000 rows.", "Mine.");
    await edit(app, [{ do: "reword", id: "a", text: "Theirs.", from: "Holds 10,000 rows." }]);
    await waitFor(() => expect(colors()).toEqual(["open", "open"]), later);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText(/It now says “Theirs.”/)).toBeTruthy();
    expect(screen.getByDisplayValue("Mine.")).toBeTruthy();
    expect((await stored(app)).lines[0]!.text).toBe("Theirs.");
  }, 20_000);

  it("puts the words back and says so when a change can't be saved", async () => {
    const { app, show } = await open();
    await seed(app);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    await screen.findByText("Holds 10,000 rows.", {}, later);
    down = true;
    fireEvent.keyDown(change("Holds 10,000 rows.", "Holds 50,000 rows."), { key: "Enter" });
    expect(await screen.findByText(/didn’t confirm that change.*Workstation isn't answering/, {}, later)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    await waitFor(() => expect(screen.getByText("Holds 10,000 rows.")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  }, 20_000);

  it("offers Undo again when taking a removal back couldn't be saved", async () => {
    const { app, show } = await open();
    await seed(app);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    fireEvent.click(line(1).getByRole("button", { name: /^Proven/ }));
    fireEvent.click(pane(1).getByRole("button", { name: "Remove line" }));
    await waitFor(async () => expect((await stored(app)).lines).toHaveLength(1), later);
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText(/didn’t confirm that change/, {}, later);
    down = false;
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }, later));
    await waitFor(async () => expect((await stored(app)).lines).toHaveLength(2), later);
  }, 20_000);

  it("starts a real task for a coder, and doesn't call the line proven for it", async () => {
    const { app, show } = await open();
    await seed(app);
    show();
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    fireEvent.keyDown(change("Holds 10,000 rows.", "Holds 50,000 rows."), { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Start 2 tasks" }, later));
    await waitFor(async () => expect((await stored(app)).lines.map((one) => one.job?.part)).toEqual(["change", "check"]), { timeout: 10_000 });
    const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { id: string; assignee: string; goal: string; ownerSessionId: string }[] };
    expect(tasks).toHaveLength(1);
    // In a conversation Spec Checker has no part in.
    const lead = (await app.client().view(viewRef("workforce-roster", "workerSessions"), { worker: "teammates.chief-of-staff" } as never)).value as { id: string }[];
    expect(lead.map((one) => one.id)).toContain(tasks[0]!.ownerSessionId);
    expect(tasks[0]).toMatchObject({ assignee: "teammates.claude-code", id: (await stored(app)).lines[0]!.job!.task });
    expect(tasks[0]!.goal).toContain("Holds 50,000 rows.");
    expect(tasks[0]!.goal).toContain("Takes 10 seconds.");
    // The file is named, but what it says isn't passed on as the user's words.
    expect(tasks[0]!.goal).toContain("limits.ts");
    expect(tasks[0]!.goal).not.toContain("MAX_ROWS");
    expect(colors()).toEqual(["open", "open"]);
    // Before the button is back, the line says that a coder has it, so nobody starts it twice.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Starting" })).toBeNull(), later);
    expect(line(0).getByRole("button", { name: /coder/ })).toBeTruthy();
  }, 30_000);

  it("hands work to the coder the lead prefers, never to one the user took from it", async () => {
    const { app, show } = await open();
    await seed(app);
    let settings: object = { preferredCoder: "teammates.cursor" };
    const fetcher: typeof app.fetcher = async (input, init) => {
      const got = await app.fetcher(input, init);
      if (!/\/roster\b/.test(String(input instanceof Request ? input.url : input))) return got;
      const body = (await got.json()) as { output?: { id: string; settings: object }[] };
      for (const one of body.output ?? []) if (one.id === "teammates.chief-of-staff") one.settings = { ...one.settings, ...settings };
      return Response.json(body, { status: got.status });
    };
    const change2 = async () => {
      await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
      fireEvent.keyDown(change("Holds 10,000 rows.", "Holds 50,000 rows."), { key: "Enter" });
    };
    const first = show(fetcher);
    await change2();
    expect(await screen.findByText("Cursor", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await stored(app)).lines[0]!.text).toBe("Holds 10,000 rows."), later);
    first.unmount();
    settings = { delegatesExcept: ["teammates.claude-code", "teammates.codex", "teammates.cursor"] };
    show(fetcher);
    await change2();
    expect(await screen.findByText(/has no coder that is ready/, {}, later)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start 2 tasks" })).toBeNull();
  }, 20_000);

  it("starts no work from what it showed before it was closed, since a coder may have the line by now", async () => {
    const { app } = await open();
    // Closed and opened inside one page of the app, which keeps its answers meanwhile.
    const ui = fileURLToPath(new URL("../../../plugins/living-spec/ui", import.meta.url));
    writeFileSync(join(project, "reopened.tsx"), `import Page from ${JSON.stringify(join(ui, "main-page.tsx"))};\nexport default ({ shown, ...links }) => (shown ? <Page {...links} /> : null);`);
    const Page = await loadScreen<Record<string, unknown>>(SLUG, relative(ui, join(project, "reopened.tsx")));
    await seed(app);
    await edit(app, [{ do: "reword", id: "a", text: "Holds 50,000 rows.", from: "Holds 10,000 rows." }]);
    let hold: Promise<void> | undefined;
    const fetcher: typeof app.fetcher = async (input, init) => {
      if (!String(input instanceof Request ? input.url : input).includes("/inbox")) return app.fetcher(input, init);
      await hold;
      const got = await app.fetcher(input, init);
      const body = (await got.json()) as { output?: { tasks?: object[] } };
      // Another task of the team's: an old answer with none in it isn't shown at all.
      body.output?.tasks?.push({ id: "other", status: "done" });
      return Response.json(body, { status: got.status });
    };
    const at = (shown: boolean) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Page shown={shown} openTeammate={() => {}} openTask={() => {}} openPage={() => {}} />
      </FlowProvider>
    );
    const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start 2 tasks" });
    const view = render(at(true));
    await waitFor(() => expect(start().disabled).toBe(false), later);
    view.rerender(at(false));
    let release = () => {};
    hold = new Promise((done) => (release = done));
    view.rerender(at(true));
    // At once, and with nothing to press until the tasks were read again. Which of the two it is hangs on whether the team was read.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^(Start 2 tasks|Have Spec Checker check 2 lines)$/ }).disabled).toBe(true);
    await screen.findByRole("button", { name: "Start 2 tasks" }, later);
    expect(start().disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Only check" }).disabled).toBe(true);
    await new Promise((done) => setTimeout(done, 500));
    expect(start().disabled).toBe(true);
    release();
    await waitFor(() => expect(start().disabled).toBe(false), later);
  }, 20_000);

  it("has Spec Checker check the lines when a coder's task ends, since Spec Checker isn't told", async () => {
    const { resolver, calls } = scriptedModel([]);
    const { app, show } = await open({ model: resolver });
    await seed(app);
    // How the task stands is the test's to say: no coding run is made here.
    let status = "running";
    const fetcher: typeof app.fetcher = async (input, init) => {
      const got = await app.fetcher(input, init);
      if (!String(input instanceof Request ? input.url : input).includes("/inbox")) return got;
      const body = (await got.json()) as { output?: { tasks?: object[] } };
      for (const task of body.output?.tasks ?? []) Object.assign(task, { status });
      return Response.json(body, { status: got.status });
    };
    show(fetcher);
    const asked = () => calls.filter((call) => call.tools.includes("proveSpecLine"));
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    fireEvent.keyDown(change("Holds 10,000 rows.", "Holds 50,000 rows."), { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Start 2 tasks" }, later));
    await waitFor(() => expect(line(0).getByText(/A coder is changing the project/)).toBeTruthy(), { timeout: 10_000 });
    expect(asked()).toHaveLength(0);
    // A second window sees the same task end, and one of the two asks.
    const other = show(fetcher);
    await waitFor(() => expect(other.getAllByText(/A coder is changing the project/).length).toBeGreaterThan(0), later);
    status = "done";
    await waitFor(() => expect(asked()).toHaveLength(1), { timeout: 15_000 });
    expect(asked()[0]!.prompt).toContain("Check lines 1 and 2 of the living spec");
    // Spec Checker may have drafted the words itself, so they don't come back to it as the user's.
    expect(asked()[0]!.prompt).not.toContain("Holds 50,000 rows.");
    // Once is enough: the answer proved nothing, and that must not ask again.
    await new Promise((done) => setTimeout(done, 3_000));
    expect(asked()).toHaveLength(1);
  }, 40_000);

  it("keeps one conversation with Spec Checker beside the spec: what was said before, what the page asks and what the user says", async () => {
    const { app, show } = await open({ model: scriptedModel([say("It says 7 no longer."), say("One proven."), say("In limits.ts.")]).resolver });
    await edit(app, [{ do: "start", title: "Exports", lines: [{ id: "a", text: "Holds rows." }] }]);
    // In the conversation Spec Checker had while it was on the team list, which no list opens any more.
    const workforce = createWorkforceClient(app.client());
    const { id, flowKind } = await workforce.ensureWorkerSession({ worker: "living-spec.checker" });
    const { requestId } = await workforce.send(id, "Why was line 1 broken?");
    await app.client().flow(flowKind).request(requestId).result();
    show();
    const beside = within(await screen.findByRole("complementary", { name: "Conversation" }));
    expect(await beside.findByText("Why was line 1 broken?", {}, later)).toBeTruthy();
    expect(beside.getByText("It says 7 no longer.")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Have Spec Checker check it" }, later));
    expect(await beside.findByText("One proven.", {}, { timeout: 10_000 })).toBeTruthy();
    const box = beside.getByLabelText("Message to Spec Checker");
    fireEvent.change(box, { target: { value: "Where is that?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await beside.findByText("In limits.ts.", {}, { timeout: 10_000 })).toBeTruthy();
    expect(((await app.client().view(viewRef("workforce-roster", "workerSessions"), { worker: "living-spec.checker" } as never)).value as unknown[]).length).toBe(1);
  }, 40_000);

  it("gives Spec Checker's answer on the page while the conversation is closed, with the way to it", async () => {
    const { app, show } = await open({ model: scriptedModel([say("One proven.")]).resolver });
    await edit(app, [{ do: "start", title: "Exports", lines: [{ id: "a", text: "Holds rows." }] }]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Hide Spec Checker" }, later));
    fireEvent.click(screen.getByRole("button", { name: "Have Spec Checker check it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show conversation" }, { timeout: 10_000 }));
    expect(screen.getByRole("button", { name: "Hide Spec Checker" })).toBeTruthy();
    // Once: the conversation has it now.
    await waitFor(() => expect(document.querySelector(".ls-said")).toBeNull());
  }, 30_000);

  it("keeps the open line in the address on its page, and shows it beside the list", async () => {
    const { app, show } = await open();
    await seed(app);
    // As in a browser where it answers with a promise.
    const scrolled = vi.fn(() => Promise.resolve());
    Element.prototype.scrollIntoView = scrolled as never;
    const shown = show();
    await waitFor(() => expect(colors()).toEqual(["proven", "proven"]), later);
    fireEvent.click(line(0).getByRole("button", { name: /^Proven/ }));
    expect(screen.getByRole("region", { name: "Line 1" })).toBeTruthy();
    fireEvent.click(line(1).getByRole("button", { name: /^Proven/ }));
    expect(screen.getByText("b", { selector: "output" })).toBeTruthy();
    expect(pane(1).getByText("limits.ts")).toBeTruthy();
    expect(line(1).queryByText("Remove line")).toBeNull();
    fireEvent.click(pane(1).getByRole("button", { name: "Remove line" }));
    expect(screen.getByText("none", { selector: "output" })).toBeTruthy();
    expect(colors()).toEqual(["proven"]);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    // Leaving with a line open.
    fireEvent.click(line(0).getByRole("button", { name: /^Proven/ }));
    expect(scrolled).toHaveBeenCalled();
    expect(() => shown.unmount()).not.toThrow();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  }, 20_000);
});
