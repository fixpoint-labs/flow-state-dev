// @vitest-environment happy-dom
/**
 * A coding run's report is drawn one way wherever it shows, so a reviewer
 * reads the same parts in the same order on every card: the run's lead, What
 * changed, Checks, Worth knowing, then any other section it wrote. Checks are
 * one list, the harness's recorded checks first (they ran) and the run's own
 * lines after (its word). Only the density differs: a card (compact) offers no
 * actions and no foot, since acting on a check or a note, and accepting the
 * work, belong to the review read at length (full).
 *
 * Renders registry source the way `review-hold.test.tsx` does, and grades the
 * text drawn, never the class names.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunReportView, type ReportCheckLine, type RunReport } from "../../registry/components/run-report";

afterEach(cleanup);

/** A report as harness-manager's `runReport` reads it from a run's answer that opens with a lead and ends with "Next steps". */
const REPORT: RunReport = {
  lead: "LEAD-MARK the v2 endpoint is in, behind its flag.",
  changed: "CHANGED-MARK the endpoint answers under `v2`.\n\n- Adds the route\n- Tests it",
  checks: [
    { status: "passed", text: "TYPECHECK-MARK `pnpm typecheck` — no errors" },
    { status: "failed", text: "TEST-MARK `pnpm test` — 2 failing" },
    { status: "not done", text: "E2E-MARK the browser suite — no browser here" },
    { status: null, text: "LINT-MARK looked fine" },
  ],
  notes: ["NOTE-ONE-MARK the v1 handler is dead now.", "NOTE-TWO-MARK the docs still name v1."],
  extra: [{ heading: "Next steps", text: "NEXT-MARK drop v1 in the next release." }],
};

/** A check the harness ran, in the registry's `RunCheck` shape. */
const RECORDED = { command: "RECORDED-MARK pnpm lint", exitCode: 1, timedOut: false, skipped: false, durationMs: 900, tail: "OUTPUT-MARK 3 problems" };

/** Every marker, in the order the report's parts put them. */
const ORDER = ["LEAD-MARK", "CHANGED-MARK", "RECORDED-MARK", "TYPECHECK-MARK", "TEST-MARK", "E2E-MARK", "LINT-MARK", "NOTE-ONE-MARK", "NOTE-TWO-MARK", "NEXT-MARK"];

/** Waits for Streamdown to draw every marker, then says where each sits in the drawn text. */
async function drawnOrder(el: HTMLElement): Promise<number[]> {
  await waitFor(() => {
    for (const mark of ORDER) expect(el.textContent).toContain(mark);
  });
  return ORDER.map((mark) => el.textContent!.indexOf(mark));
}

const increasing = (at: number[]) => at.every((n, i) => i === 0 || n > at[i - 1]!);

describe("a run's report draws its parts in order, at either density", () => {
  for (const density of ["full", "compact"] as const) {
    it(`${density}: lead, What changed, Checks (recorded first), Worth knowing, then the other sections`, async () => {
      const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} density={density} />);
      expect(increasing(await drawnOrder(container))).toBe(true);
      // Each labelled part names itself, in order; the lead has no label.
      expect(screen.getAllByRole("region").map((part) => part.getAttribute("aria-label"))).toEqual(["What changed", "Checks", "Worth knowing", "Next steps"]);
      // One list of checks: each line says how it ended.
      const checks = within(screen.getByRole("region", { name: "Checks" })).getAllByRole("listitem");
      expect(checks.map((line) => line.querySelector("[data-check-result]")?.textContent)).toEqual(["Failed", "Passed", "Failed", "Not done", "Reported"]);
      // What the run found stays beside what it checked.
      expect(checks[2]!.textContent).toContain("2 failing");
    });
  }

  it("leaves out a part the report doesn't have, and still draws recorded checks when the run named none", async () => {
    const { container } = render(
      <RunReportView report={{ lead: null, changed: "CHANGED-MARK only this.", checks: [], notes: [], extra: [] }} checks={[RECORDED]} density="compact" />,
    );
    await waitFor(() => expect(container.textContent).toContain("CHANGED-MARK"));
    expect(screen.getAllByRole("region").map((part) => part.getAttribute("aria-label"))).toEqual(["What changed", "Checks"]);
    expect(container.textContent).toContain("RECORDED-MARK pnpm lint");
  });

  it("draws a section that was only a heading as its label", () => {
    render(<RunReportView report={{ ...REPORT, extra: [{ heading: "Open questions", text: "" }] }} density="compact" />);
    expect(screen.getByRole("region", { name: "Open questions" }).textContent).toBe("Open questions");
  });
});

describe("full is the review read at length; compact is a card", () => {
  it("full draws the footer it is given at the foot, after every part", async () => {
    const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} footer={<p>FOOT-MARK accept here</p>} />);
    const at = await drawnOrder(container);
    expect(container.textContent!.indexOf("FOOT-MARK")).toBeGreaterThan(Math.max(...at));
  });

  it("compact draws no footer, even one passed past its type", async () => {
    const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} density="compact" {...({ footer: <p>FOOT-MARK</p> } as object)} />);
    await drawnOrder(container);
    expect(container.textContent).not.toContain("FOOT-MARK");
  });

  it("full hands a failed or not-done check, and a note, back to the app that asked for them", async () => {
    const onRequestFix = vi.fn<(line: ReportCheckLine) => void>();
    const onFollowUp = vi.fn<(note: string) => void>();
    const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} onRequestFix={onRequestFix} onFollowUp={onFollowUp} />);
    await drawnOrder(container);
    // Two failed (the recorded lint and the run's test), one not done; a passed or unsaid line asks for nothing.
    expect(screen.getAllByRole("button", { name: "Request fix" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Request fix" })[1]!);
    expect(onRequestFix.mock.calls[0]![0]).toMatchObject({ state: "failed", title: "TEST-MARK `pnpm test`", detail: "2 failing", recorded: false });
    fireEvent.click(screen.getByRole("button", { name: "Request check" }));
    expect(onRequestFix.mock.calls[1]![0]).toMatchObject({ state: "not done", title: "E2E-MARK the browser suite" });
    const follows = screen.getAllByRole("button", { name: "Create follow-up" });
    expect(follows).toHaveLength(2);
    fireEvent.click(follows[1]!);
    expect(onFollowUp).toHaveBeenCalledWith("NOTE-TWO-MARK the docs still name v1.");
  });

  it("full offers no step the app didn't ask for", async () => {
    const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} />);
    await drawnOrder(container);
    expect(screen.queryByRole("button", { name: /Request|follow-up/ })).toBeNull();
  });

  it("compact offers no step, even with the callbacks passed past its type", async () => {
    const callbacks = { onRequestFix: vi.fn(), onFollowUp: vi.fn() };
    const { container } = render(<RunReportView report={REPORT} checks={[RECORDED]} density="compact" {...(callbacks as object)} />);
    await drawnOrder(container);
    expect(screen.queryByRole("button", { name: /Request|follow-up/ })).toBeNull();
  });

  it("full opens a failed recorded check's output; compact folds it behind Show output", async () => {
    const full = render(<RunReportView report={REPORT} checks={[RECORDED]} />);
    await drawnOrder(full.container);
    expect(full.container.textContent).toContain("OUTPUT-MARK");
    full.unmount();

    const compact = render(<RunReportView report={REPORT} checks={[RECORDED]} density="compact" />);
    await drawnOrder(compact.container);
    expect(compact.container.textContent).not.toContain("OUTPUT-MARK");
    fireEvent.click(screen.getByRole("button", { name: "Show output" }));
    expect(compact.container.textContent).toContain("OUTPUT-MARK");
  });

  it("compact folds a long What changed behind Show more; full draws it open", async () => {
    const long = { ...REPORT, changed: Array.from({ length: 9 }, (_, i) => `- part ${i + 1}`).join("\n") };
    const compact = render(<RunReportView report={long} density="compact" />);
    await waitFor(() => expect(compact.container.textContent).toContain("part 9"));
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
    compact.unmount();

    render(<RunReportView report={long} />);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
