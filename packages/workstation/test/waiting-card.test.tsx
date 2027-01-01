// @vitest-environment happy-dom
/**
 * What a task waits on you for is answered where you are reading: the
 * conversation. A task the teammate filed that asks you a question, or waits
 * for your review, draws a card in the conversation, at the point it asked, with
 * the whole question and a reply box. A review is one line, like a collapsed
 * task card: its title, the pull request with its state and the checks
 * counted, View PR, Open review and the one button that finishes it (FIX-3574);
 * the review itself and asking for changes are the popup's (FIX-3075). The header carries no banner for it: the rail and the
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

/** The stop the board's review hold is for: a run session's suspension item is that stop when it carries this id (and request `q1`). */
const STOP = "s1";

/** Lead's conversation with one coding task that waits on you for `kind` (a review: of stop {@link STOP}), its run session holding `items`; answering clears the board's hold, as the board does. */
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
          asks: [hold(kind, prompt ?? (kind === "question" ? QUESTION : "Asked: let the lead hire a teammate\n\n2 commits on workstation/t1--hire"), kind === "review" ? { id: STOP } : {})],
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
    // The header has no banner for it; the rail and the panel still say it waits on you.
    const pill = conversation().querySelector<HTMLElement>("[data-header-status]");
    expect(pill === null || pill.hidden).toBe(true);
    await waitFor(() => expect(lead()).toBeTruthy());
    await waitFor(() => expect(panelWaits()).toBe(true));

    // An empty box offers nothing to send.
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

  // FIX-3075. A review in the feed was the whole receipt and the popup's foot: a headline, the summary, What changed,
  // a screen, the checks fold, a note with Done and suggestion chips. Two of them filled the chat. It is now one line,
  // like a collapsed task card, and everything else is the popup's, behind Open review.
  it("draws a review as one line: its title, the pull request with its state and the checks counted, View PR, Open review and Accept; nothing of the review itself", async () => {
    const answer = "SUMMARY-MARK Replaced the duplicated helper.\n\n## What changed\n- CHANGED-MARK one errorText\n\n## Checks\n- passed: typecheck\n- passed: lint\n- passed: unit tests\n- passed: e2e\n- not done: real model run";
    const pr = { number: 6100, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/6100" };
    const data = {
      branch: "workstation/t1--hire",
      commits: 2,
      subjects: ["refactor: one errorText"],
      checks: null,
      goal: "GOAL-MARK",
      answer,
      lands: [],
      screenshots: { screens: [{ name: "home", change: "changed", before: "fsd-blob:before", after: "fsd-blob:after" }], leftOut: 0, problem: null },
      pullRequests: [pr],
      openPullRequest: pr,
      openPullRequestTip: "pushed",
      pullRequest: { ...pr, state: "open" },
    };
    const stop = { id: "stop", type: "suspension", suspensionId: STOP, kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.textContent).toContain("PR #6100 · open"), { timeout: 3000 });
    const text = shown.textContent ?? "";
    // Its line: the title, the needs-you dot (no Needs you label), the pull request and the checks counted.
    expect(text).toContain("Review: Let the lead hire a teammate");
    expect(shown.querySelector("[data-attention-dot]")).not.toBeNull();
    expect(text).not.toContain("Needs you");
    expect(text).toContain("4 passed");
    expect(text).toContain("1 not done");
    // Its two actions: the pull request in a new tab, and the review.
    const view = within(shown).getByRole("link", { name: "View pull request #6100" });
    expect(view.getAttribute("href")).toBe(pr.url);
    expect(view.getAttribute("target")).toBe("_blank");
    // Open, as the task card's: its accessible name says which review it opens.
    expect(within(shown).getByRole("button", { name: "Open review: Let the lead hire a teammate" }).textContent).toBe("Open");
    // The popup's own finishing button, named for its review.
    expect(within(shown).getByRole("button", { name: "Accept: Let the lead hire a teammate" }).textContent).toBe("Accept");
    // Nothing of the review itself, and no words to send: those are the popup's.
    for (const gone of ["SUMMARY-MARK", "CHANGED-MARK", "What changed", "GOAL-MARK", "Review the run's changes", "Asked: "]) expect(text).not.toContain(gone);
    expect(within(shown).queryByRole("textbox")).toBeNull();
    expect(shown.querySelector("details, img")).toBeNull();
    for (const name of ["Done", "Request changes", "Close task now"]) expect(within(shown).queryByRole("button", { name })).toBeNull();
    expect(within(shown).queryByRole("group", { name: "Suggested changes" })).toBeNull();
  });

  // A failed check is never hidden on the line: it is counted first, in the failure's colour.
  it("counts a failed check first on the review's line, in the failure's colour", async () => {
    const answer = "Lets the lead hire.\n\n## Checks\n- passed: pnpm test\n- failed: pnpm lint — 2 errors\n- not done: e2e";
    const stop = { id: "stop", type: "suspension", suspensionId: STOP, kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "workstation/t1--hire", commits: 2, subjects: ["feat: hire"], checks: null, answer } };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.querySelector("[data-review-checks]")).not.toBeNull(), { timeout: 3000 });
    const counts = [...shown.querySelectorAll("[data-review-checks]")];
    expect(counts.map((part) => part.textContent)).toEqual(["1 failed", "1 passed", "1 not done"]);
    expect(counts[0]!.className).toContain("text-destructive");
  });

  // A run with no review to read (or none read yet) still gets its line, never the hold's prompt; with no pull request there is no View PR.
  it("never draws the hold's prompt on a review's line, and offers no View PR without a pull request", async () => {
    leadWith("review");
    const shown = await card();
    await waitFor(() => expect(shown.querySelector("[data-review-loading]")).toBeNull(), { timeout: 3000 });
    expect(shown.textContent).toContain("Review: Let the lead hire a teammate");
    expect(shown.textContent).not.toContain("2 commits on");
    expect(within(shown).queryByRole("link", { name: /View pull request/ })).toBeNull();
    expect(within(shown).getByRole("button", { name: "Open review: Let the lead hire a teammate" })).toBeTruthy();
  });

  // The review's link comes from the run, which an agent can steer: the line names the pull request and offers no way to another site.
  it("offers no View PR for a pull request whose link isn't a github.com one", async () => {
    const pr = { number: 6100, url: "https://evil.example/fixpoint-labs/flow-state-dev/pull/6100" };
    const stop = { id: "stop", type: "suspension", suspensionId: STOP, kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "workstation/t1--hire", commits: 2, subjects: ["feat: hire"], checks: null, pullRequests: [pr], pullRequest: { ...pr, state: "open" } } };
    leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(shown.textContent).toContain("PR #6100 · open"), { timeout: 3000 });
    expect(within(shown).queryByRole("link")).toBeNull();
    expect(shown.textContent).not.toContain("View PR");
  });

  // A run sent back for changes stops again under a new hold, and the board can show that hold before the run
  // session's read holds its stop. The line then has no review to draw: the round before's pull request and
  // checks under the new round's line would be read as this round's. Red when the card takes the task's latest stop.
  it("draws no review for a hold whose stop isn't readable yet, never the round before's", async () => {
    const pr = { number: 6100, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/6100" };
    const before = { id: "stop", type: "suspension", suspensionId: "s0", kind: "review", status: "completed", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "workstation/t1--hire", commits: 2, subjects: ["feat: hire"], checks: null, answer: "Lets the lead hire.\n\n## Checks\n- passed: pnpm test", pullRequests: [pr], openPullRequest: pr, pullRequest: { ...pr, state: "open" } } };
    const server = leadWith("review", [before]);
    const shown = await card();
    await waitFor(() => expect(server.historyReads.map((read) => read.sessionId)).toContain("run-1"), { timeout: 3000 });
    await waitFor(() => expect(shown.querySelector("[data-review-loading]")).toBeNull(), { timeout: 3000 });
    expect(shown.textContent).toContain("Review: Let the lead hire a teammate");
    expect(shown.textContent).not.toContain("PR #6100");
    expect(shown.querySelector("[data-review-checks], [data-review-pull-request]")).toBeNull();
    expect(within(shown).queryByRole("link", { name: /View pull request/ })).toBeNull();
  });

  // The user reads that a task waits on them in the conversation, so the answer is given there and not by finding the task (FIX-3574).
  it("accepts a review from its card: the verdict goes to the stop the card shows, and the card, the rail and the panel clear", async () => {
    const stop = { id: "stop", type: "suspension", suspensionId: STOP, kind: "review", status: "in_progress", requestId: "q1", itemIndex: 0, ts: 1, data: { branch: "workstation/t1--hire", commits: 2, subjects: ["feat: hire"], checks: null, lands: [], answer: "Lets the lead hire." } };
    const server = leadWith("review", [stop]);
    const shown = await card();
    await waitFor(() => expect(panelWaits()).toBe(true));
    const accept = await within(shown).findByRole("button", { name: "Accept: Let the lead hire a teammate" }, { timeout: 3000 });
    await act(async () => fireEvent.click(accept));
    const sent = server.posts.filter((p) => verdictOf(p) !== undefined);
    expect(sent.map((p) => p.path)).toEqual(["/api/flows/coder/requests/q1/answer"]);
    expect(verdictOf(sent[0]!)).toMatchObject({ verdict: "accepted" });
    expect(JSON.stringify(sent[0]!.body)).toContain(STOP);
    await waitFor(() => expect(within(conversation()).getByRole("region", { name: "Asks you" }).textContent).toContain("You answered: Accept, Let the lead hire a teammate"));
    await waitFor(() => expect(panelWaits()).toBe(false));
    await waitFor(() => expect(lead()).toBeUndefined());
  });

  // Nobody accepts work the card can't say anything of.
  it("offers no Accept on a review that can't be read, only Open", async () => {
    leadWith("review");
    const shown = await card();
    await waitFor(() => expect(shown.querySelector("[data-review-loading]")).toBeNull(), { timeout: 3000 });
    expect(within(shown).getAllByRole("button").map((button) => button.textContent)).toEqual(["Open"]);
  });

  // The popup still accepts a review the card can't say anything of: it is where the work can be looked at whole.
  it("opens the task's review from Open review, where Accept is", async () => {
    leadWith("review");
    const asked = await card();
    fireEvent.click(within(asked).getByRole("button", { name: "Open review: Let the lead hire a teammate" }));
    const popup = await screen.findByRole("dialog", { name: "Coding task: Let the lead hire a teammate" }, { timeout: 3000 });
    expect(await within(popup).findByRole("button", { name: "Accept" }, { timeout: 3000 })).toBeTruthy();
  });
});

describe("a task held until you let it start", () => {
  it("starts from its card, by a yes to the approval it holds", async () => {
    const server = stubServer({
      board: { [BOARD]: [codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Work in the current branch", status: "waiting", run: undefined, asks: [hold("approval", "Let it work in your current branch?")] })] },
      answer: () => ({ ok: true }),
    });
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
        <App />
      </TestProvider>,
    );
    const shown = await card();
    expect(within(shown).getByRole("button", { name: "Open task" })).toBeTruthy();
    await act(async () => fireEvent.click(within(shown).getByRole("button", { name: "Let it start" })));
    await waitFor(() => expect(shown.textContent).toContain("You answered: Let it start"));
    const sent = server.posts.filter((p) => p.path.endsWith("/actions/updateTask_tasks"));
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.body)).toContain('"done":true');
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

describe("several reviews waiting on you", () => {
  it("stack as one line each, each opening its own review", async () => {
    const review = (id: string, title: string, run: string) =>
      codingTask({ id, assignee: "teammates.cursor", harness: "cursor", title, status: "running", run: { sessionId: run, requestId: `q-${id}`, attempt: 1 }, asks: [hold("review", "Asked: something", { id: `hold-${id}`, requestId: `q-${id}` })] });
    const server = stubServer({ board: { [BOARD]: [review("t1", "Use one errorText", "run-1"), review("t2", "Fix the JSDoc", "run-2")] }, answer: () => ({ ok: true }) });
    window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}`);
    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
        <App />
      </TestProvider>,
    );
    await waitFor(() => expect(within(conversation()).getAllByRole("region", { name: "Asks you" })).toHaveLength(2), { timeout: 3000 });
    const lines = within(conversation()).getAllByRole("region", { name: "Asks you" });
    expect(lines.map((line) => line.hasAttribute("data-review-line"))).toEqual([true, true]);
    expect(lines.map((line) => line.querySelector("[title^='Review: ']")?.textContent)).toEqual(["Review: Use one errorText", "Review: Fix the JSDoc"]);
    expect(lines.every((line) => within(line).queryByRole("textbox") === null)).toBe(true);
    // Each line's Open review is named for its review, so the second one is found by its name and opens its own popup.
    fireEvent.click(within(conversation()).getByRole("button", { name: "Open review: Fix the JSDoc" }));
    expect(await screen.findByRole("dialog", { name: "Coding task: Fix the JSDoc" }, { timeout: 3000 })).toBeTruthy();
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
