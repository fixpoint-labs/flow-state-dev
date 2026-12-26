/**
 * How the past is put together: pure rules, no imports. `recordsOf` keeps what one conversation
 * recorded and `historyOf` joins every conversation. The Time Machine plugin reads the past the same way.
 *
 * Every state is dated by the task's own times, never by the time of the item it came in: an item
 * that changes again in the same turn keeps its first time and its last state.
 */

export type State = "queued" | "working" | "waiting" | "done" | "failed" | "stopped";
export const ended = (state: State): boolean => state === "done" || state === "failed" || state === "stopped";

/** Something the user said that work went by: an answer, a yes or a no, words sent into a task, or a message. */
export interface Said {
  readonly key: string;
  readonly at: number;
  readonly kind: "answer" | "yes" | "no" | "word" | "message";
  readonly words: string;
  /** What was asked, for an answer, a yes or a no. */
  readonly about?: string;
  /** Who it was said to. */
  readonly who?: string;
  readonly task?: string;
}
export interface Question {
  readonly key: string;
  readonly at: number;
  readonly who?: string;
  readonly prompt: string;
  readonly task?: string;
  /** Absent while open. `loose`: closed by then, and when or by whom wasn't read. */
  readonly end?: { readonly at: number; readonly how: "answered" | "closed"; readonly said?: string; readonly loose?: true };
}
export interface Task {
  readonly key: string;
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly who?: string;
  /** Each state and when it began, oldest first. */
  readonly steps: readonly { readonly at: number; readonly state: State }[];
  /** When each try after the first began. */
  readonly tries: readonly { readonly at: number; readonly n: number }[];
  /** When it was last seen waiting. */
  readonly waited?: number;
  /** The task this one is part of. */
  readonly parent?: string;
  /** The message of the user's that started it. */
  readonly origin?: string;
  /** What it answered with, or a part of it. */
  readonly result?: string;
}
export interface Failure {
  readonly key: string;
  readonly at: number;
  readonly task: string;
  readonly title: string;
  readonly why?: string;
}
export interface History {
  readonly tasks: readonly Task[];
  readonly questions: readonly Question[];
  readonly said: readonly Said[];
  readonly failures: readonly Failure[];
}
export const NOTHING: History = { tasks: [], questions: [], said: [], failures: [] };
// What a conversation recorded -----------------------------------------------------------------

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : undefined);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
const time = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(obj).filter((one) => one !== undefined) : []);

/** A task as it stood at one time. */
interface Snapshot {
  readonly id: string;
  readonly task: Raw;
  /** The turn that filed it, when this is the filing. */
  readonly filedIn?: string;
}
export interface Records {
  readonly sessionId: string;
  readonly who?: string;
  /** From the live list, which knows the conversation that filed each task. */
  readonly live?: true;
  readonly snapshots: readonly Snapshot[];
  readonly messages: readonly { readonly id: string; readonly at: number; readonly words: string; readonly turn: string }[];
  readonly stops: readonly { readonly id: string; readonly at: number; readonly prompt: string; readonly task?: string }[];
  readonly resumes: readonly { readonly id: string; readonly at: number; readonly how: string; readonly data: unknown }[];
}

const KEPT = ["title", "goal", "status", "attempts", "assignee", "parent", "holds", "steers", "run", "error", "output", "cancelledVia", "revision", "createdAt", "updatedAt", "startedAt", "completedAt"];
/** Only what the rules read: a stored task carries its whole result. */
const slim = (task: Raw): Raw => Object.fromEntries(KEPT.flatMap((key) => (task[key] == null ? [] : [[key, task[key]]])));

/** How soon after a task was made its first item is written, at most. */
const FILING = 5_000;
const FOR_USER = new Set(["user_approval", "user_input", "human_approval", "human_input"]); // retired-name-refusal: stops an older app stored

/** What the items of one conversation say about the past. `mine`: the user talks here, so its messages are theirs. */
export function recordsOf(sessionId: string, items: readonly unknown[], mine: boolean, who?: string): Records {
  const snapshots: Snapshot[] = [];
  const messages: Records["messages"][number][] = [];
  const stops: Records["stops"][number][] = [];
  const resumes: Records["resumes"][number][] = [];
  for (const raw of items) {
    const item = obj(raw);
    const at = time(item?.ts);
    if (item === undefined) continue;
    if (item.type === "data" && item.dataType === "task-change") {
      const change = obj(item.value);
      const task = obj(change?.task);
      const id = text(change?.taskId);
      if (task === undefined || id === undefined) continue;
      // A later change in the turn that filed it takes the item over, and leaves it the time of the filing.
      const [created, first] = [time(task.createdAt), at];
      const filed = change!.kind === "added" || (mine && created !== undefined && first !== undefined && Math.abs(first - created) < FILING);
      snapshots.push({ id, task: slim(task), ...(filed && typeof item.requestId === "string" ? { filedIn: item.requestId } : {}) });
    } else if (item.type === "message" && item.role === "user" && mine && at !== undefined) {
      // A line from a teammate names it and is hidden from the conversation. One with more than words was delivered by the app.
      if (item.agentName !== undefined || obj(item.itemVisibility)?.client === false || item.metadata !== undefined || item.taskId !== undefined) continue;
      const words = list(item.content).flatMap((part) => text(part.text) ?? []).join("\n");
      if (words !== "") messages.push({ id: String(item.id), at, words, turn: String(item.requestId) });
    } else if (item.type === "suspension" && at !== undefined && (item.kind !== undefined || FOR_USER.has(String(item.reason)))) {
      stops.push({ id: String(item.suspensionId), at, prompt: text(item.title) ?? text(item.message) ?? "Something", ...(text(item.taskId) === undefined ? {} : { task: text(item.taskId) }) });
    } else if (item.type === "suspension_resume") {
      const when = time(item.resolvedAt) ?? at;
      if (when !== undefined) resumes.push({ id: String(item.suspensionId), at: when, how: String(item.resolution), data: item.resumeData });
    }
  }
  return { sessionId, ...(who === undefined ? {} : { who }), snapshots, messages, stops, resumes };
}

/** A task of the live list, as one more record of how it stands. */
export const recordOfRow = (row: Raw): Records => ({ sessionId: String(row.ownerSessionId), live: true, snapshots: [{ id: String(row.id), task: slim(row) }], messages: [], stops: [], resumes: [] });

// Every conversation, joined ------------------------------------------------------------------

const STATES: Readonly<Record<string, State>> = { queued: "queued", running: "working", waiting: "waiting", done: "done", failed: "failed", cancelled: "stopped" };

/** Words in an answer's data: the value itself, or the note beside it. */
function wordsIn(data: unknown): string | undefined {
  if (typeof data === "string") return text(data);
  const found = obj(data);
  if (found === undefined) return undefined;
  for (const key of ["words", "note", "value", "text", "message", "comment", "feedback", "data"]) {
    const words = wordsIn(found[key]);
    if (words !== undefined) return words;
  }
  return undefined;
}

/** The words of a task's result. A result of another shape has none to show. */
function resultIn(output: unknown): string | undefined {
  const words = typeof output === "string" ? text(output) : wordsIn(output) ?? ["answer", "summary", "result"].map((key) => text(obj(output)?.[key])).find((one) => one !== undefined);
  return words === undefined ? undefined : short(words, 700);
}

const byTime = <T extends { readonly at: number }>(a: T, b: T) => a.at - b.at;
/** The first line that says something, short enough for a card. */
export function short(words: string, most = 180): string {
  const line = words.replace(/\s+/g, " ").trim();
  return line.length <= most ? line : `${line.slice(0, most - 1).trimEnd()}…`;
}

export function historyOf(records: readonly Records[]): History {
  const said = new Map<string, Said>();
  const questions = new Map<string, Question>();
  const failures = new Map<string, Failure>();
  const resumed = new Map(records.flatMap((one) => one.resumes.map((resume) => [resume.id, resume] as const)));

  /** How a stop for the user ended, and what they said to end it. */
  const answered = (id: string, prompt: string, extra: Pick<Said, "who" | "task">): Question["end"] => {
    const resume = resumed.get(id);
    if (resume === undefined) return undefined;
    const { how, at, data } = resume;
    const note = wordsIn(data);
    const refused = how === "rejected" || (obj(data)?.approved === false);
    const kind = refused ? "no" : how === "approved" ? "yes" : how === "submitted" ? "answer" : undefined;
    // Skipped, timed out, cancelled: it ended, and nobody decided it.
    if (kind === undefined) return { at, how: "closed" };
    const key = `stop:${id}`;
    said.set(key, { key, at, kind, words: note ?? (kind === "no" ? "No" : kind === "yes" ? "Yes" : "Done"), about: prompt, ...extra });
    return { at, how: "answered", said: key };
  };

  const byTask = new Map<string, { sessionId: string; id: string; snapshots: Raw[]; origin?: string }>();
  for (const one of records) {
    const turns = new Map(one.messages.map((message) => [message.turn, `message:${message.id}`]));
    for (const { id, at, words } of one.messages) said.set(`message:${id}`, { key: `message:${id}`, at, kind: "message", words, ...(one.who === undefined ? {} : { who: one.who }) });
    for (const { id, task, filedIn } of one.snapshots) {
      const held = byTask.get(id) ?? { sessionId: one.sessionId, id, snapshots: [] };
      held.snapshots.push(task);
      const origin = filedIn === undefined ? undefined : turns.get(filedIn);
      if (origin !== undefined) held.origin = origin;
      // The conversation that filed it owns it; a run's own conversation only reports on it.
      if (filedIn !== undefined || one.live === true) held.sessionId = one.sessionId;
      byTask.set(id, held);
    }
  }
  const tasks = [...byTask.values()].flatMap(({ id, snapshots, origin, sessionId }): Task[] => {
    snapshots.sort((a, b) => (time(a.updatedAt) ?? 0) - (time(b.updatedAt) ?? 0) || (time(a.revision) ?? 0) - (time(b.revision) ?? 0));
    const last = snapshots.at(-1)!;
    const created = time(last.createdAt) ?? time(snapshots[0]!.createdAt);
    if (created === undefined) return [];
    const who = text(last.assignee);
    const title = short(text(last.title) ?? text(last.goal) ?? "A task", 120);
    const whose = { ...(who === undefined ? {} : { who }), task: id };

    const points: { at: number; state: State; sure: number }[] = [{ at: created, state: "queued", sure: 0 }];
    const tries = new Map<number, number>();
    for (const task of snapshots) {
      const state = STATES[String(task.status)] ?? "queued";
      const at = (ended(state) ? time(task.completedAt) : undefined) ?? time(task.updatedAt) ?? created;
      const started = time(task.startedAt);
      if (started !== undefined) points.push({ at: started, state: "working", sure: 1 });
      const run = obj(task.run);
      const ran = time(run?.startedAt);
      if (ran !== undefined) points.push({ at: ran, state: "working", sure: 1 });
      points.push({ at, state, sure: 2 });
      const n = time(task.attempts) ?? 1;
      if (n > 1 && state === "working") tries.set(n, Math.min(tries.get(n) ?? Infinity, ran !== undefined && time(run?.attempt) === n ? ran : at));
      if (state === "failed") {
        const key = `failed:${id}:${at}`;
        const why = text(task.error);
        failures.set(key, { key, at, task: id, title, ...(why === undefined ? {} : { why: short(why, 240) }) });
      }
    }
    points.sort((a, b) => a.at - b.at || a.sure - b.sure);
    const steps: { at: number; state: State }[] = [];
    for (const { at, state } of points) {
      if (steps.at(-1)?.at === at) steps.pop();
      if (steps.at(-1)?.state !== state) steps.push({ at, state });
    }

    // A No to an approval cancels the task, and its words are kept only as the reason.
    const nos = new Map<string, Said>();
    for (const task of snapshots) {
      const [at, reason] = [time(task.completedAt), text(task.error)];
      if (task.status !== "cancelled" || task.cancelledVia !== "action" || at === undefined || reason === undefined) continue;
      for (const hold of list(task.holds)) {
        const ask = obj(hold.ask);
        const no = `No to "${String(ask?.prompt)}"`;
        if (hold.actor !== "user" || ask?.kind !== "approval" || !reason.startsWith(no) || list(task.steers).some((steer) => steer.answers === hold.id)) continue;
        const key = `no:${String(hold.id)}`;
        nos.set(String(hold.id), { key, at, kind: "no", words: text(reason.slice(no.length).replace(/^:/, "")) ?? "No", about: String(ask.prompt), ...whose });
      }
    }
    for (const no of nos.values()) said.set(no.key, no);

    // Questions, from every copy of the task: an answered stop is taken off the later ones.
    for (const [index, task] of snapshots.entries()) {
      const steers = list(task.steers);
      for (const steer of steers) {
        const [key, at, words] = [`steer:${String(steer.id)}`, time(steer.at), text(steer.message)];
        if (steer.from !== "user" || at === undefined || words === undefined) continue;
        const about = list(task.holds).find((hold) => hold.id === steer.answers);
        const prompt = text(obj(about?.ask)?.prompt);
        const approval = obj(about?.ask)?.kind === "approval";
        const kind = approval ? (/^no\b/i.test(words) ? "no" : "yes") : prompt === undefined ? "word" : "answer";
        said.set(key, { key, at, kind, words, ...(prompt === undefined ? {} : { about: prompt }), ...whose });
      }
      for (const hold of list(task.holds)) {
        const ask = obj(hold.ask);
        const source = obj(hold.source);
        const [at, prompt] = [time(hold.openedAt), text(ask?.prompt) ?? text(ask?.title)];
        if (hold.actor !== "user" || at === undefined || prompt === undefined) continue;
        const stop = source?.kind === "suspension";
        const key = stop ? `stop:${String(source!.suspensionId)}` : `hold:${String(hold.id)}`;
        let end = questions.get(key)?.end;
        if (stop) {
          end ??= answered(String(source!.suspensionId), prompt, whose);
          const after = snapshots.slice(index + 1).find((later) => !list(later.holds).some((one) => one.id === hold.id));
          if (end === undefined && after !== undefined) end = { at: time(after.updatedAt) ?? at, how: "closed" };
        } else {
          const steer = steers.find((one) => one.answers === hold.id);
          const when = time(steer?.at);
          const no = nos.get(String(hold.id));
          if (no !== undefined) end = { at: no.at, how: "answered", said: no.key };
          else if (when !== undefined) end = { at: when, how: steer!.from === "user" ? "answered" : "closed", ...(steer!.from === "user" ? { said: `steer:${String(steer!.id)}` } : {}) };
          else if (steer !== undefined && end === undefined) end = { at: time(task.completedAt) ?? time(task.updatedAt) ?? at, how: "closed", loose: true };
        }
        // Ending the task closes every question it had open, also when it is tried again later.
        const over = steps.find((step) => ended(step.state) && step.at >= at);
        if (over !== undefined && (end === undefined || end.loose === true)) end = { at: over.at, how: "closed", ...(end?.loose === true ? { loose: true } : {}) };
        questions.set(key, { key, at, prompt, ...whose, ...(end === undefined ? {} : { end }) });
      }
    }
    const waited = snapshots.filter((task) => task.status === "waiting").reduce((most, task) => Math.max(most, time(task.updatedAt) ?? 0), 0);
    // The live list leaves it out.
    const result = snapshots.map((task) => resultIn(task.output)).filter((one) => one !== undefined).at(-1);
    const parent = snapshots.map((task) => text(task.parent)).filter((one) => one !== undefined).at(-1);
    return [{ key: id, id, sessionId, title, steps, tries: [...tries].map(([n, at]) => ({ n, at })).sort(byTime), waited, ...(who === undefined ? {} : { who }), ...(parent === undefined ? {} : { parent }), ...(origin === undefined ? {} : { origin }), ...(result === undefined ? {} : { result }) }];
  });

  // A stop in a conversation. One of a task whose later copies no longer hold it names the task itself.
  const byId = new Map(tasks.map((task) => [task.key, task]));
  for (const one of records)
    for (const { id, at, prompt, task: behind } of one.stops) {
      const key = `stop:${id}`;
      if (questions.has(key)) continue;
      const task = byId.get(behind ?? "");
      const who = task?.who ?? one.who;
      const whose = { ...(who === undefined ? {} : { who }), ...(task === undefined ? {} : { task: task.key }) };
      const over = task?.steps.find((step) => ended(step.state) && step.at >= at);
      const end = answered(id, prompt, whose) ?? (over === undefined ? undefined : ({ at: over.at, how: "closed" } as const));
      questions.set(key, { key, at, prompt, ...whose, ...(end === undefined ? {} : { end }) });
    }
  return { tasks: tasks.sort((a, b) => a.steps[0]!.at - b.steps[0]!.at), questions: [...questions.values()].sort(byTime), said: [...said.values()].sort(byTime), failures: [...failures.values()].sort(byTime) };
}
