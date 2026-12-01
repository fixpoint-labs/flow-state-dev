// @vitest-environment happy-dom
/**
 * Something waiting on you is said once per place, quietly (FIX-3034): the
 * notch is the worker's own information and never yellow, the status line
 * keeps saying what the worker does and counts what waits apart (the sidebar
 * shows that count beside its *you* chip), the Tasks tab is a plain count, and
 * the *Waiting on You* title and each card under it carry a small yellow dot.
 *
 * Red on `main`: the status line carries the hold's prompt and the `needs`
 * state, and the panel has no dots and a yellow Tasks count, so every case fails.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { ConversationNotch } from "../src/components/ConversationNotch";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { lookOf } from "../src/lib/looks";
import { statusOf, type StatusInputs } from "../src/lib/status";
import { rosterEntry } from "./scripted-server";
import { codingTask, hold, POPUP_READ, stubServer, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const NOW = Date.now();
const MIN = 60_000;
/** What a review hold asks: the brief and the run's summary, far longer than a line. */
const PROMPT = "The run's work is already on pull request #5999. Nothing is left to push: accept to settle the task. Asked: Add a small UI change…";
const waiting = (id: string, startedAgo: number): CodingBoardTask =>
  codingTask({ id, assignee: "chief", title: `Task ${id}`, status: "in_progress", asks: [hold("review", PROMPT, { id: `review-${id}`, taskId: id })], startedAt: NOW - startedAgo * MIN });
const TWO_WAITING = [waiting("w1", 1), waiting("w2", 2)];

const inputs = (over: Partial<StatusInputs> = {}): StatusInputs => ({ activity: { running: false, lastActiveAt: NOW - MIN }, lines: [], talk: [], tasks: TWO_WAITING, now: NOW, ...over });
const status = (over?: Partial<StatusInputs>) => statusOf("chief", inputs(over), (id) => id, () => true);

/** A coding task a run holds right now: its lease runs an hour past the test's start. */
const RUNNING = codingTask({ id: "r1", assignee: "chief", title: "Ship the notch", status: "in_progress", leaseUntil: NOW + 60 * MIN, startedAt: NOW - MIN });

describe("the status line with two tasks waiting on you", () => {
  it("counts them apart from the line, which keeps saying what it does, never their prompt", () => {
    expect(status()).toMatchObject({ needs: 2, needsYou: true, state: "idle" });
    expect(status().text).not.toContain("pull request #5999");
    // A run working meanwhile: the line and the bot still say so (blue), and the waits are still counted.
    expect(status({ tasks: [...TWO_WAITING, RUNNING] })).toMatchObject({ text: "Running coding task: Ship the notch", state: "running", needs: 2, needsYou: true });
  });
});

describe("the notch with two tasks waiting on you", () => {
  const draw = (over?: Partial<StatusInputs>) =>
    render(
      <ConversationNotch name="Lead" look={lookOf({ id: "chief", name: "Lead" })} state={status(over).state} status={status(over)} failed={false} stale={false} description="Routes work" context={undefined} harnesses={undefined} actions={null} />,
    );
  const notch = () => screen.getByRole("banner");

  it("is never yellow and says nothing of what waits, closed or open; open, it shows the worker", () => {
    draw();
    const avatar = notch().querySelector<HTMLElement>("[data-avatar]")!;
    expect(avatar.dataset.state).not.toBe("needs");
    expect(notch().innerHTML).not.toMatch(/attention|var\(--hl\)/);
    expect(notch().textContent).not.toMatch(/needs you|waiting on you|needs your ok/i);
    expect(notch().textContent).not.toContain("pull request #5999");

    fireEvent.click(within(notch()).getByRole("button", { name: "Details for Lead" }));
    expect(notch().querySelector("[data-notch-body]")).toBeTruthy();
    expect(notch().textContent).not.toMatch(/needs you|waiting on you|needs your ok/i);
    expect(notch().textContent).not.toContain("pull request #5999");
    expect(notch().textContent).toContain("Routes work");
  });

  it("keeps showing what the worker does while something waits", () => {
    draw({ tasks: [...TWO_WAITING, RUNNING] });
    const line = notch().querySelector<HTMLElement>("[data-header-status]")!;
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe("Running coding task: Ship the notch");
    expect(notch().querySelector<HTMLElement>("[data-avatar]")!.dataset.state).toBe("running");
  });
});

describe("the task panel with two tasks waiting on you", () => {
  async function drawPanel() {
    const { client } = stubServer({ board: { s1: TWO_WAITING } });
    render(
      <TestProvider client={client}>
        <TeammatePanel worker={rosterEntry({ id: "chief", name: "Lead", description: "Routes work" })} sessionId="s1" openTask={undefined} nameOf={(id) => id} isCoding={() => false} onOpen={() => {}} />
      </TestProvider>,
    );
    return screen.findByRole("list", { name: "Waiting on You" }, POPUP_READ);
  }

  it("dots the Waiting on You title and each card under it, and leaves the Tasks tab a plain count", async () => {
    const list = await drawPanel();
    const cards = within(list).getAllByRole("button");
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      const dot = card.querySelector("[data-attention-dot]");
      expect(dot?.classList).toContain("bg-attention");
      // A dot, not a yellow fill or a label on the card.
      expect(card.className).not.toMatch(/bg-attention/);
      expect(card.textContent).not.toMatch(/waiting on you/i);
    }
    const title = screen.getByRole("button", { name: /^Waiting on You\s*2$/ });
    expect(title.querySelector("[data-attention-dot]")?.classList).toContain("bg-attention");
    // The other sections carry no dot.
    await waitFor(() => expect(document.querySelectorAll("[data-attention-dot]")).toHaveLength(3));

    const tab = screen.getByRole("tab", { name: "Tasks 2" });
    expect(tab.querySelector("[data-attention]")).toBeNull();
    expect(tab.innerHTML).not.toMatch(/bg-attention/);
  });
});
