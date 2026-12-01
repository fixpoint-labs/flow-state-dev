// FIX-3019.
/**
 * How a run's final message is cut into the answer its output and review stop
 * carry. The report the brief asks for sits at the message's end, and every
 * card reads it from the cut answer, so a cut that keeps only the head of a
 * long message would draw a report-less card for exactly the runs that wrote
 * the most.
 */
import { describe, expect, it } from "vitest";
import { MAX_ANSWER_CHARS, stopAnswer } from "../src/manager";
import { runReport } from "../src/run-report";

const REPORT = "## What changed\nThe flag is renamed.\n\n## Checks\n- passed: pnpm test — 12 passing\n\n## Worth knowing\n- The old flag still reads.";
/** `n` characters of working notes, in whole lines. */
const notes = (n: number) => "Read the call sites and renamed each one.\n".repeat(Math.ceil(n / 42)).slice(0, n);

describe("stopAnswer", () => {
  it("keeps a message within the cap whole, and no message as none", () => {
    const message = `I renamed the flag.\n\n${REPORT}`;
    expect(stopAnswer(message)).toBe(message);
    expect(stopAnswer("x".repeat(MAX_ANSWER_CHARS))).toBe("x".repeat(MAX_ANSWER_CHARS));
    expect(stopAnswer(null)).toBeNull();
  });

  it("keeps a long message's report whole, and as much of its head as fits, within the cap", () => {
    const message = `I renamed the flag.\n\n${notes(12_000)}\n${REPORT}`;
    const answer = stopAnswer(message)!;
    expect(answer.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    expect(answer.endsWith(REPORT)).toBe(true);
    expect(answer.startsWith("I renamed the flag.")).toBe(true);
    expect(answer).toContain("left out to fit");
    // The cut answer still reads as the run's report: what every card is drawn from.
    expect(runReport(answer)).toMatchObject({ changed: "The flag is renamed.", checks: [{ status: "passed", text: "pnpm test — 12 passing" }], notes: ["The old flag still reads."] });
    // The control: today's head cut of the same message has no report to read.
    expect(runReport(message.slice(0, MAX_ANSWER_CHARS))).toBeNull();
  });

  it("never ends the head inside a code block, which would hide the report's headings", () => {
    const message = `I renamed the flag.\n\n\`\`\`\n${notes(12_000)}\n\`\`\`\n\n${REPORT}`;
    const answer = stopAnswer(message)!;
    expect(answer.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    expect(runReport(answer)?.changed).toBe("The flag is renamed.");
  });

  it("keeps the head of a long message with no report, as before", () => {
    const message = notes(12_000);
    expect(stopAnswer(message)).toBe(message.slice(0, MAX_ANSWER_CHARS));
  });

  it("keeps the start of a report too long to fit on its own", () => {
    const report = `## What changed\n${notes(10_000)}\n## Checks\n- passed: x`;
    const answer = stopAnswer(`I renamed the flag.\n\n${report}`)!;
    expect(answer).toBe(report.slice(0, MAX_ANSWER_CHARS));
  });
});
