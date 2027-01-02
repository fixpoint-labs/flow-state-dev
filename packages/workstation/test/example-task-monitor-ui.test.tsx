/** The `task-monitor` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import * as workforceBrowser from "@flow-state-dev/workforce/browser";
import type { State } from "../../../plugins/task-monitor/ui/rules";
import { callTool, closePlugins, loadAlone, loadScreen, onPage, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "task-monitor";
const { createWorkforceClient } = workforceBrowser;
const CHIEF = "teammates.chief-of-staff";
beforeAll(() => provideHostLibraries({ "@flow-state-dev/workforce/browser": workforceBrowser }));
afterEach(async () => {
  cleanup();
  await closePlugins();
});

/** The teammates play their part. The investigator points at the first two lines of whatever it is given. */
function model(): ModelResolver {
  const inner = (scriptedModel([callTool("createTask", { title: "Weigh a changelog", goal: "Look into it", assignee: "teammates.writer" }), say("I'd keep one. I started a task."), say("A view."), say("I'd keep one. Done.")]).resolver as unknown as () => GeneratorModel)();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    if (!JSON.stringify(options.messages).includes("You find out why something went wrong")) return inner.generateStep!(options);
    return say(JSON.stringify({ summary: "It filed research for an opinion.", steps: [{ line: "E1", says: "An opinion.", wrong: false }, { line: "E2", says: "A task.", wrong: true }], cause: "instructions", why: "They say so.", sure: "high", rule: "Answer opinions yourself.", change: "" }));
  };
  const one: GeneratorModel = { modelId: "scripted/example-plugin", generate: step, generateStep: step };
  return Object.assign(() => one, { resolveId: (id: string) => id }) as ModelResolver;
}
const links = () => ({ openPage: vi.fn(), openSheet: vi.fn(), openTeammate: vi.fn(), openTask: vi.fn() });
const show = (app: OpenedPlugin, Part: React.ComponentType<Record<string, unknown>>, props: Record<string, unknown> = {}) =>
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Part {...links()} {...props} />
    </FlowProvider>,
  );
async function converse(app: OpenedPlugin) {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker: CHIEF });
  const { requestId } = await workforce.send(session.id, "What do you think of a changelog?");
  await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
  return session.id;
}
const slow = { timeout: 8_000 };

describe("task-monitor screens", () => {
  it("starts empty, shows a labelled sample, and removes it in one press", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
    show(app, Page);
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    expect(await screen.findByText("Sample.")).toBeTruthy();
    expect(await screen.findByText("Where it went wrong")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(await screen.findByRole("button", { name: "Check the last 30 days" })).toBeTruthy();
  });

  it("reads past conversations, finds out why a task was filed, and saves the rule for the teammate until it is removed", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: model() }), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
    await converse(app);
    show(app, Page);
    const first = screen.queryByRole("button", { name: "Check the last 30 days" }) ?? (await screen.findByRole("button", { name: /Check the last 30 days|Report a problem/ }, slow));
    if (/Check/.test(first.textContent ?? "")) fireEvent.click(first);
    const task = (await screen.findAllByText("Weigh a changelog", {}, slow)).at(-1)!.closest("li")!;
    expect(within(task).getByText(/What do you think of a changelog\?/)).toBeTruthy();
    fireEvent.click(within(task).getByRole("button", { name: "Find out why" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add rule" }, slow));
    const rules = async () => (await createWorkforceClient(app.client()).standingRules(CHIEF, { op: "read" })).rules.map((rule) => rule.text);
    await waitFor(async () => expect(await rules()).toEqual(["Answer opinions yourself."]), slow);
    expect(await screen.findByText("Rules you added, and whether they help", {}, slow)).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Remove rule" }, slow))[0]!);
    await waitFor(async () => expect(await rules()).toEqual([]), slow);
  }, 30_000);

  it("looks into the very reply its button is under, from a sheet over the conversation", async () => {
    const [app, Sheet, Under] = await Promise.all([openPlugin(SLUG, { model: model() }), loadScreen<Record<string, unknown>>(SLUG, "report-sheet.tsx"), loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx")]);
    const sessionId = await converse(app);
    const state = await app.client().sessions.state(sessionId, { includeItems: true, itemTypes: ["message"] });
    const reply = (state.items as { id: string; role?: string }[]).find((item) => item.role === "assistant")!;
    const openSheet = vi.fn();
    const under = show(app, Under, { workerId: CHIEF, sessionId, replyId: reply.id, openSheet, ReplyButton: (props: object) => <button {...props} /> });
    fireEvent.click(screen.getByRole("button", { name: "Look into this" }));
    const [key, item] = openSheet.mock.calls[0]!;
    expect(key).toBe("task-monitor/report");
    under.unmount();
    show(app, Sheet, { item });
    expect(await screen.findByText(/I'd keep one\. I started a task\./, {}, slow)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "It wasn’t needed" }));
    fireEvent.click(screen.getByRole("button", { name: "Find out what went wrong" }));
    expect(await screen.findByText("It filed research for an opinion.", {}, slow)).toBeTruthy();
    expect(screen.getByRole("button", { name: "See it in Task Monitor" })).toBeTruthy();
  }, 30_000);

  describe("what the analyst wrote down", () => {
    /** One recommendation of the analyst's, about a conversation that was read. */
    async function found(app: OpenedPlugin, over: object = {}) {
      const steps = [
        callTool("writeRecommendation", { session: "talk", id: "", area: "unneeded", summary: "It filed research for an opinion.", steps: [{ line: "E1", says: "An opinion.", wrong: true }], cause: "app", why: "Nothing stops it.", sure: "high", rule: "", change: "Ask before filing.", files: ["package.json"], ...over }),
        say("Written down."),
      ];
      play.push(...steps);
      await app.client().flow(SLUG).send("record", { seen: [{ sessionId: "talk", upTo: 1, signals: [], filed: [], worker: CHIEF, title: "A changelog", lines: [{ id: "a", at: 1, who: "You", text: "What do you think?" }] }], done: false }, { sessionId: "x-1" }).then((sent) => sent.result());
      const workforce = createWorkforceClient(app.client());
      const session = await workforce.ensureWorkerSession({ worker: ANALYST });
      const { requestId } = await workforce.send(session.id, "What went wrong?");
      await app.client().flow(session.flowKind).request(requestId).result();
      return { id: (await state(app)).cases[0]!.id, sessionId: session.id };
    }
    const ANALYST = "task-monitor.analyst";
    const play: ReturnType<typeof say>[] = [];
    afterEach(() => void play.splice(0));

    it.each([["the card", "case-card.tsx", (id: string) => ({ item: { value: { id } } })], ["the sheet", "case-sheet.tsx", (id: string) => ({ item: id })]])("doesn't call a finding deleted on %s before the list was read again", async (_what, file, props) => {
      const [app, Part] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(play).resolver }), loadAlone<Record<string, unknown>>(SLUG, file)]);
      const { id } = await found(app);
      let hold: Promise<void> | undefined;
      const fetcher: typeof app.fetcher = async (...args) => {
        await hold;
        return app.fetcher(...args);
      };
      // One page throughout, so the second screen starts from what the first one read.
      const OnPage = await onPage(({ one }: { one: string }) => <Part key={one} {...links()} {...props(one)} />);
      const at = (one: string) => (
        <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
          <OnPage one={one} />
        </FlowProvider>
      );
      const view = render(at(id));
      await screen.findByText("It filed research for an opinion.", {}, slow);
      let release = () => {};
      hold = new Promise((resolve) => (release = resolve));
      view.rerender(at("look-newer"));
      expect(screen.queryByText(/deleted/)).toBeNull();
      expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
      release();
      expect(await screen.findByText(/deleted/, {}, slow)).toBeTruthy();
    }, 30_000);
    const state = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as State;
    /** The same host, with a connector installed that has these tools, and `teammates.writer` for its teammate. */
    const connected = (app: OpenedPlugin, tools: object[], ...statuses: string[]): OpenedPlugin => ({
      ...app,
      fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        const answer = url.includes("plugin-adds") ? { teammates: [{ kind: "connector", key: "tracker", title: "Tracker" }] } : /connectors\b/.test(url) ? { title: "Tracker", status: (statuses.length > 1 ? statuses.shift() : statuses[0]) ?? "connected", problem: null, tools } : undefined;
        return answer === undefined ? app.fetcher(input, init) : Response.json({ output: answer, topics: [], keys: [] });
      }) as typeof fetch,
    });
    const MAKES = [{ name: "CreateIssue", permission: "ask" }];

    it("gives the fix to a coder on a local branch, only once it is pressed", async () => {
      const [app, Sheet] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(play).resolver }), loadScreen<Record<string, unknown>>(SLUG, "case-sheet.tsx")]);
      const { id, sessionId } = await found(app);
      const openTask = vi.fn();
      show(app, Sheet, { item: id, openTask });
      const press = await screen.findByRole("button", { name: "Make the fix" }, slow);
      expect(screen.getByText("package.json")).toBeTruthy();
      // No connector can make an issue here, so that isn't offered.
      expect(screen.queryByRole("button", { name: "Log an issue" })).toBeNull();
      expect((await state(app)).cases[0]!.handed).toEqual([]);
      fireEvent.click(press);
      fireEvent.click(await screen.findByRole("button", { name: "Open the task" }, slow));
      const [handed] = (await state(app)).cases[0]!.handed;
      expect(handed).toMatchObject({ kind: "fix", sessionId, to: expect.stringMatching(/^teammates\.(claude-code|codex|cursor)$/) });
      expect(openTask).toHaveBeenCalledWith({ sessionId, taskId: handed!.taskId });
      const items = (await app.client().sessions.state(sessionId, { includeItems: true, itemTypes: ["data"] })).items as { dataType?: string; value?: { task?: { input?: object; goal?: string } } }[];
      const task = items.find((item) => item.dataType === "task-change")!.value!.task!;
      expect(task.input).toMatchObject({ landOn: "local-branch" });
      expect(task.goal).toContain("Ask before filing.");
    }, 30_000);

    it("offers an issue where a connector can make one, and no fix where nobody read the code", async () => {
      const [app, Sheet] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(play).resolver }), loadScreen<Record<string, unknown>>(SLUG, "case-sheet.tsx")]);
      const { id } = await found(app, { files: [] });
      // Being asked is what makes a connector connect, so the first answer is never yes.
      show(connected(app, MAKES, "connecting", "connected"), Sheet, { item: id });
      fireEvent.click(await screen.findByRole("button", { name: "Log an issue" }, slow));
      await waitFor(async () => expect((await state(app)).cases[0]!.handed).toMatchObject([{ kind: "issue" }]), slow);
      expect(screen.queryByRole("button", { name: /Make the fix/ })).toBeNull();
    }, 30_000);

    it.each([["it isn't connected", MAKES, "failed"], ["it only reads", [{ name: "ListIssues", permission: "allow" }], "connected"], ["the user turned that off", [{ name: "CreateIssue", permission: "off" }], "connected"]])("offers no issue when %s", async (_why, tools, status) => {
      const [app, Sheet] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(play).resolver }), loadScreen<Record<string, unknown>>(SLUG, "case-sheet.tsx")]);
      const { id } = await found(app);
      show(connected(app, tools, status), Sheet, { item: id });
      await screen.findByRole("button", { name: "Make the fix" }, slow);
      await new Promise((done) => setTimeout(done, 300));
      expect(screen.queryByRole("button", { name: "Log an issue" })).toBeNull();
    }, 30_000);

    it("opens it in the sheet from its card in any conversation", async () => {
      const [app, Card] = await Promise.all([openPlugin(SLUG, { model: scriptedModel(play).resolver }), loadScreen<Record<string, unknown>>(SLUG, "case-card.tsx")]);
      const { id } = await found(app);
      const openSheet = vi.fn();
      show(app, Card, { item: { id: "i", dataType: "task-monitor:case", value: { id } }, openSheet });
      fireEvent.click(await screen.findByRole("button", { name: "See why, and what to do" }, slow));
      expect(openSheet).toHaveBeenCalledWith("task-monitor/case", id);
    }, 30_000);

    it("keeps the analyst's one conversation beside the page: a card opens its finding there, and a question about one says which", async () => {
      const { resolver, calls } = scriptedModel(play);
      const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
      const { id, sessionId } = await found(app);
      const openSheet = vi.fn();
      const openTeammate = vi.fn();
      show(app, Page, { openSheet, openTeammate });
      const talk = within(await screen.findByRole("region", { name: "Session Analyst" }, slow));
      // What was said before the page had it is still there.
      expect(await talk.findByText("What went wrong?", {}, slow)).toBeTruthy();
      expect(screen.queryByText("Nothing stops it.")).toBeNull();
      fireEvent.click(await talk.findByRole("button", { name: "See why, and what to do" }, slow));
      expect(await screen.findByText("Nothing stops it.", {}, slow)).toBeTruthy();
      expect(openSheet).not.toHaveBeenCalled();

      play.push(say("Because nothing told it not to."));
      fireEvent.click(screen.getByRole("button", { name: "Ask about it" }));
      expect(await talk.findByText(/About “It filed research for an opinion\.”/, {}, slow)).toBeTruthy();
      const box = talk.getByRole("combobox");
      fireEvent.change(box, { target: { value: "Does this happen often?" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(await talk.findByText("Because nothing told it not to.", {}, slow)).toBeTruthy();
      // The analyst is told which finding by its key. The user reads their own words, and no key.
      expect(calls.at(-1)!.prompt).toContain(`[task-monitor:${id}]`);
      expect(talk.getByText("Does this happen often?")).toBeTruthy();
      expect(talk.queryByText(/\[task-monitor:/)).toBeNull();
      expect(openTeammate).not.toHaveBeenCalled();
      const mine = await createWorkforceClient(app.client()).ensureWorkerSession({ worker: ANALYST });
      expect(mine.id).toBe(sessionId);
    }, 30_000);
  });

  it("keeps the analyst off the team list, where others can still hand it a task", async () => {
    const app = await openPlugin(SLUG);
    const team = await createWorkforceClient(app.client()).roster();
    expect(team.find((one) => one.id === "task-monitor.analyst")).toMatchObject({ userSession: "none" });
  });
});
