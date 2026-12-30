/** The `task-monitor` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import * as workforceBrowser from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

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
});
