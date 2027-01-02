/** The `ux-studio` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import * as workforce from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, loadScreen, type OpenedPlugin, openPlugin, say } from "./example-plugin-host";
import { act, CODER, draw, ended, image, open, PIXEL, read, SLUG, WORKER } from "./example-ux-studio-run";

beforeAll(() => provideHostLibraries({ "@flow-state-dev/workforce/browser": workforce }));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

type PageProps = { item?: string; openPage: (key: string, item?: string) => void; openTask: () => void; openTeammate: () => void; openSheet: () => void };
type ListProps = { page?: { key: string; item?: string }; openPage: PageProps["openPage"] };
/** The page, and with `list` the list beside it in its own landmark, with Workstation's part played: opening it on another item. */
async function show({ list = false, answer, app: opened }: { list?: boolean; answer?: Answers; app?: OpenedPlugin } = {}) {
  const [app, Page, List] = await Promise.all([opened ?? openPlugin(SLUG), loadScreen<PageProps>(SLUG, "main-page.tsx"), loadScreen<ListProps>(SLUG, "main-list.tsx")]);
  const none = () => undefined;
  function Host() {
    const [item, setItem] = useState<string>();
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={answer === undefined ? app.fetcher : answering(app.fetcher, answer)}>
        {list ? (
          <nav aria-label="Left side">
            <List page={{ key: SLUG, item }} openPage={(_key, to) => setItem(to)} />
          </nav>
        ) : null}
        <Page item={item} openPage={(_key, to) => setItem(to)} openTask={none} openTeammate={none} openSheet={none} />
      </FlowProvider>
    );
  }
  render(<Host />);
  return app;
}
type Answers = Record<string, (value: never) => unknown>;
/** `fetcher`, with what some views answer changed on the way, by the view's name. */
const answering = (fetcher: typeof fetch, answers: Answers): typeof fetch => async (input, init) => {
  const got = await fetcher(input, init);
  const change = answers[/\/views\/([\w-]+)/.exec(String(input instanceof Request ? input.url : input))?.[1] ?? ""];
  if (change === undefined || !got.ok) return got;
  const body = (await got.json()) as { output: never };
  return Response.json({ ...body, output: change(body.output) });
};

describe("ux-studio screens", () => {
  it("starts empty, shows a labelled sample with an idea to compare, and removes it in one press", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    expect(await screen.findByText("Sample.", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(screen.getByText("Say what the numbers ask for"));
    const slider = (await screen.findByRole("slider")) as HTMLInputElement;
    expect(slider.getAttribute("aria-valuetext")).toBe("100% idea");
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    expect(slider.getAttribute("aria-valuetext")).toBe("0% idea");
    // Nothing of a sample can be built.
    expect(screen.queryByRole("button", { name: /build/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Harbor Front Desk/ }));
    // Back at the list, nothing says there is no brainstorm, as its last answer did.
    fireEvent.click(screen.getByRole("button", { name: "← All brainstorms" }));
    expect(screen.queryByRole("button", { name: "Show me a sample" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Harbor Front Desk/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove sample" }));
    expect(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 })).toBeTruthy();
  });

  it("opens an idea that works in a box of its own, and starts a brainstorm for a new screen from words", { timeout: 30_000 }, async () => {
    const app = await show();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    // The first set is pictures. Only the idea that was made to work can be tried.
    const [open, ...more] = await screen.findAllByRole("button", { name: /^Try it/ }, { timeout: 10_000 });
    expect(more).toEqual([]);
    vi.stubGlobal("ResizeObserver", class {
      constructor(readonly tell: (entries: object[]) => void) {}
      observe = () => this.tell([{ contentRect: { width: 720, height: 450 } }]);
      disconnect = () => undefined;
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    fireEvent.click(open!);
    const window = within(await screen.findByRole("dialog"));
    const frame = (await window.findByTitle("Put the guests still to arrive first", {}, { timeout: 10_000 })) as HTMLIFrameElement;
    // Scripts a coding agent wrote run in there: never with the app's origin, and with nowhere to send anything.
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame.srcdoc).toMatch(/default-src 'none'.*frame-src 'none'.*<iframe[^>]* sandbox="allow-scripts allow-forms"/s);
    // Drawn for a window twice as wide.
    expect([frame.style.width, frame.style.height, frame.style.transform]).toEqual(["1440px", "900px", "scale(0.5)"]);
    // Only the page in the box is listened to.
    fireEvent(globalThis.window, new MessageEvent("message", { data: { idea: "escape" }, source: globalThis.window }));
    expect(screen.queryByRole("dialog")).toBeTruthy();
    fireEvent.click(window.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "← All brainstorms" }));
    fireEvent.click(await screen.findByRole("button", { name: "A new screen" }));
    expect((screen.getByRole("checkbox", { name: "Ideas I can try" }) as HTMLInputElement).checked).toBe(true);
    const draw = screen.getByRole("button", { name: /Draw ideas|Start/ }) as HTMLButtonElement;
    expect(draw.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/what must it do/), { target: { value: "Approve expenses once a week" } });
    await waitFor(() => expect(draw.disabled).toBe(false), { timeout: 10_000 });
    fireEvent.click(draw);
    expect(await screen.findByText(/doesn't exist yet/, {}, { timeout: 10_000 })).toBeTruthy();
    const { brainstorms } = (await app.client().view(viewRef(SLUG, "list"), {} as never)).value as { brainstorms: { title: string }[] };
    expect(brainstorms.map((line) => line.title)).toContain("Approve expenses once a week");
  });

  it("copies the picture that shows, as an image, and offers the file where the browser refuses", { timeout: 30_000 }, async () => {
    // The DOM here draws nothing: a redrawn picture is its own address, so the test can say which one was copied.
    let drawn = "";
    const kept = { decode: HTMLImageElement.prototype.decode, context: HTMLCanvasElement.prototype.getContext, toBlob: HTMLCanvasElement.prototype.toBlob };
    HTMLImageElement.prototype.decode = async () => undefined;
    HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: (image: HTMLImageElement) => void (drawn = image.src) })) as never;
    HTMLCanvasElement.prototype.toBlob = function (done, type) {
      done(new Blob([drawn], { type }));
    };
    const copied: Blob[] = [];
    let refuse = false;
    vi.stubGlobal("ClipboardItem", class { constructor(readonly of: Record<string, Promise<Blob>>) {} });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async ([item]: [{ of: Record<string, Promise<Blob>> }]) => {
          if (refuse) throw new Error("NotAllowedError");
          copied.push(await item.of["image/png"]!);
        },
      },
    });
    try {
      await show();
      fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
      fireEvent.click(await screen.findByRole("button", { name: "Copy the picture: Say what the numbers ask for" }, { timeout: 10_000 }));
      expect(await screen.findByText("Copied")).toBeTruthy();
      // Copying from a card stays on the brainstorm.
      expect(screen.queryByRole("slider")).toBeNull();
      fireEvent.click(screen.getByText("Say what the numbers ask for"));
      const then = (await screen.findByAltText(/with the idea: Say what the numbers ask for/)) as HTMLImageElement;
      const now = screen.getByAltText(/as it is now/) as HTMLImageElement;
      expect(copied[0]!.type).toBe("image/png");
      expect(await copied[0]!.text()).toBe(then.src);
      fireEvent.click(screen.getByRole("button", { name: "Now" }));
      fireEvent.click(await screen.findByText("Copy the screen now"));
      await waitFor(() => expect(copied).toHaveLength(2));
      expect(await copied[1]!.text()).toBe(now.src);
      refuse = true;
      fireEvent.click(screen.getByRole("button", { name: "Idea" }));
      fireEvent.click(await screen.findByText("Copy the idea"));
      const save = (await screen.findByRole("link", { name: "Couldn't copy. Save it" })) as HTMLAnchorElement;
      expect(save.href).toBe(then.src);
      expect(save.download).toMatch(/^Say-what-the-numbers-ask-for\.\w+$/);
    } finally {
      HTMLImageElement.prototype.decode = kept.decode;
      HTMLCanvasElement.prototype.getContext = kept.context;
      HTMLCanvasElement.prototype.toBlob = kept.toBlob;
      Reflect.deleteProperty(navigator, "clipboard");
      vi.unstubAllGlobals();
    }
  });

  it("says why an app couldn't be photographed, and keeps what was typed", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.change(await screen.findByLabelText("Address of the running app or page", {}, { timeout: 10_000 }), { target: { value: "ftp://files" } });
    fireEvent.change(screen.getByLabelText(/What should be better/), { target: { value: "Everything" } });
    const draw = (await screen.findByRole("button", { name: "Draw ideas" })) as HTMLButtonElement;
    await waitFor(() => expect(draw.disabled).toBe(false), { timeout: 10_000 });
    fireEvent.click(draw);
    expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toMatch(/Only http and https/);
    expect((screen.getByLabelText(/What should be better/) as HTMLTextAreaElement).value).toBe("Everything");
  });

  it("takes a wish of several paragraphs whole, and says so when a pasted file is too long", { timeout: 30_000 }, async () => {
    const wish = `Everything should look related.\n\n${"Each page has its own idea of a header. ".repeat(60)}\n\nThe end of it.`;
    const app = await open();
    await act(app.client(), "start", { wish, source: image });
    await show({ app });
    const wait = { timeout: 10_000 };
    fireEvent.click(await screen.findByRole("button", { name: /^Everything should look related/ }, wait));
    const shown = await screen.findByText(/The end of it\./, {}, wait);
    expect(shown.textContent).toBe(wish);
    expect(shown.dataset.cut).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Show all of it" }));
    expect(shown.dataset.cut).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: /All brainstorms/ }));
    const box = (await screen.findByLabelText("What should be better?", {}, wait)) as HTMLTextAreaElement;
    // The browser stops typing at a `maxlength` without a word.
    expect(box.maxLength).toBe(-1);
    fireEvent.change(box, { target: { value: "a".repeat(20_005) } });
    expect(screen.getByRole("alert").textContent).toBe("This is 5 characters too long.");
    expect(box.checkValidity()).toBe(false);
    fireEvent.change(box, { target: { value: wish } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box.checkValidity()).toBe(true);
  });

  it("lists the brainstorms beside the page, and marks the open one on its ideas too", { timeout: 30_000 }, async () => {
    await show({ list: true });
    const side = within(await screen.findByRole("navigation"));
    expect(await side.findByText("No brainstorms yet.", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    const line = () => side.findByRole("button", { name: /Harbor Front Desk/ }, { timeout: 10_000 });
    await waitFor(async () => expect((await line()).getAttribute("aria-current")).toBe("page"), { timeout: 10_000 });
    fireEvent.click(await screen.findByText("Say what the numbers ask for"));
    await screen.findByRole("slider");
    expect((await line()).getAttribute("aria-current")).toBe("page");
    fireEvent.click(side.getByRole("button", { name: "New brainstorm" }));
    expect(document.activeElement).toBe(await screen.findByLabelText("What should be better?"));
    expect((await line()).getAttribute("aria-current")).toBeNull();
    fireEvent.click(await line());
    expect(await screen.findByRole("button", { name: "Remove sample" }, { timeout: 10_000 })).toBeTruthy();
  });

  it("archives a brainstorm from its card or its own page, and brings it back from either", { timeout: 60_000 }, async () => {
    const app = await open();
    for (const wish of ["Orders", "Refunds"]) await act(app.client(), "start", { wish, source: image });
    await show({ list: true, app });
    const side = within(await screen.findByRole("navigation"));
    const wait = { timeout: 10_000 };
    fireEvent.click(await screen.findByRole("button", { name: "Archive: Orders" }, wait));
    await waitFor(() => expect(side.queryByRole("button", { name: /Orders/ })).toBeNull(), wait);
    expect(await side.findByRole("button", { name: /Refunds/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archive: Orders" })).toBeNull();

    fireEvent.click(side.getByRole("button", { name: /Refunds/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }, wait));
    expect(await side.findByText("All of them are archived.", {}, wait)).toBeTruthy();
    // Not the welcome of a new user: theirs are all still there.
    expect(await screen.findByText("All of your brainstorms are archived.", {}, wait)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show me a sample" })).toBeNull();

    fireEvent.click(await side.findByRole("button", { name: "Archived (2)" }, wait));
    fireEvent.click(await screen.findByRole("button", { name: "Bring back: Orders" }, wait));
    expect(await side.findByRole("button", { name: /Orders/ }, wait)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^Refunds/ }, wait));
    fireEvent.click(await screen.findByRole("button", { name: "Bring it back" }, wait));
    expect(await side.findByRole("button", { name: /Refunds/ }, wait)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Archive" }, wait)).toBeTruthy();
    expect(side.queryByRole("button", { name: /Archived/ })).toBeNull();
  });

  it("shows an idea's build in place of its checkbox, and says which one an update left behind", { timeout: 60_000 }, async () => {
    const idea = (id: string, title: string) => ({ id, screen: "s-1", title, why: "It helps.", changes: [], effort: "small", width: 1440, height: 900, noPicture: "No browser", broke: null });
    const ideas = [idea("i-1", "Search on top"), idea("i-2", "Fewer columns"), idea("i-3", "Bigger rows")];
    const build = (id: string, of: string) => ({ id, at: 1, ideas: [of], note: "", coder: "teammates.claude-code", failed: null });
    const one = {
      id: "b-1", title: "Orders", wish: "", by: "user", at: 1, rev: 1, seen: 1, chosen: [], sample: false,
      screens: [{ id: "s-1", label: "Orders", at: 1, size: "desktop", width: 1440, height: 900, url: null, copied: false, fresh: false }],
      rounds: [{ n: 1, at: 1, note: "", from: null, works: false, screens: ["s-1"], key: "r-1", coder: null, task: null, ideas, failed: null, endedAt: 2 }],
      builds: [build("d-running", "i-1"), build("d-left", "i-2")],
    };
    const task = (name: string, owner: string, status: string) => ({
      boardRef: "x.tasks", ownerSessionId: `x-${name}`, id: name, title: `Build ${name}`, goal: "Read brief.md", context: null, attachments: [], status, assignee: "teammates.claude-code", priority: null,
      labels: [`ux-studio:${name}`], deps: [], run: null, error: null, holds: [], steers: [], spend: null, createdAt: 1, updatedAt: Date.now(), startedAt: 1, completedAt: null, owner,
    });
    await show({
      answer: {
        list: () => ({ brainstorms: [{ id: "b-1", title: "Orders", at: 1, rev: 1, by: "user", screen: "s-1", size: "desktop", ideas: 3, rounds: 1, builds: 2, drawing: false, unseen: false, sample: false }] }),
        one: () => ({ one }),
        inbox: (value: { tasks: object[] }) => ({ ...value, tasks: [task("d-running", "@ux-studio.designer", "running"), task("d-left", "@teammates.ux-studio-designer", "queued"), ...value.tasks] }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    const card = (title: string) => within(screen.getAllByText(title).map((each) => each.closest<HTMLElement>(".ux-idea-card")).find((each) => each !== null)!);
    // Being built: no way to ask for it a second time.
    await waitFor(() => expect(card("Search on top").getByText("Being built")).toBeTruthy(), { timeout: 10_000 });
    expect(card("Search on top").queryByRole("checkbox")).toBeNull();
    expect(card("Bigger rows").getByRole("checkbox")).toBeTruthy();
    // Its teammate is gone, so waiting on is no use.
    await waitFor(() => expect(card("Fewer columns").getByText("Never started")).toBeTruthy(), { timeout: 10_000 });
    expect(card("Fewer columns").getByRole("checkbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start it again" })).toBeTruthy();
  });

  it("has the teammate file a build in its main conversation, says when it didn't, and shows how it goes", { timeout: 90_000 }, async () => {
    // The app keeps files under the working folder, and the plugin's other test file counts what is there at the same time.
    const folder = mkdtempSync(join(tmpdir(), "ux-studio-ui-"));
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    onTestFinished(async () => {
      cleanup();
      await closePlugins();
      vi.restoreAllMocks();
      rmSync(folder, { recursive: true, force: true });
    });
    // The teammate, by hand: its first turn only talks. After that it copies what its tool answers, as it is told to.
    let turns = 0;
    const messages: string[] = [];
    const step = async (options: { messages: { role: string; content?: unknown }[]; tools?: unknown[] }) => {
      if ((options.tools ?? []).length === 0) return say('{"items":[]}');
      const words = (message: { content?: unknown }) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content));
      const from = options.messages.map((message) => message.role).lastIndexOf("user");
      const asked = words(options.messages[from]!);
      const answers = options.messages.slice(from + 1).filter((message) => message.role === "tool").map(words);
      const key = /\[ux-studio:(b-\w+_d-\w+)\]/.exec(asked)?.[1];
      if (key === undefined) return say("Done.");
      if (answers.length === 0) {
        messages.push(asked);
        return ++turns === 1 ? say("Which coder?") : callTool("readUxBuild", { key });
      }
      if (answers.length > 1) return say("It is being built.");
      const goal = /Build what the user chose in UX Studio\. Read [^"\\]+?brief\.md first and do what it says\. \[ux-studio:[\w-]+\]/.exec(answers[0]!)![0];
      return callTool("createTask", { title: "Build: Search on top", goal, assignee: CODER, input: { landOn: "local-branch" } });
    };
    const model = { modelId: "scripted/designer", generate: step, generateStep: step };
    const app = await open(Object.assign(() => model, { resolveId: (id: string) => id }) as never);
    const client = app.client();
    const { one } = await act(client, "start", { wish: "Orders", source: image });
    const { file } = await act(client, "ask", { id: one!.id, coder: CODER });
    await draw(client, file!, (of) => ({ "idea-1.html": "<h1>Search</h1>", "ideas.json": JSON.stringify([{ file: "idea-1.html", screen: of, title: "Search on top", why: "It helps.", changes: [], effort: "small" }]) }));
    await ended(client, one!.id);

    await show({ app });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Build: Search on top" }, { timeout: 10_000 }));
    fireEvent.change(await screen.findByLabelText("Anything to add for the build?"), { target: { value: "On phones too" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Build it" }) as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
    fireEvent.click(screen.getByRole("button", { name: "Build it" }));

    expect(await screen.findByText(/answered without starting it/, {}, { timeout: 20_000 })).toBeTruthy();
    // The message is only what the user pressed and typed: an idea's title is a coding agent's words.
    expect(messages[0]).toMatch(/Build the idea I chose in UX Studio, with Claude Code\./);
    expect(messages[0]).toContain("On phones too");
    expect(messages[0]).not.toContain("Search on top");

    fireEvent.click(screen.getByRole("button", { name: "Start it again" }));
    await waitFor(() => expect(document.querySelector(".ux-idea-card .ux-state")?.textContent).toMatch(/Being built|Waiting|Built/), { timeout: 20_000 });
    expect(screen.queryByText(/answered without starting it/)).toBeNull();
    const main = await workforce.createWorkforceClient(client).ensureWorkerSession({ worker: WORKER });
    const { tasks } = (await client.view(workforce.inboxViewRef, { done: true })).value;
    expect(tasks.filter((each) => /_d-/.test(each.goal ?? "")).map((each) => [each.ownerSessionId, each.title])).toEqual([[main.id, "Build: Search on top"]]);
    // Its work stays on a branch here: a pull request for every design tried is noise.
    await waitFor(
      async () => {
        const board = (await client.view(codingBoardViewRef(), { sessionId: main.id })).value;
        expect(board.map((each) => each.destination)).toContainEqual({ workIn: "worktree", landOn: "local-branch", pullRequest: null });
      },
      { timeout: 20_000 },
    );
  });

  it("keeps an idea ticked while the server answers something older", { timeout: 60_000 }, async () => {
    const app = await open();
    const client = app.client();
    const { one } = await act(client, "start", { wish: "Orders", source: image });
    const { file } = await act(client, "ask", { id: one!.id, coder: CODER });
    await draw(client, file!, (of) => ({ "idea-1.html": "<h1>Search</h1>", "ideas.json": JSON.stringify([{ file: "idea-1.html", screen: of, title: "Search on top", why: "It helps.", changes: [], effort: "small" }]) }));
    await ended(client, one!.id);

    // Opening it marks its ideas as seen. The tick is sent, and waits until that answer has come.
    let send = () => undefined as void;
    const mayGo = new Promise<void>((done) => (send = done));
    const ticked = vi.fn();
    const fetcher: typeof fetch = async (input, init) => {
      if (String(init?.body).includes('"choose"')) {
        ticked();
        await mayGo;
      }
      return app.fetcher(input, init);
    };
    await show({ app: { ...app, fetcher } });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    const box = () => screen.getByRole("checkbox", { name: "Build: Search on top" }) as HTMLInputElement;
    await screen.findByRole("checkbox", { name: "Build: Search on top" }, { timeout: 10_000 });
    fireEvent.click(box());
    await waitFor(() => expect(ticked).toHaveBeenCalled());
    // Another window's change is an answer without the tick.
    await act(client, "edit", { id: one!.id, change: { do: "rename", title: "Orders, calmer" } });
    expect(await screen.findByRole("heading", { name: "Orders, calmer" }, { timeout: 10_000 })).toBeTruthy();
    expect(box().checked).toBe(true);
    send();
    await waitFor(async () => expect((await read(client, one!.id))!.chosen).toEqual(["i1-1"]), { timeout: 10_000 });
    expect(box().checked).toBe(true);
  });

  it("keeps one conversation for each brainstorm, with its pictures, its sets and what to build", { timeout: 90_000 }, async () => {
    const folder = mkdtempSync(join(tmpdir(), "ux-studio-chat-"));
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    // The DOM here reads and draws no picture: each is the one the test drew.
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1440, height: 900, close: () => undefined }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => undefined } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(`data:image/png;base64,${PIXEL}`);
    onTestFinished(async () => {
      cleanup();
      await closePlugins();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      rmSync(folder, { recursive: true, force: true });
    });
    const asked: { words: string; pictures: number; system: string }[] = [];
    const step = async (options: { system?: unknown; messages: { role: string; content?: unknown }[]; tools?: unknown[] }) => {
      if ((options.tools ?? []).length === 0) return say('{"items":[]}');
      const words = (message: { content?: unknown }) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content));
      const from = options.messages.map((message) => message.role).lastIndexOf("user");
      const last = options.messages[from]!;
      const answers = options.messages.slice(from + 1).filter((message) => message.role === "tool").map(words);
      if (answers.length === 0) asked.push({ words: words(last), pictures: Array.isArray(last.content) ? last.content.filter((part: { type: string }) => part.type !== "text").length : 0, system: options.messages.map(words).join("\n") });
      if (words(last).includes("Calmer")) {
        if (answers.length === 0) return callTool("drawUxIdeas", { note: "Calmer", idea: "i1-1", improve: [], works: false, coder: CODER, again: false });
        const goal = /Draw a set of UI ideas for UX Studio\. [^"\\]+?\[ux-studio:[\w-]+\]/.exec(answers[0]!)![0];
        if (answers.length === 1) return callTool("createTask", { title: "UI ideas: Orders", goal, assignee: CODER, input: { workIn: "temp-folder" } });
        return say("A calmer set is on its way.");
      }
      if (words(last).includes("Build that")) return answers.length === 0 ? callTool("chooseUxIdeas", { ideas: ["i1-1"] }) : say("Marked it.");
      return say("The first one.");
    };
    const model = { modelId: "scripted/designer", generate: step, generateStep: step };
    const app = await open(Object.assign(() => model, { resolveId: (id: string) => id }) as never);
    const client = app.client();
    const { one } = await act(client, "start", { wish: "Orders", source: image });
    const { file } = await act(client, "ask", { id: one!.id, coder: CODER });
    await draw(client, file!, (of) => ({ "idea-1.html": "<h1>Search</h1>", "ideas.json": JSON.stringify([{ file: "idea-1.html", screen: of, title: "Search on top", why: "It helps.", changes: [], effort: "small" }]) }));
    await ended(client, one!.id);

    let refuse = true;
    const fetcher: typeof fetch = async (input, init) => {
      const to = String(input instanceof Request ? input.url : input);
      if (refuse && /actions\/respond/.test(to)) {
        refuse = false;
        return Response.json({ error: "Not now" }, { status: 503 });
      }
      return app.fetcher(input, init);
    };
    await show({ app: { ...app, fetcher } });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    const box = async () => (await screen.findByRole("textbox", { name: "Message to UX Studio" }, { timeout: 10_000 })) as HTMLTextAreaElement;
    const send = async (words: string) => {
      fireEvent.change(await box(), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    };
    const sketch = new File([Uint8Array.from(atob(PIXEL), (char) => char.charCodeAt(0))], "Sketch.png", { type: "image/png" });
    fireEvent.paste(await box(), { clipboardData: { items: [{ kind: "file", getAsFile: () => sketch }] } });
    expect(await screen.findByRole("button", { name: "Remove Sketch.png" })).toBeTruthy();
    // The page's own picture goes to the model when it is shown, and isn't kept as one the user gave.
    fireEvent.click(await screen.findByRole("button", { name: "Show UX Studio this picture: Orders" }));
    expect(await screen.findByRole("button", { name: "Remove Orders" })).toBeTruthy();
    await send("Which one?");
    // Refused once: the words and the picture are still there, and sending again keeps the picture once.
    await waitFor(() => expect(refuse).toBe(false), { timeout: 10_000 });
    await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
    expect((await box()).value).toBe("Which one?");
    expect(screen.getByRole("button", { name: "Remove Sketch.png" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("The first one.", {}, { timeout: 20_000 })).toBeTruthy();
    // The answer can be on screen a moment before the box hears that its message went.
    await waitFor(async () => expect((await box()).value).toBe(""), { timeout: 10_000 });
    expect(screen.queryByRole("button", { name: "Remove Sketch.png" })).toBeNull();
    expect((await read(client, one!.id))!.given.map((picture) => picture.label)).toEqual(["Sketch"]);
    expect(asked[0]!.pictures).toBe(2);
    expect(asked[0]!.system).toContain('i1-1 "Search on top"');
    // In the message that was sent, too.
    expect(await screen.findByRole("img", { name: "Sketch.png" }, { timeout: 10_000 })).toBeTruthy();

    // About the idea on screen. The model is told its id: its title is a coding agent's words.
    fireEvent.click(document.querySelector<HTMLElement>(".ux-idea-open")!);
    fireEvent.click(await screen.findByRole("button", { name: "Refine this idea" }));
    expect(document.activeElement).toBe(await box());
    await send("Calmer");
    expect(await screen.findByText("About “Search on top”", {}, { timeout: 20_000 })).toBeTruthy();
    await waitFor(() => expect(asked.find((each) => each.words.includes("Calmer"))?.words).toMatch(/^About idea i1-1, which is on my screen:\s+Calmer/), { timeout: 10_000 });
    // The set is one line in the conversation, and the page shows it.
    fireEvent.click(await screen.findByRole("button", { name: /^Set 2/ }, { timeout: 20_000 }));
    expect(await screen.findByRole("region", { name: "Set 2" })).toBeTruthy();
    expect((await read(client, one!.id))!.rounds).toHaveLength(2);

    await send("Build that");
    fireEvent.click(await within(screen.getByRole("log")).findByRole("button", { name: "Build it" }, { timeout: 20_000 }));
    await waitFor(async () => expect((await read(client, one!.id))!.builds).toHaveLength(1), { timeout: 10_000 });
    // Asked for in the teammate's main conversation, as from the page.
    await waitFor(() => expect(asked.some((each) => each.words.includes("Build the idea I chose in UX Studio"))).toBe(true), { timeout: 20_000 });

    // Opened again, it is the same conversation.
    cleanup();
    await show({ app });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    expect(await screen.findByText("The first one.", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("offers nothing to approve while the teammate waits for another one, stops there, and opens again once deleted", { timeout: 60_000 }, async () => {
    // Its files, out of the way of the other test file, which clears the shared folder.
    const folder = mkdtempSync(join(tmpdir(), "ux-studio-wait-"));
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    onTestFinished(async () => {
      cleanup();
      await closePlugins();
      vi.restoreAllMocks();
      rmSync(folder, { recursive: true, force: true });
    });
    let reply = () => {};
    const held = new Promise<void>((go) => (reply = go));
    const step = async (options: { tools?: readonly { name: string }[]; messages: readonly unknown[] }) => {
      const said = JSON.stringify(options.messages);
      if (JSON.stringify(options.messages.at(-1)).includes("One more thing")) return say("Noted.");
      if ((options.tools ?? []).some((tool) => tool.name === "drawUxIdeas")) return said.includes("Two of them.") ? say("Two are open.") : callTool("askSession", { to: "teammates.chief-of-staff", prompt: "Which epics are open?" });
      if (!said.includes("Which epics are open?") || said.includes("One more thing")) return say('{"items":[]}');
      // Whoever is asked thinks until the test lets it answer.
      await held;
      return say("Two of them.");
    };
    const model = { modelId: "scripted/asks", generate: step, generateStep: step };
    const app = await open(Object.assign(() => model, { resolveId: (id: string) => id }) as never);
    const { one } = await act(app.client(), "start", { wish: "Orders", source: image });
    await show({ app });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    const send = async (words: string) => {
      fireEvent.change(await screen.findByRole("textbox", { name: "Message to UX Studio" }, { timeout: 10_000 }), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      expect(await screen.findByText(/waiting for a teammate's answer/, {}, { timeout: 15_000 })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    };
    await send("Where are we?");
    // A later turn ends, and the one before it still waits and can still be stopped.
    await send("One more thing");
    expect(await screen.findByText("Noted.", {}, { timeout: 15_000 })).toBeTruthy();
    cleanup();
    await show({ app });
    fireEvent.click(await screen.findByRole("button", { name: /^Orders/ }, { timeout: 10_000 }));
    expect(await screen.findByText("Noted.", {}, { timeout: 15_000 })).toBeTruthy();
    expect(await screen.findByText(/waiting for a teammate's answer/, {}, { timeout: 15_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.queryByText(/waiting for a teammate's answer/)).toBeNull(), { timeout: 15_000 });
    await send("And now?");
    reply();
    expect(await screen.findByText("Two are open.", {}, { timeout: 20_000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();

    // Its conversation was deleted in Workstation. A set opens it again, under the name only this user has.
    const { chat } = (await read(app.client(), one!.id))!;
    await app.client().sessions.delete(chat!);
    fireEvent.click(screen.getByRole("button", { name: "Draw ideas" }));
    await waitFor(async () => expect((await read(app.client(), one!.id))!.rounds[0]?.task).toMatchObject({ sessionId: chat }), { timeout: 15_000 });
  });
});
