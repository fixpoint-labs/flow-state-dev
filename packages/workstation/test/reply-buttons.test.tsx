// @vitest-environment happy-dom
/**
 * A plugin's buttons in a teammate's reply's toolbar (the `replyButtons` slot), beside Copy. Each acts on
 * the reply it is drawn on, so each is told which one that is; a button that breaks takes
 * nothing with it, as the reply and its Copy are Workstation'. The fills are stood in
 * (`ui-fills.ts`); the real build, import and page are the goal check's
 * (`goals/app-kit/a-plugin-button-under-a-reply`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider, type ItemLine } from "@flow-state-dev/react";
import { App } from "../src/components/App";
import { FillLinksProvider } from "../src/components/fill-links";
import type { WorkstationReplyButtonProps, WorkstationSheetProps } from "../src/components/fill-props";
import { InPopup } from "../src/lib/conversation-look";
import { Line, workstationRenderers, ToolCallsOf } from "../src/components/lines";
import { onCaughtError, ReplyButtonsProvider } from "../src/components/ReplyButtons";
import { call, linesOf, message } from "./lines";
import { stubServer, TestProvider } from "./stub-server";
import { scriptedServer } from "./scripted-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(() => setUiFills());

const links = { openSheet: vi.fn(), openTeammate: vi.fn(), openTask: vi.fn(), openPage: vi.fn() };
function Conversation({ lines, popup = false }: { lines: readonly ItemLine[]; popup?: boolean }) {
  const [server] = useState(() => scriptedServer({ speed: 0.05 }));
  return (
    <TestProvider server={server}>
      <FlowProvider renderers={workstationRenderers}>
        <FillLinksProvider value={links}><ReplyButtonsProvider workerId="teammates.lead" sessionId="s1">
          <InPopup.Provider value={popup}>
            <ToolCallsOf lines={lines}>
              {lines.map((line) => (
                <Line key={line.id} line={line} />
              ))}
            </ToolCallsOf>
          </InPopup.Provider>
        </ReplyButtonsProvider></FillLinksProvider>
      </FlowProvider>
    </TestProvider>
  );
}
const TWO_REPLIES = [
  message("u1", "q1", "user", "Where are we?"),
  message("a1", "q1", "assistant", "The **date** holds."),
  message("u2", "q2", "user", "And pricing?"),
  message("a2", "q2", "assistant", "Still open."),
];
const replies = () => [...document.querySelectorAll<HTMLElement>('[data-entry="assistant"]')];
const buttons = (reply: HTMLElement) => within(reply).queryAllByRole("button").map((button) => button.textContent);

/** A plugin's button that reads `label` on every reply. */
const labelled = (key: string, label: string) => ({
  slot: "replyButtons" as const,
  key,
  fields: { icon: "message" },
  component: ({ ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => undefined}>{label}</ReplyButton>,
});

describe("a plugin's buttons under a reply", () => {
  it("draws each beside Copy, told its own reply, conversation and teammate, so a click acts on that reply", async () => {
    const pressed = vi.fn();
    setUiFills([
      {
        slot: "replyButtons",
        key: "thread",
        title: "Thread",
        fields: { icon: "message" },
        component: ({ ReplyButton, ...told }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => pressed(told)}>Start thread</ReplyButton>,
      },
    ]);
    render(<Conversation lines={linesOf(TWO_REPLIES)} />);
    const starts = await screen.findAllByRole("button", { name: "Start thread" });
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy", "Start thread"]]);
    starts[0]!.click();
    starts[1]!.click();
    expect(pressed.mock.calls.map(([told]) => told)).toEqual([
      { workerId: "teammates.lead", sessionId: "s1", replyId: "a1", text: "The **date** holds.", ...links },
      { workerId: "teammates.lead", sessionId: "s1", replyId: "a2", text: "Still open.", ...links },
    ]);
  });

  it("waits until a message is written, so no button acts on half a reply", async () => {
    setUiFills([labelled("thread", "Start thread")]);
    const written = message("a1", "q1", "assistant", "The date holds.");
    const writing = message("a2", "q2", "assistant", "Still", "in_progress");
    const view = render(<Conversation lines={linesOf([written, writing], [{ id: "q2", status: "in_progress" }])} />);
    await screen.findByRole("button", { name: "Start thread" });
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy"]]);
    // Its run died and will run again: nothing is writing it now, but it isn't finished either.
    view.rerender(<Conversation lines={linesOf([written, writing], [{ id: "q2", status: "interrupted" }])} />);
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy"]]);
    // Stopped for good: what there is of it is the reply, as it is for Copy.
    view.rerender(<Conversation lines={linesOf([written, writing], [{ id: "q2", status: "aborted" }])} />);
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy", "Start thread"]]);
  });

  it("draws them wherever Copy is and nowhere else: each part of an answer split by a tool call, not your own message, nor a popup", async () => {
    setUiFills([labelled("thread", "Start thread")]);
    const split = linesOf([message("u", "q", "user", "Look it up."), message("a1", "q", "assistant", "Looking."), call("c", "q", "search"), message("a2", "q", "assistant", "Found it.")]);
    const view = render(<Conversation lines={split} />);
    await screen.findAllByRole("button", { name: "Start thread" });
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy", "Start thread"]]);
    expect(screen.getAllByRole("button", { name: "Start thread" })).toHaveLength(2);
    view.rerender(<Conversation lines={split} popup />);
    expect(replies().map(buttons)).toEqual([[], []]);
  });

  it("keeps the reply and its Copy when one doesn't load or breaks, says so on the console once, and draws the others", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUiFills([
      { slot: "replyButtons", key: "not-a-component", title: "Broken build", component: "nothing" as never },
      {
        slot: "replyButtons",
        key: "throws",
        title: "Throws",
        component: () => {
          throw new Error("no such record");
        },
      },
      labelled("thread", "Start thread"),
    ]);
    render(<Conversation lines={linesOf(TWO_REPLIES)} />, { onCaughtError });
    await screen.findAllByRole("button", { name: "Start thread" });
    await act(async () => undefined);
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread"], ["Copy", "Start thread"]]);
    expect(replies().map((reply) => reply.querySelector("p")?.textContent)).toEqual(["The date holds.", "Still open."]);
    expect(screen.queryByRole("alert")).toBeNull();
    // Another plugin's button joining, or another conversation opened, is no news about these two.
    render(<Conversation lines={linesOf(TWO_REPLIES)} />, { onCaughtError });
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Start thread" })).toHaveLength(4));
    const reports = said.mock.calls.map(([first]) => String(first));
    expect(reports).toHaveLength(2);
    expect(reports.find((line) => line.includes("Broken build"))).toMatch(/didn't load/);
    expect(reports.find((line) => line.includes("Throws"))).toMatch(/no such record/);
  });

  it("draws two plugins' buttons in install order, and only Copy with none", async () => {
    setUiFills([labelled("z-first", "Start thread"), labelled("a-second", "Log decision")]);
    const { unmount } = render(<Conversation lines={linesOf(TWO_REPLIES)} />);
    await screen.findAllByRole("button", { name: "Log decision" });
    expect(replies().map(buttons)).toEqual([["Copy", "Start thread", "Log decision"], ["Copy", "Start thread", "Log decision"]]);
    unmount();
    setUiFills();
    render(<Conversation lines={linesOf(TWO_REPLIES)} />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(replies().map(buttons)).toEqual([["Copy"], ["Copy"]]);
  });

  it("draws each as the icon its fill names, or its title's first letter, and is still found by its words", async () => {
    setUiFills([labelled("thread", "Start thread"), { ...labelled("decision", "Log decision"), title: "Decisions", fields: {} }]);
    render(<Conversation lines={linesOf(TWO_REPLIES.slice(0, 2))} />);
    const named = await screen.findByRole("button", { name: "Start thread" });
    expect(named.querySelector("[data-tab-icon]")?.getAttribute("data-tab-icon")).toBe("message");
    const unnamed = screen.getByRole("button", { name: "Log decision" });
    expect(unnamed.querySelector("[data-tab-icon]")).toBeNull();
    expect(unnamed.querySelector("[aria-hidden]")?.textContent).toBe("D");
    // An icon alone says nothing to someone who doesn't know it: its words come up when it is reached.
    fireEvent.focus(named);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Start thread");
  });

  it("opens the plugin's sheet on its reply, over the conversation it is in", async () => {
    setUiFills([
      {
        slot: "replyButtons",
        key: "thread",
        component: ({ workerId, sessionId, openSheet, ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => openSheet("threads/thread", `${workerId} in ${sessionId}`)}>Start thread</ReplyButton>,
      },
      { slot: "sheets", key: "threads/thread", title: "Thread", component: ({ item }: WorkstationSheetProps) => <p data-testid="opened-on">{item}</p> },
    ]);
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
        <App />
      </TestProvider>,
    );
    const starts = await screen.findAllByRole("button", { name: "Start thread" });
    fireEvent.click(starts[0]!);
    const sheet = await screen.findByRole("dialog", { name: "Thread" });
    expect((await within(sheet).findByTestId("opened-on")).textContent).toBe("teammates.chief-of-staff in conversation:teammates.chief-of-staff");
  });
});
