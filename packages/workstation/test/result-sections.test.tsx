// @vitest-environment happy-dom
/**
 * A plugin's section under a task's result (the `resultSections` slot). It
 * says what the plugin knows of that task's work, so it is told which task it
 * is under. The task's button is Workstation's: a section can sit beside the
 * result, never stand in front of finishing the task, and one that breaks
 * takes only its own place. The fills are stood in (`ui-fills.ts`); the real
 * build and import are the goal check's (`goals/workstation-lab/one-task-screen`).
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FillLinksProvider } from "../src/components/fill-links";
import type { WorkstationResultSectionProps } from "../src/components/fill-props";
import { PopupView } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { scriptedServer } from "./scripted-server";
import { codingTask, stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(() => setUiFills());

const links = { openSheet: vi.fn(), openTeammate: vi.fn(), openTask: vi.fn(), openPage: vi.fn() };
const RUN = { sessionId: "run-1", requestId: "q1", attempt: 1 };

function open(task: Partial<Parameters<typeof codingTask>[0]> = {}) {
  const { client } = stubServer({ board: { s1: [codingTask({ id: "t1", assignee: "coder", status: "waiting", run: RUN, pullRequests: [7], recordedPullRequests: [{ number: 7, url: "https://github.com/acme/app/pull/7", title: "X", repository: "acme/app", host: "github.com", state: "open" }], ...task })] } });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={client}>
      <FillLinksProvider value={links}>
        <PopupView popup={{ kind: "task", sessionId: "s1", taskId: "t1" }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} onClose={() => {}} />
      </FillLinksProvider>
    </TestProvider>,
  );
  return screen.getByRole("dialog");
}
const button = (popup: HTMLElement) => popup.querySelector("[data-task-button]");

describe("a plugin's section under a task's result", () => {
  it("is drawn under its title, told its task and the ways to open Workstation's screens, above the steps", async () => {
    const told = vi.fn();
    setUiFills([{ slot: "resultSections", key: "ledger", title: "Ledger", component: (props: WorkstationResultSectionProps) => (told(props), <p>Two entries match.</p>) }]);
    const popup = open();
    const section = await within(popup).findByRole("region", { name: "Ledger" });
    await waitFor(() => expect(section.textContent).toContain("Two entries match."));
    expect(told.mock.lastCall![0]).toEqual({ sessionId: "s1", taskId: "t1", ...links });
    expect(section.closest("footer")).toBeNull();
    expect(section.compareDocumentPosition(popup.querySelector("[data-run-steps]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("that throws leaves the task's button, its place and the other sections as they were", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => {
      throw new Error("no ledger");
    };
    setUiFills([
      { slot: "resultSections", key: "broken", title: "Broken", component: Broken },
      { slot: "resultSections", key: "ledger", title: "Ledger", component: () => <p>Two entries match.</p> },
    ]);
    const popup = open();
    await within(popup).findByText("Two entries match.");
    await waitFor(() => expect(button(popup)?.textContent).toBe("View PR #7"));
    expect(popup.querySelector("[data-task-place]")).not.toBeNull();
    expect(within(popup).getByRole("region", { name: "Broken" })).toBeTruthy();
  });

  it("isn't drawn for a task that never ran: there is no result to be under", async () => {
    setUiFills([{ slot: "resultSections", key: "ledger", title: "Ledger", component: () => <p>Two entries match.</p> }]);
    const popup = open({ status: "queued", run: undefined, pullRequests: [], recordedPullRequests: [] });
    await waitFor(() => expect(button(popup)?.textContent).toBe("Send"));
    expect(within(popup).queryByRole("region", { name: "Ledger" })).toBeNull();
  });
});
