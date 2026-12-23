/** A questionnaire as rows and columns: reading pasted cells and CSV, finding the questions, and putting answers back beside them. */
import { type Choice, type Columns, type Item, isBlank } from "./rules";

export type Rows = string[][];
export interface Read {
  readonly name: string;
  readonly rows: Rows;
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

const HEADER = {
  question: /^(security |control |vendor |assessment )?(question|requirement|query|control|criteri|description|item description|enquiry)/i,
  choice: /(yes|y)\s*[/|,]?\s*(or )?\s*(no|n)\b|^compl(iant|iance|y)\b|^(in place|met)\??$/i,
  answer: /^(vendor |supplier |bidder |tenderer |your |applicant |company )?(answer|response|reply|comment|explanation|detail|narrative|supporting|notes?)/i,
};
const headerAt = (rows: Rows): number => {
  const wide = rows.slice(0, 20).findIndex((row) => row.length > 1 && row.some((cell) => cell.length < 80 && !cell.endsWith("?") && HEADER.question.test(cell)));
  if (wide !== -1) return wide;
  // A plain list may open with a cell that only names it.
  const first = rows.findIndex((row) => row.some((cell) => cell !== ""));
  return first !== -1 && /^(security |vendor )?(questions?|requirements?|quer(y|ies)|enquir(y|ies)):?$/i.test(rows[first]!.join("")) ? first : -1;
};

/** The question column by its heading, else the one that reads most like questions. Undefined when no column has any text. */
export function findColumns(rows: Rows): Columns | undefined {
  const width = Math.min(WIDEST, Math.max(0, ...rows.map((row) => row.length)));
  const header = rows[headerAt(rows)];
  const named = (pattern: RegExp, not: readonly (number | null)[] = []) => {
    const at = header?.findIndex((cell, column) => !not.includes(column) && cell.length < 80 && pattern.test(cell)) ?? -1;
    return at === -1 ? null : at;
  };
  const score = (column: number) => rows.reduce((sum, row) => sum + ((row[column] ?? "").endsWith("?") ? 200 : 0) + Math.min(120, (row[column] ?? "").length), 0);
  const best = Array.from({ length: width }, (_, column) => column).reduce<number | undefined>((top, column) => (score(column) > (top === undefined ? 0 : score(top)) ? column : top), undefined);
  const question = named(HEADER.question) ?? best;
  if (question === undefined) return undefined;
  const choice = named(HEADER.choice, [question]);
  return { question, choice, answer: named(HEADER.answer, [question, choice]) };
}

export interface Asked {
  readonly row: number;
  readonly section: string;
  readonly question: string;
  readonly before: string | null;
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
const PROMPT = /^(yes\s*\/\s*no.*|y\s*\/\s*n.*|(please )?(select|choose|pick)\b.*|[-–—.…]+)$/i;
/** The questions of a table, in order. A row with one cell and no question mark heads the section below it. */
export function questionsOf(rows: Rows, columns: Columns): Asked[] {
  const first = headerAt(rows) + 1;
  // A plain list has one cell a row all through, so there it says nothing.
  const wide = rows.some((row, at) => at >= first && row.filter((cell) => cell !== "").length > 1);
  const out: Asked[] = [];
  let section = "";
  let before: string | null = null;
  rows.forEach((row, at) => {
    if (at < first) return;
    const question = row[columns.question] ?? "";
    const filled = row.filter((cell) => cell !== "");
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
    const words = [choice === null && !PROMPT.test(said) ? said : "", columns.answer === null ? "" : (row[columns.answer] ?? "")];
    out.push({ row: at, section, question, before, choice, answer: words.filter((one) => one !== "").join("\n") });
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
/** The original rows with the answers in their columns; new ones at the end where the form had none. */
export function fillRows(rows: Rows, columns: Columns, out: readonly Out[]): Rows {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const answerAt = columns.answer ?? width;
  const headed = headerAt(rows);
  const by = new Map(out.map((one) => [one.row, one]));
  return rows.map((row, at) => {
    const next = Array.from({ length: Math.max(width, answerAt + 1) }, (_, column) => row[column] ?? "");
    if (at === headed && columns.answer === null) next[answerAt] = "Answer";
    const one = by.get(at);
    if (one === undefined) return next;
    if (columns.choice === null) next[answerAt] = joined(one);
    else {
      next[columns.choice] = one.choice ?? "";
      next[answerAt] = one.answer;
    }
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
