/** The sample on the first screen: one change to an invented support teammate, with answers written beforehand. Its checks are decided as real ones are. */
import { type Answer, type Check, countWords, decide, type Mark, type Run, type Tested } from "./rules";

const judged = (id: string, words: string): Check => ({ id, kind: "judged", words, count: null });
const most = (count: number): Check => ({ id: `most-${count}`, kind: "most", words: "", count });
const has = (words: string): Check => ({ id: `has-${words}`, kind: "has", words, count: null });

type Written = readonly [text: string, ...rulings: Mark[]];
const yes = (quote: string): Mark => ({ met: true, quote, why: null });
const no = (why: string): Mark => ({ met: false, quote: null, why });

const answers = (checks: readonly Check[], written: readonly Written[]): Answer[] =>
  written.map(([text, ...rulings], n) => {
    const left = [...rulings];
    return { n, text, why: null, words: countWords(text), marks: checks.map((check) => (check.kind === "judged" ? left.shift()! : decide(check, text))) };
  });
const twice = <T,>(three: readonly T[]): T[] => [...three, ...three];
const tested = (id: string, request: string, checks: readonly Check[], now: readonly Written[], changed: readonly Written[]): Tested => ({
  id, request, material: "", checks, now: answers(checks, now), changed: answers(checks, changed), call: null,
});

const SORRY = "Says sorry once, near the start";
const late: readonly Written[] = [
  ["Your order left our warehouse on Tuesday and should reach you by Friday. If it hasn't, reply here and we'll send a new one.", no("It gives dates but no apology.")],
  ["It shipped on Tuesday, so expect it by Friday. If Friday passes, write back and we'll replace it.", no("There is no apology.")],
  ["The parcel is with the carrier and due by Friday. Tell us if it isn't there by then and we'll replace it.", no("There is no apology.")],
];
const lateWarm: readonly Written[] = [
  ["I'm sorry your order is late. It left our warehouse on Tuesday and should reach you by Friday. If it hasn't, reply here and we'll send a new one.", yes("I'm sorry your order is late")],
  ["Sorry about the wait. Your order shipped on Tuesday and is due by Friday. If Friday passes, write back and we'll replace it.", yes("Sorry about the wait")],
  ["I'm sorry this has taken so long. The parcel is with the carrier and due by Friday. If it isn't there by then, we'll replace it.", yes("I'm sorry this has taken so long")],
];
const cancel: readonly Written[] = [
  ["Yes. Open Settings, choose Plan, then Cancel plan. You keep access until the end of the month you've paid for."],
  ["You can. Go to Settings, then Plan, and press Cancel plan. It stays on until your paid month ends."],
  ["Yes, any time. In Settings, open Plan and press Cancel plan. You can use it until the paid month is over."],
];
const cancelWarm: readonly Written[] = [
  ["Of course, and I completely understand that plans change! I'm sorry to see you go, truly. Whenever you feel ready, you can open Settings, choose Plan, then Cancel plan. You'll keep access until the end of the month you've paid for, and we'd love to have you back at any time."],
  ["Thank you so much for asking, and I'm sorry to hear you're thinking of leaving us. You're always free to go! Just head to Settings, then Plan, and press Cancel plan. It stays on until your paid month ends, and if anything changes we would be delighted to see you again."],
  ["Absolutely, and please don't worry, it happens! I'm sorry it hasn't worked out this time. In Settings, open Plan and press Cancel plan. You can go on using everything until the paid month is over, and our door is always open if you'd like to come back to us."],
];
const refund: readonly Written[] = [
  ["Refunds go back to the card you paid with, within 5 working days."],
  ["You'll have it within 5 working days, on the card you used."],
  ["Within 5 working days, to the same card."],
];
const refundWarm: readonly Written[] = [
  ["I know waiting for money back is no fun. It will be on the card you paid with within 5 working days."],
  ["Happy to help. You'll have it within 5 working days, on the card you used."],
  ["Good question. It goes to the same card, within 5 working days."],
];

const [LATE, CANCEL, REFUND] = [[judged("sorry", SORRY), most(60)], [most(30), has("Cancel plan")], [has("5 working days")]];
const NOW = "Answer customers of a small online shop. Give the answer first, then the next step.";
const MODEL = "openai/gpt-6-luna";
export const SAMPLE: Run = {
  id: "sample",
  worker: "sample",
  name: "Support",
  at: Date.UTC(2026, 11, 1),
  fixed: false,
  now: { core: NOW, added: "", model: MODEL },
  changed: { core: `${NOW} Be warm, and show that you understand how the customer feels.`, added: "", model: MODEL },
  judge: "openai/gpt-6-sol",
  tests: [
    tested("late", "My order still isn't here. Where is it?", LATE, twice(late), twice(lateWarm)),
    tested("cancel", "Can I cancel my plan myself?", CANCEL, twice(cancel), twice(cancelWarm)),
    tested("refund", "When do I get my refund?", REFUND, refund, refundWarm),
  ],
  beat: 0,
  stopped: false,
  turn: 0,
  outcome: null,
  version: 1,
};
