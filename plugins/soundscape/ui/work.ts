/** What the team is doing, read into voices: one per piece of work under way or stuck. Pure: no page, no sound. */

/** A question that holds a piece of work, as much of it as the panel tab shows and answers. */
export interface Question {
  readonly id: string;
  readonly kind: string;
  readonly prompt: string;
  /** When it can be answered here; otherwise it is answered in its conversation. */
  readonly source: Source | undefined;
}
export type Source =
  | { readonly kind: "task"; readonly flowId: string | null; readonly sessionId: string | null; readonly action: string | null; readonly taskId: string }
  | { readonly kind: "suspension"; readonly flowId: string | null; readonly sessionId: string | null; readonly requestId: string; readonly suspensionId: string };

export interface Voice {
  /** Stays the same while the work goes from under way to stuck and back. */
  readonly id: string;
  readonly who: string;
  readonly what: string;
  readonly state: "working" | "stuck";
  /** When it got into this state, in ms. */
  readonly since: number | null;
  /** Which teammate's tune it has. */
  readonly tune: number;
  readonly failed: boolean;
  readonly questions: readonly Question[];
  /** What opens: its task, or its teammate's conversation. */
  readonly task?: { readonly sessionId: string; readonly taskId: string };
  readonly teammate?: string;
}

/** The parts of Workstation's `inbox` view used here. */
export interface Inbox {
  readonly items: readonly {
    readonly id: string;
    readonly since: number;
    readonly task: { readonly board: string; readonly taskId: string } | null;
    readonly holds: readonly {
      readonly id: string;
      readonly source: Source;
      readonly ask: { readonly kind: string; readonly prompt: string };
      readonly answerable: boolean;
      readonly detail?: { readonly sessionId: string | null; readonly workerId: string | null };
    }[];
  }[];
  readonly tasks: readonly {
    readonly boardRef: string;
    readonly ownerSessionId: string;
    readonly id: string;
    readonly title: string;
    readonly status: string;
    readonly assignee: string | null;
    readonly error: string | null;
    readonly updatedAt: number | null;
    readonly startedAt: number | null;
    readonly completedAt: number | null;
  }[];
}
export interface Teammate {
  readonly id: string;
  readonly name: string | null;
}
/** One conversation of the `workerSessions` view. */
export interface Talk {
  readonly id: string;
  readonly worker: string;
  readonly running: boolean;
  readonly updatedAt: number;
}

/** One read of the team's work. */
export interface Work {
  readonly voices: readonly Voice[];
  /** How each task stands, for telling finished work from cancelled work once its voice is gone. */
  readonly tasks: ReadonlyMap<string, string>;
}

/** A failure older than this is history, and no longer heard. */
const FAILED_FOR = 12 * 60 * 60 * 1000;
/** How many tunes there are to give out (`TUNES` in score.ts). */
export const TUNE_COUNT = 12;

/** Each teammate's tune: the same every time for the same team, and shared only once every tune is taken. */
export function tunesOf(ids: readonly string[]): Map<string, number> {
  const tunes = new Map<string, number>();
  const taken = new Set<number>();
  for (const id of [...new Set(ids)].sort()) {
    let tune = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % TUNE_COUNT;
    if (taken.size === TUNE_COUNT) taken.clear();
    while (taken.has(tune)) tune = (tune + 1) % TUNE_COUNT;
    taken.add(tune);
    tunes.set(id, tune);
  }
  return tunes;
}

const taskVoice = (board: string, id: string) => `task ${board} ${id}`;
export const talkVoice = (sessionId: string) => `talk ${sessionId}`;

/** What marks a stuck voice as left out: each thing that holds it. A new question has a mark of its own, so it is heard. */
export const marksOf = (voice: Voice): string[] => (voice.questions.length === 0 ? [`${voice.id} ${voice.since ?? ""}`] : voice.questions.map((question) => `${voice.id} ${question.id}`));
const isLeftOut = (voice: Voice, leftOut: readonly string[]) => voice.state === "stuck" && marksOf(voice).every((mark) => leftOut.includes(mark));

/** Every piece of work under way or stuck: stuck ones first, then the longest under way. */
export function readWork(input: { inbox: Inbox; team: readonly Teammate[]; talks: readonly Talk[]; now: number; leftOut: readonly string[] }): Work {
  const { inbox, team, talks, now } = input;
  const tunes = tunesOf(team.map((one) => one.id));
  const names = new Map(team.map((one) => [one.id, one.name]));
  const nameOf = (id: string | null) => (id === null ? "Someone" : (names.get(id) ?? id.split(".").at(-1)!));
  const tuneOf = (id: string | null) => tunes.get(id ?? "") ?? 0;
  const voices = new Map<string, Voice>();
  const questionsOf = (item: Inbox["items"][number]): Question[] =>
    item.holds.map((hold) => ({ id: hold.id, kind: hold.ask.kind, prompt: hold.ask.prompt, source: hold.answerable ? hold.source : undefined }));

  const held = new Map(inbox.items.flatMap((item) => (item.task === null ? [] : [[taskVoice(item.task.board, item.task.taskId), item] as const])));
  for (const task of inbox.tasks) {
    const id = taskVoice(task.boardRef, task.id);
    const base = { id, who: nameOf(task.assignee), what: task.title, tune: tuneOf(task.assignee), task: { sessionId: task.ownerSessionId, taskId: task.id } };
    const item = held.get(id);
    if (item !== undefined) voices.set(id, { ...base, state: "stuck", since: item.since, failed: false, questions: questionsOf(item) });
    else if (task.status === "failed") {
      const at = task.completedAt ?? task.updatedAt;
      if (at !== null && now - at < FAILED_FOR) voices.set(id, { ...base, state: "stuck", since: at, failed: true, questions: [] });
    }
    // Queued after it had started: answered or tried again, and about to go on.
    else if (task.status === "running" || (task.status === "queued" && task.startedAt !== null)) voices.set(id, { ...base, state: "working", since: task.startedAt, failed: false, questions: [] });
  }

  for (const talk of talks) {
    if (!talk.running) continue;
    const id = talkVoice(talk.id);
    voices.set(id, { id, who: nameOf(talk.worker), what: "Answering in a conversation", state: "working", since: talk.updatedAt, tune: tuneOf(talk.worker), failed: false, questions: [], teammate: talk.worker });
  }
  for (const item of inbox.items) {
    if (item.task !== null) continue;
    const detail = item.holds[0]?.detail;
    const worker = detail?.workerId ?? null;
    const id = detail?.sessionId ? talkVoice(detail.sessionId) : `item ${item.id}`;
    // Two questions in one conversation are one voice.
    const before = voices.get(id);
    voices.set(id, {
      id,
      who: nameOf(worker),
      what: "Asked you in a conversation",
      state: "stuck",
      since: before?.state === "stuck" ? before.since : item.since,
      tune: tuneOf(worker),
      failed: false,
      questions: [...(before?.questions ?? []), ...questionsOf(item)],
      ...(worker === null ? {} : { teammate: worker }),
    });
  }

  const kept = [...voices.values()].filter((voice) => !isLeftOut(voice, input.leftOut));
  kept.sort((a, b) => (a.state === b.state ? (a.since ?? 0) - (b.since ?? 0) || a.id.localeCompare(b.id) : a.state === "stuck" ? -1 : 1));
  return { voices: kept, tasks: new Map(inbox.tasks.map((task) => [taskVoice(task.boardRef, task.id), task.status])) };
}

/** What a change between two reads should sound like. Conversations in `ended` need one more look to know how they ended. */
export function changes(before: Work, after: Work, leftOut: readonly string[]): { landed: Voice[]; finished: Voice[]; ended: Voice[] } {
  const now = new Map(after.voices.map((voice) => [voice.id, voice]));
  const landed: Voice[] = [];
  const finished: Voice[] = [];
  const ended: Voice[] = [];
  for (const voice of before.voices) {
    const next = now.get(voice.id);
    if (next?.state === "working") {
      if (voice.state === "stuck") landed.push(next);
      continue;
    }
    // Still there and stuck, or left out by hand: nothing to hear.
    if (next !== undefined || isLeftOut(voice, leftOut)) continue;
    if (voice.id.startsWith("task ")) {
      const status = after.tasks.get(voice.id);
      if (voice.state === "stuck" && !voice.failed && (status === "done" || status === "waiting" || status === "queued")) landed.push(voice);
      if (status === "done") finished.push(voice);
    } else ended.push(voice);
  }
  return { landed, finished, ended };
}

const count = (n: number, words: string) => (n === 0 ? [] : [`${n} ${words}`]);
/** The team's work in a few words. */
export function inWords(voices: readonly Voice[]): string {
  const stuck = voices.filter((voice) => voice.state === "stuck").length;
  return [...count(stuck, "stuck"), ...count(voices.length - stuck, "working")].join(" · ") || "Nobody working";
}
