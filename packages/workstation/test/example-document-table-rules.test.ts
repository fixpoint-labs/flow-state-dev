/** The rules of the `document-table` example plugin: when an answer may be trusted, and how it leaves the app. */
import { describe, expect, it } from "vitest";
import {
  amountOf,
  type Cell,
  csvField,
  type Document,
  evidenceCsv,
  findAll,
  GIVEN_UP,
  isQuoted,
  isSame,
  type Kind,
  locate,
  NO_CELL,
  type Question,
  queue,
  type Reading,
  scansIn,
  shown,
  sorted,
  stateOf,
  tableCsv,
  twoWays,
  typed,
  unanswered,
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
    expect(locate("It costs 1 500 EUR a year", "500 EUR a year")).toBeNull();
    expect(locate(TEXT, "")).toBeNull();
  });

  it("finds a sentence that runs over a page's end, past the footer and the next page's header", () => {
    const text = "[page 1]\nAcme Ltd Services Agreement\nPage 1 of 3\nIt is renewed unless a party gives\nConfidential\n[page 2]\nAcme Ltd Services Agreement\nPage 2 of 3\nwritten notice of 90 days.\nOther terms.\nConfidential\n[page 3]\nAcme Ltd Services Agreement\nPage 3 of 3\nSigned\nConfidential";
    const at = locate(text, "It is renewed unless a party gives written notice of 90 days.")!;
    expect(at.page).toBe(1);
    expect(text.slice(at.start, at.end)).toMatch(/^It is renewed[^]*90 days$/);
    // Only what is printed on the other pages too is passed over.
    expect(locate(text, "It is renewed unless a party gives other terms")).toBeNull();
    // A header is still a place an answer can stand.
    expect(locate(text, "Services Agreement Page 2 of 3")!.page).toBe(2);
  });

  it("counts a page as a scan when all it holds is the header or stamp that every page has", () => {
    const page = (number: number, words = "") => `[page ${number}]\nFenwick Partners Agreement\nPage ${number}\nDocuSign Envelope ID: 7C1F-0B52\n${words}`;
    expect(scansIn([page(1, "The fee is 5."), page(2, "It ends in May."), page(3), page(4)].join("\n"))).toBe(2);
    expect(scansIn("[page 1]\nWords\n[page 2: no text layer. A scanned page has no text to read here.]")).toBe(1);
    expect(scansIn("[page 1]\nThe fee is 5.\n[page 2]\nExhibit A")).toBe(0);
    expect(scansIn("[page 1]\nDocuSign Envelope ID: 7C1F")).toBe(1);
    expect(scansIn("[page 1]\nThe fee is 5.\n[page 2]\nScanned with CamScanner")).toBe(1);
  });

  it("doesn't take pages with little on them for scans", () => {
    const words = (from: number) => Array.from({ length: 5 }, (_, at) => `[page ${from + at}]\nClause ${from + at} of ${"x".repeat(at + 1)}`).join("\n");
    expect(scansIn(`${words(1)}\n[page 6]\nThis page is intentionally left blank\n[page 7]\nThis page is intentionally left blank\n[page 8]\nThis page is intentionally left blank`)).toBe(0);
    expect(scansIn(`${words(1)}\n[page 6]\nSigned by\nDate\n[page 7]\nSigned by\nDate`)).toBe(0);
    expect(scansIn([1, 2, 3].map((unit) => `[page ${unit}]\nUnit ${unit}\nMonthly rent £1,${unit + 1}00\nYearly rent £${14 + unit},400`).join("\n"))).toBe(0);
  });

  it("finds every place of what the user searches for", () => {
    expect(findAll(TEXT, "FIFTEEN").map(({ start, end }) => TEXT.slice(start, end))).toEqual(["fif-\nteen"]);
    expect(findAll("notice, Notice, notices", "notice")).toHaveLength(3);
    expect(findAll(TEXT, "x")).toEqual([]);
    expect(findAll("See clause 4(b) and § 7.", "(B)")).toHaveLength(1);
    expect(findAll("See clause 4(b) and § 7.", "§7")).toHaveLength(1);
    expect(findAll("See clause 4(b) and § 7.", "§ 7")).toHaveLength(1);
  });
});

describe("what an answer counts as", () => {
  it("marks an answer whose words aren't in the document, one that was worked out, and one with a doubt", () => {
    expect(state(cell())).toEqual({ kind: "unchecked" });
    expect(state(cell({ reading: reading({ at: null }) })).kind).toBe("look");
    expect(state(cell({ reading: reading({ answer: "150000.00 GBP" }) }))).toMatchObject({ kind: "look", why: expect.stringContaining("Worked out") });
    expect(state(cell({ reading: reading({ doubt: "Two clauses disagree." }) }))).toEqual({ kind: "look", why: "Two clauses disagree." });
  });

  it("marks an answer when a page is a scan, which may hold it or change it", () => {
    const none = cell({ reading: reading({ answer: null, quote: "", at: null }) });
    expect(state(none).kind).toBe("unchecked");
    expect(state(none, { scans: 1 })).toMatchObject({ kind: "look", why: expect.stringContaining("may be there") });
    expect(state(cell(), { scans: 1 })).toMatchObject({ kind: "look", why: expect.stringContaining("may say something else") });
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

  it("never calls a new reading checked, nor hides what the user had said", () => {
    const check = { answer: "550 GBP", read: "12500.00 GBP", asked: "amount:what is the fee?", version: "v1" };
    const again = cell({ check, reading: reading({ answer: "900 GBP", quote: "The fee is GBP 900" }) });
    expect(state(again)).toMatchObject({ kind: "look", why: expect.stringContaining("550 GBP") });
    // Without a change, the correction still stands. And 12,500 is no change to 12,500.00.
    expect(state(cell({ check }))).toEqual({ kind: "checked", changed: true });
    expect(state(cell({ check: { ...check, answer: "12500 GBP" } }))).toEqual({ kind: "checked", changed: false });
  });

  it("keeps a good answer when reading it again fails, and reads failed ones again with the rest", () => {
    expect(state(cell({ trouble: "The model didn't answer." })).kind).toBe("unchecked");
    const failed = doc({ fee: { ...NO_CELL, trouble: "The model didn't answer." } });
    expect(stateOf(failed, fee, 1).kind).toBe("failed");
    expect(unanswered(failed, [fee], 1)).toEqual([fee]);
  });

  it("gives up on a reading that nobody finished", () => {
    const mark = { run: "r", at: 1, asked: "amount:what is the fee?", version: "v1" };
    const one = doc({ fee: { ...NO_CELL, mark } });
    expect(stateOf(one, fee, 2).kind).toBe("reading");
    expect(stateOf(one, fee, 2 + GIVEN_UP).kind).toBe("open");
    // Nor is it being read when the run was given other words, or an older version.
    expect(stateOf(one, { ...fee, text: "What is the yearly fee?" }, 2).kind).toBe("open");
    expect(stateOf({ ...one, version: "v2" }, fee, 2).kind).toBe("open");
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
    ["48000 USD", "a fee of GBP 48,000", "amount", false],
    ["500 EUR", "The fee is $500 a year", "amount", false],
    ["500 CAD", "The fee is $500 a year", "amount", true],
    ["500 USD", "500 euros", "amount", false],
    ["500 USD", "EUR500", "amount", false],
    ["5 USD", "a charge of 5%", "amount", false],
    ["5 %", "a charge of 5%", "amount", true],
    ["5%", "fifteen (5) per cent of GBP 900", "amount", true],
    ["5%", "The fee is GBP 5 a year.", "amount", false],
    ["500 GBP", "a balance of -500 GBP", "amount", false],
    ["-500 GBP", "a balance of -£500", "amount", true],
    ["500 GBP", "The fee - 500 GBP", "amount", true],
    ["2027-05-01", "On 1.3.2027 it may end", "date", false],
    ["2028-02-28", "ends 28 February 2028", "date", true],
    ["2028-02-28", "ends 28.02.28", "date", true],
    ["2027-05-31", "ends on 31 March 2027 with 5 days notice", "date", false],
    ["2027-03-31", "ends on the 31st day of\nMarch, 2027", "date", true],
    ["2027-03-31", "ends March 31, 2027.", "date", true],
    ["2027-03-31", "by 31-Mar-27", "date", true],
    ["2027-03-31", "on 3/31/2027", "date", true],
    ["2027-03", "due in March 2027", "date", true],
    ["2027-03", "due 03/2027", "date", true],
    ["2027-03-10", "on 3.10.2027", "date", false],
    ["2025-09-01", "prend effet le 1er septembre 2025", "date", true],
    ["2027-08-31", "se termine le 31 août 2027", "date", true],
    ["2026-12-03", "am 3. Dezember 2026", "date", true],
    ["2026-05-01", "ab dem 1. Mai 2026", "date", true],
    ["2026-10-05", "el 5 de octubre de 2026", "date", true],
    ["2026-03-01", "dal 1° marzo 2026", "date", true],
    ["2025-10", "for the year out of 2025", "date", false],
    ["2026-09", "a target set 2026", "date", false],
    ["2026-03", "Marketing 2026", "date", false],
    ["1200000000 EUR", "1,2 Milliarden Euro", "amount", true],
    ["2026-07-05", "le 5 juin 2026", "date", false],
    ["1250000 INR", "Rs. 12,50,000 per annum", "amount", true],
    ["3200000 USD", "capped at US$3.2 million", "amount", true],
    ["4500000 EUR", "höchstens 4,5 Mio. €", "amount", true],
    ["2000000 USD", "up to $2m in total", "amount", true],
    ["0.82 GBP each", "Mugs at £0.82 each", "amount", true],
    ["1450 GBP per month", "The rent is GBP 1,450 a month", "amount", true],
    ["1450 GBP per month", "EUR oder GBP 1.450 pro Monat", "amount", true],
    ["48000 GBP per year", "an annual fee of GBP 48,000, invoiced quarterly", "amount", true],
    // The right figure for the wrong period is another sum too.
    ["1450 GBP per year", "The rent is GBP 1,450 a month", "amount", false],
    // The figure without its million is another sum.
    ["3.2 USD", "capped at US$3.2 million", "amount", false],
    ["2028-05-31", "three years from 1 June 2025", "date", false],
  ] as [string, string, Kind, boolean][])("tells %s quoted from worked out in “%s”", (answer, quote, kind, quoted) => {
    expect(isQuoted(answer, quote, kind)).toBe(quoted);
  });

  it("asks for a look at a date that can be read two ways, unless the document settles it", () => {
    const quote = "Issued 03/04/2026";
    expect(twoWays("2026-04-03", quote, quote)).toMatch(/can be 3 Apr 2026 or 4 Mar 2026/);
    expect(twoWays("2026-04-03", quote, `${quote}. Due 25/04/2026`)).toBe("");
    expect(twoWays("2026-04-03", quote, `${quote}. Due 04/25/2026`)).toMatch(/put the month first, which would make this 4 Mar 2026/);
    expect(twoWays("2026-04-03", quote, `${quote}, part no. 25-10-2024`)).toMatch(/can be/);
    const term = "Term: 01/02/2026-31/01/2027";
    expect(twoWays("2026-01-02", term, term)).toMatch(/put the day first, which would make this 1 Feb 2026/);
    expect(twoWays("2026-04-03", "Issued 03/04/2026 (3 April 2026)", quote)).toBe("");
    for (const [date, clear] of [["2026-04-25", "25/04/2026"], ["2026-04-04", "04/04/2026"], ["2026-04-03", "3 April 2026"], ["2026-04-03", "03.04.2026"]] as const) expect(twoWays(date, clear, clear)).toBe("");
  });

  it("reads what a user types, and refuses what can't be that kind of answer", () => {
    expect(typed("£12,500", "amount")).toBe("12500 GBP");
    expect(typed("9.5 %", "amount")).toBe("9.5 %");
    expect(typed("4.125%", "amount")).toBe("4.125%");
    expect(typed("0.125", "amount")).toBe("0.125");
    expect(typed("1 March 2027", "date")).toBe("2027-03-01");
    expect(typed("y", "yesno")).toBe("Yes");
    expect(typed("  ", "date")).toBeNull();
    expect(() => typed("31 Feb 2027", "date")).toThrow(/date like/);
    // A comma or a full stop that could be taken two ways is asked about, not guessed.
    for (const unclear of ["a lot", "12,50 EUR", "9,5%", "1.250 EUR", "1,2345"]) expect(() => typed(unclear, "amount")).toThrow(/amount like/);
    expect(shown("12500.5 GBP", "amount")).toBe("12,500.50 GBP");
  });

  it("reads what an amount is per, and takes nothing else for it", () => {
    for (const [said, kept] of [["£1,450 a month", "1450 GBP per month"], ["0.82 GBP each", "0.82 GBP each"], ["90 EUR/night", "90 EUR per night"], ["12 USD per user per month", "12 USD per user per month"], ["5 GBP per 1,000 units", "5 GBP per 1,000 units"], ["4.5% a year", "4.5% per year"]]) {
      expect(typed(said!, "amount")).toBe(kept);
      // What the screen shows can be saved again as it stands.
      expect(isSame(typed(shown(kept!, "amount"), "amount"), kept!, "amount")).toBe(true);
    }
    expect(shown("1450 GBP per month", "amount")).toBe("1,450 GBP per month");
    for (const two of ["500 GBP per month or 600 GBP per week", "500 GBP per month for the first year", "500 GBP per month plus VAT"]) {
      expect(amountOf(two)).toBeUndefined();
      expect(() => typed(two, "amount")).toThrow(/amount like/);
    }
    expect(isSame("500 GBP", "500.00 GBP", "amount")).toBe(true);
    expect(isSame("500 GBP per month", "500 GBP per year", "amount")).toBe(false);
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
    const [heads, line] = tableCsv(table, [doc({ fee: cell({ check }), end: cell({ mark: { run: "r", at: 999, asked: "date:when does it end?", version: "v1" } }) })], 1_000).split("\r\n");
    expect(heads).toContain("Answers checked");
    expect(line).toBe("one.pdf,12500.00 GBP,,1 of 2,0");
    // The table shows no marks once it is a file, so it says how many there are.
    expect(tableCsv(table, [doc({ fee: cell(), end: cell({ reading: reading({ at: null, answer: "2028-02-28", asked: "date:when does it end?" }) }) })], 1_000).split("\r\n")[1]).toBe("one.pdf,12500.00 GBP,2028-02-28,0 of 2,1");
    const evidence = evidenceCsv(table, [doc({ fee: cell({ check }) })], 1_000);
    expect(evidence).toContain('Checked by you,,"The fee is GBP 12,500.00 a year.",1');
    expect(evidence).toContain("Not answered");
  });
});
