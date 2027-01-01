// @vitest-environment happy-dom
/**
 * A coding task's popup is where you answer what its run waits on you for.
 * A run that asks shows its question with a box; your answer lets it go on.
 * A run that committed leads its popup with its review (its report and
 * commits), and the popup's foot answers it: **Ask for changes** sends
 * your words back for one more run, which you review again, and **Accept**
 * completes the task. Without these the task waits on you with nothing on
 * screen to answer it.
 *
 * The answer goes to the hold the board's row holds when you answer (the
 * coding board view's `asks`), through orchestration's Inbox client: a
 * question to the board's `updateTask`, a review to the run's own stop. The
 * stand-in server here plays the board and the run.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { TaskCard } from "../src/components/TaskCard";
import { setConversationLook } from "../src/lib/conversation-look";
import { lookOf } from "../src/lib/looks";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, Refused, stubServer, TestProvider, type Posted, POPUP_READ } from "./stub-server";

afterEach(() => {
  setConversationLook({ size: "line" });
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const TASK = "Coding task: Fix the typo in the README's first line";
const QUESTION = "Should I fix only line 1, or every typo?";
const BRANCH = "workstation/t1--change";

/** The run's stop a hold names, as the engine's answer route reads it. */
const stopOf = (held: InboxHold | undefined) => (held?.source.kind === "suspension" ? held.source.suspensionId : held?.id);

/** The review answer a POST carries, when it is one: the object in its body with a `verdict`. */
function verdictOf(posted: Posted): Record<string, any> | undefined {
  const find = (value: unknown): Record<string, any> | undefined => {
    if (typeof value !== "object" || value === null) return undefined;
    if ("verdict" in value) return value as Record<string, any>;
    for (const inner of Object.values(value)) {
      const found = find(inner);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return find(posted.body);
}

/**
 * Lead's coding task on Cursor, its run in `run-1`, over a stand-in that plays the board and the run:
 * told to, the run asks {@link QUESTION} first; then it waits for review (or, without `review`,
 * completes); Ask for changes runs it once more; with `lands`, a pull request is open from its branch, and the first two pushes to it fail.
 */
function playRun({ asks = false, review = true, lands = false, says = 'The typo is on line 1: "Relay keps".' } = {}) {
  let stops = 0;
  let commits = 0;
  // What the run said last: its round's answer, which its review stop carries.
  let last = "";
  // When each item was written, as the host stamps it: a session's items are ordered by it.
  let written = 0;
  const at = () => Date.now() + ++written;
  const said = (id: string, text: string) => {
    last = text;
    return { id, type: "message", role: "assistant", status: "completed", requestId: "q1", itemIndex: 0, ts: at(), content: [{ type: "output_text", text }] };
  };
  const current = (): CodingBoardTask => server.board[BOARD]![0]!;
  const set = (fields: Partial<CodingBoardTask>) => (server.board[BOARD]![0] = { ...current(), ...fields });
  const complete = (fields: Partial<CodingBoardTask> = {}) => set({ status: "done", asks: [], completedAt: Date.now(), detail: { answer: "Fixed the typo in README.md, line 1.", answerCut: false }, ...fields });
  /** The run commits once more and stops for review, with `landFailed` when a landing just failed. */
  const stopForReview = (landFailed: { land: string; message: string } | null = null) => {
    commits += landFailed === null ? 1 : 0;
    const id = `stop-${++stops}`;
    const data = { branch: BRANCH, commits, subjects: ["docs: fix the README typo"], checks: null, lands: lands ? ["pull-request"] : [], ...(lands ? { openPullRequest: { number: 7, url: "https://github.com/acme/relay/pull/7" } } : {}), landFailed, answer: last };
    server.push("run-1", { id: `item-${id}`, type: "suspension", suspensionId: id, kind: "review", status: "pending", requestId: "q1", itemIndex: 0, ts: at(), data } as never);
    set({ asks: [hold("review", `${commits} commit${commits === 1 ? "" : "s"} on ${BRANCH}`, { id })] });
  };
  /** The run goes on past its question, or past nothing: it edits, then waits for review or completes, once the popup follows its session. */
  const carryOn = (): void => void setTimeout(() => (!server.streaming("run-1") ? carryOn() : review ? stopForReview() : complete()), 50);
  const server = stubServer({
    board: { [BOARD]: [codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Fix the typo in the README's first line", status: "running", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, ...(asks ? { asks: [hold("question", QUESTION)] } : {}) })] },
    items: { "run-1": [said("s1", says)] },
    answer: (posted) => {
      // A question's answer: the board's updateTask on the conversation, naming the hold.
      if (posted.path.endsWith("/actions/updateTask_tasks") && (posted.body.input as { answers?: string }).answers?.startsWith("hold-question")) {
        set({ asks: [] });
        carryOn();
        return { ok: true };
      }
      // A review's answer: the run's own stop.
      const verdict = verdictOf(posted);
      // As the engine's answer route: a stop that isn't the one the run waits on now was resolved, and is refused.
      const answered = (posted.body as { suspensionId?: string }).suspensionId;
      if (posted.path === "/api/flows/coder/requests/q1/answer" && answered !== stopOf(current().asks[0])) {
        throw new Refused(409, `Suspension "${answered}" has already been resolved (status: "resolved")`, "already-resolved");
      }
      if (posted.path === "/api/flows/coder/requests/q1/answer" && verdict !== undefined) {
        set({ asks: [] });
        if (verdict.verdict === "revise") {
          server.push("run-1", said(`r${stops}`, `Revising: ${verdict.words}`));
          // Then it edits, says what it did (that round's report), and stops for review again.
          setTimeout(() => {
            server.push("run-1", { id: `edit-${stops}`, type: "tool_output", status: "completed", requestId: "q1", itemIndex: 0, ts: at(), toolCall: { name: "edit", arguments: JSON.stringify({ path: "/work/README.md" }) } } as never);
            server.push("run-1", said(`d${stops}`, "Kept the old wording on line 1."));
            stopForReview();
          }, 50);
        } else if (verdict.land === "pull-request" && stops < 3) {
          setTimeout(() => stopForReview({ land: "pull-request", message: "GitHub refused the push." }), 50);
        } else if (verdict.land === "pull-request") {
          complete({ landed: { kind: "pull-request", url: "https://github.com/acme/relay/pull/7", number: 7, branch: BRANCH, base: "main" } });
        } else complete();
      }
      return { ok: true };
    },
  });
  if (!asks) carryOn();
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}&task=t1`);
  render(<TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}><App /></TestProvider>);
  return { popup: screen.findByRole("dialog", { name: TASK }, POPUP_READ), server };
}

/**
 * The popup's review card, once the run's own read has the review it stopped for (`item-stop-<stop>`). The board's
 * hold can reach the popup first, since a follow reads at most once a second, and until the read lands the card shows
 * the hold's prompt, not the review.
 */
async function reviewCard(popup: HTMLElement, server: ReturnType<typeof stubServer>, stop: number): Promise<HTMLElement> {
  await waitFor(() => expect(server.delivered("run-1", `item-stop-${stop}`)).toBe(true), { timeout: 3000 });
  await act(async () => {});
  return within(popup).findByRole("region", { name: "Your review" }, { timeout: 3000 });
}

describe("a coding task's popup answers what its run waits on you for", () => {
  it("answers the run's question, then reviews its commits: Ask for changes runs it again, Accept completes it", async () => {
    const { popup: opened, server } = playRun({ asks: true });
    const popup = await opened;

    const asked = await within(popup).findByRole("region", { name: "Waiting on you" }, { timeout: 2000 });
    expect(asked.textContent).toMatch(/Should I fix only line 1, or every typo\?/);
    fireEvent.change(within(asked).getByRole("textbox"), { target: { value: "Only line 1." } });
    fireEvent.click(within(asked).getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(within(popup).queryByRole("region", { name: "Waiting on you" })).toBeNull());

    await waitFor(() => expect(popup.querySelector("[data-review-commits] summary")?.textContent).toBe("1 commit"), { timeout: 3000 });

    const review = within(popup).getByRole("region", { name: "Your review" });
    fireEvent.change(within(review).getByRole("textbox"), { target: { value: "Keep the old wording." } });
    fireEvent.click(within(review).getByRole("button", { name: "Ask for changes" }));
    // One more run, reviewed again over both commits.
    await waitFor(() => expect(popup.querySelector("[data-review-commits] summary")?.textContent).toMatch(/2 commits/), { timeout: 3000 });
    expect(popup.textContent).toMatch(/Revising: Keep the old wording\./);

    fireEvent.click(within(await reviewCard(popup, server, 2)).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(within(popup).queryByRole("region", { name: "Your review" })).toBeNull());
    expect(await within(popup).findByRole("region", { name: "Result" }, { timeout: 2000 })).toBeTruthy();
    // Done: nothing is left to press.
    expect(popup.querySelector("[data-task-button]")).toBeNull();
  });

  it("answers the hold the board holds when you answer, not the one the box was first drawn for", async () => {
    const { popup: opened, server } = playRun({ asks: true });
    const popup = await opened;
    await within(popup).findByRole("region", { name: "Waiting on you" }, { timeout: 2000 });
    // The run asked again while the popup was open: the board now holds a new question, under a new id.
    server.board[BOARD]![0] = { ...server.board[BOARD]![0]!, asks: [hold("question", QUESTION, { id: "hold-question-2" })] };
    const from = server.boardReads.length;
    // The popup's own read has seen it: its next read by task id after the change, and a draw after that.
    await waitFor(() => expect(server.boardReads.slice(from).filter((read) => read.taskId === "t1").length).toBeGreaterThan(1));
    const asked = within(popup).getByRole("region", { name: "Waiting on you" });
    fireEvent.change(within(asked).getByRole("textbox"), { target: { value: "Only line 1." } });
    fireEvent.click(within(asked).getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(server.posts.some((posted) => posted.path.endsWith("/actions/updateTask_tasks"))).toBe(true));
    const sent = server.posts.find((posted) => posted.path.endsWith("/actions/updateTask_tasks"))!;
    expect(sent.body.input).toMatchObject({ id: "t1", answers: "hold-question-2", message: "Only line 1." });
  });

  it("refuses, out loud, a verdict on a review round the run has moved past: it never lands on the newer one", async () => {
    const { popup: opened, server } = playRun();
    const popup = await opened;
    const review = await reviewCard(popup, server, 1);
    // Between the draw and the click, the round was answered elsewhere and the run stopped for a newer one.
    server.board[BOARD]![0] = { ...server.board[BOARD]![0]!, asks: [hold("review", "2 commits on fix/readme-typo", { id: "stop-2" })] };
    fireEvent.click(within(review).getByRole("button", { name: "Accept" }));
    // The answer named the round the popup drew, and the server refused it: the popup says so, in the server's words.
    expect((await within(review).findByRole("alert", {}, { timeout: 2000 })).textContent).toMatch(/Suspension "stop-1" has already been resolved/);
    const answers = server.posts.filter((posted) => posted.path === "/api/flows/coder/requests/q1/answer");
    expect(answers.map((posted) => (posted.body as { suspensionId?: string }).suspensionId)).toEqual(["stop-1"]);
    // Nothing landed: the newer round still waits on you, and the task isn't done.
    expect(server.board[BOARD]![0]!.asks.map(stopOf)).toEqual(["stop-2"]);
    expect(server.board[BOARD]![0]!.status).not.toBe("done");
  });

  it("refuses a verdict when the board has reached a newer round than the review on screen: nothing is sent", async () => {
    const { popup: opened, server } = playRun();
    const popup = await opened;
    await reviewCard(popup, server, 1);
    // The run stopped for round 2, and the board's read has it, but the run's feed still draws round 1's changes.
    // Accepting now would approve round 2's work, which nobody on this screen has seen.
    server.board[BOARD]![0] = { ...server.board[BOARD]![0]!, asks: [hold("review", "2 commits on fix/readme-typo", { id: "stop-2" })] };
    const from = server.boardReads.length;
    await waitFor(() => expect(server.boardReads.slice(from).filter((read) => read.taskId === "t1").length).toBeGreaterThan(1));
    expect(popup.querySelector("[data-review-commits] summary")?.textContent).toBe("1 commit");
    const review = within(popup).getByRole("region", { name: "Your review" });
    fireEvent.click(within(review).getByRole("button", { name: "Accept" }));
    expect((await within(review).findByRole("alert", {}, { timeout: 2000 })).textContent).toMatch(/newer review than the one shown/);
    expect(server.posts.filter((posted) => posted.path === "/api/flows/coder/requests/q1/answer")).toEqual([]);
    expect(server.board[BOARD]![0]!.asks.map(stopOf)).toEqual(["stop-2"]);
  });

  // The popup opens on the run's latest step, so a hold drawn at the top of the feed is off-screen:
  // what you must act on sits outside the scrolling feed, below it, and the header says you're on.
  // A review's own body leads the feed, the run's steps folded under it.
  it("a pending question or review's answer sits below the scrolling feed, the header says so, and your verdict stays in the log", async () => {
    const { popup: opened, server } = playRun({ asks: true });
    const popup = await opened;
    const status = () => popup.querySelector("[data-overlay-status]")?.textContent;
    // The run's steps: the harness line leads them.
    const feedOf = () => popup.querySelector('[data-step="harness"]')!.parentElement!;
    const belowFeed = (panel: HTMLElement) => {
      const feed = feedOf();
      expect(feed.contains(panel)).toBe(false);
      expect(feed.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    };

    const asked = await within(popup).findByRole("region", { name: "Waiting on you" }, { timeout: 2000 });
    await waitFor(() => expect(popup.querySelector('[data-step="harness"]')).not.toBeNull());
    belowFeed(asked);
    expect(status()).toBe("Waiting on you");
    fireEvent.change(within(asked).getByRole("textbox"), { target: { value: "Only line 1." } });
    fireEvent.click(within(asked).getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(within(popup).queryByRole("region", { name: "Waiting on you" })).toBeNull());

    const review = await reviewCard(popup, server, 1);
    belowFeed(review);
    expect(status()).toBe("Needs your review");
    // The review leads the body, before the steps it was given over.
    const body = popup.querySelector<HTMLElement>("[data-review-body]")!;
    expect(body.compareDocumentPosition(feedOf()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(within(review).getByRole("textbox"), { target: { value: "Keep the old wording." } });
    fireEvent.click(within(review).getByRole("button", { name: "Ask for changes" }));
    // The feed keeps what you decided, where you decided it.
    const decisions = () => [...feedOf().querySelectorAll('[data-step="decision"]')].map((d) => d.textContent);
    await waitFor(() => expect(decisions()).toEqual(["Asked for changes: Keep the old wording."]));
    // It reads before the run's next turn, which it caused.
    const revising = await within(popup).findByText(/Revising: Keep the old wording\./, undefined, { timeout: 3000 });
    const decision = feedOf().querySelector('[data-step="decision"]')!;
    expect(decision.compareDocumentPosition(revising) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const again = await reviewCard(popup, server, 2);
    belowFeed(again);
    fireEvent.click(within(again).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(within(popup).queryByRole("region", { name: "Your review" })).toBeNull());
    expect(decisions()).toEqual(["Asked for changes: Keep the old wording.", "Accepted"]);
    // The result is above the steps, which are folded; the first round's report is one line that unfolds to it.
    const result = await within(popup).findByRole("region", { name: "Result" }, { timeout: 2000 });
    expect(result.compareDocumentPosition(feedOf()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(feedOf().closest("details")!.open).toBe(false);
    const round = within(popup).getByRole("region", { name: "Round 1 report" });
    expect(round.textContent).not.toContain("The typo is on line 1");
    fireEvent.click(within(round).getByRole("button", { name: "Round 1 report" }));
    expect(round.textContent).toContain('The typo is on line 1: "Relay keps".');
  });

  // FIX-3032: the foot's chips added a check's request under what was typed, but the body's Request check replaced the
  // box, wiping the note. Both add the same way now.
  it("adds the body's Request check under what you typed, as the foot's chips do: nothing in the box is lost", async () => {
    const { popup: opened, server } = playRun({ says: "Fixed line 1.\n\n## Checks\n- not done: visual check — not opened in a browser" });
    const popup = await opened;
    const review = await reviewCard(popup, server, 1);
    const box = within(review).getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe("");
    fireEvent.change(box, { target: { value: "Keep the old wording." } });
    fireEvent.click(within(popup).getByRole("button", { name: "Request check" }));
    expect(box.value).toBe("Keep the old wording.\nDo this check: visual check (not opened in a browser)");
    // Asked once is enough: a second click adds nothing.
    fireEvent.click(within(popup).getByRole("button", { name: "Request check" }));
    expect(box.value).toBe("Keep the old wording.\nDo this check: visual check (not opened in a browser)");
    // The chip for that check has done its job: it is gone.
    expect(within(review).queryByRole("group", { name: "Suggested changes" })).toBeNull();
  });

  // FIX-3023: Cancel sat at the top of the scrolling body and scrolled out of view, and the way to finish hid in a menu. Every
  // action now sits in the pinned foot or the header: none in the body that scrolls.
  it("a review's actions are all out of the scrolling body: Accept in the foot, Stop in the header", async () => {
    const { popup: opened, server } = playRun();
    const popup = await opened;
    const review = await reviewCard(popup, server, 1);
    expect(review.closest("footer")).not.toBeNull();
    expect(within(review).getByRole("button", { name: "Accept" })).toBeTruthy();
    const body = popup.querySelector("[data-review-body]")!.closest(".overflow-y-auto") as HTMLElement;
    expect(body.contains(review)).toBe(false);
    expect(within(body).queryByRole("button", { name: /Cancel|Stop|Accept|Try again/ })).toBeNull();
    expect(within(popup).getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("control: a run with nothing to ask and no review shows no box and no card, and completes on its own", async () => {
    const popup = await playRun({ review: false }).popup;
    expect(await within(popup).findByRole("region", { name: "Result" }, { timeout: 3000 })).toBeTruthy();
    expect(within(popup).queryByRole("region", { name: "Waiting on you" })).toBeNull();
    expect(within(popup).queryByRole("region", { name: "Your review" })).toBeNull();
  });
});

describe("accepting a coding task's review says where its work goes", () => {
  it("asks before pushing to a pull request already open from its branch; a push that fails is told at the place, with Try again", async () => {
    const { popup: opened, server } = playRun({ lands: true });
    const popup = await opened;
    const review = await reviewCard(popup, server, 1);
    fireEvent.click(await within(review).findByRole("button", { name: "Push to PR #7" }));

    // The push failed: the place says why and where the work is, the header says so, and a press tries it again.
    const refused = await waitFor(() => {
      const found = popup.querySelector("[data-place-refusal]");
      expect(found).not.toBeNull();
      return found!;
    }, { timeout: 3000 });
    expect(refused.textContent).toContain("GitHub refused the push.");
    expect(refused.textContent).toContain(`The work is safe on ${BRANCH}.`);
    expect(popup.querySelector("[data-overlay-status]")?.textContent).toBe("Couldn't land");
    // A retry that fails with the same words is a new ask: Try again is offered again, not a receipt.
    const again = async (stop: number) => {
      await reviewCard(popup, server, stop);
      const button = within(popup).getByRole("button", { name: "Try again" }) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
    };
    await again(2);
    await again(3);

    const place = await waitFor(() => {
      const found = popup.querySelector<HTMLElement>("[data-task-place]")!;
      expect(found.textContent).toMatch(/Opened pull request #7 into main\. Next: review and merge it\./);
      return found;
    }, { timeout: 3000 });
    expect(within(place).getByRole("link", { name: "pull request #7" }).getAttribute("href")).toBe("https://github.com/acme/relay/pull/7");
    // Each press is its own line in the steps, so a try that failed doesn't read as one decision.
    expect([...popup.querySelectorAll('[data-step="decision"]')].map((d) => d.textContent)).toEqual(Array(3).fill("Accepted: to its pull request"));
  }, 20_000);

  it("says on its card where a coding task works and goes, until it lands", () => {
    setConversationLook({ size: "large" });
    const goes = (destination: CodingBoardTask["destination"], more: Partial<CodingBoardTask> = {}) => {
      const task = codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Fix the typo", destination, ...more });
      const { container, unmount } = render(<TaskCard task={task} coding nameOf={(id) => id} onOpen={() => {}} />);
      const said = container.querySelector("[data-task-destination]")?.textContent;
      unmount();
      return said;
    };
    expect(goes({ workIn: "current-branch", landOn: null, pullRequest: null })).toBe("current branch");
    expect(goes({ workIn: "temp-folder", landOn: null, pullRequest: null })).toBe("temp folder");
    expect(goes({ workIn: "worktree", landOn: "pull-request", pullRequest: 12 })).toBe("for #12");
    expect(goes({ workIn: "worktree", landOn: "local-branch", pullRequest: null })).toBe("local branch");
    expect(goes({ workIn: "worktree", landOn: "pull-request", pullRequest: null })).toBe("new pull request");
    // Ended with nothing opened: a card still naming a pull request would send the user looking for one.
    expect(goes({ workIn: "worktree", landOn: "pull-request", pullRequest: null }, { status: "done" })).toBeUndefined();
    expect(goes(null)).toBeUndefined();
  });

  it("names where an accepted task's work landed on its card in the thread", () => {
    setConversationLook({ size: "large" });
    const landed = codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Fix the typo", status: "done", landed: { kind: "pull-request", url: "https://github.com/acme/relay/pull/7", number: 7, branch: BRANCH, base: "main" } });
    const { container } = render(<TaskCard task={landed} coding nameOf={(id) => id} onOpen={() => {}} />);
    expect(container.querySelector("[data-task-landed]")?.textContent).toBe("PR #7");
  });
});
