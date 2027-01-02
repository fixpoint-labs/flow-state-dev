/** Dates and states in the words a user reads. */
import { type Cancel, hasBegun, type Lead, type Question, type Said, sameDay, short, type Since, span, type State, type Task, type Work } from "./rules";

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
type NameOf = (id: string | undefined) => string | undefined;
/** Who said it to whom, and about what: "You answered Builder: …". */
export function contextOf(said: Said, nameOf: NameOf): string {
  const name = nameOf(said.who);
  const to = name === undefined ? "" : ` ${name}`;
  const about = said.about === undefined ? "" : `: ${short(said.about, 160)}`;
  if (said.kind === "answer") return `You answered${to}${about}`;
  if (said.kind === "passed") return `${nameOf(said.by) ?? "A teammate"} answered${to}${about}`;
  if (said.kind === "yes") return `You said yes to${to === "" ? " a request" : to}${about}`;
  if (said.kind === "no") return `You said no to${to === "" ? " a request" : to}${about}`;
  if (said.kind === "word") return `You told${to === "" ? " the team" : to}, about the task`;
  return name === undefined ? "Your message" : `Your message to ${name}`;
}

export function stateWords({ state, onYou, n }: Pick<Work, "state" | "onYou" | "n">, task: Task, at: number): string {
  if (onYou) return "Waiting on you";
  const words: Record<State, string> = { queued: "Not started", working: "Working", waiting: "Waiting", done: "Finished", failed: "Failed", stopped: "Stopped" };
  if (state === "queued" && hasBegun(task, at)) return "Queued again";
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
export function answerAfter({ end }: Question, at: number, nameOf: NameOf): string | undefined {
  if (end === undefined) return undefined;
  if (end.loose) return "Closed later. How and when couldn’t be read.";
  return `${end.how === "answered" ? "You answered" : end.how === "passed" ? `${nameOf(end.by) ?? "A teammate"} answered` : "Closed without an answer"} ${later(at, end.at)}`;
}

/** How a task came to stop, as far as it is on record. */
export function stopOf(task: Task, at: number, nameOf: NameOf, titleOf: (id: string) => string | undefined): string | undefined {
  const cancel: Cancel | undefined = task.cancels?.find((one) => one.at === at);
  if (cancel === undefined) return undefined;
  const why = cancel.why === undefined || (cancel.no && cancel.why === "No") ? "" : `: ${quoted(cancel.why)}`;
  if (cancel.no) return `You said no${why}`;
  if (cancel.by === "you") return `You stopped it${why}`;
  if (cancel.by === "team") return `${nameOf(cancel.who) ?? "A teammate"} stopped it${why}`;
  if (cancel.after !== undefined) return `It waited for ${titleOf(cancel.after) === undefined ? "a task" : quoted(titleOf(cancel.after)!)}, which ${cancel.why} first`;
  return cancel.why;
}

/** How long before a failure something was said, and by whom: "8 days before, you said". */
export const before = ({ said }: Lead, at: number, nameOf: NameOf): string => `${capital(span(at - said.at))} before, ${said.kind === "passed" ? `${nameOf(said.by) ?? "a teammate"} answered` : "you said"}`;

const counted = (n: number, one: string, many = one) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]);
export const isNothing = (since: Since): boolean => Object.values(since).every((part: readonly unknown[]) => part.length === 0);
/** One line for what changed: "3 decisions, 2 finished, 1 failed, 1 waiting on you." */
export function summaryOf({ decided, finished, failed, stopped, work, open }: Since, now: number): string {
  const [standing, begun] = [failed.filter((one) => one.state === "failed").length, work.filter((one) => hasBegun(one.task, now)).length];
  const passed = decided.filter((one) => one.kind === "passed").length;
  const parts = [...counted(decided.length - passed, "decision", "decisions"), ...counted(passed, "answered by a teammate"), ...counted(finished.length, "finished"), ...counted(standing, "failed"), ...counted(failed.length - standing, "failed and tried again"), ...counted(stopped.length, "stopped"), ...counted(begun, "under way"), ...counted(work.length - begun, "not started"), ...counted(open.length, "waiting on you")];
  return `${parts.length === 0 ? "Nothing new" : parts.join(", ")}.`;
}

/** Text from a task or an answer, so that it can't become a link, a picture or HTML where the copy is pasted. */
const plain = (words: string) => words.replace(/\](?=\()/g, "]\\").replace(/<(?=[a-z/!?])/gi, "\\<");

interface Update {
  readonly since: Since;
  readonly from: number;
  readonly now: number;
  readonly nameOf: NameOf;
  readonly titleOf: (id: string) => string | undefined;
  readonly sample: boolean;
  /** What the history lacks, when it couldn't all be read. */
  readonly gaps?: string;
}
/** What changed since `from`, in Markdown, to paste into a message or a document. */
export function updateOf({ since, from, now, nameOf, titleOf, sample, gaps }: Update): string {
  const by = (id: string | undefined, ...more: string[]) => {
    const words = [nameOf(id), ...more].filter((one) => one !== undefined && one !== "");
    return words.length === 0 ? "" : ` (${words.join(", ")})`;
  };
  const part = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : [`**${title}**\n${lines.map((line) => `- ${plain(line)}`).join("\n")}`]);
  const why = (words: string | undefined) => (words === undefined ? "" : `: ${words}`);
  const names = (work: Since["work"]) => work.map(({ task }) => `${task.title}${by(task.who)}`);
  return [
    `**${sample ? "Sample data, not real. " : ""}${shortDate(from)} to ${shortDate(now)}**`,
    ...(gaps === undefined ? [] : [`_${gaps}_`]),
    ...part("Decided", since.decided.map((one) => `${one.about === undefined ? "" : `${short(one.about)} `}${quoteOf(one)}${by(undefined, one.kind === "passed" ? `answered by ${nameOf(one.by) ?? "a teammate"}` : "", shortDate(one.at))}`)),
    ...part("Finished", since.finished.map(({ task, at }) => `${task.title}${by(task.who, shortDate(at))}`)),
    ...part("Failed", since.failed.map(({ failure, task, state }) => `${task.title}${why(failure.why)}${by(task.who, shortDate(failure.at), state === "failed" ? "" : `now ${stateWords({ state, onYou: false }, task, now).toLowerCase()}`)}`)),
    ...part("Under way", names(since.work.filter((one) => hasBegun(one.task, now)))),
    ...part("Not started", names(since.work.filter((one) => !hasBegun(one.task, now)))),
    ...part("Stopped", since.stopped.map(({ task, at }) => `${task.title}${why(stopOf(task, at, nameOf, titleOf)?.replace(/^You /, "I "))}${by(undefined, shortDate(at))}`)),
    ...part("Waiting on me", since.open.map((one) => `${short(one.prompt)}${by(one.who, `since ${shortDate(one.at)}`)}`)),
  ].join("\n\n");
}
