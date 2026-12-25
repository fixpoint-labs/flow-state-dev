// @vitest-environment happy-dom
/**
 * Catch me up: back after a while, with two or more teammates holding lines you haven't seen,
 * one click asks the lead what they did, instead of opening each in turn. The question names those
 * teammates and says to read their conversations, which wakes none of them. With one teammate
 * behind, opening it is quicker, so there is no button; nor without a lead to ask.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import type { TeammateAttention } from "../src/lib/attention";
import { behindOf, catchUpText, leadOf } from "../src/lib/catch-up";
import { rosterEntry, scriptedServer, ScriptedProvider } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const attention = (unread: number): TeammateAttention => ({ asks: unread > 0, unread, loaded: true, alerts: [] });

describe("who you are behind on", () => {
  const lead = rosterEntry({ id: "t.lead", name: "Lead" });
  const scout = rosterEntry({ id: "t.scout", name: "Scout" });
  const scribe = rosterEntry({ id: "t.scribe", name: "Scribe" });

  it("is every teammate but the lead with unread lines, in the list's order", () => {
    expect(behindOf([lead, scout, scribe], { "t.lead": attention(4), "t.scout": attention(0), "t.scribe": attention(2) }, "t.lead").map((b) => b.worker.id)).toEqual(["t.scribe"]);
    expect(behindOf([lead, scout, scribe], { "t.scout": attention(1), "t.scribe": attention(3) }, "t.lead").map((b) => b.worker.id)).toEqual(["t.scout", "t.scribe"]);
  });

  it("is asked of the worker that delegates to all, and of none when no worker does", () => {
    const context = (delegates: Record<string, "all" | string[]>) => ({ folder: "/x", folderProblem: null, coding: { on: true as const }, githubProblem: null, model: "m", models: [], setup: null, checks: [], delegates, plugins: {} });
    expect(leadOf(context({ "t.lead": "all" }))).toBe("t.lead");
    expect(leadOf(context({ "t.lead": ["t.scout"] }))).toBeUndefined();
    expect(leadOf(undefined)).toBeUndefined();
  });

  it("is named in the question with how much is new, since what you've seen is kept in the browser and the lead can't read it", () => {
    expect(catchUpText([{ worker: scout, unread: 1 }, { worker: scribe, unread: 3 }])).toBe(
      "Catch me up: what have Scout (1 new update) and Scribe (3 new updates) done since I last looked? Read their conversations rather than messaging them. Only their newest updates are new to me, so cover those and skip what came before. Give me a few lines on each.",
    );
  });
});

describe("the Catch me up button", () => {
  /** The app, with `seen` lines of each named teammate's conversation already seen, so the rest are unread. */
  async function open(seen: Record<string, number>) {
    window.localStorage.setItem("teammates.seen", JSON.stringify(seen));
    const lab = scriptedServer({ speed: 0.05 });
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead");
    return lab;
  }

  it("asks the lead about every teammate you are behind on, in the lead's conversation", async () => {
    const lab = await open({ "teammates.researcher": 0, "teammates.writer": 0 });
    const button = await screen.findByRole("button", { name: "Catch me up" });
    await act(async () => fireEvent.click(button));
    const lead = lab.roster().find((w) => w.name === "Lead")!;
    await waitFor(() => expect(lab.sends.map(({ sessionId, text }) => ({ sessionId, text }))).toEqual([{ sessionId: `conversation:${lead.id}`, text: expect.stringMatching(/what have Researcher \(\d+ new updates?\) and Writer \(\d+ new updates?\) done/) as unknown as string }]));
    expect(screen.getByLabelText("Message Lead")).toBeTruthy();
  });

  it("sends one question for a double-click, since each send starts an answer you pay for", async () => {
    const lab = await open({ "teammates.researcher": 0, "teammates.writer": 0 });
    const button = await screen.findByRole("button", { name: "Catch me up" });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await waitFor(() => expect(lab.sends).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lab.sends).toHaveLength(1);
  });

  it("isn't offered while only one teammate has unread lines", async () => {
    await open({ "teammates.researcher": 0 });
    // The row's count shows first: the button would have by then.
    await waitFor(() => expect(document.querySelector('[data-worker="Researcher"]')?.textContent).toMatch(/\d/));
    expect(screen.queryByRole("button", { name: "Catch me up" })).toBeNull();
  });
});
