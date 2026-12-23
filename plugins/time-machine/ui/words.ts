/** Dates and states in the words a user reads. */
import { type Question, type Said, sameDay, short, span, type State, type Task, type Work } from "./rules";

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options);
const WEEKDAY = format({ weekday: "long" });
const LONG = format({ day: "numeric", month: "long" });
const SHORT = format({ day: "numeric", month: "short" });
const CLOCK = format({ hour: "numeric", minute: "2-digit" });
export const weekday = (at: number): string => WEEKDAY.format(at);
export const longDate = (at: number): string => LONG.format(at);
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
export function fateOf(task: Task, at: number): string | undefined {
  const step = task.steps.find((one) => one.at > at && NEXT[one.state] !== undefined);
  return step === undefined ? undefined : `${NEXT[step.state]} ${later(at, step.at)}`;
}
/** What became of a question after `at`. */
export function answerAfter({ end }: Question, at: number): string | undefined {
  if (end === undefined) return undefined;
  if (end.loose) return "Closed later. How and when couldn’t be read.";
  return `${end.how === "answered" ? "You answered" : "Closed without your answer"} ${later(at, end.at)}`;
}
