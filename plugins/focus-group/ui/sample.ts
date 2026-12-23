/** The sample: an invoicing app's customers, three months of feedback, and a release to check. It lives in the page and is never stored. */
import { apply, type Desk, EMPTY, type Finding, type Heard, heldTo, readRelease, toTell } from "./rules";

const DAY = 86_400_000;
const NOTES = "Export any list to CSV. Send up to 100 invoices in one go. Dark mode. Card payments in instalments are planned for spring.";
const FEEDBACK: readonly [who: string, daysAgo: number, want: string, quote: string][] = [
  ["Dana Reyes, Corner Bakery", 96, "Export invoices to a file", "My accountant wants everything in a spreadsheet and I'm still copying it over by hand."],
  ["Tom Okafor", 71, "Export invoices to a file", "Is there any way to get my invoices out as CSV? I can't be the only one."],
  ["Priya Nair, Nair Studio", 40, "Export invoices to a file", "We need an export before our year end or we'll have to move."],
  ["Sam Whitlock", 84, "Work without a connection", "Half my sites have no signal, so I write invoices on paper and type them in at night."],
  ["Ines Duarte", 33, "Work without a connection", "Offline mode would save me an hour a day."],
  ["Tom Okafor", 58, "Send many invoices at once", "Forty invoices on the last Friday of the month, one at a time."],
  ["Lena Fischer, Fischer & Co", 21, "Send many invoices at once", "Please let me select them all and press send."],
  ["Priya Nair, Nair Studio", 47, "See the card fee before sending", "I only find out what the card fee was after the money has arrived."],
  ["Marcus Bell", 18, "Let customers pay in instalments", "Two clients asked me if they can split the payment this week alone."],
];

const day = (now: number, ago: number) => new Date(now - ago * DAY).toISOString().slice(0, 10);

/** The record before the release. */
export function sampleDesk(now: number): Desk {
  let n = 0;
  const heard: Heard[] = FEEDBACK.map(([who, ago, want, quote]) => ({ who, date: day(now, ago), want, quote, same: null }));
  let desk = apply(EMPTY, { do: "add", batch: "sample", heard }, () => `s${(n += 1)}`);
  for (const [id, name, ago] of [["r1", "Fresh colours", 62], ["r2", "Faster start", 29]] as const) desk = apply(desk, { do: "check", release: { id, name, date: day(now, ago), draft: false, findings: [], missing: heldTo(desk, day(now, ago)).map((one) => one.id) } });
  return desk;
}
export const SAMPLE_NOTES = NOTES;
/** The record once today's notes were checked, as a model would answer. */
export function sampleChecked(desk: Desk, now: number): Desk {
  const date = day(now, 0);
  const requests = heldTo(desk, date);
  const says: Readonly<Record<string, [Finding["says"], string]>> = {
    "Export invoices to a file": ["answered", "Export any list to CSV"],
    "Send many invoices at once": ["answered", "Send up to 100 invoices in one go"],
    "Let customers pay in instalments": ["mentioned", "Card payments in instalments are planned for spring"],
  };
  const claims = requests.flatMap((one) => (says[one.want] === undefined ? [] : [{ request: one.id, says: says[one.want]![0], proof: says[one.want]![1] }]));
  return apply(desk, { do: "check", release: { id: "r3", name: "Today’s release", date, draft: false, ...readRelease(claims, NOTES, requests) } });
}
/** The replies a model would draft. They name what the customer said and what shipped. */
export function sampleReplies(desk: Desk): { voices: string[]; text: string }[] {
  return toTell(desk).map(({ who, about }) => ({
    voices: about.map((one) => one.voice.id),
    text: [
      `Hi ${who.split(" ")[0]},`,
      `You told us: “${about[0]!.voice.quote}”`,
      about.map(({ request }) => (request.want.startsWith("Export") ? "You can now export any list to CSV." : "You can now send up to 100 invoices in one go.")).join(" "),
      "Thank you for telling us.",
    ].join("\n\n"),
  }));
}
