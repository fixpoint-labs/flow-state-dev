/** The `knowledge-hub` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { keep, librarianModel, run, show, SLUG } from "./example-knowledge-hub-host";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin, say } from "./example-plugin-host";

beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

type Links = { item?: string; page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void; openTask: () => void };
/** The page with its list beside it, as Workstation draws them. */
async function open(app: OpenedPlugin, first?: string) {
  const [Page, List] = await Promise.all([loadScreen<Links>(SLUG, "main-page.tsx"), loadScreen<Links>(SLUG, "main-list.tsx")]);
  function Both() {
    const [item, setItem] = useState(first);
    const links = { openPage: (_key: string, next?: string) => setItem(next), openTask: () => {} };
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <aside aria-label="List">
          <List page={{ key: SLUG, item }} {...links} />
        </aside>
        <main>
          <Page item={item} {...links} />
        </main>
      </FlowProvider>
    );
  }
  return render(<Both />);
}
const main = () => within(screen.getByRole("main"));
const list = () => within(screen.getByRole("complementary", { name: "List" }));

describe("knowledge-hub screens", () => {
  it("shows a labelled sample, which the first real thing kept replaces", async () => {
    const app = await openPlugin(SLUG);
    await open(app);
    fireEvent.click(await main().findByRole("button", { name: "Show me a sample" }));
    expect(await main().findByText("Sample.")).toBeTruthy();
    fireEvent.click(await list().findByRole("button", { name: "Pricing" }, { timeout: 5_000 }));
    expect(await main().findByRole("heading", { name: "Pricing" })).toBeTruthy();
    fireEvent.click(list().getByRole("button", { name: /^Inbox/ }));
    fireEvent.change(await main().findByRole("textbox", { name: "Something to keep" }), { target: { value: "A real **thought**" } });
    fireEvent.click(main().getByRole("button", { name: "Keep" }));
    // Typing goes on while it is being kept.
    fireEvent.change(main().getByRole("textbox", { name: "Something to keep" }), { target: { value: "A real **thought** and more" } });
    expect((await main().findByText("thought", { selector: "strong" })).tagName).toBe("STRONG");
    await expect.poll(() => main().queryByText("Sample.")).toBeNull();
    expect(await show(app)).toMatchObject({ waits: 1, notes: [], sample: false });
    expect((main().getByRole("textbox", { name: "Something to keep" }) as HTMLTextAreaElement).value).toBe(" and more");
  });

  it("doesn't call itself empty from an old answer when the page is opened again", async () => {
    const app = await openPlugin(SLUG);
    const Page = await loadScreen<Links>(SLUG, "main-page.tsx");
    let hold: Promise<void> | undefined;
    const fetcher: typeof app.fetcher = async (...asked) => (await hold, app.fetcher(...asked));
    const at = (open: boolean) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <main>{open ? <Page openPage={() => {}} openTask={() => {}} /> : null}</main>
      </FlowProvider>
    );
    const { rerender } = render(at(true));
    expect(await main().findByText("What your team should know, in one place")).toBeTruthy();
    rerender(at(false));
    await keep(app, "Said while the page was closed.");
    let go = () => {};
    hold = new Promise((resolve) => (go = resolve));
    rerender(at(true));
    // The sample would be loaded beside what is there, and its button is gone a moment later.
    expect(main().queryByRole("button", { name: "Show me a sample" })).toBeNull();
    go();
    expect(await main().findByText("Said while the page was closed.")).toBeTruthy();
    expect(main().queryByRole("button", { name: "Show me a sample" })).toBeNull();
  });

  it("files the inbox and leads to the note, with the words it came from", async () => {
    const { resolver } = librarianModel([{ has: "price", note: "Pricing", work: "Tell the studios" }]);
    const app = await openPlugin(SLUG, { model: resolver });
    await keep(app, "The price is twelve euros. <img src=x onerror=alert(1)>", { situation: "On the phone" });
    await open(app);
    fireEvent.click(await main().findByRole("button", { name: "File now" }));
    fireEvent.click(await main().findByRole("button", { name: "Pricing" }));
    expect(await main().findByRole("heading", { name: "Pricing" })).toBeTruthy();
    // What anyone wrote is drawn as text.
    expect(document.querySelector("img")).toBeNull();
    expect(within(main().getByRole("list", { name: /was made from/ })).getByText("On the phone")).toBeTruthy();
    fireEvent.click(await list().findByRole("button", { name: /^To do/ }));
    expect(await main().findByText("Tell the studios")).toBeTruthy();
    // Nobody is chosen, so nothing can start.
    expect((main().getByRole("button", { name: "Hand over" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(main().getByRole("button", { name: "Mark done" }));
    await expect.poll(async () => (await show(app)).desk.work[0]!.state).toBe("done");
  });

  it("finds a note by a word in its text, and keeps what is being written", async () => {
    const app = await openPlugin(SLUG);
    await run(app, "edit", { do: "newNote", id: "n-1", type: "topic", about: "", tags: [], title: "Kitchens", body: "Two kitchens with a **heater**." });
    await open(app, "n-1");
    fireEvent.click(await main().findByRole("button", { name: "Edit" }));
    fireEvent.change(main().getByRole("textbox", { name: "Text" }), { target: { value: "Three kitchens." } });
    fireEvent.click(list().getByRole("button", { name: /^Inbox/ }));
    fireEvent.change(list().getByRole("searchbox"), { target: { value: "heater" } });
    fireEvent.click(await within(await list().findByRole("region", { name: "Notes found" })).findByRole("button", { name: "Kitchens" }));
    expect(((await main().findByRole("textbox", { name: "Text" })) as HTMLTextAreaElement).value).toBe("Three kitchens.");
    fireEvent.click(main().getByRole("button", { name: "Save" }));
    expect(await main().findByText("Three kitchens.")).toBeTruthy();
    expect(await main().findByText("1 earlier version")).toBeTruthy();
  });

  it("draws the map, says why notes hang together, and asks about two that look like one", async () => {
    const { resolver } = librarianModel([], (kind) => (kind === "map" ? { places: [1, 2, 3].map((note) => ({ note, topic: 0, name: "Money" })), links: [{ a: 1, b: 3, why: "The invoice follows the price" }], twins: [{ a: 1, b: 2, why: "Both say what it costs" }] } : undefined));
    const app = await openPlugin(SLUG, { model: resolver });
    for (const [n, title] of ["Prices", "Pricing", "Invoices"].entries()) await run(app, "edit", { do: "newNote", id: `n-${n}`, type: "topic", about: "", tags: [], title, body: "Mine." });
    await open(app, "map");
    fireEvent.click(await main().findByRole("button", { name: "Update now" }));
    const topic = within(await main().findByRole("region", { name: "Money" }));
    expect(topic.getAllByRole("button").map((one) => one.textContent).sort()).toEqual(["Invoices", "Prices", "Pricing"]);
    fireEvent.click(main().getByRole("button", { name: "Keep both" }));
    await expect.poll(() => main().queryByRole("button", { name: "Keep both" })).toBeNull();
    fireEvent.click([...document.querySelectorAll(".kh-dot")].find((one) => one.querySelector("title")!.textContent === "Invoices")!);
    expect(within(main().getByRole("region", { name: "Invoices" })).getByText("The invoice follows the price")).toBeTruthy();
    fireEvent.click(topic.getByRole("button", { name: "Invoices" }));
    expect(await main().findByText("The invoice follows the price")).toBeTruthy();
  });

  it("shows what the team is told, and turns listening off", async () => {
    const app = await openPlugin(SLUG);
    await run(app, "edit", { do: "newNote", id: "n-1", type: "topic", about: "", tags: [], title: "Kitchens", body: "Two." });
    await open(app, "inbox");
    fireEvent.click((await main().findAllByRole("button", { name: "Settings" })).at(-1)!);
    expect(await main().findByText(/- Other: Kitchens/)).toBeTruthy();
    fireEvent.click(main().getByRole("checkbox", { name: /^Listen to/ }));
    await expect.poll(async () => (await show(app)).desk.listen).toBe(false);
    const tell = () => main().getByRole("checkbox", { name: /^Tell the team/ }) as HTMLInputElement;
    await expect.poll(() => tell().disabled).toBe(false);
    fireEvent.click(tell());
    await expect.poll(async () => (await show(app)).overview).toBe("");
  });

  it("talks with the Librarian beside a note, and opens the note it names", async () => {
    const { resolver } = librarianModel([], undefined, () => say("You said so in “Market”."));
    const app = await openPlugin(SLUG, { model: resolver });
    for (const title of ["Pricing", "Market"]) await run(app, "edit", { do: "newNote", id: `n-${title}`, title, type: "topic", about: "", tags: [], body: `About ${title}.` });
    await open(app, "n-Pricing");
    const chat = within(await screen.findByRole("complementary", { name: "Conversation" }));
    expect(await chat.findByText("About “Pricing”", undefined, { timeout: 5_000 })).toBeTruthy();
    const box = chat.getByRole("combobox", { name: "Message to Librarian" });
    fireEvent.change(box, { target: { value: "Who said that?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    // The user's words stand as they wrote them.
    expect(await chat.findByText("Who said that?")).toBeTruthy();
    fireEvent.click(await chat.findByRole("button", { name: "Market" }, { timeout: 10_000 }));
    expect(await main().findByRole("heading", { name: "Market" })).toBeTruthy();
    // The conversation stays as the page moves, and the next question is about the note now open.
    expect(chat.getByText("Who said that?")).toBeTruthy();
    expect(chat.getByText("About “Market”")).toBeTruthy();
    fireEvent.click(chat.getByRole("button", { name: "Ask about all notes instead" }));
    expect(chat.queryByText("About “Market”")).toBeNull();
  }, 30_000);

  it("has the button to use a note in a conversation, but not while the note is being edited", async () => {
    const app = await openPlugin(SLUG);
    await run(app, "edit", { do: "newNote", id: "n-1", type: "topic", about: "", tags: [], title: "Kitchens", body: "Two." });
    await open(app, "n-1");
    expect(await main().findByRole("button", { name: "Use in a conversation" })).toBeTruthy();
    fireEvent.click(main().getByRole("button", { name: "Edit" }));
    expect(main().queryByRole("button", { name: "Use in a conversation" })).toBeNull();
  });

  it("keeps a reply once, and then leads to it", async () => {
    const app = await openPlugin(SLUG);
    const Button = await loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx");
    const opened: unknown[] = [];
    const ReplyButton = (props: { onClick: () => void; disabled?: boolean; children: string }) => <button {...props} />;
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Button workerId="teammates.writer" sessionId="s" replyId="r/1" text={"Studios pay by invoice, once a year. ".repeat(2)} openPage={(...to: unknown[]) => opened.push(to)} ReplyButton={ReplyButton} />
      </FlowProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Keep in Knowledge Hub" }));
    fireEvent.click(await screen.findByRole("button", { name: "In Knowledge Hub" }));
    expect(opened).toEqual([[SLUG, "inbox"]]);
    expect((await show(app)).waiting).toMatchObject([{ by: "reply", text: expect.stringContaining("by invoice") }]);
  });
});
