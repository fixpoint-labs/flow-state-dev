/** The `questionnaires` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import type { One } from "../../../plugins/questionnaires/ui/shapes";
import { readWorkbook } from "../../../plugins/questionnaires/ui/files";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";
import { answer, form, lookingModel, POLICY, read, run, SLUG, workbook, zip } from "./example-questionnaires-host";

beforeAll(() => provideHostLibraries({}));
beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});
/** The page as Workstation draws it: which record is open is held outside it. */
async function loadPage() {
  const Page = (await loadScreen(SLUG, "main-page.tsx")) as ComponentType<{ item?: string; openPage: (page: string, item?: string) => void }>;
  return function Opened({ item: first }: { item?: string }) {
    const [item, setItem] = useState(first);
    return <Page item={item} openPage={(_page, next) => setItem(next)} />;
  };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("questionnaires screens", () => {
  it("starts with one thing to do, shows a labelled sample, and removes it in one press", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page />
      </FlowProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    expect(await screen.findByText("Sample.")).toBeTruthy();
    expect(screen.getByText("Changed after you sent it")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Vendor security review/ }));
    // The planted draft claims more than its quote does.
    fireEvent.click(await screen.findByRole("button", { name: /^How often do you test your backups/ }));
    expect(screen.getByText(/Not in the quoted words/).textContent).toContain("all");
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "Load a questionnaire" })).toBeTruthy();
  });

  it("goes from pasted cells to approved answers, and gives back only those", async () => {
    const { resolver } = lookingModel(({ question, passage }) =>
      question.startsWith("How often") ? { answer: "We test restoring from a backup twice a year.", quotes: [{ passage: passage("Backups."), words: "We test restoring from a backup twice a year." }] } : { missing: "The insurer and the limit." },
    );
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const client = app.client();
    await run(client, "putDocument", { id: "policy", name: "Policy.md", text: POLICY });
    await run(client, "saveAnswer", answer("rest", "Is customer data encrypted at rest?", "With AES-256.", { choice: "Yes" }));
    const copied = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page />
      </FlowProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Load a questionnaire" }));
    fireEvent.change(screen.getByLabelText(/^Paste cells/), { target: { value: "Question\tYes/No\tComment\nIs customer data encrypted at rest?\t\t\nHow often do you test your backups?\t\t\nDo you hold cyber insurance?\t\t" } });
    press("Continue");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Vendor review" } });
    press(/3 questions/);
    // The look starts on its own, and the page follows it.
    expect(await screen.findByText("1 of 3 approved", {}, { timeout: 8_000 })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^How often do you test/ }, { timeout: 8_000 }));
    const open = await screen.findByRole("region", { name: /^Answer to: How often/ });
    expect(within(open).getByText("We test restoring from a backup twice a year.", { selector: "mark" })).toBeTruthy();
    fireEvent.keyDown(within(open).getByLabelText("Answer"), { key: "Enter", ctrlKey: true });
    expect(await screen.findByText("2 of 3 approved", {}, { timeout: 8_000 })).toBeTruthy();
    // Nothing else to check, and it says what is left.
    fireEvent.click(await screen.findByRole("button", { name: "See it" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Do you hold cyber insurance/ }));
    expect(await screen.findByText(/To find out: The insurer and the limit\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Not approved words" } });
    expect(await screen.findByText("Not approved words", { selector: ".qn-preview" }, { timeout: 8_000 })).toBeTruthy();

    press("Copy or download");
    expect(screen.getByText("2 of 3 questions answered and approved")).toBeTruthy();
    // Every cell that stays empty is named before anything goes out, and leads to its question.
    expect(screen.getByText("1 answer not approved yet, left blank")).toBeTruthy();
    fireEvent.click(screen.getByText("1 answer with no Yes or No, so that cell stays empty"));
    press("How often do you test your backups?");
    expect(await screen.findByRole("region", { name: /^Answer to: How often/ })).toBeTruthy();
    press("Copy or download");
    fireEvent.click(screen.getByText("1 answer with no Yes or No, so that cell stays empty"));
    press("Copy both columns");
    await waitFor(() => expect(copied).toHaveBeenCalled());
    expect(copied.mock.calls[0]![0].split("\n")).toEqual(["Yes\tWith AES-256.", "\tWe test restoring from a backup twice a year.", "\t"]);
    expect(await screen.findByText(/Click the cell beside “/)).toBeTruthy();
    press("Mark as sent");
    expect(await screen.findByText("Sent with 2 of 3 answers.", {}, { timeout: 8_000 })).toBeTruthy();
    // What didn't go out isn't shown as if it had.
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    expect(screen.getByText("Left blank")).toBeTruthy();
    expect(screen.queryByText("Not approved words", { selector: ".qn-preview" })).toBeNull();
    // Nor is the Yes/No cell that went out empty passed over in what was sent.
    expect(screen.getByText("It went out with")).toBeTruthy();
    expect(screen.getByText("1 answer with no Yes or No, so that cell stays empty")).toBeTruthy();
    press("Reopen");
    await waitFor(() => expect(screen.getByText("Before you send it")).toBeTruthy(), { timeout: 8_000 });
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(screen.queryByText("1 answer with no Yes or No, so that cell stays empty")).toBeNull(), { timeout: 8_000 });
    // The library learns it as well, so the next form doesn't ask.
    expect((await read<{ library: { answers: { choice: string | null; answer: string }[] } }>(client, "home")).library.answers.find((one) => one.answer.startsWith("We test"))!.choice).toBe("Yes");
  }, 30_000);

  it("takes a customer's Excel file and gives the same file back with the answers in it", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    await run(app.client(), "saveAnswer", answer("rest", "Is customer data encrypted at rest?", "With AES-256.", { choice: "Yes" }));
    let made: Blob | undefined;
    const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
    Object.assign(URL, { createObjectURL: (blob: Blob) => ((made = blob), "blob:x"), revokeObjectURL: () => {} });
    try {
      const page = render(
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <Page />
        </FlowProvider>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Load a questionnaire" }));
      const file = new File([zip(workbook()) as BlobPart], "Northwind review.xlsx");
      Object.defineProperty(file, "arrayBuffer", { value: async () => zip(workbook()).buffer });
      fireEvent.change(page.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
      // The sheet of instructions asks something too, and has no place for an answer.
      expect(((await screen.findByRole("checkbox", { name: "Read me" })) as HTMLInputElement).checked).toBe(false);
      press("Load 6 questions");
      fireEvent.click(await screen.findByRole("button", { name: "Copy or download" }, { timeout: 8_000 }));
      // The sheet it leaves alone is named before the file is made.
      expect(await screen.findByText(/^No place for answers was found on one other sheet: Read me\./, {}, { timeout: 8_000 })).toBeTruthy();
      press("Download the filled-in Excel file");
      expect(await screen.findByText(/^Downloaded\./, {}, { timeout: 8_000 })).toBeTruthy();
      const { rows: cells } = (await readWorkbook(new Uint8Array(await made!.arrayBuffer())))[1]!;
      // The one approved answer, and nothing for the rest.
      expect(cells.slice(4, 6).map((line) => line.slice(2, 4))).toEqual([["Yes", "With AES-256."], []]);
    } finally {
      Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    }
  }, 30_000);

  it("offers the nearest answer where nothing was found, and keeps words typed and left", async () => {
    const { resolver } = lookingModel(({ question, entry }) => (question.startsWith("Do you hold") ? { nearest: entry("Are you SOC 2 certified?"), missing: "Whether there is a report." } : {}));
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const client = app.client();
    await run(client, "saveAnswer", answer("soc", "Are you SOC 2 certified?", "Type II, every year."));
    const questions = ["Do you hold a SOC 2 report?", "Who is your auditor?"];
    const cells = [["Question", "Answer"], ...questions.map((one) => [one, ""])];
    await run(client, "load", { id: "f1", name: "Audit", customer: "", due: null, file: null, tabs: [{ name: "One", columns: { question: 0, choice: null, answer: 1 }, loose: [], rows: cells, questions: questions.map((question, at) => ({ row: at + 1, section: "", question, before: questions[at - 1] ?? null, also: [] })) }] });
    await run(client, "look", { questionnaire: "f1" });
    const page = render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item="form.f1" />
      </FlowProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Do you hold/ }));
    expect(screen.getByText("Nearest in your library")).toBeTruthy();
    press("Use this answer");
    expect(await screen.findByRole("button", { name: "Same question, use it" }, { timeout: 8_000 })).toBeTruthy();
    const items = async () => (await read<One>(client, "one", { id: "f1" })).questionnaire!.items;
    // Taken up, and still the user's to approve.
    expect((await items())[0]).toMatchObject({ status: "match", from: { id: "soc" } });

    // Off the form by mistake, it never counts as answered, and comes back where it was.
    press("Not a question");
    press("Take it off the form");
    fireEvent.click(await screen.findByText("1 question you took off the form", {}, { timeout: 8_000 }));
    expect(await items()).toHaveLength(1);
    press("Put back: Do you hold a SOC 2 report?");
    await waitFor(async () => expect((await items()).map((one) => one.status)).toEqual(["match", "gap"]), { timeout: 8_000 });

    fireEvent.click(await screen.findByRole("button", { name: /^Who is your auditor/ }));
    // The library can be searched by hand too.
    fireEvent.click(screen.getByText("Pick one from your library"));
    fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "soc" } });
    press("Use the answer to: Are you SOC 2 certified?");
    await waitFor(() => expect((screen.getByRole("button", { name: "Not the same question" }) as HTMLButtonElement).disabled).toBe(false), { timeout: 8_000 });
    press("Not the same question");
    await waitFor(async () => expect((await items())[1]).toMatchObject({ status: "todo", not: ["soc"] }), { timeout: 8_000 });
    await waitFor(() => expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe(""), { timeout: 8_000 });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Half a thought" } });
    // Saved as typed, and typing on while it saves loses nothing.
    await waitFor(async () => expect((await items())[1]!.answer).toBe("Half a thought"), { timeout: 8_000 });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Half a thought, and the rest" } });
    await new Promise((done) => setTimeout(done, 300));
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe("Half a thought, and the rest");
    page.unmount();
    await waitFor(async () => expect((await items())[1]).toMatchObject({ status: "draft", by: "user", answer: "Half a thought, and the rest" }), { timeout: 8_000 });
  }, 30_000);

  it("offers a teammate's reply as an answer only while a question has none, and opens the page to place it", async () => {
    const Plain = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button>;
    const [app, UseAsAnswer] = await Promise.all([openPlugin(SLUG), loadScreen<{ text: string; openPage: (page: string, item?: string) => void; ReplyButton: typeof Plain }>(SLUG, "reply-button.tsx")]);
    const openPage = vi.fn();
    const draw = () =>
      render(
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <UseAsAnswer text="Twice a year." openPage={openPage} ReplyButton={Plain} />
        </FlowProvider>,
      );
    const client = app.client();
    await run(client, "saveAnswer", answer("soc", "Are you SOC 2 certified?", "Yes."));
    await run(client, "load", form("done", ["Are you SOC 2 certified?"]));
    draw();
    await new Promise((done) => setTimeout(done, 500));
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    await run(client, "load", form("open", ["How often do you test your backups?"]));
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Use as an answer" }, { timeout: 5_000 }));
    expect(openPage).toHaveBeenCalledWith(SLUG, "reply");
  });
});
