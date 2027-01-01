// @vitest-environment happy-dom
/**
 * Opening a coding task that waits for your review shows the review's shape
 * from the first paint, never the hold's raw prompt. The structured review is
 * read from the run's session, which lands after the board's task: until it
 * does, the popup draws a skeleton where the review goes, and the foot can't
 * answer a review nobody has seen. The run session's history is read beside
 * the open task's own board read, from the conversation's board read the
 * screen already holds, so the review isn't one read behind the task.
 *
 * The hold's prompt is the last resort: only when the run's session has been
 * read and holds no review, and then folded, never as the review's body.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer } from "./scripted-server";
import { codingTask, hold, stubServer, TestProvider, POPUP_READ } from "./stub-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";
const BOARD = `conversation:${LEAD}`;
const BRANCH = "workstation/remove-devtool-inspector-5b5d02";
/** The hold's prompt as the harness writes it for a run already on a PR: the settle text, then the whole brief. */
const PROMPT = "The run's work is already on pull request #6030, open from workstation/remove-devtool-inspector-5b5d02. Nothing is left to push: accept to settle the task.\n\n" +
  "Asked: Remove the DevTool inspector placeholder from the right sidebar.";

/** A held read: `release` lets it answer. */
function gate() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  return { held, release };
}

/**
 * Lead's coding task on Cursor, finished and waiting for your review of stop `stop-1`, over a host whose
 * open-task read and run-session history read each wait for the test. With `review: false` the run's
 * session holds no review stop, only its last message.
 */
function openReview({ review = true } = {}) {
  const detail = gate();
  const history = gate();
  const data = { branch: BRANCH, commits: 1, subjects: ["Remove the inspector placeholder"], checks: null, lands: [], landFailed: null, answer: "Removed the placeholder." };
  const items: unknown[] = [{ id: "s1", type: "message", role: "assistant", status: "completed", requestId: "q1", itemIndex: 0, ts: 1, content: [{ type: "output_text", text: "Removed the placeholder." }] }];
  if (review) items.push({ id: "item-stop-1", type: "suspension", suspensionId: "stop-1", kind: "review", status: "pending", requestId: "q1", itemIndex: 1, ts: 2, data });
  const server = stubServer({
    board: {
      [BOARD]: [
        codingTask({ id: "t1", assignee: "teammates.cursor", harness: "cursor", title: "Remove DevTool inspector placeholder", status: "running", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, asks: [hold("review", PROMPT, { id: "stop-1" })] }),
      ],
    },
    items: { "run-1": items },
    detailWait: () => detail.held,
    historyWait: (sessionId) => (sessionId === "run-1" ? history.held : Promise.resolve()),
  });
  window.history.replaceState(null, "", `/?worker=${LEAD}&session=${BOARD}&task=t1`);
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={server.client}>
      <App />
    </TestProvider>,
  );
  return { server, detail, history };
}

/** Nothing of the hold's prompt, and no "Starting on" line for a run that already finished, in `shown` (the popup, or the feed's card). */
function expectNoFlash(shown: HTMLElement) {
  expect(shown.textContent).not.toContain("Nothing is left to push");
  expect(shown.textContent).not.toContain("Asked: Remove the DevTool");
  expect(shown.textContent).not.toMatch(/Starting on/);
}

describe("a task waiting for your review opens on the review's shape, not its raw prompt", () => {
  it("draws a review skeleton while the review loads, reads the run's history beside the task's own read, then shows the review", async () => {
    const { server, detail, history } = openReview();
    const popup = await screen.findByRole("dialog", {}, POPUP_READ);
    // The feed's card waits on the same history: a placeholder where its review goes, not the prompt.
    const card = () => document.querySelector<HTMLElement>("[data-hold-ask]")!;
    await waitFor(() => expect(card().querySelector("[data-review-loading]")).not.toBeNull(), POPUP_READ);
    expectNoFlash(card());
    // Its Accept holds its place from the start: one coming in later would push Open away from a press already on its way, and take it.
    const accept = () => within(card()).getByRole("button", { name: "Accept: Remove DevTool inspector placeholder", hidden: true }) as HTMLButtonElement;
    expect(accept().disabled).toBe(true);
    // The conversation's board read already names the run session, so the popup reads its history (every item type;
    // the feed's card reads only review stops) while the task's own read is still out.
    await waitFor(() => expect(server.historyReads).toContainEqual({ sessionId: "run-1", itemTypes: null }), POPUP_READ);
    await within(popup).findByTestId("review-skeleton", {}, POPUP_READ);
    expectNoFlash(popup);

    // The task's own read lands; the run's history is still out. Still the skeleton, and the foot can't answer yet.
    detail.release();
    await within(popup).findByRole("region", { name: "Your review" }, POPUP_READ);
    expect(within(popup).getByTestId("review-skeleton")).toBeTruthy();
    expectNoFlash(popup);
    const foot = within(popup).getByRole("region", { name: "Your review" });
    expect((within(foot).getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(true);
    expect(foot.textContent).toContain("Loading the review…");

    // The history lands: the structured review replaces the skeleton, its branch at its place, and Accept answers it.
    history.release();
    await waitFor(() => expect(popup.querySelector("[data-review-body]")).not.toBeNull(), POPUP_READ);
    expect(within(popup).queryByTestId("review-skeleton")).toBeNull();
    expect(popup.querySelector("[data-review-commits] summary")?.textContent).toBe("1 commit");
    expect(popup.querySelector("[data-place-branch]")?.getAttribute("title")).toBe(BRANCH);
    expect((within(foot).getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(false);
    expectNoFlash(popup);
    await waitFor(() => expect(card().querySelector("[data-review-loading]")).toBeNull(), POPUP_READ);
    expect(accept().disabled).toBe(false);
    expectNoFlash(card());
  }, 20_000);

  it("control: a run whose session holds no review folds the hold's prompt once its history is read", async () => {
    const { detail, history } = openReview({ review: false });
    detail.release();
    const popup = await screen.findByRole("dialog", {}, POPUP_READ);
    await within(popup).findByRole("region", { name: "Your review" }, POPUP_READ);
    expectNoFlash(popup);
    history.release();
    const folded = (await waitFor(() => {
      const found = popup.querySelector("[data-review-prompt]");
      expect(found).not.toBeNull();
      return found;
    }, POPUP_READ)) as HTMLDetailsElement;
    // Folded: there to open, not the review's body.
    expect(folded.tagName).toBe("DETAILS");
    expect(folded.open).toBe(false);
    expect(folded.textContent).toContain("Nothing is left to push");
    expect(within(popup).queryByTestId("review-skeleton")).toBeNull();
  }, 20_000);
});
