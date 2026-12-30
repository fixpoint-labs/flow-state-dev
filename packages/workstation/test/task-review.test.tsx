// @vitest-environment happy-dom
/**
 * A coding task's review, as the popup draws it from the run's report: each
 * check shows how it ended and offers the next step, what is worth knowing
 * beyond the change can become a follow-up. No score or verdict of its own
 * sits on top. The same body draws a finished task's kept result, so a task
 * with a pull request open shows what it did, not only that it opened one.
 *
 * Red states this guards: a check's next step that sends on its own rather
 * than filling the box; a result missing because no review waits on you.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { runReport, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appendRequest, CompactReport, openCheckRequests } from "../src/components/task-parts";
import { ReviewBody, shownResult } from "../src/components/TaskReview";
import { codingTask } from "./stub-server";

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
  branch: "workstation/t1/add-conversation-day-dividers-f39edc",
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
  files: [{ path: "packages/workstation/src/lib/days.ts", added: 40, removed: 0 }],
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

describe("a finished task's kept result", () => {
  const kept = { answer: ANSWER, answerCut: false, report: runReport(ANSWER), branch: "workstation/t1/days", checks: review().checks, screenshots: null };
  const task = codingTask({ id: "t1", status: "waiting", pullRequests: [7], result: kept });
  const changes = {
    diff: { verified: true, files: [{ path: "a.ts", added: 1, removed: 0 }], fileCount: 1, added: 1, removed: 0 },
    commits: { verified: true, count: 2, subjects: ["one", "two"], log: null },
  } as unknown as Parameters<typeof shownResult>[2];

  it("draws the same body as a review: its words, its checks, its files and its commits, with no review waiting on you", () => {
    const { container } = render(<ReviewBody review={shownResult(task, undefined, changes)!} />);
    expect(screen.getByRole("region", { name: "What changed" }).textContent).toContain("Adds day dividers");
    expect(container.querySelector("[data-check][data-recorded]")?.getAttribute("data-check")).toBe("passed");
    expect(screen.getByRole("region", { name: "Files" }).textContent).toContain("1 file");
    expect(container.querySelector("[data-review-commits]")?.textContent).toContain("2 commits");
  });

  it("leaves out files and commits its checkout couldn't show for sure, rather than show another branch's", () => {
    const unsure = { diff: { ...changes!.diff!, verified: false }, commits: { ...changes!.commits!, verified: false } } as typeof changes;
    expect(shownResult(task, undefined, unsure)).toMatchObject({ files: null, fileCount: null, commits: null, subjects: [] });
  });

  it("shows the review it waits on, never an older kept result", () => {
    const waiting = review({ answer: "The newer round." });
    expect(shownResult(task, waiting, changes)).toBe(waiting);
  });

  it("falls back to the answer alone for a task that ended before results were kept; nothing before a run finished", () => {
    const old = codingTask({ id: "t2", status: "done", detail: { answer: "Fixed it.", answerCut: false } });
    expect(shownResult(old, undefined, undefined)).toMatchObject({ answer: "Fixed it.", checks: null, screenshots: null });
    expect(shownResult(codingTask({ id: "t3", status: "running" }), undefined, undefined)).toBeUndefined();
  });
});

describe("an open check's request, for the box's chips", () => {
  const requests = (answer: string) => openCheckRequests(review({ answer, report: runReport(answer), checks: null }));

  it("is offered for each failed or not-done check, a failure first, and for none that passed", () => {
    const answer = ANSWER.replace("- passed: `pnpm typecheck` — no errors", "- failed: `pnpm lint` — 2 errors");
    expect(requests(answer)).toEqual([
      { label: "Fix pnpm lint", text: "Fix the failing check: pnpm lint (2 errors)" },
      { label: "Do visual check", text: "Do this check: visual check (neither app was opened in a browser)" },
    ]);
    expect(requests("## What changed\nA.\n\n## Checks\n- passed: pnpm test")).toEqual([]);
    expect(openCheckRequests(undefined)).toEqual([]);
  });

  // A run's check title can carry Markdown, ids and asides; the chip shows none of it, the request keeps all of it.
  it("labels a chip in a few plain words, and asks with the whole title", () => {
    const [ci, visual] = requests("## What changed\nA.\n\n## Checks\n- failed: CI **Testbed E2E (Playwright)** (job 144730869382; outside types.ts scope) — timed out\n- not done: [Visual check](https://example.com) of the very long settings page in both of the themes — skipped");
    expect([ci!.label, visual!.label]).toEqual(["Fix CI Testbed E2E", "Do Visual check of the very long…"]);
    expect(ci!.text).toBe("Fix the failing check: CI **Testbed E2E (Playwright)** (job 144730869382; outside types.ts scope) (timed out)");
  });

  // Check names are often commands and paths: underscores in them stay (only `**` and `~~` count as marks), a nested aside leaves no stray bracket,
  // and a title that is all aside still says what to fix rather than a bare verb.
  it("keeps identifiers whole, cuts nested asides cleanly, and never leaves a bare verb", () => {
    const labels = requests("## What changed\nA.\n\n## Checks\n- failed: vitest src/__tests__ — 1 failing\n- failed: E2E (outer (inner) tail) — red\n- failed: [(job 1447)](https://ci.example/1447) — red\n- not done: ~~old~~ check").map((request) => request.label);
    expect(labels).toEqual(["Fix vitest src/__tests__", "Fix E2E", "Fix (job 1447)", "Do old check"]);
  });

  it("is added only when no line of the words is it: a longer request holding it doesn't count", () => {
    expect(appendRequest("Do this check: lint docs", "Do this check: lint")).toBe("Do this check: lint docs\nDo this check: lint");
    expect(appendRequest("Keep it short.\n Do this check: lint ", "Do this check: lint")).toBe("Keep it short.\n Do this check: lint ");
    expect(appendRequest("  ", "Do this check: lint")).toBe("Do this check: lint");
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
    "- passed: pnpm test in packages/workstation — 478 tests passed",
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
