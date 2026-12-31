/**
 * The rules of a group chat, as pure functions: who is in it, whose turn it is, and when it stops.
 * The flow stores what they return, and the screens read the same words and limits.
 */

/** A chat's name for the user, where a teammate's id would stand. */
export const USER = "";
export const FEWEST = 2;
export const MOST_PEOPLE = 8;
/** Turns one message may set going before the chat waits for the user. This is what stops teammates answering each other forever. */
export const TURNS = 6;
/** How long a teammate has to answer. Past it the chat goes on without them. */
export const PATIENCE_MS = 30 * 60_000;
/** What one message may hold, in characters. */
export const LONGEST = 6_000;
/** What the choice of who answers reads: the latest lines, each cut to a length. */
const RECENT = 14;
const RECENT_CHARS = 1_000;

/** Something the user must be told in words: nothing was stored. */
export class Refused extends Error {}

/** One thing said. `by` is a teammate's id, or {@link USER}. Always written by the server. */
export interface Line {
  readonly by: string;
  readonly text: string;
}
export type Asked = "chosen" | "pressed";
/** A teammate who was given the word and hasn't answered yet. */
export interface Turn {
  /** The message on the board that gave it to them. */
  readonly message: string;
  readonly worker: string;
  readonly round: number;
  /** Someone had the word in this round before, so the user's line is on the board already. */
  readonly again: boolean;
  /** How the user's own line came to them: they were `chosen` for it, or the user `pressed` their name. Theirs is a turn to work in. Without it a teammate's words brought them in, and they only talk. */
  readonly asked?: Asked;
  readonly at: number;
  /** Their own conversation on the board, and the request that answers. Empty until it is sent. */
  readonly session: string;
  readonly request: string;
}
/** What one message set going. */
export interface Round {
  readonly n: number;
  readonly line: Line;
  /** `held`: more would be said, and the chat waits for the user to allow it. */
  readonly state: "choosing" | "answering" | "held" | "done";
  /** Who answers next, in order. */
  readonly queue: readonly string[];
  /** Those the user's own line still goes to, and how each came to it. Empty when a teammate wrote the line. */
  readonly asked: Readonly<Record<string, Asked>>;
  /** How many turns were given, and how many may be. */
  readonly given: number;
  readonly limit: number;
  /** Who answered last. */
  readonly last: string;
  /** Something was said since the last choice of who answers. */
  readonly fresh: boolean;
}
export interface Chat {
  readonly id: string;
  readonly title: string;
  readonly people: readonly string[];
  /** Who opened it. */
  readonly by: string;
  readonly at: number;
  readonly lastAt: number;
  readonly seenAt: number;
  readonly turns: readonly Turn[];
  readonly round: Round;
  readonly recent: readonly Line[];
}

export function checkPeople(people: readonly string[]): readonly string[] {
  const each = [...new Set(people)];
  if (each.length < FEWEST) throw new Refused(`A group chat needs at least ${FEWEST} teammates.`);
  if (each.length > MOST_PEOPLE) throw new Refused(`A group chat holds at most ${MOST_PEOPLE} teammates.`);
  return each;
}
const checkText = (text: string): string => {
  const said = text.trim();
  if (said === "") throw new Refused("Write something first.");
  if (said.length > LONGEST) throw new Refused(`A message holds at most ${LONGEST.toLocaleString("en-US")} characters. This one has ${said.length.toLocaleString("en-US")}.`);
  return said;
};

/** A title from a message's first words. */
export function titleOf(text: string): string {
  const first = text.trim().split("\n")[0]!.replace(/\s+/g, " ").trim();
  return first.length <= 60 ? first : `${first.slice(0, 57).replace(/\s+\S*$/, "")}…`;
}

const NO_ROUND: Round = { n: 0, line: { by: USER, text: "" }, state: "done", queue: [], asked: {}, given: 0, limit: 0, last: "", fresh: false };
export function begin(chat: { id: string; title: string; people: readonly string[]; by: string }, now: number): Chat {
  return { ...chat, title: chat.title.trim().slice(0, 80), people: checkPeople(chat.people), at: now, lastAt: now, seenAt: now, turns: [], round: NO_ROUND, recent: [] };
}

const remember = (chat: Chat, line: Line): readonly Line[] => [...chat.recent, { by: line.by, text: line.text.slice(0, RECENT_CHARS) }].slice(-RECENT);

/** A new message: what the one before it had still to come is dropped, and who answers is open. */
export function say(chat: Chat, line: Line, now: number): Chat {
  const said = { by: line.by, text: checkText(line.text) };
  return {
    ...chat,
    title: chat.title === "" ? titleOf(said.text) : chat.title,
    lastAt: now,
    seenAt: line.by === USER ? now : chat.seenAt,
    round: { n: chat.round.n + 1, line: said, state: "choosing", queue: [], asked: {}, given: 0, limit: TURNS, last: "", fresh: false },
    recent: remember(chat, said),
  };
}

/** Who answers was chosen: `people` in order, those in the chat only and never the one who spoke last. Nobody ends it. */
export function choose(chat: Chat, people: readonly string[]): Chat {
  const { round } = chat;
  if (round.state !== "choosing") return chat;
  const queue = [...new Set([...round.queue, ...people])].filter((id) => id !== round.last && chat.people.includes(id));
  if (queue.length === 0) return { ...chat, round: { ...round, state: "done" } };
  // Everyone chosen for the message itself is heard, however many they are.
  const limit = round.given === 0 ? Math.max(round.limit, queue.length) : round.limit;
  // Only the first choice is made on the line itself. A later one is made on what a teammate said.
  const asked = round.given === 0 && round.line.by === USER ? { ...Object.fromEntries(queue.map((id) => [id, "chosen" as const])), ...round.asked } : round.asked;
  return { ...chat, round: { ...round, queue, asked, limit, state: round.given >= limit ? "held" : "answering" } };
}

/** Whose turn it is in this round, when it is someone's. */
export const answering = (chat: Chat): Turn | undefined => chat.turns.find((turn) => turn.round === chat.round.n);

/** Give the word to the next in line. Nothing changes while someone has it. */
export function next(chat: Chat, message: string, now: number): Chat {
  const { round } = chat;
  if (round.state !== "answering" || answering(chat) !== undefined) return chat;
  const [worker, ...queue] = round.queue;
  if (worker === undefined) return { ...chat, round: { ...round, state: round.fresh ? "choosing" : "done", fresh: false } };
  if (round.given >= round.limit) return { ...chat, round: { ...round, state: "held" } };
  const { [worker]: how, ...asked } = round.asked;
  const turn: Turn = { message, worker, round: round.n, again: round.given > 0, ...(how === undefined ? {} : { asked: how }), at: now, session: "", request: "" };
  return { ...chat, turns: [...chat.turns, turn], round: { ...round, queue, asked, given: round.given + 1 } };
}

/** Where the turn `message` gave runs, once it was sent. */
export const placed = (chat: Chat, message: string, at: { readonly session: string; readonly request: string }): Chat => ({
  ...chat,
  turns: chat.turns.map((turn) => (turn.message === message ? { ...turn, ...at } : turn)),
});

/** The turn `message` gave has ended, with `text` when something was said. */
export function heard(chat: Chat, message: string, text: string, now: number): Chat {
  const turn = chat.turns.find((one) => one.message === message);
  if (turn === undefined) return chat;
  const said = text.trim() !== "";
  const { round } = chat;
  return {
    ...chat,
    lastAt: said ? now : chat.lastAt,
    turns: chat.turns.filter((one) => one !== turn),
    recent: said ? remember(chat, { by: turn.worker, text }) : chat.recent,
    round: turn.round === round.n ? { ...round, last: turn.worker, fresh: round.fresh || said } : round,
  };
}

/** A teammate said something outside its turns: to another in the chat, or once a task of its own had ended. Whose turn it is stays as it was. */
export const added = (chat: Chat, line: Line, now: number): Chat => ({ ...chat, lastAt: now, recent: remember(chat, line) });

/** Nobody else answers. Whoever has the word may still finish. */
export const stop = (chat: Chat): Chat => ({ ...chat, round: { ...chat.round, state: "done", queue: [], asked: {} } });

/** The user lets a held chat go on, for as many turns again. */
export function goOn(chat: Chat): Chat {
  const { round } = chat;
  return round.state !== "held" ? chat : { ...chat, round: { ...round, state: "answering", limit: round.given + TURNS } };
}

/** The user gives the word to one teammate, whoever was chosen. */
export function ask(chat: Chat, worker: string): Chat {
  const { round } = chat;
  if (!chat.people.includes(worker)) throw new Refused("That teammate isn't in this chat.");
  if (round.n === 0) throw new Refused("Write a message first.");
  if (round.queue.includes(worker) || answering(chat)?.worker === worker) return chat;
  const asked = round.line.by === USER ? { ...round.asked, [worker]: "pressed" as const } : round.asked;
  const queue = round.state === "done" ? [worker] : [...round.queue, worker];
  return { ...chat, round: { ...round, queue, asked, state: round.state === "choosing" ? "choosing" : "answering", limit: Math.max(round.limit, round.given + queue.length) } };
}

export function setPeople(chat: Chat, people: readonly string[]): Chat {
  const now = checkPeople(people);
  return { ...chat, people: now, round: { ...chat.round, queue: chat.round.queue.filter((id) => now.includes(id)) } };
}
export function rename(chat: Chat, title: string): Chat {
  const name = title.replace(/\s+/g, " ").trim().slice(0, 80);
  if (name === "") throw new Refused("Give the chat a name.");
  return { ...chat, title: name };
}

/** Whether something was said that the user hasn't looked at. */
export const isNew = (chat: Pick<Chat, "lastAt" | "seenAt">): boolean => chat.lastAt > chat.seenAt;

const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Those `text` calls with an @, by name or id, in the order it names them. "@everyone" is all of them. */
export function calledIn(text: string, people: readonly { readonly id: string; readonly name: string }[]): readonly string[] {
  if (/(^|\s)@(everyone|all)\b/i.test(text)) return people.map(({ id }) => id);
  // Longest first, so "@Writer Two" isn't read as Writer.
  const calls = people.flatMap(({ id, name }) => [id, name].filter((word) => word !== "").map((word) => ({ id, word }))).sort((a, b) => b.word.length - a.word.length);
  if (calls.length === 0) return [];
  const found = [...text.matchAll(new RegExp(`(?:^|[\\s(])@(${calls.map(({ word }) => escaped(word)).join("|")})(?![\\w-])`, "gi"))].map((match) => match[1]!.toLowerCase());
  return [...new Set(found.flatMap((word) => calls.filter((call) => call.word.toLowerCase() === word).map(({ id }) => id)))];
}
