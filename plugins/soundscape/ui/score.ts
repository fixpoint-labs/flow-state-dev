/** The music's rules: which notes the team's work makes, and when. Pure, so a test can read an hour of it. */
import type { Voice } from "./work";

/** Steps of a pentatonic scale on D, where any two notes sound well together. 0 is home, 5 is home an octave up. */
const SCALE = [0, 2, 4, 7, 9];
/** Semitones above home for a step of the scale. */
export const semitones = (step: number): number => SCALE[((step % 5) + 5) % 5]! + 12 * Math.floor(step / 5);

/** Five notes each. The fourth leans on the last, and the last is home, so a tune without it sounds unfinished. */
export const TUNES: readonly (readonly number[])[] = [
  [5, 3, 2, 1, 0],
  [0, 2, 3, 4, 5],
  [2, 4, 3, 6, 5],
  [3, 0, 2, 1, 0],
  [0, 3, 5, 6, 5],
  [2, 0, 3, 1, 0],
  [5, 7, 3, 4, 5],
  [3, 5, 2, 4, 5],
  [0, 1, 3, 4, 5],
  [7, 5, 3, 6, 5],
  [2, 3, 0, 1, 0],
  [5, 4, 3, 6, 5],
];
export const LAST = 4;
/** When each note of a tune starts, in seconds. The last always waits a little. */
const RHYTHMS = [
  [0, 0.45, 0.9, 1.5, 2.4],
  [0, 0.6, 0.9, 1.4, 2.3],
  [0, 0.35, 1.0, 1.35, 2.3],
  [0, 0.5, 1.0, 1.5, 2.5],
];
/** How many pieces of work are drawn and heard at once. */
export const HEARD = 4;
/** Seconds from one tune to the next, by how many are at work: more work, more notes, never a crowd. */
const APART = [10, 8, 6.5, 5.6];
/** Seconds between a stuck tune's returns: often at first, then only now and then. */
const RETURNS = [12, 12, 12, 16];
const RETURNS_LATER = 20;
/** The same without music, where a return breaks into silence. */
const REMINDERS = [30, 60];
const REMINDERS_LATER = 120;
/** What is quiet around a stuck tune, in seconds from its start. */
const HUSH = 6.5;

export interface Note {
  /** Seconds on the player's clock. */
  readonly at: number;
  readonly voice: string;
  /** Its place in the tune, 0 to 4. */
  readonly place: number;
  readonly step: number;
  readonly tune: number;
  readonly loud: number;
  readonly kind: "tune" | "landing" | "chime";
}
/** One slow chord of the ground under the tunes: semitones from home. */
export interface Chord {
  readonly at: number;
  readonly lasts: number;
  readonly low: readonly number[];
  readonly high: readonly number[];
}
const CHORDS = [
  { low: [-24, -17], high: [-12, -8, -5, 2] },
  { low: [-27, -20], high: [-15, -8, -5, 0] },
  { low: [-29, -22], high: [-17, -12, -8, 2] },
  { low: [-29, -17], high: [-10, -8, -5, 0] },
];
export const CHORD_SECONDS = 24;

/** Where the music is. Times are seconds on the player's clock. */
export interface Score {
  /** What the next small differences in time and loudness come from. */
  readonly seed: number;
  /** Counts tunes, to give each piece of work its turn. */
  readonly turn: number;
  /** When the next tune starts. */
  readonly next: number;
  /** Counts chords, and when the next one starts. */
  readonly chord: number;
  readonly nextChord: number;
  /** The work heard at the last call, each with its state before its id. */
  readonly known: readonly string[];
  /** Counts stuck tunes, to give each piece of stuck work its turn. */
  readonly stuckTurn: number;
  /** How often one was heard since something last got stuck, which spaces them out. */
  readonly returned: number;
  /** When the next stuck tune starts. */
  readonly nextStuck: number;
}
/** The start, at `at` on the player's clock. The same `seed` gives the same music. */
export const begin = (at: number, seed: number): Score => ({ seed, turn: 0, next: at + 1.5, chord: 0, nextChord: at, known: [], stuckTurn: 0, returned: 0, nextStuck: at });

function dice(seed: number): { value: number; seed: number } {
  const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return { value: next / 2 ** 32, seed: next };
}

const heard = (voices: readonly Voice[]) => voices.slice(0, HEARD);
const rhythmOf = (tune: number) => RHYTHMS[tune % RHYTHMS.length]!;

/** The notes and chords that start in the time up to `until`, and where the music is after them. Without `music`, only stuck work is heard. */
export function compose(from: Score, voices: readonly Voice[], now: number, until: number, music = true): { score: Score; notes: Note[]; chords: Chord[] } {
  let { seed, turn, next, chord, nextChord, stuckTurn, returned, nextStuck } = from;
  const roll = () => {
    const rolled = dice(seed);
    seed = rolled.seed;
    return rolled.value;
  };
  const notes: Note[] = [];
  const chords: Chord[] = [];
  const stuck = heard(voices).filter((voice) => voice.state === "stuck");
  const working = music ? heard(voices).filter((voice) => voice.state === "working") : [];

  // After a computer slept, go on from here: what was missed is not played.
  if (next < now - 1) next = now + 0.5;
  if (nextChord < now - 1) nextChord = now;
  if (nextStuck < now - 1) nextStuck = now + 0.5;

  // Newly stuck work is heard next.
  const fresh = stuck.findIndex((voice) => !from.known.includes(`stuck ${voice.id}`));
  if (fresh !== -1) {
    stuckTurn = fresh;
    returned = 0;
    nextStuck = now + 0.6;
  }

  for (; music && nextChord < until; nextChord += CHORD_SECONDS, chord += 1) chords.push({ at: nextChord, lasts: CHORD_SECONDS, ...CHORDS[chord % CHORDS.length]! });

  const play = (voice: Voice, at: number, loud: number, places: readonly number[]) => {
    for (const place of places) {
      const slip = (roll() - 0.5) * 0.05;
      const when = at + rhythmOf(voice.tune)[place]! + (place === 0 ? 0 : slip);
      notes.push({ at: when, voice: voice.id, place, step: TUNES[voice.tune]![place]!, tune: voice.tune, loud: loud * (0.85 + roll() * 0.3), kind: "tune" });
    }
  };

  if (stuck.length > 0) {
    while (nextStuck < until) {
      play(stuck[stuckTurn % stuck.length]!, nextStuck, 1, [0, 1, 2, 3]);
      // Nothing else starts until its silence has been heard.
      next = Math.max(next, nextStuck + HUSH);
      nextStuck += music ? (RETURNS[returned] ?? RETURNS_LATER) : (REMINDERS[returned] ?? REMINDERS_LATER);
      returned += 1;
      stuckTurn += 1;
    }
  }
  if (working.length > 0) {
    // New work is heard soon, not a whole turn later. While something is stuck, it waits for the silence to end.
    const started = working.findIndex((voice) => !from.known.includes(`working ${voice.id}`));
    if (started !== -1 && stuck.length === 0) {
      turn = started;
      next = Math.min(next, now + 1);
    }
    while (next < until) {
      // Room for the tune to end before stuck work is heard again.
      if (stuck.length > 0 && next + 3 > nextStuck) {
        next = nextStuck + HUSH;
        continue;
      }
      const left = roll() < 0.35 ? 1 + Math.floor(roll() * 3) : -1;
      play(working[turn % working.length]!, next, stuck.length > 0 ? 0.45 : 0.8, [0, 1, 2, 3, 4].filter((place) => place !== left));
      next += APART[working.length - 1]! * (0.9 + roll() * 0.25);
      turn += 1;
    }
  } else next = Math.max(next, now + 0.5);

  notes.sort((a, b) => a.at - b.at);
  return { score: { seed, turn, next, chord, nextChord, known: heard(voices).map((voice) => `${voice.state} ${voice.id}`), stuckTurn, returned, nextStuck }, notes, chords };
}

/** The last note, landing at `at`: what was missing while the work was stuck. */
export const landing = (voice: Voice, at: number): Note => ({ at, voice: voice.id, place: LAST, step: TUNES[voice.tune]![LAST]!, tune: voice.tune, loud: 1.35, kind: "landing" });

/** Finished work: three notes up, quickly, ending on home. */
export const chime = (voice: Voice, at: number): Note[] =>
  [5, 8, 10].map((step, index) => ({ at: at + index * 0.13, voice: voice.id, place: index, step, tune: voice.tune, loud: 0.6, kind: "chime" }));
