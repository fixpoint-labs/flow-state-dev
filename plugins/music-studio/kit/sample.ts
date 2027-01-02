/** A song to look around in. Its sound is a sketch, made when it is opened. */
import type { Plan } from "../ui/rules";

export const SAMPLE_TITLE = "Last Ferry Home";
export const SAMPLE_BRIEF = "A warm folk song about catching the last boat home at the end of summer.";
export const SAMPLE: Plan = {
  style: "warm indie folk, fingerpicked acoustic guitar, upright bass, brushed drums, close and unhurried",
  avoid: "synthesizers, heavy reverb",
  vocals: "soft low female voice, close to the microphone",
  tempo: 96,
  beats: 4,
  key: "G major",
  sections: [
    { id: "s1", name: "Intro", bars: 4, chords: "G Cadd9 G D", feel: "guitar alone, a few harmonics", energy: 1, lyrics: "" },
    { id: "s2", name: "Verse 1", bars: 8, chords: "G Cadd9 G D Em Cadd9 G D", feel: "voice and guitar, bass joins halfway", energy: 2, lyrics: "Salt on the railing, tar on the pier\nYou said the last one leaves from here\nI've got a ticket folded in two\nAnd half a summer to give back to you" },
    { id: "s3", name: "Chorus", bars: 8, chords: "C G D Em C G D D", feel: "brushed drums and a second voice come in", energy: 4, lyrics: "So hold the light for the last ferry home\nThe water's wide but I know the way\nHold the light, I won't cross it alone\nWe'll be on the other side by day" },
    { id: "s4", name: "Verse 2", bars: 8, chords: "G Cadd9 G D Em Cadd9 G D", feel: "drums stay, soft", energy: 3, lyrics: "Lamps on the harbor, rope in your hands\nNobody waves but the night understands\nEngines are humming a tune that we knew\nLow on the water and carrying through" },
    { id: "s5", name: "Chorus", bars: 8, chords: "C G D Em C G D D", feel: "everything, wide harmonies", energy: 5, lyrics: "So hold the light for the last ferry home\nThe water's wide but I know the way\nHold the light, I won't cross it alone\nWe'll be on the other side by day" },
    { id: "s6", name: "Outro", bars: 4, chords: "G Cadd9 G G", feel: "back to guitar alone, slows at the end", energy: 1, lyrics: "" },
  ],
};
