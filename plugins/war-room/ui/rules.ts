/**
 * The rules of a war room: what it holds, what each act does to it, and what its postmortem says.
 *
 * Pure, and shared: the screen applies an act here before the server answers, and the server
 * (`kit/`) applies the same act here to the stored rooms. It lives in `ui/` because a screen can't
 * import from `kit/`.
 */
/** `unlikely` and `holds` are a teammate's word. Only the user rules a theory out. */
export type Verdict = "open" | "unlikely" | "out" | "holds";

export interface Theory {
  /** The id of the task its teammate works. */
  readonly id: string;
  readonly text: string;
  /** The teammate on it, by name. */
  readonly by: string;
  readonly verdict: Verdict;
  /** The reason for the verdict. Empty while it is open. */
  readonly why: string;
  /** The reason at length: how it breaks, step by step, or what happens instead. */
  readonly how?: string;
  /** The cause its teammate found instead, when it doubts this one. Nobody has checked it yet. */
  readonly lead?: string;
  /** Its teammate's work ended, whatever came of it. */
  readonly ended: boolean;
}

export type Kind = "opened" | "taken" | "finding" | "unlikely" | "out" | "holds" | "back" | "again" | "note" | "pasted" | "cause" | "closed" | "reopened";
export interface Entry {
  readonly id: string;
  readonly at: number;
  /** "You" or a teammate's name. */
  readonly by: string;
  readonly kind: Kind;
  readonly text: string;
  /** Where a finding comes from: an address, a file, or a few words. */
  readonly source: string;
  readonly theory: string | null;
}

export interface Room {
  readonly id: string;
  /** What is broken, in the user's words. */
  readonly broken: string;
  /** Incident Lead's conversation that hands its theories out. It has only this room, open or closed. */
  readonly desk: string;
  readonly openedAt: number;
  readonly closedAt: number | null;
  /** The theory the user called the cause. */
  readonly cause: string | null;
  readonly theories: readonly Theory[];
  readonly log: readonly Entry[];
  /** The two parts of the postmortem only the user can write. */
  readonly fixed: string;
  readonly next: string;
}
export interface Rooms {
  readonly rooms: readonly Room[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
  /** The conversations of deleted rooms: late work in one opens no new room. */
  readonly gone?: readonly string[];
}

export const NO_ROOMS: Rooms = { rooms: [], version: 0 };
export const MOST = { rooms: 12, theories: 6, log: 80, pasted: 5 } as const;
export const LONGEST = { broken: 240, theory: 140, lead: 90, finding: 200, source: 200, why: 200, how: 900, note: 280, pasted: 20_000, part: 600 } as const;

/** What can be done to a room. `key` names the timeline entry it makes, so the screen's copy and the stored one are the same. */
export type Act =
  | { readonly do: "open"; readonly key: string; readonly broken: string; readonly desk: string }
  | { readonly do: "take"; readonly key: string; readonly theory: string; readonly text: string }
  | { readonly do: "find"; readonly key: string; readonly theory: string; readonly text: string; readonly source: string }
  | { readonly do: "settle"; readonly key: string; readonly theory: string; readonly verdict: Exclude<Verdict, "open">; readonly why: string; readonly how?: string; readonly lead?: string }
  | { readonly do: "back"; readonly key: string; readonly theory: string }
  /** Its teammate looks once more, from a clean card. */
  | { readonly do: "again"; readonly key: string; readonly theory: string }
  | { readonly do: "ended"; readonly theory: string }
  | { readonly do: "note"; readonly key: string; readonly text: string }
  | { readonly do: "paste"; readonly key: string; readonly text: string }
  | { readonly do: "cause"; readonly key: string; readonly theory: string }
  | { readonly do: "close"; readonly key: string }
  | { readonly do: "reopen"; readonly key: string }
  | { readonly do: "write"; readonly fixed?: string; readonly next?: string }
  | { readonly do: "remove" };

/** An act the room refuses, in words for whoever tried it. */
export class Refused extends Error {}

/** One line of plain text: a model's code marks would show as they are. */
const flat = (text: string): string => text.replaceAll("`", "").trim().replace(/\s+/g, " ");
const line = (text: string, most: number, what: string): string => {
  const said = flat(text);
  if (said === "") throw new Refused(`${what} needs a few words.`);
  if (said.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said;
};
/** Words nobody here can refuse, such as a task's title: one line, and marked where it had to be cut. */
const clip = (text: string, most: number): string => {
  const said = flat(text);
  return said.length <= most ? said : `${said.slice(0, most - 1).trimEnd()}…`;
};
const theoryOf = (room: Room, id: string): Theory => {
  const theory = room.theories.find((one) => one.id === id);
  if (theory === undefined) throw new Refused("That theory isn't in this room.");
  return theory;
};

const OPEN_AGAIN = { verdict: "open", why: "", how: undefined, lead: undefined } as const;

type Who = { readonly by: string; readonly at: number };

function changed(room: Room, act: Exclude<Act, { do: "open" | "remove" }>, { by, at }: Who): Room {
  // Done already: a read can bring an act back before its own answer does.
  if ("key" in act && room.log.some((entry) => entry.id === act.key)) return room;
  const log = (kind: Kind, text: string, more: Partial<Entry> = {}): Entry[] => [...room.log, { id: "key" in act ? act.key : "", at, by, kind, text, source: "", theory: null, ...more }];
  const mark = (id: string, more: Partial<Theory>) => room.theories.map((one) => (one.id === id ? { ...one, ...more } : one));

  // The postmortem is written after the room closes, and a teammate's work can end then.
  if (act.do === "write") {
    const part = (text: string | undefined, now: string) => {
      if (text !== undefined && text.length > LONGEST.part) throw new Refused(`Keep it under ${LONGEST.part} characters.`);
      return text ?? now;
    };
    return { ...room, fixed: part(act.fixed, room.fixed), next: part(act.next, room.next) };
  }
  if (act.do === "ended") return room.theories.some((one) => one.id === act.theory && !one.ended) ? { ...room, theories: mark(act.theory, { ended: true }) } : room;
  if (act.do === "reopen") {
    if (room.closedAt === null) return room;
    return { ...room, closedAt: null, cause: null, log: log("reopened", "Reopened the room") };
  }
  if (room.closedAt !== null) throw new Refused("This room is closed.");
  // Room is kept for what ends a theory and the room.
  if (["find", "note", "paste"].includes(act.do) && room.log.length >= MOST.log) throw new Refused("The timeline is full.");

  switch (act.do) {
    case "take": {
      if (room.theories.some((one) => one.id === act.theory)) return room;
      if (room.theories.length >= MOST.theories) throw new Refused(`This room holds ${MOST.theories} theories.`);
      const text = clip(act.text, LONGEST.theory);
      return { ...room, theories: [...room.theories, { id: act.theory, text, by, verdict: "open", why: "", ended: false }], log: log("taken", text, { theory: act.theory }) };
    }
    case "find": {
      theoryOf(room, act.theory);
      // The user speaks for themselves, on the same timeline.
      if (/^["“']?(you|the user|user)\b/i.test(act.source.trim())) throw new Refused("What the user says is on the timeline already. Log only what you saw yourself.");
      return { ...room, log: log("finding", line(act.text, LONGEST.finding, "A finding"), { source: line(act.source, LONGEST.source, "Where you found it"), theory: act.theory }) };
    }
    case "settle": {
      const theory = theoryOf(room, act.theory);
      const why = line(act.why, LONGEST.why, "The reason");
      if (by !== "You") {
        if (theory.verdict === "out") throw new Refused("The user ruled this theory out.");
        // A verdict stands on something found, never on having found nothing.
        if (!room.log.some((entry) => entry.kind === "finding" && entry.theory === theory.id)) throw new Refused("Log what you found first. Finding nothing doesn't settle a theory.");
      }
      const lead = act.verdict === "unlikely" && act.lead !== undefined && flat(act.lead) !== "" ? line(act.lead.replace(/[.\s]+$/, ""), LONGEST.lead, "The cause you found instead") : undefined;
      const how = act.how === undefined || flat(act.how) === "" ? undefined : clip(act.how, LONGEST.how);
      return { ...room, theories: mark(theory.id, { verdict: act.verdict, why, how, lead }), log: log(act.verdict, why, { theory: theory.id }) };
    }
    case "back": {
      const theory = theoryOf(room, act.theory);
      if (theory.verdict === "open") return room;
      return { ...room, theories: mark(theory.id, OPEN_AGAIN), log: log("back", theory.text, { theory: theory.id }) };
    }
    case "again": {
      const theory = theoryOf(room, act.theory);
      return { ...room, theories: mark(theory.id, { ...OPEN_AGAIN, ended: false }), log: log("again", theory.text, { theory: theory.id }) };
    }
    case "note":
      return { ...room, log: log("note", line(act.text, LONGEST.note, "A note")) };
    case "paste": {
      // The record names what was pasted. The text itself is kept beside it (`kit/store.ts`).
      if (act.text.trim() === "") throw new Refused("There is nothing in it.");
      if (act.text.length > LONGEST.pasted) throw new Refused(`That is too much to read. Paste the ${LONGEST.pasted.toLocaleString("en")} characters around the problem.`);
      if (room.log.filter((entry) => entry.kind === "pasted").length >= MOST.pasted) throw new Refused(`A room takes ${MOST.pasted} pasted texts.`);
      const lines = act.text.trim().split("\n");
      return { ...room, log: log("pasted", clip(lines.find((one) => one.trim() !== "")!, 80), { source: `${lines.length} ${lines.length === 1 ? "line" : "lines"}` }) };
    }
    case "cause": {
      const theory = theoryOf(room, act.theory);
      if (theory.verdict === "out") throw new Refused("That theory is ruled out. Put it back first.");
      return { ...room, cause: theory.id, closedAt: at, log: log("cause", theory.text, { theory: theory.id }) };
    }
    case "close":
      return { ...room, closedAt: at, log: log("closed", "Closed the room without a cause") };
  }
}

/** The rooms after `act` on room `id`. Throws {@link Refused}. */
export function apply(all: Rooms, id: string, act: Act, who: Who): Rooms {
  const next = (rooms: readonly Room[]): Rooms => ({ ...all, rooms, version: all.version + 1 });
  const other = all.rooms.find((room) => room.closedAt === null && room.id !== id);
  const busy = () => {
    if (other !== undefined) throw new Refused(`The room for “${other.broken}” is still open. Close it first.`);
  };
  if (act.do === "open") {
    if (all.rooms.some((room) => room.id === id)) return all;
    if (all.gone?.includes(act.desk)) throw new Refused("That room was deleted.");
    busy();
    if (all.rooms.length >= MOST.rooms) throw new Refused(`War Room keeps ${MOST.rooms} rooms. Delete an old one first.`);
    const broken = line(act.broken, LONGEST.broken, "What's broken");
    const room: Room = {
      id,
      broken,
      desk: act.desk,
      openedAt: who.at,
      closedAt: null,
      cause: null,
      theories: [],
      log: [{ id: act.key, at: who.at, by: who.by, kind: "opened", text: broken, source: "", theory: null }],
      fixed: "",
      next: "",
    };
    return next([room, ...all.rooms]);
  }
  const room = all.rooms.find((one) => one.id === id);
  if (room === undefined) throw new Refused("That room was deleted.");
  if (act.do === "remove") {
    if (room.closedAt === null) throw new Refused("Close the room before you delete it.");
    return { ...next(all.rooms.filter((one) => one !== room)), gone: [...(all.gone ?? []), room.desk].slice(-50) };
  }
  if (act.do === "reopen") busy();
  const after = changed(room, act, who);
  return after === room ? all : next(all.rooms.map((one) => (one === room ? after : one)));
}

/** The room a teammate's task belongs to: the one that has its theory, else the one its filing conversation runs. */
export function roomOfTask(all: Rooms, task: string, desk: string): Room | undefined {
  return all.rooms.find((room) => room.theories.some((one) => one.id === task)) ?? all.rooms.find((room) => room.desk === desk);
}

/** A follow-up runs in the conversation of the task it follows and is about the same theory. */
export const theoryId = (task: string): string => task.replace(/-f\d+$/, "");

/** A short new id. `randomUUID` is missing on a page served over plain HTTP. */
export const freshId = (prefix: string): string => prefix + Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Nothing speaks for it any more, by a teammate's word or the user's. */
export const doubted = ({ verdict }: Pick<Theory, "verdict">): boolean => verdict === "out" || verdict === "unlikely";

/** The user said or pasted something after `theory` got its verdict from a teammate, who hasn't weighed it. */
export function stale(room: Room, theory: string): boolean {
  const kinds: readonly Kind[] = ["unlikely", "out", "holds", "back", "again"];
  const last = room.log.map((entry) => entry.theory === theory && kinds.includes(entry.kind)).lastIndexOf(true);
  return last !== -1 && ["unlikely", "holds"].includes(room.log[last]!.kind) && room.log.slice(last).some((entry) => entry.kind === "note" || entry.kind === "pasted");
}

/** Nobody is at work in it any more, and the user hasn't called the cause. */
export const waitsOnUser = (room: Room): boolean => room.closedAt === null && room.theories.length > 0 && room.theories.every((one) => one.verdict !== "open" || one.ended);

/** Where the room stands, in a few words. */
export function score(room: Room): string {
  if (room.cause !== null) return "Cause found";
  if (room.closedAt !== null) return "Closed without a cause";
  if (room.theories.length === 0) return "Finding the cause";
  const holds = room.theories.filter((one) => one.verdict === "holds").length;
  const left = room.theories.filter((one) => one.verdict === "open" && !one.ended).length;
  const checking = left === 0 ? "" : `${left} being checked`;
  if (holds === 0) return checking === "" ? "No cause holds up yet" : checking;
  return `${holds === 1 ? "One cause holds up" : `${holds} causes hold up`}${checking === "" ? "" : `, ${checking}`}`;
}

/** How long `room` has been open by `now`, without the time it was closed. */
export function openFor(room: Room, now: number): number {
  let total = 0;
  let from: number | undefined;
  for (const { kind, at } of room.log) {
    if (kind === "opened" || kind === "reopened") from = at;
    if ((kind === "cause" || kind === "closed") && from !== undefined) {
      total += at - from;
      from = undefined;
    }
  }
  return from === undefined ? total : total + Math.max(0, now - from);
}

/** A length of time as people say it. */
export function lasted(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${Math.round(hours / 24)} days`;
}

export interface Postmortem {
  readonly summary: string;
  readonly cause: { readonly text: string; readonly why: string; readonly how: string | undefined; readonly findings: readonly Entry[] } | null;
  /** What the user ruled out, and what a teammate only thought unlikely. */
  readonly out: readonly Theory[];
  readonly unlikely: readonly Theory[];
  /** It held up too, and the user called another one. */
  readonly held: readonly Theory[];
  readonly open: readonly Theory[];
}
/** The postmortem, put together from what the room recorded and nothing else. */
export function postmortem(room: Room): Postmortem {
  const found = (theory: Theory) => room.log.filter((entry) => entry.kind === "finding" && entry.theory === theory.id);
  const cause = room.theories.find((one) => one.id === room.cause);
  const of = (verdict: Verdict) => room.theories.filter((one) => one.verdict === verdict && one !== cause);
  const reopened = room.log.filter((entry) => entry.kind === "reopened").length;
  const times = reopened === 0 ? "" : ` It was reopened ${reopened === 1 ? "once" : `${reopened} times`}.`;
  const count = room.theories.length;
  const looked = count === 0 ? "" : ` ${count === 1 ? "One theory was" : `${count} theories were`} checked.`;
  const took = lasted(openFor(room, room.closedAt ?? room.openedAt));
  const end =
    room.closedAt === null
      ? "The room is still open."
      : cause === undefined
        ? `The room was open for ${took} and closed without a cause.`
        : `It took ${took} to call the cause.`;
  return {
    summary: `${end}${looked}${times}`,
    cause: cause === undefined ? null : { text: cause.text, why: cause.why, how: cause.how, findings: found(cause) },
    out: of("out"),
    unlikely: of("unlikely"),
    held: of("holds"),
    open: of("open"),
  };
}

/** What a timeline entry says after its author's name. */
export function said(entry: Entry, room: Room): string {
  const about = room.theories.find((one) => one.id === entry.theory)?.text ?? "";
  switch (entry.kind) {
    case "opened":
      return `Opened the room: ${entry.text}`;
    case "taken":
      return `Took a theory: ${entry.text}`;
    case "out":
      return `Ruled out “${about}”. ${entry.text}`;
    case "unlikely":
      return `Finds it unlikely: “${about}”. ${entry.text}`;
    case "holds":
      return `Says it holds: “${about}”. ${entry.text}`;
    case "back":
      return `Put a theory back: ${entry.text}`;
    case "again":
      return `Asked for another look at: ${entry.text}`;
    case "pasted":
      return `Pasted “${entry.text}”`;
    case "cause":
      return `Called the cause: ${entry.text}`;
    default:
      return entry.text;
  }
}

/** Where an open room stands, to send to whoever is waiting. From the record alone, like the postmortem. */
export function update(room: Room, now: number): string {
  const of = (verdict: Verdict) => room.theories.filter((one) => one.verdict === verdict);
  const part = (title: string, all: readonly Theory[], text: (one: Theory) => string) => (all.length === 0 ? [] : [`${title}:`, ...all.map((one) => `- ${text(one)}`)]);
  const because = (one: Theory) => `${one.text}${one.why === "" ? "" : `: ${one.why}`}`;
  return [
    `${room.broken}. We have been on it for ${lasted(openFor(room, now))}.`,
    ...part("Most likely", of("holds"), because),
    ...part("Still checking", of("open"), (one) => one.text),
    ...part("Unlikely", of("unlikely"), because),
    ...part("Ruled out", of("out"), because),
    ...(room.theories.length === 0 ? ["We are looking for the cause."] : of("holds").length === 0 ? ["The cause isn't known yet."] : []),
    "",
  ].join("\n");
}

const clock = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The postmortem as Markdown, to paste where the team keeps them. */
export function asText(room: Room): string {
  const { summary, cause, out, unlikely, held, open } = postmortem(room);
  const because = (one: { text: string; why: string; lead?: string }) => `- ${one.text}: ${one.why}${one.lead === undefined ? "" : ` (points to: ${one.lead})`}`;
  const found = (findings: readonly Entry[]) => findings.map((one) => `- ${one.text} (${one.source})`);
  const part = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : ["", `## ${title}`, "", ...lines]);
  return [
    `# ${room.broken}`,
    "",
    `${clock(room.openedAt)}. ${summary}`,
    ...part("Cause", cause === null ? ["Not found."] : [`**${cause.text}**`, ...(cause.why === "" ? [] : ["", cause.why]), ...(cause.how === undefined ? [] : ["", cause.how]), ...(cause.findings.length === 0 ? [] : ["", ...found(cause.findings)])]),
    ...part("What fixed it", room.fixed.trim() === "" ? [] : [room.fixed.trim()]),
    ...part("What we'll change", room.next.trim() === "" ? [] : [room.next.trim()]),
    ...part(
      "Ruled out",
      out.map(because),
    ),
    ...part("Looked unlikely", unlikely.map(because)),
    ...part("Held up too", held.map(because)),
    ...part(
      "Never settled",
      open.map((one) => `- ${one.text}`),
    ),
    ...part(
      "Timeline",
      room.log.map((entry) => `- ${clock(entry.at)}, ${entry.by}: ${said(entry, room)}${entry.source === "" ? "" : ` (${entry.source})`}`),
    ),
    "",
  ].join("\n");
}
