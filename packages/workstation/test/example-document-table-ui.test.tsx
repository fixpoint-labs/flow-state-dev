/** The `document-table` example plugin's screens, built as the page builds them, over the real host: files in, answers beside their words, checked one after another. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { type ComponentType, useState } from "react";
import { closePlugins, loadScreen, openPlugin, say } from "./example-plugin-host";

const SLUG = "document-table";
const SLOW = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
// The page says whether the team's model can be reached, which follows the machine's own keys: the same on every machine.
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  cleanup();
  await closePlugins();
});

/** A model that suggests one question, and answers it from a line "The fee is GBP n a year.", once `held` lets it. */
let held: Promise<void> | undefined;
const model: GeneratorModel = (() => {
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (!prompt.includes("<questions>")) return say(JSON.stringify({ questions: [{ text: "What is the fee?", kind: "amount" }], items: [] }));
    await held;
    const fee = /The fee is GBP (\d+) a year\./.exec(prompt.slice(prompt.indexOf("<document ")));
    return say(JSON.stringify({ answers: [{ question: 1, stated: fee !== null, quote: fee?.[0] ?? "", answer: fee === null ? "" : `${fee[1]} GBP`, doubt: "" }] }));
  };
  return { modelId: "scripted/reader", generate: step, generateStep: step };
})();
const resolver = Object.assign(() => model, { resolveId: (id: string) => id }) as ModelResolver;

/** A Word file with `body` as its document. */
function docx(body: string): File {
  const name = Buffer.from("word/document.xml");
  const raw = Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  const packed = deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + packed.length, 16);
  return new File([Buffer.concat([local, name, packed, central, name, end])], "two.docx");
}
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;

type Links = { item?: string; openPage: (key: string, item?: string) => void };
const loadPage = () => loadScreen<Links>(SLUG, "main-page.tsx");
/** The page as Workstation draws it: the open table is held outside, in the address. */
function Opened({ Page }: { Page: ComponentType<Links> }) {
  const [item, setItem] = useState<string>();
  return <Page item={item} openPage={(_page, next) => setItem(next)} />;
}
async function open() {
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
  const view = () =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Opened Page={Page} />
      </FlowProvider>,
    );
  return { app, view };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("document-table screens", () => {
  it("opens a labelled sample, checks answers one after another, and removes it in one press", async () => {
    const { view } = await open();
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Open a sample" }));
    expect(await screen.findByTitle("Made-up agreements to try this with", {}, SLOW)).toBeTruthy();
    press("Check 5 marked");
    // The first is one that needs a look: its reason, and its words marked in the document.
    const panel = await screen.findByRole("complementary");
    expect(within(panel).getByText(/60 days' notice, while Schedule 2/)).toBeTruthy();
    await waitFor(() => expect(panel.querySelector("mark")?.textContent).toContain("at least 90 days"));
    const right = within(panel).getByRole("button", { name: "Looks right" });
    expect(document.activeElement).toBe(right);
    // A key held down presses it once: the next answers were never seen.
    expect(fireEvent.keyDown(right, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(right, { key: "Enter", repeat: true })).toBe(false);
    fireEvent.click(right);
    // The next one comes by itself.
    await waitFor(() => expect(within(screen.getByRole("complementary")).queryByText(/while Schedule 2/)).toBeNull());
    expect(screen.getByText(/of 30 checked/, { selector: ".dt-checked" }).textContent).toBe("1 of 30 checked");
    // Only the marked ones first, with a stop before the rest, which the export goes on calling unchecked.
    for (let left = 4; left > 0; left -= 1) {
      expect(screen.getByText(`${left} marked left`)).toBeTruthy();
      press("Looks right");
    }
    expect(await screen.findByText("The marked answers are checked")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check the other 25" })).toBeTruthy();
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "New table" }, SLOW)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Supplier agreements")).toBeNull(), SLOW);
  });

  it("doesn't call a table done while marked answers were skipped, and closes an answer whose document is removed", async () => {
    const { view } = await open();
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Open a sample" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check 5 marked" }, SLOW));
    for (let left = 5; left > 0; left -= 1) press("Skip");
    fireEvent.click(await screen.findByRole("button", { name: "Check the other 25" }));
    for (let left = 25; left > 0; left -= 1) press("Looks right");
    expect(await screen.findByText("5 marked answers still need a look")).toBeTruthy();
    press("Check 5 marked");
    const name = screen.getByRole("complementary").querySelector(".dt-panel-where span")!.textContent!;
    press(`Remove ${name}`);
    press(`Remove ${name} and its answers`);
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull(), SLOW);
    expect(document.querySelector("[data-beside]")).toBeNull();
  });

  it("says to add a key when the team's model can't be reached", async () => {
    vi.stubEnv("OPENAI_API_KEY", undefined);
    const { view } = await open();
    view();
    fireEvent.click(await screen.findByRole("button", { name: "New table" }));
    expect(await screen.findByText(/can't be reached yet: add its key in Settings first/)).toBeTruthy();
  });

  it("takes in text and Word files, suggests a question, fills the table, and keeps a corrected answer", async () => {
    const { app, view } = await open();
    const { unmount } = view();
    fireEvent.click(await screen.findByRole("button", { name: "New table" }));
    await screen.findByText("Drop your documents here");
    // Where the words go is said before a file is added.
    expect(await screen.findByText(/are sent to your team's model, openai\/gpt-6-luna/)).toBeTruthy();
    const word = docx(`<w:tbl><w:tr><w:trPr><w:del/></w:trPr><w:tc><w:p>${run("The fee is GBP 650 a year.")}</w:p></w:tc></w:tr><w:tr><w:tc><w:p>${run("Fee")}</w:p></w:tc><w:sdt><w:sdtContent><w:tc><w:p>${run("The fee is GBP ")}<w:del><w:r><w:delText>1</w:delText></w:r></w:del><w:ins>${run("700")}</w:ins>${run(" a year.")}</w:p></w:tc></w:sdtContent></w:sdt></w:tr></w:tbl>`);
    const files = [new File(["The fee is GBP 500 a year."], "one.txt"), word, new File(["x"], "photo.png"), new File(["%PDF-1.4 broken"], "locked.pdf"), new File(["The fee is GBP 1 a year."], "One.txt")];
    fireEvent.change(document.querySelector(".dt-view input[type=file]")!, { target: { files } });
    await waitFor(() => expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false));
    expect(await screen.findByText(/Only PDF, Word/, {}, SLOW)).toBeTruthy();
    expect(await screen.findByText(/has the same name/, {}, SLOW)).toBeTruthy();
    expect(await screen.findByText(/damaged, or locked with a password/, {}, SLOW)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Ask this question" }, SLOW));

    // Leaving asks first only while files are on their way in.
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    // The hidden conversation they were uploaded in is gone, and the uploads with it.
    const table = ((await app.client().view(viewRef(SLUG, "tables"), {} as never)).value as { tables: { id: string }[] }).tables[0]!.id;
    await waitFor(() => expect(app.client().sessions.get(`document-table-files-${table}`)).rejects.toMatchObject({ status: 404 }), SLOW);
    // The Word file reads as it stands, with its tracked change taken in.
    expect(await screen.findByRole("button", { name: /^700 GBP ?, not checked$/ }, SLOW)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^500 GBP ?, not checked$/ }, SLOW));
    press("Change");
    const field = screen.getByLabelText("Amount answer");
    fireEvent.change(field, { target: { value: "a lot" } });
    press("Save answer");
    expect(screen.getByText(/Write an amount like/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "£550" } });
    press("Save answer");
    expect(await screen.findByRole("button", { name: /^550 GBP ?, checked$/ }, SLOW)).toBeTruthy();

    // "Not stated" can be checked too: the document can be searched.
    fireEvent.change(screen.getByLabelText("Find in document"), { target: { value: "fee" } });
    expect(await screen.findByText("1 of 1")).toBeTruthy();
    // A new reading that comes in while the user searches leaves the keyboard in the search.
    let answer = () => {};
    held = new Promise((done) => (answer = done));
    press("Read again");
    await screen.findByText("Reading…", {}, SLOW);
    screen.getByLabelText("Find in document").focus();
    answer();
    await screen.findByRole("button", { name: "Read again" }, SLOW);
    expect(document.activeElement).toBe(screen.getByLabelText("Find in document"));

    // A correction begun before the document was replaced isn't stored against the new one unseen.
    press("Change");
    fireEvent.change(document.querySelector(".dt-view input[type=file]")!, { target: { files: [new File(["The fee is GBP 900 a year."], "one.txt")] } });
    await screen.findByText(/now says something else|document changed since/, {}, SLOW);
    press("Save answer");
    expect(screen.getByText(/and now says: 900 GBP. Save again/)).toBeTruthy();
    press("Save answer");
    expect(await screen.findByRole("button", { name: /^550 GBP ?, checked$/ }, SLOW)).toBeTruthy();

    // Escape closes what is open beside the table.
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "Escape" });
    expect(screen.queryByRole("complementary")).toBeNull();
    // The keyboard is back on the answer that was open.
    await waitFor(() => expect(document.activeElement?.textContent).toContain("550 GBP"));
    unmount();
    view();
    expect(await screen.findByText(/2 documents, 1 question. 1 of 2 checked/, {}, SLOW)).toBeTruthy();
  }, 30_000);

  it("keeps the open table in the page's address", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const opened: (string | undefined)[] = [];
    const page = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(key, next) => (expect(key).toBe(SLUG), opened.push(next))} />
      </FlowProvider>
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "Open a sample" }));
    await waitFor(() => expect(opened).toHaveLength(1), SLOW);
    rerender(page(opened[0]));
    expect(await screen.findByRole("grid", {}, SLOW)).toBeTruthy();
    press("All tables");
    expect(opened.at(-1)).toBeUndefined();
    rerender(page("gone"));
    expect(await screen.findByText("This table was deleted", {}, SLOW)).toBeTruthy();
  });

  it("doesn't show a table as it was before its first documents or questions when it is opened again", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const opened: (string | undefined)[] = [];
    const page = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(_key, next) => opened.push(next)} />
      </FlowProvider>
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "New table" }));
    await waitFor(() => expect(opened).toHaveLength(1), SLOW);
    const table = opened[0]!;
    rerender(page(table));
    await screen.findByText("Drop your documents here", {}, SLOW);

    // Another window fills it while this one shows the list.
    rerender(page());
    const client = app.client();
    const file = await client.upload({ data: new TextEncoder().encode("The fee is GBP 500 a year."), mediaType: "text/plain", filename: "one.txt" });
    const sent = await client.flow(SLUG).send("add" as never, { table, name: "one.txt" } as never, { sessionId: "elsewhere", attachments: [file] } as never);
    expect((await sent.result({ pollMs: 20 })).status).toBe("completed");
    rerender(page(table));
    expect(screen.queryByText("Drop your documents here")).toBeNull();
    expect(await screen.findByText("one.txt", {}, SLOW)).toBeTruthy();

    // With documents and no questions yet, it would look for questions that were asked meanwhile.
    rerender(page());
    const asked = await client.flow(SLUG).send("ask" as never, { table, questions: [{ text: "What is the fee?", kind: "amount" }] } as never, { sessionId: "elsewhere-2" } as never);
    expect((await asked.result({ pollMs: 20 })).status).toBe("completed");
    rerender(page(table));
    expect(screen.queryByText("What do you want to know?")).toBeNull();
    expect(await screen.findByRole("grid", {}, SLOW)).toBeTruthy();
    expect(screen.queryByText("What do you want to know?")).toBeNull();
  });
});
