/**
 * The title and body a landed run's pull request opens with. The title
 * names the work, and a shortened one never cuts a word in half.
 */
import { commandChecksSummary, type CommandCheckResult } from "./command-check";

/** The most characters a pull request's title keeps. */
const PULL_REQUEST_TITLE_CHARS = 72;

/**
 * A title cut to fit, at a word with `…`, never mid-word, so a shortened
 * title always shows it was. Not at a sentence's end: a period can be an
 * abbreviation's (`e.g.`, `vs.`).
 */
function titleOf(text: string): string {
  if (text.length <= PULL_REQUEST_TITLE_CHARS) return text;
  const cut = text.slice(0, PULL_REQUEST_TITLE_CHARS - 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/**
 * A landed run's pull request title and body. The title is the one commit's
 * subject, else the task's own title, else the goal's first line. Only a run
 * a user accepted (`accepted`) says it was reviewed.
 */
export function pullRequestText(
  state: { readonly goal: string | null; readonly title: string | null; readonly branch?: string | null },
  decision: { readonly changes?: { readonly subjects?: readonly string[] } | null; readonly checks?: readonly CommandCheckResult[] | null },
  accepted: boolean,
): { title: string; body: string } {
  const subjects = decision.changes?.subjects ?? [];
  const goal = (state.goal ?? "").trim();
  const first =
    subjects.length === 1
      ? subjects[0]!
      : state.title?.trim() || (goal.split("\n")[0] ?? "").trim() || (subjects[0] ?? `Changes on ${state.branch}`);
  const body: string[] = [];
  if (goal !== "") body.push(goal, "");
  if (subjects.length > 0) body.push("Commits:", ...subjects.map((subject) => `- ${subject}`), "");
  const checks = decision.checks ?? null;
  if (checks !== null && checks.length > 0) body.push(`${commandChecksSummary(checks)}.`, "");
  body.push(accepted ? "Opened from a coding run a user reviewed and accepted." : "Opened from a coding run. Nobody reviewed it first.");
  return { title: titleOf(first), body: body.join("\n") };
}
