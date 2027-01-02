/** The `group-chat` plugin's screens, built as the page builds them, over the real host with a scripted model. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { group, once, RESEARCHER, SLUG, WRITER } from "./example-group-chat-host";
import { callTool, closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});
const SLOW = { timeout: 10_000 };
const button = (name: string | RegExp) => screen.findByRole("button", { name }, SLOW);
const press = async (name: string | RegExp) => fireEvent.click(await button(name));

type PageProps = { item?: string; openPage: (key: string, item?: string) => void; openTask: (task: { sessionId: string; taskId: string }) => void };
type ListProps = { page?: { key: string; item?: string }; openPage: PageProps["openPage"] };
/** The page and the list beside it, as Workstation draws them. */
async function draw(script: Parameters<typeof group>[0]) {
  const { resolver, calls } = group(script);
  const openTask = vi.fn<PageProps["openTask"]>();
  const [app, Page, List] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<PageProps>(SLUG, "main-page.tsx"), loadScreen<ListProps>(SLUG, "main-list.tsx")]);
  function Address() {
    const [item, setItem] = useState<string>();
    const openPage: PageProps["openPage"] = (key, next) => (expect(key).toBe(SLUG), setItem(next));
    return (
      <>
        <nav><List page={{ key: SLUG, item }} openPage={openPage} /></nav>
        <main><Page item={item} openPage={openPage} openTask={openTask} /></main>
      </>
    );
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Address />
    </FlowProvider>,
  );
  return { calls, openTask };
}
const box = () => screen.getByRole("combobox") as HTMLTextAreaElement;
/** Type `text` with the cursor at its end, as a keyboard leaves it. */
function type(text: string) {
  box().value = "";
  fireEvent.change(box(), { target: { value: text } });
  box().setSelectionRange(text.length, text.length);
  fireEvent.select(box());
}
const enter = () => fireEvent.keyDown(box(), { key: "Enter" });
async function start(message: string) {
  await press(/^Writer/);
  await press(/^Researcher/);
  type(message);
  await press("Send");
  // The start screen's box has lines of its own, which stay empty.
  await waitFor(() => expect(screen.getByRole("log").getAttribute("aria-label")).not.toBe("Conversation with New group chat"), SLOW);
}
const said = async (who: string, text: string) => {
  const lines = await waitFor(() => {
    const found = within(screen.getByRole("log")).getAllByRole("article", { name: who }).filter((line) => line.textContent!.includes(text));
    expect(found.length).toBeGreaterThan(0);
    return found;
  }, SLOW);
  return lines;
};

describe("group-chat screens", () => {
  it("offers no files, which it couldn't pass on, when a chat is started and in it", async () => {
    await draw({ choose: once(WRITER) });
    const attach = () => screen.queryByRole("button", { name: "Attach files" });
    expect(await screen.findByRole("button", { name: "Send" }, SLOW)).toBeTruthy();
    expect(attach()).toBeNull();
    await start("Hello");
    expect(attach()).toBeNull();
  }, 60_000);

  it("goes on to the next one when an answer is done, not once the app has saved its memory of it", async () => {
    let saved = () => {};
    const saving = new Promise<void>((resolve) => (saved = resolve));
    await draw({ choose: once(RESEARCHER, WRITER), answer: (who) => `The view of ${who}.`, remembering: () => saving });
    await start("What should we call it?");
    await said("Researcher", "The view of Researcher.");
    await said("Writer", "The view of Writer.");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull(), SLOW);
    saved();
  }, 60_000);

  it("keeps the task a teammate started while the app still saves its memory of the turn", async () => {
    let saved = () => {};
    const saving = new Promise<void>((resolve) => (saved = resolve));
    const steps = [callTool("createTask", { title: "Count the requests", goal: "How many asked?", assignee: "self" }), "Counting now."];
    await draw({ choose: once(WRITER), answer: (_, { read }) => (read.join("\n").includes("wrote in your group chat") ? (steps.shift() ?? "Eight.") : "Eight asked."), remembering: () => saving });
    await start("How many asked for the import?");
    await said("Writer", "Counting now.");
    // Its answer is done, and the chat waits for the end of its request, which brings the task.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    saved();
    fireEvent.click(await within(await screen.findByRole("list", { name: "Tasks started" }, SLOW)).findByRole("button", { name: /^Count the requests/ }));
  }, 60_000);

  it("says when a line was written once a minute or more has passed, and leaves quick ones be", async () => {
    const real = Date.now;
    let later = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + later);
    try {
      await draw({ choose: once(WRITER), answer: () => "Noted." });
      await start("Is it ready?");
      await said("Writer", "Noted.");
      const timed = () => [...screen.getByRole("log").querySelectorAll("[data-timed]")].map((line) => line.textContent);
      // The day starts with the first line, so that one has its time. The answer came right after it.
      expect(screen.getByRole("separator", { name: "Today" })).toBeTruthy();
      expect(timed()).toEqual([expect.stringContaining("Is it ready?")]);
      later = 5 * 60_000;
      type("@Writer, and now?");
      enter();
      await waitFor(async () => expect(await said("Writer", "Noted.")).toHaveLength(2), SLOW);
      expect(timed()).toEqual([expect.stringContaining("Is it ready?"), expect.stringContaining("and now?")]);
    } finally {
      clock.mockRestore();
    }
  }, 60_000);

  it("starts a chat with two teammates picked, and shows who was asked, why, and each answer under its name", async () => {
    await draw({ choose: once(RESEARCHER, WRITER), answer: (who) => `The view of ${who}.` });
    // Before there is a chat: what one looks like, marked as such.
    expect(await screen.findByRole("region", { name: "A sample chat" }, SLOW)).toBeTruthy();
    type("What should we call it?");
    await press(/^Writer/);
    expect(screen.getByText("Pick at least 2 teammates")).toBeTruthy();
    enter();
    expect((await screen.findByRole("alert")).textContent).toContain("Not sent: Pick at least 2 teammates");
    expect(box().value).toBe("What should we call it?");
    await press(/^Writer/); // Off again.
    await start("What should we call it?");

    await said("Researcher", "The view of Researcher.");
    await said("Writer", "The view of Writer.");
    const log = within(screen.getByRole("log"));
    expect(log.getByText(/^Asked/).textContent).toMatch(/^Asked Researcher \(knows it\) and Writer \(knows it\)\. \d/);
    // Once each, though each was also on the screen while it was being written.
    expect(log.getAllByRole("article").map((line) => line.getAttribute("aria-label"))).toEqual(["Researcher", "Writer"]);
    expect(await within(screen.getByRole("navigation")).findByText(/^Writer: The view of Writer\.$/, {}, SLOW)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "A sample chat" })).toBeNull();
  }, 60_000);

  it("offers the chat's people after an @, by keyboard alone, and sends the line to that one", async () => {
    const { calls } = await draw({ answer: (who) => `${who} here.` });
    await start("Hello");
    await screen.findByText("Nobody needed to answer this.", {}, SLOW);
    type("Thanks @");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map(({ textContent }) => textContent)).toEqual(["Writer", "Researcher", "everyone"]);
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Researcher");
    enter();
    await waitFor(() => expect(box().value).toBe("Thanks @Researcher "));
    // The list is closed, so the next Enter sends.
    expect(screen.queryByRole("listbox")).toBeNull();
    enter();
    await said("Researcher", "Researcher here.");
    expect(screen.getByText("You asked Researcher.")).toBeTruthy();
    expect(calls.filter(({ who }) => who === "Writer")).toEqual([]);
  }, 60_000);

  it("lets the user ask someone when nobody was chosen", async () => {
    await draw({ answer: (who) => `${who} here.` });
    await start("Thanks both");
    const log = within(screen.getByRole("log"));
    fireEvent.click(await log.findByRole("button", { name: "Writer" }, SLOW));
    await said("Writer", "Writer here.");
    // Offered on the chat's last line only.
    expect(log.queryByRole("button", { name: "Researcher" })).toBeNull();
  }, 60_000);

  it("stops when they would go on and on, says who is next, and goes on or ends as the user says", async () => {
    await draw({ choose: (text) => [text.includes("Writer can't be chosen now") ? RESEARCHER : WRITER], answer: (who) => `${who} disagrees.` });
    await start("Argue");
    expect(await screen.findByText(/They have taken 6 turns on this\. Writer would go next\./, {}, { timeout: 20_000 })).toBeTruthy();
    expect(screen.getByText("Waiting for you: keep going?")).toBeTruthy();
    await press("Keep going");
    expect(await screen.findByText(/They have taken 12 turns on this/, {}, { timeout: 20_000 })).toBeTruthy();
    await press("That's enough");
    await waitFor(() => expect(screen.queryByText(/They have taken/)).toBeNull(), SLOW);
  }, 60_000);

  it("stops the one who is answering, keeps what was said, and can ask them again", async () => {
    let held = true;
    const until = (signal: AbortSignal) => new Promise<string>((_, stopped) => signal.addEventListener("abort", () => stopped(signal.reason)));
    await draw({ choose: once(WRITER), answer: (who, { signal }) => (held ? until(signal!) : `${who} again.`) });
    await start("Take your time");
    expect(await screen.findByText("Writer is answering", { selector: "small" }, SLOW)).toBeTruthy();
    await press("Stop");
    expect(await screen.findByText(/didn't answer: it was stopped\./, {}, SLOW)).toBeTruthy();
    held = false;
    await press("Ask again");
    await said("Writer", "Writer again.");
  }, 60_000);

  it("shows what a teammate started and told someone, opens the task, and shows what came of it", async () => {
    const steps = [callTool("createTask", { title: "Count the requests", goal: "How many asked?", assignee: "self" }), callTool("tell", { to: RESEARCHER, text: "I'm counting them." }), "Counting now."];
    const { openTask } = await draw({ choose: once(WRITER), answer: (who, { read }) => (who === "Researcher" ? "Good." : read.join("\n").includes("wrote in your group chat") ? (steps.shift() ?? "It came to eight.") : "Eight asked.") });
    await start("How many asked for the import?");
    fireEvent.click(await within(await screen.findByRole("list", { name: "Tasks started" }, SLOW)).findByRole("button", { name: /^Count the requests/ }));
    expect(openTask).toHaveBeenCalledWith({ sessionId: expect.any(String), taskId: expect.any(String) });
    const [told] = await said("Writer", "I'm counting them.");
    expect(within(told!).getByText("to Researcher")).toBeTruthy();
    const [came] = await said("Writer", "It came to eight.");
    expect(within(came!).getByText("after “Count the requests”")).toBeTruthy();
  }, 60_000);

  it("has a teammate another one brought in act only when the user presses for it", async () => {
    let called = false;
    const { calls } = await draw({
      choose: (text) => (text.includes("The last line is from the user") ? [WRITER] : text.includes("The last line is from Writer") && !called ? ((called = true), [RESEARCHER]) : []),
      answer: (who, { tools }) => (who === "Writer" ? "Researcher, tidy the reports." : tools.includes("createTask") ? "Tidying." : "Shall I?"),
    });
    await start("The reports are a mess.");
    await said("Researcher", "Shall I?");
    // Not for the one who was asked by the user.
    await press("Have Researcher act on this");
    expect(screen.queryByRole("button", { name: "Have Writer act on this" })).toBeNull();
    await said("Researcher", "Tidying.");
    // Done with: pressing it again would only do it twice.
    await waitFor(() => expect(screen.queryByText("Researcher is answering", { selector: "small" })).toBeNull(), SLOW);
    expect(screen.queryByRole("button", { name: "Have Researcher act on this" })).toBeNull();
    expect(calls.filter(({ who, tools }) => who === "Researcher" && tools.includes("createTask"))).toHaveLength(1);
  }, 60_000);

  it("says whose reply a teammate waits for, with nothing to approve, and can be stopped meanwhile", async () => {
    let reply = () => {};
    const held = new Promise<void>((done) => (reply = done));
    const { calls } = await draw({
      choose: once(WRITER),
      answer: async (who, { read }) => {
        if (who === "Researcher") { await held; return "Eight asked."; }
        return read.at(-1)!.includes("tool-result") ? "It is eight." : callTool("askSession", { to: RESEARCHER, prompt: "How many asked for it?" });
      },
    });
    await start("How many asked for the import?");
    const line = (await screen.findByText("waiting for Researcher", {}, SLOW)).closest("article")!;
    expect(line.getAttribute("aria-label")).toBe("Writer");
    expect(line.querySelector("[data-working]")).toBeTruthy();
    expect(within(line).queryByRole("button")).toBeNull();
    expect(line.textContent).not.toMatch(/msg_|approv|reject/i);

    await press("Stop");
    await screen.findByText(/didn't answer: it was stopped/, {}, SLOW);
    // What was asked is answered all the same, and shown; the one stopped says nothing of it.
    reply();
    const [asked] = await said("Writer", "How many asked for it?");
    expect(within(asked!).getByText("to Researcher")).toBeTruthy();
    await said("Researcher", "Eight asked.");
    expect(calls.filter(({ who }) => who === "Writer")).toHaveLength(1);
    await press("Ask again");
    await said("Writer", "It is eight.");
    // Once it was answered, the wait is over without a word from the user.
    expect(screen.queryByText("waiting for Researcher")).toBeNull();
  }, 60_000);

  it("shows that someone is at it until there are words to read", async () => {
    let began = 0;
    let write = () => {};
    await draw({ choose: once(WRITER), writing: () => ((began += 1), new Promise<void>((done) => (write = done))) });
    await start("Hello");
    await vi.waitFor(() => expect(began).toBe(1), SLOW);
    try {
      // The answer has begun, and its words aren't here yet.
      const line = await screen.findByRole("article", { name: "Writer" }, SLOW);
      await new Promise((done) => setTimeout(done, 700));
      expect(within(line).getByRole("status").textContent).toBe("thinking");
      expect(line.querySelector("[data-working]")).toBeTruthy();
    } finally {
      write();
    }
    await said("Writer", "Writer says hello.");
    await vi.waitFor(() => expect(document.querySelector("[data-working]")).toBeNull(), SLOW);
  }, 60_000);

  it("puts a second copy of a teammate in, with its own name and instructions, and takes it out again", async () => {
    const as = (heard: readonly string[]) => /In this chat you are ([^.]+)\./.exec(heard.at(-1)!)?.[1];
    let filed = false;
    const { calls } = await draw({ choose: (text) => (text.includes("The last line is from the user") ? [RESEARCHER, /- id: (\S+#\S+)/.exec(text)?.[1] ?? WRITER] : []), answer: (_who, { read }) => (as(read) === "Costs" && !filed ? ((filed = true), callTool("createTask", { title: "Price the move", goal: "What does it cost?", assignee: "self" })) : `${as(read) ?? "Costs"} here.`) });
    await press(/^Researcher/);
    await press("Add a copy of Researcher");
    // Two of one teammate are enough for a chat, and each has a name from the start.
    const name = await screen.findByLabelText("Name in this chat") as HTMLInputElement;
    expect(name.value).toBe("Researcher 2");
    type("What would the move take?");
    expect(screen.queryByText(/^Pick at least/)).toBeNull();
    fireEvent.change(name, { target: { value: "researcher" } });
    expect(screen.getByText("Two in this chat are called researcher. Give one another name.")).toBeTruthy();
    enter();
    expect((await screen.findByRole("alert")).textContent).toContain("Not sent: Two in this chat are called researcher.");
    fireEvent.change(name, { target: { value: "Costs" } });
    fireEvent.change(screen.getByLabelText("Instructions for this chat"), { target: { value: "Look only at money." } });
    await press("Instructions for Researcher");
    fireEvent.change(screen.getByLabelText("Name in this chat"), { target: { value: "Risks" } });
    await press("Send");

    await said("Risks", "Risks here.");
    const [line] = await said("Costs", "Costs here.");
    // Which teammate it is stands beside its name, and a task goes to the teammate, not to one of its copies.
    expect(within(line!).getByText("Researcher", { selector: "header small" })).toBeTruthy();
    expect((await button(/^Price the move/)).textContent).toBe("Price the moveResearcher");
    expect(calls.find(({ read }) => as(read) === "Costs")!.read.at(-1)).toContain("the user told you:\n\nLook only at money.");
    type("@co");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map(({ textContent }) => textContent)).toEqual(["Costs"]);

    await press("People: Risks and Costs");
    const inIt = within(screen.getByRole("list", { name: "In this chat" }));
    expect(inIt.getByText("Look only at money.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("list", { name: "Teammates" })).getByRole("button", { name: /^Writer/ }));
    fireEvent.click(inIt.getByRole("button", { name: "Remove Costs" }));
    // The last of a teammate leaves by its own button.
    expect(inIt.queryByRole("button", { name: /^Remove/ })).toBeNull();
    await press("Save people");
    expect(await button("People: Risks and Writer")).toBeTruthy();
    await said("Costs", "Costs here.");
  }, 60_000);

  it("keeps who was picked for a new chat while another page is open", async () => {
    const Page = await loadScreen<PageProps>(SLUG, "main-page.tsx");
    const app = await openPlugin(SLUG);
    const page = <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}><Page openPage={() => {}} openTask={() => {}} /></FlowProvider>;
    const first = render(page);
    await press(/^Researcher/);
    await press("Instructions for Researcher");
    fireEvent.change(screen.getByLabelText("Instructions for this chat"), { target: { value: "Be quick." } });
    first.unmount();
    render(page);
    expect((await button(/^Researcher/)).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Be quick.")).toBeTruthy();
  }, 60_000);

  it("goes on without a teammate who never answers", async () => {
    let end = (_: Error) => {};
    await draw({ choose: once(WRITER, RESEARCHER), answer: (who) => (who === "Writer" ? new Promise<string>((_, failed) => (end = failed)) : `${who} here.`) });
    await start("Both of you?");
    expect(await screen.findByText("thinking", {}, SLOW)).toBeTruthy();
    const real = Date.now;
    const later = vi.spyOn(Date, "now").mockImplementation(() => real() + 31 * 60_000);
    try {
      expect(await screen.findByText(/didn't answer: it took longer than 30 minutes\./, {}, { timeout: 20_000 })).toBeTruthy();
      await said("Researcher", "Researcher here.");
    } finally {
      later.mockRestore();
      end(new Error("Over.")); // So the host can close.
    }
  }, 60_000);

  it("renames a chat, changes who is in it, and deletes it only after a second press", async () => {
    await draw({});
    await start("Hello");
    await screen.findByText("Nobody needed to answer this.", {}, SLOW);
    await press("Hello");
    const name = screen.getByLabelText("Name of this chat");
    fireEvent.change(name, { target: { value: "Naming the import" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(await button("Naming the import")).toBeTruthy();

    await press("People: Writer and Researcher");
    const panel = within(screen.getByRole("list", { name: "Teammates" }));
    fireEvent.click(panel.getByRole("button", { name: /^Researcher/ }));
    expect(screen.getByText("Pick at least 2 teammates")).toBeTruthy();
    expect(((await button("Save people")) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(panel.getByRole("button", { name: /^Plugin Manager/ }));
    await press("Save people");
    await press("People: Writer and Plugin Manager");

    await press("Delete chat");
    await press("Keep it");
    await press("Delete chat");
    await press("Delete");
    expect(await screen.findByText("Your group chats will be listed here.", {}, SLOW)).toBeTruthy();
  }, 60_000);
});
