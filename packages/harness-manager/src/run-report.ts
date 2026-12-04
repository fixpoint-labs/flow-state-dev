/**
 * The report a coding run ends with, as the brief asks for it and as a
 * browser card reads it back.
 *
 * `codingBrief` asks every run to end its last message with three sections
 * under fixed headings ({@link RUN_REPORT_ASK}): what changed, its checks
 * (each line led by how it ended), and what is worth knowing beyond the
 * change. {@link runReport} reads those sections back out of the run's
 * answer, so a review card can draw a check as a check and a note as a note.
 * The brief and the reader live together so the headings can't drift apart.
 *
 * The reader is tolerant of what a run writes around the report: prose
 * before it is the report's `lead`, and any other section (a "Next steps")
 * is kept in order as `extra`, so a card drawing the report drops nothing.
 * {@link keepReport} cuts a long message so that its report survives; the
 * cut and the reader find the report through one scanner, so they agree on
 * which report counts.
 *
 * A report is still Markdown a person can read whole: an app that draws the
 * answer as it is loses nothing. Browser-safe: it imports nothing.
 */

/** The three headings, as the brief spells them and the reader finds them. */
export const RUN_REPORT_HEADINGS = { changed: "What changed", checks: "Checks", notes: "Worth knowing" } as const;

/** How a check the run reports ended, as the line's first word(s) say it. */
export type RunReportCheckStatus = "passed" | "failed" | "pre-existing" | "not done";

const STATUSES: readonly RunReportCheckStatus[] = ["passed", "failed", "pre-existing", "not done"];

/** The report the brief asks for. */
export const RUN_REPORT_ASK = [
  "End your last message with this report, under these Markdown headings, in this order:",
  "",
  `## ${RUN_REPORT_HEADINGS.changed}`,
  "A sentence or two on what the change does, then a short bullet per part.",
  "",
  `## ${RUN_REPORT_HEADINGS.checks}`,
  "One bullet per check: each command you ran with its result, and each check you could not do and why.",
  `Start each bullet with how it ended: ${STATUSES.map((s) => `\`${s}:\``).join(", ")} (failing before your change too).`,
  "Before the dash, name the check in a few plain words (no Markdown, ids or parentheses); everything else about it goes after the dash.",
  "For example: `- passed: pnpm typecheck — no errors`, or `- failed: Kitchen-sink E2E — job 1447 timed out on the login page`.",
  "",
  `## ${RUN_REPORT_HEADINGS.notes}`,
  "One bullet per thing a reviewer should know beyond the change: a debt you left, a follow-up worth filing, something odd you saw. Leave the section out when there is none.",
].join("\n");

/** One check line of a run's report: how it ended, and the rest of the line in Markdown. */
export interface RunReportCheck {
  /** `null` when the line didn't start with one of the statuses. */
  status: RunReportCheckStatus | null;
  /** The line after its status, such as "pnpm typecheck — no errors". */
  text: string;
}

/** A run's report, read from its answer. */
export interface RunReport {
  /**
   * The prose before the answer's first section, in Markdown, as written;
   * `null` when there is none. On an answer {@link keepReport} cut, it ends
   * with the line saying the middle was left out, so a card that draws it
   * shows the lead is not whole.
   */
  lead: string | null;
  /** What changed, in Markdown; `null` when the answer has no such section. */
  changed: string | null;
  /** Each check line, in order. */
  checks: RunReportCheck[];
  /** Each "worth knowing" line, in Markdown. */
  notes: string[];
  /** Every other section the answer has, such as "Next steps", in order: its heading and its Markdown. */
  extra: RunReportSection[];
}

/** A section of a run's answer outside the report's three: its heading's words and what it says. */
export interface RunReportSection {
  heading: string;
  /** Its text in Markdown; empty when the heading stood alone. */
  text: string;
}

const HEADING = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;

type Section = keyof typeof RUN_REPORT_HEADINGS;

/** Which report section a heading opens, by its words, any case and trailing colon aside. */
function sectionOf(heading: string): Section | null {
  const words = heading.replace(/[:*_`]/g, "").trim().toLowerCase();
  for (const [key, title] of Object.entries(RUN_REPORT_HEADINGS) as Array<[Section, string]>) {
    if (words === title.toLowerCase()) return key;
  }
  return null;
}

/** A section's bullets, each with its wrapped lines joined; text outside a bullet is its own line. */
function bulletsOf(lines: readonly string[]): string[] {
  const items: string[] = [];
  let open = false;
  for (const line of lines) {
    if (line.trim() === "") {
      open = false;
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      items.push(bullet[1]!.trim());
      open = true;
    } else if (open && /^\s+/.test(line)) {
      items[items.length - 1] = `${items[items.length - 1]} ${line.trim()}`;
    } else {
      items.push(line.trim());
      open = false;
    }
  }
  return items.filter((item) => item !== "");
}

/** A check line's status, read off its start ("passed:", "**Failed** —"), and the rest. */
function checkOf(item: string): RunReportCheck {
  const plain = item.replace(/^\*\*([^*]+)\*\*/, "$1").replace(/^`([^`]+)`/, "$1");
  for (const status of STATUSES) {
    const match = new RegExp(`^${status.replace(" ", "[ -]")}\\s*[:—–-]\\s*`, "i").exec(plain);
    if (match) return { status, text: plain.slice(match[0].length).trim() };
  }
  return { status: null, text: item };
}

/** One line of a message as the reader sees it: where it starts, the heading it is, and whether a code block is open after it. */
interface ReportLine {
  text: string;
  /** Its offset in the message. */
  at: number;
  /** The heading it is, outside a code block; `section` is the report section it names, if any. */
  heading: { level: number; words: string; section: Section | null } | null;
  /** A code block is open after this line. */
  fenced: boolean;
}

/** A message's lines, with the one code-block toggle every reader here shares. */
function reportLines(message: string): ReportLine[] {
  const lines: ReportLine[] = [];
  let fence = false;
  let at = 0;
  for (const text of message.split("\n")) {
    if (FENCE.test(text)) fence = !fence;
    const heading = fence ? null : HEADING.exec(text);
    lines.push({ text, at, heading: heading ? { level: heading[1]!.length, words: heading[2]!, section: sectionOf(heading[2]!) } : null, fenced: fence });
    at += text.length + 1;
  }
  return lines;
}

/**
 * Where the report starts among `lines`, as an offset; `-1` when there is
 * none. The report is the brief's sections at the message's end, in any
 * order: walking back from the end, each section once, while they stay
 * together (only text and sub-headings between them). A repeated section, or
 * a `#`/`##` heading of another name between two of them, ends the walk, so a
 * section named earlier in the message (a plan's "Checks") is not the report.
 */
function startOf(lines: readonly ReportLine[]): number {
  const seen = new Set<Section>();
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const heading = lines[i]!.heading;
    if (heading === null) continue;
    if (heading.section === null) {
      if (start >= 0 && heading.level <= 2) break;
      continue;
    }
    if (seen.has(heading.section)) break;
    seen.add(heading.section);
    start = lines[i]!.at;
  }
  return start;
}

// FIX-3019.
/** What joins the head of a long message to its report, where the middle was left out. */
const OMITTED = "\n\n*(The middle of this message was left out to fit.)*\n\n";

/**
 * A message cut to `max` characters so that its report survives: whole up to
 * `max`. A longer one keeps its report (the brief's sections at its end) whole when it
 * fits, and as much of the head as fits before it, in whole lines and outside
 * a code block, joined by one line saying the middle was left out. A message
 * with no report keeps its head; a report too long on its own keeps its start.
 * Never longer than `max`.
 */
export function keepReport(message: string, max: number): string {
  if (message.length <= max) return message;
  const lines = reportLines(message);
  const at = startOf(lines);
  if (at <= 0) return message.slice(0, max);
  const report = message.slice(at);
  const space = max - report.length - OMITTED.length;
  if (space <= 0) return report.slice(0, max);
  let end = 0;
  for (const line of lines) {
    const lineEnd = line.at + line.text.length;
    if (lineEnd > space) break;
    if (!line.fenced) end = lineEnd;
  }
  return `${message.slice(0, end).trimEnd()}${OMITTED}${report}`;
}

/**
 * A run's answer read as its report: the sections under the brief's headings
 * at its end (the same report {@link keepReport} keeps), the prose
 * before everything (`lead`) and any other section (`extra`), a section the
 * brief names that comes before the report included. `null` when the answer
 * has none of the brief's headings, so a caller shows the answer whole. A
 * sub-heading (`###` and deeper) stays part of the lead, What changed or
 * another section it sits in; any other heading opens a section of its own.
 */
export function runReport(answer: string | null | undefined): RunReport | null {
  if (answer == null) return null;
  const lines = reportLines(answer);
  const start = startOf(lines);
  if (start < 0) return null;
  const sections: Partial<Record<Section, string[]>> = {};
  const lead: string[] = [];
  const extra: Array<{ heading: string; lines: string[] }> = [];
  let current = lead;
  // Whether a sub-heading stays in the open section: not in Checks or Worth knowing, which hold lines only.
  let keepsSub = true;
  for (const { text: line, at, heading } of lines) {
    if (heading) {
      const section = at >= start ? heading.section : null;
      if (section !== null) {
        current = sections[section] = [];
        keepsSub = section === "changed";
        continue;
      }
      if (!(keepsSub && heading.level >= 3)) {
        const open = { heading: heading.words, lines: [] as string[] };
        extra.push(open);
        current = open.lines;
        keepsSub = true;
        continue;
      }
    }
    current.push(line);
  }
  const text = (part: readonly string[] | undefined) => {
    const joined = (part ?? []).join("\n").trim();
    return joined === "" ? null : joined;
  };
  return {
    lead: text(lead),
    changed: text(sections.changed),
    checks: bulletsOf(sections.checks ?? []).map(checkOf),
    notes: bulletsOf(sections.notes ?? []),
    extra: extra.map((section) => ({ heading: section.heading, text: text(section.lines) ?? "" })),
  };
}
