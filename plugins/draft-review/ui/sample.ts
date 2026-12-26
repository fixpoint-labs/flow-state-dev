/** The sample: a real run of the rules over a made-up memo and a made-up answer. It lives in the page and is never stored. */
import { type Answer, apply, begin, landed, latest, type Review, sending, type Span, textOf } from "./rules";
import { parse } from "./markdown";

const MEMO = `# Moving support to a four-day rota

From March, the support team would work four longer days instead of five. We think it will cut handovers, give people a real rest day, and cost nothing extra.

## Why now

Tickets peak between 10 am and 4 pm, Monday to Thursday. Friday is our quietest day by a wide margin. The current rota staffs every day the same.

## What changes

- Each person works four days of ten hours, with Friday or Monday off.
- Two people cover Friday and Monday, on rotation.
- Phone hours stay the same.
- The trial runs for eight weeks, from 4 March.

| | Now | From March |
| --- | --- | --- |
| Handovers a week | 10 | 8 |
| People on a Friday | 6 | 2 |

## Risks

Ten-hour days are tiring. We will utilise a trial period in order to find out whether quality drops in the last two hours.

We ask you to approve a trial of eight weeks.`;

const ANSWER: Answer = {
  answers: [
    { comment: 1, outcome: "changed", note: "It now says what we expect and what we don't know yet, instead of promising there is no cost." },
    { comment: 2, outcome: "changed", note: "Six weeks here, and in the list under What changes so they agree." },
    { comment: 3, outcome: "needs_info", note: "I don't have ticket counts by day. Send me last quarter's, and I'll put the Friday figure in." },
    { comment: 4, outcome: "changed", note: "Said more plainly." },
  ],
  changes: [
    { action: "replace", paragraph: 2, comments: [1], text: "From March, the support team would work four longer days instead of five. We expect fewer handovers and a real rest day for everyone, and no extra pay; cover for sick days is still to be costed." },
    { action: "replace", paragraph: 8, comments: [], text: "- Phone hours stay the same, 9 am to 6 pm." },
    { action: "replace", paragraph: 9, comments: [2], text: "- The trial runs for six weeks, from 4 March." },
    { action: "replace", paragraph: 12, comments: [4], text: "Ten-hour days are tiring. We will run a trial to see whether quality drops in the last two hours." },
    { action: "replace", paragraph: 13, comments: [2], text: "We ask you to approve a trial of six weeks." },
  ],
};

/** The sample as it stands when version 2 has just come back. */
export function sample(): Review {
  let review = begin({ id: "sample", text: MEMO, by: "Writer", brief: "A one-page memo asking for a trial of a four-day support rota." }, 0);
  const on = (quote: string): Span => {
    const block = latest(review).blocks.find((one) => parse(textOf(one)).plain.includes(quote))!;
    const from = parse(textOf(block)).plain.indexOf(quote);
    return { block: block.id, from, last: block.id, to: from + quote.length };
  };
  const comment = (id: string, quote: string, text: string) => ({ do: "comment" as const, id, version: 1, span: on(quote), text });
  review = apply(
    review,
    [
      comment("s1", "cut handovers, give people a real rest day, and cost nothing extra", "We can't promise this. Say what we expect and what we don't know."),
      comment("s2", "eight weeks", "Make it six. Finance closes the quarter after that."),
      comment("s3", "our quietest day by a wide margin", "By how much? Put the number in."),
      comment("s4", "utilise a trial period in order to find out", "Plainer, please."),
    ],
    0,
  );
  return landed(sending(review, { round: "sample", request: "sample", since: 0 }), "sample", ANSWER, 0);
}
