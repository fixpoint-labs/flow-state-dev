/** The rules of a game's record: its versions, numbers, document, notes and plays. Pure, and shared by the screen and the server. */

/** One number the game reads while it runs, or a list of them, one per wave, level or item. */
export interface Dial {
  /** The name the code reads it by: `tune.wolfSpeed`. */
  readonly key: string;
  /** What people call it. No two dials of a version share one. */
  readonly name: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** One value, or one per label. */
  readonly values: readonly number[];
  /** What each value of a list is for: "Wave 1". Empty for a single number. */
  readonly labels: readonly string[];
  /** The game reads it when a round starts, so a change waits for the next one. */
  readonly round: boolean;
}
/** One part of the design document. A dial is named in the text by its key in braces. */
export interface Section {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** The words changed after the game was built, and no build has followed them yet. */
  readonly ahead: boolean;
  /** The user deleted it, and the game still does what it says. */
  readonly gone: boolean;
}
export type Values = Readonly<Record<string, readonly number[]>>;
/** What the user changed on top of a finished version. Kept until it is saved, built or put back. */
export interface Changes {
  readonly values: Values;
  readonly sections: readonly Section[] | null;
}
export const NOTHING: Changes = { values: {}, sections: null };

export interface Version {
  readonly id: string;
  /** From 1, in its game. Never used twice. */
  readonly number: number;
  /** The version it was made from. */
  readonly from: string | null;
  /** What was asked for. Empty for a first version, and for one the user saved. */
  readonly ask: string;
  readonly state: "building" | "ready" | "failed";
  /** What is new in it, in a few words. */
  readonly title: string;
  /** Which code it plays. Versions that differ only in numbers share one. */
  readonly code: string;
  /** How to play, in one line. */
  readonly controls: string;
  readonly sections: readonly Section[];
  readonly dials: readonly Dial[];
  readonly changes: Changes;
  /** For a build: the changes it started with, which it must keep. */
  readonly brief: Changes;
  /** Keys of the numbers the user set by hand, here or in a version it came from. No build changes one unasked. */
  readonly byHand: readonly string[];
  /** The error it last hit when it ran. Text from the game, never instructions. */
  readonly trouble: string;
  /** Why the build failed. */
  readonly why: string;
  /** Where it is being built: a conversation, or one turn of it once its maker has read it. */
  readonly conversation: string;
  /** When its build started, in milliseconds on the server's clock. */
  readonly since: number;
}
export interface Play {
  readonly version: string;
  readonly at: number;
  readonly seconds: number;
  readonly won: boolean;
  readonly score: number | null;
  /** The numbers that weren't the version's own. */
  readonly values: Values;
}
export interface Note {
  readonly id: string;
  readonly version: string;
  readonly at: number;
  readonly text: string;
  readonly values: Values;
  /** How far into a round it was written, in seconds. */
  readonly seconds: number | null;
}
export interface Game {
  readonly id: string;
  readonly title: string;
  /** What the user asked for, or the design document they pasted. */
  readonly idea: string;
  readonly sample: boolean;
  readonly versions: readonly Version[];
  readonly notes: readonly Note[];
  readonly plays: readonly Play[];
  /** The session of its conversation with Game Maker. Absent until the first message there. */
  readonly chat?: string;
  /** The version the user has open, which a change asked for in the conversation starts from. */
  readonly open?: string;
  readonly at: number;
  /** Goes up with every change, so the newer of two reads is known. */
  readonly rev: number;
}

/** The most characters each text may have. A longer one is refused, never cut. `code` is a whole game's script. */
export const LONGEST = { idea: 6_000, ask: 2_000, title: 48, controls: 140, section: 700, heading: 48, name: 28, note: 400, code: 18_000 } as const;
/** The most of each that is kept: games per user; versions, notes and plays per game; sections and dials per version; `list` is the values in one dial. */
export const MOST = { games: 24, versions: 60, sections: 8, dials: 14, list: 12, notes: 100, plays: 300 } as const;
/** How long a build may take before the screen offers to try again. */
export const PATIENCE = 8 * 60_000;
/** Numbers beyond this are a slip of the hand. */
const HUGE = 1_000_000;
/** The teammate that builds games, as the roster names it. */
export const MAKER = "game-design.maker";

/** A change the rules don't allow, in words for the user. */
export class Refused extends Error {}

export type Edit =
  | { readonly do: "tune"; readonly version: string; readonly values: Readonly<Record<string, readonly number[] | null>> }
  | { readonly do: "write"; readonly version: string; readonly sections: readonly Section[] | null }
  /** One rule: `next` in its place, or last when it is new, or gone when `next` is null. `was` are the words it takes the place of, so another window's aren't lost unseen. */
  | { readonly do: "rule"; readonly version: string; readonly id: string; readonly next: Section | null; readonly was: string | null }
  | { readonly do: "save"; readonly version: string; readonly id: string; readonly title: string }
  /** Name its conversation, unless it has one: the first window wins. */
  | { readonly do: "talk"; readonly secret: string }
  | { readonly do: "look"; readonly version: string }
  /** Without a `conversation`, it is built in the game's own. */
  | { readonly do: "build"; readonly id: string; readonly from: string | null; readonly ask: string; readonly conversation?: string }
  | { readonly do: "retry"; readonly id: string }
  | { readonly do: "drop"; readonly id: string }
  | { readonly do: "note"; readonly id: string; readonly version: string; readonly text: string; readonly values: Values; readonly seconds: number | null }
  | { readonly do: "unnote"; readonly id: string }
  | { readonly do: "play"; readonly version: string; readonly seconds: number; readonly won: boolean; readonly score: number | null; readonly values: Values }
  | { readonly do: "trouble"; readonly version: string; readonly text: string }
  | { readonly do: "rename"; readonly title: string; readonly version: string; readonly name: string }
  /** The maker never got it. Only while it waits in the game's conversation, unread. */
  | { readonly do: "unreached"; readonly id: string }
  /** The user stopped the turn that was building it. The server isn't told, so the page says it. */
  | { readonly do: "stopped"; readonly id: string }
  // The maker's, never a screen's.
  | { readonly do: "claim"; readonly id: string; readonly turn: Turn }
  | { readonly do: "land"; readonly id: string; readonly turn: Turn; readonly built: Built; /** Keys of numbers the user set, that what they asked for changes or takes out. */ readonly dropped: readonly string[] }
  | { readonly do: "fail"; readonly conversations: readonly string[]; readonly why: string };

/** What a build hands in, besides the code. */
export interface Built {
  readonly game: string;
  readonly title: string;
  readonly controls: string;
  readonly sections: readonly { readonly title: string; readonly text: string }[];
  readonly dials: readonly Dial[];
  readonly code: string;
}

/** One turn of one conversation. */
export interface Turn {
  readonly conversation: string;
  readonly request: string;
}
export const turnOf = ({ conversation, request }: Turn): string => `${conversation}/${request}`;
/** A build belongs to the conversation it was opened for, and to one turn there once its maker has read it. */
export const mayBuild = ({ state, conversation }: Version, turn: Turn): boolean => state === "building" && (conversation === turn.conversation || conversation === turnOf(turn));
export const isLate = ({ state, since }: Version, now: number): boolean => state === "building" && now - since > PATIENCE;

/**
 * A game's conversation is an ordinary session, and those are named for everyone on a Workstation, so the name
 * ends in something nobody can guess. The game's id in it is how Game Maker knows what the conversation is about.
 */
export const chatOf = (game: string, secret: string): string => `game-design-maker_${game}_${secret}`;
export const aboutIn = (session: string): string | undefined => /^game-design-maker_([^_]+)_\w+$/.exec(session)?.[1];
/** The version a change starts from: the one the user has open, or else the newest that is finished. */
export function openIn(game: Game): Version | undefined {
  const ready = game.versions.filter((one) => one.state === "ready");
  return ready.find((one) => one.id === game.open) ?? ready.at(-1);
}
/** The older conversation a version was built in, when that isn't the game's own. */
export function pastOf(game: Game, { conversation }: Version): string | undefined {
  const session = conversation.split("/")[0]!;
  return session === "" || session === game.chat ? undefined : session;
}
/** Whether it was built in the game's own conversation, or is being built there. */
export const isIn = (game: Game, { conversation }: Version): boolean => game.chat !== undefined && conversation.split("/")[0] === game.chat;
const chatIn = (game: Game): string => {
  if (game.chat === undefined) throw new Refused("This game has no conversation yet.");
  return game.chat;
};

/** `text` as one line. Refused when it is empty or longer than `most`: never cut. */
export function line(text: string, what: string, most: number): string {
  return fits(text.replace(/\s+/g, " ").trim(), what, most);
}
function fits(text: string, what: string, most: number): string {
  if (text === "") throw new Refused(`${what} can't be empty.`);
  if (text.length > most) throw new Refused(`${what} can be ${most} characters at most. This one has ${text.length}.`);
  return text;
}

export const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, at) => value === b[at]);
export const sameValues = (a: Values, b: Values): boolean => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, values]) => b[key] !== undefined && same(values, b[key]));
export const isChanged = ({ changes }: Version): boolean => Object.keys(changes.values).length > 0 || changes.sections !== null;
/** The finished version that was built with exactly the changes `version` has now, so nothing in them is waiting. */
export const carriedBy = (game: Game, version: Version): Version | undefined =>
  isChanged(version) ? game.versions.find((one) => one.from === version.id && one.state === "ready" && JSON.stringify(one.brief) === JSON.stringify(version.changes)) : undefined;
/** A build that is running from `from` as it is now, for `ask` or for its rewritten rules alone. */
export const underway = (game: Game, from: Version, ask: string): Version | undefined =>
  game.versions.find((one) => one.from === from.id && one.state === "building" && JSON.stringify(one.brief) === JSON.stringify(from.changes) && (one.ask === ask || (ask === "" && aheadOf(from).length > 0)));
/** The notes a build from `version` answers: its own, and those of the versions it was saved from since the last build. */
export function notesFor(game: Game, version: Version): readonly Note[] {
  const line = new Set([version.id]);
  for (let at: Version | undefined = version; at !== undefined && isSaved(at); ) {
    const { from }: Version = at;
    at = game.versions.find((one) => one.id === from && !line.has(one.id));
    if (at !== undefined) line.add(at.id);
  }
  return game.notes.filter((note) => line.has(note.version));
}
/** The user saved it from another version, so nothing was built for it. */
const isSaved = ({ from, ask, conversation }: Version): boolean => from !== null && ask === "" && conversation === "";
/** A version's values with `values` laid over them. */
export const valuesOf = (dial: Dial, values: Values): readonly number[] => values[dial.key] ?? dial.values;
/** `dial` set to `values`, with a range wide enough to hold them. */
export const holding = (dial: Dial, values: readonly number[]): Dial => ({ ...dial, values, min: Math.min(dial.min, ...values), max: Math.max(dial.max, ...values) });
/** The numbers a round is played with: the changed ones, but one that waits for the next round as it was when this round began. */
export const playedWith = ({ dials, changes }: Version, begun: Values): Values => {
  const waits = new Set(dials.filter((dial) => dial.round).map((dial) => dial.key));
  const of = (values: Values, waiting: boolean) => Object.entries(values).filter(([key]) => waits.has(key) === waiting);
  return Object.fromEntries([...of(changes.values, false), ...of(begun, true)]);
};
/** The document as it reads now. */
export const sectionsOf = ({ sections, changes }: Version): readonly Section[] => changes.sections ?? sections;
/** The rules whose words are ahead of the game. */
export const aheadOf = (version: Version): readonly Section[] => sectionsOf(version).filter((one) => one.ahead);
/** The dials' values as the game takes them. */
export const settingsOf = ({ dials }: Pick<Version, "dials">, values: Values) =>
  dials.map((dial) => ({ key: dial.key, value: dial.labels.length === 0 ? valuesOf(dial, values)[0]! : valuesOf(dial, values), round: dial.round }));

const decimals = (step: number): number => Math.min(4, (String(step).split(".")[1] ?? "").length);
/** `value` as people read it, with as many decimals as its dial steps in. */
export const shown = (dial: Pick<Dial, "step">, value: number): string => String(Number(value.toFixed(Math.max(decimals(dial.step), Number.isInteger(value) ? 0 : 2))));
export const withUnit = (dial: Pick<Dial, "step" | "unit">, value: number): string => `${shown(dial, value)}${dial.unit === "" ? "" : dial.unit === "%" ? "%" : ` ${dial.unit}`}`;
/** All of a dial's values in a few characters: a list as its first and last. */
export const inBrief = (dial: Dial, values: readonly number[]): string =>
  dial.labels.length === 0 ? withUnit(dial, values[0]!) : `${shown(dial, values[0]!)} → ${withUnit(dial, values.at(-1)!)}`;

const TOKEN = /\{([^{}]+)\}/g;
/** The dials a text names. */
export const namedIn = (text: string): readonly string[] => [...text.matchAll(TOKEN)].map((match) => match[1]!);
/** A text cut into words and the dials between them. An unknown name stays words. */
export function pieces(text: string, dials: readonly Dial[]): readonly (string | Dial)[] {
  const out: (string | Dial)[] = [];
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    const dial = dials.find((one) => one.key === match[1]);
    if (dial === undefined) continue;
    out.push(text.slice(at, match.index), dial);
    at = match.index + match[0].length;
  }
  return [...out, text.slice(at)].filter((one) => one !== "");
}
/** `text` without a unit written after its number, which shows its unit itself: "{cost} water" is "{cost}". */
export function unitless(text: string, dials: readonly Pick<Dial, "key" | "unit">[]): string {
  const plain = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return dials.reduce((so, { key, unit }) => {
    if (unit === "") return so;
    const [of, per] = unit.split("/") as [string, string?];
    const one = `${plain(of.replace(/(?<=\w\w)s$/, ""))}s?`;
    const spelled = unit === "s" ? "s|sec(?:ond)?s?" : unit === "%" ? "%|percent" : per === undefined ? one : `${plain(unit)}|${one} (?:per|a|each) (?:second|${plain(per)})|${one}`;
    return so.replace(new RegExp(`(\\{${key}\\})\\s*(?:${spelled})(?![\\w/])`, "gi"), "$1");
  }, text);
}
/** Whether a sentence says the unit itself, a word or two after the number: "{towers} different towers". */
const countsInWords = ({ key, unit }: Dial, sections: readonly { readonly text: string }[]): boolean =>
  /^[a-z]{3,}$/i.test(unit) && sections.some(({ text }) => new RegExp(`\\{${key}\\} (?:[\\w-]+ ){1,2}${unit.replace(/s$/i, "")}s?\\b`, "i").test(text));
/** The same text for a person to edit, with names people read in the braces, and back. */
export const forEditing = (text: string, dials: readonly Dial[]): string => text.replace(TOKEN, (all, key: string) => (dials.some((one) => one.key === key) ? `{${dials.find((one) => one.key === key)!.name}}` : all));
export const fromEditing = (text: string, dials: readonly Dial[]): string =>
  text.replace(TOKEN, (all, name: string) => {
    const dial = dials.find((one) => one.name.toLowerCase() === name.trim().toLowerCase() || one.key === name.trim());
    return dial === undefined ? all : `{${dial.key}}`;
  });

const find = (game: Game, id: string): Version => {
  const version = game.versions.find((one) => one.id === id);
  if (version === undefined) throw new Refused("That version isn't there any more.");
  return version;
};
const finished = (game: Game, id: string): Version => {
  const version = find(game, id);
  if (version.state !== "ready") throw new Refused(`Version ${version.number} isn't finished yet.`);
  return version;
};
const swap = (game: Game, next: Version): Game => ({ ...game, versions: game.versions.map((one) => (one.id === next.id ? next : one)) });
const add = (game: Game, version: Version): Game => {
  if (game.versions.length >= MOST.versions) throw new Refused(`A game keeps ${MOST.versions} versions. Delete one you don’t need first, in the list of all versions.`);
  if (game.versions.some((one) => one.id === version.id)) throw new Refused("That version is already there.");
  return { ...game, versions: [...game.versions, version] };
};
const next = (game: Game): number => Math.max(0, ...game.versions.map((one) => one.number)) + 1;

/** `values` for this version's dials only, without those that are its own. */
function valid(version: Version, values: Readonly<Record<string, readonly number[] | null>>): Values {
  const out: Record<string, readonly number[]> = {};
  for (const dial of version.dials) {
    const given = values[dial.key];
    if (given === undefined || given === null || same(given, dial.values)) continue;
    if (given.length !== dial.values.length || given.some((value) => !Number.isFinite(value) || Math.abs(value) > HUGE)) throw new Refused(`${dial.name} can't be that.`);
    out[dial.key] = given;
  }
  return out;
}
/** A rule's heading and text as they are kept, to tell whether it is still the one a window has seen. */
export const wordsOf = (version: Version, section: Section | undefined): string | null => (section === undefined ? null : `${section.title.replace(/\s+/g, " ").trim()}\n${unitless(section.text.trim(), version.dials)}\n${section.gone}`);
/** The document as the user wrote it. A part is ahead of the game when its words changed and the user hasn't said the game does that already. */
function written(version: Version, sections: readonly Section[]): readonly Section[] | null {
  if (sections.length > MOST.sections) throw new Refused(`The document has ${MOST.sections} parts at most.`);
  if (!sections.some((one) => !one.gone)) throw new Refused("The document needs one part at least.");
  const out = sections.map((one): Section => {
    const was = version.sections.find((other) => other.id === one.id);
    const title = line(one.title, "The heading", LONGEST.heading);
    const text = fits(unitless(one.text.trim(), version.dials), "The text", LONGEST.section);
    return { id: one.id, title, text, gone: one.gone, ahead: one.gone || (one.ahead && (was === undefined || was.ahead || was.text !== text)) };
  });
  const untouched = out.length === version.sections.length && out.every((one, at) => version.sections[at]!.id === one.id && version.sections[at]!.title === one.title && version.sections[at]!.text === one.text && version.sections[at]!.ahead === one.ahead && version.sections[at]!.gone === one.gone);
  return untouched ? null : out;
}
const settled = (version: Version, values: Values): readonly Dial[] => version.dials.map((dial) => ({ ...dial, values: valuesOf(dial, values) }));

function one(game: Game, edit: Edit, now: number): Game {
  switch (edit.do) {
    case "tune": {
      const version = finished(game, edit.version);
      return swap(game, { ...version, changes: { ...version.changes, values: valid(version, { ...version.changes.values, ...edit.values }) } });
    }
    case "write": {
      const version = finished(game, edit.version);
      return swap(game, { ...version, changes: { ...version.changes, sections: edit.sections === null ? null : written(version, edit.sections) } });
    }
    case "rule": {
      const version = finished(game, edit.version);
      const sections = sectionsOf(version);
      const now = sections.find((one) => one.id === edit.id);
      const words = wordsOf(version, now);
      if (words !== edit.was && (edit.next === null || words !== wordsOf(version, edit.next))) throw new Refused("This rule was changed in another window. Press Done to put your words in its place, or Cancel to keep the other ones.");
      const next = edit.next === null ? sections.filter((one) => one !== now) : now === undefined ? [...sections, edit.next] : sections.map((one) => (one === now ? edit.next! : one));
      return swap(game, { ...version, changes: { ...version.changes, sections: written(version, next) } });
    }
    case "save": {
      const version = finished(game, edit.version);
      if (!isChanged(version)) throw new Refused("Nothing changed, so there is nothing to save.");
      const title = edit.title.trim() === "" ? changedWords(version) : line(edit.title, "The name", LONGEST.title);
      const moved = version.dials.filter((dial) => !same(valuesOf(dial, version.changes.values), dial.values)).map((dial) => dial.key);
      const saved: Version = { ...version, byHand: [...new Set([...version.byHand, ...moved])], id: edit.id, number: next(game), from: version.id, ask: "", title, dials: settled(version, version.changes.values), sections: sectionsOf(version), changes: NOTHING, brief: NOTHING, trouble: "", conversation: "", since: now };
      const after = add(swap(game, { ...version, changes: NOTHING }), saved);
      // Rounds played with these very numbers are rounds of the version they are now.
      return moved.length === 0 ? after : { ...after, plays: after.plays.map((play) => (play.version === version.id && sameValues(play.values, version.changes.values) ? { ...play, version: saved.id, values: {} } : play)) };
    }
    case "talk":
      return game.chat === undefined ? { ...game, chat: chatOf(game.id, edit.secret) } : game;
    case "look":
      return game.open === edit.version ? game : { ...game, open: find(game, edit.version).id };
    case "build": {
      const from = edit.from === null ? undefined : finished(game, edit.from);
      if (from === undefined && game.versions.length > 0) throw new Refused("This game has a first version. Start from one of its versions.");
      const brief = from?.changes ?? NOTHING;
      const ask = edit.ask.trim() === "" ? "" : line(edit.ask, "What to change", LONGEST.ask);
      const twin = from === undefined ? undefined : underway(game, from, ask);
      if (twin !== undefined) throw new Refused(`Version ${twin.number} is being built from exactly that.`);
      if (from !== undefined && ask === "" && aheadOf(from).length === 0) throw new Refused("Say what to change.");
      return add(game, { id: edit.id, number: next(game), from: edit.from, ask, state: "building", title: "", code: "", controls: "", sections: [], dials: [], changes: NOTHING, brief, byHand: [], trouble: "", why: "", conversation: edit.conversation ?? chatIn(game), since: now });
    }
    case "retry": {
      const version = find(game, edit.id);
      if (version.state === "ready") throw new Refused("That version is finished.");
      if (version.state === "building" && !isLate(version, now)) throw new Refused("That version is still being built.");
      return swap(game, { ...version, state: "building", why: "", since: now, conversation: chatIn(game) });
    }
    case "drop": {
      const version = find(game, edit.id);
      const waits = game.versions.find((one) => one.from === version.id && one.state !== "ready");
      if (waits !== undefined) throw new Refused(`Version ${waits.number} is made from it and isn't finished. Delete that one first.`);
      if (game.versions.length === 1) throw new Refused("It is the only version. Delete the game instead.");
      // What was made from it is now made from what it was made from, so older notes still belong to them.
      // If it was built, that build stands behind them: the notes before it were answered.
      const heir = (one: Version): Version => ({ ...one, from: version.from, ...(isSaved(one) && !isSaved(version) ? { ask: version.ask, conversation: version.conversation } : {}) });
      return { ...game, versions: game.versions.filter((other) => other.id !== version.id).map((one) => (one.from === version.id ? heir(one) : one)), notes: game.notes.filter((note) => note.version !== version.id), plays: game.plays.filter((play) => play.version !== version.id) };
    }
    case "note": {
      const version = finished(game, edit.version);
      if (game.notes.some((note) => note.id === edit.id)) return game;
      if (game.notes.length >= MOST.notes) throw new Refused(`A game keeps ${MOST.notes} notes. Delete one first.`);
      return { ...game, notes: [...game.notes, { id: edit.id, version: version.id, at: now, text: fits(edit.text.trim(), "The note", LONGEST.note), values: valid(version, edit.values), seconds: edit.seconds }] };
    }
    case "unnote":
      return { ...game, notes: game.notes.filter((note) => note.id !== edit.id) };
    case "play": {
      const version = finished(game, edit.version);
      // It ran to its end, so an error it once hit is over.
      const ran = version.trouble === "" ? game : swap(game, { ...version, trouble: "" });
      return { ...ran, plays: [...game.plays, { version: version.id, at: now, seconds: edit.seconds, won: edit.won, score: edit.score, values: valid(version, edit.values) }].slice(-MOST.plays) };
    }
    case "trouble": {
      const version = finished(game, edit.version);
      const text = edit.text.replace(/\s+/g, " ").trim().slice(0, 200);
      return version.trouble === text ? game : swap(game, { ...version, trouble: text });
    }
    case "rename":
      return swap({ ...game, title: line(edit.title, "The game's name", LONGEST.title) }, { ...find(game, edit.version), title: line(edit.name, "The version's name", LONGEST.title) });
    case "unreached": {
      const version = find(game, edit.id);
      return version.state === "building" && version.conversation === game.chat ? swap(game, { ...version, state: "failed", why: "Game Maker couldn't be reached." }) : game;
    }
    case "stopped": {
      const version = find(game, edit.id);
      return version.state === "building" && isIn(game, version) ? swap(game, { ...version, state: "failed", why: "It was stopped before it was finished." }) : game;
    }
    case "claim": {
      const version = find(game, edit.id);
      return mayBuild(version, edit.turn) ? swap(game, { ...version, conversation: turnOf(edit.turn) }) : game;
    }
    case "land": {
      const version = find(game, edit.id);
      if (version.state === "ready") throw new Refused(`Version ${version.number} is finished. A change is a new version.`);
      if (!mayBuild(version, edit.turn)) throw new Refused("That version is being built in another conversation. Leave it to that one.");
      const { built, dropped } = edit;
      const mine = [...(game.versions.find((one) => one.id === version.from)?.byHand ?? []), ...Object.keys(version.brief.values)];
      const byHand = [...new Set(mine)].filter((key) => !dropped.includes(key) && built.dials.some((dial) => dial.key === key));
      // The numbers the user set hold, whatever the build brought, unless they asked for a change to one.
      const dials = built.dials.map((given) => {
        const dial = countsInWords(given, built.sections) ? { ...given, unit: "" } : given;
        if (!byHand.includes(dial.key)) return dial;
        const set = version.brief.values[dial.key];
        const values = set?.length === dial.values.length ? set : dial.values;
        const was = game.versions.find((one) => one.id === version.from)?.dials.find((one) => one.key === dial.key);
        // A value beyond the range is one number, often a slip. The slider keeps its range for it.
        const beyond = was !== undefined && values.some((value) => value < was.min || value > was.max);
        return { ...dial, values, ...(beyond ? { min: was.min, max: was.max, step: was.step } : {}) };
      });
      const done: Version = {
        ...version,
        state: "ready",
        why: "",
        title: line(built.title, "The title", LONGEST.title),
        controls: line(built.controls, "How to play", LONGEST.controls),
        code: built.code,
        dials,
        byHand,
        sections: built.sections.map((section, at) => ({ id: `s${at + 1}`, title: line(section.title, "A heading", LONGEST.heading), text: fits(unitless(section.text.trim(), built.dials), "A text", LONGEST.section), ahead: false, gone: false })),
      };
      const titled = version.from === null ? { ...game, title: line(built.game, "The game's name", LONGEST.title) } : game;
      return swap(titled, done);
    }
    case "fail": {
      const hit = (version: Version) => version.state === "building" && edit.conversations.includes(version.conversation);
      return game.versions.some(hit) ? { ...game, versions: game.versions.map((version) => (hit(version) ? { ...version, state: "failed", why: edit.why } : version)) } : game;
    }
  }
}

/** The game after `edits`, all or none. */
export function apply(game: Game, edits: readonly Edit[], now: number): Game {
  const after = edits.reduce((so, edit) => one(so, edit, now), game);
  return after === game ? game : { ...after, at: now, rev: game.rev + 1 };
}
/** A new game with its first version waiting to be built: in `conversation`, or with a `secret` in one of the game's own. */
export function begin(id: string, idea: string, version: { readonly id: string } & ({ readonly conversation: string } | { readonly secret: string }), now: number): Game {
  const words = fits(idea.trim(), "The idea", LONGEST.idea);
  const short = words.split(/\n/)[0]!.trim();
  const empty: Game = { id, title: short.length > LONGEST.title ? `${short.slice(0, LONGEST.title - 1).trimEnd()}…` : short, idea: words, sample: false, versions: [], notes: [], plays: [], at: now, rev: 0 };
  const first = { do: "build", id: version.id, from: null, ask: "" } as const;
  return apply(empty, "secret" in version ? [{ do: "talk", secret: version.secret }, first] : [{ ...first, conversation: version.conversation }], now);
}

/** What changed on top of a version, in a few words: a name for it when it is saved. */
export function changedWords(version: Version): string {
  const changed = version.dials.filter((dial) => version.changes.values[dial.key] !== undefined);
  const [first] = changed;
  if (first === undefined) return "New words in the document";
  const words = changed.length === 1 ? (first.labels.length > 0 ? `${first.name} changed` : `${first.name} ${withUnit(first, valuesOf(first, version.changes.values)[0]!)}`) : `${first.name} and ${changed.length - 1} more`;
  return words.slice(0, LONGEST.title);
}

/** What goes when a version is deleted. */
export function goesWith(game: Game, version: Version): string {
  const many = (count: number, one: string) => (count === 0 ? [] : [`${count} ${one}${count === 1 ? "" : "s"}`]);
  const all = [...many(game.notes.filter((note) => note.version === version.id).length, "note"), ...many(game.plays.filter((play) => play.version === version.id).length, "play"), ...(isChanged(version) ? ["unsaved draft"] : [])];
  return all.length === 0 ? "Delete it" : `Delete it, with its ${all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`}`;
}

/** What differs between two versions as they are set. `undefined` where one hasn't got it. */
export interface Difference {
  readonly name: string;
  readonly a: string | undefined;
  readonly b: string | undefined;
}
export interface Side {
  readonly version: Version;
  readonly values: Values;
  /** Its document, with the changes when they are on. */
  readonly sections: readonly Section[];
}
export function differences(a: Side, b: Side): readonly Difference[] {
  const full = ({ version, values }: Side, dial: Dial | undefined) => (dial === undefined ? undefined : dial.labels.length === 0 ? withUnit(dial, valuesOf(dial, values)[0]!) : valuesOf(dial, values).map((value) => shown(dial, value)).join(", "));
  const keys = [...new Set([...a.version.dials, ...b.version.dials].map((dial) => dial.key))];
  const numbers = keys.map((key) => {
    const [left, right] = [a, b].map((side) => side.version.dials.find((dial) => dial.key === key));
    return { name: (left ?? right)!.name, a: full(a, left), b: full(b, right) };
  });
  return numbers.filter((row) => row.a !== row.b);
}
/** The parts of two documents that don't say the same. */
export const rewritten = (a: Side, b: Side): readonly { readonly title: string; readonly a: string; readonly b: string }[] => {
  const text = ({ sections }: Side, title: string) => sections.find((section) => section.title === title && !section.gone)?.text ?? "";
  return [...new Set([...a.sections, ...b.sections].map((section) => section.title))]
    .map((title) => ({ title, a: text(a, title), b: text(b, title) }))
    .filter((row) => row.a !== row.b);
};

/** What `version` changed since `from`, in one line. */
export function changesSince(from: Version, version: Version): string {
  const [a, b] = [from, version].map((one): Side => ({ version: one, values: {}, sections: one.sections })) as [Side, Side];
  const numbers = differences(a, b).map(({ name, a: was, b: is }) => (was === undefined ? `${name} is new` : is === undefined ? `${name} is gone` : `${name} ${was} → ${is}`));
  const rules = rewritten(a, b).map(({ title }) => title);
  return [...numbers, ...(rules.length === 0 ? [] : [`Rules: ${rules.join(", ")}`])].join("; ") || (from.code === version.code ? "" : "Only how it works");
}

/** How the plays of a version went, with one set of numbers. */
export interface Tally {
  readonly plays: number;
  readonly won: number;
  /** The middle one of the lengths, in seconds. */
  readonly typical: number;
}
export function tallyOf(game: Game, version: string, values: Values = {}): Tally | undefined {
  const own = game.plays.filter((play) => play.version === version && sameValues(play.values, values));
  if (own.length === 0) return undefined;
  const lengths = own.map((play) => play.seconds).sort((x, y) => x - y);
  const middle = lengths.length / 2;
  return { plays: own.length, won: own.filter((play) => play.won).length, typical: Number.isInteger(middle) ? (lengths[middle - 1]! + lengths[middle]!) / 2 : lengths[Math.floor(middle)]! };
}
export const seconds = (value: number): string => (value < 60 ? `${Math.round(value)} s` : `${Math.floor(Math.round(value) / 60)} min ${Math.round(value) % 60} s`);
export const tallyWords = (tally: Tally | undefined): string => (tally === undefined ? "Not played yet" : `${tally.plays} ${tally.plays === 1 ? "play" : "plays"}, ${tally.plays === 1 ? "" : "typically "}${seconds(tally.typical)}, ${tally.won} won`);

/** Why a build can't be taken, in words for its maker, or nothing. `unnamed` are the numbers the user took out of the document, which it needn't name. What the code does shows only when it runs. */
export function wrongWith(built: Built, code: string, unnamed: readonly string[] = []): string | undefined {
  const { dials, sections } = built;
  if (code.length > LONGEST.code) return `The code can be ${LONGEST.code} characters at most. This has ${code.length}. Make the game simpler.`;
  if (!/\bgame\s*\.\s*start\s*\(/.test(code)) return "The code never calls game.start({ reset, update, draw }).";
  if (!/\bgame\s*\.\s*over\s*\(/.test(code)) return "A round never ends: call game.over({ won, score }) when it does.";
  const page = /\b(document|window|localStorage|sessionStorage|requestAnimationFrame|setTimeout|setInterval|addEventListener|fetch|XMLHttpRequest|WebSocket|importScripts|postMessage|performance|Date|Image|Audio)\s*[.(]|\bimport\s*\(/.exec(code);
  if (page !== null) return `There is no "${page[0].replace(/\s*[.(]$/, "")}" in a game. It has game, tune, keys, pointer and random, and draws on the canvas draw() is given. Count time by adding up dt.`;
  if (dials.length === 0) return "Give the game's numbers: speeds, costs, health, times. The user tunes them while it runs.";
  if (dials.length > MOST.dials) return `A game has ${MOST.dials} numbers at most. This has ${dials.length}. Keep the ones that change how it plays.`;
  if (sections.length === 0 || sections.length > MOST.sections) return `The document needs 1 to ${MOST.sections} parts.`;
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const dial of dials) {
    if (!/^[a-z][A-Za-z0-9]{0,30}$/.test(dial.key)) return `"${dial.key}" can't be a number's key. Use letters and digits, like wolfSpeed.`;
    if (keys.has(dial.key)) return `Two numbers have the key ${dial.key}.`;
    keys.add(dial.key);
    const name = dial.name.trim().toLowerCase();
    if (name === "" || dial.name.length > LONGEST.name || /[{}\n]/.test(dial.name)) return `The name of ${dial.key} must be 1 to ${LONGEST.name} plain characters.`;
    if (names.has(name)) return `Two numbers are called "${dial.name}".`;
    names.add(name);
    if (dial.unit.length > 12) return `The unit of ${dial.key} can be 12 characters at most.`;
    if (dial.labels.length > MOST.list || dial.labels.length === 1) return `${dial.key} is a list, so it needs 2 to ${MOST.list} labels, or none for a single number.`;
    if (dial.values.length !== Math.max(1, dial.labels.length)) return `${dial.key} needs ${Math.max(1, dial.labels.length)} values, one per label.`;
    if (dial.labels.some((label) => label.trim() === "" || label.length > 16)) return `The labels of ${dial.key} must be 1 to 16 characters.`;
    if (![dial.min, dial.max, dial.step, ...dial.values].every((value) => Number.isFinite(value) && Math.abs(value) <= HUGE)) return `${dial.key} has a number that isn't one, or is beyond ${HUGE}.`;
    if (dial.min >= dial.max || dial.step <= 0 || dial.step > dial.max - dial.min) return `${dial.key} needs a min below its max, and a step that fits between them.`;
    if (dial.values.some((value) => value < dial.min || value > dial.max)) return `${dial.key} starts outside its own range.`;
  }
  const read = new Set([...code.matchAll(/\btune\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)|\btune\s*\[\s*["'`]([^"'`]+)["'`]\s*\]/g)].map((match) => match[1] ?? match[2]!));
  const unread = [...keys].filter((key) => !read.has(key));
  if (unread.length > 0) return `The code never reads ${unread.map((key) => `tune.${key}`).join(", ")}, so tuning it would do nothing. Read it where it matters, or leave it out.`;
  const unknown = [...read].filter((key) => !keys.has(key));
  if (unknown.length > 0) return `The code reads ${unknown.map((key) => `tune.${key}`).join(", ")}, which isn't in the numbers.`;
  const named = new Set(sections.flatMap((section) => namedIn(section.text)));
  const stray = [...named].filter((key) => !keys.has(key));
  if (stray.length > 0) return `The document names {${stray.join("}, {")}}, which isn't in the numbers.`;
  const missing = [...keys].filter((key) => !named.has(key) && !unnamed.includes(key));
  if (missing.length > 0) return `The document never names {${missing.join("}, {")}}. Put each number's key in braces where a rule speaks of it.`;
  return undefined;
}

/** What the list of games shows of one. */
export interface Summary {
  readonly id: string;
  readonly title: string;
  readonly sample: boolean;
  readonly versions: number;
  readonly building: boolean;
  readonly plays: number;
  readonly at: number;
}
export const summaryOf = (game: Game, now: number): Summary => ({ id: game.id, title: game.title, sample: game.sample, versions: game.versions.length, building: game.versions.some((one) => one.state === "building" && !isLate(one, now)), plays: game.plays.length, at: game.at });
/** Where a note was made: the version, how far into a round, and the numbers that weren't the version's own. */
export function madeOn(game: Game, note: Note): string {
  const of = game.versions.find((one) => one.id === note.version)!;
  const set = of.dials.filter((dial) => note.values[dial.key] !== undefined);
  return `Version ${of.number}${note.seconds === null ? "" : `, ${seconds(note.seconds)} in`}${set.length === 0 ? "" : `, with ${set.map((dial) => `${dial.name} ${inBrief(dial, note.values[dial.key]!)}`).join(", ")}`}`;
}
/** The design document as Markdown, with the numbers written in. */
export function documentOf(game: Game, version: Version): string {
  const { values } = version.changes;
  const say = (text: string) => pieces(text, version.dials).map((part) => (typeof part === "string" ? part : inBrief(part, valuesOf(part, values)))).join("");
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  const notes = notesFor(game, version);
  return [
    `# ${game.title}`,
    `Version ${version.number}${isChanged(version) ? ", with unsaved changes" : ""}. ${version.controls}`,
    ...sectionsOf(version).filter((section) => !section.gone).map((section) => `## ${section.title}\n\n${section.ahead ? "_Not in the game yet._\n\n" : ""}${say(section.text)}`),
    `## Numbers\n\n| Number | Value | Range |\n| --- | --- | --- |\n${version.dials.map((dial) => `| ${cell(dial.name)} | ${dial.labels.length === 0 ? withUnit(dial, valuesOf(dial, values)[0]!) : dial.labels.map((label, at) => `${cell(label)}: ${shown(dial, valuesOf(dial, values)[at]!)}`).join(", ")} | ${shown(dial, dial.min)} to ${withUnit(dial, dial.max)} |`).join("\n")}`,
    ...(notes.length === 0 ? [] : [`## Playtest notes\n\n${notes.map((note) => `- ${note.text.replace(/\n+/g, " ")} _(${madeOn(game, note)})_`).join("\n")}`]),
  ].join("\n\n") + "\n";
}
/** The numbers as JSON, by the names the code reads them by. */
export const numbersOf = (version: Version): string => `${JSON.stringify(Object.fromEntries(settingsOf(version, version.changes.values).map(({ key, value }) => [key, value])), null, 2)}\n`;
