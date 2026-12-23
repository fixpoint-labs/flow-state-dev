/**
 * The rules of a night: what the tray holds, what each edit does to it, and what became of a job.
 *
 * Pure, and shared: the server (`kit/`) applies edits here, and the screen words its card here. It
 * lives in `ui/` because a screen can't import from `kit/`.
 */

/** What Owl says of a finished job, read against what was wanted. */
export type Verdict = "done" | "blocked" | "needs";

export interface Job {
  readonly id: string;
  /** What should be done by morning. It is the task's goal, word for word. */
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
  /** Owl's reading of that ending. */
  readonly signed: { readonly as: Verdict; readonly line: string } | null;
}
export interface Night {
  /** When the night was started; `null` while the tray fills. */
  readonly startedAt: number | null;
  readonly jobs: readonly Job[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const NO_NIGHT: Night = { startedAt: null, jobs: [], version: 0 };
export const MOST_JOBS = 8;
/** Most characters kept: a job's `text`, the one `line` on the card, all a teammate `said` at the end, and why a hand-over was `refused`. The first two are refused when longer, the others cut. */
export const LONGEST = { text: 600, line: 140, said: 12_000, refused: 400 } as const;
/** How long Owl gets to read an answer before the card says nobody has checked it. */
export const CHECK_MS = 3 * 60_000;

/** How long a window may take to hand a job over before it is offered again. */
export const HAND_OVER_MS = 60_000;

export type NewJob = Pick<Job, "id" | "text" | "to" | "toName" | "codeWith">;
/** What a screen may do. */
export type Edit =
  | { readonly do: "add"; readonly job: NewJob; readonly at: number }
  /** Take a job off the card. Its task, if one runs, is cancelled by the screen first. */
  | { readonly do: "drop"; readonly id: string }
  | { readonly do: "start"; readonly at: number }
  /** Take a job to hand it over again: a new try, or the user's answer to what turn `turn` ended with. */
  | { readonly do: "hand"; readonly id: string; readonly turn: number; readonly at: number }
  | { readonly do: "filed"; readonly id: string; readonly turn: number; readonly taskId: string }
  | { readonly do: "refused"; readonly id: string; readonly why: string }
  | { readonly do: "clear" };
/** What only the server writes: a task's ending, and Owl's reading of it. */
export type Heard =
  | { readonly do: "ended"; readonly id: string; readonly key: string; readonly taskId: string; readonly ending: NonNullable<Job["ending"]> }
  | { readonly do: "sign"; readonly taskId: string; readonly as: Verdict; readonly line: string };

/** An edit that can't be made, in words for whoever made it. */
export class Refused extends Error {}

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
/** Handed over, and nobody has heard how it ended. */
export const isOpen = (job: Job): boolean => job.taskId !== null && job.ending === null;

const isHanded = (job: Job, now: number): boolean => job.handedAt !== null && now - job.handedAt < HAND_OVER_MS;

function changed(night: Night, edit: Edit | Heard, fresh: string): Omit<Night, "version"> {
  const jobOf = (id: string): Job => {
    const job = night.jobs.find((one) => one.id === id);
    if (job === undefined) throw new Refused("That job isn't on the card any more.");
    return job;
  };
  const put = (job: Job) => ({ ...night, jobs: night.jobs.map((one) => (one.id === job.id ? job : one)) });
  switch (edit.do) {
    case "add": {
      const text = edit.job.text.trim();
      if (text === "") throw new Refused("Say what should be done.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long for one job. Keep it under ${LONGEST.text} characters.`);
      if (night.jobs.some((one) => one.id === edit.job.id)) return night;
      if (night.jobs.length >= MOST_JOBS) throw new Refused(`A night holds ${MOST_JOBS} jobs.`);
      if (night.jobs.some((one) => one.to === edit.job.to && oneLine(one.text).toLowerCase() === oneLine(text).toLowerCase())) throw new Refused(`${edit.job.toName} already has that job.`);
      return { ...night, jobs: [...night.jobs, { ...edit.job, text, turn: 0, next: fresh, handedAt: night.startedAt === null ? null : edit.at, taskId: null, refused: null, ending: null, signed: null }] };
    }
    case "drop": {
      const jobs = night.jobs.filter((one) => one.id !== edit.id);
      return { startedAt: jobs.length === 0 ? null : night.startedAt, jobs };
    }
    case "start":
      // Another window may have started it: only one of them hands the jobs over.
      if (night.startedAt !== null) throw new Refused("The night has already started.");
      if (night.jobs.length === 0) throw new Refused("The tray is empty.");
      return { ...night, startedAt: edit.at, jobs: night.jobs.map((job) => ({ ...job, handedAt: edit.at })) };
    case "hand": {
      const job = jobOf(edit.id);
      if (night.startedAt === null) throw new Refused("The night hasn't started.");
      if (edit.turn !== job.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (isOpen(job)) throw new Refused("That job is already under way.");
      if (isHanded(job, edit.at)) throw new Refused("That job is just being handed over.");
      return put({ ...job, handedAt: edit.at, refused: null });
    }
    case "filed": {
      const job = jobOf(edit.id);
      if (edit.taskId === job.taskId) return put({ ...job, handedAt: null, refused: null });
      // The first task of a turn is the job's. A window that filed a second one sees it isn't named here, and stops it.
      if (edit.turn !== job.turn + 1) return night;
      return put({ ...job, turn: edit.turn, next: fresh, taskId: edit.taskId, handedAt: null, refused: null, ending: null, signed: null });
    }
    case "refused":
      return put({ ...jobOf(edit.id), handedAt: null, refused: cut(oneLine(edit.why), LONGEST.refused) });
    case "clear":
      if (night.jobs.some(isOpen)) throw new Refused("A job is still open. Finish it or call it off first.");
      return NO_NIGHT;
    case "ended": {
      const job = night.jobs.find((one) => one.id === edit.id);
      if (job === undefined) return night;
      const heard = { handedAt: null, refused: null, ending: { ...edit.ending, said: cut(edit.ending.said, LONGEST.said) }, signed: null };
      if (edit.taskId === job.taskId) return put({ ...job, ...heard });
      // A quick task ends before the screen has said which one it filed.
      return edit.key === job.next ? put({ ...job, ...heard, turn: job.turn + 1, next: fresh, taskId: edit.taskId }) : night;
    }
    case "sign": {
      const job = night.jobs.find((one) => one.taskId === edit.taskId);
      if (job === undefined) throw new Refused("That task isn't one of tonight's jobs.");
      if (job.ending === null) throw new Refused("That job hasn't finished yet.");
      if (job.ending.how !== "completed" && edit.as === "done") throw new Refused("That task failed, so the job isn't done.");
      const line = oneLine(edit.line);
      if (line === "") throw new Refused("Say it in one line.");
      if (line.length > LONGEST.line) throw new Refused(`Too long. Keep the line under ${LONGEST.line} characters.`);
      return put({ ...job, signed: { as: edit.as, line } });
    }
  }
}

/** The night after `edit`; `fresh` is a new key, should a hand-over need one. Throws {@link Refused}. An edit that changes nothing gives back the same night. */
export function apply(night: Night, edit: Edit | Heard, fresh: string): Night {
  const next = changed(night, edit, fresh);
  return next === night ? night : { ...next, version: night.version + 1 };
}

/** One open question of a job's task, as far as the card answers it. */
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
  return missed === undefined ? job : { ...job, turn: job.turn + 1, taskId: missed.id, handedAt: null, refused: null, ending: null, signed: null };
}

/** Where a job stands. `needs`, `blocked`, `done` and `unchecked` are the morning's; the others are still moving. */
export type Standing = "tray" | "unsent" | "queued" | "working" | "checking" | "needs" | "blocked" | "done" | "unchecked";
export interface Seen {
  readonly job: Job;
  readonly is: Standing;
  /** One line on it. */
  readonly line: string;
  /** When it got there, for its star. `null` while it moves. */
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
/** An answer without the marks of Markdown that read badly as plain text. */
export const plain = (said: string): string => said.replace(/\*\*|__|`/g, "").replace(/^#+\s*/gm, "").replace(/^\s*[-*]\s+/gm, "• ").trim();

/** What became of `job`, from the record, its live task and the clock. */
export function see(night: Night, job: Job, live: Live | undefined, now: number): Seen {
  const seen = (is: Standing, line: string, at: number | null = null, wait: Wait | null = null): Seen => ({ job, is, line, at, wait });
  if (night.startedAt === null) return seen("tray", "");
  if (isHanded(job, now)) return seen("queued", `Handing it to ${job.toName}`);
  if (job.taskId === null) return seen("unsent", job.refused ?? "Not started yet");
  // Tried again from the task list in Teammates: how it ended before no longer counts.
  const again = live !== undefined && ["queued", "running", "waiting"].includes(live.status);
  const { ending } = job;
  if (ending === null || again) {
    const wait = live?.waits[0];
    if (wait !== undefined) return seen("needs", wait.prompt, wait.since, wait);
    // Endings are heard one by one, after Owl's replies.
    if (live !== undefined && live.completedAt !== null && !again) return seen("checking", "Finished. Owl reads it next");
    return live?.startedAt == null ? seen("queued", `${job.toName} is about to start`) : seen("working", `${job.toName} is working on it`);
  }
  if (job.signed !== null && (ending.how === "completed" || job.signed.as !== "done")) return seen(job.signed.as, job.signed.line, ending.at);
  if (ending.how === "cancelled") return seen("blocked", "Called off before it finished", ending.at);
  if (ending.how === "errored") return seen("blocked", firstLine(ending.said) || "It stopped without saying why", ending.at);
  return now - ending.at < CHECK_MS ? seen("checking", "Finished. Owl is checking the answer") : seen("unchecked", firstLine(ending.said) || "Finished without an answer", ending.at);
}

export const isMoving = (is: Standing): boolean => is === "queued" || is === "working" || is === "checking" || is === "tray";
const ORDER: Readonly<Record<Standing, number>> = { needs: 0, blocked: 1, unsent: 1, unchecked: 2, done: 3, checking: 4, working: 5, queued: 6, tray: 7 };
/** What needs the user first, then what went wrong, then what went well. The tray keeps its own order. */
export const inOrder = (seen: readonly Seen[]): readonly Seen[] => [...seen].sort((a, b) => ORDER[a.is] - ORDER[b.is]);

/** "1 done, 1 blocked, 1 needs you". */
export function tally(seen: readonly Seen[]): string {
  const count = (...is: Standing[]) => seen.filter((one) => is.includes(one.is)).length;
  const done = count("done");
  if (seen.length > 0 && done === seen.length) return done === 1 ? "Done" : `All ${done} done`;
  const part = (many: number, words: string) => (many === 0 ? [] : [`${many} ${words}`]);
  const need = count("needs");
  return [
    ...part(done, "done"),
    ...part(count("unchecked"), "finished, not checked"),
    ...part(count("blocked"), "blocked"),
    ...part(count("unsent"), "not started"),
    ...part(need, need === 1 ? "needs you" : "need you"),
    ...part(count("queued", "working", "checking"), "still going"),
  ].join(", ");
}

/** The sky: dusk while the tray fills, night while anything moves, dawn once nothing does. */
export const skyOf = (night: Night, seen: readonly Seen[]): "dusk" | "night" | "dawn" => (night.startedAt === null ? "dusk" : seen.some((one) => isMoving(one.is)) ? "night" : "dawn");

/** What the teammate is told beside the job itself. */
export const NIGHT_BRIEF =
  "The user handed this over for the night and is asleep. Work it to the end with what you have, and make the small choices yourself, saying which you made. " +
  "If it can't be done without a decision only the user can make, ask one short question with askUser and stop there. " +
  "Do nothing outside this app: send no message to people, publish nothing and buy nothing. " +
  "Start your answer with the result in one plain sentence. If you couldn't do it, say so in that sentence, and why.";
/** The words that send a finished job back to the same teammate, in the same conversation. They are an instruction, so they hold only the user's own words: never Owl's line, which comes from what a teammate read. */
export const goOn = (job: Job, answer: string | undefined): string => (answer === undefined ? `Try this again: last time it didn't get done.\n\nThe job: ${job.text}` : `The user's answer: ${answer.trim()}\n\nGo on with the job: ${job.text}`);
