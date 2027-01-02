/** The `feedback-log` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { CSV, readerModel, SHEET, SSO, type Wish } from "./example-feedback-log-host";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "feedback-log";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

type OpenPage = (key: string, item?: string) => void;
type Reply = { workerId: string; replyId: string; text: string; openPage: OpenPage; ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }> };
const open = async (wishes: readonly Wish[] = [CSV, SHEET, SSO], before?: Parameters<typeof readerModel>[1]) => {
  const [app, Page, AddReply] = await Promise.all([openPlugin(SLUG, { model: readerModel(wishes, before).resolver }), loadScreen<{ item?: string; openPage: OpenPage }>(SLUG, "main-page.tsx"), loadScreen<Reply>(SLUG, "reply-button.tsx")]);
  const page = (children: ReactNode) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        {children}
      </FlowProvider>,
    );
  /** The page as Workstation draws it: what is open in it is kept outside, in the address. */
  const Opened = () => {
    const [item, setItem] = useState<string>();
    return <Page item={item} openPage={(_page, next) => setItem(next)} />;
  };
  return { Page, Opened, AddReply, page };
};
const later = { timeout: 8_000 };
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }, later));
const paste = async (text: string, customer: string) => {
  await press("Add feedback");
  fireEvent.change(await screen.findByLabelText(/Call notes, tickets/), { target: { value: text } });
  fireEvent.change(screen.getByLabelText(/Who is it from/), { target: { value: customer } });
  await press("Find the requests");
};
const customersOf = (theme: string) => within(screen.getByRole("button", { name: theme }).closest("tr")!).getAllByRole("cell")[0]!.textContent;

describe("feedback-log screens", () => {
  it("goes from pasted notes to a counted theme, and counts the same customer once", async () => {
    const { Opened, page } = await open();
    page(<Opened />);
    await paste("Call with Dana. We need a CSV export every month.", "Acme");
    await press("Accept 1 for Export to CSV");
    expect(await screen.findByText("Accepted 1 request for Export to CSV.", { selector: ".fl-notice span" }, later)).toBeTruthy();
    await press("See themes");
    await screen.findByRole("table");
    expect(customersOf("Export to CSV")).toBe("1");

    await paste("Mail from Raj: how do we get our invoices into a spreadsheet?", "Acme Inc");
    expect(await screen.findByText("Stays at 1 customer: they asked before", {}, later)).toBeTruthy();
    await paste("Survey: We need a CSV export!", "Beta");
    expect(await screen.findByText("1 → 2 customers", {}, later)).toBeTruthy();
    await press("Accept all 2");
    await press("See themes");
    await screen.findByRole("table");
    expect(customersOf("Export to CSV")).toBe("2");

    // Its page: who asked, in their words.
    await press("Export to CSV");
    const asked = await screen.findByRole("region", { name: "Who asked" }, later);
    expect(within(asked).getAllByRole("heading", { level: 4 }).map((one) => one.textContent).sort()).toEqual(["Acme", "Beta"]);

    // Several notes in one paste: the source isn't named after the first of them, and two can be told apart.
    for (const [i, text] of ["Call with Dana: thanks!\n\nCall with Sven: all fine.", "Call with Mia: all good."].entries()) {
      await paste(text, "");
      await press(/^Sources/);
      const name = i === 0 ? /^Pasted \d+ \w+$/ : /^Pasted \d+ \w+ \(2\)$/;
      expect(await screen.findByRole("button", { name }, later)).toBeTruthy();
    }
  }, 40_000);

  it("reads a CSV file with its columns named, and skips it the second time", async () => {
    const { Opened, page } = await open();
    page(<Opened />);
    const file = () => new File(["Company,Contact,Email,Comment,Date\nAcme,Dana,dana@acme.test,We need a CSV export,2026-12-01\nBeta,Raj,raj@beta.test,Please let us sign in with Okta,2026-12-02\n"], "tickets.csv");
    const load = async () => {
      await press("Add feedback");
      await press("CSV file");
      fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file()] } });
      expect((await screen.findByLabelText<HTMLSelectElement>("What they said")).value).toBe("3");
      await press("Read 2 rows");
    };
    await load();
    await press("Accept all 2");
    await load();
    expect(await screen.findByText("All 2 rows are in the log already.", {}, later)).toBeTruthy();
  }, 30_000);

  it("says what couldn't be read, and reads it on request", async () => {
    let down = true;
    const { Opened, page } = await open([CSV], () => {
      if (down) throw new Error("no answer");
    });
    page(<Opened />);
    await paste("We need a CSV export.", "Acme");
    expect(await screen.findByText(/It couldn't be read\./, {}, later)).toBeTruthy();
    down = false;
    await press("Try again");
    expect(await screen.findByText("We need a CSV export", {}, later)).toBeTruthy();
  }, 30_000);

  it("shows a labelled sample, lets a shipped theme's people be ticked off, and removes it in one press", async () => {
    const { Opened, page } = await open();
    page(<Opened />);
    await press("Show me a sample");
    expect(await screen.findByText("Sample.", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Shipped/ }));
    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Automatic payment reminders" }));
    const tell = await screen.findByRole("region", { name: "People to tell" }, later);
    expect(within(tell).getByText("1 of 2 left")).toBeTruthy();
    fireEvent.click(within(tell).getByRole("checkbox", { checked: false }));
    expect(await within(tell).findByText("Everyone is told", {}, later)).toBeTruthy();
    await press("Remove sample");
    expect(await screen.findByText("Know what customers ask for, and how many", {}, later)).toBeTruthy();
  }, 30_000);

  it("goes from release notes to a reply for each customer", async () => {
    const { Opened, page } = await open();
    page(<Opened />);
    await paste("Call with Dana. We need a CSV export every month.", "Acme");
    await press("Accept 1 for Export to CSV");
    await press("Releases");
    await press("Check a release");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Version 4.2" } });
    await press("Not out yet");
    fireEvent.change(screen.getByLabelText("Release notes"), { target: { value: "- Export to CSV from every list" } });
    await press("Check against 1 open theme");
    expect(await screen.findByText("Export to CSV from every list", {}, later)).toBeTruthy();
    // Checked before it is out, and nothing has shipped until this press.
    await press("It’s out: mark 1 as shipped");
    await press("Write to 1 customer");
    await press("Draft 1 reply");
    const reply = await screen.findByLabelText<HTMLTextAreaElement>("Reply to Acme", {}, later);
    expect(reply.value).toContain("Export to CSV from every list");
    fireEvent.change(reply, { target: { value: "It is there, Dana." } });
    fireEvent.blur(reply);
    await press("Mark Acme as told");
    expect(await screen.findByText("Everyone who asked for something you shipped has been told.", {}, later)).toBeTruthy();
    await press("Undo");
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Reply to Acme", {}, later)).value).toBe("It is there, Dana.");
  }, 40_000);

  it("keeps two windows on the same log", async () => {
    const { Opened, page } = await open();
    const [one, two] = [page(<Opened />), page(<Opened />)];
    fireEvent.click(await within(one.container).findByRole("button", { name: "Show me a sample" }, later));
    expect(await within(two.container).findByText("Sample.", {}, later)).toBeTruthy();
  }, 20_000);

  it("keeps what is open in the page's address, and finds its way back", async () => {
    const { Page, Opened, page } = await open();
    const opened: (string | undefined)[] = [];
    let goTo: (item: string | undefined) => void;
    const Host = () => {
      const [item, setItem] = useState<string>();
      goTo = setItem;
      return <Page item={item} openPage={(key, next) => (expect(key).toBe(SLUG), opened.push(next), setItem(next))} />;
    };
    const first = page(<Opened />);
    await press("Show me a sample");
    await screen.findByText("Sample.", {}, later);
    first.unmount();
    page(<Host />);
    await press("Export invoices to CSV");
    await press("Atlas Freight");
    expect(opened).toEqual([expect.stringMatching(/^theme~/), expect.stringMatching(/^customer~/)]);
    fireEvent.click(document.querySelector(".fl-back")!);
    await waitFor(() => expect(opened.at(-1)).toBe(opened[0]));
    const [theme] = opened;
    // Back in the browser, or a link, lands on the same theme.
    goTo!(undefined);
    await screen.findByRole("table");
    goTo!(theme);
    expect(await screen.findByRole("heading", { name: "Export invoices to CSV" }, later)).toBeTruthy();
    goTo!("nonsense~");
    expect(await screen.findByRole("table")).toBeTruthy();
  }, 30_000);

  it("doesn't act on what a linked task was the last time the screen was open", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ item?: string; openPage: OpenPage }>(SLUG, "main-page.tsx")]);
    const task = { id: "t1", ownerSessionId: "s1", title: "Build the export", status: "done" };
    let tasks = [task];
    let read = Promise.resolve();
    const fetcher: typeof app.fetcher = async (input, init) => {
      if (!String(input instanceof Request ? input.url : input).includes("/workforce-roster/views/inbox")) return app.fetcher(input, init);
      await read;
      return Response.json({ output: { tasks }, topics: [] });
    };
    let goTo: (item: string | undefined) => void;
    let theme: string | undefined;
    const Host = () => {
      const [item, setItem] = useState<string>();
      goTo = setItem;
      return <Page item={item} openPage={(_key, next) => ((theme = next), setItem(next))} />;
    };
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Host />
      </FlowProvider>,
    );
    /** Leave the theme, let the tasks become `next`, and open it again while the new read is still on its way. */
    const reopened = async (next: typeof tasks) => {
      goTo(undefined);
      await screen.findByRole("table");
      let land = () => {};
      read = new Promise((done) => (land = done));
      tasks = next;
      goTo(theme);
      await screen.findByText("Build the export", {}, later);
      return land;
    };
    const ship = () => screen.queryByRole<HTMLButtonElement>("button", { name: /^The task is done/ });

    await press("Show me a sample");
    await press("Export invoices to CSV");
    await press(/^(Link a task|Change link)$/);
    fireEvent.change(await screen.findByLabelText(/Pick one of the team/, {}, later), { target: { value: "t1" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Link" })[0]!);
    await waitFor(() => expect(ship()?.disabled).toBe(false), later);

    // It was done, and is gone now: nothing ships on the old answer.
    const gone = await reopened([]);
    expect(ship()?.disabled).toBe(true);
    gone();
    expect(await screen.findByText("No longer there", {}, later)).toBeTruthy();
    // It is back: the old answer doesn't say it's gone.
    const back = await reopened([task]);
    expect(screen.queryByText("No longer there")).toBeNull();
    back();
    await waitFor(() => expect(ship()?.disabled).toBe(false), later);
  }, 30_000);

  it("adds a teammate's reply once, and then leads to it", async () => {
    const { AddReply, page } = await open();
    const openPage = vi.fn();
    const props = { workerId: "teammates.writer", replyId: "r1", openPage, ReplyButton: (its: { onClick: () => void; children: ReactNode }) => <button onClick={its.onClick}>{its.children}</button> };
    page(<AddReply {...props} text={`Here is what Acme said on the call this morning: "We need a CSV export before we can renew the contract."`} />);
    await press("Add to Feedback Log");
    await waitFor(() => expect(openPage).toHaveBeenCalledWith("feedback-log", "source~reply-r1"), later);
    expect(await screen.findByRole("button", { name: "1 to review" }, later)).toBeTruthy();
  }, 30_000);

  it("says beside the button when a reply couldn't be added, as the app shows the button's own words only on hover", async () => {
    const [app, AddReply] = await Promise.all([openPlugin(SLUG), loadScreen<Reply>(SLUG, "reply-button.tsx")]);
    const offline: typeof app.fetcher = async (input, init) => {
      if (init?.method === "POST" && String(input instanceof Request ? input.url : input).includes("/actions/add")) throw new TypeError("offline");
      return app.fetcher(input, init);
    };
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={offline}>
        <AddReply workerId="teammates.writer" replyId="r1" text={"More words here. ".repeat(20)} openPage={() => {}} ReplyButton={({ onClick, children }) => <button onClick={onClick}>{children}</button>} />
      </FlowProvider>,
    );
    await press("Add to Feedback Log");
    expect((await screen.findByRole("alert", {}, later)).textContent).toBe("Couldn’t add it. Try again");
    expect(screen.getByRole("button", { name: "Add to Feedback Log" })).toBeTruthy();
  }, 30_000);
});
