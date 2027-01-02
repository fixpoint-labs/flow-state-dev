// @vitest-environment happy-dom
// FIX-3168.
/**
 * Several sessions with one teammate: a user can start, name, find and close each without losing
 * any. Each session's lines are its own, whatever waits on you says which session it is in, a closed
 * one is put away and never gone, and a direct report stays one conversation.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListedWorkerSession } from "@flow-state-dev/workforce/browser";
import { App } from "../src/components/App";
import { sessionGroups } from "../src/lib/sessions";
import { scriptedServer, ScriptedProvider, type ScriptedServer } from "./scripted-server";
import { codingTask, hold, POPUP_READ, stubServer, TestProvider } from "./stub-server";

const READ = { timeout: 5_000 };
const SLOW = { timeout: 20_000 };
const RESEARCHER = "teammates.researcher";
const WRITER = "teammates.writer";
const LEAD = "teammates.chief-of-staff";

const listedSession = (id: string, over: Partial<ListedWorkerSession> = {}): ListedWorkerSession => ({ id, title: id, worker: "w", updatedAt: 0, running: false, state: {}, isDefault: false, closed: false, ...over });

describe("which sessions a list shows", () => {
  const main = listedSession("main", { isDefault: true });
  const many = Array.from({ length: 11 }, (_, i) => listedSession(`s${i}`));
  const ids = (sessions: readonly ListedWorkerSession[]) => sessions.map((s) => s.id);
  const none = () => false;

  it("Main and the five latest, with every one still among all of them", () => {
    const { short, open } = sessionGroups([main, ...many], none);
    expect(ids(short)).toEqual(["main", "s0", "s1", "s2", "s3", "s4"]);
    expect(open).toHaveLength(12);
  });

  it("an older one shows too while it is on screen, or while it waits on you", () => {
    expect(ids(sessionGroups([main, ...many], (id) => id === "s9", "s7").short)).toEqual(["main", "s0", "s1", "s2", "s3", "s4", "s7", "s9"]);
  });

  it("a closed one is apart from the rest, and back among them while it waits on you", () => {
    const listed = [main, listedSession("a"), listedSession("b", { closed: true })];
    expect(ids(sessionGroups(listed, none).open)).toEqual(["main", "a"]);
    expect(ids(sessionGroups(listed, none).closed)).toEqual(["b"]);
    const waiting = sessionGroups(listed, (id) => id === "b");
    expect(ids(waiting.short)).toEqual(["main", "a", "b"]);
    expect(waiting.closed).toEqual([]);
  });
});

describe("a teammate's sessions on screen", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  const workers = () => screen.getByRole("navigation", { name: "Workers" });
  const entry = (name: string) => workers().querySelector<HTMLElement>(`[data-worker="${name}"]`)!;
  const list = (name: string) => within(workers()).queryByRole("list", { name: `${name}'s sessions` });
  const names = (name: string) => [...(list(name)?.querySelectorAll("[data-session]") ?? [])].map((each) => each.getAttribute("title"));
  const session = (id: string) => workers().querySelector<HTMLElement>(`[data-session="${id}"]`)!;
  const conversation = () => screen.getByRole("main", { name: "Conversation" });
  const box = (name = "Researcher") => screen.getByLabelText(`Message ${name}`) as HTMLTextAreaElement;
  const boxFor = (sessionId: string) => waitFor(() => expect(document.querySelector(`textarea[data-session-id="${sessionId}"]`)).toBeTruthy(), READ);
  const open = async (server: ScriptedServer, { at = "/", provider }: { at?: string; provider?: (app: React.ReactNode) => React.ReactNode } = {}) => {
    window.history.replaceState(null, "", at);
    render(provider?.(<App />) ?? <ScriptedProvider server={server}><App /></ScriptedProvider>);
    await waitFor(() => expect(entry("Researcher")).toBeTruthy(), READ);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Rail" })).getByRole("button", { name: "Sessions" }));
  };
  const send = async (text: string, name?: string) => {
    await act(async () => {
      fireEvent.change(box(name), { target: { value: text } });
      fireEvent.keyDown(box(name), { key: "Enter" });
    });
    await waitFor(() => expect(conversation().textContent).toContain(text), READ);
  };
  const start = async (name: string) => {
    const before = document.querySelector("textarea[data-composer]")?.getAttribute("data-session-id");
    fireEvent.click(within(workers()).getByRole("button", { name: `New session with ${name}` }));
    await waitFor(() => expect(box(name).dataset.sessionId).not.toBe(before), READ);
    return box(name).dataset.sessionId!;
  };
  const menu = async () => {
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Session: / }, READ), { key: "Enter" });
    return screen.findByRole("menu", undefined, READ);
  };

  it("each has its own lines and the name the server gives it, and the teammate opens on the one last open", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    // One conversation, as before: nothing to list, and a way to start another.
    expect(list("Researcher")).toBeNull();
    const first = await start("Researcher");
    await send("Pricing page of our rivals");
    await waitFor(() => expect(names("Researcher")).toEqual(["Main", "Pricing page of our rivals"]), READ);
    const second = await start("Researcher");
    expect(second).not.toBe(first);
    await send("Launch brief, one page");
    await waitFor(() => expect(names("Researcher")).toEqual(["Main", "Launch brief, one page", "Pricing page of our rivals"]), READ);
    expect(conversation().textContent).not.toContain("Pricing page");
    expect(conversation().textContent).not.toContain("setup time");
    expect(server.sends.map((s) => s.sessionId)).toEqual([first, second]);

    // A later line changes no name.
    fireEvent.click(session(first));
    await boxFor(first);
    await send("Add their yearly prices");
    expect(conversation().textContent).toContain("Pricing page of our rivals");
    expect(conversation().textContent).not.toContain("Launch brief");
    expect(session(first).title).toBe("Pricing page of our rivals");

    // Away and back by the teammate's name: the session last open, and Main when it is picked.
    fireEvent.click(entry("Writer"));
    await screen.findByLabelText("Message Writer", undefined, READ);
    fireEvent.click(entry("Researcher"));
    await boxFor(first);
    fireEvent.click(session(server.conversationOf(RESEARCHER)));
    await boxFor(server.conversationOf(RESEARCHER));
    await waitFor(() => expect(conversation().textContent).toContain("setup time"), READ);
  });

  it.each([
    ["", false],
    [", also when another tab has read it", true],
  ])("the teammate opens on Main when its unread count is for a reply there, and the count clears%s", SLOW, async (_, readElsewhere) => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    fireEvent.click(entry("Researcher"));
    await boxFor(server.conversationOf(RESEARCHER));
    const beside = await start("Researcher");
    fireEvent.click(entry("Writer"));
    await screen.findByLabelText("Message Writer", undefined, READ);
    await act(async () => server.send(server.conversationOf(RESEARCHER), "Add their yearly prices"));
    await waitFor(() => expect(within(entry("Researcher")).getByLabelText("1 unread")).toBeTruthy(), READ);
    // This tab still shows the count, so its own pick has to clear it.
    if (readElsewhere) localStorage.setItem("workstation.seenUpTo", JSON.stringify({ [RESEARCHER]: Number.MAX_SAFE_INTEGER }));
    fireEvent.click(entry("Researcher"));
    await boxFor(server.conversationOf(RESEARCHER));
    await waitFor(() => expect(within(entry("Researcher")).queryByLabelText(/unread/)).toBeNull(), READ);
    // Read, the teammate opens as it was left again.
    fireEvent.click(session(beside));
    await boxFor(beside);
    fireEvent.click(entry("Writer"));
    await screen.findByLabelText("Message Writer", undefined, READ);
    fireEvent.click(entry("Researcher"));
    await boxFor(beside);
  });

  it("New session, twice with nothing written, is one session", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    const first = await start("Researcher");
    await waitFor(() => expect(names("Researcher")).toEqual(["Main", "Untitled"]), READ);
    fireEvent.click(session(server.conversationOf(RESEARCHER)));
    await boxFor(server.conversationOf(RESEARCHER));
    const plus = within(workers()).getByRole("button", { name: "New session with Researcher" });
    fireEvent.click(plus);
    fireEvent.click(plus);
    await boxFor(first);
    expect(names("Researcher")).toEqual(["Main", "Untitled"]);
  });

  it("the composer's menu names the open one and moves, renames and closes; Main is neither renamed nor closed", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    const brief = server.startSession(RESEARCHER, "Launch brief");
    await open(server);
    fireEvent.click(entry("Researcher"));
    const onMain = await menu();
    expect(within(onMain).queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(within(onMain).queryByRole("menuitem", { name: /^Close/ })).toBeNull();
    fireEvent.click(within(onMain).getByRole("menuitemradio", { name: "Launch brief" }));
    await boxFor(brief);
    expect(await screen.findByRole("button", { name: "Session: Launch brief" }, READ)).toBeTruthy();

    // Renamed to nothing, it keeps the name it had.
    const rename = async (to: string) => {
      fireEvent.click(within(await menu()).getByRole("menuitem", { name: "Rename" }));
      const form = await screen.findByRole("form", { name: "Rename session" }, READ);
      fireEvent.change(within(form).getByLabelText("Session name"), { target: { value: to } });
      await act(async () => fireEvent.submit(form));
      await waitFor(() => expect(screen.queryByRole("form", { name: "Rename session" })).toBeNull(), READ);
    };
    await rename("  ");
    expect(session(brief).title).toBe("Launch brief");
    await rename("Brief for Dana");
    await waitFor(() => expect(session(brief).title).toBe("Brief for Dana"), READ);
    // A line written after doesn't take the name back.
    await send("Make it shorter");
    await waitFor(() => expect(session(brief).querySelector("[data-answering]")).toBeNull(), READ);
    expect(session(brief).title).toBe("Brief for Dana");
  });

  it("a closed one leaves the list, is found by its name with its lines, and is back once you write in it", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    const id = await start("Researcher");
    await send("Pricing page");
    await waitFor(() => expect(session(id)?.title).toBe("Pricing page"), READ);
    await waitFor(() => expect(session(id).querySelector("[data-answering]")).toBeNull(), READ);
    fireEvent.click(await within(await menu()).findByRole("menuitem", { name: /^Close/ }));
    // What is closed leaves the screen too.
    await boxFor(server.conversationOf(RESEARCHER));
    await waitFor(() => expect(names("Researcher")).toEqual(["Main"]), READ);
    expect(within(workers()).getByRole("button", { name: "Closed (1)" })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    const palette = await screen.findByRole("dialog", undefined, READ);
    fireEvent.change(within(palette).getByRole("combobox"), { target: { value: "pricing" } });
    const found = await within(palette).findByRole("option", { name: /Pricing page/ }, READ);
    expect(found.textContent).toContain("Researcher · closed");
    fireEvent.click(found);
    await boxFor(id);
    await waitFor(() => expect(conversation().textContent).toContain("Pricing page"), READ);
    // Opened, it is still closed until you write.
    expect(names("Researcher")).toEqual(["Main"]);
    await send("And their yearly prices");
    await waitFor(() => expect(names("Researcher")).toEqual(["Main", "Pricing page"]), READ);
  });

  it("one that is answering, or waits on you, offers no Close", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    const id = await start("Writer");
    const release = server.holdNextTurn(WRITER);
    await send("Publish the draft", "Writer");
    await waitFor(() => expect(session(id)?.querySelector("[data-answering]")).toBeTruthy(), READ);
    expect(within(await menu()).queryByRole("menuitem", { name: /^Close/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    release();
    await waitFor(() => expect(session(id).textContent).toContain("you"), READ);
    await waitFor(() => expect(session(id).querySelector("[data-answering]")).toBeNull(), READ);
    expect(within(await menu()).queryByRole("menuitem", { name: /^Close/ })).toBeNull();
  });

  it("one you aren't looking at says it waits on you, as its teammate does, and opening it notifies nothing again", SLOW, async () => {
    const sent: string[] = [];
    vi.stubGlobal("Notification", Object.assign(function (_title: string, { body }: { body: string }) { sent.push(body); }, { permission: "granted", requestPermission: async () => "granted" }));
    const server = scriptedServer({ speed: 0.02 });
    const waits = server.startSession(WRITER, "Release notes");
    const quiet = server.startSession(WRITER, "Changelog");
    await open(server);
    await act(async () => fireEvent.click(within(workers()).getByRole("switch", { name: "Notify me when tasks finish" })));
    await waitFor(() => expect(session(quiet)).toBeTruthy(), READ);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await act(async () => server.send(waits, "Publish the draft"));
      await waitFor(() => expect(within(session(waits)).queryByText("you")).toBeTruthy(), READ);
      expect(entry("Writer").querySelector("[data-needs-you]")).toBeTruthy();
      expect(within(session(quiet)).queryByText("you")).toBeNull();
      expect(within(session(server.conversationOf(WRITER))).queryByText("you")).toBeNull();
      expect(entry("Researcher").querySelector("[data-needs-you]")).toBeNull();
      await waitFor(() => expect(document.title).toBe("(1) Workstation"), READ);
      expect(sent).toEqual(["Writer needs your OK: Publish the draft to the team page?"]);

      // On screen its own feed says the same wait: known already, it is no news.
      fireEvent.click(session(waits));
      const card = await screen.findByRole("region", { name: "Writer asks" }, READ);
      expect(sent).toHaveLength(1);
      await act(async () => fireEvent.click(within(card).getByRole("button", { name: "Approve" })));
      await waitFor(() => expect(entry("Writer").querySelector("[data-needs-you]")).toBeNull(), READ);
      await waitFor(() => expect(within(session(waits)).queryByText("you")).toBeNull(), READ);
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it("several of one teammate's are pinned, each opening its own, and stay after a reload; a closed one is off the rail until it is written in", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    const prices = server.startSession(RESEARCHER, "Rival pricing");
    const brief = server.startSession(RESEARCHER, "Launch brief");
    await open(server);
    const rail = () => screen.getByRole("navigation", { name: "Rail" });
    const pins = () => [...rail().querySelectorAll("[data-rail-pin]")].map((pin) => pin.getAttribute("data-rail-pin"));
    const pin = (name: string) => rail().querySelector<HTMLElement>(`[data-rail-pin="${name}"]`)!;
    const on = () => [...rail().querySelectorAll('[data-rail-pin][aria-current="true"]')].map((each) => each.getAttribute("data-rail-pin"));
    // One from the list, the open one from its header, and the teammate from its main session.
    fireEvent.click(await within(workers()).findByRole("button", { name: "Pin Rival pricing to the rail" }, READ));
    fireEvent.click(session(brief));
    await boxFor(brief);
    fireEvent.click(screen.getByRole("button", { name: "Pin this session to the rail" }));
    fireEvent.click(session(server.conversationOf(RESEARCHER)));
    await boxFor(server.conversationOf(RESEARCHER));
    fireEvent.click(screen.getByRole("button", { name: "Pin to the rail" }));
    const all = ["Lead", "Rival pricing, Researcher", "Launch brief, Researcher", "Researcher"];
    expect(pins()).toEqual(all);

    cleanup();
    // The list that was open opens again.
    render(<ScriptedProvider server={server}><App /></ScriptedProvider>);
    await waitFor(() => expect(pins()).toEqual(all), READ);
    fireEvent.click(pin("Rival pricing, Researcher"));
    await boxFor(prices);
    expect(on()).toEqual(["Rival pricing, Researcher"]);
    fireEvent.click(pin("Launch brief, Researcher"));
    await boxFor(brief);
    expect(on()).toEqual(["Launch brief, Researcher"]);
    // The teammate's own pin leaves a session that has one.
    fireEvent.click(pin("Researcher"));
    await boxFor(server.conversationOf(RESEARCHER));
    expect(on()).toEqual(["Researcher"]);

    fireEvent.click(pin("Launch brief, Researcher"));
    await boxFor(brief);
    fireEvent.click(await within(await menu()).findByRole("menuitem", { name: /^Close/ }));
    await waitFor(() => expect(pins()).toEqual(["Lead", "Rival pricing, Researcher", "Researcher"]), READ);
    fireEvent.click(within(workers()).getByRole("button", { name: "Closed (1)" }));
    fireEvent.click(session(brief));
    await boxFor(brief);
    await send("One more thing");
    await waitFor(() => expect(pins()).toEqual(all), READ);
    fireEvent.click(within(workers()).getByRole("button", { name: "Unpin Rival pricing from the rail" }));
    expect(pins()).toEqual(["Lead", "Launch brief, Researcher", "Researcher"]);
  });

  it("a pinned one says on the rail that it waits on you, and the others of its teammate don't", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    server.startSession(WRITER, "Release notes");
    await open(server);
    const id = await start("Writer");
    await send("Publish the draft", "Writer");
    fireEvent.click(await within(workers()).findByRole("button", { name: "Pin Release notes to the rail" }, READ));
    fireEvent.click(await within(workers()).findByRole("button", { name: "Pin Publish the draft to the rail" }, READ));
    await waitFor(() => expect(session(id).textContent).toContain("you"), READ);
    const waits = (name: string) => screen.getByRole("navigation", { name: "Rail" }).querySelector(`[data-rail-pin="${name}, Writer"] [data-needs-you]`) !== null;
    expect([waits("Publish the draft"), waits("Release notes")]).toEqual([true, false]);
  });

  it("the address names the open one, so a reload and Back return to it", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    const brief = server.startSession(RESEARCHER, "Launch brief");
    await open(server, { at: `/?worker=${RESEARCHER}&session=${brief}` });
    await boxFor(brief);
    fireEvent.click(await waitFor(() => session(server.conversationOf(RESEARCHER)), READ));
    await boxFor(server.conversationOf(RESEARCHER));
    // Main is what a teammate's address means, so links written before still open it.
    await waitFor(() => expect(window.location.search).toBe(`?worker=${RESEARCHER}`), READ);
    act(() => window.history.back());
    await waitFor(() => expect(window.location.search).toContain(`session=${encodeURIComponent(brief)}`), READ);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await boxFor(brief);
  });

  it("Back to a session of a teammate who has left opens one who is still here", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    const { id: scout } = await server.hire({ name: "scout", role: "Finds facts.", instructions: "Find facts." });
    const brief = server.startSession(scout, "Launch brief");
    await open(server, { at: `/?worker=${scout}&session=${brief}` });
    await boxFor(brief);
    await waitFor(() => expect(session(brief)).toBeTruthy(), READ);
    fireEvent.click(entry("Researcher"));
    await boxFor(server.conversationOf(RESEARCHER));
    await act(async () => server.fire(scout));
    await waitFor(() => expect(entry("scout")).toBeNull(), READ);
    act(() => window.history.back());
    await waitFor(() => expect(window.location.search).toContain(`session=${encodeURIComponent(brief)}`), READ);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await boxFor(server.conversationOf(LEAD));
  });

  it("a task's link opens the session that filed it, closed or not, whoever's it is", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    const brief = server.startSession(RESEARCHER, "Launch brief");
    await server.client.sessions.updateMetadata(brief, { metadata: { workforceClosed: true } });
    const task = codingTask({ id: "t1", title: "Read the survey", assignee: WRITER, status: "running", asks: [hold("question", "Which year?", { taskId: "t1" })] });
    const { client } = stubServer({ board: { [brief]: [task] } });
    // The link says another teammate: whose session it is decides.
    await open(server, { at: `/?worker=${WRITER}&session=${brief}&task=t1`, provider: (app) => <TestProvider server={server} client={client}>{app}</TestProvider> });
    await boxFor(brief);
    expect(await screen.findByRole("dialog", { name: "Asked Writer to read the survey" }, POPUP_READ)).toBeTruthy();
    // Closed, but it waits on you: back in the list, marked.
    await waitFor(() => expect(within(session(brief)).queryByText("you")).toBeTruthy(), READ);
    expect(names("Researcher")).toEqual(["Main", "Launch brief"]);
  });

  it("a direct report has no list, no way to start one and no menu, until it has another session: then its menu alone", SLOW, async () => {
    const server = scriptedServer({ speed: 0.02 });
    await open(server);
    fireEvent.click(entry("Lead"));
    await screen.findByLabelText("Message Lead", undefined, READ);
    expect(screen.queryByRole("button", { name: /^Session: / })).toBeNull();
    expect(within(workers()).queryByRole("button", { name: "New session with Lead", hidden: true })).toBeNull();
    const started = server.startSession(LEAD, "About the date");
    const options = await menu();
    expect(within(options).queryByRole("menuitem", { name: "New session" })).toBeNull();
    expect(document.querySelector('[data-sessions-of="Lead"]')).toBeNull();
    fireEvent.click(within(options).getByRole("menuitemradio", { name: "About the date" }));
    await boxFor(started);
  });
});
