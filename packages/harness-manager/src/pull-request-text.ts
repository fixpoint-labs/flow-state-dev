/**
 * The title and body an accepted run's pull request opens with. The title
 * names the work, never a goal cut off mid-sentence.
 */
import { commandChecksSummary, type CommandCheckResult } from "./command-check";

/** The most characters a pull request's title keeps. */
const PULL_REQUEST_TITLE_CHARS = 72;

/** A title cut to fit: its first sentence when that fits, else cut at a word with `…`, never mid-word. */
function titleOf(text: string): string {
  if (text.length <= PULL_REQUEST_TITLE_CHARS) return text;
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(text)?.[1];
  if (sentence !== undefined && sentence.length <= PULL_REQUEST_TITLE_CHARS) return sentence.replace(/\.$/, "");
  const cut = text.slice(0, PULL_REQUEST_TITLE_CHARS - 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/**
 * An accepted run's pull request title and body. The title is the one
 * commit's subject, else the task's own title, else the goal's first line.
 */
export function pullRequestText(
  state: { readonly goal: string | null; readonly title: string | null; readonly branch?: string | null },
  decision: { readonly changes?: { readonly subjects?: readonly string[] } | null; readonly checks?: readonly CommandCheckResult[] | null },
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
  body.push("Opened from a coding run a person reviewed and accepted.");
  return { title: titleOf(first), body: body.join("\n") };
}
