"use client";

/**
 * A coding run's report, drawn one way wherever it shows: the run's lead, What
 * changed, Checks, Worth knowing and any other section its answer had (such as
 * "Next steps"), in that order, each left out when empty. Every part is Markdown
 * drawn compact ({@link MarkdownText} `compact`), so no heading in it is larger
 * than the text around it.
 *
 * Takes the report as data: harness-manager's `runReport` reads it from the
 * run's answer, and its review and coding board views carry it as `report`. This
 * file spells the shape itself, as the review card spells its review, so the
 * registry installs without harness-manager.
 *
 * Checks are drawn once, as one list: the checks the harness recorded first
 * (they ran; `checks`, in {@link RunCheck}'s shape), then each check line the
 * run wrote. A surface with recorded checks and no report draws `RunChecks`.
 *
 * Two densities, the same parts and type sizes in each:
 *
 * - `full`, for a review read at length: wider spacing, a failed recorded
 *   check's output open, and optional next steps: `onRequestFix` on a failed or
 *   not-done check, `onFollowUp` on a note. `footer` is drawn at the foot, as
 *   given: the report draws no accept or landing action of its own.
 * - `compact`, for a card: tighter spacing, a long What changed folded behind
 *   Show more, every output closed, and no actions.
 *
 * Four text levels in two sizes: the card's title (`text-base` semibold, the
 * app's), a section's label (mono `text-xs` upper case), the body (`text-base`)
 * and meta (`text-xs`, quiet). The parts are exported, so an app composes its
 * own card from them.
 */

import { CheckIcon, InfoIcon, MinusIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { MarkdownText } from "./message-response";
import { runCheckPassed, type RunCheck } from "./run-checks";

/** How a check line of the report ended, as its first word(s) say it. */
export type RunReportCheckStatus = "passed" | "failed" | "pre-existing" | "not done";

/** One check line the run wrote: how it ended (`null` when it didn't say) and the rest of the line, in Markdown. */
export interface RunReportCheck {
  status: RunReportCheckStatus | null;
  text: string;
}

/** A section of the run's answer outside the report's three: its heading and its Markdown (empty when the heading stood alone). */
export interface RunReportSection {
  heading: string;
  text: string;
}

/** A run's report, read from its answer. All text is Markdown. */
export interface RunReport {
  /** The prose before the report's first section; `null` when there is none. */
  lead: string | null;
  /** What changed; `null` when the answer has no such section. */
  changed: string | null;
  /** Each check line the run wrote, in order. */
  checks: RunReportCheck[];
  /** Each "worth knowing" line. */
  notes: string[];
  /** Every other section, such as "Next steps", in order. */
  extra: RunReportSection[];
}

/** How much space the report takes: `full` for a review read at length, `compact` for a card. */
export type RunReportDensity = "full" | "compact";

/** How a check line ended, as the report draws it. `skipped` is a recorded check that didn't run; `reported` a run's line that didn't say. */
export type ReportCheckState = RunReportCheckStatus | "skipped" | "reported";

/** One line of the Checks list. */
export interface ReportCheckLine {
  state: ReportCheckState;
  /** What was checked, in Markdown. */
  title: string;
  /** What it found, in Markdown; `null` when the line said nothing more. */
  detail: string | null;
  /** The harness ran it (`checks`), rather than the run saying it did. */
  recorded: boolean;
  /** The end of a recorded check's output. */
  tail?: string;
}

const seconds = (ms: number) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);

/** "pnpm test — 2 failing" as its title and what it found; a line without a dash is all title. */
function split(text: string): { title: string; detail: string | null } {
  const at = text.search(/\s[—–]\s/);
  return at < 0 ? { title: text, detail: null } : { title: text.slice(0, at).trim(), detail: text.slice(at + 3).trim() || null };
}

/** The Checks list: each recorded check, then each check line the run wrote. */
export function reportCheckLines(report: Pick<RunReport, "checks"> | null, checks?: RunCheck[] | null): ReportCheckLine[] {
  const recorded = (checks ?? []).map((check): ReportCheckLine => {
    const state: ReportCheckState = check.skipped ? "skipped" : runCheckPassed(check) ? "passed" : "failed";
    const ending = check.skipped ? "skipped" : check.timedOut ? "timed out" : check.exitCode === null ? "not run" : `exit ${check.exitCode}`;
    const detail = `Project check · ${ending}${check.skipped ? "" : ` · ${seconds(check.durationMs)}`}`;
    return { state, title: `\`${check.command}\``, detail, recorded: true, tail: check.tail };
  });
  const reported = (report?.checks ?? []).map((check): ReportCheckLine => ({ state: check.status ?? "reported", ...split(check.text), recorded: false }));
  return [...recorded, ...reported];
}

/** An inline Markdown line that wraps, where `inline` alone keeps it to one truncated line. */
const WRAP = "block overflow-visible whitespace-normal";

/** Meta: small and quiet. */
const META = "text-xs text-muted-foreground";

/** A part's label: small, mono, upper case. */
const LABEL = "font-mono text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground";

const ACTION =
  "h-7 shrink-0 rounded-md border border-border px-2.5 text-xs font-medium whitespace-nowrap hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

/** A labelled part of the report; the label names the section for assistive tech too. */
export function ReportSection({ label, part, density = "full", children }: { label: string; part?: string; density?: RunReportDensity; children: ReactNode }) {
  return (
    <section aria-label={label} data-report-part={part} className={cn("flex min-w-0 flex-col", density === "full" ? "gap-3" : "gap-1.5")}>
      <h3 className={LABEL}>{label}</h3>
      {children}
    </section>
  );
}

/** The run's own opening, before the report: body prose with no label. */
export function ReportLead({ text }: { text: string }) {
  return (
    <div data-report-part="lead" className="min-w-0">
      <MarkdownText compact text={text} />
    </div>
  );
}

/** Source lines past which a compact What changed folds behind Show more. */
const CHANGED_LINES = 6;

/** What changed. Compact, past {@link CHANGED_LINES} lines it folds, faded, behind Show more. */
export function ReportChanged({ text, density = "full" }: { text: string; density?: RunReportDensity }) {
  const [more, setMore] = useState(false);
  const long = density === "compact" && text.split("\n").filter((line) => line.trim() !== "").length > CHANGED_LINES;
  const folded = long && !more;
  return (
    <ReportSection label="What changed" part="changed" density={density}>
      <div data-folded={folded || undefined} className={cn("min-w-0", folded && "max-h-36 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]")}>
        <MarkdownText compact text={text} />
      </div>
      {long ? (
        <button type="button" onClick={() => setMore(!more)} className={cn(META, "self-start underline-offset-2 hover:text-foreground hover:underline")}>
          {more ? "Show less" : "Show more"}
        </button>
      ) : null}
    </ReportSection>
  );
}

const STATE_LABEL: Record<ReportCheckState, string> = {
  passed: "Passed",
  failed: "Failed",
  "pre-existing": "Pre-existing",
  "not done": "Not done",
  skipped: "Skipped",
  reported: "Reported",
};

/** One check: its mark, what was checked and found, how it ended, its output, and in full its next step. */
function CheckLineView({ line, density, onRequestFix }: { line: ReportCheckLine; density: RunReportDensity; onRequestFix?: (line: ReportCheckLine) => void }) {
  const good = line.state === "passed";
  const bad = line.state === "failed";
  const gap = line.state === "not done";
  // Full, a failed check's output is the first thing seen; compact, every output folds.
  const [open, setOpen] = useState(density === "full" && bad);
  const Icon = good ? CheckIcon : bad ? XIcon : MinusIcon;
  const output = line.tail?.trim() ? line.tail : null;
  const next = density === "full" && onRequestFix !== undefined ? (bad ? "Request fix" : gap ? "Request check" : null) : null;
  return (
    <li data-check={line.state} data-recorded={line.recorded || undefined} className="flex flex-col border-b border-border last:border-b-0">
      <div className={cn("flex items-start", density === "full" ? "gap-3 px-4 py-3" : "gap-2 px-3 py-1.5")}>
        <span
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
            good ? "bg-success/10 text-success" : bad ? "bg-destructive/10 text-destructive" : gap ? "border-[1.5px] border-dashed border-muted-foreground" : "bg-muted text-muted-foreground"
          )}
        >
          {gap ? null : <Icon aria-hidden className="size-3" strokeWidth={3} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <MarkdownText compact text={line.title} />
          {line.detail === null ? null : <MarkdownText inline text={line.detail} className={cn(WRAP, META, "[&_code]:text-xs")} />}
          {output === null ? null : (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(META, "self-start underline-offset-2 hover:text-foreground hover:underline")}>
              {open ? "Hide output" : "Show output"}
            </button>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-2.5">
          {next === null ? null : (
            <button type="button" onClick={() => onRequestFix?.(line)} className={ACTION}>
              {next}
            </button>
          )}
          <span data-check-result className={cn("pt-px text-xs font-medium whitespace-nowrap", good ? "text-success" : bad ? "text-destructive" : "text-muted-foreground")}>
            {STATE_LABEL[line.state]}
          </span>
        </span>
      </div>
      {open && output !== null ? <pre className="overflow-x-auto border-t border-border bg-muted px-4 py-2.5 font-mono text-xs leading-5">{output}</pre> : null}
    </li>
  );
}

/**
 * The Checks list, from {@link reportCheckLines}. Full with `onRequestFix`, a failed check offers
 * Request fix and a not-done one Request check, each handing the line back. Draws nothing for no lines.
 */
export function ReportChecks({
  lines,
  density = "full",
  onRequestFix,
}: {
  lines: readonly ReportCheckLine[];
  density?: RunReportDensity;
  onRequestFix?: (line: ReportCheckLine) => void;
}) {
  if (lines.length === 0) return null;
  return (
    <ReportSection label="Checks" part="checks" density={density}>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {lines.map((line, i) => (
          <CheckLineView key={`${i}:${line.title}`} line={line} density={density} {...(onRequestFix ? { onRequestFix } : {})} />
        ))}
      </ul>
    </ReportSection>
  );
}

/** Worth knowing: each note the run left. Full with `onFollowUp`, each offers a follow-up task. Draws nothing for no notes. */
export function ReportNotes({ notes, density = "full", onFollowUp }: { notes: readonly string[]; density?: RunReportDensity; onFollowUp?: (note: string) => void }) {
  if (notes.length === 0) return null;
  const follow = density === "full" ? onFollowUp : undefined;
  return (
    <ReportSection label="Worth knowing" part="notes" density={density}>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {notes.map((note, i) => (
          <li key={i} data-note className={cn("flex items-start border-b border-border last:border-b-0", density === "full" ? "gap-3 px-4 py-3" : "gap-2 px-3 py-1.5")}>
            <InfoIcon aria-hidden className="mt-[5px] size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <MarkdownText compact text={note} />
            </div>
            {follow === undefined ? null : (
              <button type="button" onClick={() => follow(note)} aria-label="Create follow-up" className={ACTION}>
                + Follow-up task
              </button>
            )}
          </li>
        ))}
      </ul>
    </ReportSection>
  );
}

/** Another section of the run's answer, such as "Next steps", under its own heading as a label. */
export function ReportExtra({ section, density = "full" }: { section: RunReportSection; density?: RunReportDensity }) {
  return (
    <ReportSection label={section.heading} part="extra" density={density}>
      {section.text === "" ? null : <MarkdownText compact text={section.text} />}
    </ReportSection>
  );
}

interface RunReportViewBase {
  report: RunReport;
  /** The checks the harness recorded (harness-manager's `commandCheck`), drawn before the run's own lines; `null` or absent when none ran. */
  checks?: RunCheck[] | null;
  className?: string;
}

/** Full: the review read at length, with its optional next steps and foot. */
interface RunReportViewFull extends RunReportViewBase {
  density?: "full";
  /** Drawn at the report's foot, as given: the review's own actions. */
  footer?: ReactNode;
  /** A failed or not-done check's next step. Absent: no button. */
  onRequestFix?: (line: ReportCheckLine) => void;
  /** A note's follow-up task. Absent: no button. */
  onFollowUp?: (note: string) => void;
}

/** Compact: a card's report, with no actions and no foot. */
interface RunReportViewCompact extends RunReportViewBase {
  density: "compact";
  footer?: never;
  onRequestFix?: never;
  onFollowUp?: never;
}

export type RunReportViewProps = RunReportViewFull | RunReportViewCompact;

/** A run's report: lead, What changed, Checks, Worth knowing and other sections, at `full` (default) or `compact` density. */
export function RunReportView(props: RunReportViewProps) {
  const { report, checks, className } = props;
  const density = props.density ?? "full";
  const full = props.density === "compact" ? null : props;
  const lines = reportCheckLines(report, checks);
  return (
    <div data-run-report={density} className={cn("flex min-w-0 flex-col text-base [overflow-wrap:anywhere]", density === "full" ? "gap-6" : "gap-3", className)}>
      {report.lead ? <ReportLead text={report.lead} /> : null}
      {report.changed ? <ReportChanged text={report.changed} density={density} /> : null}
      <ReportChecks lines={lines} density={density} {...(full?.onRequestFix ? { onRequestFix: full.onRequestFix } : {})} />
      <ReportNotes notes={report.notes} density={density} {...(full?.onFollowUp ? { onFollowUp: full.onFollowUp } : {})} />
      {report.extra.map((section, i) => (
        <ReportExtra key={`${i}:${section.heading}`} section={section} density={density} />
      ))}
      {full?.footer ?? null}
    </div>
  );
}
