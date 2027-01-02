/** The `artifacts` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { useState, type ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel, type OpenedPlugin } from "./example-plugin-host";

// Several wait for the screen's own two-second look at how Maker is doing.
vi.setConfig({ testTimeout: 20_000 });

const SLUG = "artifacts";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

const over = (app: OpenedPlugin, children: ReactNode) => (
  <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
    {children}
  </FlowProvider>
);
/** The page as Workstation draws it: which artifact is open is held outside it. */
const loadPage = async () => {
  const Page = await loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx");
  return function Opened({ item: first, ...links }: { item?: string; openTask?: unknown }) {
    const [item, setItem] = useState(first);
    return <Page {...links} item={item} openPage={(_page, next) => setItem(next)} />;
  };
};
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

const saved = async (app: OpenedPlugin, more: { content: string; title?: string; artifact?: string; session?: string; kind?: string; model?: string; by?: string }) => {
  const sent = await app.client().flow(SLUG).send("save", { title: "Weekly update", kind: "document", note: "", by: "", ...more }, { sessionId: `test-${Math.random()}` });
  return (await sent.result({ pollMs: 50 })).output as { id: string };
};

describe("artifacts screens", () => {
  it("starts empty, shows a labelled sample, and removes it in one press", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    render(over(app, <Page />));
    await press("Show me a sample");
    expect(await screen.findByText("Sample.")).toBeTruthy();
    await press("Remove sample");
    expect(await screen.findByRole("button", { name: "Show me a sample" })).toBeTruthy();
  });

  it("keeps a reply, has Maker change it, shows what changed, and goes back", async () => {
    const steps = [callTool("saveArtifact", { artifact: "", newest: 0, kind: "document", title: "", note: "", content: "" })];
    const { resolver } = scriptedModel(steps);
    type Reply = { workerId: string; sessionId: string; replyId: string; text: string; openPage: (key: string, id?: string) => void; ReplyButton: (props: { onClick: () => void; children: ReactNode }) => ReactNode };
    const [app, Keep, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Reply>(SLUG, "keep-button.tsx"), loadPage()]);
    let opened: string | undefined;
    const reply = { workerId: "teammates.writer", sessionId: "s-1", openPage: (page: string, id?: string) => void (page === SLUG && (opened = id)), ReplyButton: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button> };
    const first = render(over(app, <Keep {...reply} replyId="r-1" text={"# Launch plan\n\nWe launch on 14 April."} />));
    await press("Save to Artifacts");
    await press("Open in Artifacts");
    expect(opened).toMatch(/^a-/);
    first.unmount();

    steps.splice(0, 1, callTool("saveArtifact", { artifact: opened!, newest: 1, kind: "document", title: "", note: "Moved the launch", content: "# Launch plan\n\nWe launch on 21 April." }), say("Moved it by a week."));
    render(over(app, <Page item={opened} />));
    fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: "A week later" } });
    await press("Send");
    expect(await screen.findByText("Moved it by a week.", {}, { timeout: 10_000 })).toBeTruthy();
    // The version stands where it was made, and what changed is one press from there.
    await press("See what changed in version 2");
    expect(await screen.findByText("1 changed")).toBeTruthy();
    expect(document.querySelector("del")!.textContent).toContain("14");
    expect(document.querySelector("ins")!.textContent).toContain("21");
    await press("Done");

    fireEvent.change(screen.getByRole("combobox", { name: "Version" }), { target: { value: "1" } });
    await press("Make it the newest");
    await waitFor(() => expect(within(screen.getByRole("combobox", { name: "Version" })).getAllByRole("option")).toHaveLength(3), { timeout: 5_000 });
    expect(await screen.findByText(/14 April/)).toBeTruthy();
  });

  it("shows beside the artifact what a coding agent was given, and that it ended", async () => {
    const steps = [callTool("createTask", { title: "Make Tea plan", goal: "Make a tea plan. [artifacts:o-1]", assignee: "teammates.claude-code", input: { workIn: "temp-folder" } }), say("Claude Code is on it.")];
    const { resolver } = scriptedModel(steps);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const project = join(dirname(process.env.HOME!), "repo");
    execFileSync("git", ["-C", project, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "Start"]);
    const { id } = await saved(app, { title: "Tea plan", content: "# Tea" });
    render(over(app, <Page item={id} />));
    fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: "Rewrite it" } });
    await press("Send");
    expect(await screen.findByText("Claude Code is on it.", {}, { timeout: 10_000 })).toBeTruthy();
    const beside = screen.getByRole("log", { name: "Conversation with Maker" });
    await waitFor(() => expect(beside.textContent).toMatch(/Claude Code · Make Tea plan.*done/), { timeout: 10_000 });
  });

  it("opens what the address names on its page, with every version beside it", async () => {
    type Page = { item?: string; openPage: (key: string, item?: string) => void };
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Page>(SLUG, "main-page.tsx")]);
    const went: unknown[] = [];
    const page = (item?: string) => over(app, <Page item={item} openPage={(...to) => void went.push(to)} />);
    const { rerender } = render(page());
    await press("Show me a sample");
    await press(/Spring launch brief/);
    expect(went).toEqual([["artifacts", expect.any(String)]]);
    rerender(page((went[0] as [string, string])[1]));
    const versions = await screen.findByRole("complementary", { name: "Maker and versions" });
    fireEvent.click(within(versions).getByRole("tab", { name: "Versions" }));
    fireEvent.click(within(versions).getByRole("button", { name: /^Version 1/ }));
    expect(await screen.findByText("This is an older version. The newest is version 3.")).toBeTruthy();
    await press(/All artifacts/);
    expect(went[1]).toEqual(["artifacts", undefined]);
  });

  it("gives an artifact of any kind the whole window, with what runs in it left running", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const kinds = { document: "# One\n\nTea.", app: "<p>Split</p>", design: '<section data-screen="Cart" data-size="desktop">Cart</section>', drawing: "<svg></svg>" };
    for (const [kind, content] of Object.entries(kinds)) {
      const { id } = await saved(app, { title: `My ${kind}`, kind, content });
      const { unmount } = render(over(app, <Page item={id} />));
      await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Full window" }).disabled).toBe(false));
      expect(screen.queryByRole("dialog")).toBeNull();
      // An app starts once what it kept is read, so its box can come after the button does.
      if (kind === "app") await waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());
      const frame = document.querySelector("iframe");
      await press("Full window");
      const full = screen.getByRole<HTMLDialogElement>("dialog", { name: `My ${kind}` });
      expect(full.open).toBe(true);
      expect(within(full).queryByRole("combobox", { name: "Message to Maker" })).toBeNull();
      expect(document.querySelector("iframe")).toBe(frame);
      if (frame !== null) expect(full.contains(frame)).toBe(true);
      if (kind === "app") fireEvent.keyDown(document.body, { key: "Escape" });
      else await press("Exit full window");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector("iframe")).toBe(frame);
      unmount();
    }
  });

  it("shows what each looks like in a gallery, which nobody can press into, and reads only what is in sight", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const made = { "Two teas": ["document", "# Two teas\n\nGreen and black."], "Tip splitter": ["app", "<p>Split</p>"], Cart: ["design", '<section data-screen="Cart" data-size="390x844">Cart</section>'], Teapot: ["drawing", "<svg></svg>"] } as const;
    for (const [title, [kind, content]] of Object.entries(made)) await saved(app, { title, kind, content });
    // What the browser says is in sight.
    const looking = new Map<Element, (seen: { isIntersecting: boolean }[]) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly tell: (seen: { isIntersecting: boolean }[]) => void) {}
        observe(node: Element) {
          looking.set(node, this.tell);
        }
        disconnect() {}
      },
    );
    render(over(app, <Page />));
    const picture = async (title: string) => (await screen.findByRole("button", { name: new RegExp(title) })).closest("li")!.querySelector(".af-shot")!;
    const sight = (node: Element, isIntersecting: boolean) => act(() => looking.get(node)!([{ isIntersecting }]));
    for (const title of Object.keys(made)) {
      const shot = await picture(title);
      expect(shot.childElementCount).toBe(0);
      expect(shot.hasAttribute("inert")).toBe(true);
      sight(shot, true);
    }
    await waitFor(async () => expect((await picture("Two teas")).textContent).toContain("Green and black."));
    const app1 = await picture("Tip splitter");
    await waitFor(() => expect(app1.querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-scripts allow-forms"));
    await waitFor(async () => expect((await picture("Cart")).querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-same-origin"));
    await waitFor(async () => expect((await picture("Teapot")).querySelector("img")!.src).toMatch(/^data:image\/svg/));
    // An app out of sight stops.
    sight(app1, false);
    expect(app1.querySelector("iframe")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("lists everything by kind beside the page, marks the open one, and starts a new one", async () => {
    const [app, List, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }>(SLUG, "main-list.tsx"), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
    const first = await saved(app, { content: "# Nine teas" });
    for (let n = 0; n < 9; n++) await saved(app, { title: `Note ${n}`, content: `# Note ${n}` });
    await saved(app, { title: "Tip splitter", kind: "app", content: "<p>Split</p>" });
    const went: unknown[] = [];
    const openPage = (...to: unknown[]) => void went.push(to);
    render(over(app, <List page={{ key: SLUG, item: first.id }} openPage={openPage} />));
    const documents = await screen.findByRole("region", { name: "Documents" });
    // The oldest is past what the group shows, and it is the open one.
    expect(within(documents).getByRole("button", { name: /Weekly update/ }).getAttribute("aria-current")).toBe("page");
    expect(within(documents).queryByRole("button", { name: /Note 0/ })).toBeNull();
    await press("Show all 10");
    expect(within(documents).getByRole("button", { name: /Note 0/ })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("region", { name: "Apps" })).getByRole("button", { name: /Tip splitter/ }));
    // Found by what is in it, not its title.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nine teas" } });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1), { timeout: 5_000 });
    await press("New");
    expect(went).toEqual([[SLUG, expect.stringMatching(/^a-/)], [SLUG, "new"]]);
    cleanup();
    render(over(app, <Page item="new" openPage={openPage} />));
    const box = await screen.findByRole("textbox", { name: "What should Maker make?" });
    expect(document.activeElement).toBe(box);
    // The page starts with the newest twelve at most, and all of these fit.
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    for (let n = 9; n < 12; n++) await saved(app, { title: `Note ${n}`, content: `# Note ${n}` });
    cleanup();
    render(over(app, <Page openPage={openPage} />));
    await press("Show all 14");
    expect(await screen.findByRole("button", { name: /Weekly update/ })).toBeTruthy();
  });

  it("offers a second reply as the next version, and nothing under a short answer", async () => {
    type Reply = { workerId: string; sessionId: string; replyId: string; text: string; openPage: () => void; ReplyButton: (props: { onClick: () => void; children: ReactNode }) => ReactNode };
    const [app, Keep, Next] = await Promise.all([openPlugin(SLUG), loadScreen<Reply>(SLUG, "keep-button.tsx"), loadScreen<Reply>(SLUG, "next-button.tsx")]);
    const reply = { workerId: "teammates.writer", sessionId: "s-1", openPage: () => undefined, ReplyButton: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button> };
    render(over(app, <><Keep {...reply} replyId="r-1" text="# Plan" /><Next {...reply} replyId="r-1" text="# Plan" /><hr /><Keep {...reply} replyId="r-2" text="Yes." /></>));
    await press("Save to Artifacts");
    await screen.findByRole("button", { name: "Open in Artifacts" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    cleanup();
    // Each has a fill of its own, so each has its own icon.
    render(over(app, <><Keep {...reply} replyId="r-3" text="# Plan, again" /><Next {...reply} replyId="r-3" text="# Plan, again" /></>));
    expect(await screen.findByRole("button", { name: "Save as version 2 of “Plan”" })).toBeTruthy();
    expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Save to Artifacts", "Save as version 2 of “Plan”"]);
  });

  it("brings back unsaved changes, and says when a newer version came meanwhile", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    const first = render(over(app, <Page item={id} />));
    await waitFor(() => expect((screen.getByRole("button", { name: "Edit" }) as HTMLButtonElement).disabled).toBe(false));
    await press("Edit");
    fireEvent.change(await screen.findByRole("textbox", { name: "Source of version 1" }), { target: { value: "# One, by hand" } });
    first.unmount();
    await saved(app, { artifact: id, content: "# Two" });

    render(over(app, <Page item={id} />));
    await screen.findByText("You have unsaved changes to version 1.");
    await waitFor(() => expect((screen.getByRole("button", { name: "Continue editing" }) as HTMLButtonElement).disabled).toBe(false));
    await press("Continue editing");
    expect(((await screen.findByRole("textbox", { name: "Source of version 1" })) as HTMLTextAreaElement).value).toBe("# One, by hand");
    expect(screen.getByText(/version 2 is the newest/)).toBeTruthy();
    await press("Save as a new version");
    expect(await screen.findByRole("heading", { name: "One, by hand" }, { timeout: 5_000 })).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });

  it("lets another plugin's panel bring its own tab up, also when the side was put away", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: "# Two facts" });
    // The panel marks the document: a press on its mark is a press outside the panel.
    const url = `data:text/javascript,${encodeURIComponent('export default ({ drawn, show }) => { drawn.current.onclick = show; return "The fact"; } //')}`;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = await app.fetcher(input as never, init);
      const asked = decodeURIComponent(String(input instanceof Request ? input.url : input)) + String(init?.body ?? "");
      return asked.includes("artifacts.beside") ? Response.json({ ...(await answer.json()), output: [{ key: "facts", title: "Facts", fields: {}, url }] }) : answer;
    }) as typeof app.fetcher;
    render(over({ ...app, fetcher }, <Page item={id} />));
    const facts = await screen.findByRole("tab", { name: "Facts" }, { timeout: 5_000 });
    await screen.findByText("The fact", {}, { timeout: 5_000 });
    expect(facts.getAttribute("aria-selected")).toBe("false");
    await press("Hide Maker");
    fireEvent.click(screen.getByRole("heading", { name: "Two facts", level: 1 }));
    expect(facts.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide Maker" })).toBeTruthy();
  });

  it("shows what Maker has going, in conversations here and in tasks from teammates, and why one failed", async () => {
    const { resolver } = scriptedModel([
      callTool("askUser", { questions: [{ kind: "question", prompt: "Which parts should it show?" }] }),
      callTool("saveArtifact", { artifact: "", newest: 0, kind: "app", title: "Parts", note: "", content: "<p>Parts</p>" }),
      say("Made it."),
    ]);
    const quick = resolver("any").generateStep!;
    const step = async (...input: Parameters<typeof quick>) => {
      if (JSON.stringify(input[0].messages).includes("the lead's own")) throw new Error("The prompt is too long for this model.");
      // The lead hears of its failed task, and needs none of Maker's steps for that.
      return (input[0].tools ?? []).some((tool) => tool.name === "saveArtifact") ? quick(...input) : say("I see.");
    };
    const model = Object.assign(() => ({ modelId: "scripted/tasks", generate: step, generateStep: step }), { resolveId: (id: string) => id }) as typeof resolver;
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadPage()]);
    const opened: { sessionId: string; taskId: string }[] = [];
    render(over(app, <Page {...{ openTask: (task: { sessionId: string; taskId: string }) => void opened.push(task) }} />));
    fireEvent.change(await screen.findByRole("textbox", { name: "What should Maker make?" }), { target: { value: "Draw the parts" } });
    await press("Ask Maker");
    // It opens at its conversation, where Maker's question stands.
    expect(await screen.findByText("Which parts should it show?", {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText("What Maker makes shows up here.")).toBeTruthy();
    await press(/All artifacts/);
    const list = await screen.findByRole("region", { name: "Maker’s work" }, { timeout: 5_000 });
    const waits = await within(list).findByRole("button", { name: /Draw the parts.*Needs your answer/ }, { timeout: 5_000 });

    // One another teammate gave Maker, which fails.
    const client = app.client();
    const LEAD = "teammates.chief-of-staff";
    const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
    const flow = client.flow(roster.find((one) => one.id === LEAD)!.flow);
    const lead = await flow.createSession({ state: { workerId: LEAD } });
    await flow.send("createTask_tasks", { goal: "This is the lead's own", title: "A map", assignee: "artifacts.maker", maxAttempts: 1 }, { sessionId: lead.id });
    fireEvent.click(await within(list).findByRole("button", { name: /A map.*Failed\..*prompt is too long/ }, { timeout: 15_000 }));
    expect(opened).toEqual([{ sessionId: lead.id, taskId: expect.any(String) }]);
    await press("Dismiss A map");
    expect(within(list).queryByText("A map")).toBeNull();

    // Answered in its conversation, it goes on there, and what it makes shows up beside it.
    fireEvent.click(waits);
    fireEvent.change((await screen.findByText("Which parts should it show?")).parentElement!.querySelector("textarea")!, { target: { value: "All of them" } });
    await press("Submit");
    expect(await screen.findByText("Made it.", {}, { timeout: 15_000 })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Parts" }, { timeout: 5_000 })).toBeTruthy();
  });

  it("keeps one conversation for each artifact, with what is said about an older version marked as that", async () => {
    const { resolver, calls } = scriptedModel([say("Which week do you mean?"), say("Then nothing changes.")]);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    await saved(app, { artifact: id, content: "# Two" });
    const { unmount } = render(over(app, <Page item={id} />));
    const ask = async (text: string) => {
      fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: text } });
      await press("Send");
    };
    await ask("Move it");
    expect(await screen.findByText("Which week do you mean?", {}, { timeout: 10_000 })).toBeTruthy();
    // Maker knows which artifact this is about, and the user's words stay as written.
    expect(calls[0]!.prompt).toContain(`${id}, a document titled "Weekly update". Its newest version is 2.`);
    unmount();

    // Opened again, it is the same conversation.
    render(over(app, <Page item={id} />));
    expect(await screen.findByText("Which week do you mean?", {}, { timeout: 5_000 })).toBeTruthy();
    await press("Older version");
    await ask("The second");
    expect(await screen.findByText("Then nothing changes.", {}, { timeout: 10_000 })).toBeTruthy();
    expect(calls[1]!.prompt).toContain("Which week do you mean?");
    expect(calls[1]!.prompt).toContain("From version 1, which is on my screen:");
    expect(screen.getByText("About version 1")).toBeTruthy();
    expect(screen.getByText("The second")).toBeTruthy();
    // Nothing was saved, so there is nothing to compare.
    expect(screen.queryByRole("button", { name: /^See what changed/ })).toBeNull();
  });

  it("leaves another window's unsaved changes alone", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    const windows = [render(over(app, <Page item={id} />)), render(over(app, <Page item={id} />))];
    for (const one of windows) {
      await waitFor(() => expect(one.container.querySelector(".af-document")).toBeTruthy());
      fireEvent.click(within(one.container).getByRole("button", { name: "Edit" }));
    }
    fireEvent.change(within(windows[0]!.container).getByRole("textbox", { name: "Source of version 1" }), { target: { value: "# Mine" } });
    windows[0]!.unmount();
    windows[1]!.unmount();
    render(over(app, <Page item={id} />));
    expect(await screen.findByText("You have unsaved changes to version 1.")).toBeTruthy();
  });

  it("lays a design's screens out at each size, and asks for a change to one of them", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const screenOf = (name: string, words: string) => `<section data-screen="${name}" data-size="390x844 1280x800"><p>${words}</p><script>x()</script><a href="https://example.com">out</a><svg><a xlink:href="https://example.com"><set attributeName="href" to="https://example.com"/><text>out</text></a></svg></section>`;
    const design = (words: string) => `<style>p{color:red}</style>${screenOf("Sign in", words)}${screenOf("Home", "Hello")}`;
    const { id } = await saved(app, { content: design("Welcome"), kind: "design" });
    await saved(app, { artifact: id, kind: "design", content: design("Welcome back") });
    render(over(app, <Page item={id} />));
    await press("Open Home, Phone");
    await press("Previous screen");
    // A picture: no script, no way out, and nothing beside the origin that would give it one.
    const frame = document.querySelector<HTMLIFrameElement>(".af-screen iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame.srcdoc).toContain("Welcome back");
    expect(frame.srcdoc).toContain("default-src 'none'");
    expect(frame.srcdoc).not.toMatch(/<script|href|example\.com/);
    await press("Change this screen");
    expect((screen.getByRole("combobox", { name: "Message to Maker" }) as HTMLTextAreaElement).value).toBe("In the screen “Sign in”: ");
    await press("Compare");
    expect(await screen.findByText("1 changed. The same: Home")).toBeTruthy();
  });

  it("offers nothing to answer while Maker waits for a teammate, and goes on by itself", async () => {
    let reply = () => {};
    const held = new Promise<void>((go) => (reply = go));
    let asked = 0;
    const step = async (options: { tools?: readonly { name: string }[]; messages: readonly unknown[] }) => {
      if (!(options.tools ?? []).some((tool) => tool.name === "saveArtifact")) {
        // Whoever is asked thinks until the test lets it answer.
        if (!JSON.stringify(options.messages).includes("Which epics are open?")) return say('{"items":[]}');
        await held;
        return say("Two of them.");
      }
      asked += 1;
      return asked === 2 ? say("Two epics are open.") : callTool("askSession", { to: "teammates.chief-of-staff", prompt: "Which epics are open?" });
    };
    const model = Object.assign(() => ({ modelId: "scripted/asks", generate: step, generateStep: step }), { resolveId: (id: string) => id }) as never;
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    render(over(app, <Page item={id} />));
    const ask = async (text: string) => {
      fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: text } });
      await press("Send");
    };
    await ask("Where are we?");
    expect(await screen.findByText(/waiting for a teammate's answer/, {}, { timeout: 10_000 })).toBeTruthy();
    const nothingToAnswer = () => {
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByText(/Waiting on the reply/)).toBeNull();
    };
    nothingToAnswer();
    // Nor does the list say that it needs the user.
    await press(/All artifacts/);
    expect(await screen.findByRole("button", { name: /Weekly update.*Waiting for a teammate’s answer/ }, { timeout: 5_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Weekly update.*Waiting for a teammate’s answer/ }));
    reply();
    expect(await screen.findByText("Two epics are open.", {}, { timeout: 15_000 })).toBeTruthy();
    nothingToAnswer();
  });

  it("shows and stops a wait for a teammate, also after the user wrote on", async () => {
    let reply = () => {};
    const held = new Promise<void>((go) => (reply = go));
    const step = async (options: { tools?: readonly { name: string }[]; messages: readonly unknown[] }) => {
      const said = JSON.stringify(options.messages);
      if (JSON.stringify(options.messages.at(-1)).includes("One more thing")) return say("Noted.");
      if ((options.tools ?? []).some((tool) => tool.name === "saveArtifact")) return callTool("askSession", { to: "teammates.chief-of-staff", prompt: "Which epics are open?" });
      if (!said.includes("Which epics are open?") || said.includes("One more thing")) return say('{"items":[]}');
      await held;
      return say("Two of them.");
    };
    const model = Object.assign(() => ({ modelId: "scripted/asks", generate: step, generateStep: step }), { resolveId: (id: string) => id }) as never;
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    render(over(app, <Page item={id} />));
    const ask = async (text: string) => {
      fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: text } });
      await press("Send");
    };
    await ask("Where are we?");
    await screen.findByText(/waiting for a teammate's answer/, {}, { timeout: 10_000 });
    // A later turn ends, and the one before it still waits.
    await ask("One more thing");
    expect(await screen.findByText("Noted.", {}, { timeout: 10_000 })).toBeTruthy();
    await press(/All artifacts/);
    fireEvent.click(await screen.findByRole("button", { name: /Weekly update.*Waiting/ }, { timeout: 5_000 }));
    expect(await screen.findByText("Noted.", {}, { timeout: 10_000 })).toBeTruthy();
    expect(await screen.findByText(/waiting for a teammate's answer/, {}, { timeout: 10_000 })).toBeTruthy();
    await press("Stop");
    expect(await screen.findByText("Interrupted by you", {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByText(/waiting for a teammate's answer/)).toBeNull();
    reply();
  });

  it("stops Maker before it saves", async () => {
    const steps = [callTool("saveArtifact", { artifact: "", newest: 1, kind: "document", title: "", note: "", content: "# Two" }), say("Done.")];
    const { resolver } = scriptedModel(steps);
    const quick = resolver("any").generateStep!;
    let answer = () => {};
    const held = new Promise<void>((go) => (answer = go));
    const slow = async (...input: Parameters<typeof quick>) => {
      await held;
      return quick(...input);
    };
    const model = Object.assign(() => ({ modelId: "scripted/slow", generate: slow, generateStep: slow }), { resolveId: (id: string) => id }) as typeof resolver;
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadPage()]);
    const { id } = await saved(app, { content: "# One" });
    steps[0] = callTool("saveArtifact", { artifact: id, newest: 1, kind: "document", title: "", note: "", content: "# Two" });
    // The model's answer comes all the same, right after the server took the stop, and saves nothing.
    const fetcher: typeof app.fetcher = async (...input) => {
      const response = await app.fetcher(...input);
      if (String(input[0] instanceof Request ? input[0].url : input[0]).endsWith("/abort")) answer();
      return response;
    };
    render(over({ ...app, fetcher }, <Page item={id} />));
    fireEvent.change(await screen.findByRole("combobox", { name: "Message to Maker" }), { target: { value: "Shorter" } });
    await press("Send");
    await press("Stop");
    expect(await screen.findByText("Interrupted by you", {}, { timeout: 10_000 })).toBeTruthy();
    const { artifact } = (await app.client().view(viewRef(SLUG, "one"), { id } as never)).value as { artifact: { versions: unknown[] } };
    expect(artifact.versions).toHaveLength(1);
  });

  it("says in the box what is to be made: a kind, or a template picked below, and never both", async () => {
    const heard: string[] = [];
    const step = async (options: { messages: readonly unknown[] }) => (heard.push(JSON.stringify(options.messages)), say("Made it."));
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: Object.assign((id: string) => ({ modelId: id, generate: step, generateStep: step }), { resolveId: (id: string) => id }) as never }), loadPage()]);
    const { id } = await saved(app, { title: "Orders", kind: "app", content: "<p>Orders</p>" });
    await (await app.client().flow(SLUG).send("saveTemplate", { artifact: id, version: 1, name: "Diagram", use: "Parts", guide: "", model: "" }, { sessionId: "test-template" })).result({ pollMs: 50 });
    render(over(app, <Page />));
    const kind = (name: string) => within(screen.getByRole("group", { name: "Kind" })).getByRole("button", { name });
    fireEvent.click(await screen.findByRole("button", { name: "Diagram" }));
    const box = screen.getByRole("textbox", { name: "What should Maker make?" });
    expect(document.activeElement).toBe(box);
    expect(screen.getByRole("button", { name: "Remove Diagram" })).toBeTruthy();
    fireEvent.click(kind("App"));
    expect(kind("App").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Remove Diagram" })).toBeNull();
    await press("Remove App");
    expect(kind("App").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(kind("Drawing"));
    fireEvent.change(box, { target: { value: "A teapot" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(heard.some((one) => one.includes("The user chose its kind: drawing.") && one.includes("A teapot"))).toBe(true), { timeout: 10_000 });
    // Its conversation is on screen, and the box behind is ready for the next one.
    expect(await screen.findByText("A teapot")).toBeTruthy();
    await press(/All artifacts/);
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "What should Maker make?" })).value).toBe("");
    expect(screen.queryByRole("button", { name: "Remove Drawing" })).toBeNull();
  });

  it("keeps the conversation when Maker got the words and the answer to that was lost", async () => {
    const { resolver: quick } = scriptedModel([callTool("saveArtifact", { artifact: "", newest: 0, kind: "document", title: "Teas", note: "", content: "# Teas" }), say("Made it.")]);
    // Still at work when the page gives up.
    const step = async (...input: never[]) => {
      await new Promise((done) => setTimeout(done, 1_500));
      return (quick("") as unknown as { generate: (...input: never[]) => unknown }).generate(...input);
    };
    const model = Object.assign(() => ({ modelId: "scripted/slow", generate: step, generateStep: step }), { resolveId: (id: string) => id }) as unknown as typeof quick;
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model }), loadPage()]);
    const lossy: typeof app.fetcher = async (input, init) => {
      const response = await app.fetcher(input, init);
      if (String(input).endsWith("/actions/respond")) throw new TypeError("Failed to fetch");
      return response;
    };
    render(over({ ...app, fetcher: lossy }, <Page />));
    fireEvent.change(await screen.findByRole("textbox", { name: "What should Maker make?" }), { target: { value: "List nine teas" } });
    await press("Ask Maker");
    expect(await screen.findByText(/isn't answering/, {}, { timeout: 10_000 })).toBeTruthy();
    const list = async () => ((await app.client().view(viewRef(SLUG, "list"))).value as { artifacts: { title: string; chat?: string }[]; making: unknown[] });
    await waitFor(async () => expect((await list()).artifacts).toHaveLength(1), { timeout: 10_000 });
    expect([(await list()).artifacts[0]!.chat, (await list()).making]).toEqual([expect.any(String), []]);
  });

  it("never says that a template made since the list was last read was deleted", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ item?: string; openPage: () => void }>(SLUG, "main-page.tsx")]);
    const { id } = await saved(app, { title: "Tea map", content: "# Tea" });
    const save = async (name: string) => {
      const sent = await app.client().flow(SLUG).send("saveTemplate", { artifact: id, version: 1, name, use: "Parts", guide: "", model: "" }, { sessionId: `test-${name}` });
      return ((await sent.result({ pollMs: 50 })).output as { id: string }).id;
    };
    const older = await save("Older");
    const page = (item: string) => over(app, <Page key={item} item={item} openPage={() => undefined} />);
    const { rerender } = render(page(older));
    await screen.findByRole("heading", { name: "Older" });
    const newer = await save("Newer");
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(document.body.textContent ?? ""));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    rerender(page(newer));
    await screen.findByRole("heading", { name: "Newer" });
    watch.disconnect();
    expect(seen.join(" ")).not.toContain("deleted");
    rerender(page("t-gone"));
    expect(await screen.findByText("This template was deleted.")).toBeTruthy();
  });

  it("saves an artifact as a template, and makes a new one from it on the model the user chooses", async () => {
    const heard: string[] = [];
    const words = { name: "Interactive diagram", use: "Showing how parts fit together", guide: "Boxes in lanes." };
    const step = async (options: { tools?: readonly unknown[]; messages: readonly unknown[] }) => {
      heard.push(JSON.stringify(options.messages));
      return say((options.tools ?? []).length > 0 ? "Made it." : JSON.stringify(words));
    };
    const model = Object.assign((id: string) => ({ modelId: id, generate: step, generateStep: step }), { resolveId: (id: string) => id });
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: model as never }), loadPage()]);
    const { id } = await saved(app, { title: "Orders", kind: "app", content: "<p>Orders</p>", model: "google/gemini-helium" });
    render(over(app, <Page item={id} />));
    expect((await screen.findByText(/^App by/)).textContent).toContain("with gemini-helium");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Edit" }).disabled).toBe(false));
    await press("More");
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Save as template/ }));
    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(name.value).toBe("Interactive diagram");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Made with" }).value).toBe("google/gemini-helium");
    fireEvent.change(name, { target: { value: "Interactive map" } });
    await press("Save template");
    expect(await screen.findByRole("heading", { name: "Interactive map" })).toBeTruthy();

    // Its model isn't turned on here, so nothing goes to Maker before the user says what to do about that.
    await press("Use this template");
    fireEvent.change(await screen.findByRole("textbox", { name: "What should Maker make?" }), { target: { value: "Explain payments" } });
    expect(await screen.findByText(/made with gemini-helium, which isn’t enabled/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ask Maker" }).disabled).toBe(true);
    await press("Use Maker’s model this time");
    await press("Ask Maker");
    await waitFor(() => expect(heard.some((one) => /The user chose template t-[\w-]+: make it from that one\. The user said to make it on your own model: call makeFromTemplate with `ownModel` true/.test(one) && one.includes("Explain payments"))).toBe(true), { timeout: 10_000 });
  });

  it("lets the user write a template's words when no model can, and change or delete it later", async () => {
    const [app, Page, List] = await Promise.all([openPlugin(SLUG, { model: scriptedModel([]).resolver }), loadPage(), loadScreen<{ openPage: () => void }>(SLUG, "main-list.tsx")]);
    const { id } = await saved(app, { title: "Orders", kind: "app", content: "<p>Orders</p>" });
    const { unmount } = render(over(app, <Page item={id} />));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Edit" }).disabled).toBe(false));
    await press("More");
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Save as template/ }));
    expect(await screen.findByText(/couldn’t be described for you/, {}, { timeout: 10_000 })).toBeTruthy();
    await press("Save template");
    expect(await screen.findByText("Give the template a name.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Diagram" } });
    fireEvent.change(screen.getByRole("textbox", { name: "When to use it" }), { target: { value: "Parts" } });
    await press("Save template");
    await screen.findByRole("button", { name: "Use this template" });
    fireEvent.change(screen.getByRole("textbox", { name: "When to use it" }), { target: { value: "How parts fit" } });
    await press("Save changes");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Use this template" }).disabled).toBe(false), { timeout: 5_000 });
    const list = render(over(app, <List openPage={() => {}} />));
    expect(await within(list.container).findByTitle("How parts fit", {}, { timeout: 5_000 })).toBeTruthy();
    list.unmount();
    await press("Delete");
    fireEvent.click(within(await screen.findByRole("group", { name: "Delete" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("button", { name: /Orders/ }, { timeout: 5_000 })).toBeTruthy();
    unmount();
  });

  it("opens a card at the version it names, and lists an artifact in each conversation that worked on it", async () => {
    const [app, Card, Tab] = await Promise.all([openPlugin(SLUG), loadScreen<{ item: { value: { id: string; version: number } } }>(SLUG, "saved-card.tsx"), loadScreen<{ sessionId: string; openPage: (key: string, item?: string) => void }>(SLUG, "conversation-tab.tsx")]);
    const { id } = await saved(app, { content: "# First words", session: "s-1" });
    await saved(app, { artifact: id, content: "# Later words", session: "s-2" });
    render(over(app, <Card item={{ value: { id, version: 1 } }} />));
    await press("Open");
    expect(await screen.findByRole("heading", { name: "First words" })).toBeTruthy();
    cleanup();
    const went: unknown[] = [];
    render(over(app, <Tab sessionId="s-2" openPage={(...to) => void went.push(to)} />));
    await press(/Weekly update/);
    expect(went).toEqual([[SLUG, id]]);
  });
});

describe("artifacts screens: what an app keeps", () => {
  const APP = "<!doctype html><button>Log update</button><script>document.title='tracker'</script>";
  const NEWER = "<!doctype html><button>Log update</button><p>with a column</p><script>document.title='tracker 2'</script>";
  const act2 = async (app: OpenedPlugin, action: string, input: object) => (await (await app.client().flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` })).result({ pollMs: 50 })).output as { ok: boolean };
  const kept = async (app: OpenedPlugin, artifact: string) => ((await app.client().view(viewRef(SLUG, "data"), { artifact } as never)).value as { data: Record<string, string> }).data;
  /** The app's box as the page holds it, made to answer to the window as the page's check of who speaks needs. */
  const frame = async () => {
    const element = await waitFor(() => {
      const found = document.querySelector<HTMLIFrameElement>(".af-app iframe");
      if (!found) throw new Error("no frame yet");
      return found;
    });
    const inner = {};
    Object.defineProperty(element, "contentWindow", { value: { 0: inner, length: 1 }, configurable: true });
    // The page listens from an effect: let it attach before anything is said to it.
    await act(async () => undefined);
    const say = (ops: unknown[]) => act(() => void window.dispatchEvent(new MessageEvent("message", { data: { app: "data", ops }, source: inner as never })));
    return { element, say };
  };
  const hide = () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  };

  it("starts an app on what it kept, keeps what it changes, and starts again on that, before anything was sent", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    await act2(app, "changeData", { artifact: id, changes: [{ op: "set", key: "log", value: '["first"]' }] });
    render(over(app, <Page item={id} />));
    const box = await frame();
    // The record is in the page the app starts from, so its first read finds it.
    expect(box.element.srcdoc).toContain("first");

    await box.say([{ op: "set", key: "log", value: '["first","second"]' }]);
    // Restart builds the page again from what the app holds, not from what it first read.
    await press("Restart");
    await waitFor(() => expect(document.querySelector<HTMLIFrameElement>(".af-app iframe")!.srcdoc).toContain("second"));
    // And once it has been quiet for a moment, the server has it.
    await waitFor(async () => expect(await kept(app, id)).toEqual({ log: '["first","second"]' }), { timeout: 5_000 });
  });

  it("keeps a change at once when the window is hidden, with no wait for quiet", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    render(over(app, <Page item={id} />));
    const box = await frame();
    await box.say([{ op: "set", key: "a", value: "1" }, { op: "set", key: "a", value: "2" }, { op: "set", key: "b", value: "x" }, { op: "remove", key: "b" }]);
    hide();
    await waitFor(async () => expect(await kept(app, id)).toEqual({ a: "2" }), { timeout: 3_000 });
  });

  it("keeps nothing from an older version, a comparison or a draft, and says so", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    await saved(app, { content: NEWER, kind: "app", artifact: id });
    await act2(app, "changeData", { artifact: id, changes: [{ op: "set", key: "log", value: "kept" }] });
    render(over(app, <Page item={id} />));
    let box = await frame();
    // The newest version keeps, and does not say it doesn't.
    expect(screen.queryByText("Changes here aren’t saved.")).toBeNull();

    fireEvent.change(await screen.findByRole("combobox", { name: "Version" }), { target: { value: "1" } });
    expect(await screen.findByText("Changes here aren’t saved.")).toBeTruthy();
    // It starts on the same data, to read.
    await waitFor(() => expect(document.querySelector<HTMLIFrameElement>(".af-app iframe")!.srcdoc).toContain("kept"));
    box = await frame();
    await box.say([{ op: "set", key: "log", value: "overwritten by an old version" }]);
    hide();
    await new Promise((done) => setTimeout(done, 800));
    expect(await kept(app, id)).toEqual({ log: "kept" });

    await press("Compare");
    await waitFor(() => expect(document.querySelectorAll(".af-app iframe").length).toBeGreaterThan(0));
    for (const element of document.querySelectorAll<HTMLIFrameElement>(".af-app iframe")) {
      expect(element.srcdoc).toContain("kept");
      // A box that keeps holds the limit in its storage; these hold none.
      expect(element.srcdoc).not.toContain(",200000)");
    }
  });

  it("forgets what the app saved on Start fresh, after asking, and leaves the versions", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    await act2(app, "changeData", { artifact: id, changes: [{ op: "set", key: "log", value: "kept" }] });
    render(over(app, <Page item={id} />));
    await frame();
    await press("Start fresh");
    // Asked first: pressing Keep it changes nothing.
    await press("Keep it");
    expect(await kept(app, id)).toEqual({ log: "kept" });
    await press("Start fresh");
    await press("Start fresh");
    await waitFor(async () => expect(await kept(app, id)).toEqual({}));
    await waitFor(() => expect(document.querySelector<HTMLIFrameElement>(".af-app iframe")!.srcdoc).not.toContain("kept"));
    expect(((await app.client().view(viewRef(SLUG, "one"), { id } as never)).value as { artifact: { versions: unknown[] } }).artifact.versions).toHaveLength(1);
  });

  it("says when an app sends what isn't changes, and keeps nothing of it", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    render(over(app, <Page item={id} />));
    const box = await frame();
    await box.say([{ op: "explode", key: "a" }]);
    expect(await screen.findByText(/could not be kept/)).toBeTruthy();
    hide();
    await new Promise((done) => setTimeout(done, 500));
    expect(await kept(app, id)).toEqual({});
  });

  it("says when an app's saved data is full, and keeps what it had", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadPage()]);
    const { id } = await saved(app, { content: APP, kind: "app", title: "Release tracker" });
    await act2(app, "changeData", { artifact: id, changes: [{ op: "set", key: "log", value: "kept" }] });
    render(over(app, <Page item={id} />));
    const box = await frame();
    // Said again until it is heard, so a slow machine can't make this a race with the page's listener.
    await waitFor(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { app: "full" }, source: (box.element.contentWindow as unknown as Record<number, object>)[0] as never }));
      expect(screen.getByText(/saved data is full/)).toBeTruthy();
    });
    expect(await kept(app, id)).toEqual({ log: "kept" });
  });
});
