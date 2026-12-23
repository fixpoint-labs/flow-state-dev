/** Dates and states in the words a user reads. */
import { type Question, type Said, sameDay, short, type Since, span, type State, type Task, type Work } from "./rules";

export { span };

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options);
const FULL = format({ weekday: "long", day: "numeric", month: "long" });
const SHORT = format({ day: "numeric", month: "short" });
const CLOCK = format({ hour: "numeric", minute: "2-digit" });
export const fullDate = (at: number): string => FULL.format(at);
export const shortDate = (at: number): string => SHORT.format(at);
export const clock = (at: number): string => CLOCK.format(at);

const quoted = (words: string) => `“${short(words)}”`;
/** The time for today, the date for any other day. */
export const when = (at: number): string => (sameDay(at, Date.now()) ? clock(at) : shortDate(at));

/** What was said, as the card's main line. */
export const quoteOf = (said: Said): string => quoted(said.words);
/** What it was said to: "You answered Builder: …". */
export function contextOf(said: Said, name: string | undefined): string {
  const to = name === undefined ? "" : ` ${name}`;
  const about = said.about === undefined ? "" : `: ${short(said.about, 160)}`;
  if (said.kind === "answer") return `You answered${to}${about}`;
  if (said.kind === "yes") return `You said yes to${to === "" ? " a request" : to}${about}`;
  if (said.kind === "no") return `You said no to${to === "" ? " a request" : to}${about}`;
  if (said.kind === "word") return `You told${to === "" ? " the team" : to} while it worked`;
  return name === undefined ? "Your message" : `Your message to ${name}`;
}

export function stateWords({ state, onYou, n }: Pick<Work, "state" | "onYou" | "n">, task: Task, at: number): string {
  if (onYou) return "Waiting on you";
  const words: Record<State, string> = { queued: "Not started", working: "Working", waiting: "Waiting", done: "Finished", failed: "Failed", stopped: "Stopped" };
  if (state === "queued" && task.steps.some((step) => step.state === "working" && step.at <= at)) return "Up again soon";
  return n !== undefined && (state === "working" || state === "failed") ? `${words[state]}, try ${n}` : words[state];
}

export const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
/** Words for how long after `from` something came: "8 days later". */
export const later = (from: number, to: number): string => `${span(to - from)} later`;

const NEXT: Partial<Record<State, string>> = { done: "Finished", failed: "Failed", stopped: "Stopped" };
/** What became of a task after `at`, if it ended since. */
export function fateAfter(task: Task, at: number): string | undefined {
  const step = task.steps.find((one) => one.at > at && NEXT[one.state] !== undefined);
  return step === undefined ? undefined : `${NEXT[step.state]} ${later(at, step.at)}`;
}
/** How a task that ended did. */
export const fateOf = (task: Task): string | undefined => NEXT[task.steps.at(-1)!.state];
/** What became of a question after `at`. */
export function answerAfter({ end }: Question, at: number): string | undefined {
  if (end === undefined) return undefined;
  if (end.loose) return "Closed later. How and when couldn’t be read.";
  return `${end.how === "answered" ? "You answered" : "Closed without your answer"} ${later(at, end.at)}`;
}

const counted = (n: number, one: string, many = one) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]);
export const isNothing = (since: Since): boolean => Object.values(since).every((part: readonly unknown[]) => part.length === 0);
/** One line for what changed: "3 decisions, 2 finished, 1 failed, 1 waiting on you." */
export function summaryOf({ decided, finished, failed, stopped, work, open }: Since): string {
  const parts = [...counted(decided.length, "decision", "decisions"), ...counted(finished.length, "finished"), ...counted(failed.length, "failed"), ...counted(stopped.length, "stopped"), ...counted(work.length, "under way"), ...counted(open.length, "waiting on you")];
  return `${parts.length === 0 ? "Nothing new" : parts.join(", ")}.`;
}

/** What changed since `from`, in Markdown, to paste into a message or a document. */
export function updateOf(since: Since, from: number, now: number, nameOf: (id: string | undefined) => string | undefined, sample: boolean): string {
  const by = (id: string | undefined, ...more: string[]) => {
    const words = [nameOf(id), ...more].filter((one) => one !== undefined && one !== "");
    return words.length === 0 ? "" : ` (${words.join(", ")})`;
  };
  const part = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : [`**${title}**\n${lines.map((line) => `- ${line}`).join("\n")}`]);
  const why = (words: string | undefined) => (words === undefined ? "" : `: ${words}`);
  return [
    `**${sample ? "Sample data, not real. " : ""}${shortDate(from)} to ${shortDate(now)}**`,
    ...part("Decided", since.decided.map((one) => `${one.about === undefined ? "" : `${short(one.about)} `}${quoteOf(one)}${by(undefined, shortDate(one.at))}`)),
    ...part("Finished", since.finished.map(({ task, at }) => `${task.title}${by(task.who, shortDate(at))}`)),
    ...part("Failed", since.failed.map(({ failure, task, state }) => `${task.title}${why(failure.why)}${by(task.who, shortDate(failure.at), state === "failed" ? "" : `now ${stateWords({ state, onYou: false }, task, now).toLowerCase()}`)}`)),
    ...part("Under way", since.work.map(({ task }) => `${task.title}${by(task.who)}`)),
    ...part("Stopped", since.stopped.map(({ task, at }) => `${task.title}${by(task.who, shortDate(at))}`)),
    ...part("Waiting on me", since.open.map((one) => `${short(one.prompt)}${by(one.who, `since ${shortDate(one.at)}`)}`)),
  ].join("\n\n");
}
