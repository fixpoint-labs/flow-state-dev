/** Draft Review's promise, on its rules alone: nothing changes unseen, and code, not the model, says which comment a change belongs to. */
import { describe, expect, it } from "vitest";
import { cut, parse } from "../../../plugins/draft-review/ui/markdown";
import { draw, sourceOf } from "../../../plugins/draft-review/ui/redline";
import { type Answer, apply, begin, type Change, changesOf, documentOf, faultsOf, isUnasked, landed, latest, isOpen, openOf, placeOf, Refused, refit, type Review, sending, type Span, textOf } from "../../../plugins/draft-review/ui/rules";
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
    const undo = (of: Review, changes: readonly Change[]) => apply(of, [{ do: "undo", changes: changes.map((one) => one.id), on: true }], 5);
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

/** `text` with one paragraph replaced, for no comment, and the version that makes. */
function rewritten(text: string, to: string, paragraph = 1): Review {
  const review = sending(apply(begin({ id: "r", text }, 1), [{ do: "comment", id: "c1", version: 1, span: null, text: "Look" }], 2), { round: "one", request: "", since: 3 });
  return landed(review, "one", { answers: answered("unchanged"), changes: [{ action: "replace", paragraph, text: to, comments: [] }] }, 4);
}
/** What a reader sees marked, in the words or under them. */
const seen = (review: Review) => latest(review).blocks.flatMap((block) => {
  const { pieces, hidden, old } = draw(block);
  return [...pieces.filter((one) => one.tone !== "same").map((one) => one.change), ...hidden.map((one) => one.id), ...(old === undefined ? [] : [old.change])];
});
describe("nothing changes unseen", () => {
  it.each([
    ["a heading's level", "## Plan", "### Plan"],
    ["a list's number", "1. First", "2. First"],
    ["where a link goes", "See [it](https://a.b).", "See [it](https://a.c)."],
    ["a table's alignment", "| a |\n| --- |\n| b |", "| a |\n| ---: |\n| b |"],
    ["a line", "Before", "---"],
  ])("shows a change of %s", (_what, before, after) => {
    const review = rewritten(before, after);
    const [change] = changesOf(latest(review));
    expect(documentOf(latest(review).blocks)).toBe(after);
    expect(seen(review)).toContain(change!.id);
    expect(sourceOf(change!)).not.toEqual({ gone: "", put: "" });
  });
  it("keeps the old spacing when nobody asked for another, and gives back the exact text on undo", () => {
    expect(documentOf(latest(rewritten("Alpha.  Beta.", "Alpha. Beta.")).blocks)).toBe("Alpha.  Beta.");
    for (const [before, after] of [["Alpha. Beta.", "Beta."], ["Beta.", "Alpha. Beta."], ["A. B. C.", "A. C."], ["- a\n  - b. c.", "- a\n  - c."]] as const) {
      const review = rewritten(before, after, before.startsWith("-") ? 2 : 1);
      const undone = apply(review, [{ do: "undo", changes: changesOf(latest(review)).map((one) => one.id), on: true }], 5);
      expect(documentOf(latest(undone).blocks)).toBe(before);
    }
  });
  it("keeps a nested item nested when the answer lost its indent", () => {
    expect(documentOf(latest(rewritten("- a\n  - b", "- c", 2)).blocks)).toBe("- a\n  - c");
  });
  it("keeps a paragraph put between two lines of one list from running into them", () => {
    let review = sending(apply(begin({ id: "r", text: "- a\n- b" }, 1), [{ do: "comment", id: "c1", version: 1, span: null, text: "x" }], 2), { round: "one", request: "", since: 3 });
    review = landed(review, "one", { answers: answered("changed"), changes: [{ action: "insert_after", paragraph: 1, text: "Between", comments: [1] }] }, 4);
    expect(documentOf(latest(review).blocks)).toBe("- a\n\nBetween\n\n- b");
  });
  it("doesn't let a removal hide behind a comment that was only answered", () => {
    const review = round(["Item two"], { answers: answered("needs_info"), changes: [{ action: "remove", paragraph: 4, text: "", comments: [] }] });
    expect(changesOf(latest(review)).every(isUnasked)).toBe(true);
  });
  it("doesn't let a comment on the whole document explain a change it isn't named for", () => {
    const review = round([null], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 4, text: "- Item 2", comments: [] }] });
    expect(changesOf(latest(review)).every(isUnasked)).toBe(true);
  });
});

describe("a second round", () => {
  /** Version 2 has "$25" for a comment and "Monday" for nobody; then another comment is sent. */
  const second = (settle: (review: Review) => Review, changes: Answer["changes"]) => {
    let review = settle(round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25").replace("Friday", "Monday"), comments: [] }] }));
    review = apply(review, [{ do: "comment", id: "d1", version: 2, span: spanOf(review, "Item two"), text: "Drop it" }], 5);
    return landed(sending(review, { round: "two", request: "", since: 6 }), "two", { answers: answered("changed"), changes }, 7);
  };
  it("still shows what you haven't looked at, with its undo", () => {
    const review = second((one) => one, []);
    const change = by(review, "Monday");
    expect(isOpen(review, change)).toBe(true);
    expect(seen(review)).toContain(change.id);
    expect(textOf(latest(apply(review, [{ do: "undo", changes: [change.id], on: true }], 8)).blocks[1]!)).toContain("Friday");
  });
  it("still shows a change whose comment you answered with another one", () => {
    let review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25"), comments: [1] }] });
    review = apply(review, [{ do: "reply", id: "c1", text: "Why $25?" }], 5);
    review = landed(sending(review, { round: "two", request: "", since: 6 }), "two", { answers: answered("unchanged"), changes: [] }, 7);
    expect(seen(review)).toContain(by(review, "$25").id);
    expect(documentOf(latest(apply(review, [{ do: "undo", changes: [by(review, "$25").id], on: true }], 8)).blocks)).toBe(DOC);
  });
  it("gives back the exact text when an insertion is undone a round later", () => {
    const text = "Alpha.\n\n\n\nBeta.";
    let review = begin({ id: "r", text }, 1);
    for (const [n, changes] of [[1, [{ action: "insert_after" as const, paragraph: 1, text: "Between.", comments: [] }]], [2, []]] as const) {
      review = apply(review, [{ do: "comment", id: `c${n}`, version: n, span: null, text: "Look" }], n);
      review = landed(sending(review, { round: `q${n}`, request: "", since: n }), `q${n}`, { answers: answered("unchanged"), changes: [...changes] }, n);
    }
    expect(latest(review).n).toBe(3);
    expect(documentOf(latest(apply(review, [{ do: "undo", changes: changesOf(latest(review)).map((one) => one.id), on: true }], 9)).blocks)).toBe(text);
  });
  it("takes what you kept as the text", () => {
    const review = second((one) => apply(one, changesOf(latest(one)).filter(isUnasked).map((change) => ({ do: "keep" as const, change: change.id, on: true })), 5), []);
    expect(changesOf(latest(review)).some((one) => one.after.includes("Monday"))).toBe(false);
    expect(documentOf(latest(review).blocks)).toContain("Monday");
  });
  it("compares words changed twice with the ones you last agreed to", () => {
    const review = second((one) => one, [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25").replace("Friday", "Tuesday"), comments: [] }]);
    expect(by(review, "Tuesday").before).toContain("Friday");
  });
  it("doesn't let a change nobody asked for join the answer to an earlier comment, or a later one", () => {
    const asked = (words: string, comments: number[]) => second((one) => one, [{ action: "replace", paragraph: 2, text: P2.replace("$20", words).replace("Friday", "Monday"), comments }]);
    // On the price, which c1 asked about in the round before and nobody in this one.
    expect(by(asked("$99", []), "$99")).toMatchObject({ on: ["c1"], mixed: true });
    expect(isUnasked(by(asked("$99", []), "$99"))).toBe(true);
    expect(isUnasked(by(asked("$99", [1]), "$99"))).toBe(false);
    // "Monday" was nobody's. A comment that has the sentence changed again doesn't make it asked for.
    const later = second((one) => one, [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25").replace("We ship on **Friday**", "It ships Monday"), comments: [1] }]);
    expect(isUnasked(by(later, "It ships"))).toBe(true);
  });
});

describe("where a comment stands", () => {
  const two = begin({ id: "r", text: "Alpha beta.\n\nGamma delta.\n\nLast." }, 1);
  const across: Span = { block: "p1", from: 6, last: "p2", to: 5 };
  it("keeps words over two paragraphs while they stand", () => {
    let review = apply(two, [{ do: "comment", id: "c1", version: 1, span: across, text: "Join" }], 2);
    review = landed(sending(review, { round: "one", request: "", since: 3 }), "one", { answers: answered("unchanged"), changes: [] }, 4);
    expect(placeOf(review, review.comments[0]!)).toEqual({ span: across, moved: false });
  });
  it("keeps the words themselves once their paragraph is gone, for a reply too", () => {
    let review = apply(two, [{ do: "comment", id: "c1", version: 1, span: { block: "p3", from: 0, last: "p3", to: 5 }, text: "Drop" }], 2);
    review = landed(sending(review, { round: "one", request: "", since: 3 }), "one", { answers: answered("changed"), changes: [{ action: "remove", paragraph: 3, text: "", comments: [1] }] }, 4);
    // Its removal is still marked where it was; its words are nowhere.
    review = apply(review, [{ do: "reply", id: "c1", text: "No, bring it back" }], 5);
    expect(review.comments[0]).toMatchObject({ span: null, quote: "Last.", state: "draft" });
  });
  it("keeps the words of a sentence that was cut, for a reply", () => {
    let review = apply(begin({ id: "r", text: "Keep this. Cut this one. End." }, 1), [{ do: "comment", id: "c1", version: 1, span: { block: "p1", from: 11, last: "p1", to: 24 }, text: "Drop" }], 2);
    review = landed(sending(review, { round: "one", request: "", since: 3 }), "one", { answers: answered("changed"), changes: [{ action: "replace", paragraph: 1, text: "Keep this. End.", comments: [1] }] }, 4);
    review = apply(review, [{ do: "reply", id: "c1", text: "Bring it back" }], 5);
    expect(review.comments[0]!.quote).toBe("Cut this one.");
  });
  it("finds a half-written comment's words in the next version, or says they are gone", () => {
    const span: Span = { block: "p2", from: 6, last: "p2", to: 11 };
    expect(refit(latest(begin({ id: "x", text: "A.\n\nNew gamma delta." }, 1)).blocks, span, "delta")).toMatchObject({ block: "p2", from: 10, to: 15 });
    expect(refit(latest(begin({ id: "x", text: "A." }, 1)).blocks, span, "delta")).toBeNull();
  });
});

describe("what the reviser may answer", () => {
  const sent = () => sending(apply(begin({ id: "r", text: DOC }, 1), [{ do: "comment", id: "c1", version: 1, span: null, text: "Shorter" }], 2), { round: "one", request: "", since: 3 });
  it("names a paragraph that isn't there, one changed twice, and a comment left out", () => {
    const change = (paragraph: number) => ({ action: "replace" as const, paragraph, text: "x", comments: [] });
    expect(faultsOf(sent(), { answers: [], changes: [change(99), change(2), change(2)] })).toEqual([expect.stringContaining("no paragraph 99"), expect.stringContaining("Paragraph 2 is changed more than once"), "Comment 1 has no answer."]);
  });
  it("can't make the document longer than a review holds", () => {
    expect(faultsOf(sent(), { answers: answered("changed"), changes: [{ action: "insert_after", paragraph: 1, text: "x".repeat(60_000), comments: [1] }] })).toEqual([expect.stringContaining("It can hold 60000")]);
  });
});

describe("the user's say", () => {
  it("locks an approved version, and starts another round as a new one", () => {
    let review = apply(begin({ id: "r", text: DOC }, 1), [{ do: "approve", version: 1, text: DOC }], 2);
    expect(() => apply(review, [{ do: "comment", id: "c", version: 1, span: null, text: "Late" }], 3)).toThrow(Refused);
    review = apply(review, [{ do: "again" }], 3);
    expect(latest(review).n).toBe(2);
    expect(review.approved?.n).toBe(1);
    expect(documentOf(review.versions[0]!.blocks)).toBe(DOC);
  });
  it("counts the user's own edit as neither asked for nor unasked", () => {
    const review = apply(begin({ id: "r", text: DOC }, 1), [{ do: "rewrite", version: 1, block: "p2", from: P2, text: P2.replace("$20", "$30") }], 2);
    expect(changesOf(latest(review))).toMatchObject([{ yours: true }]);
    expect(openOf(review).unasked).toBe(0);
  });
  it("keeps the user's edit beside a change in the same paragraph, and refuses one made on older words", () => {
    let review = round(["$20 a month"], { answers: answered("changed"), changes: [{ action: "replace", paragraph: 2, text: P2.replace("$20", "$25"), comments: [1] }] });
    const from = P2.replace("$20", "$25");
    review = apply(review, [{ do: "rewrite", version: 2, block: "p2", from, text: from.replace("Friday", "Sunday") }], 5);
    expect(changesOf(latest(review)).map((one) => one.yours).sort()).toEqual([false, true]);
    expect(() => apply(review, [{ do: "rewrite", version: 2, block: "p2", from, text: "Mine" }], 6)).toThrow("changed while you were editing");
  });
  it("keeps the line breaks and spaces the user typed", () => {
    const review = begin({ id: "r", text: "Alpha one. Beta two. Gamma." }, 1);
    const text = "Alpha 1.  \nBeta two.  \nGamma.";
    const mine = apply(review, [{ do: "rewrite", version: 1, block: "p1", from: "Alpha one. Beta two. Gamma.", text }], 2);
    expect(documentOf(latest(mine).blocks)).toBe(text);
  });
  it("approves only the text the user saw", () => {
    expect(() => apply(begin({ id: "r", text: DOC }, 1), [{ do: "approve", version: 1, text: "Something else" }], 2)).toThrow("changed in another window");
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
