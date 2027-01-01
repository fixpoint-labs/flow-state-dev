/**
 * The sketch: a plan's tempo, chords and energy, played by a small synthesizer, for nothing. Its sounds are near
 * the instruments the plan names. It is exactly as long as the plan says, so a music model can build on it bar by bar.
 */
import { lengthOf, type Plan, readChord, chordNames, secondsOf, soundsIn, type Family } from "../ui/rules";

/** A sound file. */
export interface Sound {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  /** Each word, with the seconds it is sung from and to. */
  readonly words?: readonly (readonly [word: string, from: number, to: number])[];
}

const RATE = 24_000;
const TABLE = Float32Array.from({ length: 4_096 }, (_, at) => Math.sin((at / 4_096) * 2 * Math.PI));
const sine = (phase: number) => TABLE[(phase * 4_096) & 4_095]!;
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** The same noise every time, so the same plan makes the same file. */
function noise() {
  let seed = 0x2f6e2b1;
  return () => ((seed = (Math.imul(seed, 48_271) >>> 0) % 0x7fffffff) / 0x3fffffff) - 1;
}

/** Add one sound to `out`, from second `at`: `wave` gives its height `t` seconds in. It ends within `lasts`. */
function play(out: Float32Array, at: number, lasts: number, loud: number, wave: (t: number) => number): void {
  const from = Math.round(at * RATE);
  const many = Math.min(Math.round(lasts * RATE), out.length - from);
  const rise = 0.004 * RATE;
  const fall = Math.min(0.03 * RATE, many / 2);
  for (let i = 0; i < many; i += 1) out[from + i]! += loud * Math.min(1, i / rise, (many - i) / fall) * wave(i / RATE);
}
const keys = (out: Float32Array, at: number, lasts: number, note: number, loud: number) => {
  const f = hz(note);
  play(out, at, lasts, loud, (t) => Math.exp(-1.6 * t) * (sine(f * t) + 0.35 * Math.exp(-4 * t) * sine(2 * f * t) + 0.12 * Math.exp(-9 * t) * sine(5 * f * t)));
};
/** One note of a chord, by family of instrument. */
const VOICES: Readonly<Record<Family, typeof keys>> = {
  keys,
  plucked: (out, at, lasts, note, loud) => {
    const f = hz(note);
    play(out, at, lasts, 1.25 * loud, (t) => Math.exp(-3.2 * t) * (sine(f * t) + 0.55 * Math.exp(-5 * t) * sine(2 * f * t) + 0.35 * Math.exp(-8 * t) * sine(3 * f * t)));
  },
  // Two tones a hair apart, which swell against each other.
  bells: (out, at, lasts, note, loud) => {
    const f = hz(note);
    play(out, at, lasts, 0.8 * loud, (t) => Math.exp(-0.45 * t) * (sine(f * t) + 0.6 * sine(1.004 * f * t) + 0.3 * Math.exp(-1.5 * t) * sine(2.76 * f * t) + 0.12 * Math.exp(-5 * t) * sine(5.4 * f * t)));
  },
  held: (out, at, lasts, note, loud) => {
    const f = hz(note);
    play(out, at, lasts, 0.75 * loud, (t) => Math.min(1, t / 0.3, (lasts - t) / 0.2) * (sine(f * t) + 0.3 * sine(2 * f * t) + 0.12 * sine(3 * f * t)));
  },
};
const low = (out: Float32Array, at: number, lasts: number, note: number, loud: number) => {
  const f = hz(note);
  play(out, at, lasts, loud, (t) => Math.exp(-1.2 * t) * (sine(f * t) + 0.4 * sine(2 * f * t) + 0.15 * sine(3 * f * t)));
};

/** Play `plan`, or its section `part` alone. `plain` is for a music model to build on: always piano and a groove, which show the chords and the time best. */
export async function sketch(plan: Plan, part: string | null = null, signal?: AbortSignal, plain = false): Promise<Sound> {
  const out = new Float32Array(Math.round(lengthOf(plan, part) * RATE));
  const hiss = noise();
  const beat = 60 / plan.tempo;
  const bar = beat * plan.beats;
  let start = 0;
  for (const section of plan.sections) {
    if (part !== null && section.id !== part) continue;
    // Other requests get their turn between sections.
    await new Promise((done) => setImmediate(done));
    signal?.throwIfAborted();
    const chords = chordNames(section.chords);
    const { energy } = section;
    const loud = 0.55 + energy * 0.09;
    const { families, drums } = plain ? { families: ["keys"] as const, drums: 2 } : soundsIn(plan, section);
    const [front, behind] = families as readonly Family[];
    /** Bowls and bows sound on. Struck again and again they would blur. */
    const rings = front === "bells" || front === "held";
    for (let n = 0; n < section.bars; n += 1) {
      const at = start + n * bar;
      const chord = chords.length === 0 ? undefined : readChord(chords[n % chords.length]!);
      if (chord !== undefined) {
        // Each tone as near middle C as it goes, so that one chord leads to the next without a jump.
        const tones = chord.shape.map((step) => 55 + ((chord.root + step + 5) % 12)).sort((a, b) => a - b);
        const strikes = rings || energy === 1 ? 1 : energy < 4 || plan.beats === 3 ? 2 : 4;
        const every = bar / strikes;
        for (let s = 0; s < strikes; s += 1) tones.forEach((note, i) => VOICES[front!](out, at + s * every + i * (front === "plucked" ? 0.025 : 0.008), every * (front === "bells" ? 1.8 : 1.05), note, 0.15 * loud));
        if (behind !== undefined) tones.forEach((note) => VOICES[behind](out, at, bar * 1.05, note, 0.06 * loud));
        const bass = 36 + ((chord.bass + 8) % 12) - 8;
        if (drums < 2) energy >= 2 && low(out, at, bar * 0.98, bass, 0.26 * loud);
        else if (energy >= 2) for (let b = 0; b < (energy >= 4 ? plan.beats * 2 : plan.beats); b += energy >= 3 ? 1 : 2) low(out, at + b * (energy >= 4 ? beat / 2 : beat), (energy >= 4 ? 0.48 : energy === 3 ? 0.95 : 1.9) * beat, bass, 0.34 * loud);
        if (energy >= 5 && !rings) for (let e = 0; e < plan.beats * 2; e += 1) keys(out, at + e * (beat / 2), beat * 0.6, tones[e % tones.length]! + 12 + (e % 4 === 3 ? 12 : 0), 0.09 * loud);
      }
      const kick = (on: number, hard: number) => play(out, on, 0.24, hard * loud, (t) => Math.exp(-15 * t) * sine(48 * t + 6 * (1 - Math.exp(-28 * t)) * 0.55));
      if (drums === 1) kick(at, 0.3);
      if (energy < 3 || drums < 2) continue;
      for (let b = 0; b < plan.beats; b += 1) {
        const on = at + b * beat;
        const back = plan.beats === 4 ? b % 2 === 1 : b > 0;
        if (!back) kick(on, 0.62);
        else if (energy >= 4 || plan.beats === 4) play(out, on, 0.2, (energy >= 4 ? 0.26 : 0.13) * loud, (t) => Math.exp(-20 * t) * (hiss() + 0.5 * sine(185 * t)));
        for (const half of energy >= 4 ? [0, 0.5] : [0.5]) {
          let before = 0;
          play(out, on + half * beat, 0.05, 0.1 * loud, (t) => {
            const now = hiss();
            const bright = now - before;
            before = now;
            return Math.exp(-70 * t) * bright;
          });
        }
      }
    }
    start += secondsOf(plan, section);
  }
  return { bytes: wav(out), mediaType: "audio/wav" };
}

/** `samples` as a WAV file of 16 bits, one channel. Loud parts bend instead of breaking. */
function wav(samples: Float32Array): Uint8Array {
  const body = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) body.writeInt16LE(Math.round(Math.tanh(samples[i]!) * 30_000), i * 2);
  return Buffer.concat([wavHead(body.length, RATE, 1), body]);
}
function wavHead(bytes: number, rate: number, channels: number): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + bytes, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(bytes, 40);
  return head;
}
