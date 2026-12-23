/** A theory as the wall shows it: what the room recorded, with what its task says is happening now. */
import { type Room, type Theory, theoryId } from "./rules";

export const CHIEF = "teammates.chief-of-staff";
export const TEAM = [
  { id: "teammates.war-room-tracer", name: "Tracer", does: "follows what fails through the code" },
  { id: "teammates.war-room-digger", name: "Digger", does: "goes through logs, data and settings" },
  { id: "teammates.war-room-lookout", name: "Lookout", does: "checks services outside" },
] as const;

/** A task, as far as the `inbox` view of Teammates' roster is read here. */
export interface Task {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly title: string;
  readonly status: string;
  readonly assignee: string | null;
  readonly error: string | null;
  readonly createdAt: number | null;
  readonly holds: readonly { readonly id: string; readonly actor?: string; readonly ask: { readonly kind: string; readonly prompt: string } }[];
}

/** Told in its own conversation, Chief of Staff files the tasks before the first teammate opens the room: this long before, at most. */
const HANDED_OUT = 5 * 60_000;

/** out, holds: a verdict. next, looking, asks: at work. stopped: it failed. unsettled: it ended with no verdict. */
export type State = "out" | "holds" | "next" | "looking" | "asks" | "stopped" | "unsettled";
export interface Card extends Pick<Theory, "id" | "text" | "by" | "verdict" | "why" | "lead"> {
  readonly state: State;
  readonly task: Task | undefined;
  /** What only the user can answer. `here`: the answer can be given on the card. */
  readonly ask: { readonly hold: string; readonly prompt: string; readonly here: boolean } | undefined;
}

const stateOf = (theory: Pick<Theory, "verdict" | "ended">, task: Task | undefined, ask: Card["ask"]): State => {
  if (theory.verdict !== "open") return theory.verdict;
  if (task === undefined) return theory.ended ? "unsettled" : "looking";
  if (task.status === "failed" || task.status === "cancelled") return "stopped";
  if (task.status === "done") return "unsettled";
  if (ask !== undefined) return "asks";
  return task.status === "queued" ? "next" : "looking";
};

/**
 * The cards of `room`: its theories, and tasks filed for it that nobody has started. `rooms`
 * are all of them: a conversation that ran an earlier room has that room's tasks too.
 */
export function cardsOf(room: Room, rooms: readonly Room[], tasks: readonly Task[] = []): Card[] {
  const latest = new Map<string, Task>();
  for (const task of tasks) {
    if (task.ownerSessionId !== room.desk) continue;
    const id = theoryId(task.id);
    if ((latest.get(id)?.createdAt ?? -1) <= (task.createdAt ?? 0)) latest.set(id, task);
  }
  const card = (theory: Omit<Theory, "id"> & { id: string }): Card => {
    const task = latest.get(theory.id);
    const hold = task?.status === "waiting" ? task.holds.find((one) => one.actor === "user" || one.ask.kind === "question") : undefined;
    const ask = hold === undefined ? undefined : { hold: hold.id, prompt: hold.ask.prompt, here: hold.ask.kind === "question" };
    const { id, text, by, verdict, why, lead } = theory;
    return { id, text, by, verdict, why, lead, task, ask, state: stateOf(theory, task, ask) };
  };
  const others = rooms.filter((one) => one !== room && one.desk === room.desk);
  const before = Math.max(0, ...others.map((one) => one.closedAt ?? 0));
  const known = new Set([room, ...others].flatMap((one) => one.theories.map((theory) => theory.id)));
  const filed = [...latest.values()]
    // Work that ended without the room hearing of it was for another room, such as a deleted one.
    .filter((task) => !known.has(theoryId(task.id)) && !["cancelled", "done"].includes(task.status) && (room.own || task.status !== "failed" || (task.createdAt ?? 0) > room.openedAt - HANDED_OUT))
    .filter((task) => room.closedAt === null && (task.createdAt ?? 0) > before)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map((task) => card({ id: theoryId(task.id), text: task.title, by: TEAM.find((one) => one.id === task.assignee)?.name ?? "A teammate", verdict: "open", why: "", ended: false }));
  const cards = [...room.theories.map(card), ...filed];
  // Each teammate keeps its place on the wall, whoever starts first. Second theories follow.
  const first = TEAM.flatMap(({ name }) => cards.find((one) => one.by === name) ?? []);
  return [...first, ...cards.filter((one) => !first.includes(one))];
}
