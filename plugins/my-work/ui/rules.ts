/**
 * What each desk shows, worked out from what Workstation reports and nothing else: the roster, the
 * tasks, what waits on the user, and which teammates are replying. Pure, with no imports.
 */

export interface Teammate {
  readonly id: string;
  readonly name: string;
  /** One of Workstation's bot faces, by name. */
  readonly face: string;
  readonly color: string;
  readonly about: string;
  /** It has a conversation. Coder has none: work reaches it as tasks. */
  readonly talks: boolean;
}
export interface Hold {
  readonly id: string;
  readonly actor: string;
  readonly source: { readonly kind: string };
  readonly ask: { readonly kind: string; readonly prompt: string; readonly onReject?: string };
  readonly midway?: boolean;
}
export interface Task {
  readonly id: string;
  readonly ownerSessionId: string;
  /** Whose conversation holds it: `@<teammate id>`. */
  readonly owner: string;
  readonly title: string;
  readonly goal?: string | null;
  readonly status: string;
  readonly assignee: string | null;
  readonly run: { readonly sessionId: string; readonly requestId?: string } | null;
  readonly error: string | null;
  readonly holds: readonly Hold[];
  readonly boardRef?: string;
  /** The tasks of the same board it waits for. */
  readonly deps?: readonly string[];
  /** What was said to it since. One that `answers` a hold closes it, and the hold stays listed. */
  readonly steers?: readonly { readonly answers?: string }[];
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}
/** Something that waits on the user, and where its answer goes. */
export interface Ask {
  readonly id: string;
  readonly source: { readonly kind: string; readonly flowId: string | null; readonly sessionId: string | null; readonly requestId?: string; readonly suspensionId?: string; readonly action?: string | null; readonly taskId?: string };
  readonly ask: { readonly kind: string; readonly prompt: string; readonly title?: string };
  readonly openedAt: number;
  readonly answerable: boolean;
  readonly detail?: { readonly workerId?: string | null; readonly shape?: string; readonly allow?: readonly string[]; readonly resumeSchema?: unknown };
}
export interface Waiting {
  readonly task: { readonly board: string; readonly taskId: string } | null;
  readonly holds: readonly Ask[];
}
/** Everything the office is drawn from, at one moment. */
export interface Facts {
  readonly team: readonly Teammate[];
  readonly tasks: readonly Task[];
  readonly waiting: readonly Waiting[];
  /** Questions kept out of the way: you set them aside, or whoever asked has left. */
  readonly aside?: readonly Aside[];
  /** The teammates with a reply running in a conversation. */
  readonly replying: ReadonlySet<string>;
  /** The teammates whose papers are in the air, on their way to other desks. */
  readonly handing?: ReadonlySet<string>;
}

export interface Aside {
  readonly ask: Ask;
  readonly held: Waiting["task"];
  /** It was asked in a conversation of a teammate who isn't on the team any more. You can't bring it back into the list. */
  readonly left: boolean;
}
/** `facts` with the questions in `ids`, and those of teammates who left, moved out of the way. One about a task stays, whoever asked it: the task is still in a list. */
export function setAside(facts: Facts, ids: ReadonlySet<string>): Facts {
  const aside: Aside[] = [];
  const waiting = facts.waiting.flatMap((one) => {
    const holds = one.holds.filter((ask) => {
      const by = ask.detail?.workerId;
      const left = one.task === null && by != null && !facts.team.some((mate) => mate.id === by);
      if (!left && !ids.has(ask.id)) return true;
      aside.push({ ask, held: one.task, left });
      return false;
    });
    return holds.length === 0 ? [] : [{ ...one, holds }];
  });
  return { ...facts, waiting, aside };
}

export type State = "needs" | "working" | "silent" | "waiting" | "stuck" | "free";
export interface Desk {
  readonly who: Teammate;
  readonly state: State;
  /** What it is doing, in a few words. */
  readonly line: string;
  /** The task it is on, or the one that failed. */
  readonly task?: Task;
  /** When what it is doing began. */
  readonly since?: number;
  readonly asks: readonly { readonly ask: Ask; readonly task?: Task }[];
  /** The teammates it handed open work to. */
  readonly waitsFor: readonly string[];
  readonly upNext: readonly Task[];
  /** Newest first. */
  readonly ended: readonly Task[];
  readonly doneToday: number;
}

export const LEAD = "teammates.chief-of-staff";
/** A running task renews itself every 40 seconds. One that hasn't for this long has nobody on it. */
export const SILENT_AFTER = 150_000;
export const DAY = 24 * 60 * 60_000;

const OPEN = new Set(["queued", "running", "waiting"]);
export const isOpen = (task: Task) => OPEN.has(task.status);
/** The desk a task was handed out from. */
export const from = (task: Task) => task.owner.replace(/^@/, "");
/** The desk a task is on: whoever it is for, else whoever keeps it. */
export const to = (task: Task) => task.assignee ?? from(task);
export const handedOver = (task: Task) => from(task) !== to(task);
/** Task ids are only unique in their own conversation. */
export const keyOf = (task: Task) => `${task.ownerSessionId}/${task.id}`;
export const isAbout = ({ task: held }: Pick<Waiting, "task">, task: Task) => held !== null && held.taskId === task.id && held.board.startsWith(`${task.ownerSessionId}.`);
/** How many open tasks can't start until `task` is done, straight or through another. Ids are only unique on one board. */
export function behind(task: Task, tasks: readonly Task[]): number {
  const open = tasks.filter((one) => isOpen(one) && one.ownerSessionId === task.ownerSessionId && one.boardRef === task.boardRef);
  const held = new Set([task.id]);
  for (let before = 0; before !== held.size; ) {
    before = held.size;
    for (const one of open) if (one.deps?.some((id) => held.has(id))) held.add(one.id);
  }
  return held.size - 1;
}
const at = (task: Task) => task.completedAt ?? task.updatedAt ?? task.createdAt ?? 0;

/** Chief of Staff first, then the team in the order Workstation lists it: a desk doesn't move when its state changes. */
export const inOrder = (team: readonly Teammate[]): Teammate[] => [...team.filter((one) => one.id === LEAD), ...team.filter((one) => one.id !== LEAD)];

const putWhenFiled = (hold: Hold | undefined) => hold?.source.kind === "task" && hold.midway !== true;

/** The desk a question is on: a question put when the task was filed is the filer's, any other its who works on it. One from nobody here is Chief of Staff's, so none goes unseen. */
function deskAsking(ask: Ask, task: Task | undefined, team: readonly Teammate[]): string {
  const id = task === undefined ? ask.detail?.workerId : putWhenFiled(task.holds.find((hold) => hold.id === ask.id)) ? from(task) : to(task);
  return team.some((one) => one.id === id) ? id! : LEAD;
}

const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0);

export function deskOf(who: Teammate, facts: Facts, now: number): Desk {
  const name = (id: string) => facts.team.find((one) => one.id === id)?.name ?? "someone who left";
  const mine = facts.tasks.filter((task) => to(task) === who.id);
  const asks = facts.waiting.flatMap(({ task: held, holds }) => {
    const task = facts.tasks.find((one) => isAbout({ task: held }, one));
    return holds.filter((ask) => deskAsking(ask, task, facts.team) === who.id).map((ask) => ({ ask, ...(task === undefined ? {} : { task }) }));
  });
  const running = mine.filter((task) => task.status === "running").sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const live = running.find((task) => now - (task.updatedAt ?? 0) < SILENT_AFTER);
  const parked = mine.find((task) => task.status === "waiting");
  const waitsFor = [...new Set(facts.tasks.filter((task) => isOpen(task) && handedOver(task) && from(task) === who.id).map(to))];
  const upNext = mine.filter((task) => task.status === "queued");
  const ended = mine.filter((task) => !isOpen(task)).sort((a, b) => at(b) - at(a));
  const rest = { who, asks, waitsFor, upNext, ended, doneToday: ended.filter((task) => task.status === "done" && at(task) >= startOfDay(now)).length };
  const be = (state: State, line: string, task?: Task, since?: number | null): Desk => ({ ...rest, state, line, ...(task === undefined ? {} : { task }), ...(since == null ? {} : { since }) });

  if (asks.length > 0) {
    const [{ ask, task }] = asks as [{ ask: Ask; task?: Task }];
    return be("needs", ask.ask.kind === "approval" ? "Needs your OK" : ask.ask.kind === "review" ? "Needs your review" : "Has a question", task, ask.openedAt);
  }
  if (live !== undefined) return be("working", live.title, live, live.startedAt);
  if (facts.handing?.has(who.id)) return be("working", "Handing out work");
  if (facts.replying.has(who.id)) return be("working", "Thinking");
  if (running[0] !== undefined) return be("silent", "Not responding", running[0], running[0].updatedAt);
  if (parked?.holds.some((hold) => hold.ask.kind === "external" && !parked.steers?.some((steer) => steer.answers === hold.id))) return be("waiting", "Waiting on a pull request", parked);
  if (waitsFor.length > 0) return be("waiting", waitsFor.length === 1 ? `Waiting for ${name(waitsFor[0]!)}` : `Waiting for ${waitsFor.length} others`, parked);
  if (parked !== undefined) return be("waiting", "Task on hold", parked);
  // A failure takes the tasks that needed it down too: those are cancelled, and must not hide it.
  const last = ended.find((task) => task.status !== "cancelled");
  // Anything filed after the failure is a fresh start.
  if (last?.status === "failed" && now - at(last) < DAY && !upNext.some((task) => (task.createdAt ?? 0) > at(last))) return be("stuck", "Last task failed", last, at(last));
  if (upNext.length > 0) return be("free", upNext.length === 1 ? "1 task up next" : `${upNext.length} tasks up next`);
  if (last?.status === "done" && now - at(last) < 2 * 60_000) return be("free", "Just finished", last, at(last));
  return be("free", "Free");
}

/** It has something to show for itself: a task just done, or the answer to your request. */
export const isGlad = (desk: Desk) => desk.line === "Just finished" || desk.line === "Has your answer";

/** The office in one line, in parts. Each part names the desks it counts. */
export function headline(desks: readonly Desk[]): readonly { readonly text: string; readonly desks: readonly string[] }[] {
  const on = (...states: State[]) => desks.filter((desk) => states.includes(desk.state));
  const part = (those: readonly Desk[], text: string) => (those.length === 0 ? [] : [{ text, desks: those.map((desk) => desk.who.id) }]);
  const needs = on("needs");
  const working = on("working");
  const stuck = on("stuck", "silent");
  const waiting = needs.length + working.length > 0 ? [] : on("waiting");
  const parts = [
    ...part(needs, needs.length === 1 ? `${needs[0]!.who.name} needs you` : `${needs.length} need you`),
    ...part(working, `${working.length} at work`),
    ...part(stuck, `${stuck.length} stuck`),
    ...part(waiting, `${waiting.length} waiting`),
  ];
  return parts.length === 0 ? [{ text: "All quiet", desks: [] }] : parts;
}

/** A sheet of paper that crosses the office. */
export interface Flight {
  readonly key: string;
  readonly title: string;
  readonly from: string;
  readonly to: string;
  readonly kind: "handout" | "done";
}

/** The papers that fly between two readings. `before` undefined is the first reading: what was already there doesn't fly. */
export function flights(before: readonly Task[] | undefined, after: readonly Task[]): Flight[] {
  if (before === undefined) return [];
  const known = new Map(before.map((task) => [keyOf(task), task]));
  return [...after]
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .filter(handedOver)
    .flatMap((task) => {
      const was = known.get(keyOf(task));
      const paper = (kind: Flight["kind"], start: string, end: string): Flight => ({ key: `${keyOf(task)}/${kind}`, title: task.title, from: start, to: end, kind });
      const out = was === undefined ? [paper("handout", from(task), to(task))] : [];
      return task.status === "done" && was?.status !== "done" ? [...out, paper("done", to(task), from(task))] : out;
    });
}

/** "just now", "4 min", "2 h", "3 days": how long ago, or for how long. */
export function span(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}
