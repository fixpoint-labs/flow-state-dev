// @vitest-environment happy-dom
/**
 * A coding task's review, as the popup draws it from the run's report: each
 * check shows how it ended and offers the next step, what is worth knowing
 * beyond the change can become a follow-up, and the foot lands the work or
 * sends it back. No score or verdict of its own sits on top.
 *
 * Red states this guards: a check's next step that
 * sends on its own rather than filling the compose box; a landing that drops
 * the note; a Done hidden in a menu, or missing in a state of the review.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { runReport, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appendRequest, CompactReport, landHint, ReviewBody, ReviewFooter, reviewChoices } from "../src/components/TaskReview";
import type { ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";

afterEach(cleanup);

const ANSWER = [
  "## What changed",
  "Adds day dividers to the conversation.",
  "",
  "## Checks",
  "- passed: `pnpm typecheck` — no errors",
  "- pre-existing: vitest packages/shift-manager — 21 failures, same without the change",
  "- not done: visual check — neither app was opened in a browser",
  "",
  "## Worth knowing",
  "- days.ts is duplicated in both apps.",
].join("\n");

const review = (over: Partial<ReviewDetail> = {}): ReviewDetail => ({
  branch: "teammates/t1/add-conversation-day-dividers-f39edc",
  commits: 1,
  subjects: ["feat: day dividers"],
  checks: [{ command: "pnpm test", exitCode: 0, timedOut: false, skipped: false, durationMs: 4200, tail: "ok" }],
  lands: ["pull-request", "merge"],
  landFailed: null,
  landAttempts: [],
  goal: "Add a day break to the conversation lists.",
  answer: ANSWER,
  // As harness-manager's `reviewDetail` reads it: the app never parses the answer.
  report: runReport(ANSWER),
  pullRequests: [],
  round: null,
  files: [{ path: "packages/teammates/src/lib/days.ts", added: 40, removed: 0 }],
  fileCount: 1,
  added: 40,
  removed: 0,
  ...over,
});

describe("the review's body", () => {
  it("shows every screen the run changed, before and after, changed ones first, under Screenshots", () => {
    const screenshots = {
      screens: [
        { name: "sidebar", change: "changed" as const, before: "fsd-blob:b_sidebar01", after: "fsd-blob:b_sidebar02" },
        { name: "conversation", change: "unchanged" as const, before: "fsd-blob:b_convers01", after: "fsd-blob:b_convers01" },
      ],
      leftOut: 0,
      problem: null,
    };
    const { container } = render(<ReviewBody review={review({ screenshots })} />);
    const section = screen.getByText("Screenshots").closest("section") ?? container;
    expect([...section.querySelectorAll("[data-screenshot-pair]")].map((pair) => pair.getAttribute("data-screenshot-pair"))).toEqual(["sidebar", "conversation"]);
    expect(screen.getByRole("img", { name: "sidebar, after" }).getAttribute("src")).toBe("/api/flows/blobs/b_sidebar02");
  });

  it("says why a run has no screenshots, and says nothing for a run that took none", () => {
    render(<ReviewBody review={review({ screenshots: { screens: [], leftOut: 0, problem: "the capture ran out of time" } })} />);
    expect(screen.getByText("No screenshots: the capture ran out of time")).toBeTruthy();
    cleanup();
    render(<ReviewBody review={review()} />);
    expect(screen.queryByText("Screenshots")).toBeNull();
  });

  it("leads with what changed, from the run's report", () => {
    render(<ReviewBody review={review()} />);
    expect(screen.getByRole("region", { name: "What changed" }).textContent).toContain("Adds day dividers to the conversation.");
    // The report's own headings aren't drawn again as text.
    expect(screen.getByRole("region", { name: "What changed" }).textContent).not.toContain("## Checks");
  });

  it("lists the checks the harness ran, marked as recorded, then the run's, each with how it ended", () => {
    render(<ReviewBody review={review()} onDraft={() => {}} />);
    const checks = screen.getByRole("region", { name: "Checks" });
    const lines = [...checks.querySelectorAll("[data-check]")];
    expect(lines.map((l) => l.getAttribute("data-check"))).toEqual(["passed", "passed", "pre-existing", "not done"]);
    expect(lines[0]!.getAttribute("data-recorded")).toBe("true");
    expect(lines[0]!.textContent).toMatch(/Project check · passed · 4\.2s/);
    expect(lines[2]!.textContent).toMatch(/Pre-existing$/);
  });

  it("puts a not-done check's request in the compose box rather than sending it", () => {
    const onDraft = vi.fn();
    render(<ReviewBody review={review()} onDraft={onDraft} />);
    fireEvent.click(screen.getByRole("button", { name: "Request check" }));
    expect(onDraft).toHaveBeenCalledWith("Do this check: visual check (neither app was opened in a browser)");
  });

  it("offers a follow-up for each thing worth knowing, only where someone can take it", () => {
    const onFollowUp = vi.fn();
    const { rerender } = render(<ReviewBody review={review()} onFollowUp={onFollowUp} />);
    const notes = screen.getByRole("region", { name: "Worth knowing" });
    fireEvent.click(within(notes).getByRole("button", { name: "Create follow-up" }));
    expect(onFollowUp).toHaveBeenCalledWith("days.ts is duplicated in both apps.");
    rerender(<ReviewBody review={review()} />);
    expect(screen.queryByRole("button", { name: "Create follow-up" })).toBeNull();
  });

  it("shows an answer without the report's headings whole, as What changed, with only the checks the harness ran", () => {
    render(<ReviewBody review={review({ answer: "Fixed the typo in README.md.", report: null })} />);
    expect(screen.getByRole("region", { name: "What changed" }).textContent).toContain("Fixed the typo in README.md.");
    expect(screen.queryByRole("region", { name: "Worth knowing" })).toBeNull();
    expect([...screen.getByRole("region", { name: "Checks" }).querySelectorAll("[data-check]")].map((l) => l.getAttribute("data-recorded"))).toEqual(["true"]);
  });

  it("draws the report it is handed, never the answer's own Markdown: a lead and a Next steps the run wrote show too", () => {
    const answer = `Fixed the build.\n\n${ANSWER}\n\n## Next steps\nRestart the dev server.`;
    const { container } = render(<ReviewBody review={review({ answer, report: runReport(answer) })} />);
    const parts = [...container.querySelectorAll("[data-report-part]")].map((part) => part.getAttribute("data-report-part"));
    expect(parts).toEqual(["lead", "changed", "checks", "notes", "extra"]);
    expect(container.textContent).toContain("Restart the dev server.");
    expect(container.textContent).not.toContain("## ");
  });

  it("says which range a round's files and commits count, and the commits add up to the branch's", () => {
    // The task's header counts the whole branch; a round's body that showed only
    // its own commits beside the branch's files read as two numbers that disagree.
    render(<ReviewBody review={review({ commits: 7, subjects: ["fix: a", "fix: b", "fix: c"], round: { commits: 3, subjects: ["fix: a", "fix: b", "fix: c"] } })} />);
    expect(screen.getByText("Files on the branch")).toBeTruthy();
    expect(document.querySelector("[data-review-commits]")?.textContent).toContain("3 commits this round, 4 earlier on the branch");
  });
});

describe("the review's top", () => {
  it("opens on the run's report, with no score or verdict card above it", () => {
    const { container } = render(<ReviewBody review={review()} />);
    expect(container.querySelector('[aria-label="Verdict"]')).toBeNull();
    expect(container.querySelector("[data-ring]")).toBeNull();
    expect(container.textContent).not.toMatch(/confidence|judge/i);
  });
});

/** The footer with its compose box's words held, as the popup holds them. */
function Footer({ detail, answer }: { detail: ReviewDetail; answer: (a: ReviewAnswer) => Promise<void> }) {
  const [words, setWords] = useState("");
  return <ReviewFooter review={detail} words={words} setWords={setWords} answer={answer} unanswerable={null} holdId="stop-1" />;
}

describe("the review's foot", () => {
  it("lands the work with the note as its words", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review()} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    fireEvent.change(within(foot).getByLabelText("Note for the run"), { target: { value: "Squash first." } });
    fireEvent.click(within(foot).getByRole("button", { name: "Open pull request" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted", land: "pull-request", words: "Squash first." });
  });

  it("sends Request changes with the box's words", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review({ lands: [] })} answer={answer} />);
    fireEvent.change(screen.getByLabelText("Note for the run"), { target: { value: "Open it in a browser." } });
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenCalledWith({ verdict: "revise", words: "Open it in a browser." });
  });

  // FIX-2920: a run that opened its own pull request (#5661) was still offered "Open pull request", beside a header
  // linking #5661. Its land goes onto that pull request, so the footer says so and links it, and never offers a second.
  it("offers the pull request already open from the branch, not a new one, and lands onto it", async () => {
    const answer = vi.fn(async () => {});
    const pr = { number: 5661, url: "https://github.com/acme/widgets/pull/5661" };
    render(<Footer detail={review({ pullRequests: [pr], openPullRequest: pr })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(within(foot).queryByRole("button", { name: /Open pull request/ })).toBeNull();
    expect(within(foot).getByRole("link", { name: "View PR #5661" }).getAttribute("href")).toBe(pr.url);
    expect(foot.querySelector("[data-land-hint]")?.textContent).not.toContain("Opens a PR");
    fireEvent.click(within(foot).getByRole("button", { name: "Push to PR #5661" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted", land: "pull-request" });
  });

  // The work was already on #5659, from the branch the checkout moved to, yet the footer still led with
  // "Open pull request". With the pull request the work is on, it names it and its state, and never offers a second.
  it("names the pull request the work is already on, with its state, and never offers to open another", () => {
    const pr = { number: 5659, url: "https://github.com/acme/widgets/pull/5659" };
    for (const state of ["open", "merged", "closed"] as const) {
      const { unmount } = render(<Footer detail={review({ lands: ["merge"], pullRequests: [pr], openPullRequest: null, pullRequest: { ...pr, state } })} answer={async () => {}} />);
      const foot = screen.getByRole("region", { name: "Your review" });
      expect(within(foot).queryByRole("button", { name: /pull request|Push/ })).toBeNull();
      expect(within(foot).getByRole("link", { name: `PR #5659 · ${state}` }).getAttribute("href")).toBe(pr.url);
      expect(foot.querySelector("[data-land-hint]")?.textContent).not.toContain("Opens a PR");
      unmount();
    }
  });

  // The review's link comes from the run, which an agent can steer.
  it("names a pull request whose link isn't a github.com one, and links it nowhere", () => {
    const pr = { number: 5659, url: "https://evil.example/acme/widgets/pull/5659" };
    for (const state of [null, "open"] as const) {
      const { unmount } = render(<Footer detail={review({ pullRequests: [pr], openPullRequest: pr, pullRequest: state === null ? null : { ...pr, state } })} answer={async () => {}} />);
      const foot = screen.getByRole("region", { name: "Your review" });
      expect(foot.querySelector("[data-open-pull-request]")?.textContent).toBe(state === null ? "PR #5659" : "PR #5659 · open");
      expect(within(foot).queryByRole("link")).toBeNull();
      unmount();
    }
  });

  it("labels the push onto the open pull request the work is on Push update, and lands onto it", async () => {
    const answer = vi.fn(async () => {});
    const pr = { number: 5661, url: "https://github.com/acme/widgets/pull/5661" };
    render(<Footer detail={review({ pullRequests: [pr], openPullRequest: pr, openPullRequestTip: "ahead", pullRequest: { ...pr, state: "open" } })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(within(foot).queryByRole("button", { name: /Open pull request/ })).toBeNull();
    expect(within(foot).getByRole("link", { name: "PR #5661 · open" }).getAttribute("href")).toBe(pr.url);
    fireEvent.click(within(foot).getByRole("button", { name: "Push update" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted", land: "pull-request" });
  });

  // The run pushed its branch to #5809 itself, and the foot still offered "Push to PR #5809" and "Merge locally":
  // a push that would do nothing, with nothing saying the work was already there.
  it("offers no push when the work is already on the open pull request: says so, links it, and settles with Done", async () => {
    const answer = vi.fn(async () => {});
    const pr = { number: 5809, url: "https://github.com/acme/widgets/pull/5809" };
    render(<Footer detail={review({ lands: [], pullRequests: [pr], openPullRequest: pr, openPullRequestTip: "pushed" })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(within(foot).queryByRole("button", { name: /Push to PR/ })).toBeNull();
    expect(within(foot).queryByRole("button", { name: /Merge locally/ })).toBeNull();
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("Work is on PR #5809");
    expect(within(foot).getByRole("link", { name: "View PR #5809" }).getAttribute("href")).toBe(pr.url);
    fireEvent.click(within(foot).getByRole("button", { name: "Done" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted" });
  });

  it("says the open pull request has commits the branch lacks, rather than offer a blind push", () => {
    const pr = { number: 5809, url: "https://github.com/acme/widgets/pull/5809" };
    render(<Footer detail={review({ lands: [], openPullRequest: pr, openPullRequestTip: "diverged" })} answer={vi.fn(async () => {})} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(within(foot).queryByRole("button", { name: /Push to PR/ })).toBeNull();
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("PR #5809 has commits");
  });

  it("says what the primary button does, and what is still open", () => {
    expect(landHint("pull-request", { branch: "a/b", commits: 1 }, 1)).toBe("Opens a PR from …/b, with the goal, commits and checks as its description. 1 check is still open.");
    expect(landHint(null, { branch: null, commits: 1 }, 0)).toBe("Done completes the task; the branch stays as it is.");
  });
});

// FIX-3032: the foot drew Request changes and Done side by side, both live once the box held words, and a check's
// request was put in the box for you, which a one-action foot would read as Request changes before you typed.
describe("the review's foot offers one action", () => {
  const note = () => screen.getByLabelText("Note for the run") as HTMLTextAreaElement;
  const has = (name: string) => screen.queryByRole("button", { name }) !== null;

  it.each<[string, Partial<ReviewDetail>, string]>([
    ["no way to land", { lands: [] }, "Done"],
    ["ways to land beside it", {}, "Done (keep branch)"],
  ])("Done while the box is empty, Request changes once it has words, Done again once cleared: %s", async (_, over, done) => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review(over)} answer={answer} />);
    expect(note().value).toBe("");
    expect([has(done), has("Request changes")]).toEqual([true, false]);
    // Spaces are not a note.
    fireEvent.change(note(), { target: { value: "   " } });
    expect([has(done), has("Request changes")]).toEqual([true, false]);
    fireEvent.change(note(), { target: { value: "Open it in a browser." } });
    expect([has(done), has("Request changes")]).toEqual([false, true]);
    fireEvent.change(note(), { target: { value: "" } });
    expect([has(done), has("Request changes")]).toEqual([true, false]);
    fireEvent.change(note(), { target: { value: "Open it in a browser." } });
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "revise", words: "Open it in a browser." });
  });

  it("offers an open check's request as a chip, failure first; the box starts empty and a chip fills it, flipping Done to Request changes", () => {
    const answer = ANSWER.replace("- passed: `pnpm typecheck` — no errors", "- failed: `pnpm lint` — 2 errors");
    render(<Footer detail={review({ lands: [], answer, report: runReport(answer) })} answer={vi.fn(async () => {})} />);
    expect(note().value).toBe("");
    expect(has("Done")).toBe(true);
    const chips = within(screen.getByRole("group", { name: "Suggested changes" })).getAllByRole("button");
    // The chip shows a short label; the whole request is what a click pastes.
    expect(chips.map((chip) => chip.textContent)).toEqual(["Fix pnpm lint", "Do visual check"]);
    fireEvent.click(chips[1]!);
    expect(note().value).toBe("Do this check: visual check (neither app was opened in a browser)");
    expect([has("Done"), has("Request changes")]).toEqual([false, true]);
    // A chip in the box is gone; the other adds its request under the first.
    expect(has("Do visual check")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Fix pnpm lint" }));
    expect(note().value).toBe("Do this check: visual check (neither app was opened in a browser)\nFix the failing check: pnpm lint (2 errors)");
    expect(screen.queryByRole("group", { name: "Suggested changes" })).toBeNull();
  });

  // A run's check title can carry Markdown, ids and asides; the chip shows none of it, the pasted request keeps all of it.
  it("labels a chip in a few plain words, and pastes the whole request", () => {
    const answer = "## What changed\nA.\n\n## Checks\n- failed: CI **Kitchen-sink E2E (Playwright)** (job 144730869382; outside types.ts scope) — timed out\n- not done: [Visual check](https://example.com) of the very long settings page in both of the themes — skipped";
    render(<Footer detail={review({ lands: [], answer, report: runReport(answer) })} answer={vi.fn(async () => {})} />);
    const chips = within(screen.getByRole("group", { name: "Suggested changes" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Fix CI Kitchen-sink E2E", "Do Visual check of the very long…"]);
    for (const chip of chips) expect(chip.textContent!.length).toBeLessThanOrEqual(40);
    fireEvent.click(chips[0]!);
    expect(note().value).toBe("Fix the failing check: CI **Kitchen-sink E2E (Playwright)** (job 144730869382; outside types.ts scope) (timed out)");
  });

  // Check names are often commands and paths: underscores in them stay (only `**` and `~~` count as marks), a nested aside leaves no stray bracket,
  // and a title that is all aside still says what to fix rather than a bare verb.
  it("keeps identifiers whole, cuts nested asides cleanly, and never leaves a bare verb", () => {
    const answer = "## What changed\nA.\n\n## Checks\n- failed: vitest src/__tests__ — 1 failing\n- failed: E2E (outer (inner) tail) — red\n- failed: [(job 1447)](https://ci.example/1447) — red\n- not done: ~~old~~ check";
    render(<Footer detail={review({ lands: [], answer, report: runReport(answer) })} answer={vi.fn(async () => {})} />);
    const chips = within(screen.getByRole("group", { name: "Suggested changes" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Fix vitest src/__tests__", "Fix E2E", "Fix (job 1447)", "Do old check"]);
  });

  it("adds a request only when no line of the note is it: a longer request holding it doesn't count", () => {
    expect(appendRequest("Do this check: lint docs", "Do this check: lint")).toBe("Do this check: lint docs\nDo this check: lint");
    expect(appendRequest("Keep it short.\n Do this check: lint ", "Do this check: lint")).toBe("Keep it short.\n Do this check: lint ");
    expect(appendRequest("  ", "Do this check: lint")).toBe("Do this check: lint");
  });

  it("control: no open check, no chips", () => {
    const answer = "## What changed\nA.\n\n## Checks\n- passed: pnpm test";
    render(<Footer detail={review({ lands: [], answer, report: runReport(answer) })} answer={vi.fn(async () => {})} />);
    expect(screen.queryByRole("group", { name: "Suggested changes" })).toBeNull();
  });
});

// FIX-3023: Jake marked tasks done through "Accept without landing", hidden in the main button's menu, and the
// foot offered landing actions that didn't fit the task's state. Done is now in view in every state, with no menu.
describe("the review's foot, state by state", () => {
  const pr = { number: 5809, url: "https://github.com/acme/widgets/pull/5809" };
  // The foot's answers, not the suggestion chips above them.
  const buttonsOf = (foot: HTMLElement) => within(foot).getAllByRole("button").filter((b) => !b.hasAttribute("data-suggestion")).map((b) => b.textContent);

  it("PR open and it already holds the work: Done leads, no landing, and no menu", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review({ lands: [], pullRequests: [pr], openPullRequest: pr, openPullRequestTip: "pushed", pullRequest: { ...pr, state: "open" } })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(within(foot).getByRole("button", { name: "Done" }).className).toContain("bg-primary");
    expect(within(foot).queryByRole("button", { name: /Open pull request|Merge locally|Push/ })).toBeNull();
    expect(within(foot).queryByRole("button", { name: "More ways to accept" })).toBeNull();
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("Work is on PR #5809");
    fireEvent.click(within(foot).getByRole("button", { name: "Done" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted" });
  });

  it("no PR, the branch has commits: Open pull request leads; Merge locally and Done (keep branch) beside it", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review()} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Merge locally", "Done (keep branch)", "Open pull request"]);
    expect(within(foot).getByRole("button", { name: "Open pull request" }).className).toContain("bg-primary");
    expect(within(foot).queryByRole("button", { name: "Close task now" })).toBeNull();
    fireEvent.click(within(foot).getByRole("button", { name: "Done (keep branch)" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted" });
  });

  it("PR open, the branch ahead of it: Push to PR #N leads, Done beside it, and Close task now doesn't wait on the PR", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review({ lands: ["pull-request"], pullRequests: [pr], openPullRequest: pr, openPullRequestTip: "ahead", awaitsPullRequests: true })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Done", "Push to PR #5809", "Close task now"]);
    expect(within(foot).getByRole("link", { name: "View PR #5809" })).toBeTruthy();
    fireEvent.click(within(foot).getByRole("button", { name: "Close task now" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted", close: true });
  });

  // Done waits on a PR only on a host whose run waits on its pull requests; elsewhere Done already completes the
  // task, so offering Close task now, or saying Done waits, would be wrong.
  it("a host whose run doesn't wait on its PR: Done completes the task, and no Close task now", () => {
    render(<Footer detail={review({ lands: [], pullRequests: [pr], openPullRequest: pr, openPullRequestTip: "pushed", awaitsPullRequests: false })} answer={vi.fn(async () => {})} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Done"]);
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("Work is on PR #5809; nothing is left to push. Done completes the task.");
  });

  // The run opened its PR on a branch it switched to, or an earlier run did: no PR is the branch's, but the task
  // waits on its own, so Done says so and Close task now is offered.
  it("a task PR that isn't the branch's: Done waits on it, and Close task now is offered", async () => {
    const answer = vi.fn(async () => {});
    render(<Footer detail={review({ lands: ["pull-request", "merge"], pullRequests: [pr], openPullRequest: null, pullRequest: null, awaitsPullRequests: true })} answer={answer} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Merge locally", "Done", "Open pull request", "Close task now"]);
    fireEvent.click(within(foot).getByRole("button", { name: "Close task now" }));
    await screen.findByRole("status");
    expect(answer).toHaveBeenLastCalledWith({ verdict: "accepted", close: true });
  });

  it("several task PRs and none the branch's: names the newest, as the manager reads the work", () => {
    const older = { number: 10, url: "https://github.com/o/r/pull/10" };
    const newer = { number: 12, url: "https://github.com/o/r/pull/12" };
    render(
      <Footer
        detail={review({ lands: [], pullRequests: [older, newer], openPullRequest: null, pullRequest: null, awaitsPullRequests: true })}
        answer={vi.fn(async () => {})}
      />,
    );
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("Work is on PR #12.");
    expect(within(foot).getByRole("button", { name: "Close task now" }).getAttribute("title")).toContain("#12");
  });

  it("PR merged: says so, Done, and nothing to land or wait on", () => {
    render(<Footer detail={review({ lands: [], pullRequests: [pr], pullRequest: { ...pr, state: "merged" } })} answer={vi.fn(async () => {})} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Done"]);
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("PR #5809 merged.");
  });

  it("no changes: says so, and Done", () => {
    render(<Footer detail={review({ lands: [], commits: 0 })} answer={vi.fn(async () => {})} />);
    const foot = screen.getByRole("region", { name: "Your review" });
    expect(buttonsOf(foot)).toEqual(["Done"]);
    expect(foot.querySelector("[data-land-hint]")?.textContent).toContain("No changes.");
  });
});

// FIX-3027. The popup's foot and the conversation's card read this one rule, so they can't disagree on whether Done leads.
describe("what a review offers", () => {
  it("leads with Done only when there is no way to land", () => {
    expect(reviewChoices(review({ lands: [] }))).toMatchObject({ ordered: [], primary: null, doneLeads: true });
    expect(reviewChoices(undefined)).toMatchObject({ primary: null, doneLeads: true, open: 0 });
  });

  it("keeps the push in front when the work is on a pull request an earlier accept landed on, even with nothing new on it", () => {
    // The server offers the push for a task's own pull request whatever its tip; the card used to read the tip alone and show Done.
    const pr = { number: 5809, url: "https://github.com/fixpoint-labs/flow-state-dev/pull/5809" };
    const choices = reviewChoices(review({ lands: ["pull-request"], openPullRequest: pr, openPullRequestTip: "pushed" }));
    expect(choices).toMatchObject({ primary: "pull-request", doneLeads: false });
  });

  it("puts a failed landing first, as Retry, even when nothing else is offered", () => {
    const choices = reviewChoices(review({ lands: ["merge"], landFailed: { land: "pull-request", message: "push rejected" } }));
    expect(choices.ordered).toEqual(["pull-request", "merge"]);
    expect(reviewChoices(review({ lands: [], landFailed: { land: "merge", message: "conflict" } }))).toMatchObject({ primary: "merge", doneLeads: false });
  });

  it("counts the checks still failed or not done", () => {
    // ANSWER has one not-done check; the harness's pnpm test passed.
    expect(reviewChoices(review()).open).toBe(1);
  });
});

describe("a run's report in a card", () => {
  const LONG = [
    "Done. The answer cards now read as cards.",
    "",
    "## What changed",
    "Compacts the run's answer.",
    "",
    "## Checks",
    "- passed: pnpm test in packages/teammates — 478 tests passed",
    "- not done: visual check — no browser opened",
    "",
    "## Worth knowing",
    "- `days.ts` is duplicated in both apps.",
    "",
    "## Next steps",
    "Restart the dev server.",
  ].join("\n");

  it("is the report compact, in the answer's order, the checks the harness ran first, with no document heading", () => {
    const recorded = [{ command: "pnpm typecheck", exitCode: 1, timedOut: false, skipped: false, durationMs: 3100, tail: "error TS2322" }];
    const { container } = render(<CompactReport report={runReport(LONG)} checks={recorded} answer={LONG} />);
    expect(container.querySelector("[data-run-report]")?.getAttribute("data-run-report")).toBe("compact");
    expect([...container.querySelectorAll("[data-report-part]")].map((part) => part.getAttribute("data-report-part"))).toEqual(["lead", "changed", "checks", "notes", "extra"]);
    expect([...container.querySelectorAll("[data-check]")].map((l) => [l.getAttribute("data-check"), l.hasAttribute("data-recorded")])).toEqual([
      ["failed", true],
      ["passed", false],
      ["not done", false],
    ]);
    // Compact: no next steps, and a failed check's output stays folded.
    expect(container.querySelector("button[aria-label='Create follow-up']")).toBeNull();
    expect(container.textContent).not.toContain("error TS2322");
    expect(container.querySelector("h1, h2")).toBeNull();
    expect(container.textContent).not.toContain("## ");
  });

  it("is the answer as compact Markdown when harness-manager read no report from it, and nothing for neither", () => {
    const { container, unmount } = render(<CompactReport report={null} answer={"Fixed **two** things:\n\n# Done\n\n- one\n- two"} />);
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelector("[data-run-report]")).toBeNull();
    expect(screen.queryByRole("region", { name: "Checks" })).toBeNull();
    unmount();
    expect(render(<CompactReport report={null} answer={null} />).container.textContent).toBe("");
  });
});
