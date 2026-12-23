// @vitest-environment happy-dom
/**
 * A task's card in the panel says who does it before you read a word: a
 * coding task carries its harness's mark (Claude Code, Codex, Cursor), a
 * teammate's task the teammate's own bot, the same face it has in the sidebar.
 * A list of tasks is then told apart at a glance.
 *
 * Red state: the card before this drew no tile, so every case finds none.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { rosterEntry } from "./scripted-server";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { codingTask, lookById, standInFollower, stubServer, TestProvider } from "./stub-server";

afterEach(cleanup);

const worker = rosterEntry({ id: "lead", name: "Lead", description: "Runs the team" });
const CODER = "coder";

const running = (id: string, assignee: string, extra: Partial<CodingBoardTask> = {}): CodingBoardTask => {
  const now = Date.now();
  return codingTask({
    id,
    title: `Task ${id}`,
    assignee,
    status: "in_progress",
    attempts: 1,
    run: { sessionId: `run:${id}`, requestId: `q-${id}`, attempt: 1, startedAt: now - 60_000 },
    leaseUntil: now + 100_000,
    ...extra,
  });
};

async function panel(tasks: CodingBoardTask[]) {
  const { client } = stubServer({ board: { s1: tasks } });
  const { Follower } = standInFollower("s1", { lines: [], running: false, stopping: false, backgroundRunning: 0 });
  render(
    <TestProvider client={client}>
      <Follower />
      <TeammatePanel worker={worker} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={(id) => id === CODER} onOpen={() => {}} />
    </TestProvider>,
  );
  return screen.getByRole("complementary", { name: "Lead's panel" });
}

describe("a task card's tile", () => {
  it("is the harness's mark for a coding task, one per harness", async () => {
    const shown = await panel([running("a", CODER, { harness: "claude-code" }), running("b", CODER, { harness: "codex" }), running("c", CODER, { harness: "cursor" })]);
    for (const [id, harness] of [["a", "claude-code"], ["b", "codex"], ["c", "cursor"]] as const) {
      const card = await within(shown).findByRole("button", { name: new RegExp(`^Coding task: Task ${id}`) });
      expect(card.querySelector("[data-harness-mark]")?.getAttribute("data-harness-mark")).toBe(harness);
    }
  });

  it("leaves the harness's name to its mark: the card's text doesn't repeat it, its accessible name does", async () => {
    const shown = await panel([running("a", CODER, { harness: "claude-code" })]);
    const card = await within(shown).findByRole("button", { name: "Coding task: Task a, on Claude Code" });
    expect(card.textContent).not.toMatch(/Claude Code/);
  });

  it("slims a done card to one line: what ran it and what it spent stay on a running card, and in the sheet", async () => {
    const spend = { harness: "codex", model: "gpt-5.5-codex", inputTokens: 1200, outputTokens: 300, costUsd: null, unreported: false, live: false };
    const shown = await panel([running("r", CODER, { harness: "codex", spend }), running("d", CODER, { harness: "codex", status: "done", spend, completedAt: Date.now() })]);
    const live = await within(shown).findByRole("button", { name: /^Coding task: Task r/ });
    expect(live.textContent).toContain("GPT-5.5 Codex");
    fireEvent.click(within(shown).getByRole("button", { name: /^Done\s*\d+$/ }));
    const done = await within(shown).findByRole("button", { name: /^Coding task: Task d/ });
    expect(done.textContent).not.toContain("GPT-5.5 Codex");
    expect(done.querySelector("[data-harness-mark]")).not.toBeNull();
  });

  it("is the teammate's bot for a teammate's task, running while its task runs", async () => {
    const shown = await panel([running("t", "plugin-builder")]);
    // A teammate's card reads as what was asked of whom.
    const card = await within(shown).findByRole("button", { name: /plugin-builder/ });
    const avatar = card.querySelector("[data-task-avatar='plugin-builder'] [data-avatar]");
    expect(avatar?.getAttribute("data-face")).toBe(lookById("plugin-builder").face);
    expect(avatar?.getAttribute("data-state")).toBe("running");
  });
});
