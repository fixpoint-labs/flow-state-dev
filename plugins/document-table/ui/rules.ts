/**
 * The rules that make the table worth trusting, shared by the server and the screens: where an
 * answer's words stand in a document, what is wrong with an answer, and what each cell counts as.
 * Nothing here is stored: a cell's state is worked out from what was asked, read and checked.
 */

export const KINDS = ["text", "date", "amount", "yesno"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_NAME: Record<Kind, string> = { text: "Text", date: "Date", amount: "Amount", yesno: "Yes or no" };

/** How many tables a user can have, documents a table, and questions a table. One table's reading is a model call per document. */
export const MOST = { tables: 50, documents: 50, questions: 20 } as const;
/** How many characters each may have. `file`: a document's name. */
export const LONGEST = { name: 80, question: 200, answer: 400, file: 200 } as const;

export interface Question {
  readonly id: string;
  readonly text: string;
  readonly kind: Kind;
}
export interface Table {
  readonly id: string;
  readonly name: string;
  readonly sample: boolean;
  readonly createdAt: number;
  readonly questions: readonly Question[];
}
/** What the model found in one version of the document, for one wording of the question. */
export interface Reading {
  /** `null`: the document doesn't say. */
  readonly answer: string | null;
  /** The words it came from, as the model gave them. */
  readonly quote: string;
  /** Where those words stand in the document's text. `null`: they weren't found there. */
  readonly at: { readonly start: number; readonly end: number; readonly page: number | null } | null;
  /** Why the model wasn't sure. Empty when it was. */
  readonly doubt: string;
  readonly asked: string;
  readonly version: string;
}
/** What the user said the answer is, and what they had in front of them. */
export interface Check {
  readonly answer: string | null;
  readonly read: string | null;
  readonly asked: string;
  readonly version: string;
}
export interface Cell {
  readonly reading: Reading | null;
  readonly check: Check | null;
  /** Set while a model reads this: by which run, since when, for which wording and which version. */
  readonly mark: { readonly run: string; readonly at: number; readonly asked: string; readonly version: string } | null;
  /** Why the last reading gave no answer. */
  readonly trouble: string | null;
}
export interface Document {
  readonly id: string;
  readonly table: string;
  readonly name: string;
  readonly addedAt: number;
  /** Changes with the document's text. */
  readonly version: string;
  readonly pages: number | null;
  /** Pages that are pictures, with no words to read. */
  readonly scans: number;
  /** The type of the file the user added, `null` for a made-up one. A PDF ({@link PDF}) is kept, to open. */
  readonly file: string | null;
  readonly cells: Readonly<Record<string, Cell>>;
}
export const PDF = "application/pdf";
export const NO_CELL: Cell = { reading: null, check: null, mark: null, trouble: null };

/** What a table is called until the user names it. */
export const NEW = "New table";

/** A refusal the user reads. */
export class Refused extends Error {}

/** What a question asks, as an answer remembers it. Case and spacing don't make it another question. */
export const askedOf = (question: Question): string => `${question.kind}:${oneLine(question.text).toLowerCase()}`;
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

// --- Finding an answer's words in the document --------------------------------------------------

const PAGE_MARK = /^\[page (\d+)(?::[^\]\n]*)?\]$/gm;

type Line = { readonly start: number; readonly text: string };
/** Each page's lines that hold words, and which of them are its running header or footer: at the edge of most pages, or of three, but for the page number in it. */
function pagesOf(text: string): { lines: Line[]; running: Line[] }[] {
  const marks = [...text.matchAll(PAGE_MARK)];
  const pages = marks.map((mark, index) => {
    const lines: Line[] = [];
    let start = mark.index + mark[0].length;
    for (const line of text.slice(start, marks[index + 1]?.index ?? text.length).split("\n")) {
      if (line.trim() !== "") lines.push({ start, text: line });
      start += line.length + 1;
    }
    return lines;
  });
  // Only page numbers may differ: "Rent £1,200" on one page and "Rent £1,300" on the next are what those pages say.
  const bare = (line: Line, page: number): string => oneLine(line.text).replace(/(?<![\d.,])\d+(?![\d.,]*\d)/g, (said) => (Math.abs(Number(said) - page) <= 3 || Number(said) === pages.length ? "#" : said));
  const edges = pages.map((lines) => (lines.length <= 2 * EDGE ? lines : [...lines.slice(0, EDGE), ...lines.slice(-EDGE)]));
  const on = new Map<string, number>();
  for (const [index, lines] of edges.entries()) for (const said of new Set(lines.map((line) => bare(line, index + 1)))) on.set(said, (on.get(said) ?? 0) + 1);
  return pages.map((lines, index) => ({ lines, running: edges[index]!.filter((line) => on.get(bare(line, index + 1))! >= Math.min(3, Math.max(2, Math.floor(pages.length / 2) + 1))) }));
}
/** How many lines a running header or footer can take. */
const EDGE = 4;

/** `text` as {@link locate} compares it: letters, digits and the marks that change a figure, each with its place. PDFs break lines, hyphens and spaces anywhere, so none of those count. */
function essence(text: string, marks: boolean, without: readonly Line[] = []): { said: string; places: number[] } {
  const skip = new Set<number>();
  const drop = (from: number, length: number) => {
    for (let at = 0; at < length; at += 1) skip.add(from + at);
  };
  if (marks) for (const mark of text.matchAll(PAGE_MARK)) drop(mark.index, mark[0].length);
  for (const line of without) drop(line.start, line.text.length);
  let said = "";
  const places: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (skip.has(at)) continue;
    const char = text[at]!;
    const kept = /[\p{L}\p{N}%$€£¥]/u.test(char) || (/[.,]/.test(char) && /\d/.test(text[at - 1] ?? "") && /\d/.test(text[at + 1] ?? ""));
    if (!kept) continue;
    for (const one of char.normalize("NFKC").toLowerCase()) {
      said += one;
      places.push(at);
    }
  }
  return { said, places };
}

const digit = (char: string | undefined): boolean => char !== undefined && /\d/.test(char);

/** Where `quote` stands in `text`, word for word. Spacing, line breaks, hyphens and quote marks make no difference; a figure must be whole. */
export function locate(text: string, quote: string): { start: number; end: number; page: number | null } | null {
  const wanted = essence(quote, false).said;
  if (wanted.length < 3) return null;
  const within = (without?: readonly Line[]) => whole(text, quote, wanted, essence(text, true, without));
  // A sentence that runs over a page's end has the page's footer and the next one's header in its middle.
  return within() ?? within(pagesOf(text).flatMap((page) => page.running));
}
function whole(text: string, quote: string, wanted: string, { said, places }: { said: string; places: number[] }): { start: number; end: number; page: number | null } | null {
  for (let from = said.indexOf(wanted); from !== -1; from = said.indexOf(wanted, from + 1)) {
    const start = places[from]!;
    const end = places[from + wanted.length - 1]! + 1;
    // "5 days" doesn't stand in "15 days", nor "1,200" in "1,200,000".
    if (digit(wanted[0]) && /\d[.,]?$/.test(text.slice(Math.max(0, start - 2), start))) continue;
    // Nor "500 EUR" in "1 500 EUR", where a space sets the thousands apart.
    if (/^\d{3}(?!\d)/.test(quote.trim()) && /\d[\s\u00a0\u202f'’]$/.test(text.slice(Math.max(0, start - 2), start))) continue;
    if (digit(wanted.at(-1)) && /^[.,]?\d/.test(text.slice(end, end + 2))) continue;
    return { start, end, page: pageAt(text, start) };
  }
  return null;
}

/** Every place `words` stands in `text`, for the user's own search. Spacing, line breaks and hyphens make no difference. */
export function findAll(text: string, words: string): { start: number; end: number }[] {
  const wanted = essence(words, false).said;
  // "§ 7" and "(b)" are mostly signs, which don't count above: those are looked for as they were typed.
  if (wanted.length < 2 && words.trim().length < 2) return [];
  if (wanted.length < 2) return [...text.matchAll(new RegExp([...words.replace(/\s/g, "")].map((one) => one.replace(/[.*+?^${}()|[\]\\\/]/u, "\\$&")).join("\\s*"), "giu"))].slice(0, 500).map((one) => ({ start: one.index, end: one.index + one[0].length }));
  const { said, places } = essence(text, true);
  const found: { start: number; end: number }[] = [];
  for (let from = said.indexOf(wanted); from !== -1 && found.length < 500; from = said.indexOf(wanted, from + wanted.length)) found.push({ start: places[from]!, end: places[from + wanted.length - 1]! + 1 });
  return found;
}

function pageAt(text: string, at: number): number | null {
  let page: number | null = null;
  for (const mark of text.matchAll(PAGE_MARK)) {
    if (mark.index > at) break;
    page = Number(mark[1]);
  }
  return page;
}

const STAMP = /docusign envelope id|camscanner|scanned (?:with|by|using) /i;
/** How many of the document's pages are scans. One is still a scan with a header or a stamp printed over it. A page left blank on purpose isn't. */
export const scansIn = (text: string): number => pagesOf(text).filter(({ lines, running }) => lines.every((line) => STAMP.test(line.text) || (running.includes(line) && !/intentionally (?:left )?blank/i.test(line.text)))).length;

// --- Answers by kind ----------------------------------------------------------------------------

/** What an amount is for each of, at its end: "a month", "per 1,000 units", "/night", "each". A second amount or a condition after it is no part of it. */
const PER = /(?:(?:\s+(?:per|an?|for (?:each|every))\s+|\s*\/\s*)(?<of>(?:\d[\d,]*\s+)?(?!\d)WORD(?:[ -]WORD){0,3})|,?\s+(?<each>each))\.?$/.source.replaceAll("WORD", "(?!(?:or|and|plus|then|but|for|from|after|until|if|in|on|to|up|with)\\b)[\\p{L}²³]+");
const AT_END = new RegExp(PER, "iu");
/** An amount, and what it is for each of: "1,450 GBP a month" is "1,450 GBP" and "per month". */
export function partsOf(answer: string): { sum: string; per: string } {
  const said = oneLine(answer);
  const found = AT_END.exec(said);
  if (found === null) return { sum: said, per: "" };
  return { sum: said.slice(0, found.index), per: found.groups!.of === undefined ? "each" : `per ${found.groups!.of.toLowerCase()}` };
}
/** An amount's figure and currency, and what it is `per`, or `undefined` when it isn't one. */
export function amountOf(answer: string): { figure: number; currency: string; per: string } | undefined {
  const { sum, per } = partsOf(answer);
  const found = /^(-?[\d,]*\.?\d+)\s*([A-Z]{3}|%)?$/.exec(sum);
  if (found === null) return undefined;
  const figure = Number(found[1]!.replace(/,/g, ""));
  return Number.isFinite(figure) ? { figure, currency: found[2] ?? "", per } : undefined;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A real calendar date, or month, written 2027-03-01 or 2027-03. */
export function dateOf(answer: string): { year: number; month: number; day: number | null } | undefined {
  const found = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(answer.trim());
  if (found === null) return undefined;
  const [year, month, day] = [Number(found[1]), Number(found[2]), found[3] === undefined ? null : Number(found[3])];
  if (month < 1 || month > 12) return undefined;
  if (day !== null && (day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate())) return undefined;
  return { year, month, day };
}

/** An answer as it is read on screen. */
export function shown(answer: string, kind: Kind): string {
  if (kind === "date") {
    const date = dateOf(answer);
    return date === undefined ? answer : `${date.day === null ? "" : `${date.day} `}${MONTHS[date.month - 1]} ${date.year}`;
  }
  if (kind === "amount") {
    const amount = amountOf(answer);
    if (amount === undefined) return answer;
    const cents = Number.isInteger(amount.figure) ? 0 : 2;
    const figure = amount.figure.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: Math.max(cents, 4) });
    const sum = amount.currency === "" ? figure : amount.currency === "%" ? `${figure}%` : `${figure} ${amount.currency}`;
    return amount.per === "" ? sum : `${sum} ${amount.per}`;
  }
  return answer;
}

/** What the user typed, put the way the kind is kept. Refused when it can't be read as that kind. */
export function typed(text: string, kind: Kind): string | null {
  const said = oneLine(text);
  if (said === "") return null;
  if (said.length > LONGEST.answer) throw new Refused(`Keep an answer to ${LONGEST.answer} characters.`);
  if (kind === "yesno") {
    if (/^y(es)?$/i.test(said)) return "Yes";
    if (/^no?$/i.test(said)) return "No";
    throw new Refused("Answer yes or no, or leave it empty for not stated.");
  }
  if (kind === "amount") {
    const { sum, per } = partsOf(said);
    const upper = sum.toUpperCase().replace(/^([A-Z]{3})\s*(.+)$/, "$2 $1").replace(/^([$€£])\s*(.+)$/, (_all, sign: string, rest: string) => `${rest} ${{ $: "USD", "€": "EUR", "£": "GBP" }[sign]}`);
    // Commas only between thousands: "12,50" would become 1250. And "1.250 EUR" may be either; "4.125%" and "0.125" can't.
    if (amountOf(upper) === undefined || !/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?(\s*([A-Z]{3}|%))?$/.test(upper) || /^-?0*[1-9]\d*\.\d{3}(\s*[A-Z]{3})?$/.test(upper)) throw new Refused("Write an amount like 12,500.50 USD, 90 GBP per month or 4.5%.");
    return `${upper.replace(/,/g, "")}${per === "" ? "" : ` ${per}`}`;
  }
  if (kind === "date") {
    if (dateOf(said) !== undefined) return said;
    const words = /^(?:(\d{1,2}) )?([a-z]{3})[a-z]* (\d{4})$/i.exec(said);
    const month = words === null ? -1 : MONTHS.findIndex((name) => name.toLowerCase() === words[2]!.toLowerCase());
    const iso = month === -1 ? "" : `${words![3]}-${String(month + 1).padStart(2, "0")}${words![1] === undefined ? "" : `-${words![1].padStart(2, "0")}`}`;
    if (dateOf(iso) === undefined) throw new Refused("Write a date like 1 Mar 2027 or 2027-03-01.");
    return iso;
  }
  return said;
}

const SCALES: readonly (readonly [RegExp, number])[] = [
  [/^(?:thousand|k)$/i, 1e3],
  [/^(?:mil+iard|b)/i, 1e9],
  [/^lakh/i, 1e5],
  [/^(?:mi|ml|mn|m$)/i, 1e6],
  [/^crore/i, 1e7],
];
/** Every figure in `text`, however its thousands are set apart: 12,500.00 and 12 500 and 12.500,00, 12,50,000 as in India, and 3.2 million. */
const figures = (text: string): number[] =>
  [...text.matchAll(/(?:(\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?(?!\d))|\d{1,3}(?:([,.'\s\u2019])\d{3})(?:\2\d{3})*(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d+)?)(?:[\s-]?(thousand|lakhs?|mil+iard[a-z]*|million[a-z]*|millones|milion[ei]|mio|mln|mn|crores?|billion|bn)\b|([km])\b)?/gi)].flatMap(([all, indian, apart, word, letter]) => {
    const unit = word ?? letter;
    const said = unit === undefined ? all : all.slice(0, -unit.length).replace(/[\s-]$/, "");
    const scale = unit === undefined ? 1 : SCALES.find(([name]) => name.test(unit))![1];
    const whole = indian !== undefined ? said.replace(/,/g, "") : apart === undefined ? said : said.split(apart).join("");
    const figure = Number(whole.replace(",", "."));
    // "1.250" may also be one and a quarter.
    return (apart === "." || apart === "," ? [figure, Number(said.replace(",", "."))] : [figure]).map((one) => (scale === 1 ? one : Math.round(one * scale * 100) / 100));
  });

const NAMED: readonly (readonly [RegExp, string])[] = [
  [/€|\beuros?\b/i, "EUR"],
  [/£|\bpounds?\b/i, "GBP"],
];
const DOLLARS = ["USD", "CAD", "AUD", "NZD"];
/** Whether `quote` names other currencies and not this one. */
const isOtherCurrency = (currency: string, quote: string): boolean => {
  // A code may stand right against its figure, as in "EUR500".
  const named = [...quote.matchAll(/(?<![A-Z])(?:USD|EUR|GBP|CAD|AUD|CHF|SEK|NOK|DKK|JPY|INR|NZD)(?![A-Z])/g)].map(([code]) => code);
  for (const [words, code] of NAMED) if (words.test(quote)) named.push(code);
  // A bare "$" may be any of them.
  if (/\$|\bdollars?\b/i.test(quote) && !named.some((one) => DOLLARS.includes(one))) named.push(...DOLLARS);
  return currency !== "" && currency !== "%" && named.length > 0 && !named.includes(currency);
};

/** -500, -£500 and -GBP 500. A dash with a space after it is only a dash. */
const NEGATIVE = /(?<![\w)])[-\u2212](?:[€£$]|[A-Z]{3}\s?)?\d[\d.,]*/g;
const PERCENTAGE = /\d+(?:[.,]\d+)?\s*\)?\s*(?:%|per\s?cent|pct|pro[zc]ent)/gi;

/** The months as `languages` write them after a day, whole or cut short. */
const monthsIn = (languages: readonly string[], month: "long" | "short"): (readonly [string, number])[] =>
  languages
    .flatMap((language) => {
      const written = new Intl.DateTimeFormat(language, { day: "numeric", month, timeZone: "UTC" });
      return MONTHS.map((_name, at) => [written.formatToParts(Date.UTC(2024, at, 1)).find((part) => part.type === "month")!.value.toLowerCase().replace(/\.$/, ""), at + 1] as const);
    })
    .filter(([name]) => /^\p{L}+$/u.test(name));
const ELSEWHERE = ["fr", "de", "es", "it", "pt", "nl", "da", "nb", "sv", "fi", "pl"];
const PLAIN = [...monthsIn(["en", ...ELSEWHERE], "long"), ...monthsIn(["en"], "short"), ["sept", 9] as const];
const SHORT = monthsIn(ELSEWHERE, "short");
const MONTH_OF = new Map([...SHORT, ...PLAIN]);
const oneOf = (names: readonly (readonly [string, number])[]): string => `(?:${[...new Set(names.map(([name]) => name))].sort((a, b) => b.length - a.length).join("|")})\\.?`;
const MONTH = oneOf([...PLAIN, ...SHORT]);
/** With no day beside it, "set 2026" and "out of 2025" are English, not September and October. */
const MONTH_ALONE = oneOf(PLAIN);
const monthOf = (name: string): number => MONTH_OF.get(name.toLowerCase().replace(/\.$/, "")) ?? 0;
/** 31 March 2027, 31st day of March, 2027, 31-Mar-27 · March 31, 2027 · March 2027 · 31.03.2027, 3/31/27 · 2027-03-31 · 03/2027 */
const WRITTEN = [
  new RegExp(`(?<!\\d)(?<day>\\d{1,2})(?:st|nd|rd|th|er|[º°])?[).]?(?:\\s*\\([^)]*\\))?(?:\\s+day)?(?:\\s+(?:of|de))?[\\s./-]*\\b(?<name>${MONTH})(?:\\s+de)?[\\s,./-]*(?<year>\\d{4}|\\d{2})(?!\\d)`, "gi"),
  new RegExp(`\\b(?<name>${MONTH})\\s*(?<day>\\d{1,2})(?:st|nd|rd|th)?[\\s,]+(?<year>\\d{4})(?!\\d)`, "gi"),
  new RegExp(`\\b(?<name>${MONTH_ALONE})[\\s,/-]*(?:(?:of|de)\\s+)?(?<year>\\d{4})(?!\\d)`, "gi"),
  /(?<!\d)(?<day>\d{1,2})\s?\.\s?(?<month>\d{1,2})\s?\.\s?(?<year>\d{4}|\d{2})(?!\d)/g,
  /(?<!\d)(?<day>\d{1,2})(?<sign>[/-])(?<month>\d{1,2})\k<sign>(?<year>\d{4}|\d{2})(?!\d)/g,
  // The same with the month first, as in the United States. Which of the two it is, the model has to say.
  /(?<!\d)(?<month>\d{1,2})(?<sign>[/-])(?<day>\d{1,2})\k<sign>(?<year>\d{4}|\d{2})(?!\d)/g,
  /(?<!\d)(?<year>\d{4})[./-](?<month>\d{1,2})[./-](?<day>\d{1,2})(?!\d)/g,
  /(?<![\d./-])(?<month>\d{1,2})[./-](?<year>\d{4})(?!\d)/g,
];
/** Every date `quote` writes out. Its parts are taken together: a notice of 5 days lends no month to a year beside it. */
const datesIn = (quote: string): { year: number; month: number; day: number | null }[] =>
  WRITTEN.flatMap((written) =>
    [...quote.matchAll(written)].map(({ groups }) => {
      const { year, month, name, day } = groups!;
      return { year: Number(year) + (year!.length === 2 ? 2000 : 0), month: name === undefined ? Number(month) : monthOf(name), day: day === undefined ? null : Number(day) };
    }),
  );

const SLASHED = /(?<!\d)(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(?!\d|\/\d)/g;
/** What is unsure about a `date` that its quote writes as 03/04/2026: the 3rd of April, or the 4th of March. Empty when the quote or the document's other dates settle it. */
export function twoWays(date: string, quote: string, text: string): string {
  const read = dateOf(date);
  if (read === undefined || read.day === null || read.day > 12 || read.day === read.month) return "";
  const written = [...quote.matchAll(SLASHED)].filter(([, one, , other, year]) => [`${read.day} ${read.month}`, `${read.month} ${read.day}`].includes(`${Number(one)} ${Number(other)}`) && read.year % 100 === Number(year) % 100);
  if (written.length === 0) return "";
  // Written out beside it, it is settled.
  if (datesIn(quote.replace(SLASHED, " ")).some((one) => one.year === read.year && one.month === read.month && one.day === read.day)) return "";
  // Written with the same sign: a part number like 25-10-2024 says nothing about 03/04/2026.
  const others = [...text.matchAll(SLASHED)].filter(([, , sign]) => sign === written[0]![2]).map(([, one, , other]) => [Number(one), Number(other)] as const);
  const dayFirst = others.some(([one, other]) => one > 12 && one <= 31 && other <= 12);
  const monthFirst = others.some(([one, other]) => other > 12 && other <= 31 && one <= 12);
  const [say, turned] = [shown(date, "date"), shown(`${read.year}-${String(read.day).padStart(2, "0")}-${String(read.month).padStart(2, "0")}`, "date")];
  if (dayFirst === monthFirst) return `${written[0]![0]} can be ${say} or ${turned}, and the document's other dates don't settle which.`;
  if ((Number(written[0]![1]) === read.day) === dayFirst) return "";
  return `The document's other dates put the ${dayFirst ? "day" : "month"} first, which would make this ${turned}.`;
}

const PERIODS: readonly RegExp[] = [/\b(?:hour|hourly)\b/i, /\b(?:day|daily|diem)\b/i, /\b(?:week|weekly)\b/i, /\b(?:month|monthly|pcm)\b/i, /\b(?:quarter|quarterly)\b/i, /\b(?:year|yearly|annum|annual|annually)\b|\bp\.?a\b/i];
/** Whether `per` is a period, and `quote` names others and not this one. */
const isOtherPeriod = (per: string, quote: string): boolean => {
  const mine = PERIODS.find((period) => period.test(per));
  return mine !== undefined && !mine.test(quote) && PERIODS.some((period) => period.test(quote));
};

/** Whether the figures of a date or an amount stand in the quoted words. Anything else was worked out from them. */
export function isQuoted(answer: string, quote: string, kind: Kind): boolean {
  if (kind === "amount") {
    const amount = amountOf(answer);
    // 5% isn't 5 USD, nor the other way round.
    const said = amount?.currency === "%" ? (quote.match(PERCENTAGE) ?? []).join(" ") : quote.replace(PERCENTAGE, " ");
    // A credit of 500 may be said as -500, but -500 isn't 500.
    const figured = figures(amount !== undefined && amount.figure > 0 ? said.replace(NEGATIVE, " ") : said);
    return amount !== undefined && figured.includes(Math.abs(amount.figure)) && !isOtherCurrency(amount.currency, quote) && !isOtherPeriod(amount.per, quote);
  }
  if (kind === "date") {
    const date = dateOf(answer);
    return date !== undefined && datesIn(quote).some((one) => one.year === date.year && one.month === date.month && (date.day === null || one.day === date.day));
  }
  return true;
}

// --- What a cell counts as ----------------------------------------------------------------------

/** After this long without an answer, whoever was reading has gone. */
export const GIVEN_UP = 4 * 60_000;

export type State =
  /** Nothing has read this yet, or not since its document or question changed. */
  | { readonly kind: "open" }
  | { readonly kind: "reading" }
  | { readonly kind: "failed"; readonly why: string }
  /** An answer with its words behind it, that nobody has checked. */
  | { readonly kind: "unchecked" }
  /** An answer nobody should lean on before looking. */
  | { readonly kind: "look"; readonly why: string }
  | { readonly kind: "checked"; readonly changed: boolean };

/** What the answer reads like, whatever its state. `undefined`: there is none. `null`: not stated. */
export function answerOf(cell: Cell): string | null | undefined {
  const { reading, check } = cell;
  if (check === null) return reading === null ? undefined : reading.answer;
  // Your correction stands for as long as the document reads the way it did when you made it.
  return reading === null || reading.answer === check.read ? check.answer : reading.answer;
}

/** Whether two answers say the same: 500 GBP and 500.00 GBP do. */
export function isSame(one: string | null, other: string | null, kind: Kind): boolean {
  const [left, right] = [one, other].map((answer) => (kind === "amount" && answer !== null ? amountOf(answer) : undefined));
  return left !== undefined && right !== undefined ? left.figure === right.figure && left.currency === right.currency && left.per === right.per : one === other;
}

/** What is wrong with a reading on its own. Empty: nothing. */
export function doubtOf(reading: Reading, kind: Kind): string {
  if (reading.answer === null) return reading.doubt;
  if (reading.at === null) return "The words given for this answer weren't found in the document.";
  if (reading.doubt !== "") return reading.doubt;
  if (kind === "amount" && amountOf(reading.answer) === undefined) return "This isn't a single amount.";
  if (kind === "date" && dateOf(reading.answer) === undefined) return "This isn't a single date.";
  if (!isQuoted(reading.answer, reading.quote, kind)) return "Worked out from the document, not quoted from it.";
  return "";
}

/** Whether the cell's answer is to this wording of the question and this version of the document. */
export const isCurrent = (cell: Cell, document: Document, question: Question): boolean => cell.reading !== null && cell.reading.asked === askedOf(question) && cell.reading.version === document.version;

export function stateOf(document: Document, question: Question, now: number): State {
  const cell = document.cells[question.id] ?? NO_CELL;
  const { reading, check } = cell;
  const { mark } = cell;
  // A mark for other words, or another version, is nobody reading this.
  if (mark !== null && now - mark.at < GIVEN_UP && mark.asked === askedOf(question) && mark.version === document.version) return { kind: "reading" };
  if (reading === null || !isCurrent(cell, document, question)) return cell.trouble === null ? { kind: "open" } : { kind: "failed", why: cell.trouble };
  if (check !== null) {
    if (check.version === document.version && check.asked === askedOf(question)) {
      if (check.read === reading.answer) return { kind: "checked", changed: !isSame(check.answer, reading.answer, question.kind) };
      return { kind: "look", why: `It was read again and now says something else. You had: ${check.answer === null ? "Not stated" : shown(check.answer, question.kind)}.` };
    }
    const what = check.version === document.version ? "question" : "document";
    if (reading.answer !== check.read) return { kind: "look", why: `The ${what} changed since you checked this. You had: ${check.answer === null ? "Not stated" : shown(check.answer, question.kind)}.` };
    return { kind: "look", why: `The ${what} changed since you checked this. The answer reads the same.` };
  }
  // An amendment is often a page signed and scanned in again, so even a plain answer may be out of date.
  const unseen = document.scans > 0 ? `${document.scans === 1 ? "One page is a scan" : `${document.scans} pages are scans`} and couldn't be read. ${reading.answer === null ? "The answer may be there." : "It may say something else there."}` : "";
  const doubt = doubtOf(reading, question.kind) || unseen;
  return doubt === "" ? { kind: "unchecked" } : { kind: "look", why: doubt };
}

export interface Counts {
  readonly cells: number;
  readonly checked: number;
  readonly look: number;
  readonly unchecked: number;
  readonly reading: number;
  readonly open: number;
  readonly failed: number;
}
export function count(questions: readonly Question[], documents: readonly Document[], now: number): Counts {
  const tally = { cells: 0, checked: 0, look: 0, unchecked: 0, reading: 0, open: 0, failed: 0 };
  for (const document of documents)
    for (const question of questions) {
      tally.cells += 1;
      tally[stateOf(document, question, now).kind] += 1;
    }
  return tally;
}

export type Spot = { readonly document: string; readonly question: string };
/** What is left to check: answers with something wrong first, then "not stated", then the rest, each in the table's order. */
export function queue(questions: readonly Question[], documents: readonly Document[], now: number): Spot[] {
  const ranks: [Spot[], Spot[], Spot[]] = [[], [], []];
  for (const document of documents)
    for (const question of questions) {
      const state = stateOf(document, question, now);
      const spot = { document: document.id, question: question.id };
      if (state.kind === "look") ranks[0].push(spot);
      else if (state.kind === "unchecked") ranks[answerOf(document.cells[question.id]!) === null ? 1 : 2].push(spot);
    }
  return ranks.flat();
}

/** The questions a model still has to answer for `document`, those that failed included. */
export const unanswered = (document: Document, questions: readonly Question[], now: number): Question[] => questions.filter((question) => ["open", "failed"].includes(stateOf(document, question, now).kind));

/** Documents in the order of their answers to `question`. Those without one come last, either way. */
export function sorted(documents: readonly Document[], question: Question | undefined, down: boolean): Document[] {
  if (question === undefined) return [...documents].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) * (down ? -1 : 1));
  const value = (document: Document): string | number | undefined => {
    const answer = answerOf(document.cells[question.id] ?? NO_CELL) ?? undefined;
    return answer !== undefined && question.kind === "amount" ? amountOf(answer)?.figure : answer;
  };
  return [...documents].sort((a, b) => {
    const [left, right] = [value(a), value(b)];
    if (left === undefined || right === undefined) return left === right ? 0 : left === undefined ? 1 : -1;
    const by = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
    return down ? -by : by;
  });
}

// --- Export -------------------------------------------------------------------------------------

/** One CSV field. A spreadsheet runs a field that starts like a formula, and these words come from other people's documents. */
export function csvField(text: string): string {
  const safe = /^\s*[=+\-@\t\r]/.test(text) && !/^-?[\d,.]+$/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const csv = (lines: readonly (readonly string[])[]): string => `\uFEFF${lines.map((line) => line.map(csvField).join(",")).join("\r\n")}\r\n`;
const STATE_WORDS = { open: "Not answered", reading: "Not answered", failed: "Not answered", unchecked: "Not checked", look: "Needs a look" } as const;
const stateWords = (state: State): string => (state.kind === "checked" ? (state.changed ? "Checked and changed by you" : "Checked by you") : STATE_WORDS[state.kind]);
const isAnswered = (state: State): boolean => state.kind === "checked" || state.kind === "look" || state.kind === "unchecked";

/** The table as it looks: one line per document, one column per question, and how many of its answers were checked and how many are marked. */
export function tableCsv(table: Table, documents: readonly Document[], now: number): string {
  return csv([
    ["Document", ...table.questions.map((question) => question.text), "Answers checked", "Answers to look at"],
    ...documents.map((document) => {
      const states = table.questions.map((question) => stateOf(document, question, now));
      return [
        document.name,
        ...table.questions.map((question, at) => (isAnswered(states[at]!) ? (answerOf(document.cells[question.id]!) ?? "Not stated") : "")),
        `${states.filter((state) => state.kind === "checked").length} of ${states.length}`,
        String(states.filter((state) => state.kind === "look").length),
      ];
    }),
  ]);
}
/** One line per answer, with the words behind it and whether anyone checked it. */
export function evidenceCsv(table: Table, documents: readonly Document[], now: number): string {
  return csv([
    ["Document", "Question", "Answer", "Status", "Note", "Words in the document", "Page"],
    ...documents.flatMap((document) =>
      table.questions.map((question) => {
        const state = stateOf(document, question, now);
        const cell = document.cells[question.id] ?? NO_CELL;
        const answered = isAnswered(state);
        return [
          document.name,
          question.text,
          answered ? (answerOf(cell) ?? "Not stated") : "",
          stateWords(state),
          state.kind === "look" || state.kind === "failed" ? state.why : "",
          answered && cell.reading?.at ? oneLine(cell.reading.quote) : "",
          answered ? String(cell.reading?.at?.page ?? "") : "",
        ];
      }),
    ),
  ]);
}
