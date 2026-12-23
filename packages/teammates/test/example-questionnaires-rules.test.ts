/** The `questionnaires` plugin's own rules: which questions are the same, what an answer claims, and reading and filling a customer's file. */
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readWord, readWorkbook } from "../../../plugins/questionnaires/ui/files";
import { beyond, closest, EMPTY, fillKnown, findKnown, FRESH, keep, later, type Library, quoteFrom, wordingOf } from "../../../plugins/questionnaires/ui/rules";
import { choiceOf, columnsOf, fillRows, findColumns, outOf, parseCsv, parsePasted, questionsOf, toCsv } from "../../../plugins/questionnaires/ui/table";

const kept = (question: string, before: string | null = null): Library => keep(EMPTY, { id: "a", wordings: [wordingOf(question, before)], choice: null, answer: "Yes.", owner: "", source: null, reviewBy: "2099-01-01", version: null } as never, 0);
/** A zip archive, as Excel and Word write one. */
function zip(parts: Record<string, string>): Uint8Array {
  const [files, list]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = deflateRawSync(Buffer.from(text));
    const file = Buffer.alloc(30);
    file.writeUInt32LE(0x04034b50, 0);
    file.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    files.push(file, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...files, ...list, end]));
}

describe("which question it is", () => {
  it("reads through numbering, case and punctuation, and nothing more", () => {
    const library = kept("Do you encrypt data at rest?");
    for (const same of ["1.2 Do you encrypt data at rest", "Q7: do you encrypt DATA at rest?", "a) Do you encrypt data at rest ?"]) expect(findKnown(library, wordingOf(same, null))?.id).toBe("a");
    for (const other of ["Do you encrypt data in transit?", "Do you not encrypt data at rest?", "Do you encrypt all data at rest?"]) expect(findKnown(library, wordingOf(other, null))).toBeUndefined();
    // Symbols, marks and quarters are part of what is asked.
    for (const [one, other] of [["Is cover at least $5 million?", "Is cover at least €5 million?"], ["Is uptime ≥ 99.9%?", "Is uptime ≤ 99.9%?"], ["Is the recovery objective 0.5 hours?", "Is the recovery objective 0–5 hours?"], ["Is it stored at -5 degrees or less?", "Is it stored at 5 degrees or less?"], ["Q1 2026 turnover for the group?", "Q2 2026 turnover for the group?"], ["क्या आप कल आए थे जी?", "क्या आप काल आए थे जी?"]] as const) expect(findKnown(kept(one), wordingOf(other, null))).toBeUndefined();
    // A number that belongs to the question isn't its numbering.
    expect(findKnown(kept("5 years of logs are kept?"), wordingOf("7 years of logs are kept?", null))).toBeUndefined();
  });
  it("knows a question that leans on the one before only after that one", () => {
    const library = kept("If yes, please describe.", "Do you encrypt backups?");
    expect(findKnown(library, wordingOf("If yes, please describe.", "Do you encrypt backups?"))?.id).toBe("a");
    expect(findKnown(library, wordingOf("If yes, please describe.", "Have you had a breach?"))).toBeUndefined();
    expect(findKnown(kept("How often is this reviewed?", "Do you have an access policy?"), wordingOf("How often is this reviewed?", "Do you have a firewall policy?"))).toBeUndefined();
    const long = "Please provide details of the process used to maintain this control.";
    expect(findKnown(kept(long, "Is MFA required for all staff?"), wordingOf(long, "Are all laptops encrypted at rest?"))).toBeUndefined();
    expect(wordingOf("Do you have an IT security policy?", "x").after).toBeNull();
    // With nothing before it, it can still be kept, and is never taken for another's.
    const alone = kept("Company name");
    expect(alone.answers).toHaveLength(1);
    expect(findKnown(alone, wordingOf("Company name", null))).toBeUndefined();
  });
  it("finds other words for one thing when not everything fits", () => {
    const entries = [...Array.from({ length: 30 }, (_, at) => `We hold office party number ${at} in June.`), "Everyone uses two-factor authentication."].map((text) => ({ text }));
    expect(closest(entries, ["Is MFA mandatory?"], 80).at(-1)?.text).toContain("two-factor");
  });
});

describe("what an answer claims", () => {
  const text = "Backups are kept for 35 days.\n\nWe test restoring from a\nbackup twice a year.";
  it("takes a quote only when it stands in the document", () => {
    expect(quoteFrom({ id: "d", name: "Policy", text }, "We test restoring from a backup twice a year.")?.words).toContain("restoring");
    expect(quoteFrom({ id: "d", name: "Policy", text }, "We test restoring from a backup every month.")).toBeUndefined();
    expect(quoteFrom({ id: "d", name: "Policy", text: "Laptops are unencrypted at rest today." }, "encrypted at rest today.")).toBeUndefined();
  });
  it("names numbers and sweeping words the quote doesn't have", () => {
    const quotes = [quoteFrom({ id: "d", name: "Policy", text }, "Backups are kept for 35 days.")!];
    expect(beyond("We keep backups for 35 days.", quotes)).toEqual([]);
    expect(beyond("We keep all backups for 90 days.", quotes)).toEqual(expect.arrayContaining(["all", "90"]));
  });
  it("keeps a review date at the end of a short month", () => expect(later("2026-08-31", 6)).toBe("2027-02-28"));
});

describe("a customer's file", () => {
  const cells = [["Vendor assessment"], ["#", "Question", "Response (Yes/No)", "Comments"], ["", "Access"], ["1", "Do you use SSO?", "", ""], ["", "", "", ""], ["2", "Who has access to production?", "", ""]];
  it("finds its columns, its sections and its questions", () => {
    const columns = findColumns(cells)!;
    expect(columns).toEqual({ question: 1, choice: 2, answer: 3 });
    expect(questionsOf(cells, columns)).toMatchObject([
      { row: 3, section: "Access", question: "Do you use SSO?" },
      { row: 5, section: "Access", question: "Who has access to production?" },
    ]);
  });
  it("gives answers back beside their questions, and leaves out what nobody approved", () => {
    const columns = findColumns(cells)!;
    const items = [
      { row: 3, choice: "Yes", answer: "Through SAML." },
      { row: 5, choice: null, answer: "Not approved yet." },
    ] as never[];
    const out = outOf(items, (item) => item.row === 3);
    const filled = fillRows(cells, columns, out);
    expect(filled[3]).toEqual(["1", "Do you use SSO?", "Yes", "Through SAML."]);
    expect(filled[5]).toEqual(["2", "Who has access to production?", "", ""]);
    // One line per row, gaps included, so a paste lines up.
    expect(columnsOf(out, (one) => [one.choice ?? "", one.answer]).split("\n")).toEqual(["Yes\tThrough SAML.", "\t", "\t"]);
  });
  it("never writes a formula into a spreadsheet", () => {
    const csv = parseCsv(toCsv([["=HYPERLINK(\"http://x\")", "+1", "@a", "Plain, with \"quotes\"\nand a line"]]));
    expect(csv[0]!.slice(0, 3).every((cell) => !/^[=+@-]/.test(cell))).toBe(true);
    expect(csv[0]![3]).toBe("Plain, with \"quotes\"\nand a line");
  });
  it("asks before one answer fills the same words under two headings", () => {
    const library = kept("Do you encrypt our customer data?");
    const one = (id: string, section: string) => ({ ...FRESH, id, tab: 0, row: 0, section, question: "Do you encrypt our customer data?", before: null });
    const fill = (...sections: string[]) => fillKnown(sections.map((section, at) => one(`q${at}`, section)), library, "2026-01-01").map((item) => item.status);
    expect(fill("At rest", "In transit")).toEqual(["match", "match"]);
    expect(fill("At rest", "At rest")).toEqual(["ready", "ready"]);
  });
  it("keeps a line break inside its cell", () => expect(toCsv([["Hello\r=1+1", "x"]])).toContain('"Hello\r=1+1",x'));
  it("keeps every question, and what is said beside a Yes or No", () => {
    const list = [["Control of visitors: do you log them?", "x"], ["Describe your incident response process", ""], ["Access", ""], ["Do you use SSO?", "No, planned for 2027"], ["Do you use MFA?", "Yes / No"]];
    expect(questionsOf(list, { question: 0, choice: 1, answer: null }).map((one) => [one.section, one.question, one.choice, one.answer])).toEqual([
      ["", "Control of visitors: do you log them?", null, "x"],
      ["", "Describe your incident response process", null, ""],
      ["Access", "Do you use SSO?", null, "No, planned for 2027"],
      ["Access", "Do you use MFA?", null, ""],
    ]);
  });
  it("takes the heading of a one-column list for a heading", () => {
    const list = parseCsv("Question\nDo you use SSO?\nCompany name\n");
    expect(questionsOf(list, findColumns(list)!).map((one) => one.question)).toEqual(["Do you use SSO?", "Company name"]);
    expect(fillRows(list, { question: 0, choice: null, answer: null }, [{ row: 1, choice: null, answer: "Yes." }])).toEqual([["Question", "Answer"], ["Do you use SSO?", "Yes."], ["Company name", ""], ...list.slice(3).map(() => ["", ""])]);
  });
  it("reads pasted lines and cells, and the ways people say yes", () => {
    expect(parsePasted("Do you?\nWill you?\n")).toEqual([["Do you?"], ["Will you?"]]);
    expect(parsePasted('Q\tA\n"Two\nlines"\tYes')).toEqual([["Q", "A"], ["Two\nlines", "Yes"]]);
    expect([choiceOf("Y"), choiceOf("no"), choiceOf("n/a"), choiceOf("Yes, through SAML")]).toEqual(["Yes", "No", "N/A", null]);
  });
  it("reads each visible sheet of a workbook where its cells are", async () => {
    const sheet = (cells: string) => `<worksheet><sheetData>${cells}</sheetData></worksheet>`;
    const book = zip({
      "xl/workbook.xml": '<workbook><sheets><sheet name="Security &amp; more" sheetId="1" r:id="r1"/><sheet name="Lists" state="hidden" sheetId="2" r:id="r2"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
      "xl/sharedStrings.xml": "<sst><si/><si><r><t>Do you use </t></r><r><t>SSO?</t></r></si></sst>",
      "xl/worksheets/sheet1.xml": sheet('<row r="2"><c r="B2" t="s"><v>1</v></c><c r="D2" t="inlineStr"><is><t>Yes &lt;all&gt;</t></is></c></row><row><c t="inlineStr"><is><t>Unplaced</t></is></c><c t="s"><v>1</v></c></row>'),
      "xl/worksheets/sheet2.xml": sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>Hidden</t></is></c></row>'),
    });
    const sheets = await readWorkbook(book);
    expect(sheets.map((one) => one.name)).toEqual(["Security & more"]);
    expect(sheets[0]!.rows[1]).toEqual(["", "Do you use SSO?", "", "Yes <all>"]);
    expect(sheets[0]!.rows[2]).toEqual(["Unplaced", "Do you use SSO?"]);
    await expect(readWorkbook(new Uint8Array(40))).rejects.toThrow(/can't be opened/);
  });
  it("reads a Word document a paragraph at a time", async () => {
    const text = await readWord(zip({ "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Backups are </w:t></w:r><w:r><w:t>daily.</w:t></w:r></w:p><w:p><w:r><w:t>Keys rotate.</w:t></w:r></w:p></w:body></w:document>" }));
    expect(text.split(/\n+/).filter(Boolean)).toEqual(["Backups are daily.", "Keys rotate."]);
  });
});
