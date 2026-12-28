/** The `weekly-report` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";
import { shift, weekOf } from "../../../plugins/weekly-report/ui/rules";
import { readingModelOf } from "./example-weekly-report-model";

const SLUG = "weekly-report";
const SLOW = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  await closePlugins();
});
const page = (app: OpenedPlugin, children: React.ReactNode) =>
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      {children}
    </FlowProvider>,
  );
/** The page as Teammates draws it: the record open in it is the address's, which only `openPage` moves. */
async function loadPage() {
  const Page = await loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx");
  return function Opened({ item: first, ...links }: { item?: string; openTask?: (task: unknown) => void }) {
    const [item, setItem] = useState(first);
    return <Page openTask={() => undefined} {...links} item={item} openPage={(_page: string, next?: string) => setItem(next)} />;
  };
}
const press = (name: string | RegExp, at: HTMLElement = document.body) => fireEvent.click(within(at).getByRole("button", { name }));

describe("weekly-report screens", () => {
  it("drafts a real week, opens the evidence, and is edited, approved and copied", async () => {
    const model = readingModelOf(
      (records) => records.map((record) => (record.includes("$40") ? { text: "Compared hosting; the smallest plan costs $40", quote: "costs $40 a month", doubt: false, worth: true } : { text: "x", quote: "", doubt: false, worth: true })),
      [callTool("createTask", { assignee: "teammates.writer", title: "Compare hosting", goal: "Compare hosting prices." }), say("Filed."), say("The smallest costs $40 a month."), say("Done.")],
    );
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadPage()]);
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    await workforce.send(session.id, "Compare hosting, please");
    await waitFor(async () => {
      const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { status: string }[] };
      expect(tasks.map((task) => task.status)).toEqual(["done"]);
    }, SLOW);

    const openTask = vi.fn();
    page(app, <Page openTask={openTask} />);
    expect(await screen.findByText(/Ready to draft: 1 finished task\./, undefined, SLOW)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Draft the report" }));
    const line = (await screen.findByRole("textbox", { name: "Line: Compared hosting; the smallest plan costs $40" }, SLOW)) as HTMLTextAreaElement;

    press(/^Finished .*costs \$40 a month/);
    expect(document.querySelector("mark")!.textContent).toBe("costs $40 a month");
    press("Open the task");
    expect(openTask).toHaveBeenCalledWith({ sessionId: session.id, taskId: expect.any(String) });

    fireEvent.change(line, { target: { value: "Hosting will cost $40 a month" } });
    fireEvent.blur(line);
    fireEvent.change(screen.getByRole("textbox", { name: "A line of your own" }), { target: { value: "Met the client" } });
    fireEvent.submit(screen.getByRole("textbox", { name: "A line of your own" }).closest("form")!);
    fireEvent.change(screen.getByRole("textbox", { name: "A promise for next time" }), { target: { value: "Sign the hosting contract" } });
    // Typed and not added: approving takes it along.
    press("Approve");
    expect(await screen.findByRole("button", { name: "Reopen" })).toBeTruthy();
    expect((document.activeElement as HTMLElement).textContent).toBe("Copy");
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(async () => {
      const { reports } = (await app.client().view(viewRef(SLUG, "shelf"), {} as never)).value as { reports: { status: string }[] };
      expect(reports.map((report) => report.status)).toEqual(["approved"]);
    }, SLOW);

    const writeText = vi.fn(async (_text: string) => undefined);
    const clipboard = vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    try {
      press("Copy Markdown");
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      expect(writeText.mock.calls[0]![0]).toMatch(/## Done\n\n- Hosting will cost \$40 a month\n- Met the client\n\n## Next\n\n- Sign the hosting contract\n$/);
      writeText.mockRejectedValueOnce(new Error("no"));
      press("Copy Markdown");
      expect(((await screen.findByRole("textbox")) as HTMLTextAreaElement).value).toContain("Hosting will cost");
    } finally {
      clipboard.mockRestore();
    }
  }, 40_000);

  it("shows a labelled sample that stores nothing, and asks about a promise nobody can answer for", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    page(app, <Page />);
    expect(await screen.findByText(/Nothing is on record for this week yet/, undefined, SLOW)).toBeTruthy();
    press("Show me a sample");
    expect(screen.getByText("Sample.")).toBeTruthy();
    const hire = screen.getByRole("group", { name: "What became of: Agree a start date with the support contractor" });
    press("Approve");
    expect(screen.getByRole("alert").textContent).toContain("One promise needs an answer first");
    expect(document.activeElement?.closest("li")?.textContent).toContain("Answer this before you approve.");
    press("Dropped", hire);
    expect(screen.queryByRole("alert")).toBeNull();
    const next = screen.getByRole("heading", { name: "Next" }).closest("section")!;
    expect(next.textContent).toContain("Move all customers to the new database");
    press("Let it go");
    expect(next.textContent).not.toContain("Move all customers");
    press("Promise it again");
    expect((screen.getByRole("textbox", { name: "Why: Move all customers to the new database" }) as HTMLTextAreaElement).value).toContain("The export stops at 10,000 rows");
    press("Remove: Fixed the sign-up form on small phones");
    press("Undo");
    expect(screen.getByRole("textbox", { name: "Line: Fixed the sign-up form on small phones" })).toBeTruthy();
    press("Approve");
    expect(screen.getByRole("button", { name: "Reopen" })).toBeTruthy();
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "Start a blank report" })).toBeTruthy();
    expect((await app.client().view(viewRef(SLUG, "shelf"), {} as never)).value).toEqual({ reports: [], held: [] });
  });

  it("opens the week its address names on a page, and moves by address", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
    const openPage = vi.fn();
    const current = weekOf(Date.now());
    const { container } = page(app, <Page item={shift(current, -1)} openPage={openPage} />);
    expect(await within(container).findByRole("heading", { name: /^Last week/ }, SLOW)).toBeTruthy();
    press("Later week");
    expect(openPage).toHaveBeenCalledWith(SLUG, current);
  });

  it("shows a change made in another window, and loses nothing when a save fails", async () => {
    // Loaded twice: each window has a copy of the plugin's code to itself.
    const [app, Page, Other] = await Promise.all([openPlugin(SLUG), loadPage(), loadPage()]);
    let broken = false;
    const fetcher: typeof fetch = (input, init) => (broken && /\/weekly-report\/.*\/actions\//.test(String(input instanceof Request ? input.url : input)) ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init));
    const [a, b] = [page(app, <Page />), page({ ...app, fetcher }, <Other />)];
    fireEvent.click(await within(a.container).findByRole("button", { name: "Start a blank report" }, SLOW));
    const add = async (at: HTMLElement, text: string) => {
      const field = await within(at).findByRole("textbox", { name: "A line of your own" }, SLOW);
      fireEvent.change(field, { target: { value: text } });
      fireEvent.submit(field.closest("form")!);
    };
    await add(a.container, "From one window");
    expect(await within(b.container).findByRole("textbox", { name: "Line: From one window" }, SLOW)).toBeTruthy();
    broken = true;
    await add(b.container, "Saved late");
    expect((await within(b.container).findByRole("alert", undefined, SLOW)).textContent).toContain("1 change not saved yet");
    // It stays, and what comes after waits behind it, so nothing is approved without it.
    fireEvent.click(within(b.container).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(within(b.container).getByRole("alert").textContent).toContain("2 changes not saved yet"), SLOW);
    expect(within(a.container).queryByText("Saved late")).toBeNull();
    broken = false;
    fireEvent.click(within(b.container).getByRole("button", { name: "Save again" }));
    expect(await within(a.container).findByText("Saved late", undefined, SLOW)).toBeTruthy();
    expect(within(a.container).getByRole("button", { name: "Reopen" })).toBeTruthy();
    await waitFor(() => expect(within(b.container).queryByRole("alert")).toBeNull(), SLOW);
  }, 30_000);

  it("doesn't take a report that wasn't read for one that isn't there", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
    const fetcher: typeof fetch = (input, init) => (/\/weekly-report\/.*report/.test(String(input instanceof Request ? input.url : input).replace("/weekly-report/views/shelf", "")) ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init));
    page({ ...app, fetcher }, <Page openPage={() => undefined} />);
    expect(await screen.findByText("This report didn’t load.", undefined, SLOW)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Draft|blank/ })).toBeNull();
  }, 15_000);

  it("puts a line back on Escape, and says when one is too long to save", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    page(app, <Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, SLOW));
    const line = screen.getByRole("textbox", { name: "Line: Fixed the sign-up form on small phones" }) as HTMLTextAreaElement;
    line.focus();
    fireEvent.change(line, { target: { value: "Oops" } });
    fireEvent.keyDown(line, { key: "Escape" });
    fireEvent.blur(line);
    expect(line.value).toBe("Fixed the sign-up form on small phones");
    fireEvent.change(line, { target: { value: "x".repeat(240) } });
    fireEvent.blur(line);
    expect(screen.getByText(/^40 characters too many/)).toBeTruthy();
    expect(line.value).toHaveLength(240);
    line.blur();
    press("Approve");
    expect(document.activeElement).toBe(line);
  });

  it("keeps a reply from a conversation, and says it has it", async () => {
    const [app, Keep, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx"), loadPage()]);
    const openPage = vi.fn();
    const ReplyButton = (props: { onClick: () => void; children: React.ReactNode }) => <button onClick={props.onClick}>{props.children}</button>;
    page(app, <Keep workerId="teammates.writer" sessionId="s" replyId="r1" text={"## Result\n\nThe **contract** is signed."} openPage={openPage} ReplyButton={ReplyButton} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add to weekly report" }));
    fireEvent.click(await screen.findByRole("button", { name: "In weekly report" }, SLOW));
    expect(openPage).toHaveBeenCalledWith(SLUG, undefined);
    page(app, <Page />);
    expect(await screen.findByText(/Ready to draft: 1 reply you kept\./, undefined, SLOW)).toBeTruthy();
  });
});
