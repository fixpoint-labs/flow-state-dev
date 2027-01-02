/** What the screens say about a line. */
import { type Check, jobOf, type Line, type Seen, type Spec, type Tally, type Tasks, type Verdict, headingText, isHeading, numbers } from "./rules";

export const LABEL = { proven: "Proven", yours: "Your word", broken: "Broken", untrue: "Not true", open: "Not proven" } as const;

/** When, in few words: "2 h ago", "3 days ago". */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  return days < 30 ? `${days} days ago` : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const ended = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
/** Numbers in a list: "2", "2 and 3", "2, 3 and 5". */
export const listed = (all: readonly (number | undefined)[]): string => (all.length < 2 ? String(all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
/** Lines by number: "line 2", "lines 2 and 3". */
export const linesNamed = (all: readonly (number | undefined)[]): string => `line${all.length === 1 ? "" : "s"} ${listed(all)}`;

/** A sentence in parts. `code` is drawn as text from a file. */
export type Said = readonly (string | { readonly code: string; /** The rest says it without this. */ readonly extra?: boolean })[];
/** Why the line has its color, in one sentence after its label. */
export function reason(spec: Spec, line: Line, verdict: Verdict, seen: Seen, tasks: Tasks): Said {
  const job = jobOf(line, tasks);
  const check = verdict.check as Check;
  const blamed = verdict.blame === null ? undefined : numbers(spec).get(verdict.blame);
  if (job?.status === "going" && verdict.state !== "proven" && verdict.state !== "yours") return [job.part === "change" ? "A coder is changing the project." : "Spec Checker checks it when the coder is done."];
  if (job?.status === "waiting" && verdict.state !== "proven" && verdict.state !== "yours") return [job.part === "change" ? "The coder’s change is waiting for you in Chief of Staff’s conversation." : "Spec Checker checks it when the coder’s task is done. That is waiting for you in Chief of Staff’s conversation."];
  if (job?.status === "merging" && verdict.state !== "proven" && verdict.state !== "yours") return [job.part === "change" ? "The coder’s change is in a pull request, waiting to be merged." : "Spec Checker checks it when the coder’s pull request is merged."];
  const quote = check === null ? "" : check.quote.length > 48 ? `${check.quote.slice(0, 47)}…` : check.quote;
  const undone = job?.status === "done" ? " The coder finished, but nothing in your folder proves it yet." : job?.status === "failed" ? " The coder’s task failed." : "";
  switch (verdict.why) {
    case "file":
      return check.note === "" ? [{ code: check.path }, " says ", { code: quote }] : [`${ended(check.note)} `, { code: `${check.path.split("/").at(-1)}: ${quote}`, extra: true }];
    case "word":
      return [`You said so ${ago(check.at)}: ${check.note}`];
    case "gone":
      return seen.checks[check.id]?.missing === "file" ? [{ code: check.path }, " is gone.", undone] : [{ code: check.path }, " no longer says ", { code: quote }, quote.endsWith("…") ? "" : ".", undone];
    case "contradicted":
      return [`${check.by} found it isn’t true any more. ${check.note}`, undone];
    case "reworded":
      return check.path !== "" && seen.checks[check.id]?.holds !== false && seen.checks[check.id]?.unread !== true && undone === ""
        ? ["Its words changed. ", { code: check.path }, " still says ", { code: quote }]
        : ["Its words changed since it was proven.", undone];
    case "leaned":
      return [blamed === undefined ? "A line it depended on was removed." : `Line ${blamed} changed, and this was proven with its old words.`, undone];
    case "rests":
      return [`It has its own proof, but depends on line ${blamed}, which isn’t proven.`];
    case "denied":
      return [check.note, undone];
    case "unsure":
      return [`${check.by} couldn’t tell. ${check.note}`];
    case "doubtful":
      return ["What spoke against it is gone. Nobody has checked since.", undone];
    case "unreadable":
      return seen.unreadable === undefined ? [{ code: check.path }, " can’t be read right now."] : ["The project’s files can’t be read right now."];
    case "unchecked":
      return [undone === "" ? "Not checked yet." : undone.trim()];
  }
}
/** `said` as plain text. */
export const flat = (said: Said): string => said.map((part) => (typeof part === "string" ? part : part.code)).join("");

/** The spec in one line: "3 proven, 1 broken, 2 not proven". */
export function counts(t: Tally): string {
  return [[t.proven, "proven"], [t.yours, "on your word"], [t.broken, "broken"], [t.untrue, "not true"], [t.open, "not proven"]]
    .filter(([count]) => count !== 0)
    .map(([count, what]) => `${count} ${what}`)
    .join(", ");
}
/** How many lines: "1 line", "3 lines". */
export const lines = (count: number): string => (count === 1 ? "1 line" : `${count} lines`);

/** The spec as Markdown, with each line's status, the reason and who checked it. */
export function asMarkdown(spec: Spec, verdicts: ReadonlyMap<string, Verdict>, seen: Seen, tasks: Tasks): string {
  const said = spec.lines.map((line) => {
    const verdict = verdicts.get(line.id);
    if (verdict === undefined || isHeading(line.text)) return `\n## ${headingText(line.text)}\n`;
    const by = verdict.check === null ? "" : ` (${verdict.check.by}, ${new Date(verdict.check.at).toISOString().slice(0, 10)}${verdict.check.path === "" ? "" : `, ${verdict.check.path}`})`;
    return `- [${verdict.state === "proven" || verdict.state === "yours" ? "x" : " "}] ${line.text}\n  - ${LABEL[verdict.state]}: ${flat(reason(spec, line, verdict, seen, tasks))}${by}`;
  });
  return [`# ${spec.title}`, "", ...said, ""].join("\n");
}
