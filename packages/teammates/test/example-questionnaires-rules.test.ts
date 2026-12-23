/** The `questionnaires` plugin's own rules: which questions are the same, what an answer claims, and reading and filling a customer's file. */
import { describe, expect, it } from "vitest";
import { partsOf, readWord, readWorkbook, unpack } from "../../../plugins/questionnaires/ui/files";
import { beyond, closest, EMPTY, fillKnown, findKnown, FRESH, keep, later, type Library, quoteFrom, wordingOf } from "../../../plugins/questionnaires/ui/rules";
import { fillWorkbook } from "../../../plugins/questionnaires/ui/fill-workbook";
import { choiceOf, columnsOf, fillRows, findColumns, looseOf, outOf, parseCsv, parsePasted, questionsOf, toCsv } from "../../../plugins/questionnaires/ui/table";
import { cell, workbook, zip } from "./example-questionnaires-host";

const kept = (question: string, before: string | null = null): Library => keep(EMPTY, { id: "a", wordings: [wordingOf(question, before)], choice: null, answer: "Yes.", owner: "", source: null, reviewBy: "2099-01-01", version: null } as never, 0);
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
    const filled = fillRows(cells, columns, [], out);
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
    const one = (id: string, section: string) => ({ ...FRESH, id, tab: 0, row: 0, section, question: "Do you encrypt our customer data?", before: null, also: [] });
    const fill = (...sections: string[]) => fillKnown(sections.map((section, at) => one(`q${at}`, section)), library, "2026-01-01").map((item) => item.status);
    expect(fill("At rest", "In transit")).toEqual(["match", "match"]);
    expect(fill("At rest", "At rest")).toEqual(["ready", "ready"]);
    // With another sheet taken too, the sheet's name goes before the heading. It is the same heading.
    const under = { answers: [{ ...library.answers[0]!, wordings: [wordingOf("Do you encrypt our customer data?", null, "At rest")] }] };
    const asked = (section: string) => findKnown(under, wordingOf("Do you encrypt our customer data?", null, section))?.id;
    expect([asked("Security · At rest"), asked("In transit"), asked("Security · In transit"), asked("")]).toEqual(["a", undefined, undefined, undefined]);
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
    expect(fillRows(list, { question: 0, choice: null, answer: null }, [], [{ row: 1, choice: null, answer: "Yes." }])).toEqual([["Question", "Answer"], ["Do you use SSO?", "Yes."], ["Company name", ""], ...list.slice(3).map(() => ["", ""])]);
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
  it("finds the questions in forms as large customers make them", async () => {
    const sheets = await readWorkbook(zip(workbook()));
    const { rows: cells, marks } = sheets[1]!;
    const columns = findColumns(cells)!;
    expect(columns).toEqual({ question: 1, choice: 2, answer: 3 });
    const asked = questionsOf(cells, columns, marks);
    // The country is filled in by the form. The headings over each section name it, and are no questions.
    expect(asked.map((one) => [one.section, one.question])).toEqual([["", "Company name"], ["Required questions", "Is customer data encrypted at rest?"], ["Required questions", "Are backups encrypted?"], ["Access", "Do you use SSO?"], ["Access", "Do you review access?"], ["Access", "How do you remove access?"]]);
    expect(marks.options(4, 2)).toEqual(["Yes", "No", "Partial"]);
    // Words go where there is no list to choose from.
    expect(looseOf(cells, columns, marks, asked)).toEqual([1, 9]);
    // A number for each question isn't the question, and a column of sections is read as one.
    const list = [["Control ID", "Domain", "Security question", "Vendor response"], ["C-1", "Access", "Is MFA on?", ""], ["C-2", "", "Is SSO on?", ""]];
    expect(questionsOf(list, findColumns(list)!)).toMatchObject([{ section: "Access", question: "Is MFA on?" }, { section: "Access", question: "Is SSO on?" }]);
    // What it asks to see is shown beside the question; the user's own columns aren't.
    const more = [["Question", "Evidence requested", "Answer"], ["Is MFA on?", "A screenshot", "Yes"]];
    expect(questionsOf(more, findColumns(more)!)[0]!.also).toEqual([{ name: "Evidence requested", text: "A screenshot" }]);
    // A page of details to fill in has a name in each line and nothing beside it yet.
    const details = [["Field", "Entry"], ["Vendor legal name", ""], ["Security contact", ""]];
    expect(questionsOf(details, findColumns(details)!).map((one) => one.question)).toEqual(["Vendor legal name", "Security contact"]);
  });
  it("writes answers into the customer's file and changes nothing else in it", async () => {
    const before = workbook();
    const { rows: cells, marks } = (await readWorkbook(zip(before)))[1]!;
    const columns = findColumns(cells)!;
    const loose = looseOf(cells, columns, marks, questionsOf(cells, columns, marks));
    const out = [
      { row: 1, choice: null, answer: "Fennel & Co <UK>" },
      { row: 4, choice: "Yes", answer: "=1+1" },
      { row: 5, choice: "Partly", answer: "Nightly ones." },
      { row: 7, choice: "N/A", answer: "No accounts." },
      { row: 8, choice: null, answer: "" },
      { row: 9, choice: null, answer: "By hand." },
    ] as const;
    const made = await fillWorkbook(zip(before), [{ name: "Security", columns, loose, out }]);
    const after = await unpack(partsOf(made.bytes), () => true);
    // Everything else is there as it was, in its place.
    expect([...after.keys()]).toEqual(Object.keys(before));
    expect([...after.keys()].filter((name) => after.get(name) !== before[name])).toEqual(["xl/workbook.xml", "xl/worksheets/sheet2.xml"]);
    const words = (text: string) => `t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
    expect(after.get("xl/worksheets/sheet2.xml")).toBe(
      before["xl/worksheets/sheet2.xml"]!
        .replace('<c r="C2" s="7"/>', `<c r="C2" s="7" ${words("Fennel &amp; Co &lt;UK&gt;")}`)
        // Text, which no spreadsheet runs.
        .replace('<c r="C5" s="9"/>', `<c r="C5" s="9" ${words("Yes")}<c r="D5" ${words("=1+1")}`)
        // In the words its list has.
        .replace(`<row r="6" spans="1:2">${cell("A6", "ENC-02")}${cell("B6", "Are backups encrypted?")}`, `<row r="6">${cell("A6", "ENC-02")}${cell("B6", "Are backups encrypted?")}<c r="C6" ${words("Partial")}<c r="D6" ${words("Nightly ones.")}`)
        .replace(cell("C8", "Insert your answer here."), `${cell("C8", "Insert your answer here.")}<c r="D8" ${words("N/A. No accounts.")}`)
        // An older answer that nobody approved this time doesn't go out.
        .replace(cell("C9", "Yes") + cell("D9", "Last year’s words"), '<c r="C9" s="4"/><c r="D9" s="4"/>')
        .replace(cell("B10", "How do you remove access?"), `${cell("B10", "How do you remove access?")}<c r="C10" ${words("By hand.")}`),
    );
    // The form's own formulas read the answers.
    expect(after.get("xl/workbook.xml")).toContain('<calcPr calcId="1" fullCalcOnLoad="1"/>');
    // "N/A" isn't on the list, so the user hears of it.
    expect(made.left).toEqual([{ at: 0, row: 7, sheet: "Security", cell: "C8", why: "list" }]);
  });
  it("never writes over a formula, or one answer into a cell that covers several questions", async () => {
    const sheet = `<x:worksheet><x:sheetData><x:row r="1">${["Question", "Answer"].map((text, at) => cell(`${"AB"[at]}1`, text)).join("").replace(/<(\/?)(\w)/g, "<$1x:$2")}</x:row><x:row r="3"><x:c r="B3"><x:f>A9</x:f></x:c></x:row></x:sheetData><x:mergeCells><x:mergeCell ref="B4:B5"/></x:mergeCells></x:worksheet>`;
    const book = zip({ ...workbook(), "xl/worksheets/sheet2.xml": sheet });
    const out = [1, 2, 3, 4].map((at) => ({ row: at, choice: null, answer: `Row ${at + 1}` }));
    const made = await fillWorkbook(book, [{ name: "Security", columns: { question: 0, choice: null, answer: 1 }, loose: [], out }]);
    expect(made.left).toEqual([{ at: 0, row: 2, sheet: "Security", cell: "B3", why: "formula" }, { at: 0, row: 4, sheet: "Security", cell: "B5", why: "merged" }]);
    // Rows the file left out are put in, in order.
    expect((await readWorkbook(made.bytes))[1]!.rows.map((line) => line[1] ?? "")).toEqual(["Answer", "Row 2", "", "Row 4"]);
  });
  it("reads a Word document a paragraph at a time", async () => {
    const text = await readWord(zip({ "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Backups are </w:t></w:r><w:r><w:t>daily.</w:t></w:r></w:p><w:p><w:r><w:t>Keys rotate.</w:t></w:r></w:p></w:body></w:document>" }));
    expect(text.split(/\n+/).filter(Boolean)).toEqual(["Backups are daily.", "Keys rotate."]);
  });
});
