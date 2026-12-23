/**
 * The rules of the job list: what it holds, what each edit does to it, and what became of a job.
 *
 * Pure, and shared: the server (`kit/`) applies edits here, and the screen words its rows here. It
 * lives in `ui/` because a screen can't import from `kit/`.
 */

/** What the checker says of a finished job, read against what was wanted. */
export type Verdict = "done" | "blocked" | "needs";

export interface Job {
  readonly id: string;
  /** What should be done. It is the task's goal, word for word. */
  readonly text: string;
  /** The teammate it is for, by id, and the name shown. */
  readonly to: string;
  readonly toName: string;
  /** The coding tool Coder uses for it; `null` for anyone else. */
  readonly codeWith: string | null;
  /** How many times it was handed over: 1 at the start, one more for each answer or new try. */
  readonly turn: number;
  /**
   * Made by the server for the next hand-over, and good for that one only. Its task carries it, so an ending or a
   * label counts only on a task the user's screen filed: a teammate can file tasks too, and mark them as it likes.
   */
  readonly next: string;
  /** When a window took it to hand over; `null` once that is through. Only one window at a time does. */
  readonly handedAt: number | null;
  /** Its latest task. `null` until handed over. */
  readonly taskId: string | null;
  /** Why the last hand-over was refused. */
  readonly refused: string | null;
  /** How its latest task ended, and all the teammate said. */
  readonly ending: { readonly how: "completed" | "errored" | "cancelled"; readonly said: string; readonly at: number } | null;
  /** The checker's reading of that ending, with the words of the answer it rests on: copied from the answer here, not taken from the checker. */
  readonly signed: { readonly as: Verdict; readonly line: string; readonly quote: string | null } | null;
  /** The user marked it done, whatever the checker says. Only a new turn takes that back, or the user. */
  readonly settled: boolean;
  /** What it had come to before its latest turn, until that turn has an end of its own. Calling the turn off brings it back. */
  readonly before: Pick<Job, "taskId" | "ending" | "signed" | "settled"> | null;
}
export interface JobList {
  /** When its jobs were started; `null` while they are being collected. A job added later starts at once. */
  readonly startedAt: number | null;
  readonly jobs: readonly Job[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const NO_JOBS: JobList = { startedAt: null, jobs: [], version: 0 };
export const MOST_JOBS = 8;
/** Most characters kept: a job's `text`, the one `line` on its row, the checker's `quote`, all a teammate `said` at the end, and why a hand-over was `refused`. The first three are refused when longer, the others cut. */
export const LONGEST = { text: 600, line: 140, quote: 300, said: 60_000, refused: 400 } as const;
/** How much of an answer the checker is given to read: the most Teammates hands a teammate of a task's result. */
const CHECKER_READS = 20_000;
/** How long the checker gets to read an answer before the list says nobody has checked it. */
export const CHECK_MS = 3 * 60_000;

/** How long a window may take to hand a job over before it is offered again. */
export const HAND_OVER_MS = 60_000;

export type NewJob = Pick<Job, "id" | "text" | "to" | "toName" | "codeWith">;
/** What a screen may do. */
export type Edit =
  | { readonly do: "add"; readonly job: NewJob; readonly at: number }
  /** Take a job off the list. Its task, if one runs, is cancelled by the screen first. */
  | { readonly do: "drop"; readonly id: string }
  | { readonly do: "start"; readonly at: number }
  /** Take a job to hand it over again: a new try, or the user's answer to what turn `turn` ended with. */
  | { readonly do: "hand"; readonly id: string; readonly turn: number; readonly at: number }
  | { readonly do: "filed"; readonly id: string; readonly turn: number; readonly taskId: string }
  | { readonly do: "refused"; readonly id: string; readonly why: string }
  /** The user's own word on how turn `turn` ended: done, or back to what the checker made of it. */
  | { readonly do: "settle"; readonly id: string; readonly turn: number; readonly done: boolean }
  /** Take the jobs named off the list, as far as they are done. */
  | { readonly do: "clear"; readonly ids: readonly string[] };
/** What only the server writes: a task's ending, and the checker's reading of it. */
export type Heard =
  | { readonly do: "ended"; readonly id: string; readonly key: string; readonly taskId: string; readonly ending: NonNullable<Job["ending"]> }
  | { readonly do: "sign"; readonly taskId: string; readonly as: Verdict; readonly line: string; readonly quote: string };

/** An edit that can't be made, in words for whoever made it. */
export class Refused extends Error {}

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
/** An answer as the list keeps it. One that is cut says so at its end, on the screen and in what is exported. */
const kept = (said: string) => (said.length > LONGEST.said ? `${said.slice(0, LONGEST.said)}\n\n[Cut here: the answer is longer than a list keeps.]` : said);
/** Letter for letter the same length, so a place found in one is the same place in the other. */
const level = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2014]/g, "-").replace(/\u00a0/g, " ");
/** The passage of `said` that `quote` copies, as `said` has it: read as it was written, or as the list shows it. Line breaks and the shape of quotation marks and dashes don't count; any other difference does. */
export function quoteFrom(said: string, quote: string): string | undefined {
  const shown = oneLine(plain(said));
  // What the source holds decides: a quote is only ever looked for, as it came and without its own marks.
  for (const [source, wanted] of [[shown, oneLine(quote)], [shown, oneLine(plain(quote))], [oneLine(said), oneLine(quote)]] as const) {
    // A word or two would be found in nearly any answer, and shows nothing.
    if (wanted.length > LONGEST.quote || wanted.length < Math.min(12, source.length)) continue;
    const at = level(source).indexOf(level(wanted));
    if (at !== -1) return source.slice(at, at + wanted.length);
  }
  return undefined;
}

/** Done as far as the record goes: the user said so, or the checker did. */
const isDone = (job: Job): boolean => job.ending !== null && (job.settled || job.signed?.as === "done");
/** Handed over, and nobody has heard how it ended. */
const isOpen = (job: Job): boolean => job.taskId !== null && job.ending === null;

/** `job` in its next turn, worked as `taskId`. */
const onward = (job: Job, taskId: string, next: string): Job => ({
  ...job,
  turn: job.turn + 1,
  next,
  taskId,
  handedAt: null,
  refused: null,
  before: job.ending === null ? job.before : { taskId: job.taskId, ending: job.ending, signed: job.signed, settled: job.settled },
  ending: null,
  signed: null,
  settled: false,
});

const isHanded = (job: Job, now: number): boolean => job.handedAt !== null && now - job.handedAt < HAND_OVER_MS;

function changed(list: JobList, edit: Edit | Heard, fresh: string): Omit<JobList, "version"> {
  const jobOf = (id: string): Job => {
    const job = list.jobs.find((one) => one.id === id);
    if (job === undefined) throw new Refused("That job isn't on the list any more.");
    return job;
  };
  const put = (job: Job) => ({ ...list, jobs: list.jobs.map((one) => (one.id === job.id ? job : one)) });
  /** An empty list collects jobs again before it starts any. */
  const keep = (jobs: readonly Job[]) => (jobs.length === list.jobs.length ? list : { startedAt: jobs.length === 0 ? null : list.startedAt, jobs });
  switch (edit.do) {
    case "add": {
      const text = edit.job.text.trim();
      if (text === "") throw new Refused("Say what should be done.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long for one job. Keep it under ${LONGEST.text} characters.`);
      if (list.jobs.some((one) => one.id === edit.job.id)) return list;
      if (list.jobs.length >= MOST_JOBS) throw new Refused(`The list holds ${MOST_JOBS} jobs.`);
      if (list.jobs.some((one) => one.to === edit.job.to && oneLine(one.text).toLowerCase() === oneLine(text).toLowerCase())) throw new Refused(`${edit.job.toName} already has that job.`);
      return { ...list, jobs: [...list.jobs, { ...edit.job, text, turn: 0, next: fresh, handedAt: list.startedAt === null ? null : edit.at, taskId: null, refused: null, ending: null, signed: null, settled: false, before: null }] };
    }
    case "drop": {
      return keep(list.jobs.filter((one) => one.id !== edit.id));
    }
    case "start":
      // Another window may have started it: only one of them hands the jobs over.
      if (list.startedAt !== null) throw new Refused("These jobs have already started.");
      if (list.jobs.length === 0) throw new Refused("There are no jobs to start.");
      return { ...list, startedAt: edit.at, jobs: list.jobs.map((job) => ({ ...job, handedAt: edit.at })) };
    case "hand": {
      const job = jobOf(edit.id);
      if (list.startedAt === null) throw new Refused("The jobs haven't been started.");
      if (edit.turn !== job.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (isOpen(job)) throw new Refused("That job is already under way.");
      if (isHanded(job, edit.at)) throw new Refused("That job is just being handed over.");
      return put({ ...job, handedAt: edit.at, refused: null });
    }
    case "filed": {
      const job = jobOf(edit.id);
      if (edit.taskId === job.taskId) return put({ ...job, handedAt: null, refused: null });
      // The first task of a turn is the job's. A window that filed a second one sees it isn't named here, and stops it.
      if (edit.turn !== job.turn + 1) return list;
      return put(onward(job, edit.taskId, fresh));
    }
    case "refused":
      return put({ ...jobOf(edit.id), handedAt: null, refused: cut(oneLine(edit.why), LONGEST.refused) });
    case "clear":
      return keep(list.jobs.filter((one) => !(isDone(one) && edit.ids.includes(one.id))));
    case "settle": {
      const job = jobOf(edit.id);
      if (edit.turn !== job.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (job.ending === null) throw new Refused("That job hasn't finished yet.");
      return put({ ...job, settled: edit.done });
    }
    case "ended": {
      const job = list.jobs.find((one) => one.id === edit.id);
      if (job === undefined) return list;
      // A quick task ends before the screen has said which one it filed.
      const now = edit.taskId === job.taskId ? job : edit.key === job.next ? onward(job, edit.taskId, fresh) : undefined;
      if (now === undefined) return list;
      if (edit.ending.how === "cancelled" && now.before !== null) return put({ ...now, ...now.before, before: null });
      return put({ ...now, handedAt: null, refused: null, ending: { ...edit.ending, said: kept(edit.ending.said) }, signed: null, before: null });
    }
    case "sign": {
      const job = list.jobs.find((one) => one.taskId === edit.taskId);
      if (job === undefined) throw new Refused("That task isn't a job on the list.");
      if (job.ending === null) throw new Refused("That job hasn't finished yet.");
      if (job.ending.how !== "completed" && edit.as === "done") throw new Refused("That task failed, so the job isn't done.");
      const line = oneLine(edit.line);
      if (line === "") throw new Refused("Say it in one line.");
      if (line.length > LONGEST.line) throw new Refused(`Too long. Keep the line under ${LONGEST.line} characters.`);
      // A run that broke says why itself, and a teammate that said nothing can't be quoted.
      const { how, said } = job.ending;
      if (how !== "completed" || said.trim() === "") return put({ ...job, signed: { as: edit.as, line, quote: null } });
      const quote = quoteFrom(said, edit.quote);
      if (quote === undefined) throw new Refused(`Those words aren't in the answer. Copy one passage exactly as it is written there, up to ${LONGEST.quote} characters.`);
      return put({ ...job, signed: { as: edit.as, line, quote } });
    }
  }
}

/** The list after `edit`; `fresh` is a new key, should a hand-over need one. Throws {@link Refused}. An edit that changes nothing gives back the same list. */
export function apply(list: JobList, edit: Edit | Heard, fresh: string): JobList {
  const next = changed(list, edit, fresh);
  return next === list ? list : { ...next, version: list.version + 1 };
}

/** One open question of a job's task, as far as the list answers it. */
export interface Wait {
  readonly id: string;
  /** `words` takes an answer, `yes-no` a yes or a no; anything else is answered in the conversation. */
  readonly takes: "words" | "yes-no" | "elsewhere";
  readonly prompt: string;
  readonly since: number;
  /** The conversation its task belongs to. */
  readonly sessionId: string;
  /** Where the answer goes: the task's own question, or a stopped run. */
  readonly run: { readonly flow: string; readonly requestId: string; readonly suspensionId: string } | null;
}
/** What the task list says of one task right now. */
export interface Live {
  readonly id: string;
  readonly labels: readonly string[];
  readonly status: string;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
  readonly waits: readonly Wait[];
}

/** The label the next task of `job` carries, so it is found even when the save that says which one was lost. */
export const labelOf = (job: Job): string => `${job.id}:${job.next}`;
/** `job` with a hand-over the record missed: the page that made it closed, or its save was lost. */
export function caughtUp(job: Job, tasks: readonly Live[]): Job {
  const missed = tasks.find((task) => task.labels.includes(labelOf(job)));
  return missed === undefined ? job : onward(job, missed.id, job.next);
}

/** Started, and no teammate has it: it was refused, or the page that was handing it over went away. */
export const isLeft = (list: JobList, job: Job, now: number): boolean => list.startedAt !== null && job.taskId === null && !isHanded(job, now);

/** Where a job stands. `needs`, `blocked`, `done` and `unchecked` have come to rest; the others wait to start or are under way. */
export type Standing = "ready" | "unsent" | "queued" | "working" | "checking" | "needs" | "blocked" | "done" | "unchecked";
/** The word a row shows for it. */
export const STATUS: Readonly<Record<Standing, string>> = { ready: "Ready", unsent: "Didn't start", queued: "Starting", working: "Working", checking: "Checking", needs: "Needs you", blocked: "Blocked", done: "Done", unchecked: "Not checked" };
export interface Seen {
  readonly job: Job;
  readonly is: Standing;
  /** One line on it. */
  readonly line: string;
  /** When it got there. `null` while it moves. */
  readonly at: number | null;
  readonly wait: Wait | null;
}

/** What a teammate said at the end of its task. */
export const wordsOf = (output: unknown): string => {
  if (typeof output === "string") return output;
  // A coding run answers with a record of the run, its words under `answer`.
  const { answer, text } = (output ?? {}) as { answer?: unknown; text?: unknown };
  const words = answer ?? text;
  return typeof words === "string" ? words : "";
};

/** The first plain line of an answer. */
export const firstLine = (said: string): string => cut(plain(said).split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "", LONGEST.line);
/** An answer without the marks of Markdown that read badly as plain text. What is code stays as it is: `__init__` is a name, not bold. */
export function plain(said: string): string {
  const code: string[] = [];
  const aside = (_mark: string, inner: string) => `\ue000${code.push(inner) - 1}\ue001`;
  return said
    .replace(/```[^\n]*\n([^]*?)```/g, aside)
    .replace(/`([^`\n]+)`/g, aside)
    .replace(/\[([^\]\n]+)\]\((https?:[^\s)]+)\)/g, "$1 ($2)")
    .replace(/(?<!\w)(\*\*|__)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, "$2")
    .replace(/^#+\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "\u2022 ")
    .replace(/\ue000(\d+)\ue001/g, (mark, at) => code[Number(at)] ?? mark)
    .trim();
}

const CALLED_OFF = "Called off before it finished";
/** What became of `job`, from the record, its live task and the clock. */
export function see(list: JobList, job: Job, live: Live | undefined, now: number): Seen {
  const seen = (is: Standing, line: string, at: number | null = null, wait: Wait | null = null): Seen => ({ job, is, line, at, wait });
  if (list.startedAt === null) return seen("ready", "");
  if (isHanded(job, now)) return seen("queued", `Handing it to ${job.toName}`);
  if (job.taskId === null) return seen("unsent", job.refused ?? "Not started yet");
  // Tried again from the task list in Teammates: how it ended before no longer counts.
  const again = live !== undefined && ["queued", "running", "waiting"].includes(live.status);
  const { ending } = job;
  if (ending === null || again) {
    const wait = live?.waits[0];
    if (wait !== undefined) return seen("needs", wait.prompt, wait.since, wait);
    if (live?.status === "cancelled") return seen("blocked", CALLED_OFF, live.completedAt);
    // Endings are heard one by one, after the checker's replies.
    if (live !== undefined && live.completedAt !== null && !again) return seen("checking", "Finished. Job Checker reads it next");
    return live?.startedAt == null ? seen("queued", `${job.toName} is about to start`) : seen("working", `${job.toName} is working on it`);
  }
  if (ending.how === "cancelled" && !job.settled) return seen("blocked", CALLED_OFF, ending.at);
  if (job.settled) return seen("done", job.signed?.line ?? (firstLine(ending.said) || "Finished"), ending.at);
  if (job.signed !== null && (ending.how === "completed" || job.signed.as !== "done")) return seen(job.signed.as, job.signed.line, ending.at);
  if (ending.how === "errored") return seen("blocked", firstLine(ending.said) || "It stopped without saying why", ending.at);
  return now - ending.at < CHECK_MS ? seen("checking", "Finished. Job Checker is reading the answer") : seen("unchecked", firstLine(ending.said) || "Finished without an answer", ending.at);
}

export const isMoving = (is: Standing): boolean => is === "queued" || is === "working" || is === "checking" || is === "ready";
const ORDER: Readonly<Record<Standing, number>> = { needs: 0, blocked: 1, unsent: 1, unchecked: 2, done: 3, checking: 4, working: 5, queued: 6, ready: 7 };
/** What needs the user first, then what went wrong, then what went well, then what is under way. */
export const inOrder = (seen: readonly Seen[]): readonly Seen[] => [...seen].sort((a, b) => ORDER[a.is] - ORDER[b.is]);

/** "1 done, 1 blocked, 1 needs you". */
export function tally(seen: readonly Seen[]): string {
  const count = (...is: Standing[]) => seen.filter((one) => is.includes(one.is)).length;
  const done = count("done");
  if (done > 1 && done === seen.length) return `All ${done} done`;
  const part = (many: number, words: string) => (many === 0 ? [] : [`${many} ${words}`]);
  const need = count("needs");
  return [
    ...part(done, "done"),
    ...part(count("unchecked"), "finished, not checked"),
    ...part(count("blocked"), "blocked"),
    ...part(count("unsent"), "didn't start"),
    ...part(need, need === 1 ? "needs you" : "need you"),
    ...part(count("queued", "working", "checking"), "under way"),
  ].join(", ");
}

export const wordCount = (text: string): number => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
/** The answer was longer than the checker could read, so its word covers only the start. */
export const readInPart = (job: Job): boolean => job.signed !== null && (job.ending?.said.length ?? 0) > CHECKER_READS;

/** What the teammate is told beside the job itself. */
export const BRIEF =
  "This comes from the user's job list. The user may be away until it is finished. Work it to the end with what you have, and make the small choices yourself, saying at the end which you made. " +
  "If it can't be done without a decision only the user can make, ask one short question with askUser and stop there. " +
  "Answer with the result itself, whole, and nothing before it that announces or describes it. If you couldn't do it, or only part of it, start with that, and why. " +
  "The job list's own rule, not the user's: do nothing outside this app. Send no message to people, publish nothing and buy nothing. If that stops the job, call it a rule of the job list.";
/** The words that send a finished job back to the same teammate, in the same conversation. They are an instruction, so they hold only the user's own words: never the checker's line, which comes from what a teammate read. The job comes first, as a task is named by how it starts. */
export function goOn(job: Job, words: string | undefined): string {
  if (words === undefined) return `${job.text}\n\nTry this again: last time it didn't get done.`;
  return job.signed?.as === "needs"
    ? `${job.text}\n\nThe user read your last answer, and this settles what it left open: ${words.trim()}\n\nGo on with the job, and answer with the whole result.`
    : `${job.text}\n\nThe user read your last answer and sent it back: ${words.trim()}\n\nDo the job again with that in mind, and answer with the whole result.`;
}
