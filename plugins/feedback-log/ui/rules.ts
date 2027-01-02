/**
 * What makes the counts true, as pure rules: who is the same customer, what is a repeat, what a
 * merge does, and what a model's answer may add. The server stores what these return; the screens
 * draw what they count.
 */

/** Refused, in words for the user. */
export class Refused extends Error {}

/** How many a log holds. `rows` and `text`, in characters, are for one adding. */
export const MOST = { requests: 5_000, rows: 1_000, text: 400_000, themes: 300, releases: 50 } as const;
/** The longest each text may be, in characters. */
export const LONGEST = { quote: 600, gist: 120, title: 80, about: 200, name: 120, source: 120, notes: 20_000, proof: 400, reply: 2_000 } as const;
export const SHORTEST_QUOTE = 8;
/** How long a reading may be silent before it counts as stopped. */
export const PATIENCE = 180_000;
const DAY = 86_400_000;

export interface Customer {
  readonly id: string;
  readonly name: string;
  /** The names it had before the user changed them, which new feedback may still use. */
  readonly was: readonly string[];
  /** A company, or named by the user. A person's bare first name is never matched to another. */
  readonly company: boolean;
  readonly emails: readonly string[];
  /** Counted as this other customer. Nothing moves, so it can be split off again. */
  readonly into: string | null;
  /** Customers the user said are someone else. */
  readonly apart: readonly string[];
}
export interface Link {
  readonly title: string;
  readonly url: string | null;
  /** A task of the team's. */
  readonly task: { readonly sessionId: string; readonly taskId: string } | null;
}
export interface Theme {
  readonly id: string;
  readonly title: string;
  /** What belongs in it, which later feedback is matched by. */
  readonly about: string;
  /** `proposed` by a model, and not yet the user's. */
  readonly state: "proposed" | "open" | "shipped";
  readonly into: string | null;
  readonly link: Link | null;
  readonly shippedOn: string | null;
  /** The customers told that it shipped. */
  readonly told: readonly string[];
  /** Merged when both had shipped: who was told of this one knows of the other. */
  readonly alike: boolean;
}
export interface Request {
  readonly id: string;
  readonly source: string;
  /** Which entry of the source it stands in. */
  readonly entry: number;
  /** The customer's words, exactly as the source has them. */
  readonly quote: string;
  readonly gist: string;
  readonly customer: string | null;
  readonly person: string;
  readonly email: string;
  /** The day it was said, `2026-12-01`, or null when nobody gave one. */
  readonly date: string | null;
  readonly theme: string | null;
  /** Only `counted` counts, and only the user makes it so. */
  readonly state: "suggested" | "counted" | "skipped";
  /** Whether a theme was looked for. */
  readonly placed: boolean;
}
export interface Source {
  readonly id: string;
  readonly title: string;
  /** `team`: a teammate passed it on, so the text is as that teammate wrote it down. */
  readonly kind: "paste" | "csv" | "reply" | "team";
  readonly at: number;
  readonly entries: number;
  /** What each entry said, as a short mark, so that it is never read twice. */
  readonly marks: readonly string[];
  /** The parts still to read. */
  readonly left: readonly number[];
  readonly parts: number;
  readonly state: "waiting" | "reading" | "done";
  /** The last sign of life of a reading. */
  readonly beat: number;
  readonly trouble: string | null;
  /** Requests a model gave whose words aren't in the text. */
  readonly invented: number;
  /** Rows or requests that were here already. */
  readonly repeated: number;
}
/** What release notes say about one theme, with the line that says so. */
export interface Finding {
  readonly theme: string;
  /** `mentioned`: planned, coming, or only part of it. */
  readonly says: "answered" | "mentioned";
  readonly proof: string;
  /** The heading that line stands under, where "Coming next" hides. */
  readonly under: string;
}
/** Release notes checked against the open themes. It ships nothing: the user does. */
export interface Release {
  readonly id: string;
  readonly title: string;
  /** Null until it is out. */
  readonly on: string | null;
  /** The themes it was held against. */
  readonly against: readonly string[];
  readonly findings: readonly Finding[];
}
/** What the user will send a customer, about these themes. */
export interface Reply {
  readonly customer: string;
  readonly themes: readonly string[];
  readonly text: string;
}
export interface Log {
  readonly themes: readonly Theme[];
  readonly customers: readonly Customer[];
  readonly requests: readonly Request[];
  readonly sources: readonly Source[];
  readonly releases: readonly Release[];
  readonly replies: readonly Reply[];
  readonly sample: boolean;
  readonly version: number;
}
export const EMPTY: Log = { themes: [], customers: [], requests: [], sources: [], releases: [], replies: [], sample: false, version: 0 };

/** One ticket, row or note, with what is known about it before any model reads it. */
export interface Entry {
  readonly text: string;
  readonly customer: string;
  readonly person: string;
  readonly email: string;
  readonly date: string | null;
}

// Words.

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
export const clip = (text: string, most: number): string => {
  const line = oneLine(text);
  return line.length <= most ? line : `${line.slice(0, most - 1).replace(/(?<=\S)\s+\S*$/, "")}…`;
};
/** Text from outside, unable to close the tag it stands in or to open another. */
export const inert = (text: string): string => text.replace(/</g, "‹").replace(/>/g, "›");
const ALIKE: Readonly<Record<string, string>> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "‑": "-", "‹": "<", "›": ">" };

let lastPlain: { text: string; words: string; at: number[] } | undefined;
/** `text` for comparing: one case, one kind of quote mark, single spaces, no emphasis marks. And where each character stood. */
function plain(text: string): { words: string; at: number[] } {
  // A long text is searched for one quote after the other.
  if (lastPlain?.text === text) return lastPlain;
  let words = "";
  let last = " ";
  const at: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (char === "*" || char === "`") continue;
    const lower = char.toLowerCase();
    const next = /\s/.test(char) ? " " : (ALIKE[char] ?? (lower.length === 1 ? lower : char));
    if (next === " " && last === " ") continue;
    words += last = next;
    at.push(i);
  }
  if (text.length > LONGEST.quote) lastPlain = { text, words, at };
  return { words, at };
}
/** Part of a word that has an edge. Chinese, Japanese and Thai are written without any. */
const wordy = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(char);

/** Where `phrase` stands in `text`, whole words only, whatever the case, the spaces and the quote marks. */
export function find(text: string, phrase: string): { readonly start: number; readonly end: number } | undefined {
  const { words, at } = plain(text);
  const needle = plain(phrase).words.trim().replace(/^["']+|["']+$/g, "").trim();
  if (needle === "") return undefined;
  for (let i = words.indexOf(needle); i !== -1; i = words.indexOf(needle, i + 1)) {
    const end = i + needle.length;
    if ((wordy(words[i]) && wordy(words[i - 1])) || (wordy(words[end - 1]) && wordy(words[end]))) continue;
    return { start: at[i]!, end: at[end - 1]! + 1 };
  }
  return undefined;
}

/** A name for comparing: no case, no punctuation, no legal form. "Acme, Inc." and "ACME" are one. */
export function nameKey(name: string): string {
  const words = name.normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
  while (words.length > 1 && /^(inc|incorporated|ltd|limited|llc|llp|plc|gmbh|ag|bv|sa|sas|srl|oy|ab|pty|co|corp|corporation)$/.test(words.at(-1)!)) words.pop();
  return words.join(" ");
}
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|fastmail|hey|zoho|yandex|qq|163|example)\./;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const emailOf = (text: string): string => text.match(EMAIL)?.[0]?.toLowerCase() ?? "";
const workDomain = (email: string): string | undefined => {
  const domain = email.split("@")[1];
  return domain === undefined || FREE_MAIL.test(domain) ? undefined : domain;
};

/** A short mark of `text`: the same words give the same one. */
export function mark(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** In a file the day is part of the row. With pasted text it is only the day of the pasting. */
const markOf = (entry: Entry, kind: Source["kind"]): string => mark([plain(entry.text).words.trim(), nameKey(entry.customer), nameKey(entry.person), entry.email.toLowerCase(), kind === "csv" ? (entry.date ?? "") : ""].join("\u0000"));

/** `text` as a day, when it names one: `2026-12-01`, `2026-12-01T09:00Z`, `Dec 1, 2026`, `1 December 2026`. A form that reads two ways, `03/04/2026`, is none unless `dayFirst` says which. */
export function dayOf(text: string, dayFirst?: boolean): string | null {
  const said = text.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(said);
  const slashed = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/.exec(said);
  let parts: [number, number, number] | undefined;
  if (iso !== null) parts = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (slashed !== null) {
    const [one, two, year] = [Number(slashed[1]), Number(slashed[2]), Number(slashed[3])];
    const first = one > 12 ? true : two > 12 ? false : one === two ? true : dayFirst;
    if (first === undefined) return null;
    parts = first ? [year, two, one] : [year, one, two];
  } else if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(said) && /\b\d{4}\b/.test(said) && /(?<!\d)\d{1,2}(?!\d)/.test(said)) {
    const read = new Date(said);
    if (!Number.isNaN(read.getTime())) parts = [read.getFullYear(), read.getMonth() + 1, read.getDate()];
  }
  if (parts === undefined) return null;
  const [year, month, day] = parts;
  const made = new Date(Date.UTC(year, month - 1, day));
  return year >= 1990 && year < 2100 && made.getUTCMonth() === month - 1 && made.getUTCDate() === day ? made.toISOString().slice(0, 10) : null;
}
export const dayAt = (at: number): string => new Date(at).toISOString().slice(0, 10);

// Who is who.

/** The one `id` is counted as, at the end of its merges. */
function rootIn<T extends { readonly id: string; readonly into: string | null }>(list: readonly T[]): (id: string) => T | undefined {
  const byId = new Map(list.map((one) => [one.id, one]));
  return (id) => {
    let one = byId.get(id);
    while (one !== undefined && one.into !== null) one = byId.get(one.into);
    return one;
  };
}
export const themeRoots = (log: Log) => rootIn(log.themes);
export const customerRoots = (log: Log) => rootIn(log.customers);

type Said = { readonly customer: string; readonly person: string; readonly email: string };
/** The customer these words name: one already here when there is no doubt, else a new one. */
function resolve(log: Log, said: Said, source: string, newId: () => string): { log: Log; id: string | null } {
  const email = said.email.toLowerCase();
  const join = (id: string): { log: Log; id: string } => {
    const held = log.customers.some((one) => one.emails.includes(email));
    return { id, log: email === "" || held ? log : { ...log, customers: log.customers.map((one) => (one.id === id ? { ...one, emails: [...one.emails, email] } : one)) } };
  };
  const make = (name: string, company: boolean) => {
    const made: Customer = { id: newId(), name: clip(name, LONGEST.name), was: [], company, emails: [], into: null, apart: [] };
    log = { ...log, customers: [...log.customers, made] };
    return join(made.id);
  };
  const company = nameKey(said.customer);
  if (company !== "") {
    // A name somebody goes by now, before one that somebody went by.
    const known = log.customers.find((one) => nameKey(one.name) === company && (one.company || company.includes(" "))) ?? log.customers.find((one) => one.was.includes(company));
    return known === undefined ? make(said.customer, true) : join(known.id);
  }
  if (email !== "") {
    const known = log.customers.find((one) => one.emails.includes(email));
    if (known !== undefined) return { log, id: known.id };
  }
  const person = nameKey(said.person);
  if (person === "") return email === "" ? { log, id: null } : make(email, false);
  if (person.includes(" ")) {
    const known = log.customers.find((one) => nameKey(one.name) === person);
    // Two people can share a full name, and two addresses say that they do.
    if (known !== undefined && (email === "" || known.emails.length === 0)) return join(known.id);
    // Someone already known at one company is that company's.
    const root = customerRoots(log);
    const at = new Set(log.requests.filter((one) => one.customer !== null && nameKey(one.person) === person).map((one) => root(one.customer!)?.id));
    const [only] = at;
    if (known === undefined && email === "" && at.size === 1 && only !== undefined) return { log, id: only };
    return make(said.person, false);
  }
  // A bare first name is the same person only within one source.
  const here = new Set(log.requests.filter((one) => one.source === source).map((one) => one.customer));
  const known = log.customers.find((one) => here.has(one.id) && !one.company && nameKey(one.name) === person && one.emails.length === 0 && email === "");
  return known === undefined ? make(said.person, false) : { log, id: known.id };
}

export interface Double {
  readonly a: { readonly id: string; readonly name: string };
  readonly b: { readonly id: string; readonly name: string };
  readonly why: string;
}
/** Customers that may be one and the same. Only ever offered: the user decides. */
export function doubles(log: Log): Double[] {
  const root = customerRoots(log);
  const people = new Map<string, { names: Set<string>; emails: Set<string> }>();
  const of = (id: string) => {
    if (!people.has(id)) people.set(id, { names: new Set(), emails: new Set() });
    return people.get(id)!;
  };
  for (const one of log.customers) for (const email of one.emails) of(root(one.id)!.id).emails.add(email);
  for (const one of log.requests) {
    if (one.customer === null || one.state === "skipped") continue;
    const who = of(root(one.customer)!.id);
    if (one.person !== "") who.names.add(nameKey(one.person));
    if (one.email !== "") who.emails.add(one.email.toLowerCase());
  }
  const buckets = new Map<string, { why: string; ids: Set<string> }>();
  const put = (key: string, why: string, id: string) => {
    if (!buckets.has(key)) buckets.set(key, { why, ids: new Set() });
    buckets.get(key)!.ids.add(id);
  };
  const roots = log.customers.filter((one) => one.into === null && people.has(one.id));
  const names = new Map(roots.map((one) => [one.id, nameKey(one.name)]));
  const bare = (id: string) => !names.get(id)!.includes(" ");
  for (const one of roots) {
    const { names: known, emails } = people.get(one.id)!;
    const all = new Set(one.company ? known : [...known, names.get(one.id)!]);
    for (const email of emails) {
      put(`mail ${email}`, `Both use ${email}`, one.id);
      const domain = workDomain(email);
      if (domain !== undefined) put(`domain ${domain}`, `Both write from ${domain}`, one.id);
    }
    for (const name of all) {
      if (name === "") continue;
      if (name.includes(" ")) put(`name ${name}`, "The same person's name", one.id);
      put(`first ${name.split(" ")[0]}`, "The same first name", one.id);
    }
    const lead = names.get(one.id)!.split(" ")[0]!;
    if (one.company && lead.length > 3) put(`lead ${lead}`, "Nearly the same name", one.id);
  }
  const byId = new Map(roots.map((one) => [one.id, one]));
  const seen = new Set<string>();
  const out: Double[] = [];
  for (const [key, { why, ids }] of buckets) {
    // A name half the list shares says nothing.
    if (ids.size < 2 || ids.size > 6) continue;
    const list = [...ids];
    for (let i = 0; i < list.length; i += 1)
      for (let j = i + 1; j < list.length; j += 1) {
        const [a, b] = [byId.get(list[i]!)!, byId.get(list[j]!)!];
        const pair = [a.id, b.id].sort().join(" ");
        if (seen.has(pair) || a.apart.includes(b.id) || b.apart.includes(a.id)) continue;
        if (key.startsWith("first ") && !((!a.company && bare(a.id)) || (!b.company && bare(b.id)))) continue;
        if (key.startsWith("lead ") && !(`${names.get(a.id)} `.startsWith(`${names.get(b.id)} `) || `${names.get(b.id)} `.startsWith(`${names.get(a.id)} `))) continue;
        seen.add(pair);
        out.push({ a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name }, why });
      }
  }
  return out;
}

// Reading a source.

/** How much one model call reads. */
const PART = { text: 6_000, entries: 12 } as const;
export interface Piece {
  readonly entry: number;
  readonly start: number;
  readonly end: number;
}
/** `entries` cut into what one model call reads, always the same way. A long entry is cut between paragraphs, else lines. */
export function partsOf(entries: readonly Pick<Entry, "text">[]): Piece[][] {
  const parts: Piece[][] = [];
  let part: Piece[] = [];
  let size = 0;
  const close = () => {
    if (part.length > 0) parts.push(part);
    part = [];
    size = 0;
  };
  entries.forEach(({ text }, entry) => {
    let start = 0;
    while (start < text.length) {
      const room = PART.text - (part.length === 0 ? 0 : size);
      if (part.length > 0 && (text.length - start > room || part.length >= PART.entries)) {
        close();
        continue;
      }
      let end = text.length;
      if (end - start > PART.text) {
        const window = text.slice(start, start + PART.text);
        const cut = Math.max(window.lastIndexOf("\n\n"), 0) || Math.max(window.lastIndexOf("\n"), 0) || Math.max(window.lastIndexOf(" "), 0) || PART.text;
        end = start + Math.max(cut, 1);
      }
      part.push({ entry, start, end });
      size += end - start;
      start = end;
    }
  });
  close();
  return parts;
}

/** Take in a new source, leaving out the entries that were read before. The first one replaces a sample. */
export function added(log: Log, source: Pick<Source, "id" | "title" | "kind">, entries: readonly Entry[], now: number): { log: Log; entries: Entry[] } {
  const from = log.sample ? { ...EMPTY, version: log.version } : log;
  if (from.sources.some((one) => one.id === source.id)) throw new Refused("That is in the log already.");
  const full = entries.map((one) => ({ ...one, text: one.text.trim(), customer: clip(one.customer, LONGEST.name), person: clip(one.person, LONGEST.name), email: emailOf(one.email) })).filter((one) => one.text !== "");
  if (full.length === 0) throw new Refused("There is no text in it.");
  if (full.length > MOST.rows) throw new Refused(`That has ${full.length.toLocaleString("en")} rows. Add at most ${MOST.rows.toLocaleString("en")} at a time.`);
  if (full.reduce((sum, one) => sum + one.text.length, 0) > MOST.text) throw new Refused("That is too much text for one go. Split it and add the parts one by one.");
  const seen = new Set(from.sources.flatMap((one) => one.marks));
  const fresh: Entry[] = [];
  const marks: string[] = [];
  for (const entry of full) {
    const its = markOf(entry, source.kind);
    if (seen.has(its)) continue;
    seen.add(its);
    marks.push(its);
    fresh.push(entry);
  }
  if (fresh.length === 0) throw new Refused(full.length === 1 ? "This text is in the log already." : `All ${full.length} rows are in the log already.`);
  if (from.requests.length >= MOST.requests) throw new Refused(`The log is full, at ${MOST.requests.toLocaleString("en")} requests. Export it, then remove old sources.`);
  const parts = partsOf(fresh).length;
  const made: Source = {
    ...source,
    title: clip(source.title, LONGEST.source) || "Feedback",
    at: now,
    entries: fresh.length,
    marks,
    left: Array.from({ length: parts }, (_, i) => i),
    parts,
    state: "waiting",
    beat: now,
    trouble: null,
    invented: 0,
    repeated: full.length - fresh.length,
  };
  return { log: { ...from, sources: [made, ...from.sources] }, entries: fresh };
}

export const sourceOf = (log: Log, id: string): Source => {
  const source = log.sources.find((one) => one.id === id);
  if (source === undefined) throw new Refused("That source isn't in the log any more.");
  return source;
};
const setSource = (log: Log, id: string, next: (now: Source) => Source): Log => ({ ...log, sources: log.sources.map((one) => (one.id === id ? next(one) : one)) });
const unplaced = (log: Log, source: string) => log.requests.filter((one) => one.source === source && !one.placed && one.state === "suggested");
/** A reading that went silent, or left something undone. */
export const canContinue = (source: Source, now: number): boolean => source.state === "waiting" || (source.state === "reading" ? now - source.beat > PATIENCE : source.trouble !== null);

/** Start reading, or go on with what is left. */
export function begun(log: Log, id: string, now: number): Log {
  const source = sourceOf(log, id);
  if (!canContinue(source, now)) throw new Refused(source.state === "reading" ? "It is being read now." : "It has been read.");
  return setSource(log, id, (one) => ({ ...one, state: "reading", beat: now, trouble: null }));
}
/** A model's answer about one part. */
export interface Found {
  readonly entry: number;
  readonly quote: string;
  readonly gist: string;
  /** Empty when the text doesn't say. So are the next two. */
  readonly company: string;
  readonly person: string;
  readonly date: string;
}
/** Keep what one part gave, once. A quote or a name that isn't in the text is left out, whatever the model says. */
export function taken(log: Log, id: string, part: number, entries: readonly Entry[], found: readonly Found[], now: number, newId: () => string): Log {
  const source = log.sources.find((one) => one.id === id);
  if (source === undefined || !source.left.includes(part)) return log; // Removed meanwhile, or read by another try.
  const here = new Set(partsOf(entries)[part]?.map((piece) => piece.entry));
  let next = log;
  let invented = 0;
  let repeated = 0;
  const root = customerRoots(log);
  const sameAs = (id: string, entry: number, customer: string | null, quote: string, date: string | null) => `${customer === null ? `${id} ${entry}` : (root(customer)?.id ?? customer)}\u0000${plain(quote).words.trim()}\u0000${date ?? ""}`;
  const had = new Set(log.requests.map((one) => sameAs(one.source, one.entry, one.customer, one.quote, one.date)));
  // Notes grow and are pasted again. Where the text names no day, the day of pasting makes nothing new.
  const files = new Set(log.sources.filter((one) => one.kind === "csv").map((one) => one.id));
  const pasted = new Set(log.requests.filter((one) => !files.has(one.source)).map((one) => sameAs(one.source, one.entry, one.customer, one.quote, null)));
  for (const one of found) {
    const entry = here.has(one.entry) ? entries[one.entry]! : undefined;
    const place = entry === undefined ? undefined : find(entry.text, one.quote);
    if (entry === undefined || place === undefined || place.end - place.start < SHORTEST_QUOTE) {
      invented += 1;
      continue;
    }
    const stands = (name: string) => (find(entry.text, name) !== undefined ? oneLine(name) : "");
    const person = entry.person || stands(one.person);
    const emails = [...new Set((entry.text.match(EMAIL) ?? []).map((email) => email.toLowerCase()))];
    const first = nameKey(person).split(" ")[0]!;
    // An address in the text is this person's when it carries their name.
    const email = entry.email || (first === "" ? "" : (emails.find((address) => address.split("@")[0]!.split(/[._+\-\d]+/).includes(first)) ?? ""));
    const quote = clip(entry.text.slice(place.start, place.end), LONGEST.quote);
    // A file knows its days. Of pasted text the user gives one for all of it, and the text may know better.
    const inText = saidIn(entry.text, one.date, now);
    const date = source.kind === "csv" ? (entry.date ?? inText) : (inText ?? entry.date);
    const who = resolve(next, { customer: entry.customer || stands(one.company), person, email }, id, newId);
    const its = sameAs(id, one.entry, who.id, quote, date);
    const undated = sameAs(id, one.entry, who.id, quote, null);
    if (had.has(its) || (source.kind !== "csv" && inText === null && pasted.has(undated))) {
      repeated += 1;
      continue;
    }
    had.add(its);
    if (source.kind !== "csv") pasted.add(undated);
    next = { ...who.log, requests: [...who.log.requests, { id: newId(), source: id, entry: one.entry, quote, gist: clip(one.gist, LONGEST.gist) || clip(quote, LONGEST.gist), customer: who.id, person: clip(person, LONGEST.name), email, date, theme: null, state: "suggested", placed: false }] };
  }
  // Past the limit the part stays unread, and the source says why.
  if (next.requests.length > MOST.requests) return log;
  return setSource(next, id, (one) => ({ ...one, left: one.left.filter((each) => each !== part), beat: now, invented: one.invented + invented, repeated: one.repeated + repeated }));
}
/** A day a model read in the text: kept when the text has that day's number, and it isn't to come. */
function saidIn(text: string, date: string, now: number): string | null {
  const day = dayOf(date);
  if (day === null || day > dayAt(now + DAY)) return null;
  return new RegExp(`(?<!\\d)0?${Number(day.slice(8))}(?!\\d)`).test(text) ? day : null;
}

/** How many requests are matched to themes in one model call. */
const BATCH = 40;
export function batchesOf(log: Log, id: string): string[][] {
  const waiting = unplaced(log, id).map((one) => one.id);
  return Array.from({ length: Math.ceil(waiting.length / BATCH) }, (_, i) => waiting.slice(i * BATCH, (i + 1) * BATCH));
}
/** The themes a request can go to: the user's, and proposed ones still in review. */
export function matchable(log: Log): { theme: Theme; also: string[] }[] {
  const live = new Set(log.requests.filter((one) => one.state === "suggested").map((one) => one.theme));
  const root = themeRoots(log);
  return log.themes.filter((one) => one.into === null && (one.state !== "proposed" || live.has(one.id))).map((theme) => ({ theme, also: log.themes.filter((one) => one.into !== null && root(one.id)?.id === theme.id).map((one) => one.title) }));
}
/** One group of a model's answer: requests by id, and a theme by id or a new one's name. */
export interface Group {
  readonly theme: string | null;
  readonly title: string;
  readonly about: string;
  readonly requests: readonly string[];
}
/** Put requests with the themes a model suggests. It can't touch what the user has decided. */
export function matched(log: Log, source: string, batch: readonly string[], groups: readonly Group[], now: number, newId: () => string): Log {
  const open = new Set(unplaced(log, source).map((one) => one.id).filter((id) => batch.includes(id)));
  if (open.size === 0) return log;
  const themes = [...log.themes];
  const goes = new Map<string, string>();
  for (const group of groups) {
    const ids = group.requests.filter((id) => open.has(id) && !goes.has(id));
    if (ids.length === 0) continue;
    const may = matchable({ ...log, themes });
    const title = clip(group.title, LONGEST.title);
    const known = may.find(({ theme }) => theme.id === group.theme) ?? may.find(({ theme, also }) => [theme.title, ...also].some((name) => nameKey(name) === nameKey(title))) ?? undefined;
    const made = themes.slice(log.themes.length).find((one) => nameKey(one.title) === nameKey(title));
    let id = known?.theme.id ?? made?.id;
    if (id === undefined) {
      if (nameKey(title) === "" || themes.length >= MOST.themes) continue;
      id = newId();
      themes.push({ id, title, about: clip(group.about, LONGEST.about), state: "proposed", into: null, link: null, shippedOn: null, told: [], alike: false });
    }
    for (const one of ids) goes.set(one, id);
  }
  const requests = log.requests.map((one) => (open.has(one.id) ? { ...one, placed: true, theme: goes.get(one.id) ?? null } : one));
  return setSource({ ...log, themes, requests }, source, (one) => ({ ...one, beat: now }));
}
/** Nearer to the limit than this, a part that is left was most likely left for want of room. */
const ROOM = 100;
/** Close a reading, saying what is left undone. */
export function ended(log: Log, id: string, now: number): Log {
  if (!log.sources.some((one) => one.id === id)) return log;
  const { left, parts } = sourceOf(log, id);
  const loose = unplaced(log, id).length;
  const trouble = left.length > 0 && log.requests.length > MOST.requests - ROOM ? "The log is nearly full. Export it, remove old sources, then try again." : left.length > 0 ? (left.length === parts ? "It couldn't be read." : `${left.length} of ${parts} parts couldn't be read.`) : loose > 0 ? "Themes couldn't be suggested." : null;
  return setSource(log, id, (one) => ({ ...one, state: "done", beat: now, trouble }));
}

// What the user does.

type Spot = Pick<Request, "theme" | "state">;
export type Edit =
  /** Count these, and take on the proposed themes they are in. */
  | { readonly do: "accept"; readonly requests: readonly string[] }
  | { readonly do: "skip"; readonly requests: readonly string[] }
  /** The user's own choice of theme, which counts them. `title` makes a new theme with that id. */
  | { readonly do: "move"; readonly requests: readonly string[]; readonly theme: string; readonly title?: string }
  | { readonly do: "editTheme"; readonly id: string; readonly title: string; readonly about: string }
  | { readonly do: "removeTheme"; readonly id: string }
  | { readonly do: "mergeTheme"; readonly id: string; readonly into: string }
  | { readonly do: "splitTheme"; readonly id: string }
  | { readonly do: "link"; readonly id: string; readonly link: Link | null }
  | { readonly do: "ship"; readonly id: string; readonly on: string | null }
  /** Ship these themes with a release that is out on `on`, or, with `out` false, take that back. */
  | { readonly do: "release"; readonly id: string; readonly themes: readonly string[]; readonly on: string | null; readonly out: boolean }
  | { readonly do: "removeRelease"; readonly id: string }
  | { readonly do: "tell"; readonly themes: readonly string[]; readonly customer: string; readonly told: boolean }
  /** The user's own words for a customer. */
  | { readonly do: "reply"; readonly customer: string; readonly text: string }
  | { readonly do: "renameCustomer"; readonly id: string; readonly name: string; /** Taking a new name back. */ readonly before?: Pick<Customer, "was" | "company"> }
  | { readonly do: "mergeCustomer"; readonly id: string; readonly into: string }
  | { readonly do: "splitCustomer"; readonly id: string }
  | { readonly do: "keepApart"; readonly id: string; readonly from: string }
  /** Who said one request. An empty name: nobody known. */
  | { readonly do: "said"; readonly request: string; readonly customer: string }
  | { readonly do: "removeSource"; readonly id: string }
  /** Put back what an undone change had moved. */
  | { readonly do: "restore"; /** As they were, and as the change left them. */ readonly requests: readonly (Spot & { readonly id: string; readonly left: Spot })[]; readonly themes: readonly Theme[]; /** A theme the change had made. */ readonly made?: { readonly id: string; readonly title: string } };

const themeOf = (log: Log, id: string): Theme => {
  const theme = themeRoots(log)(id);
  if (theme === undefined) throw new Refused("That theme isn't here any more.");
  return theme;
};
const setTheme = (log: Log, id: string, next: (now: Theme) => Theme): Log => ({ ...log, themes: log.themes.map((one) => (one.id === id ? next(one) : one)) });
const customerOf = (log: Log, id: string): Customer => {
  const customer = customerRoots(log)(id);
  if (customer === undefined) throw new Refused("That customer isn't here any more.");
  return customer;
};
const setCustomer = (log: Log, id: string, next: (now: Customer) => Customer): Log => ({ ...log, customers: log.customers.map((one) => (one.id === id ? next(one) : one)) });
const spot = ({ theme, state }: Request): Spot => ({ theme, state });
const titled = (log: Log, title: string, but?: string): string => {
  const name = clip(title, LONGEST.title);
  if (nameKey(name) === "") throw new Refused("Give the theme a name.");
  if (log.themes.some((one) => one.id !== but && one.into === null && one.state !== "proposed" && nameKey(one.title) === nameKey(name))) throw new Refused(`There is a theme called "${name}" already.`);
  return name;
};

/** The customers who know that a theme shipped. */
export function toldOf(log: Log): (theme: Theme) => ReadonlySet<string | undefined> {
  const root = customerRoots(log);
  const byId = new Map(log.themes.map((one) => [one.id, one]));
  const known = new Map(log.themes.map((one) => [one.id, new Set<string | undefined>()]));
  for (const { told, ...theme } of log.themes) {
    const who = told.map((one) => root(one)?.id);
    for (let its: Omit<Theme, "told"> | undefined = theme; its !== undefined; its = its.into === null || !its.alike ? undefined : byId.get(its.into)) for (const one of who) known.get(its.id)!.add(one);
  }
  return ({ id }) => known.get(id)!;
}
/** The themes that shipped, that `customer` asked for and hasn't been told of. */
export function untold(log: Log, customer: string): string[] {
  const told = toldOf(log);
  const [root, theme] = [customerRoots(log), themeRoots(log)];
  const its = new Set(log.requests.filter((one) => one.state === "counted" && one.customer !== null && one.theme !== null && root(one.customer)?.id === customer).map((one) => theme(one.theme!)));
  return [...its].flatMap((one) => (one?.state === "shipped" && !told(one).has(customer) ? [one.id] : []));
}
/** Keep `text` as the reply to `customer`, about what they haven't been told of. No text: no reply. */
export function written(log: Log, customer: string, text: string): Log {
  const kept = text.trim().slice(0, LONGEST.reply);
  const root = customerRoots(log);
  const others = log.replies.filter((one) => root(one.customer)?.id !== customer);
  return { ...log, replies: kept === "" ? others : [...others, { customer, themes: untold(log, customer), text: kept }] };
}

/** The log after `edit`, and the edit that takes it back when there is one. @throws {Refused} */
export function apply(log: Log, edit: Edit, now: number, newId: () => string): { log: Log; undo?: Edit } {
  const picked = (ids: readonly string[]): Request[] => {
    const wanted = new Set(ids);
    const list = log.requests.filter((one) => wanted.has(one.id));
    if (list.length === 0) throw new Refused("Those requests aren't here any more.");
    return list;
  };
  const place = (list: readonly Request[], next: (one: Request) => Request, themes: readonly Theme[] = []): { placed: Log; back: Extract<Edit, { do: "restore" }> } => {
    const after = new Map(list.map((one) => [one.id, next(one)]));
    return { placed: { ...log, requests: log.requests.map((one) => after.get(one.id) ?? one) }, back: { do: "restore", requests: list.map((one) => ({ id: one.id, ...spot(one), left: spot(after.get(one.id)!) })), themes } };
  };
  switch (edit.do) {
    case "accept": {
      // Only what is still waiting: another window may have decided on some of them.
      const list = picked(edit.requests).filter((one) => one.state === "suggested" && one.theme !== null);
      if (list.length === 0) throw new Refused("Those have been decided already, or have no theme yet.");
      const themes = new Set(list.map((one) => one.theme));
      const proposed = log.themes.filter((one) => one.state === "proposed" && themes.has(one.id));
      const { placed, back } = place(list, (one) => ({ ...one, state: "counted" }), proposed);
      return { log: { ...placed, themes: placed.themes.map((one) => (proposed.includes(one) ? { ...one, state: "open" } : one)) }, undo: back };
    }
    case "skip": {
      const list = picked(edit.requests).filter((one) => one.state !== "skipped");
      const { placed, back } = place(list, (one) => ({ ...one, state: "skipped" }));
      return { log: placed, undo: back };
    }
    case "move": {
      const list = picked(edit.requests);
      let theme = edit.theme;
      let from = log.themes;
      // A proposed theme goes with its last request, and has to come back with it.
      const touched = log.themes.filter((one) => one.state === "proposed" && list.some((each) => each.theme === one.id));
      if (edit.title !== undefined) {
        if (log.themes.some((one) => one.id === theme)) throw new Refused("That theme is there already.");
        if (log.themes.length >= MOST.themes) throw new Refused(`There is no place for more than ${MOST.themes} themes.`);
        from = [...from, { id: theme, title: titled(log, edit.title), about: "", state: "open", into: null, link: null, shippedOn: null, told: [], alike: false }];
      } else {
        const root = themeOf(log, theme);
        theme = root.id;
        if (root.state === "proposed") {
          touched.push(root);
          from = from.map((one) => (one.id === theme ? { ...one, state: "open" } : one));
        }
      }
      const { placed, back } = place(list, (one) => ({ ...one, theme, placed: true, state: "counted" }), touched);
      const made = edit.title === undefined ? undefined : from.find((one) => one.id === theme)!;
      return { log: { ...placed, themes: from }, undo: made === undefined ? back : { ...back, made: { id: made.id, title: made.title } } };
    }
    case "editTheme": {
      const { id } = themeOf(log, edit.id);
      const title = titled(log, edit.title, id);
      return { log: setTheme(log, id, (one) => ({ ...one, title, about: clip(edit.about, LONGEST.about) })) };
    }
    case "removeTheme": {
      const theme = themeOf(log, edit.id);
      const root = themeRoots(log);
      const gone = log.themes.filter((one) => root(one.id)?.id === theme.id);
      const ids = new Set(gone.map((one) => one.id));
      const list = log.requests.filter((one) => one.theme !== null && ids.has(one.theme));
      // Its quotes go back to review: a theme can go, what a customer said doesn't.
      const { placed, back } = place(list, (one) => ({ ...one, theme: null, state: one.state === "skipped" ? "skipped" : "suggested" }), gone);
      return { log: { ...placed, themes: placed.themes.filter((one) => !ids.has(one.id)) }, undo: back };
    }
    case "mergeTheme": {
      const [from, into] = [themeOf(log, edit.id), themeOf(log, edit.into)];
      if (from.id === into.id) throw new Refused("Those are one theme already.");
      if (into.state === "proposed") throw new Refused("Accept that theme first.");
      const alike = from.state === "shipped" && into.state === "shipped";
      return { log: setTheme(log, from.id, (one) => ({ ...one, into: into.id, alike, state: one.state === "proposed" ? "open" : one.state })), undo: { do: "splitTheme", id: from.id } };
    }
    case "splitTheme": {
      const theme = log.themes.find((one) => one.id === edit.id);
      if (theme === undefined) throw new Refused("That theme isn't here any more.");
      return { log: setTheme(log, theme.id, (one) => ({ ...one, into: null })), ...(theme.into === null ? {} : { undo: { do: "mergeTheme", id: theme.id, into: theme.into } }) };
    }
    case "link": {
      const theme = themeOf(log, edit.id);
      if (edit.link !== null && edit.link.url !== null && !/^https?:\/\/[^\s]+$/i.test(edit.link.url)) throw new Refused("That isn't a web address. It starts with https://.");
      return { log: setTheme(log, theme.id, (one) => ({ ...one, link: edit.link === null ? null : { ...edit.link, title: clip(edit.link.title, LONGEST.title) } })), undo: { do: "link", id: theme.id, link: theme.link } };
    }
    case "ship": {
      const theme = themeOf(log, edit.id);
      if (theme.state === "proposed") throw new Refused("Accept that theme first.");
      return { log: setTheme(log, theme.id, (one) => ({ ...one, state: edit.on === null ? "open" : "shipped", shippedOn: edit.on })), undo: { do: "ship", id: theme.id, on: theme.shippedOn } };
    }
    case "release": {
      if (!log.releases.some((one) => one.id === edit.id)) throw new Refused("That release isn't here any more.");
      if (edit.out && edit.on === null) throw new Refused("Say which day it came out.");
      const root = themeRoots(log);
      const ids = new Set(edit.themes.map((id) => root(id)?.id));
      const list = log.themes.filter((one) => ids.has(one.id) && one.state === (edit.out ? "open" : "shipped"));
      if (list.length === 0) throw new Refused("Those themes have changed. Look again.");
      const was = log.releases.find((one) => one.id === edit.id)!.on;
      const next: Partial<Theme> = edit.out ? { state: "shipped", shippedOn: edit.on } : { state: "open", shippedOn: null };
      return {
        log: { ...log, themes: log.themes.map((one) => (list.includes(one) ? { ...one, ...next } : one)), releases: log.releases.map((one) => (one.id === edit.id ? { ...one, on: edit.on } : one)) },
        undo: { do: "release", id: edit.id, themes: list.map((one) => one.id), on: was, out: !edit.out },
      };
    }
    case "removeRelease":
      return { log: { ...log, releases: log.releases.filter((one) => one.id !== edit.id) } };
    case "tell": {
      const [root, theme, customer] = [customerRoots(log), themeRoots(log), customerOf(log, edit.customer)];
      const ids = new Set(edit.themes.map((id) => themeOf(log, id).id));
      const themes = log.themes.map((one) => (ids.has(edit.told ? one.id : theme(one.id)!.id) ? { ...one, told: edit.told ? [...new Set([...one.told, customer.id])] : one.told.filter((id) => root(id)?.id !== customer.id) } : one));
      return { log: { ...log, themes }, undo: { ...edit, told: !edit.told } };
    }
    case "reply":
      return { log: written(log, customerOf(log, edit.customer).id, edit.text) };
    case "renameCustomer": {
      const customer = customerOf(log, edit.id);
      const name = clip(edit.name, LONGEST.name);
      if (nameKey(name) === "") throw new Refused("Give the customer a name.");
      const same = log.customers.find((one) => one.id !== customer.id && one.into === null && nameKey(one.name) === nameKey(name));
      const { was, company } = customer;
      // A bare first name is too common to stand for this customer later.
      const known = company || nameKey(customer.name).includes(" ") ? [...new Set([...was, nameKey(customer.name)])] : was;
      if (same !== undefined) throw new Refused(`"${same.name}" is another customer here. If they are the same, use "Same as".`);
      return { log: setCustomer(log, customer.id, (one) => ({ ...one, name, ...(edit.before ?? { was: known, company: true }) })), undo: { do: "renameCustomer", id: customer.id, name: customer.name, before: { was, company } } };
    }
    case "mergeCustomer": {
      const [from, into] = [customerOf(log, edit.id), customerOf(log, edit.into)];
      if (from.id === into.id) throw new Refused("Those are one customer already.");
      return { log: setCustomer(log, from.id, (one) => ({ ...one, into: into.id })), undo: { do: "splitCustomer", id: from.id } };
    }
    case "splitCustomer": {
      const customer = log.customers.find((one) => one.id === edit.id);
      if (customer === undefined) throw new Refused("That customer isn't here any more.");
      return { log: setCustomer(log, customer.id, (one) => ({ ...one, into: null })), ...(customer.into === null ? {} : { undo: { do: "mergeCustomer", id: customer.id, into: customer.into } }) };
    }
    case "keepApart": {
      const [one, other] = [customerOf(log, edit.id), customerOf(log, edit.from)];
      return { log: setCustomer(log, one.id, (now) => ({ ...now, apart: [...new Set([...now.apart, other.id])] })) };
    }
    case "said": {
      const [request] = picked([edit.request]);
      const name = clip(edit.customer, LONGEST.name);
      const same = log.customers.filter((one) => nameKey(one.name) === nameKey(name));
      const known = same.find((one) => one.into === null) ?? (same[0] && customerRoots(log)(same[0].id));
      const made: Customer | undefined = known !== undefined || nameKey(name) === "" ? undefined : { id: newId(), name, was: [], company: true, emails: [], into: null, apart: [] };
      const customer = known?.id ?? made?.id ?? null;
      return { log: { ...place([request!], (one) => ({ ...one, customer })).placed, customers: made === undefined ? log.customers : [...log.customers, made] } };
    }
    case "removeSource": {
      const source = sourceOf(log, edit.id);
      return { log: { ...log, sources: log.sources.filter((one) => one.id !== source.id), requests: log.requests.filter((one) => one.source !== source.id) } };
    }
    case "restore": {
      const at = new Map(log.requests.map((one) => [one.id, one]));
      // Another window may have decided on some of them since, and that stands. So does a theme it put more in, edited or shipped.
      const was = new Map(edit.requests.filter(({ id, left }) => at.get(id)?.theme === left.theme && at.get(id)?.state === left.state).map((one) => [one.id, one]));
      if (was.size === 0 && edit.requests.length > 0) throw new Refused("Those have changed since.");
      const themes = new Map(edit.themes.map((one) => [one.id, one]));
      const made = edit.made === undefined ? undefined : { ...edit.made, about: "", link: null };
      const same = (one: Theme, then: Pick<Theme, "title" | "about" | "link">) => one.title === then.title && one.about === then.about && one.link?.title === then.link?.title && one.link?.url === then.link?.url;
      const busy = new Set(log.requests.filter((one) => one.state === "counted" && !was.has(one.id)).map((one) => one.theme));
      const idle = (one: Theme) => one.state === "open" && !busy.has(one.id) && !log.themes.some((other) => other.into === one.id);
      const kept = log.themes
        .filter((one) => one.id !== made?.id || !idle(one) || !same(one, made))
        .map((one) => {
          const then = themes.get(one.id);
          return then !== undefined && idle(one) && same(one, then) ? { ...one, state: then.state } : one;
        });
      const all = [...kept, ...edit.themes.filter((one) => !log.themes.some((other) => other.id === one.id))];
      const known = new Set(all.map((one) => one.id));
      return {
        log: {
          ...log,
          themes: all.map((one) => (one.into !== null && !known.has(one.into) ? { ...one, into: null } : one)),
          requests: log.requests.map((one) => {
            const before = was.get(one.id);
            if (before === undefined) return one;
            const theme = before.theme !== null && known.has(before.theme) ? before.theme : null;
            return { ...one, theme, state: theme === null && before.state === "counted" ? "suggested" : before.state };
          }),
        },
      };
    }
  }
}
/** `log` without what nothing points at any more: customers with no request, proposed themes with none. */
export function tidy(log: Log): Log {
  const root = customerRoots(log);
  const said = new Set(log.requests.flatMap((one) => (one.customer === null ? [] : [one.customer, root(one.customer)?.id])));
  const used = new Set(log.requests.map((one) => one.theme));
  // And everyone on the way to who they count as.
  const byId = new Map(log.customers.map((one) => [one.id, one]));
  for (const id of [...said]) for (let one = id === undefined ? undefined : byId.get(id); one !== undefined; one = one.into === null ? undefined : byId.get(one.into)) said.add(one.id);
  const customers = log.customers.filter((one) => said.has(one.id));
  return {
    ...log,
    customers,
    replies: log.replies.filter((reply) => customers.some((one) => one.id === reply.customer)),
    themes: log.themes.filter((one) => one.state !== "proposed" || used.has(one.id)),
  };
}

// What the screens draw.

export interface RequestLine {
  readonly id: string;
  readonly quote: string;
  readonly gist: string;
  readonly customer: { readonly id: string; readonly name: string } | null;
  readonly person: string;
  readonly email: string;
  readonly date: string | null;
  readonly source: { readonly id: string; readonly title: string };
  readonly theme: { readonly id: string; readonly title: string } | null;
  readonly state: Request["state"];
}
export interface ThemeLine {
  readonly id: string;
  readonly title: string;
  readonly about: string;
  readonly state: Theme["state"];
  /** Different customers with an accepted request. */
  readonly customers: number;
  /** Of those, the ones who asked in the last 30 days. */
  readonly recent: number;
  /** Of those, the ones who first asked in the last seven days. */
  readonly gained: number;
  readonly requests: number;
  /** Requests nobody's name is on. They are never in `customers`. */
  readonly unnamed: number;
  readonly undated: number;
  readonly last: string | null;
  readonly link: Link | null;
  readonly shippedOn: string | null;
  /** Shipped, and not told yet. */
  readonly toTell: number;
  /** Asked for after it shipped. */
  readonly again: number;
}
export interface CustomerLine {
  readonly id: string;
  readonly name: string;
  readonly requests: number;
  readonly themes: number;
  readonly last: string | null;
}
export interface Shown {
  readonly version: number;
  readonly sample: boolean;
  readonly themes: readonly ThemeLine[];
  readonly review: { readonly groups: readonly ReviewGroup[]; readonly loose: readonly RequestLine[]; readonly count: number };
  readonly customers: readonly CustomerLine[];
  readonly doubles: readonly Double[];
  readonly sources: readonly SourceLine[];
  readonly releases: readonly ReleaseLine[];
  /** Customers who wait to hear that something shipped. */
  readonly toTell: number;
  readonly week: { readonly requests: number; readonly customers: number };
  readonly total: { readonly requests: number; readonly customers: number };
}
export interface ReleaseLine {
  readonly id: string;
  readonly title: string;
  readonly on: string | null;
  readonly answered: number;
  /** Of those, the ones still open. */
  readonly toMark: number;
  readonly against: number;
}
export interface ReviewGroup {
  readonly theme: { readonly id: string; readonly title: string; readonly about: string; readonly state: Theme["state"] };
  /** Different customers now, and once all of these are accepted. */
  readonly now: number;
  readonly then: number;
  readonly requests: readonly RequestLine[];
}
export type SourceLine = Omit<Source, "marks" | "left"> & { readonly read: number; readonly found: number; readonly counted: number; readonly waiting: number; readonly stopped: boolean };

const liner = (log: Log) => {
  const [theme, customer] = [themeRoots(log), customerRoots(log)];
  const titles = new Map(log.sources.map((one) => [one.id, one.title]));
  return (one: Request): RequestLine => {
    const who = one.customer === null ? undefined : customer(one.customer);
    const its = one.theme === null ? undefined : theme(one.theme);
    return {
      id: one.id,
      quote: one.quote,
      gist: one.gist,
      customer: who === undefined ? null : { id: who.id, name: who.name },
      person: one.person,
      email: one.email,
      date: one.date,
      source: { id: one.source, title: titles.get(one.source) ?? "" },
      theme: its === undefined ? null : { id: its.id, title: its.title },
      state: one.state,
    };
  };
};
/** Newest first; what has no day comes last. */
export const byDate = (a: { readonly date: string | null }, b: { readonly date: string | null }): number => (b.date ?? "").localeCompare(a.date ?? "");
const lastOf = (list: readonly Request[]): string | null => list.reduce<string | null>((last, one) => (one.date !== null && (last === null || one.date > last) ? one.date : last), null);

function themeLine(log: Log, theme: Theme, list: readonly Request[], now: number, told = toldOf(log)(theme)): ThemeLine {
  const customer = customerRoots(log);
  const who = (some: readonly Request[]) => new Set(some.flatMap((one) => (one.customer === null ? [] : [customer(one.customer)!.id])));
  const all = who(list);
  const before = who(list.filter((one) => one.date === null || one.date <= dayAt(now - 7 * DAY)));
  return {
    id: theme.id,
    title: theme.title,
    about: theme.about,
    state: theme.state,
    customers: all.size,
    recent: who(list.filter((one) => one.date !== null && one.date > dayAt(now - 30 * DAY))).size,
    gained: all.size - before.size,
    requests: list.length,
    unnamed: list.filter((one) => one.customer === null).length,
    undated: list.filter((one) => one.date === null).length,
    last: lastOf(list),
    link: theme.link,
    shippedOn: theme.shippedOn,
    toTell: theme.state === "shipped" ? [...all].filter((id) => !told.has(id)).length : 0,
    again: theme.shippedOn === null ? 0 : list.filter((one) => one.date !== null && one.date > theme.shippedOn!).length,
  };
}
export const groupBy = <T,>(list: readonly T[], key: (one: T) => string | undefined): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const one of list) {
    const its = key(one);
    if (its === undefined) continue;
    if (!out.has(its)) out.set(its, []);
    out.get(its)!.push(one);
  }
  return out;
};

/** Everything the lists draw, counted. */
export function shown(log: Log, now: number): Shown {
  const [theme, customer, line] = [themeRoots(log), customerRoots(log), liner(log)];
  const rootOf = (one: Request) => (one.theme === null ? undefined : theme(one.theme)?.id);
  const counted = log.requests.filter((one) => one.state === "counted");
  // Nothing to decide on until a theme was looked for, or the looking ended without one.
  const ended = new Set(log.sources.filter((one) => one.state === "done").map((one) => one.id));
  const suggested = log.requests.filter((one) => one.state === "suggested" && (one.placed || ended.has(one.source)));
  const byTheme = groupBy(counted, rootOf);
  const waiting = groupBy(suggested, rootOf);
  const names = (list: readonly Request[]) => new Set(list.flatMap((one) => (one.customer === null ? [] : [customer(one.customer)!.id])));
  const bySource = groupBy(log.requests, (one) => one.source);
  const byCustomer = groupBy(counted, (one) => (one.customer === null ? undefined : customer(one.customer)?.id));
  const roots = log.themes.filter((one) => one.into === null);
  const toldIn = toldOf(log);
  const answers = (findings: readonly Finding[]) => {
    const its = [...new Set(findings.filter((one) => one.says === "answered").map((one) => theme(one.theme)))].filter((one) => one !== undefined);
    return { answered: its.length, toMark: its.filter((one) => one.state === "open").length };
  };
  const week = counted.filter((one) => one.date !== null && one.date > dayAt(now - 7 * DAY));
  return {
    version: log.version,
    sample: log.sample,
    themes: roots
      .filter((one) => one.state !== "proposed")
      .map((one) => themeLine(log, one, byTheme.get(one.id) ?? [], now, toldIn(one)))
      .sort((a, b) => b.customers - a.customers || b.requests - a.requests || a.title.localeCompare(b.title)),
    review: {
      groups: roots
        .filter((one) => waiting.has(one.id))
        .map((one) => {
          const [has, comes] = [byTheme.get(one.id) ?? [], waiting.get(one.id)!];
          return { theme: { id: one.id, title: one.title, about: one.about, state: one.state }, now: names(has).size, then: names([...has, ...comes]).size, requests: comes.map(line).sort(byDate) };
        })
        // New themes first: they are the ones that need thought.
        .sort((a, b) => Number(b.theme.state === "proposed") - Number(a.theme.state === "proposed") || b.requests.length - a.requests.length),
      loose: suggested.filter((one) => rootOf(one) === undefined).map(line),
      count: suggested.length,
    },
    customers: log.customers
      .filter((one) => one.into === null && byCustomer.has(one.id))
      .map((one) => {
        const list = byCustomer.get(one.id)!;
        return { id: one.id, name: one.name, requests: list.length, themes: new Set(list.map(rootOf)).size, last: lastOf(list) };
      })
      .sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name)),
    doubles: doubles(log),
    sources: log.sources.map(({ marks: _marks, left, ...one }) => {
      const list = bySource.get(one.id) ?? [];
      return {
        ...one,
        read: one.parts - left.length,
        found: list.length,
        counted: list.filter((each) => each.state === "counted").length,
        waiting: list.filter((each) => each.state === "suggested").length,
        stopped: canContinue({ ...one, marks: [], left }, now),
      };
    }),
    releases: log.releases.map(({ id, title, on, against, findings }) => ({ id, title, on, ...answers(findings), against: against.length })),
    toTell: new Set(
      roots.flatMap((one) => {
        if (one.state !== "shipped") return [];
        const told = toldIn(one);
        return [...names(byTheme.get(one.id) ?? [])].filter((id) => !told.has(id));
      }),
    ).size,
    week: { requests: week.length, customers: names(week).size },
    total: { requests: counted.length, customers: names(counted).size },
  };
}

export interface Tell {
  readonly id: string;
  readonly name: string;
  readonly people: readonly { readonly name: string; readonly email: string }[];
  readonly quote: string;
  readonly date: string | null;
  /** What they said about it after it shipped, which may be a fault in it. */
  readonly since: string | null;
  readonly told: boolean;
}
export interface Proof {
  readonly release: { readonly id: string; readonly title: string };
  readonly proof: string;
  readonly under: string;
}
/** What the notes of the release that brought `theme` say of it, when it was marked from one. */
export function proofOf(log: Log, theme: Theme): Proof | null {
  const root = themeRoots(log);
  for (const release of log.releases) {
    if (theme.state !== "shipped" || release.on !== theme.shippedOn) continue;
    const found = release.findings.find((one) => one.says === "answered" && root(one.theme)?.id === theme.id);
    if (found !== undefined) return { release: { id: release.id, title: release.title }, proof: found.proof, under: found.under };
  }
  return null;
}
export interface ThemePage {
  readonly theme: ThemeLine;
  readonly requests: readonly RequestLine[];
  /** Themes merged into this one, each with its own requests. */
  readonly merged: readonly { readonly id: string; readonly title: string; readonly requests: number }[];
  /** The release that brought it, and the line that says so. */
  readonly proof: Proof | null;
  /** Everyone who asked, for when it ships. */
  readonly tell: readonly Tell[];
  readonly version: number;
}
export const peopleOf = (list: readonly Request[]) => [...new Map(list.filter((one) => one.person !== "" || one.email !== "").map((one) => [`${nameKey(one.person)} ${one.email}`, { name: one.person, email: one.email }])).values()];

/** What one customer said about `theme`, newest first in `list`: what they asked before it shipped, and what they say since. */
export function askedOf(theme: Theme, list: readonly Request[]): { quote: string; date: string | null; since: string | null } {
  const late = list.filter((one) => one.date !== null && theme.shippedOn !== null && one.date > theme.shippedOn);
  const { quote, date } = list.find((one) => !late.includes(one)) ?? list[0]!;
  return { quote, date, since: late[0]?.quote ?? null };
}
/** One theme with its quotes, or null when it is gone. */
export function themePage(log: Log, id: string, now: number): ThemePage | null {
  const root = themeRoots(log);
  const theme = root(id);
  if (theme === undefined) return null;
  const customer = customerRoots(log);
  const list = log.requests.filter((one) => one.state === "counted" && one.theme !== null && root(one.theme)?.id === theme.id).sort(byDate);
  const told = toldOf(log)(theme);
  const line = liner(log);
  return {
    theme: themeLine(log, theme, list, now, told),
    requests: list.map(line),
    merged: log.themes.filter((one) => one.id !== theme.id && root(one.id)?.id === theme.id).map((one) => ({ id: one.id, title: one.title, requests: list.filter((each) => each.theme === one.id).length })),
    proof: proofOf(log, theme),
    tell: [...groupBy(list, (one) => (one.customer === null ? undefined : customer(one.customer)?.id))].map(([who, asked]) => ({ id: who, name: customer(who)!.name, people: peopleOf(asked), ...askedOf(theme, asked), told: told.has(who) })),
    version: log.version,
  };
}
export interface CustomerPage {
  readonly id: string;
  readonly name: string;
  readonly people: readonly { readonly name: string; readonly email: string }[];
  readonly requests: readonly RequestLine[];
  readonly merged: readonly { readonly id: string; readonly name: string }[];
  readonly version: number;
}
export function customerPage(log: Log, id: string): CustomerPage | null {
  const root = customerRoots(log);
  const customer = root(id);
  if (customer === undefined) return null;
  const list = log.requests.filter((one) => one.state === "counted" && one.customer !== null && root(one.customer)?.id === customer.id).sort(byDate);
  return { id: customer.id, name: customer.name, people: peopleOf(list), requests: list.map(liner(log)), merged: log.customers.filter((one) => one.id !== customer.id && root(one.id)?.id === customer.id).map(({ id: its, name }) => ({ id: its, name })), version: log.version };
}
export interface SourcePage {
  readonly source: SourceLine;
  readonly entries: readonly (Entry & { readonly requests: readonly (RequestLine & { readonly start: number; readonly end: number })[] })[];
  readonly version: number;
}
/** A source's own text, with where each request stands in it. */
export function sourcePage(log: Log, id: string, entries: readonly Entry[], now: number): SourcePage | null {
  const source = shown(log, now).sources.find((one) => one.id === id);
  if (source === undefined) return null;
  const line = liner(log);
  const byEntry = groupBy(log.requests.filter((one) => one.source === id), (one) => String(one.entry));
  return {
    source,
    entries: entries.map((entry, i) => ({
      ...entry,
      requests: (byEntry.get(String(i)) ?? []).flatMap((one) => {
        const place = find(entry.text, one.quote.replace(/…$/, ""));
        return place === undefined ? [] : [{ ...line(one), ...place }];
      }),
    })),
    version: log.version,
  };
}
/** Every accepted request, for a file. */
export const everything = (log: Log): RequestLine[] => log.requests.filter((one) => one.state === "counted").map(liner(log)).sort(byDate);
