// @vitest-environment happy-dom
/**
 * What a task waits on you for is answered where you are reading: the
 * conversation. A task the teammate filed that asks you a question, or waits
 * for your review, draws a card in the conversation, at the point it asked, with
 * the whole question and a way to answer it: a reply box, or on a review the
 * popup's one-action note (Done while empty, Request changes once it has
 * words) beside Open review. The header carries no banner for it: the rail and the
 * task panel say it waits on you, and the card is where you act.
 *
 * The card reads the hold the board's task holds (the coding board view's
 * `asks`, the one Inbox reads) and answers through orchestration's Inbox
 * client, so an answer clears it everywhere: the rail, the task panel, and the
 * card itself, which keeps one line saying what you answered.
 *
 * The bot that waits on you sits still in its own colour, never on the
 * highlighter (FIX-3034): nothing on it hops, flashes or raises its arms. Only a working bot moves (its ring, its
 * antenna and eyes), unless the viewer asks for reduced motion.
 *
 * Red states produced before this was trusted: on `main` the header carries
 * "Waiting on you: …" and the conversation has no card, so every case fails at its
 * first look; answer without clearing the board's hold and the rail and panel
 * cases fail; draw the bot's alert again and the bot case fails.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider, type Posted } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const QUESTION = "Should the hire **take tasks** at once, or wait for your OK?\n\n- yes: it starts now\n- no: it waits";

/** The verdict a POST's body carries, when it carries one. */
function verdictOf(posted: Posted): Record<string, unknown> | undefined {
  const find = (value: unknown): Record<string, unknown> | undefined => {
    if (typeof value !== "object" || value === null) return undefined;
    if ("verdict" in value) return value as Record<string, unknown>;
    for (const inner of Object.values(value)) {
      const found = find(inner);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return find(posted.body);
}

/** Lead's conversation with one coding task that waits on you for `kind`, its run session holding `items`; answering clears the board's hold, as the board does. */
function leadWith(kind: "question" | "review", items: unknown[] = [], prompt?: string) {
  const set = (fields: Partial<CodingBoardTask>) => (server.board[BOARD]![0] = { ...server.board[BOARD]![0]!, ...fields });
  const server = stubServer({
    board: {
      [BOARD]: [
        codingTask({
          id: "t1",
          assignee: "teammates.cursor",
          harness: "cursor",
          title: "Let the lead hire a teammate",
          status: "in_progress",
          run: { sessionId: "run-1", requestId: "q1", attempt: 1 },
          asks: [hold(kind, prompt ?? (kind === "question" ? QUESTION : "Asked: let the lead hire a teammate\n\n2 commits on teammates/t1--hire"))],
        }),
      ],
    },
    items: { "run-1": items },
    answer: (posted) => {
      if (posted.path.endsWith("/actions/updateTask_tasks") || (posted.path === "/api/flows/coder/requests/q1/answer" && verdictOf(posted) !== undefined)) set({ asks: [] });
      return { ok: true };
    },
  });
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <App />
    </TestProvider>,
  );
  return server;
}

const conversation = () => screen.getByRole("main", { name: "Conversation" });
const card = () => screen.findByRole("region", { name: "Asks you" }, { timeout: 3000 });
const railLine = () => document.querySelector<HTMLElement>(`[data-worker] [data-status]`)?.closest("[data-worker]");
const lead = () => [...document.querySelectorAll<HTMLElement>("[data-worker]")].find((entry) => entry.querySelector("[data-status]")?.textContent?.startsWith("Needs you"));
/** The task panel lists a task under *Waiting on You*. */
const panelWaits = () => document.querySelector("aside [data-section=waiting] [data-task]") !== null;

describe("a task waiting on you is answered in the conversation", () => {
  it("draws the whole question as a card, with no header banner, and a reply clears it from the rail, the task panel and the card", async () => {
    const server = leadWith("question");
    const asked = await card();
    // The whole question, its Markdown drawn: never a truncated line.
    expect(asked.textContent).toContain("Should the hire take tasks at once, or wait for your OK?");
    expect(asked.textContent).not.toContain("**");
    expect(within(asked).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["yes: it starts now", "no: it waits"]);
    // The header has no banner for it, only what the worker does (FIX-3034); the rail and the panel still say it waits on you.
    expect(conversation().querySelector("header")?.textContent).not.toMatch(/hire take tasks|waiting on you|needs you/i);
    await waitFor(() => expect(lead()).toBeTruthy());
    await waitFor(() => expect(panelWaits()).toBe(true));

    // The reply box is the review's note: an empty box offers nothing to send.
    expect(within(asked).queryByRole("button", { name: "Send reply" })).toBeNull();
    fireEvent.change(within(asked).getByLabelText("Your reply"), { target: { value: "Wait for my OK." } });
    await act(async () => fireEvent.click(within(asked).getByRole("button", { name: "Send reply" })));
    // The answer went to the board's hold, as Inbox sends it.
    expect(server.posts.some((p) => p.path.endsWith("/actions/updateTask_tasks") && JSON.stringify(p.body).includes("Wait for my OK."))).toBe(true);
    await waitFor(() => expect(lead()).toBeUndefined());
    await waitFor(() => expect(panelWaits()).toBe(false));
    // The card keeps one line: what you answered.
    const record = within(conversation()).getByRole("region", { name: "Asks you" });
    expect(record.textContent).toContain("You answered: Wait for my OK.");
    expect(within(record).queryByRole("textbox")).toBeNull();
    expect(railLine()).toBeTruthy();
  });

  it("sends your words back on a review as Request changes, through the run's stop", async () => {
    const server = leadWith("review");
    const asked = await card();
    expect(asked.textContent).toContain("2 commits on teammates/t1--hire");
    // The box starts empty, and an empty box asks for no changes: the run must know what to change.
    expect((within(asked).getByLabelText("What should change") as HTMLTextAreaElement).value).toBe("");
    expect(within(asked).queryByRole("button", { name: "Request changes" })).toBeNull();
    fireEvent.change(within(asked).getByLabelText("What should change"), { target: { value: "Keep hires waiting for my OK." } });
    await act(async () => fireEvent.click(within(asked).getByRole("button", { name: "Request changes" })));
    expect(server.posts.map(verdictOf).find((v) => v !== undefined)).toEqual({ verdict: "revise", words: "Keep hires waiting for my OK." });
    await waitFor(() => expect(panelWaits()).toBe(false));
    expect(within(conversation()).getByRole("region", { name: "Asks you" }).textContent).toContain("You answered: Asked for changes: Keep hires waiting for my OK.");
  });

  // FIX-3019.
  it("leads a review with what it needs from you, then the run's report, compact, read from its review stop: never the hold's prompt", async () => {
    const answer = "Lets the lead hire.\n\n## What changed\nThe lead can hire a teammate.\n\n## Checks\n- passed: pnpm test — 12 tests passed";
    // The run's review stop, as its session keeps it: harness-manager's `reviewDetail` reads it, its report included.
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "teammates/t1--hire", commits: 2, subjects: ["feat: hire"], judge: null, checks: null, answer } };
    leadWith("review", [stop]);
    const asked = await card();
    expect(asked.querySelector("[data-hold-headline]")?.textContent).toBe("Review the run's changes");
    await waitFor(() => expect(asked.querySelector("[data-review-receipt]")).not.toBeNull(), { timeout: 3000 });
    expect([...asked.querySelectorAll("[data-report-part]")].map((part) => part.getAttribute("data-report-part"))).toEqual(["lead", "changed"]);
    // Its checks are the receipt's own fold, labelled by its summary.
    expect(asked.querySelector("details[data-review-checks] li[data-check]")).not.toBeNull();
    expect(asked.textContent).toContain("The lead can hire a teammate.");
    // The prompt is the Inbox's: none of its joined text is drawn here.
    expect(asked.textContent).not.toContain("Asked: ");
    expect(asked.textContent).not.toContain("2 commits on");
    expect(asked.textContent).not.toContain("## ");
  });

  // FIX-3027. A run whose work is already on its pull request: before, the card drew the hold's prompt (that
  // sentence, then the whole brief after "Asked:") above an empty box and a disabled Request changes, so the
  // owner couldn't tell what to look at, and Done was only in the popup.
  it("leads a review with what the run did and the pull request it is on, never the brief; Done on the card while the note is empty", async () => {
    const brief = `Stop timers ticking on idle tasks. In labs/teammates/src/components/Steps.tsx line 212 the elapsed timer ${"keeps counting while nothing runs, ".repeat(12)}so fix it.`;
    const prompt = "The work is already on PR #5809, so nothing is left to push.\n\n" + "Asked: " + brief + "\n\n2 commits on teammates/t1--hire";
    const answer = "Stopped the timers on idle tasks.\n\n## What changed\nAn idle task's timer stops.\n\n## Checks\n- passed: pnpm test — 40 tests passed";
    const pr = { number: 5809, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/5809" };
    const data = {
      branch: "teammates/t1--hire",
      commits: 2,
      subjects: ["fix: stop idle timers"],
      judge: null,
      checks: [{ command: "pnpm test", exitCode: 0, timedOut: false, skipped: false, durationMs: 1200, tail: "40 passed" }],
      goal: brief,
      answer,
      lands: [],
      files: [
        { path: "labs/teammates/src/components/Steps.tsx", added: 12, removed: 3 },
        { path: "labs/teammates/test/steps.test.tsx", added: 30, removed: 0 },
      ],
      fileCount: 2,
      added: 42,
      removed: 3,
      pullRequests: [pr],
      openPullRequest: pr,
      openPullRequestTip: "pushed",
      pullRequest: { ...pr, state: "open" },
    };
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data };
    const server = leadWith("review", [stop], prompt);
    const shown = await card();
    await waitFor(() => expect(shown.querySelector("[data-review-receipt]")).not.toBeNull(), { timeout: 3000 });
    const text = shown.textContent ?? "";
    // What the run did, and the pull request with its state.
    expect(text).toContain("An idle task's timer stops.");
    const link = within(shown).getByRole("link", { name: /PR #5809/ });
    expect(link.getAttribute("href")).toBe(pr.url);
    expect(link.textContent).toContain("open");
    // None of the brief or the prompt is drawn.
    expect(text).not.toContain("Stop timers ticking");
    expect(text).not.toContain("Asked: ");
    expect(text).not.toContain("nothing is left to push");
    // Nothing is left to push: Done is on the card beside Open review, under the receipt and an empty note.
    expect(within(shown).getByRole("button", { name: "Open review" })).toBeTruthy();
    expect(within(shown).queryByRole("button", { name: "Request changes" })).toBeNull();
    expect(text.indexOf("An idle task's timer stops.")).toBeLessThan(text.indexOf("Open review"));
    await act(async () => fireEvent.click(within(shown).getByRole("button", { name: "Done" })));
    expect(server.posts.map(verdictOf).find((v) => v !== undefined)).toEqual({ verdict: "accepted" });
    await waitFor(() => expect(shown.textContent).toContain("You answered: Done"));
  });

  // FIX-3029. The card is a receipt, not the popup's review copied into the chat: the owner reads the pull
  // request, what happened, and how the checks went, then opens the review for the rest.
  it("draws a review as a receipt: the pull request first, the summary, What changed clamped, checks as one count line; no notes or files", async () => {
    // Six lines: one past the clamp (a card folded only past six before).
    const changed = Array.from({ length: 6 }, (_, i) => `- CHANGED-${i + 1}`).join("\n");
    const checkLines = ["passed: typecheck", "passed: lint", "passed: unit tests", "passed: e2e", "not done: real model run", "not done: browser check", "not done: migration dry run"];
    const answer = `SUMMARY-MARK Retried the Sweeper daily cleanup.\n\n## What changed\n${changed}\n\n## Checks\n${checkLines.map((line) => `- ${line}`).join("\n")}\n\n## Worth knowing\n- NOTE-ONE\n- NOTE-TWO\n- NOTE-THREE`;
    const pr = { number: 5991, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/5991" };
    const data = {
      branch: "teammates/t1--hire",
      commits: 2,
      subjects: ["fix: retry cleanup"],
      judge: null,
      checks: null,
      goal: "GOAL-MARK retry the cleanup",
      answer,
      lands: [],
      files: [
        { path: "packages/sweeper/src/FILE-ONE.ts", added: 10, removed: 1 },
        { path: "packages/sweeper/test/FILE-TWO.test.ts", added: 2, removed: 0 },
      ],
      fileCount: 2,
      added: 12,
      removed: 1,
      pullRequests: [pr],
      openPullRequest: pr,
      openPullRequestTip: "pushed",
      pullRequest: { ...pr, state: "open" },
    };
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.textContent).toContain("SUMMARY-MARK"), { timeout: 3000 });
    const text = shown.textContent ?? "";
    // The pull request with its state, near the top: before the summary.
    const link = within(shown).getByRole("link", { name: /PR #5991/ });
    expect(link.getAttribute("href")).toBe(pr.url);
    expect(link.textContent).toContain("open");
    expect(text.indexOf("PR #5991")).toBeLessThan(text.indexOf("SUMMARY-MARK"));
    // What changed clamps past five lines, behind Show more.
    expect(shown.querySelector("[data-report-part=changed] [data-folded]")).not.toBeNull();
    expect(within(shown).getByRole("button", { name: "Show more" })).toBeTruthy();
    // Checks are one count line, folded; their lines open only when you ask.
    const checks = shown.querySelector<HTMLDetailsElement>("details[data-review-checks]")!;
    expect(checks.open).toBe(false);
    expect(checks.querySelector("summary")!.textContent).toBe("Checks: 4 passed · 3 not done");
    // Open, the fold's own summary is the one Checks heading: its lines sit under it with no second label.
    checks.open = true;
    expect(checks.querySelectorAll("li[data-check]")).toHaveLength(7);
    expect(checks.querySelector("h3")).toBeNull();
    expect(checks.querySelector("section[aria-label=Checks]")).toBeNull();
    // Worth knowing, the files and their lines, and the original request live in Open review.
    for (const gone of ["NOTE-ONE", "Worth knowing", "FILE-ONE", "files changed", "GOAL-MARK", "Original request"]) expect(text).not.toContain(gone);
    expect(within(shown).getByRole("button", { name: "Open review" })).toBeTruthy();
    expect(within(shown).getByRole("textbox", { name: "What should change" })).toBeTruthy();
    expect(within(shown).getByRole("button", { name: "Done" })).toBeTruthy();
  });

  // A failed check is never folded out of sight: the count line names it first, in the failure's colour.
  it("puts a failed check first on the receipt's count line, in the failure's colour", async () => {
    const answer = "Lets the lead hire.\n\n## Checks\n- passed: pnpm test\n- failed: pnpm lint — 2 errors\n- not done: e2e";
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "teammates/t1--hire", commits: 2, subjects: ["feat: hire"], judge: null, checks: null, answer } };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.querySelector("details[data-review-checks]")).not.toBeNull(), { timeout: 3000 });
    const summary = shown.querySelector("details[data-review-checks] summary")!;
    expect(summary.textContent).toBe("Checks: 1 failed · 1 passed · 1 not done");
    expect(summary.querySelector("[data-checks-failed]")?.className).toContain("text-destructive");
  });

  // A run with work still to land: where it lands is the popup's choice, so the card offers no Done. A task's
  // own pull request with its tip pushed still offers Push update in the popup, so the card follows it.
  it.each([
    ["two ways to land", { lands: ["pull-request", "merge"] }],
    ["the task's own pull request, tip pushed", { lands: ["pull-request"], openPullRequest: { number: 5809, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/5809" }, openPullRequestTip: "pushed" }],
  ])("offers no Done on the card while the popup leads with a way to land: %s", async (_, over) => {
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "teammates/t1--hire", commits: 2, subjects: ["feat: hire"], judge: null, checks: null, answer: "Lets the lead hire.", ...over } };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.textContent).toContain("Lets the lead hire."), { timeout: 3000 });
    expect(within(shown).getByRole("button", { name: "Open review" })).toBeTruthy();
    expect(within(shown).queryByRole("button", { name: "Done" })).toBeNull();
  });

  // FIX-3032: once the box was open the card showed Request changes beside Done, as the popup's foot did. The card
  // draws the popup's one-action note: Done while it is empty, Request changes once it has words, never both.
  it("offers one action, as the popup's foot: Done while the note is empty, Request changes once it has words; a check's chip fills it", async () => {
    const answer = "Lets the lead hire.\n\n## Checks\n- passed: pnpm test\n- failed: pnpm lint — 2 errors";
    const stop = { id: "stop", type: "suspension", suspensionId: "s1", kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "teammates/t1--hire", commits: 2, subjects: ["feat: hire"], judge: null, checks: null, answer, lands: [] } };
    const server = leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.textContent).toContain("Lets the lead hire."), { timeout: 3000 });
    const box = within(shown).getByLabelText("What should change") as HTMLTextAreaElement;
    const has = (name: string) => within(shown).queryByRole("button", { name }) !== null;
    expect(box.value).toBe("");
    expect([has("Done"), has("Request changes")]).toEqual([true, false]);
    fireEvent.change(box, { target: { value: "Keep hires waiting." } });
    expect([has("Done"), has("Request changes")]).toEqual([false, true]);
    fireEvent.change(box, { target: { value: "" } });
    expect([has("Done"), has("Request changes")]).toEqual([true, false]);
    // Open review stays a separate button whatever the box holds.
    expect(has("Open review")).toBe(true);
    fireEvent.click(within(within(shown).getByRole("group", { name: "Suggested changes" })).getByRole("button", { name: "Fix the failing check: pnpm lint (2 errors)" }));
    expect(box.value).toBe("Fix the failing check: pnpm lint (2 errors)");
    expect([has("Done"), has("Request changes"), has("Open review")]).toEqual([false, true, true]);
    // Words to send lead the card.
    expect(within(shown).getByRole("button", { name: "Request changes" }).className).toContain("bg-primary");
    expect(within(shown).getByRole("button", { name: "Open review" }).className).not.toContain("bg-primary");
    await act(async () => fireEvent.click(within(shown).getByRole("button", { name: "Request changes" })));
    expect(server.posts.map(verdictOf).find((v) => v !== undefined)).toEqual({ verdict: "revise", words: "Fix the failing check: pnpm lint (2 errors)" });
  });

  // Accepting picks where the work lands, which the popup's review lays out: the card leads there.
  it("opens the task's review from Open review, where Done is", async () => {
    leadWith("review");
    const asked = await card();
    fireEvent.click(within(asked).getByRole("button", { name: "Open review" }));
    const popup = await screen.findByRole("dialog", { name: "Coding task: Let the lead hire a teammate" }, { timeout: 3000 });
    expect(await within(popup).findByRole("button", { name: "Done" }, { timeout: 3000 })).toBeTruthy();
  });
});

describe("a task waiting on you for more than one thing", () => {
  // Behind a hold the conversation can't answer, a later question still gets its own card and its reply lands on it.
  it("draws a card for each hold, and a reply answers the hold its card shows", async () => {
    const server = stubServer({
      board: {
        [BOARD]: [
          codingTask({
            id: "t1",
            assignee: "teammates.cursor",
            harness: "cursor",
            title: "Let the lead hire a teammate",
            status: "in_progress",
            run: { sessionId: "run-1", requestId: "q1", attempt: 1 },
            asks: [
              hold("question", "Pick a repository first.", { id: "hold-first", unanswerable: "Answer this one from the task." }),
              hold("question", "Which name should the hire get?", { id: "hold-second" }),
            ],
          }),
        ],
      },
      answer: () => ({ ok: true }),
    });
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
        <App />
      </TestProvider>,
    );
    await waitFor(() => expect(within(conversation()).getAllByRole("region", { name: "Asks you" })).toHaveLength(2), { timeout: 3000 });
    const [first, second] = within(conversation()).getAllByRole("region", { name: "Asks you" });
    expect(first!.textContent).toContain("Answer this one from the task.");
    expect(within(first!).queryByRole("textbox")).toBeNull();
    expect(second!.textContent).toContain("Which name should the hire get?");
    fireEvent.change(within(second!).getByLabelText("Your reply"), { target: { value: "Call it Scout." } });
    await act(async () => fireEvent.click(within(second!).getByRole("button", { name: "Send reply" })));
    await waitFor(() => expect(second!.textContent).toContain("You answered: Call it Scout."));
    expect(server.posts.some((p) => p.path.endsWith("/actions/updateTask_tasks") && JSON.stringify(p.body).includes("Call it Scout."))).toBe(true);
  });
});

describe("the bot that waits on you", () => {
  it("sits still in its own colour, never the highlighter: no ring, hop, flash or raised arms", async () => {
    leadWith("question");
    await card();
    const bot = () => conversation().querySelector<HTMLElement>("header [data-avatar]")!;
    await waitFor(() => expect(bot().dataset.state).toBe("idle"));
    expect(bot().style.background).not.toBe("var(--hl)");
    expect(conversation().querySelector<HTMLElement>("header [data-working-ring]")!.dataset.working).toBe("false");
    expect(bot().querySelector(".hb-flash")).toBeNull();
    expect(bot().querySelector(".hb-arms")).toBeNull();
    // happy-dom runs no CSS animation, so the stylesheet is where a moving bot would be: every animated rule names a working ring.
    const animated = animatedBotSelectors();
    expect(animated.length).toBeGreaterThan(0);
    expect(animated.filter((s) => !s.includes('[data-working="true"]'))).toEqual([]);
  });

  it("moves while it works, and only for a viewer who allows motion", () => {
    // The owner wants to see the bot working, beside the loading dots: the working ring turns, and the bot's antenna and eyes move.
    const animated = animatedBotSelectors();
    expect(animated.some((s) => s.endsWith("::before"))).toBe(true);
    expect(animated.some((s) => s.includes(".hb-antenna"))).toBe(true);
    expect(animated.some((s) => s.includes(".hb-eyes"))).toBe(true);
    // Every animated bot rule sits inside the no-preference block, so reduced motion keeps the bot still.
    expect(animatedBotSelectors({ insideMotionOk: true })).toEqual(animated);
  });
});

/**
 * The selectors of `styles.css` rules that animate the notch avatar. With
 * `insideMotionOk`, only those inside `@media (prefers-reduced-motion: no-preference)`.
 */
function animatedBotSelectors({ insideMotionOk = false } = {}): string[] {
  let css = readFileSync(join(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  if (insideMotionOk) {
    const blocks: string[] = [];
    const marker = "@media (prefers-reduced-motion: no-preference)";
    for (let at = css.indexOf(marker); at !== -1; at = css.indexOf(marker, at + 1)) {
      // Take the balanced block that opens after the media query.
      const open = css.indexOf("{", at);
      let depth = 0;
      let end = open;
      for (; end < css.length; end++) {
        if (css[end] === "{") depth++;
        else if (css[end] === "}" && --depth === 0) break;
      }
      blocks.push(css.slice(open + 1, end));
    }
    css = blocks.join("\n");
  }
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/(^|;|\s)animation\s*:/.test(m[2]!)) continue;
    for (const sel of m[1]!.split(",")) if (sel.includes("[data-working-ring]")) out.push(sel.trim());
  }
  return out;
}
