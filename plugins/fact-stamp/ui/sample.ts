/** The sample: a follow-up email checked against call notes. The company, the call and the notes are made up. */
import { apply, type Draft, EMPTY, type Stamp } from "./rules";

export const NOTES = "Call notes, March 12";
const stamp = (more: Partial<Stamp> & Pick<Stamp, "kind" | "why">): Stamp => ({ by: "", source: more.kind === "none" ? null : { title: NOTES, at: "" }, passage: "", looked: [], wording: null, ...more });
const NOTICE = "Notice period is 30 days, Dana and Sam both agreed.";

const TEXT = `Hi Dana,

Thanks for your time today. To confirm what we agreed: the pilot starts on April 6 with 40 seats, at $18 per seat per month. Either side can end it with 60 days' notice.

Teams like yours usually cut onboarding time by a third.`;

const claims: [string, Stamp][] = [
  ["the pilot starts on April 6 with 40 seats", stamp({ kind: "checked", why: "The notes give the same date and number.", passage: "Pilot: 40 seats, starting April 6." })],
  ["$18 per seat per month", stamp({ kind: "checked", why: "The price is the same.", passage: "Price settled at $18 per seat, billed monthly." })],
  ["Either side can end it with 60 days' notice", stamp({ kind: "disputed", why: "They agreed on 30 days.", passage: NOTICE, wording: "Either side can end it with 30 days' notice" })],
  ["Teams like yours usually cut onboarding time by a third", stamp({ kind: "none", why: "The notes don't mention onboarding time.", looked: [NOTES] })],
];

const outlined = [
  { do: "add" as const, draft: { id: "sample", text: TEXT, against: { name: NOTES, text: "Kept out of the sample." }, writer: null, reply: null, conversation: "sample", stamper: { model: "", same: false }, at: 0 } },
  { do: "outline" as const, id: "sample", claims: claims.map(([says]) => says) },
].reduce(apply, EMPTY);

export const SAMPLE: Draft = claims.reduce((desk, [says, one], i) => apply(desk, { do: "stamp", id: "sample", claim: `c${i + 1}`, says, stamp: one }), outlined).drafts[0]!;
/** The stamp the suggested wording gets. */
export const AFTER: Stamp = stamp({ kind: "checked", why: "The notes say the same.", passage: NOTICE });
/** The stamp words of your own get: the sample can't look anything up. */
export const OWN_WORDS: Stamp = stamp({ kind: "none", why: "This is a sample, so your own words aren't looked up here." });
