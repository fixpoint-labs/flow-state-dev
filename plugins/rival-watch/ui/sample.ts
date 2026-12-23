/** The sample: half a year of three invented rivals. It lives in the page and is never stored. */
import type { Change, Edit, Kind, Small, Watch } from "./rules";

const DAY = 86_400_000;
type Told = [days: number, rival: number, kind: Kind, matters: boolean, headline: string, why: string, edits: Edit[], response?: string];
const RIVALS = [
  ["Tallyfern", "https://tallyfern.example/pricing"],
  ["Ostrelle", "https://ostrelle.example/pricing"],
  ["Brindlewick", "https://brindlewick.example/features"],
] as const;
const edit = (before: string[], after: string[], above = "", below = ""): Edit => ({ before, after, above, below, cut: { before: 0, after: 0 } });

const TOLD: Told[] = [
  [0, 0, "plan", true, "Tallyfern dropped its free plan", "Small shops can no longer start there for nothing, and yours still can.", [edit(["Free", "$0 forever", "1 shop, 50 receipts a month"], [], "Simple pricing for small shops", "Pro")], "Write a short email to shops on our free plan: it stays free, and they can bring their receipts over from Tallyfern in one file."],
  [9, 1, "message", true, "Ostrelle now speaks to accountants, not shops", "Their first line changed audience, so shops may feel left behind.", [edit(["Stock counts for busy shops"], ["Stock records your accountant will trust"], "", "See how it works")], "Draft two lines for our home page that speak straight to shop owners."],
  [31, 0, "price", true, "Tallyfern raised Pro from $15 to $19", "Your middle plan is now the cheaper one, by $4 per user.", [edit(["$15 per user, billed monthly"], ["$19 per user, billed monthly"], "Pro", "Every report")], "Add a price comparison to the sales one-pager."],
  [52, 2, "product", true, "Brindlewick added bank feeds", "It closes the gap your sales calls lean on most.", [edit([], ["New: bank feeds from 40 banks"], "What you get", "Receipt scanning")], "Update the bank feeds answer in the sales notes."],
  [84, 0, "price", true, "Tallyfern raised Team from $39 to $49", "Larger shops pay a quarter more there than in spring.", [edit(["$39 per user, billed monthly"], ["$49 per user, billed monthly"], "Team", "Shared books")], "Offer larger shops a fixed price for a year."],
  [97, 1, "plan", true, "Ostrelle cut its trial from 30 days to 14", "Shops get half the time to try it.", [edit(["Try it free for 30 days"], ["Try it free for 14 days"], "Get started", "No card needed")], "Say on the sign-up page that our trial is 30 days."],
  [118, 2, "message", false, "Brindlewick reworded its feature list", "The same features in new words.", [edit(["Scan receipts with your phone"], ["Receipt scanning from any phone"], "What you get", "")]],
  [149, 1, "price", true, "Ostrelle raised its one plan from $25 to $29", "It is now the dearest of the three.", [edit(["$25 a month per shop"], ["$29 a month per shop"], "One plan", "Everything included")], "Note the new price in the comparison sheet."],
  [171, 2, "product", true, "Brindlewick retired its desktop app", "Shops with a poor connection lose their way to work offline.", [edit(["Works offline on Windows and Mac"], ["Works in any browser"], "What you get", "")], "Write a help page on working offline with us."],
];

export function sampleWatch(now = Date.now()): Watch {
  const morning = new Date(now).setHours(8, 0, 0, 0);
  const today = morning > now ? now - 60_000 : morning;
  const changes: Change[] = TOLD.map(([days, who, kind, matters, headline, why, edits, response = ""], i) => {
    const at = today - days * DAY;
    const [rival, url] = RIVALS[who]!;
    return { id: `sample-${i}`, page: `sample-page-${who}`, rival, url, at, since: at - DAY, edits, more: 0, reading: { headline, matters, why, kind, response }, tries: 1, seen: i > 0, handover: null };
  });
  const small: Small[] = [
    { rival: "Ostrelle", at: today, before: "Loved by 8,412 shops", after: "Loved by 8,440 shops", why: "A counter went up a little" },
    { rival: "Tallyfern", at: today, before: "Last updated 1 December", after: "Last updated today", why: "Only a date or time" },
    { rival: "Brindlewick", at: today - DAY, before: "", after: "3 lines moved", why: "Only changed places" },
    { rival: "Brindlewick", at: today - 3 * DAY, before: "“We sleep better”, says Ada", after: "", why: "Keeps coming and going" },
  ];
  return {
    pages: RIVALS.map(([rival, url], i) => ({ id: `sample-page-${i}`, rival, url, added: today - 180 * DAY, words: 340, readAt: today, triedAt: today, tries: 0, trouble: null, facts: [] })),
    changes,
    small,
    about: "",
    timeZone: "UTC",
    paused: false,
    checking: 0,
    version: 1,
  };
}

export const SAMPLE_DRAFT = `Subject: Your free plan is staying free

Hi there,

Tallyfern has just ended its free plan. Ours isn't going anywhere: one shop, every receipt, no charge.

If you have friends who now need a new home for their receipts, they can bring them over in one file. It takes about five minutes.

Thank you for keeping your shop with us.`;
