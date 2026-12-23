/** A questionnaire as rows and columns: reading pasted cells and CSV, finding the questions, and putting answers back beside them. */
import { type Beside, type Choice, type Columns, type Item, isBlank, LONGEST } from "./rules";

export type Rows = string[][];
/** What a workbook says about a cell besides its text. Pasted cells and CSV have none of it. */
export interface Marks {
  /** The form works this cell out itself. */
  readonly formula: (row: number, column: number) => boolean;
  /** What its drop-down allows; empty when the list can't be read, undefined when it has none. */
  readonly options: (row: number, column: number) => readonly string[] | undefined;
}
export interface Read {
  readonly name: string;
  readonly rows: Rows;
  readonly marks?: Marks;
}
export const WIDEST = 100;
export const TALLEST = 3_000;
/** Whether any words stand past what one sheet may hold. Cutting them off would send a form back without them. */
export const isTooLarge = (rows: Rows): boolean => rows.some((row, at) => (at >= TALLEST ? row : row.slice(WIDEST)).some((cell) => cell !== ""));

/** Cells with `separator` between them, quoted where a cell holds a separator or a line break. */
export function parseCells(text: string, separator: string): Rows {
  const rows: Rows = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) rows.push([...row, cell]);
  return rows.map((one) => one.map((value) => value.trim()));
}
/** A CSV file. Some spreadsheets write semicolons. */
export function parseCsv(text: string): Rows {
  const [commas, semicolons] = [",", ";"].map((separator) => parseCells(text, separator)) as [Rows, Rows];
  const wide = (rows: Rows) => rows.filter((row) => row.length > 1).length;
  return wide(semicolons) > wide(commas) ? semicolons : commas;
}
/** What was pasted: cells from a spreadsheet hold tabs; anything else is one question a line. */
export const parsePasted = (text: string): Rows => (text.includes("\t") ? parseCells(text, "\t") : text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map((line) => [line.trim()]));

/** By how surely each names the column, best first. */
const QUESTION = [/^(\w+ )?questions?\b/i, /^((security|control|vendor|assessment) )?(requirement|query|enquiry|criteri)/i, /^((security|control|item) )?(control|description)/i, /^(field|item|information|details? (required|requested|needed))$/i];
/** "Control ID" and "Question no." number the questions. */
const NUMBERS = /(\b(id|no|nr|num|number|ref|reference|code)\.?|#)$/i;
const YES_NO = /(yes|y)\s*[/|,]?\s*(or )?\s*(no|n)\b|^compl(iant|iance|y)\b|^(in place|met)\??$/i;
const WHOSE = "(vendor|supplier|bidder|tenderer|provider|your|applicant|company|respondent)('?s)? ";
const ANSWER = new RegExp(`^(${WHOSE})?(answer|response|reply|entry$)`, "i");
const REMARK = new RegExp(`^(${WHOSE})?(comment|explanation|detail|narrative|supporting|additional|notes?\\b)`, "i");
const SECTION = /^(section|domain|category|area|topic|theme|(control|security) (domain|family|area|group|category))\b/i;
const LISTED = /^(security |vendor )?(questions?|requirements?|quer(y|ies)|enquir(y|ies)):?$/i;

/** "12", "3.1", "A4", "GNRL-01": what a form numbers its questions with. */
const CODE = /^([a-z]{1,8}[-_. ]?)?\d{1,4}([.-]\d{1,3})*[.)]?[a-z]?$/i;

type Named = { question: number | null } & Omit<Columns, "question">;
const NONE: Named = { question: null, choice: null, answer: null };
/** The columns that hold mostly numbers of questions. Words over them name a section, not the column: "Required questions" above REQ-01. */
const codeColumns = (rows: Rows): number[] =>
  Array.from({ length: Math.min(WIDEST, Math.max(0, ...rows.map((row) => row.length))) }, (_, column) => column).filter((column) => {
    const cells = rows.flatMap((row) => row[column] || []);
    return cells.length >= 5 && cells.filter((cell) => CODE.test(cell)).length > cells.length * 0.4;
  });
/** The columns that a row names, if it is a heading row. */
function namesIn(row: readonly string[], codes: readonly number[]): Named {
  if (row.filter((cell) => cell !== "").length < 2) return NONE;
  const find = (patterns: readonly RegExp[], not: readonly (number | null)[] = []) => {
    for (const pattern of patterns) {
      const at = row.findIndex((cell, column) => !not.includes(column) && !codes.includes(column) && cell.length < 80 && !cell.endsWith("?") && !NUMBERS.test(cell) && pattern.test(cell));
      if (at !== -1) return at;
    }
    return null;
  };
  const question = find(QUESTION);
  const yesNo = row.findIndex((cell, column) => column !== question && cell.length < 80 && YES_NO.test(cell));
  if (yesNo !== -1) return { question, choice: yesNo, answer: find([ANSWER, REMARK], [question, yesNo]) };
  const answer = find([ANSWER], [question]);
  // "Answer" with "Comments" after it: the first is the short answer, the second says more.
  const more = answer === null ? null : find([REMARK, ANSWER], Array.from({ length: answer + 1 }, (_, column) => column).concat(question ?? []));
  return more === null ? { question, choice: null, answer: answer ?? find([REMARK], [question]) } : { question, choice: answer, answer: more };
}
const size = (named: Named): number => [named.question, named.choice, named.answer].filter((one) => one !== null).length;
/** The row that names the columns: of the first ones, the one that names most. A form may repeat it over every section. */
export function headerAt(rows: Rows): number {
  let [best, most] = [-1, 0];
  const codes = codeColumns(rows);
  rows.slice(0, 60).forEach((row, at) => {
    const named = namesIn(row, codes);
    // "Notes" or "Description" alone could be anything.
    if (size(named) > most && (size(named) > 1 || named.question !== null || row.some((cell) => ANSWER.test(cell)))) [best, most] = [at, size(named)];
  });
  if (best !== -1) return best;
  // A plain list may open with a cell that only names it.
  const first = rows.findIndex((row) => row.some((cell) => cell !== ""));
  return first !== -1 && LISTED.test(rows[first]!.join("")) ? first : -1;
}

/** The question column by its heading, else the one that reads most like questions. Undefined when no column has any text. */
export function findColumns(rows: Rows): Columns | undefined {
  const width = Math.min(WIDEST, Math.max(0, ...rows.map((row) => row.length)));
  const named = namesIn(rows[headerAt(rows)] ?? [], codeColumns(rows));
  const taken = [named.choice, named.answer];
  const score = (column: number) => (taken.includes(column) ? 0 : rows.reduce((sum, row) => sum + ((row[column] ?? "").endsWith("?") ? 200 : 0) + Math.min(120, (row[column] ?? "").length), 0));
  const best = Array.from({ length: width }, (_, column) => column).reduce<number | undefined>((top, column) => (score(column) > (top === undefined ? 0 : score(top)) ? column : top), undefined);
  const question = named.question ?? best;
  return question === undefined ? undefined : { ...named, question };
}

export interface Asked {
  readonly row: number;
  readonly section: string;
  readonly question: string;
  readonly before: string | null;
  readonly also: readonly Beside[];
  readonly choice: Choice;
  readonly answer: string;
}
export function choiceOf(text: string): Choice {
  const word = text.trim().toLowerCase().replace(/[.!]$/, "");
  if (/^(y|yes|compliant|met|true)$/.test(word)) return "Yes";
  if (/^(n|no|non[- ]?compliant|not met|false)$/.test(word)) return "No";
  if (/^(partly|partial|partially|partially compliant)$/.test(word)) return "Partly";
  return /^(n\/?a|not applicable)$/.test(word) ? "N/A" : null;
}
/** How a question starts when it is told and not asked. */
const TOLD = /^(please|describe|explain|list|provide|state|specify|detail|outline|give|name|confirm|attach|summari[sz]e|indicate|identify)\b/i;
/** What a form prints in an empty Yes/No cell. */
const PROMPT = /^(yes\s*\/\s*no.*|y\s*\/\s*n.*|(please )?(select|choose|pick)\b.*|(please )?(insert|enter|type|write)\b.*\b(here|answer|response)\b.*|[-–—.…]+)$/i;
export const isPrompt = (cell: string): boolean => PROMPT.test(cell);
/** The column that numbers the questions, when one numbers most of them. */
function codesAt(rows: Rows, columns: Columns, from: number): number | undefined {
  const asked = rows.filter((row, at) => at >= from && /\p{L}{2}/u.test(row[columns.question] ?? ""));
  if (asked.length < 5) return undefined;
  return Array.from({ length: columns.question }, (_, column) => column).find((column) => asked.filter((row) => CODE.test(row[column] ?? "")).length >= asked.length * 0.8);
}
/** The questions of a table, in order. A row with one cell and no question mark heads the section below it. What the form fills in itself is left out. */
export function questionsOf(rows: Rows, columns: Columns, marks?: Marks): Asked[] {
  const headed = headerAt(rows);
  const header = rows[headed];
  const first = headed + 1;
  const codes = codesAt(rows, columns, first);
  const sections = header?.findIndex((cell, column) => column !== columns.question && SECTION.test(cell)) ?? -1;
  const target = columns.choice ?? columns.answer;
  const repeats = (row: readonly string[]) => target !== null && (header?.[target] ?? "") !== "" && row[target] === header![target];
  // A plain list has one cell a row all through, so there it says nothing.
  // Its top line may name the columns in words not known here, so that one doesn't count.
  const top = headed === -1 ? rows.findIndex((row) => row.some((cell) => cell !== "")) : headed;
  const wide = rows.some((row, at) => at > top && row.filter((cell) => cell !== "").length > 1);
  const noted = (header ?? []).flatMap((name, column) => (name === "" || [columns.question, columns.choice, columns.answer, sections, codes].includes(column) ? [] : [{ name: name.slice(0, 80), column }]));
  const out: Asked[] = [];
  let section = "";
  let before: string | null = null;
  rows.forEach((row, at) => {
    // The column names again, or for the first time, with the section's name where the questions have none of their own.
    if (repeats(row)) {
      const name = (row[columns.question] ?? "") === "" ? row.find((cell) => cell !== "") : undefined;
      if (name !== undefined && name !== row[target!]) [section, before] = [name, null];
      return;
    }
    // Above the column names stands an introduction, unless the form numbers what is there.
    if (at < first && !(codes !== undefined && CODE.test(row[codes] ?? ""))) return;
    if ([columns.choice, columns.answer].some((column) => column !== null && marks?.formula(at, column))) return;
    const question = row[columns.question] ?? "";
    const filled = row.filter((cell) => cell !== "");
    // A column of sections may name each once, over merged cells.
    if (sections !== -1 && (row[sections] ?? "") !== "" && row[sections] !== section && filled.length > 1) [section, before] = [row[sections]!, null];
    if (question === "" || !/\p{L}{2}/u.test(question)) {
      const text = filled.find((cell) => /\p{L}{2}/u.test(cell));
      if (filled.length === 1 && text !== undefined && text.length < 120) section = text;
      return;
    }
    const heading = question.length < 80 && !/[?.:]$/.test(question) && !TOLD.test(question);
    // A single short cell among fuller rows, or between numbered ones, is a heading and not a question.
    if (wide && filled.length === 1 && heading) {
      section = question;
      before = null;
      return;
    }
    const said = columns.choice === null ? "" : (row[columns.choice] ?? "");
    const choice = choiceOf(said);
    // "No, planned for 2027" isn't one of the choices, and is still part of the answer.
    const words = [choice === null && !isPrompt(said) ? said : "", columns.answer === null ? "" : (row[columns.answer] ?? "")];
    const also = noted.flatMap(({ name, column }) => ((row[column] ?? "") === "" ? [] : [{ name, text: row[column]!.length > LONGEST.beside ? `${row[column]!.slice(0, LONGEST.beside - 1)}…` : row[column]! }])).slice(0, 4);
    out.push({ row: at, section, question, before, also, choice, answer: words.filter((one) => one !== "").join("\n") });
    before = question;
  });
  return out;
}

// ── Out again ───────────────────────────────────────────────────────────────

/** A cell that a spreadsheet would run as a formula gets the mark that makes it text. The words came from outside, or from a model. */
const inert = (cell: string): string => (/^[=+\-@\t]/.test(cell) && !/^-?\d+([.,]\d+)?%?$/.test(cell) ? `'${cell}` : cell);
const csvCell = (cell: string): string => (/[",\r\n;\t]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
export const toCsv = (rows: Rows): string => `\uFEFF${rows.map((row) => row.map((cell) => csvCell(inert(cell))).join(",")).join("\r\n")}\r\n`;

export interface Out {
  readonly row: number;
  readonly choice: Choice;
  readonly answer: string;
}
/** The rows whose short-answer cell takes words too: the form doesn't call it Yes/No, and gives the cell no list. */
export function looseOf(rows: Rows, columns: Columns, marks: Marks | undefined, asked: readonly Asked[]): number[] {
  const { choice } = columns;
  if (choice === null || YES_NO.test(rows[headerAt(rows)]?.[choice] ?? "yes/no")) return [];
  return asked.filter((one) => marks?.options(one.row, choice) === undefined).map((one) => one.row);
}
/** What goes in the two cells of an answer. Words with no Yes or No go in the first when it takes them. */
export function placed(one: Out, columns: Columns, loose: readonly number[]): { choice: string; answer: string } {
  if (columns.choice === null) return { choice: "", answer: joined(one) };
  return one.choice === null && loose.includes(one.row) ? { choice: one.answer, answer: "" } : { choice: one.choice ?? "", answer: one.answer };
}
/** Where the answers go when the form has no column for them: the first free one, and the row for its heading, if any. */
export const newColumn = (rows: Rows): { column: number; row: number } => ({ column: Math.max(1, ...rows.map((row) => row.length)), row: headerAt(rows) });

/** The original rows with the answers in their columns; new ones at the end where the form had none. */
export function fillRows(rows: Rows, columns: Columns, loose: readonly number[], out: readonly Out[]): Rows {
  const { column: width, row: headed } = newColumn(rows);
  const answerAt = columns.answer ?? width;
  const by = new Map(out.map((one) => [one.row, one]));
  return rows.map((row, at) => {
    const next = Array.from({ length: Math.max(width, answerAt + 1) }, (_, column) => row[column] ?? "");
    if (at === headed && columns.answer === null) next[answerAt] = "Answer";
    const one = by.get(at);
    if (one === undefined) return next;
    const { choice, answer } = placed(one, columns, loose);
    if (columns.choice !== null) next[columns.choice] = choice;
    next[answerAt] = answer;
    return next;
  });
}
/** Choice and words in one cell, for a form without a Yes/No column. */
export const joined = (one: { choice: Choice; answer: string }): string => (one.choice === null ? one.answer : one.answer.trim() === "" ? one.choice : new RegExp(`^${one.choice}\\b`, "i").test(one.answer) ? one.answer : `${one.choice}. ${one.answer}`);

/** The answers from the first question's row to the last, a line per row, so pasting at the first row lines every one up. `cells` gives a row's cells, side by side. */
export function columnsOf(out: readonly Out[], cells: (one: Out) => readonly string[]): string {
  const rows = out.map((one) => one.row);
  const [first, last] = [Math.min(...rows), Math.max(...rows)];
  const by = new Map(out.map((one) => [one.row, one]));
  return Array.from({ length: last - first + 1 }, (_, at) =>
    cells(by.get(first + at) ?? { row: first + at, choice: null, answer: "" })
      .map(inert)
      .map((cell) => (/["\n\t]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
      .join("\t"),
  ).join("\n");
}
export const outOf = (items: readonly Item[], ready: (item: Item) => boolean): Out[] => items.map((item) => (ready(item) && !isBlank(item) ? { row: item.row, choice: item.choice, answer: item.answer } : { row: item.row, choice: null, answer: "" }));
