/** The `knowledge-hub` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { keep, librarianModel, run, show, SLUG } from "./example-knowledge-hub-host";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin } from "./example-plugin-host";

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
    fireEvent.click(await list().findByRole("button", { name: "Pricing" }));
    expect(await main().findByRole("heading", { name: "Pricing" })).toBeTruthy();
    fireEvent.click(list().getByRole("button", { name: /^Inbox/ }));
    fireEvent.change(await main().findByRole("textbox", { name: "Something to keep" }), { target: { value: "A real **thought**" } });
    fireEvent.click(main().getByRole("button", { name: "Keep" }));
    expect((await main().findByText("thought", { selector: "strong" })).tagName).toBe("STRONG");
    await expect.poll(() => main().queryByText("Sample.")).toBeNull();
    expect(await show(app)).toMatchObject({ waits: 1, notes: [], sample: false });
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
