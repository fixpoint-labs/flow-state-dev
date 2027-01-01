/**
 * The title and body a landed run's pull request opens with.
 *
 * - **The title** names the work: the title the run gave it, else its one
 *   commit's subject, else the task's title, else the goal's first line. A
 *   shortened one never cuts a word in half, and the task's issue survives
 *   the cut.
 * - **The issue** is the one the task names (its checked `issue`), never one
 *   the goal or the work merely mentions. The body refers to it (`Refs KEY`,
 *   `Refs #12` for a bare number) and never says it closes it: nobody said so.
 * - **The body** carries the run's report (what changed, its checks, what is
 *   worth knowing) under the repository's own pull request template when it
 *   has one, each part under the template heading that asks for it. A section
 *   nothing answers keeps the template's text, and a checklist stays unticked.
 *   With no template, or no report, it is a plain body that claims nothing
 *   the run didn't say.
 */
import { readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { isStrictlyInside } from "@flow-state-dev/workspace";
import { openRegularFile } from "@flow-state-dev/workspace/internal";
import { commandChecksSummary, type CommandCheckResult } from "./command-check";
import { runReport, type RunReport } from "./run-report";

/** The most characters a pull request's title keeps. */
const PULL_REQUEST_TITLE_CHARS = 72;

/** The most of a template file read: a template is a page, not a document. */
const TEMPLATE_MAX_BYTES = 16 * 1024;

/**
 * Where GitHub looks for a repository's one pull request template, in the
 * order it does; the name is matched without regard to case.
 */
const TEMPLATE_DIRS = [".github", "", "docs"] as const;

/**
 * A title cut to fit `max`, at a word with `…`, never mid-word, so a shortened
 * title always shows it was. Not at a sentence's end: a period can be an
 * abbreviation's (`e.g.`, `vs.`).
 */
function titleOf(text: string, max = PULL_REQUEST_TITLE_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/** Whether `text` already names `issue` as a word of its own, in any case. */
function names(text: string, issue: string): boolean {
  const escaped = issue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])#?${escaped}($|[^A-Za-z0-9_-])`, "i").test(text);
}

/** How a body refers to `issue`: a bare number is a GitHub issue (`#12`), anything else a tracker key. Never a closing word. */
function referenceTo(issue: string): string {
  return `Refs ${/^\d+$/.test(issue) ? `#${issue}` : issue}`;
}

/** The title the run gave its pull request: a `Title:` line opening its last message, and the lead without it. */
function runTitle(report: RunReport | null): { title: string | null; lead: string | null } {
  const lead = report?.lead ?? null;
  if (lead === null) return { title: null, lead: null };
  const [first = "", ...rest] = lead.split("\n");
  const said = /^\s*\**title:?\**:?\s*(.+)$/i.exec(first)?.[1]?.replace(/^[`"'*]+|[`"'*]+$/g, "").trim();
  if (!said) return { title: null, lead };
  const remaining = rest.join("\n").trim();
  return { title: said, lead: remaining === "" ? null : remaining };
}

/** What a template section asks for, by its heading's words; `null` when it asks for none of the run's parts. */
type Part = "issue" | "checks" | "notes" | "why" | "summary";
const ASKS: ReadonlyArray<readonly [Part, RegExp]> = [
  ["issue", /\b(issues?|tickets?|related|linked|links?|closes|fixes|resolves)\b/i],
  ["checks", /\b(tests?|testing|tested|checks?|verification|verify|verified|qa|evidence)\b/i],
  ["notes", /\b(notes?|risks?|follow[- ]?ups?|worth knowing|caveats?|reviewers?)\b/i],
  ["why", /\b(why|motivation|context|problem|background|reasons?)\b/i],
  ["summary", /\b(summary|what|description|changes?|overview|describe)\b/i],
];

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const CHECKBOX = /^\s*[-*+]\s+\[[ xX]\]\s/;

/**
 * `template` with each part the run gave under the first heading that asks
 * for it, replacing that section's prose but keeping its HTML comments and
 * its checklist, unticked. Returns the filled body and the parts no heading
 * asked for, for the caller to add after it.
 */
function fillTemplate(template: string, parts: Partial<Record<Part, string>>): { body: string; left: Part[] } {
  const lines = template.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const out: string[] = [];
  const filled = new Set<Part>();
  let i = 0;
  while (i < lines.length) {
    const heading = HEADING.exec(lines[i]!);
    out.push(lines[i]!);
    i += 1;
    if (heading === null) continue;
    const section: string[] = [];
    while (i < lines.length && !HEADING.test(lines[i]!)) section.push(lines[i++]!);
    const part = ASKS.find(([name, asks]) => !filled.has(name) && parts[name] !== undefined && asks.test(heading[2]!))?.[0];
    if (part === undefined) {
      out.push(...section);
      continue;
    }
    filled.add(part);
    const kept = section.filter((line) => CHECKBOX.test(line) || /^\s*<!--.*-->\s*$/.test(line)).map((line) => line.replace(/\[[xX]\]/, "[ ]"));
    out.push("", parts[part]!, ...(kept.length > 0 ? ["", ...kept] : []), "");
  }
  return { body: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), left: (Object.keys(parts) as Part[]).filter((part) => !filled.has(part)) };
}

/** The headings a part gets when no template asks for it. */
const PLAIN_HEADINGS: Record<Exclude<Part, "summary" | "issue">, string> = { why: "Why", checks: "Checks", notes: "Worth knowing" };

/**
 * The repository's pull request template, read from the run's checkout:
 * `pull_request_template.md` in `.github/`, the root or `docs/`, as GitHub
 * finds it. `null` when there is none or it can't be read. A folder of
 * several templates names no default, so it is passed over.
 */
export async function readPullRequestTemplate(checkout: string): Promise<string | null> {
  const root = await realpath(checkout).catch(() => null);
  if (root === null) return null;
  for (const dir of TEMPLATE_DIRS) {
    // A folder linked out of the checkout is not the repository's: passed over.
    const at: string | null = await realpath(join(root, dir)).catch(() => null);
    if (at === null || (at !== root && !isStrictlyInside(at, root))) continue;
    const name = (await readdir(at).catch((): string[] => [])).find((entry) => entry.toLowerCase() === "pull_request_template.md");
    if (name === undefined) continue;
    // Never through a link: a run's checkout could point one anywhere.
    const opened = await openRegularFile(join(at, name)).catch(() => "missing" as const);
    if (typeof opened === "string") continue;
    try {
      const buffer = Buffer.alloc(Math.min(TEMPLATE_MAX_BYTES, Number(opened.stat.size)));
      const { bytesRead } = await opened.handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.subarray(0, bytesRead).toString("utf8").trim();
      return text === "" ? null : text;
    } finally {
      await opened.handle.close();
    }
  }
  return null;
}

/** What {@link pullRequestText} reads besides the run's state and decision. */
export interface PullRequestTextSources {
  /** The run's last answer, whose report and `Title:` line the pull request carries; `null` for none. */
  readonly answer?: string | null;
  /** The repository's pull request template ({@link readPullRequestTemplate}); `null` for none. */
  readonly template?: string | null;
}

/**
 * A landed run's pull request title and body. Only a run a user accepted
 * (`accepted`) says it was reviewed.
 */
export function pullRequestText(
  state: { readonly goal: string | null; readonly title: string | null; readonly branch?: string | null; readonly trackerIssue?: string | null },
  decision: { readonly changes?: { readonly subjects?: readonly string[] } | null; readonly checks?: readonly CommandCheckResult[] | null },
  accepted: boolean,
  sources: PullRequestTextSources = {},
): { title: string; body: string } {
  const subjects = decision.changes?.subjects ?? [];
  const goal = (state.goal ?? "").trim();
  const issue = state.trackerIssue?.trim() || null;
  const report = runReport(sources.answer);
  const { title: said, lead } = runTitle(report);
  const first =
    said ??
    (subjects.length === 1 ? subjects[0]! : state.title?.trim() || (goal.split("\n")[0] ?? "").trim() || (subjects[0] ?? `Changes on ${state.branch}`));
  // The issue goes at the end, where a cut never reaches it.
  const suffix = issue === null || names(first, issue) ? "" : ` (${issue})`;
  const title = suffix === "" ? titleOf(first) : `${titleOf(first, PULL_REQUEST_TITLE_CHARS - suffix.length)}${suffix}`;

  const checks = decision.checks ?? null;
  const hostChecks = checks !== null && checks.length > 0 ? `${commandChecksSummary(checks)}.` : null;
  const commits = subjects.length > 0 ? ["Commits:", ...subjects.map((subject) => `- ${subject}`)].join("\n") : null;
  const provenance = accepted ? "Opened from a coding run a user reviewed and accepted." : "Opened from a coding run. Nobody reviewed it first.";

  // The parts the run said, each only when it said it.
  const parts: Partial<Record<Part, string>> = {};
  const summary = [lead, report?.changed].filter((text): text is string => text != null && text !== "").join("\n\n");
  if (summary !== "") parts.summary = summary;
  if (goal !== "" && report !== null) parts.why = goal;
  const checkLines = (report?.checks ?? []).map((check) => `- ${check.status === null ? "" : `${check.status}: `}${check.text}`);
  if (checkLines.length > 0 || (report !== null && hostChecks !== null)) parts.checks = [...checkLines, ...(hostChecks === null ? [] : [hostChecks])].join("\n");
  if ((report?.notes.length ?? 0) > 0) parts.notes = report!.notes.map((note) => `- ${note}`).join("\n");
  if (issue !== null) parts.issue = referenceTo(issue);

  const body: string[] = [];
  let left: Part[];
  if (sources.template != null && sources.template.trim() !== "") {
    const filled = fillTemplate(sources.template, parts);
    body.push(filled.body);
    left = filled.left;
  } else {
    left = Object.keys(parts) as Part[];
    // No report: the task as it was asked is the body, as before.
    if (report === null && goal !== "") body.push(goal);
  }
  for (const part of (["summary", "why", "checks", "notes", "issue"] as const).filter((p) => left.includes(p))) {
    body.push(part === "summary" || part === "issue" ? parts[part]! : `## ${PLAIN_HEADINGS[part]}\n\n${parts[part]!}`);
  }
  if (commits !== null) body.push(commits);
  // Without a report the host's checks aren't among the parts: they still say how the work stood.
  if (hostChecks !== null && parts.checks === undefined) body.push(hostChecks);
  body.push(provenance);
  return { title, body: body.join("\n\n") };
}
