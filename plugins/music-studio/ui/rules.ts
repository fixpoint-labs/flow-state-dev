/**
 * What a song is and what may be done to it. Pure: the screens lay a change over what they show at once,
 * and the server applies the same one before it stores it.
 */

/** A change that isn't taken, with the reason in words for the user. */
export class Refused extends Error {}

/** Two wrote the plan at once. */
export const STALE = "The plan changed meanwhile, so this wasn't saved over it.";

export const MOST = {
  songs: 200,
  takes: 30,
  /** How many takes of one song may be made at once. */
  making: 3,
  undo: 12,
  title: 80,
  brief: 10_000,
  style: 400,
  name: 40,
  chords: 300,
  feel: 300,
  lyrics: 1_200,
  sections: 20,
  bars: 64,
  /** A section, in seconds: what the music models take. */
  section: [3, 120],
  /** A whole song, in seconds. */
  song: 300,
} as const;

export interface Section {
  readonly id: string;
  readonly name: string;
  readonly bars: number;
  /** One chord a bar, such as `Am F C G`. Fewer than its bars, they start over. */
  readonly chords: string;
  /** What plays and how, in words. */
  readonly feel: string;
  /** 1 is nearly nothing, 5 is everything at once. */
  readonly energy: number;
  /** Empty: nobody sings here. */
  readonly lyrics: string;
}
/** The song as it is meant to go. Everything that is heard is made from one of these. */
export interface Plan {
  readonly style: string;
  readonly avoid: string;
  /** Who sings and how. Empty: an instrumental. */
  readonly vocals: string;
  readonly tempo: number;
  /** Beats in a bar. */
  readonly beats: number;
  readonly key: string;
  readonly sections: readonly Section[];
}

export const MODELS = {
  sketch: { label: "Sketch", maker: "", about: "Plays the tempo, chords and energy of the plan, with plain sounds near its instruments. Nobody sings.", env: null, parts: true, follows: false },
  "elevenlabs/music-v2.5": { label: "ElevenLabs Music v2.5", maker: "ElevenLabs", about: "Keeps to the length of each section, and can make one alone. Takes your chords as a hint.", env: "AI_GATEWAY_API_KEY", parts: true, follows: false },
  "google/lyria-4": { label: "Google Lyria 4", maker: "Google", about: "One price for 45 seconds to 5 minutes. Built on the sketch, it keeps to your chords.", env: "OPENROUTER_API_KEY", parts: false, follows: true },
} as const;
export type ModelId = keyof typeof MODELS;
export const isModel = (id: string): id is ModelId => Object.hasOwn(MODELS, id);

export interface Take {
  readonly id: string;
  readonly n: number;
  readonly at: number;
  readonly model: ModelId;
  /** The section it is of, or `null` for the whole song. */
  readonly part: string | null;
  /** It was made over the sketch. */
  readonly follows: boolean;
  readonly state: "making" | "ready" | "failed";
  /** Why there is nothing to hear. */
  readonly why: string;
  /** How long it is meant to be, in seconds. */
  readonly seconds: number;
  /** In dollars: what it should cost, and once it came, what the maker charged. */
  readonly cost: number;
  readonly mediaType: string;
  /** Its words are kept with the time each is sung. */
  readonly timed: boolean;
  readonly heard: boolean;
  /** A sketch that came by itself after a change by hand. The next one takes its place, unless the user played it. */
  readonly draft: boolean;
  /** The plan it was made from. */
  readonly plan: Plan;
}
export interface Song {
  readonly id: string;
  readonly title: string;
  /** What the user asked for, in their words. */
  readonly brief: string;
  readonly by: "user" | "teammate";
  readonly at: number;
  readonly rev: number;
  /** Goes up with each change of the plan. */
  readonly edition: number;
  /** Its conversation with Producer, once there is one. */
  readonly chat: string | null;
  readonly plan: Plan | null;
  /** Earlier plans, oldest first. */
  readonly past: readonly Plan[];
  readonly takes: readonly Take[];
  /** The take the user likes best. */
  readonly best: string | null;
  readonly sample: boolean;
}
/** A song in the list. */
export interface Line {
  readonly id: string;
  readonly title: string;
  readonly at: number;
  readonly rev: number;
  readonly seconds: number;
  readonly takes: number;
  readonly making: boolean;
  /** Takes that came and weren't played yet. */
  readonly unheard: number;
  readonly sample: boolean;
  /** How long and how full each section is: what the song looks like. A line from before 1.1.0 has neither this nor `play`. */
  readonly shape?: readonly (readonly [seconds: number, energy: number])[];
  /** The take to play from the list: the favorite, or the newest. */
  readonly play?: string | null;
}
export const lineOf = (song: Song): Line => ({
  id: song.id,
  title: song.title,
  at: song.at,
  rev: song.rev,
  seconds: song.plan === null ? 0 : lengthOf(song.plan),
  takes: song.takes.filter((take) => take.state === "ready").length,
  making: song.takes.some((take) => take.state === "making"),
  unheard: song.takes.filter((take) => take.state === "ready" && !take.heard).length,
  sample: song.sample,
  shape: song.plan === null ? [] : song.plan.sections.map((section) => [secondsOf(song.plan!, section), section.energy] as const),
  play: song.best ?? song.takes.filter((take) => take.state === "ready").at(-1)?.id ?? null,
});
/** A line written before 1.1.0 doesn't say what its song looks like, so that is read from the song. */
export const whole = async (line: Line, read: (id: string) => Promise<Song | undefined>): Promise<Line> => {
  const song = line.shape === undefined ? await read(line.id) : undefined;
  return song === undefined ? line : lineOf(song);
};

/** `text` on one line, and no longer than `most`. */
export const line = (text: string, most: number): string => text.replace(/\s+/g, " ").trim().slice(0, most).trim();

// Time

export const secondsOf = (plan: Pick<Plan, "tempo" | "beats">, section: Pick<Section, "bars">): number => (section.bars * plan.beats * 60) / plan.tempo;
export const lengthOf = (plan: Plan, part: string | null = null): number => plan.sections.reduce((sum, section) => (part === null || section.id === part ? sum + secondsOf(plan, section) : sum), 0);
export interface Span {
  readonly section: Section;
  readonly from: number;
  readonly to: number;
}
/** Where each section is, in seconds from the start: of the song, or of `part` alone. */
export function spansOf(plan: Plan, part: string | null = null): Span[] {
  let at = 0;
  return plan.sections
    .filter((section) => part === null || section.id === part)
    .map((section) => ({ section, from: at, to: (at += secondsOf(plan, section)) }));
}
/** What is heard of a plan: all of it, or one section, over `lasts` seconds. */
export interface Heard {
  readonly plan: Plan;
  readonly part: string | null;
  readonly lasts: number;
}
/** Where each section is in what is heard. A model keeps to a length only roughly, so they are spread over what it really lasts. */
export function spread({ plan, part, lasts }: Heard): Span[] {
  const scale = lasts / (lengthOf(plan, part) || 1);
  return spansOf(plan, part).map(({ section, from, to }) => ({ section, from: from * scale, to: to * scale }));
}
/** The moment of `to` that is the same place in the song as second `at` of `from`: the same section, as far into it. The start, where `to` doesn't have that section. */
export function sameMoment(from: Heard, at: number, to: Heard): number {
  const here = spread(from).filter((span) => span.from <= at).at(-1);
  const there = here && spread(to).find((span) => span.section.id === here.section.id);
  if (here === undefined || there === undefined) return 0;
  return there.from + Math.min(1, (at - here.from) / (here.to - here.from)) * (there.to - there.from);
}
export const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds + 0.05));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

// Harmony

const NOTES: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHAPES: Readonly<Record<string, readonly number[]>> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  "5": [0, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  "9": [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8],
};
const pitch = (name: string): number => (NOTES[name[0]!]! + (name[1] === "#" ? 1 : name[1] === "b" ? 11 : 0)) % 12;
export interface Chord {
  /** 0 is C. */
  readonly root: number;
  readonly bass: number;
  /** Steps above the root. */
  readonly shape: readonly number[];
}
/** The chord `name` names, such as `F#m7` or `C/E`. */
export function readChord(name: string): Chord | undefined {
  const found = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(name.replaceAll("♯", "#").replaceAll("♭", "b"));
  const shape = found && Object.hasOwn(SHAPES, found[2]!) ? SHAPES[found[2]!] : undefined;
  if (!found || shape === undefined) return undefined;
  const root = pitch(found[1]!);
  return { root, shape, bass: found[3] === undefined ? root : pitch(found[3]) };
}
export const chordNames = (chords: string): string[] => chords.split(/[\s|,]+/).filter((name) => name !== "");
export const KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].flatMap((note) => [`${note} major`, `${note} minor`]);
const SAME_KEY: Readonly<Record<string, string>> = { "C#": "Db", "D#": "Eb", Gb: "F#", "G#": "Ab", "A#": "Bb" };
/** `key` as the list has it, or `undefined`. */
export function readKey(key: string): string | undefined {
  const found = /^([A-G][#b]?)\s*(major|minor|m)?$/i.exec(key.trim());
  if (found === null) return undefined;
  const note = found[1]![0]!.toUpperCase() + found[1]!.slice(1).toLowerCase();
  const named = `${SAME_KEY[note] ?? note} ${/^m(inor)?$/i.test(found[2] ?? "") ? "minor" : "major"}`;
  return KEYS.includes(named) ? named : undefined;
}

// The plan

const trimmed = (text: string, most: number, what: string): string => {
  const all = text.replace(/[^\S\n]+/g, " ").trim();
  if (all.length > most) throw new Refused(`${what} is ${all.length} characters. It can be up to ${most}.`);
  return all;
};
const between = (value: number, least: number, most: number, what: string): number => {
  if (!Number.isFinite(value) || value < least || value > most) throw new Refused(`${what} goes from ${least} to ${most}.`);
  return Math.round(value);
};
/** `plan` tidied, with an id on each section. One that can't be played is refused, saying what is wrong. */
export function checked(plan: Plan): Plan {
  const key = readKey(plan.key);
  if (key === undefined) throw new Refused(`“${line(plan.key, 20)}” isn't a key. Write it like A minor or Eb major.`);
  if (plan.sections.length === 0) throw new Refused("A song needs at least one section.");
  if (plan.sections.length > MOST.sections) throw new Refused(`A song has up to ${MOST.sections} sections.`);
  const ids = new Set<string>();
  const free = () => {
    let at = 1;
    while (ids.has(`s${at}`) || plan.sections.some((section) => section.id === `s${at}`)) at += 1;
    return `s${at}`;
  };
  const head = {
    style: trimmed(plan.style, MOST.style, "The sound"),
    avoid: trimmed(plan.avoid, MOST.style, "What to avoid"),
    vocals: trimmed(plan.vocals, MOST.style, "The voice"),
    tempo: between(plan.tempo, 50, 200, "The tempo"),
    beats: between(plan.beats, 3, 4, "Beats in a bar"),
    key,
  };
  const sections = plan.sections.map((section): Section => {
    const name = line(section.name, MOST.name) || "Section";
    const id = /^s\d{1,3}$/.test(section.id) && !ids.has(section.id) ? section.id : free();
    ids.add(id);
    const bars = between(section.bars, 1, MOST.bars, `${name}: its bars`);
    const chords = chordNames(trimmed(section.chords, MOST.chords, `${name}: its chords`));
    const unknown = chords.find((chord) => readChord(chord) === undefined);
    if (unknown !== undefined) throw new Refused(`${name}: “${unknown}” isn't a chord this can play. Write chords like Am, F#m7, Gsus4 or C/E.`);
    if (chords.length > bars) throw new Refused(`${name} has ${chords.length} chords for ${bars} ${bars === 1 ? "bar" : "bars"}. Each chord takes one bar.`);
    const seconds = secondsOf(head, { bars });
    if (seconds < MOST.section[0] || seconds > MOST.section[1]) throw new Refused(`${name} would last ${Math.round(seconds)} seconds. A section lasts ${MOST.section[0]} to ${MOST.section[1]}.`);
    return { id, name, bars, chords: chords.join(" "), feel: trimmed(section.feel, MOST.feel, `${name}: how it goes`), energy: between(section.energy, 1, 5, `${name}: its energy`), lyrics: trimmed(section.lyrics, MOST.lyrics, `${name}: its lyrics`) };
  });
  const whole = { ...head, sections };
  if (lengthOf(whole) > MOST.song) throw new Refused(`That's ${clock(lengthOf(whole))} long. A song can be up to ${clock(MOST.song)}.`);
  return whole;
}
/** Where a plan written by hand begins. */
export const BLANK: Plan = {
  style: "",
  avoid: "",
  vocals: "",
  tempo: 100,
  beats: 4,
  key: "C major",
  sections: [
    { id: "s1", name: "Intro", bars: 4, chords: "C G Am F", feel: "", energy: 1, lyrics: "" },
    { id: "s2", name: "Verse", bars: 8, chords: "C G Am F", feel: "", energy: 3, lyrics: "" },
    { id: "s3", name: "Chorus", bars: 8, chords: "F G C Am", feel: "", energy: 5, lyrics: "" },
    { id: "s4", name: "Outro", bars: 4, chords: "F G C", feel: "", energy: 2, lyrics: "" },
  ],
};
export const sings = (plan: Plan, part: string | null = null): boolean => plan.sections.some((section) => (part === null || section.id === part) && section.lyrics !== "");

// Takes

/** What a take should cost, in dollars. */
export function priceOf(model: ModelId, plan: Plan, part: string | null): number {
  if (model === "sketch") return 0;
  return model === "google/lyria-4" ? 0.1 : Math.round(lengthOf(plan, part) * 0.0025 * 1_000) / 1_000;
}
export const dollars = (cost: number): string => (cost === 0 ? "Free" : `$${cost.toFixed(2)}`);
/** Why `model` can't make this, or `undefined` when it can. */
export function cannot(model: ModelId, plan: Plan, part: string | null): string | undefined {
  if (part !== null && !plan.sections.some((section) => section.id === part)) return "That section isn't in the plan any more.";
  if (part !== null && !MODELS[model].parts) return `${MODELS[model].label} makes whole songs only.`;
  if (model === "google/lyria-4" && lengthOf(plan) < 45) return `${MODELS[model].label} makes songs of 45 seconds or longer. This one is ${clock(lengthOf(plan))}.`;
  return undefined;
}
export const nameOf = (take: Take): string => {
  const part = take.part === null ? undefined : take.plan.sections.find((section) => section.id === take.part)?.name;
  return `${take.model === "sketch" ? "Sketch" : "Take"} ${take.n}${part === undefined ? "" : `, ${part}`}`;
};
/** Whether the plan has changed in what this take was made of. */
export const isOld = (take: Take, plan: Plan | null): boolean => plan !== null && JSON.stringify(partOf(take.plan, take.part)) !== JSON.stringify(partOf(plan, take.part));
const partOf = (plan: Plan, part: string | null) => ({ ...plan, sections: part === null ? plan.sections : plan.sections.filter((section) => section.id === part) });

/** The sketch of the plan as it is now, if one is there or being made. */
export const sketchOf = (song: Song): Take | undefined => song.takes.filter((take) => take.model === "sketch" && take.part === null && take.state !== "failed" && !isOld(take, song.plan)).at(-1);

// What a sketch plays

const FAMILIES = {
  bells: "bowls?|bells?|chimes?|gongs?|glockenspiel|vibraphone|celesta|music box",
  plucked: "guitars?|ukuleles?|kalimba|harps?|banjo|mandolin|lute|koto|sitar|marimba|pizzicato",
  held: "strings|violins?|violas?|cellos?|pads?|organ|harmonium|accordion|flutes?|clarinet|oboe|sax\\w*|trumpets?|brass|horns?|choir|drones?|synth\\w*",
  keys: "pianos?|rhodes|wurlitzer|keys|keyboards?",
} as const;
export type Family = keyof typeof FAMILIES;
const DRUMS = "drums?|drumming|percussion|beats?|shakers?|snares?|kick|cymbals?|hi-?hats?";
const names = (words: string, text: string) => new RegExp(`\\b(?:${words})\\b`, "i").test(text);
const clauses = (text: string) => text.replace(/bass guitar/gi, "bass").split(/[,;.\n]+| but /i).map((one) => one.trim());
const denies = (clause: string) => /\b(no|not|without|never|hardly)\b/i.test(clause);
/** `avoid` names these themselves, and not one kind of them, such as "electronic drums". */
const avoids = (plan: Plan, words: string) => clauses(plan.avoid).some((one) => new RegExp(`^(?:any |all )?(?:${words})$`, "i").test(one));

/** What a sketch plays in a section: up to two families of instruments, the one named first in front, and drums: 0 for none, 1 for one soft beat a bar, 2 for a groove. */
export function soundsIn(plan: Plan, section: Section): { readonly families: readonly Family[]; readonly drums: 0 | 1 | 2 } {
  const style = clauses(plan.style);
  const feel = clauses(section.feel);
  const named = (all: readonly string[]): Family[] => {
    const text = all.filter((one) => !denies(one)).join(", ");
    return (Object.keys(FAMILIES) as Family[])
      .map((family) => ({ family, at: text.search(new RegExp(`\\b(?:${FAMILIES[family]})\\b`, "i")) }))
      .filter(({ family, at }) => at !== -1 && !avoids(plan, FAMILIES[family]))
      .sort((a, b) => a.at - b.at)
      .map(({ family }) => family);
  };
  const here = named(feel);
  const all = here.length > 0 && /\b(alone|only|solo)\b/i.test(section.feel) ? here : [...new Set([...here, ...named(style)])];
  const drum = (text: readonly string[], denied: boolean) => text.some((one) => denies(one) === denied && names(DRUMS, one));
  const calm = names("beatless|drumless", plan.style) || drum(style, true) || avoids(plan, DRUMS) || (names("ambient|meditati\\w+", plan.style) && !drum(style, false));
  const light = clauses(plan.avoid).some((one) => names(DRUMS, one) && names("heavy|loud|busy|driving|strong|prominent|big", one)) || feel.some((one) => names(DRUMS, one) && names("faint|sparse|single|once a bar|heartbeat", one));
  const drums = drum(feel, true) ? 0 : calm ? (drum(feel, false) ? 1 : 0) : light ? 1 : 2;
  return { families: all.length === 0 ? ["keys"] : all.slice(0, 2), drums };
}
/** Whether a sketch of each sounds the same. Lyrics, the voice and much of what is said of the sound are heard only in a recorded take. */
export const soundsSame = (a: Plan, b: Plan): boolean => {
  const played = (plan: Plan) => JSON.stringify([plan.tempo, plan.beats, plan.sections.map((section) => [section.bars, chordNames(section.chords), section.energy, soundsIn(plan, section)])]);
  return played(a) === played(b);
};

// Changes

export type Change =
  | { readonly do: "rename"; readonly title: string }
  /** `edition` is the one the writer saw. */
  | { readonly do: "plan"; readonly plan: Plan; readonly edition: number; readonly title?: string }
  | { readonly do: "undo"; readonly edition: number }
  | { readonly do: "talk"; readonly session: string }
  | { readonly do: "make"; readonly take: Omit<Take, "n"> }
  | { readonly do: "came"; readonly take: string; readonly seconds: number; readonly cost: number; readonly mediaType: string; readonly timed: boolean }
  | { readonly do: "failed"; readonly take: string; readonly why: string }
  | { readonly do: "heard"; readonly take: string }
  | { readonly do: "best"; readonly take: string | null }
  | { readonly do: "drop"; readonly take: string };

export function apply(song: Song, change: Change): Song {
  const next = changed(song, change);
  return next === song ? song : { ...next, rev: song.rev + 1 };
}
const withTake = (song: Song, id: string, by: (take: Take) => Take): Song => ({ ...song, takes: song.takes.map((take) => (take.id === id ? by(take) : take)) });
/** Draft `id` takes the place, and the number, of an earlier draft nobody played. */
function replacing(song: Song, id: string): Song {
  const draft = song.takes.find((take) => take.id === id && take.draft);
  const before = draft && song.takes.filter((take) => take.draft && take.state === "ready" && !take.heard && take.id !== id && song.best !== take.id).at(-1);
  return before === undefined ? song : withTake({ ...song, takes: song.takes.filter((take) => take !== before) }, id, (take) => ({ ...take, n: before.n }));
}
function changed(song: Song, change: Change): Song {
  switch (change.do) {
    case "rename": {
      const title = line(change.title, MOST.title);
      if (title === "") throw new Refused("A song needs a name.");
      return title === song.title ? song : { ...song, title };
    }
    case "plan": {
      if (change.edition !== song.edition) throw new Refused(STALE);
      const plan = checked(change.plan);
      const title = line(change.title ?? "", MOST.title) || song.title;
      if (title === song.title && JSON.stringify(plan) === JSON.stringify(song.plan)) return song;
      return { ...song, title, plan, edition: song.edition + 1, past: song.plan === null ? song.past : [...song.past, song.plan].slice(-MOST.undo) };
    }
    case "undo": {
      if (change.edition !== song.edition) throw new Refused("The plan changed meanwhile, so nothing was undone.");
      const plan = song.past.at(-1);
      if (plan === undefined) throw new Refused("There is nothing to undo.");
      return { ...song, plan, edition: song.edition + 1, past: song.past.slice(0, -1) };
    }
    case "talk":
      // The first window wins: a song has one conversation.
      return song.chat === null ? { ...song, chat: change.session } : song;
    case "make": {
      if (song.takes.length >= MOST.takes) throw new Refused(`A song keeps ${MOST.takes} takes. Delete some you don't need.`);
      if (song.takes.filter((take) => take.state === "making").length >= MOST.making) throw new Refused(`${MOST.making} takes are being made already. Wait for one, or stop it.`);
      return { ...song, takes: [...song.takes, { ...change.take, n: Math.max(0, ...song.takes.map((take) => take.n)) + 1 }] };
    }
    case "came":
      // One the user stopped or deleted meanwhile stays so.
      if (song.takes.find((take) => take.id === change.take)?.state !== "making") return song;
      return replacing(withTake(song, change.take, (take) => ({ ...take, state: "ready", seconds: change.seconds, cost: change.cost, mediaType: change.mediaType, timed: change.timed })), change.take);
    case "failed":
      if (song.takes.find((take) => take.id === change.take)?.state !== "making") return song;
      return withTake(song, change.take, (take) => ({ ...take, state: "failed", why: line(change.why, 400) }));
    case "heard":
      return song.takes.some((take) => take.id === change.take && !take.heard) ? withTake(song, change.take, (take) => ({ ...take, heard: true })) : song;
    case "best":
      if (change.take !== null && !song.takes.some((take) => take.id === change.take && take.state === "ready")) throw new Refused("That take isn't there to choose.");
      return song.best === change.take ? song : { ...song, best: change.take };
    case "drop": {
      const take = song.takes.find((one) => one.id === change.take);
      if (take === undefined) return song;
      if (take.state === "making") throw new Refused("Stop it first. It is being made.");
      return { ...song, takes: song.takes.filter((one) => one !== take), best: song.best === take.id ? null : song.best };
    }
  }
}

// Its conversation

/** The name of a song's conversation. Names are shared by all who use a Workstation, so it ends in `secret`. */
export const chatOf = (song: string, secret: string): string => `music-studio-producer_${song}_${secret}`;
export const aboutIn = (session: string): string | undefined => /^music-studio-producer_([^_]+)_\w+$/.exec(session)?.[1];
/** A name for a song until Producer finds one. */
export const titleFor = (brief: string): string => line(brief.split(/[.\n!?]/)[0] ?? "", 200).split(" ").slice(0, 7).join(" ").slice(0, MOST.title) || "Untitled song";
