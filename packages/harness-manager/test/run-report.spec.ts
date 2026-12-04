/**
 * A coding run's report, read back out of its answer, so a review card can
 * draw each check as a check and each note as a note. The brief asks for the
 * headings (`codingBrief`); this reads what a run wrote under them, and leaves
 * an answer that didn't follow them to be shown whole.
 */
import { describe, expect, it } from "vitest";
import { codingBrief } from "../src/coding-brief";
import { RUN_REPORT_ASK, runReport } from "../src/run-report";

const REPORT = [
  "I added the day dividers.",
  "",
  "## What changed",
  "Adds day dividers to both conversations.",
  "",
  "- **Logic**: a small pure helper,",
  "  `src/lib/days.ts`.",
  "",
  "## Checks",
  "- passed: `pnpm typecheck` — no errors",
  "- **Failed**: vitest labs/teammates — 2 failing",
  "- pre-existing: vitest packages/shift-manager — 21 failures, same without the change",
  "- not done: visual check — no browser here",
  "- ran the linter",
  "",
  "## Worth knowing",
  "- days.ts is duplicated in both apps.",
  "- Codex is signed out on this machine.",
].join("\n");

describe("runReport", () => {
  it("reads What changed, each check with how it ended, and each note", () => {
    const report = runReport(REPORT)!;
    expect(report.changed).toBe("Adds day dividers to both conversations.\n\n- **Logic**: a small pure helper,\n  `src/lib/days.ts`.");
    expect(report.checks).toEqual([
      { status: "passed", text: "`pnpm typecheck` — no errors" },
      { status: "failed", text: "vitest labs/teammates — 2 failing" },
      { status: "pre-existing", text: "vitest packages/shift-manager — 21 failures, same without the change" },
      { status: "not done", text: "visual check — no browser here" },
      // A line without a status is still a check; the card can't say how it ended.
      { status: null, text: "ran the linter" },
    ]);
    expect(report.notes).toEqual(["days.ts is duplicated in both apps.", "Codex is signed out on this machine."]);
  });

  it("leaves an answer with none of the headings to be shown whole", () => {
    expect(runReport("Fixed the typo in README.md, line 1.")).toBeNull();
    expect(runReport(null)).toBeNull();
    // A heading inside a code block is code, not a section.
    expect(runReport("```md\n## Checks\n- passed: x\n```")).toBeNull();
  });

  // FIX-3019.
  it("reads the prose before the report as its lead, never as What changed", () => {
    // A lead that joined What changed drew the run's opening sentence under the wrong label.
    expect(runReport(REPORT)!.lead).toBe("I added the day dividers.");
    const report = runReport("Renamed the flag.\n\n## Checks\n- passed: pnpm test")!;
    expect(report.lead).toBe("Renamed the flag.");
    expect(report.changed).toBeNull();
    expect(report.checks).toEqual([{ status: "passed", text: "pnpm test" }]);
    expect(report.notes).toEqual([]);
    expect(runReport("## What changed\nIt.")!.lead).toBeNull();
  });

  it("keeps a sub-heading inside What changed, and stops a section at a heading it doesn't know", () => {
    const report = runReport("## What changed\nTwo parts.\n### Server\nA route.\n## Checks\n- passed: tests\n## Something else\n- not a check")!;
    expect(report.changed).toBe("Two parts.\n### Server\nA route.");
    expect(report.checks).toEqual([{ status: "passed", text: "tests" }]);
  });

  // FIX-3019.
  it("keeps every other section, in order, so a card drawing the report drops nothing", () => {
    const report = runReport(
      [
        "Done.",
        "### Context",
        "It was flaky.",
        "## What changed",
        "A fix.",
        "## Checks",
        "- passed: tests",
        "### Unit",
        "- passed: unit",
        "## Worth knowing",
        "- A note.",
        "## Next steps",
        "- Ship it.",
        "### Later",
        "- Remove the shim.",
        "# Appendix",
        "```md",
        "## Checks",
        "```",
      ].join("\n"),
    )!;
    // A sub-heading stays in the lead, What changed or another section; one in Checks opens a section, since Checks holds lines only.
    expect(report.lead).toBe("Done.\n### Context\nIt was flaky.");
    expect(report.changed).toBe("A fix.");
    expect(report.checks).toEqual([{ status: "passed", text: "tests" }]);
    expect(report.notes).toEqual(["A note."]);
    expect(report.extra).toEqual([
      { heading: "Unit", text: "- passed: unit" },
      { heading: "Next steps", text: "- Ship it.\n### Later\n- Remove the shim." },
      // A heading inside a code block is the section's text.
      { heading: "Appendix", text: "```md\n## Checks\n```" },
    ]);
    expect(runReport(REPORT)!.extra).toEqual([]);
  });

  // FIX-3019.
  it("reads the report's sections in any order, and stops at a section of another name between them", () => {
    // Checks before What changed is still the report's: a card must not lose its checks.
    const report = runReport("Done.\n\n## Checks\n- passed: pnpm test\n\n## What changed\nRenamed.\n\n## Worth knowing\n- A note.")!;
    expect(report).toMatchObject({ lead: "Done.", changed: "Renamed.", checks: [{ status: "passed", text: "pnpm test" }], notes: ["A note."], extra: [] });
    // A plan's Checks, then another section, then the report: the plan's is not the report's.
    const planned = runReport("## Checks\n- not done: plan\n\n## Approach\nSmall steps.\n\n## What changed\nRenamed.\n\n## Worth knowing\n- A note.")!;
    expect(planned.checks).toEqual([]);
    expect(planned.extra.map((section) => section.heading)).toEqual(["Checks", "Approach"]);
  });

  it("is still no report for an answer with other sections but none of the brief's", () => {
    expect(runReport("## Summary\nDone.\n## Next steps\n- Ship it.")).toBeNull();
  });

  it("reads the headings the brief asks for, so the two can't drift apart", () => {
    const brief = codingBrief(
      { epic: "board", issue: "t1", phase: "code", trackerIssue: null, attempt: 1, workspacePath: "/w", branch: "b", ctx: {}, task: { title: "t", goal: "g" }, answers: [] } as never,
      {},
    );
    expect(brief).toContain(RUN_REPORT_ASK);
    const headings = [...RUN_REPORT_ASK.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const written = headings.map((h) => `## ${h}\n- passed: x`).join("\n");
    const report = runReport(written)!;
    expect(report.checks).toEqual([{ status: "passed", text: "x" }]);
    expect(report.notes).toEqual(["passed: x"]);
  });

  // A review's chips are labelled from the part before the dash, so the brief asks for a plain name there.
  it("asks for a plain check name before the dash and the details after it", () => {
    expect(RUN_REPORT_ASK).toMatch(/Before the dash, name the check in a few plain words \(no Markdown, ids or parentheses\)/);
  });
});
