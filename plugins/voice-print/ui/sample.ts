/** The sample: six invented drafts by one invented person, and what each taught. Only the page has it; its edits are counted like real ones. */
import { compare, wordsOf } from "./edits";
import type { Draft, Rule } from "./rules";

const TEXTS: readonly (readonly [title: string, original: string, final: string])[] = [
  [
    "The launch moves to Thursday",
    "Hi everyone! We have decided to move the launch to Thursday. The team found two really bad bugs in checkout, and the team is working super hard on both. About forty customers will notice! Checkout will be down for one hour on Wednesday night, and it is very important that nobody deploys! Refunds are really going out today. Please do not hesitate to reach out with any questions. Best regards, Writer",
    "The launch moves to Thursday. We found 2 bad bugs in checkout, and we are working on both. 40 customers will notice. Checkout will be down for 1 hour on Wednesday night, and nobody deploys. Refunds are going out today. Reply with any questions.",
  ],
  [
    "Prices change on March 1",
    "Prices change on March 1. Your plan goes from ten to twelve dollars a month. This is really our second change in four years. You really do not need to do anything, and the team will keep your current price for thirty days. If you pay for five seats or more, the team will write to you first. Reply with any questions.",
    "Prices change on March 1. Your plan goes from $10 to $12 a month. This is our second change in 4 years. You do not need to do anything, and we will keep your current price for 30 days. If you pay for 5 seats or more, we will write to you first. Reply with any questions.",
  ],
  [
    "Export works again",
    "Export works again as of this morning. We found a very slow query behind it and replaced it. Files that took 5 minutes now just take 10 seconds. If yours really still fails, please do not hesitate to send us its name. We are super grateful for your patience.",
    "Export works again as of this morning. We found a slow query behind it and replaced it. Files that took 5 minutes now take 10 seconds. If yours still fails, send us its name.",
  ],
  [
    "Tuesday’s call moves to Wednesday",
    "Tuesday’s call moves to Wednesday at 3. We want the pricing numbers first, and they land on Tuesday night. The agenda stays as it is. Everyone should bring 1 question. We hope that this is okay. Looking forward to it.",
    "Tuesday’s call moves to Wednesday at 3. We want the pricing numbers first, and they land on Tuesday night. The agenda stays as it is. Bring 1 question.",
  ],
  [
    "We are hiring a designer",
    "We are hiring a designer. They will own checkout and the first 5 minutes after sign-up. We care about finished work more than years. Send us 2 things you made and what you would change about them now. We would love to read every one.",
    "We are hiring a designer. They will own checkout and the first 5 minutes after sign-up. We care about finished work more than years. Send us 2 things you made and what you would change about them now. We read every one.",
  ],
  [
    "Checkout is fixed",
    "Checkout is fixed and live. 38 of 40 customers have paid again since Thursday. Export runs in 10 seconds, down from 5 minutes. On Monday we start on search. Reply with anything you want in it.",
    "Checkout is fixed and live. 38 of 40 customers have paid again since Thursday. Export runs in 10 seconds, down from 5 minutes. On Monday we start on search. Reply with anything you want in it.",
  ],
];

/** What each draft taught: the rule, and the edits of that draft that show it. */
const TAUGHT: readonly (readonly [text: string, draft: number, edits: readonly number[]])[] = [
  ["Open with the news. No greeting.", 0, [0, 1]],
  ["No exclamation marks.", 0, [5, 8]],
  ["No sign-off.", 0, [11]],
  ["Write numbers as figures.", 1, [0, 2, 5, 6]],
  ["Say “we”, not “the team”.", 1, [4, 7]],
  ["Cut “very”, “just” and “really”.", 2, [0, 1, 2]],
  ["End on what to do next.", 3, [1, 2]],
  ["Say what we do, not what we would love to do.", 4, [0]],
];

const DRAFTS: readonly Draft[] = TEXTS.map(([title, original, final], at) => {
  const { edits } = compare(original, final);
  return {
    id: `sample-${at}`, title, ask: "", by: "Writer", turn: null, state: "done", problem: null,
    rules: TAUGHT.filter(([, draft]) => draft < at).length,
    original, final, words: wordsOf(original), marks: edits.map(({ at: spot, size }) => ({ at: spot, size })), learning: edits.length === 0 ? "no" : "read", readingSince: 0,
  };
});
const RULES: readonly Rule[] = TAUGHT.map(([text, draft, numbers], at) => {
  const { id, title, original, final } = DRAFTS[draft]!;
  const { edits } = compare(original, final);
  return { id: `sample-rule-${at}`, text, learned: null, proofs: numbers.map((edit) => ({ draft: id, title, edit, before: edits[edit]!.before, after: edits[edit]!.after })) };
});
export const SAMPLE = { drafts: DRAFTS, rules: RULES } as const;
