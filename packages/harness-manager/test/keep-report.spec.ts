// FIX-3019.
/**
 * How a run's final message is cut into the answer its output, review stop
 * and judge input carry. The report the brief asks for sits at the message's
 * end, and every card reads it from the cut answer, so a cut that kept only
 * the head of a long message, or anchored on a heading the message used
 * earlier, would draw a report-less card for exactly the runs that wrote the
 * most.
 */
import { describe, expect, it } from "vitest";
import { keepReport, runReport } from "../src/run-report";

/** The answer's cap, as the manager cuts with it (`MAX_ANSWER_CHARS`). */
const MAX = 8_000;
const REPORT = "## What changed\nThe flag is renamed.\n\n## Checks\n- passed: pnpm test — 12 passing\n\n## Worth knowing\n- The old flag still reads.";
/** `n` characters of working notes, in whole lines. */
const notes = (n: number) => "Read the call sites and renamed each one.\n".repeat(Math.ceil(n / 42)).slice(0, n);

describe("keepReport", () => {
  it("keeps a message within the cap whole", () => {
    const message = `I renamed the flag.\n\n${REPORT}`;
    expect(keepReport(message, MAX)).toBe(message);
    expect(keepReport("x".repeat(MAX), MAX)).toBe("x".repeat(MAX));
  });

  it("keeps a long message's report whole, and as much of its head as fits, within the cap", () => {
    const message = `I renamed the flag.\n\n${notes(12_000)}\n${REPORT}`;
    const answer = keepReport(message, MAX);
    expect(answer.length).toBeLessThanOrEqual(MAX);
    expect(answer.endsWith(REPORT)).toBe(true);
    expect(answer.startsWith("I renamed the flag.")).toBe(true);
    expect(answer).toContain("left out to fit");
    // The cut answer still reads as the run's report: what every card is drawn from.
    expect(runReport(answer)).toMatchObject({ changed: "The flag is renamed.", checks: [{ status: "passed", text: "pnpm test — 12 passing" }], notes: ["The old flag still reads."] });
    // The control: a head cut of the same message has no report to read.
    expect(runReport(message.slice(0, MAX))).toBeNull();
  });

  it("keeps the report at the end when the message named one of its sections earlier, and the reader reads the same one", () => {
    // A plan's "Checks" before the work: the report is the one at the end, not the first heading. 400 lines of notes, as the review's repro.
    const message = `Plan.\n\n## Checks\nI'll run the tests first.\n\n${"Working notes on the rename 1.\n".repeat(400)}\n## What changed\nRenamed.\n\n## Checks\n- passed: pnpm test\n`;
    expect(message.length).toBeGreaterThan(MAX);
    const answer = keepReport(message, MAX);
    expect(answer.length).toBeLessThanOrEqual(MAX);
    expect(answer.endsWith("## What changed\nRenamed.\n\n## Checks\n- passed: pnpm test\n")).toBe(true);
    const cut = runReport(answer)!;
    expect(cut).toMatchObject({ changed: "Renamed.", checks: [{ status: "passed", text: "pnpm test" }] });
    // The uncut message reads as the same report; the plan's section is another section, not the report's.
    const whole = runReport(message)!;
    expect({ changed: whole.changed, checks: whole.checks }).toEqual({ changed: cut.changed, checks: cut.checks });
    expect(whole.extra[0]).toMatchObject({ heading: "Checks", text: expect.stringMatching(/^I'll run the tests first\./) });
  });

  it("keeps checks written before What changed, the report being every section at the end", () => {
    const report = "## Checks\n- passed: pnpm test\n\n## What changed\nRenamed.\n\n## Worth knowing\n- A note.";
    const answer = keepReport(`I renamed the flag.\n\n${notes(12_000)}\n${report}`, MAX);
    expect(answer.endsWith(report)).toBe(true);
    expect(runReport(answer)?.checks).toEqual([{ status: "passed", text: "pnpm test" }]);
  });

  it("never ends the head inside a code block, which would hide the report's headings", () => {
    const message = `I renamed the flag.\n\n\`\`\`\n${notes(12_000)}\n\`\`\`\n\n${REPORT}`;
    const answer = keepReport(message, MAX);
    expect(answer.length).toBeLessThanOrEqual(MAX);
    expect(runReport(answer)?.changed).toBe("The flag is renamed.");
  });

  it("keeps the head of a long message with no report, as before", () => {
    const message = notes(12_000);
    expect(keepReport(message, MAX)).toBe(message.slice(0, MAX));
  });

  it("keeps the start of a report too long to fit on its own", () => {
    const report = `## What changed\n${notes(10_000)}\n## Checks\n- passed: x`;
    expect(keepReport(`I renamed the flag.\n\n${report}`, MAX)).toBe(report.slice(0, MAX));
  });
});
