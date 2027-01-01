// @vitest-environment happy-dom
/**
 * The sidebar's compact tasks, chosen in Settings: a card keeps its title, time and pull request, and one icon says
 * what type of work its run is doing. Its words, model and tokens are off the card, and shown when it is pointed at
 * or focused, so choosing the small card loses nothing.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { progressNoteOf } from "@flow-state-dev/orchestration/internal";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { setSidebarLook } from "../src/lib/sidebar-look";
import { workTypeOf } from "../src/lib/work-type";
import { rosterEntry } from "./scripted-server";
import { codingTask, lookById, standInFollower, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  act(() => setSidebarLook({ tasks: "full" }));
  cleanup();
});

const now = Date.now();
const running = (id: string, statusNote: string, extra: Partial<CodingBoardTask> = {}): CodingBoardTask =>
  codingTask({
    id,
    title: `Task ${id}`,
    assignee: "coder",
    harness: "claude-code",
    status: "in_progress",
    attempts: 1,
    updatedAt: now - 5_000,
    run: { sessionId: `run:${id}`, requestId: "q1", attempt: 1, startedAt: now - 60_000 },
    leaseUntil: now + 100_000,
    statusNote,
    spend: { inputTokens: 700_000, outputTokens: 73_300, costUsd: null, unreported: false, model: "claude-sonnet-5-5" } as never,
    ...extra,
  });

function panel(task: CodingBoardTask) {
  const { client } = stubServer({ board: { s1: [task] } });
  const { Follower } = standInFollower("s1", { lines: [], running: false, stopping: false, backgroundRunning: 0 });
  render(
    <TestProvider client={client}>
      <Follower />
      <TeammatePanel worker={rosterEntry({ id: "lead", name: "Lead", description: "Runs the team" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => true} onOpen={() => {}} />
    </TestProvider>,
  );
}

const card = (task: CodingBoardTask) => {
  panel(task);
  return screen.findByRole("button", { name: new RegExp(`^Coding task: ${task.title}`) });
};

describe("a compact task", () => {
  it("swaps its words, model and tokens for one icon, the moment it is chosen", async () => {
    const a = await card(running("a", "Running pnpm test"));
    expect(a.textContent).toContain("Running pnpm test");
    expect(a.textContent).toContain("773.3k");
    expect(a.querySelector("[data-work]")).toBeNull();

    act(() => setSidebarLook({ tasks: "compact" }));
    const compact = screen.getByRole("button", { name: /^Coding task: Task a/ });
    expect(compact.textContent).not.toContain("Running pnpm test");
    expect(compact.textContent).not.toContain("773.3k");
    expect(compact.querySelector("[data-work]")?.getAttribute("data-work")).toBe("command");
    expect(compact.querySelector("[data-elapsed]")).not.toBeNull();
  });

  it("shows what it left out when focused, as when pointed at", async () => {
    setSidebarLook({ tasks: "compact" });
    fireEvent.focus(await card(running("a", "Running pnpm test")));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Running pnpm test");
    expect(tip.textContent).toContain("773.3k");
  });

  it("keeps the link to its open pull request", async () => {
    setSidebarLook({ tasks: "compact" });
    await card(running("a", "Thinking…", { recordedPullRequests: [{ number: 7243, url: "https://github.com/o/r/pull/7243", title: "Stop the cleanup", repository: "o/r", state: "open" }] } as never));
    expect(screen.getByRole("link", { name: "Pull request #7243" })).toBeTruthy();
  });

  it("says why a failed one failed when focused", async () => {
    setSidebarLook({ tasks: "compact" });
    panel(codingTask({ id: "f", title: "Task f", assignee: "coder", status: "failed", error: "The checks failed", completedAt: now - 60_000 } as never));
    fireEvent.click(await screen.findByRole("button", { name: /^Failed/ }));
    const failed = await screen.findByRole("button", { name: /Task f/ });
    expect(failed.textContent).not.toContain("The checks failed");
    expect(failed.querySelector("[data-work=failed]")).not.toBeNull();
    fireEvent.focus(failed);
    expect((await screen.findByRole("tooltip")).textContent).toContain("The checks failed");
  });
});

describe("the type of work a note says", () => {
  // Through the writer of the notes, so a reworded note fails here rather than silently losing its icon.
  const tool = (name: string, args: object) => progressNoteOf({ kind: "tool", name, arguments: JSON.stringify(args) } as never)!;
  it.each([
    ["thinking", progressNoteOf({ kind: "thinking" } as never)!],
    ["command", tool("Bash", { command: "pnpm test" })],
    ["edit", tool("Edit", { file_path: "src/a.ts" })],
    ["read", tool("Read", { file_path: "src/a.ts" })],
    ["search", tool("Grep", { pattern: "foo" })],
    ["fetch", tool("WebFetch", { url: "https://example.com" })],
    ["plan", tool("TodoWrite", {})],
    ["tool", tool("mcp__linear__save_issue", {})],
    ["check", "Checking the work…"],
    ["start", "Preparing worktree…"],
    ["start", "Starting…"],
    ["message", progressNoteOf({ kind: "message", text: "I'll start with the review comments." } as never)!],
  ])("%s: %s", (type, note) => {
    expect(workTypeOf(note)).toBe(type);
  });
});
