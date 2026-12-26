/** The instrument: turns notes and chords into sound with the browser's own synthesizer. No recordings. */
import { semitones, type Chord, type Note } from "./score";

/** D above middle C: home. */
const HOME = 293.66;
const pitch = (semis: number) => HOME * 2 ** (semis / 12);

/** One instrument on one audio context. Works on an offline context too, so its loudness can be measured. */
export interface Instrument {
  /** `at` is on the context's clock. Returns what silences the note. */
  note(note: Note, at: number): () => void;
  chord(chord: Chord, at: number): void;
  /** Work is stuck: the ground leaves and the rest dims. */
  stuck(is: boolean, at: number): void;
  /** The ground and the air under the tunes, or silence there. */
  music(is: boolean, at: number): void;
  /** 0 to 1, as the slider has it. */
  level(volume: number, at: number, seconds?: number): void;
}

/** Noise from a fixed seed, `shape` times it. */
function noise(ctx: BaseAudioContext, seconds: number, channels: number, soften: number, shape: (at: number) => number): AudioBuffer {
  const length = Math.floor(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(channels, length, ctx.sampleRate);
  let seed = 20_260_101;
  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    let held = 0;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      held += (seed / 2 ** 31 - 1 - held) * soften;
      data[i] = held * shape(i / length);
    }
  }
  return buffer;
}

/** The three ways a tune can sound: overtones as [times the pitch, loudness, seconds to fade], and how softly it starts. */
const TONES: readonly { wave: OscillatorType; start: number; parts: readonly (readonly [number, number, number])[] }[] = [
  { wave: "sine", start: 0.012, parts: [[1, 1, 2.6], [2, 0.2, 1.3], [3, 0.05, 0.5]] },
  { wave: "sine", start: 0.006, parts: [[1, 1, 1.5], [4, 0.14, 0.14], [2, 0.12, 0.7]] },
  { wave: "triangle", start: 0.045, parts: [[1, 0.85, 2.1], [0.5, 0.18, 1.6]] },
];

export function createInstrument(ctx: BaseAudioContext): Instrument {
  const gain = (value: number, to: AudioNode) => {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  };
  const out = gain(0, ctx.destination);
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -12;
  limit.knee.value = 8;
  limit.ratio.value = 12;
  limit.attack.value = 0.004;
  limit.release.value = 0.3;
  limit.connect(out);

  // A large soft space, so notes end in it and not in silence.
  const space = ctx.createConvolver();
  space.buffer = noise(ctx, 3.2, 2, 0.35, (at) => (1 - at) ** 3);
  space.connect(gain(0.9, limit));

  const tunes = gain(0.17, limit);
  tunes.connect(gain(0.85, space));

  // The ground, silent until there is music: the low notes, and above them the chord through a filter that closes when work is stuck.
  const ground = gain(0, limit);
  const echo = gain(0, space);
  const low = gain(1, ground);
  const highs = gain(1, ground);
  highs.connect(echo);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 900;
  filter.Q.value = 0.3;
  filter.connect(highs);

  // A breath of air, like water some way off.
  const air = gain(1, ground);
  const breath = gain(0.012, air);
  const water = ctx.createBufferSource();
  water.buffer = noise(ctx, 7, 2, 0.06, () => 1);
  water.loop = true;
  water.connect(breath);
  water.start();
  const swell = ctx.createOscillator();
  swell.frequency.value = 0.07;
  const depth = ctx.createGain();
  depth.gain.value = 0.006;
  swell.connect(depth).connect(breath.gain);
  swell.start();

  const tone = (wave: OscillatorType, frequency: number, at: number, end: number, to: AudioNode, detune = 0) => {
    const source = ctx.createOscillator();
    source.type = wave;
    source.frequency.value = frequency;
    source.detune.value = detune;
    source.connect(to);
    source.start(at);
    source.stop(end);
    source.onended = () => to.disconnect();
  };

  return {
    note(note, at) {
      const sound = note.kind === "chime" ? TONES[0]! : TONES[note.tune % TONES.length]!;
      const side = ctx.createStereoPanner();
      side.pan.value = ((note.tune % 5) / 4 - 0.5) * 0.9;
      side.connect(tunes);
      const frequency = pitch(semitones(note.step));
      const long = note.kind === "landing" ? 1.5 : 1;
      for (const [times, loud, fade] of sound.parts) {
        const shape = gain(0, side);
        shape.gain.setValueAtTime(0, at);
        shape.gain.linearRampToValueAtTime(loud * note.loud, at + sound.start);
        shape.gain.setTargetAtTime(0, at + sound.start, (fade * long) / 5);
        tone(sound.wave, frequency * times, at, at + sound.start + fade * long * 1.6, shape);
      }
      return () => side.disconnect();
    },
    chord(chord, at) {
      const swellOf = (loud: number, to: AudioNode) => {
        const shape = gain(0, to);
        shape.gain.setValueAtTime(0, at);
        shape.gain.linearRampToValueAtTime(loud, at + 7);
        shape.gain.setValueAtTime(loud, at + chord.lasts);
        shape.gain.linearRampToValueAtTime(0, at + chord.lasts + 9);
        return shape;
      };
      const end = at + chord.lasts + 9.1;
      for (const semis of chord.low) {
        tone("sine", pitch(semis), at, end, swellOf(0.04, low));
        // Small speakers can't play the low note itself, so its octaves carry it.
        tone("sine", pitch(semis + 12), at, end, swellOf(0.022, low), 3);
        tone("sine", pitch(semis + 24), at, end, swellOf(0.012, low), -4);
      }
      for (const semis of chord.high) {
        tone("triangle", pitch(semis), at, end, swellOf(0.011, filter), -5);
        tone("triangle", pitch(semis), at, end, swellOf(0.011, filter), 6);
      }
    },
    stuck(is, at) {
      low.gain.setTargetAtTime(is ? 0 : 1, at, is ? 0.5 : 1);
      highs.gain.setTargetAtTime(is ? 0.4 : 1, at, is ? 0.5 : 1);
      filter.frequency.setTargetAtTime(is ? 280 : 900, at, is ? 0.5 : 1);
      air.gain.setTargetAtTime(is ? 0 : 1, at, is ? 0.5 : 1);
    },
    music(is, at) {
      ground.gain.setTargetAtTime(is ? 1 : 0, at, 0.5);
      echo.gain.setTargetAtTime(is ? 0.5 : 0, at, 0.5);
    },
    // Squared, so the slider's steps sound even.
    level: (volume, at, seconds = 0.15) => void out.gain.setTargetAtTime(volume ** 2, at, seconds / 3),
  };
}
