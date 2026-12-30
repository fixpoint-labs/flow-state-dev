// @vitest-environment happy-dom
/**
 * A flow draws its own main content: a plugin's screen for the teammates on one worker flow stands
 * in a tab over their conversation, and can be what they open on. The conversation stays one tab
 * away, or inside the screen, and anything that hands it words brings it forward. The fills are
 * stood in (`ui-fills.ts`); the real build and page are the goal check's
 * (`goals/app-kit/a-flow-draws-its-main-content`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import type { WorkstationContentTabProps, WorkstationReplyButtonProps } from "../src/components/fill-props";
import { scriptedServer } from "./scripted-server";
import { codingTask, POPUP_READ, stubServer, TestProvider } from "./stub-server";
import { setUiFills, type TestFill } from "./ui-fills";

const LEAD = "teammates.chief-of-staff";
const WRITER = "teammates.writer";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const Board = ({ workerId, item, openTeammate }: WorkstationContentTabProps) => (
  <>
    <p>{workerId} on {item ?? "every ticket"}</p>
    <button onClick={() => openTeammate(workerId, { tab: "board", item: "t-7" })}>Ticket 7</button>
  </>
);
const board = (fields: TestFill["fields"], component: TestFill["component"] = Board): TestFill => ({ slot: "contentTabs", key: "board", title: "Board", ...(fields === undefined ? {} : { fields }), component });
const WRITERS = board({ worker: WRITER, first: true });

function renderApp() {
  const { client } = stubServer({ board: { [`conversation:${LEAD}`]: [codingTask({ id: "t1", assignee: "teammates.coder", harness: "codex", title: "Plan it", status: "done", completedAt: 60_000, run: { sessionId: "run-1", requestId: "q1", attempt: 1, startedAt: 48_000 }, detail: { answer: "Planned.", answerCut: false } })] } });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={client}>
      <App />
    </TestProvider>,
  );
}
const pickTeammate = async (name: string) => fireEvent.click(await within(await screen.findByRole("navigation", { name: "Workers" })).findByRole("button", { name: new RegExp(`^${name}`), hidden: true }));
const pickTab = async (name: string) => fireEvent.click(await screen.findByRole("tab", { name }));
const contentTabs = (name: string) => screen.queryByRole("tablist", { name: `${name}'s screens` });
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));

describe("a screen for a teammate's flow", () => {
  it("is what its teammate opens on, and no one else's: they have no tabs at all", async () => {
    setUiFills([WRITERS]);
    renderApp();
    expect(await screen.findByLabelText("Message Lead")).toBeTruthy();
    expect(contentTabs("Lead")).toBeNull();
    await pickTeammate("Writer");
    expect(await screen.findByText(`${WRITER} on every ticket`)).toBeTruthy();
    expect(screen.queryByLabelText("Message Writer")).toBeNull();
    expect(within(contentTabs("Writer")!).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Board", "Conversation"]);
    await waitFor(() => expect(address()).toEqual({ worker: WRITER, tab: "board" }));
    await pickTab("Conversation");
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    await waitFor(() => expect(address()).toEqual({ worker: WRITER, tab: "conversation" }));
  });

  it("is told apart by the flow a teammate runs on: one for another flow shows on no agent", async () => {
    setUiFills([{ ...board({ flow: "agent" }), key: "agents", title: "For agents" }, { ...board({ flow: "triage", first: true }), key: "triage", title: "For triage" }]);
    renderApp();
    await screen.findByLabelText("Message Lead");
    // Without `first`, the tab stands after the conversation, which stays what opens.
    expect((await within(await screen.findByRole("tablist", { name: "Lead's screens" })).findAllByRole("tab")).map((tab) => tab.textContent)).toEqual(["Conversation", "For agents"]);
    expect(address()).toEqual({ worker: LEAD });
  });

  it("can't put itself before everyone's conversation: `first` needs a flow or a worker", async () => {
    setUiFills([board({ first: true })]);
    renderApp();
    expect(await screen.findByRole("tab", { name: "Board" })).toBeTruthy();
    expect(screen.getByLabelText("Message Lead")).toBeTruthy();
  });

  it("opens on the item its address names, comes back to it from the conversation, and Back leaves it", async () => {
    window.history.replaceState(null, "", `/?worker=${WRITER}&tab=board&item=t-3`);
    setUiFills([WRITERS]);
    renderApp();
    expect(await screen.findByText(`${WRITER} on t-3`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ticket 7" }));
    expect(await screen.findByText(`${WRITER} on t-7`)).toBeTruthy();
    await waitFor(() => expect(address()).toEqual({ worker: WRITER, tab: "board", item: "t-7" }));
    await pickTab("Conversation");
    await screen.findByLabelText("Message Writer");
    await pickTab("Board");
    expect(await screen.findByText(`${WRITER} on t-7`)).toBeTruthy();
    // The open tab, picked again, goes back to where the screen starts.
    await pickTab("Board");
    expect(await screen.findByText(`${WRITER} on every ticket`)).toBeTruthy();
    act(() => {
      window.history.replaceState(null, "", `/?worker=${WRITER}&tab=board&item=t-3`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText(`${WRITER} on t-3`)).toBeTruthy();
  });

  it("opens an item that takes the list's place at its top, and brings the list back where it was", async () => {
    const list = ({ workerId, item, openTeammate }: WorkstationContentTabProps) =>
      item === undefined ? <button onClick={() => openTeammate(workerId, { tab: "board", item: "t-7" })}>Ticket 7</button> : <p>Reading {item}</p>;
    setUiFills([board({ worker: WRITER, first: true }, list)]);
    renderApp();
    await pickTeammate("Writer");
    const ticket = await screen.findByRole("button", { name: "Ticket 7" });
    const box = screen.getByRole("region", { name: "Board" });
    box.scrollTop = 900;
    fireEvent.scroll(box);
    fireEvent.click(ticket);
    await screen.findByText("Reading t-7");
    expect(box.scrollTop).toBe(0);
    await pickTab("Board");
    await screen.findByRole("button", { name: "Ticket 7" });
    expect(box.scrollTop).toBe(900);
  });

  it("draws the teammate's own conversation inside itself, composer and all, once", async () => {
    setUiFills([board({ worker: WRITER, first: true }, ({ Conversation }: WorkstationContentTabProps) => <><p>Tickets</p><Conversation /></>)]);
    renderApp();
    await pickTeammate("Writer");
    expect(await screen.findByText("Tickets")).toBeTruthy();
    expect(await screen.findAllByLabelText("Message Writer")).toHaveLength(1);
  });

  it("opens from another teammate's reply, on the reply's own item", async () => {
    setUiFills([
      WRITERS,
      { slot: "replyButtons", key: "file", component: ({ openTeammate, ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => openTeammate(WRITER, { tab: "board", item: "from-lead" })}>On the board</ReplyButton> },
    ]);
    renderApp();
    fireEvent.click((await screen.findAllByRole("button", { name: "On the board" }))[0]!);
    expect(await screen.findByText(`${WRITER} on from-lead`)).toBeTruthy();
  });

  // An approval arrives in the conversation, so a screen in front of it must not hide that one waits.
  it("leaves a dot on the conversation's tab while it waits on you out of sight, and none while it shows", async () => {
    setUiFills([board({ worker: WRITER })]);
    renderApp();
    await pickTeammate("Writer");
    const box = await screen.findByLabelText("Message Writer");
    fireEvent.change(box, { target: { value: "Publish the draft." } });
    fireEvent.keyDown(box, { key: "Enter" });
    // The scripted turn runs on the clock, so a busy machine takes a while to reach its question.
    await screen.findByText("Publish the draft to the team page?", {}, { timeout: 10_000 });
    const dot = () => within(contentTabs("Writer")!).getByRole("tab", { name: /^Conversation/ }).querySelector("[data-needs-you]");
    expect(dot()).toBeNull();
    await pickTab("Board");
    await waitFor(() => expect(dot()).toBeTruthy());
  });

  it("gives way to the conversation when a task's follow-up hands it words", async () => {
    window.history.replaceState(null, "", `/?worker=${LEAD}&tab=board&session=conversation:${LEAD}&task=t1`);
    setUiFills([board({ worker: LEAD, first: true })]);
    renderApp();
    const popup = await screen.findByRole("dialog", {}, POPUP_READ);
    fireEvent.click(await within(popup).findByRole("button", { name: "Ask Lead to follow up" }));
    await waitFor(() => expect((screen.getByLabelText("Message Lead") as HTMLTextAreaElement).value).toContain("Plan it"));
    expect(screen.getByRole("tab", { name: "Conversation" }).getAttribute("aria-selected")).toBe("true");
  });

  it("falls back to the conversation when its plugin is gone, whatever the address says", async () => {
    window.history.replaceState(null, "", `/?worker=${WRITER}&tab=board`);
    setUiFills([]);
    renderApp();
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    await waitFor(() => expect(address()).toEqual({ worker: WRITER }));
  });

  it("refuses a screen keyed as the conversation itself", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setUiFills([{ ...WRITERS, key: "conversation" }]);
    renderApp();
    await pickTeammate("Writer");
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining(`a plugin's content tab is keyed "conversation"`));
    warned.mockRestore();
  });
});
