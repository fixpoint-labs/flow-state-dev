/** Draft Review's promise, on its rules alone: nothing changes unseen, and code, not the model, says which comment a change belongs to. */
import { describe, expect, it } from "vitest";
import { cut, parse } from "../../../plugins/draft-review/ui/markdown";
import { draw } from "../../../plugins/draft-review/ui/redline";
import { type Answer, apply, begin, type Change, changesOf, documentOf, faultsOf, isUnasked, landed, latest, openOf, placeOf, Refused, type Review, sending, type Span, textOf } from "../../../plugins/draft-review/ui/rules";
import { sample } from "../../../plugins/draft-review/ui/sample";

const DOC = `# Launch plan

We ship on **Friday**. The price is $20 a month, e.g. for teams. Nobody has signed off yet.

- First [item](https://x.y/z) here. Second sentence.
- Item two
  - Nested \`code\` item

> A quote
> over two lines.

| Name | Cost |
| --- | ---: |
| A \\| b | 1 |
| **C** | 2 |

\`\`\`ts
const a = 1;

const b = 2;
\`\`\`

1. One
2. Two

---

Last para_with_under and *it*. See https://a.b/c.`;

const spanOf = (review: Review, quote: string): Span => {
  const block = latest(review).blocks.find((one) => parse(textOf(one)).plain.includes(quote))!;
  const from = parse(textOf(block)).plain.indexOf(quote);
  return { block: block.id, from, last: block.id, to: from + quote.length };
};
/** `DOC` with a comment on each quote (null: on all of it), sent, and answered. */
function round(quotes: readonly (string | null)[], answer: Answer): Review {
  let review = begin({ id: "r", text: DOC }, 1);
  review = apply(review, quotes.map((quote, at) => ({ do: "comment" as const, id: `c${at + 1}`, version: 1, span: quote === null ? null : spanOf(review, quote), text: "Fix it" })), 2);
  review = sending(review, { round: "one", request: "q", since: 3 });
  return landed(review, "one", answer, 4);
}
const answered = (...outcomes: ("changed" | "unchanged" | "needs_info")[]) => outcomes.map((outcome, at) => ({ comment: at + 1, outcome, note: "Done." }));
const P2 = "We ship on **Friday**. The price is $20 a month, e.g. for teams. Nobody has signed off yet.";
const by = (review: Review, words: string): Change => changesOf(latest(review)).find((one) => one.after.includes(words))!;

describe("reading a document", () => {
  it("cuts any text into paragraphs that join back to the same bytes", () => {
    for (const text of [DOC, `\n\n${DOC}\n`, "a", "```\nnever closed", "a\n\n\n\nb\n", "| a |\n| - |\ntext"]) expect(cut(text).map((one) => one.text + one.gap).join("")).toBe(text);
  });
  it("knows which character of the source each shown character is", () => {
    for (const { text } of cut(DOC)) {
      const { plain, from } = parse(text);
      [...plain].forEach((letter, at) => expect(text[from[at]!]).toBe(letter));
    }
  });
});

describe("a new version", () => {
  it("leaves every paragraph the answer doesn't name exactly as it was", () => {
    const review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25"), comments: [1] }] });
    expect(documentOf(latest(review).blocks)).toBe(DOC.replace("$20", "$25"));
    expect(changesOf(latest(review))).toHaveLength(1);
  });

  it("ties a change to the comment whose words it changed, and shows a wider claim as a claim", () => {
    const review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25").replace("Friday", "Monday"), comments: [1] }] });
    expect(by(review, "$25")).toMatchObject({ on: ["c1"], says: [] });
    // Named for the price comment, but on other words: never hidden inside that comment.
    expect(by(review, "Monday")).toMatchObject({ on: [], says: ["c1"] });
  });

  it("marks a change nobody asked for, also on the words of a comment that was only answered", () => {
    const review = round(["$20 a month"], {
      answers: answered("needs_info"),
      changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25"), comments: [] }, { action: "replace", paragraph: 4, text: "- Item 2", comments: [] }],
    });
    expect(changesOf(latest(review)).every(isUnasked)).toBe(true);
    expect(openOf(review).unasked).toBe(2);
  });

  it("puts back the exact words when a change is undone, one change or all of them", () => {
    const review = round(["$20 a month", null], {
      answers: answered("changed", "changed"),
      changes: [
        { action: "insert_after", paragraph: 0, text: "New\n\nparagraphs", comments: [2] },
        { action: "replace", paragraph: 2, text: P2.replace("$20", "$25").replace("Friday", "Monday"), comments: [1] },
        { action: "remove", paragraph: 5, text: "", comments: [2] },
        { action: "replace", paragraph: 7, text: "| Name |\n| --- |\n| A |", comments: [2] },
        { action: "replace", paragraph: 9, text: "1. One\n2. One and a half", comments: [2] },
      ],
    });
    const undo = (of: Review, changes: readonly Change[]) => apply(of, changes.map((one) => ({ do: "undo" as const, change: one.id, on: true })), 5);
    const one = documentOf(latest(undo(review, [by(review, "Monday")])).blocks);
    expect(one).toContain("**Friday**");
    expect(one).toContain("$25");
    expect(documentOf(latest(undo(review, changesOf(latest(review)))).blocks)).toBe(DOC);
  });

  it("keeps a list item's mark when the answer left it out", () => {
    const review = round([null], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 4, text: "Item 2", comments: [1] }] });
    expect(documentOf(latest(review).blocks)).toContain("\n- Item 2\n");
  });

  it("shows a comment without an answer as one, and drops an answer nobody waits for", () => {
    const review = round(["$20 a month", "Friday"], { answers: answered("unchanged"), changes: [] });
    expect(review.comments.map((one) => one.outcome)).toEqual(["unchanged", "missing"]);
    expect(landed(review, "one", { answers: [], changes: [] }, 9)).toBe(review);
  });

  it("finds a comment's place again when its words changed", () => {
    const review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20 a month", "$25"), comments: [1] }] });
    const { span } = placeOf(review, review.comments[0]!)!;
    expect(parse(textOf(latest(review).blocks.find((one) => one.id === span.block)!)).plain.slice(span.from, span.to)).toContain("$25");
  });
});

describe("what the reviser may answer", () => {
  const sent = () => sending(apply(begin({ id: "r", text: DOC }, 1), [{ do: "comment", id: "c1", version: 1, span: null, text: "Shorter" }], 2), { round: "one", request: "", since: 3 });
  it("names a paragraph that isn't there, one changed twice, and a comment left out", () => {
    const change = (paragraph: number) => ({ action: "replace" as const, paragraph, text: "x", comments: [] });
    expect(faultsOf(sent(), { answers: [], changes: [change(99), change(2), change(2)] })).toEqual([expect.stringContaining("no paragraph 99"), expect.stringContaining("Paragraph 2 is changed more than once"), "Comment 1 has no answer."]);
  });
});

describe("the user's say", () => {
  it("locks an approved version, and starts another round as a new one", () => {
    let review = apply(begin({ id: "r", text: DOC }, 1), [{ do: "approve", version: 1 }], 2);
    expect(() => apply(review, [{ do: "comment", id: "c", version: 1, span: null, text: "Late" }], 3)).toThrow(Refused);
    review = apply(review, [{ do: "again" }], 3);
    expect(latest(review).n).toBe(2);
    expect(review.approved?.n).toBe(1);
    expect(documentOf(review.versions[0]!.blocks)).toBe(DOC);
  });
  it("counts the user's own edit as neither asked for nor unasked", () => {
    const review = apply(begin({ id: "r", text: DOC }, 1), [{ do: "rewrite", version: 1, block: "p2", text: P2.replace("$20", "$30") }], 2);
    expect(changesOf(latest(review))).toMatchObject([{ yours: true }]);
    expect(openOf(review).unasked).toBe(0);
  });
  it("refuses a comment on a version that isn't the newest", () => {
    const review = round([null], { answers: answered("unchanged"), changes: [] });
    expect(() => apply(review, [{ do: "comment", id: "x", version: 1, span: null, text: "Old" }], 9)).toThrow("newer version");
  });
});

it("draws a small change word by word", () => {
  const review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25"), comments: [1] }] });
  const { pieces } = draw(latest(review).blocks[1]!);
  expect(pieces.filter((one) => one.tone !== "same").map((one) => [one.tone, one.text])).toEqual([["gone", "20"], ["new", "25"]]);
});

it("has a sample with every kind of answer in it", () => {
  const review = sample();
  expect(new Set(review.comments.map((one) => one.outcome))).toEqual(new Set(["changed", "needs_info"]));
  expect(openOf(review)).toEqual({ drafts: 0, answers: 4, unasked: 1 });
  expect(changesOf(latest(review)).some((one) => one.says.length > 0)).toBe(true);
});
