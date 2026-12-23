/** The rules of the `document-table` example plugin: when an answer may be trusted, and how it leaves the app. */
import { describe, expect, it } from "vitest";
import {
  type Cell,
  csvField,
  type Document,
  evidenceCsv,
  GIVEN_UP,
  isQuoted,
  type Kind,
  locate,
  NO_CELL,
  type Question,
  queue,
  type Reading,
  shown,
  sorted,
  stateOf,
  tableCsv,
  typed,
} from "../../../plugins/document-table/ui/rules";

const TEXT = "[page 1]\nThe fee is GBP 12,500.00 a\nyear. Notice is fif-\nteen (15) days.\n[page 2]\nIt ends on 28 February 2028.";
const fee: Question = { id: "fee", text: "What is the fee?", kind: "amount" };
const end: Question = { id: "end", text: "When does it end?", kind: "date" };
const reading = (over: Partial<Reading> = {}): Reading => {
  const quote = over.quote ?? "The fee is GBP 12,500.00 a year.";
  return { answer: "12500.00 GBP", quote, at: locate(TEXT, quote), doubt: "", asked: "amount:what is the fee?", version: "v1", ...over };
};
const cell = (over: Partial<Cell> = {}): Cell => ({ ...NO_CELL, reading: reading(), ...over });
const doc = (cells: Record<string, Cell>, over: Partial<Document> = {}): Document => ({ id: "d1", table: "t", name: "one.pdf", addedAt: 1, version: "v1", pages: 2, scans: 0, file: null, cells, ...over });
const state = (one: Cell, over: Partial<Document> = {}, question = fee) => stateOf(doc({ [question.id]: one }, over), question, 1_000);

describe("finding an answer's words", () => {
  it("finds words over a PDF's line breaks and split words, and names their page", () => {
    const at = locate(TEXT, "Notice is fifteen (15) days.")!;
    expect(TEXT.slice(at.start, at.end)).toContain("fif-\nteen (15) days");
    expect(at.page).toBe(1);
    expect(locate(TEXT, "It ends on 28 February 2028")!.page).toBe(2);
  });

  it("finds nothing for words that aren't there, or for part of a longer figure", () => {
    expect(locate(TEXT, "The fee is GBP 13,500.00 a year.")).toBeNull();
    expect(locate("Within 15 days.", "5 days")).toBeNull();
    expect(locate("A cap of 1,200,000", "a cap of 1,200")).toBeNull();
    expect(locate(TEXT, "")).toBeNull();
  });
});

describe("what an answer counts as", () => {
  it("marks an answer whose words aren't in the document, one that was worked out, and one with a doubt", () => {
    expect(state(cell())).toEqual({ kind: "unchecked" });
    expect(state(cell({ reading: reading({ at: null }) })).kind).toBe("look");
    expect(state(cell({ reading: reading({ answer: "150000.00 GBP" }) }))).toMatchObject({ kind: "look", why: expect.stringContaining("Worked out") });
    expect(state(cell({ reading: reading({ doubt: "Two clauses disagree." }) }))).toEqual({ kind: "look", why: "Two clauses disagree." });
  });

  it("says a missing answer may stand on a page that is a scan", () => {
    const none = cell({ reading: reading({ answer: null, quote: "", at: null }) });
    expect(state(none).kind).toBe("unchecked");
    expect(state(none, { scans: 1 })).toMatchObject({ kind: "look", why: expect.stringContaining("scan") });
  });

  it("takes back a check when the document or the question changes, and says what the user had", () => {
    const check = { answer: "12000 GBP", read: "12500.00 GBP", asked: "amount:what is the fee?", version: "v1" };
    expect(state(cell({ check }))).toEqual({ kind: "checked", changed: true });
    // Changed, and not read again yet: nothing to rely on.
    expect(state(cell({ check }), { version: "v2" }).kind).toBe("open");
    const read = cell({ check, reading: reading({ version: "v2", answer: "13000 GBP", quote: "x", at: { start: 0, end: 1, page: 1 } }) });
    expect(state(read, { version: "v2" })).toMatchObject({ kind: "look", why: expect.stringContaining("12,000 GBP") });
    const other = { ...fee, text: "What is the yearly fee?" };
    expect(state(cell({ check }), {}, other).kind).toBe("open");
  });

  it("gives up on a reading that nobody finished", () => {
    const one = doc({ fee: { ...NO_CELL, since: 1 } });
    expect(stateOf(one, fee, 2).kind).toBe("reading");
    expect(stateOf(one, fee, 2 + GIVEN_UP).kind).toBe("open");
  });

  it("puts doubtful answers first to check, then missing ones, then the rest", () => {
    const table = [doc({ fee: cell(), end: cell({ reading: reading({ answer: null, quote: "", at: null, asked: "date:when does it end?" }) }) }), doc({ fee: cell({ reading: reading({ at: null }) }) }, { id: "d2" })];
    expect(queue([fee, end], table, 1_000).map((spot) => `${spot.document} ${spot.question}`)).toEqual(["d2 fee", "d1 end", "d1 fee"]);
  });
});

describe("figures and dates", () => {
  it.each([
    ["12500 GBP", "a fee of GBP 12,500", "amount", true],
    ["88000 SEK", "is SEK 88 000 excluding VAT", "amount", true],
    ["9480.50 EUR", "EUR 9.480,50 net", "amount", true],
    ["25800 EUR", "EUR 2,150 per month", "amount", false],
    ["2028-02-28", "ends 28 February 2028", "date", true],
    ["2028-02-28", "ends 28.02.28", "date", true],
    ["2028-05-31", "three years from 1 June 2025", "date", false],
  ] as [string, string, Kind, boolean][])("tells %s quoted from worked out in “%s”", (answer, quote, kind, quoted) => {
    expect(isQuoted(answer, quote, kind)).toBe(quoted);
  });

  it("reads what a user types, and refuses what can't be that kind of answer", () => {
    expect(typed("£12,500", "amount")).toBe("12,500 GBP");
    expect(typed("1 March 2027", "date")).toBe("2027-03-01");
    expect(typed("y", "yesno")).toBe("Yes");
    expect(typed("  ", "date")).toBeNull();
    expect(() => typed("31 Feb 2027", "date")).toThrow(/date like/);
    expect(() => typed("a lot", "amount")).toThrow(/amount like/);
    expect(shown("12500.5 GBP", "amount")).toBe("12,500.50 GBP");
  });

  it("sorts amounts by size, with missing ones last either way", () => {
    const of = (id: string, answer: string | null) => doc({ fee: cell({ reading: reading({ answer }) }) }, { id });
    const all = [of("mid", "9000 GBP"), of("none", null), of("big", "12500 GBP"), of("small", "800 GBP")];
    expect(sorted(all, fee, false).map((one) => one.id)).toEqual(["small", "mid", "big", "none"]);
    expect(sorted(all, fee, true).map((one) => one.id)).toEqual(["big", "mid", "small", "none"]);
  });
});

describe("export", () => {
  const table = { id: "t", name: "T", sample: false, createdAt: 1, questions: [fee, end] };
  const check = { answer: "12500.00 GBP", read: "12500.00 GBP", asked: "amount:what is the fee?", version: "v1" };

  it("keeps a document's words from running as a formula", () => {
    expect(csvField('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvField("-12.5")).toBe("-12.5");
  });

  it("says how much was checked, and leaves out answers that no longer hold", () => {
    const [heads, line] = tableCsv(table, [doc({ fee: cell({ check }), end: cell({ since: 999 }) })], 1_000).split("\r\n");
    expect(heads).toContain("Answers checked");
    expect(line).toBe("one.pdf,12500.00 GBP,,1 of 2");
    const evidence = evidenceCsv(table, [doc({ fee: cell({ check }) })], 1_000);
    expect(evidence).toContain('Checked by you,,"The fee is GBP 12,500.00 a year.",1');
    expect(evidence).toContain("Not answered");
  });
});
