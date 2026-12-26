/** CSV in and out: reading a file, guessing what its columns are, and writing the log to one. */
import { dayAt, dayOf, type Entry, oneLine, type RequestLine, type ThemeLine } from "./rules";

/** The rows of a CSV file, header first. Takes commas, semicolons or tabs, and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const mark = separatorOf(body);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((one) => one.trim() !== "")) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === mark) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      endRow();
    } else cell += char;
  }
  endRow();
  return rows;
}
/** The separator the first line uses most, outside quotes. */
function separatorOf(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "\n") break;
    else if (!quoted && char in counts) counts[char]! += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0];
}

export const FIELDS = ["text", "customer", "person", "email", "date"] as const;
export type Field = (typeof FIELDS)[number];
/** Which column each field is in, -1 for none. */
export type Columns = Readonly<Record<Field, number>>;

/** What the headers that support tools and forms write are called, the surest first. */
const NAMES: Readonly<Record<Field, readonly RegExp[]>> = {
  text: [/^(feedback|comments?|message|body|description|text|content|notes?|verbatim|response|request|details)$/, /(feedback|comment|message|description|body|verbatim|note|request|response)/, /(subject|title|summary)/],
  customer: [/^(company|customer|account|organi[sz]ation|org|client)$/, /(company|account|organi[sz]ation|customer|client)( name)?$/],
  person: [/^(name|full name|contact|requester|author|user|from|submitted by|person)$/, /(requester|contact|author|user|person|respondent)( name)?$/],
  email: [/^e ?mail( address)?$/, /e ?mail/],
  date: [/^(date|created|created at|submitted at|submitted|timestamp|when|day)$/, /(created|submitted|received|date|timestamp)/],
};
/** A first guess at the columns, from their names, and for the text from what is in them. */
export function guessColumns(rows: readonly string[][]): Columns {
  const heads = (rows[0] ?? []).map((head) => head.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  const used = new Set<number>();
  const pick = (field: Field): number => {
    for (const name of NAMES[field]) {
      const at = heads.findIndex((head, i) => !used.has(i) && name.test(head) && !(field !== "email" && /e ?mail/.test(head)) && !(field !== "date" && /\bid$/.test(head)));
      if (at !== -1) {
        used.add(at);
        return at;
      }
    }
    return -1;
  };
  const [email, date, text, customer, person] = [pick("email"), pick("date"), pick("text"), pick("customer"), pick("person")];
  if (text !== -1) return { text, customer, person, email, date };
  const sizes = heads.map((_, i) => (used.has(i) ? -1 : rows.slice(1, 51).reduce((sum, row) => sum + (row[i]?.length ?? 0), 0)));
  return { text: sizes.indexOf(Math.max(...sizes)), customer, person, email, date };
}

/** The rows as entries. In dates like 03/04/2026 the day comes first when any date of the file says so, and when none does, none of the unclear ones are taken. */
export function toEntries(rows: readonly string[][], columns: Columns): Entry[] {
  const cell = (row: readonly string[], field: Field) => (columns[field] === -1 ? "" : (row[columns[field]] ?? "").trim());
  const dates = rows.slice(1).map((row) => /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/.exec(cell(row, "date")));
  const dayFirst = dates.some((one) => one !== null && Number(one[1]) > 12) ? true : dates.some((one) => one !== null && Number(one[2]) > 12) ? false : undefined;
  return rows
    .slice(1)
    .map((row) => ({ text: cell(row, "text"), customer: oneLine(cell(row, "customer")), person: oneLine(cell(row, "person")), email: cell(row, "email"), date: dayOf(cell(row, "date"), dayFirst) }))
    .filter((entry) => entry.text !== "");
}

/** A spreadsheet runs a cell that starts like a formula, so such a text gets a quote mark in front. */
const tame = (value: string | number | null): string => (typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? ""));
const cellOf = (value: string | number | null): string => {
  const text = tame(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const toCsv = (rows: readonly (readonly (string | number | null)[])[]): string => rows.map((row) => row.map(cellOf).join(",")).join("\r\n");
/** For the clipboard: a spreadsheet splits what is pasted at its tabs. */
export const toTabs = (rows: readonly (readonly (string | null)[])[]): string => rows.map((row) => row.map((value) => tame(oneLine(value ?? ""))).join("\t")).join("\n");
export const many = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
export const requestsCsv = (list: readonly RequestLine[]): string =>
  toCsv([["Theme", "Customer", "Person", "Email", "Date", "Request", "Their words", "Source"], ...list.map((one) => [one.theme?.title ?? "", one.customer?.name ?? "", one.person, one.email, one.date, one.gist, one.quote, one.source.title])]);

/** Words from a customer as Markdown shows them, whatever they hold. */
const quiet = (text: string): string => text.replace(/([\\`*_[\]<>#|])/g, "\\$1");
/** One theme as a brief to plan from: how many asked, how lately, and their words. */
export function themeMarkdown(theme: ThemeLine, requests: readonly RequestLine[], most = 12): string {
  const facts = [many(theme.customers, "customer"), `${theme.recent} of them in the last 30 days`, ...(theme.last === null ? [] : [`last asked ${theme.last}`]), ...(theme.unnamed === 0 ? [] : [`plus ${many(theme.unnamed, "request")} with no name on it`])];
  // One quote per customer first, so a loud customer doesn't fill the brief.
  const seen = new Set<string>();
  const [first, more]: [RequestLine[], RequestLine[]] = [[], []];
  for (const one of requests) {
    const who = one.customer?.id ?? one.id;
    (seen.has(who) ? more : first).push(one);
    seen.add(who);
  }
  const quotes = [...first, ...more].slice(0, most);
  return [
    `## ${quiet(theme.title)}`,
    ...(theme.about === "" ? [] : [quiet(theme.about)]),
    `${facts.join(", ")}.${theme.link?.url ? ` [${quiet(theme.link.title || "Task")}](${theme.link.url.replace(/[()\s]/g, encodeURIComponent)})` : ""}`,
    quotes.map((one) => `- "${quiet(one.quote)}" ${[one.customer?.name ?? "No name", one.date].filter((part) => part !== null).map((part) => quiet(part)).join(", ")}`).join("\n"),
    ...(requests.length > quotes.length ? [`${many(requests.length - quotes.length, "more request")}.`] : []),
  ].join("\n\n");
}
export const fileName = (what: string): string => `feedback-log-${what}-${dayAt(Date.now())}`;
