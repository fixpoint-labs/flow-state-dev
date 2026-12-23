/** The sample: a draft about Apollo 11. Its sources are real, read on the day it was written; its last claim is made up. */
import { apply, type Draft, EMPTY, type Stamp } from "./rules";

const NASA = { title: "Apollo 11 Mission Overview", at: "https://www.nasa.gov/history/apollo-11-mission-overview/" };
const WALL = { source: { title: "Great Wall", at: "https://www.nasa.gov/image-article/great-wall/" }, passage: "Despite myths to the contrary, the wall isn't visible from the moon" };
const stamp = (more: Partial<Stamp> & Pick<Stamp, "kind" | "why">): Stamp => ({ by: "", source: null, passage: "", looked: [], wording: null, ...more });

const TEXT = `Come and see our new Moon room!

Neil Armstrong took his first step up there on July 20, 1969, and the crew brought 47.5 pounds of Moon rock and dust home. Fun fact for the drive over: from the Moon, you can spot the Great Wall of China.

Nine in ten visitors call it their favorite room.`;

const claims: [string, Stamp][] = [
  ["took his first step up there on July 20, 1969", stamp({ kind: "checked", why: "NASA gives the same day.", source: NASA, passage: "one giant leap for mankind” on July 20, 1969" })],
  ["the crew brought 47.5 pounds of Moon rock and dust home", stamp({ kind: "checked", why: "The weight matches.", source: { title: "Apollo 11", at: "https://en.wikipedia.org/wiki/Apollo_11" }, passage: "collecting 21.5 kg (47.5 lb) of lunar material" })],
  ["you can spot the Great Wall of China", stamp({ kind: "disputed", why: "NASA says it can't be seen from there.", ...WALL, wording: "you can't spot the Great Wall of China, whatever you've heard" })],
  ["Nine in ten visitors call it their favorite room", stamp({ kind: "none", why: "No survey of visitors turned up.", looked: ["nasa.gov", "wikipedia.org"] })],
];

const outlined = [
  { do: "add" as const, draft: { id: "sample", text: TEXT, writer: null, reply: null, conversation: "sample", stamper: { model: "", same: false }, at: 0 } },
  { do: "outline" as const, id: "sample", claims: claims.map(([says]) => says) },
].reduce(apply, EMPTY);

export const SAMPLE: Draft = claims.reduce((desk, [says, one], i) => apply(desk, { do: "stamp", id: "sample", claim: `c${i + 1}`, says, stamp: one }), outlined).drafts[0]!;
/** The stamp the suggested wording gets. */
export const AFTER: Stamp = stamp({ kind: "checked", why: "NASA says the same.", ...WALL });
