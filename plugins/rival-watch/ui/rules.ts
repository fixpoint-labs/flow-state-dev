/**
 * The rules that decide what is news: what changed between two readings of a page, which changes are too
 * small to tell, when a page is due, and what each edit does to the record. Pure, and shared by the
 * screens and the server.
 */

/** One run of lines that changed together, with the lines around it that didn't. */
export interface Edit {
  readonly before: readonly string[];
  readonly after: readonly string[];
  /** What the lines stand under: a table row's column names, the plan or heading, or else the line above. */
  readonly above: string;
  readonly below: string;
  /** Lines of this edit that weren't kept, on each side. */
  readonly cut: { readonly before: number; readonly after: number };
}
export const KINDS = ["price", "plan", "product", "message", "other"] as const;
export type Kind = (typeof KINDS)[number];

/** What the model made of a change. */
export interface Reading {
  readonly headline: string;
  readonly matters: boolean;
  readonly why: string;
  readonly kind: Kind;
  readonly response: string;
}
/** A change handed to a teammate, and what came back. */
export interface Handover {
  readonly state: "sending" | "sent" | "answered" | "failed";
  readonly to: string;
  readonly name: string;
  readonly request: string;
  readonly at: number;
  readonly flow: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly answer: string;
}
/** Everything one check found new on one page. */
export interface Change {
  readonly id: string;
  readonly page: string;
  readonly rival: string;
  readonly url: string;
  readonly at: number;
  /** When the page was last read before this, so nothing claims to know the hour it changed. */
  readonly since: number;
  readonly edits: readonly Edit[];
  /** Edits beyond the ones kept. */
  readonly more: number;
  readonly reading: Reading | null;
  /** Times a model was tried on it. */
  readonly tries: number;
  readonly seen: boolean;
  readonly handover: Handover | null;
}
/** A change too small to tell, and the rule that said so. */
export interface Small {
  readonly rival: string;
  readonly at: number;
  readonly before: string;
  readonly after: string;
  readonly why: string;
}
export interface Trouble {
  /** `gone`: most of the text is missing. `moved`: the address leads to another page. Only the user can say whether that is right. */
  readonly kind: "failed" | "gone" | "moved";
  readonly said: string;
  readonly since: number;
}
/** A page being watched. Its text is kept apart, on the server. */
export interface Page {
  readonly id: string;
  readonly rival: string;
  readonly url: string;
  readonly added: number;
  readonly words: number;
  /** The last good reading. */
  readonly readAt: number;
  readonly triedAt: number;
  readonly tries: number;
  readonly trouble: Trouble | null;
  /** A few telling lines of the page as it is, for the days before anything changed. */
  readonly facts: readonly string[];
}
export interface Watch {
  readonly pages: readonly Page[];
  readonly changes: readonly Change[];
  readonly small: readonly Small[];
  /** What the user sells, so a suggestion fits. */
  readonly about: string;
  readonly timeZone: string;
  readonly paused: boolean;
  /** When the running check began; 0 while none runs. */
  readonly checking: number;
  readonly version: number;
}
export const NOTHING: Watch = { pages: [], changes: [], small: [], about: "", timeZone: "UTC", paused: false, checking: 0, version: 0 };

/** How much is kept: pages, changes and small changes in all, edits in a change, lines in an edit, and lines of a page. */
export const MOST = { pages: 10, changes: 120, small: 40, edits: 12, priceEdits: 20, linesInEdit: 10, lines: 2000 } as const;
export const LONGEST = { rival: 40, url: 500, about: 200, headline: 80, why: 180, response: 320, request: 600, answer: 6000, line: 400 } as const;
/** The hour each morning's check is due, in the user's own time zone. */
export const HOUR = 8;
/** A check that hasn't ended by then was cut off. */
export const CHECK_ENDS = 120_000;
/** Times a page that can't be read is tried in one morning, and a change is put to the model at all. */
const TRIES = 3;

/** Something the rules turn down, in words for the user. */
export class Refused extends Error {}

// --- Lines -------------------------------------------------------------------------------------

/** What a line says, without its case, punctuation and spacing. Digits, currency, percent, ticks and table cells stay. */
export const keyOf = (line: string): string =>
  line
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[✓✔☑✅]/gu, " yes ")
    .replace(/[✗✘✕✖❌☒×]/gu, " no ")
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/(\d)\.(?=\d)/g, "$1\u0001")
    .replace(/[^\p{L}\p{N}\p{Sc}%+|\u0001]+/gu, " ")
    .replaceAll("\u0001", ".")
    .trim();

const wordsIn = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.split(/\s+/).filter(Boolean).length, 0);
export const countWords = wordsIn;

/** Currencies written as letters. */
const CODES = "usd|eur|gbp|cad|aud|nzd|chf|sek|nok|dkk|pln|czk|huf|ron|inr|jpy|cny|brl|mxn|zar|sgd|hkd|ils|aed|krw|kr|rs|zł";
const AMOUNT = `(?:\\p{Sc}|(?<![\\p{L}\\d])(?:${CODES})) ?\\d[\\d.,]*|\\d[\\d.,]* ?(?:\\p{Sc}|(?:${CODES})(?!\\p{L}))`;
const HAS_AMOUNT = new RegExp(AMOUNT, "iu");

/** Words that make a line worth telling whatever else is true of it: money, limits, plans, time to try. */
const WEIGHTY = /[\p{Sc}%✓✔☑✅✗✘✕✖❌☒]|\b(contacts?|e-?mails?|messages?|requests?|minutes?|[gmt]b|storage|includ\w+|available|shut\w*|free|trial|plans?|tiers?|seats?|users?|members?|projects?|limits?|unlimited|credits?|pric\w+|discounts?|off|per|month(ly)?|year(ly)?|annual(ly)?|billed|refunds?|enterprise|deprecat\w+|sunset\w*|retir\w+|ends?|ending|support|sla)\b/iu;
const isWeighty = (line: string) => WEIGHTY.test(line) || HAS_AMOUNT.test(line);

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATES = new RegExp(
  [
    "\\b\\d{4}-\\d{2}-\\d{2}(?:t[\\d:.]+z?)?\\b",
    // Dots need a whole year, or a version number would pass for a date.
    "\\b(?:0?[1-9]|[12]\\d|3[01])(?:/(?:0?[1-9]|[12]\\d|3[01])/(?:\\d{4}|\\d{2})|\\.(?:0?[1-9]|1[0-2])\\.(?:19|20)\\d{2})\\b",
    `\\b${MONTH}\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?\\b`,
    `\\b\\d{1,2}(?:st|nd|rd|th)? ${MONTH}\\.?(?:,? \\d{4})?\\b`,
    `\\b${MONTH}\\.? \\d{4}\\b`,
    "\\b\\d{1,2}:\\d{2}(?::\\d{2})?(?: ?[ap]\\.?m\\.?)?\\b",
    "\\b(?:\\d+|an?|one|a few) (?:second|minute|hour|day|week|month|year)s? ago\\b",
    "\\b(?:just now|today|yesterday)\\b",
    "(?:©|\\(c\\)|copyright) ?(?:\\d{4})?(?: ?[-–] ?\\d{4})?",
  ].join("|"),
  "giu",
);
const withoutDates = (line: string) => line.replace(DATES, "\u0002");
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

const numbersIn = (line: string) => (line.match(NUMBER) ?? []).map((text) => Number(text.replaceAll(",", "")));

/** What a page says to show how popular it is. A number without such words may be a price or a limit. */
const POPULAR = /\b(trusted|loved|used by|join(ed)?|happy|answered|served|processed|delivered|downloads?|installs?|reviews?|ratings?|stars?|followers?)\b/i;
const CROWD = /\b(customers|companies|businesses|teams|shops|stores|people)\b/i;
/** Whether `line` counts something up. Limits are round numbers and say "up to"; a crowd's number is neither. */
const isCounter = (line: string) => !/\b(up to|max|maximum|at most)\b/i.test(line) && (POPULAR.test(line) || (CROWD.test(line) && numbersIn(line).every((one) => one < 1000 || one % 100 !== 0)));

/** A page saying when it was last looked after: the date is no news, although the line speaks of prices. */
const CARED_FOR = /^[\p{L} ]{0,30}\b(updated|reviewed|checked|verified)\b(?!.*[\p{Sc}%])/iu;

/** Why the change from `before` to `after` is too small to tell; `undefined` when it isn't, and whenever there is doubt. */
export function tooSmall(before: string, after: string): string | undefined {
  if ([before, after].some((line) => isWeighty(line) && !CARED_FOR.test(line))) return undefined;
  if (withoutDates(before) !== before || withoutDates(after) !== after) {
    if (keyOf(withoutDates(before)) === keyOf(withoutDates(after))) return "Only a date or time";
  }
  if (before === "" || after === "") return undefined;
  if (isCounter(before) && keyOf(before.replace(NUMBER, "#")) === keyOf(after.replace(NUMBER, "#"))) {
    const [was, is] = [numbersIn(before), numbersIn(after)];
    const crept = was.every((one, i) => one === is[i] || ((one >= 1000 || /\d[km]\b/i.test(before)) && Math.abs(is[i]! - one) / one < 0.1));
    if (crept) return "A counter moved a little";
  }
  return undefined;
}

// --- Comparing two readings --------------------------------------------------------------------

/** How often a line has gone from a page, by its key, so one that keeps coming and going goes quiet. */
export type Comings = Readonly<Record<string, number>>;
/** What two readings come to: the news, what was set aside, and how often each line came and went. */
export interface Compared {
  readonly edits: readonly Edit[];
  readonly small: readonly { readonly before: string; readonly after: string; readonly why: string }[];
  readonly comings: Comings;
}

/** The pairs of equal lines in both, in order: the longest run of lines that stayed. */
function stayed(before: readonly string[], after: readonly string[]): [number, number][] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let [endA, endB] = [before.length, after.length];
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) (endA -= 1), (endB -= 1);
  const [rows, columns] = [endA - start, endB - start];
  const longest = Array.from({ length: rows + 1 }, () => new Uint16Array(columns + 1));
  for (let i = rows - 1; i >= 0; i -= 1) for (let j = columns - 1; j >= 0; j -= 1) longest[i]![j] = before[start + i] === after[start + j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i += 1) pairs.push([i, i]);
  for (let i = 0, j = 0; i < rows && j < columns; ) {
    if (before[start + i] === after[start + j]) pairs.push([start + i++, start + j++]);
    else if (longest[i + 1]![j]! >= longest[i]![j + 1]!) i += 1;
    else j += 1;
  }
  for (let i = 0; endA + i < before.length; i += 1) pairs.push([endA + i, endB + i]);
  return pairs;
}

/** How alike two lines are, 0 to 1, by the words they share. */
export function likeness(a: string, b: string): number {
  const [left, right] = [new Set(keyOf(a).split(" ")), new Set(keyOf(b).split(" "))];
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

const PLAN = /^(?!for )(?:\S+ ){0,2}(?:free|basic|starter|solo|personal|standard|plus|pro|professional|premium|growth|team|teams|business|scale|enterprise)(?: (?:plan|tier))?$/i;
/** A line that is a price: an amount, or the one word "Free", outside a table and outside running text. */
const isPriceLine = (line: string) => line.length <= 60 && !line.includes("|") && (HAS_AMOUNT.test(line) || /^free$/i.test(line));
/** Whether a line may be a plan's name: it is one of the usual names, or the page's own heading. */
type Names = (line: string) => boolean;
const namesFrom = (headings: readonly string[]): Names => {
  const known = new Set(headings.map(keyOf));
  return (line) => PLAN.test(line) || (known.has(keyOf(line)) && !HAS_AMOUNT.test(line));
};
/** The most lines between a plan's name and a price of it. */
const CARD = 6;
/** For each price in `lines`, where the plan it belongs to is named: by a name close above, or else by the nearest line no other card repeats. */
function plansOf(lines: readonly string[], isName: Names): Map<number, number> {
  const keys = lines.map(keyOf);
  const times = new Map<string, number>();
  for (const key of keys) times.set(key, (times.get(key) ?? 0) + 1);
  const plans = new Map<number, number>();
  lines.forEach((line, at) => {
    if (!hasPrice(line)) return;
    let nearest: number | undefined;
    for (let i = at - 1; i >= 0; i -= 1) {
      if (isName(lines[i]!) && at - i <= CARD) {
        nearest = i;
        break;
      }
      // Past another price it is another card, unless the two stand together, as an old price and a new one do.
      if (isPriceLine(lines[i]!) && nearest !== undefined) break;
      if (!/[\d\p{Sc}]/u.test(lines[i]!) && times.get(keys[i]!) === 1) nearest ??= i;
      if (nearest !== undefined && at - i >= CARD) break;
    }
    if (nearest !== undefined) plans.set(at, nearest);
  });
  return plans;
}
/** The first row of the table the row at `at` is in: the names of its columns. A table may have a heading between two rows. */
function columnsOf(lines: readonly string[], at: number): number | undefined {
  let first: number | undefined;
  for (let i = at - 1; i >= 0 && (lines[i]!.includes("|") || lines[i - 1]?.includes("|")); i -= 1) if (lines[i]!.includes("|")) first = i;
  return first;
}
/**
 * Of the lines that didn't stay, the ones that only changed places: one gone for one come. A plan that
 * loses a line another plan still has really lost it. A feature that went to
 * another plan, or a price without its heading, didn't just move. In a table the row names it already.
 */
function movedLines(before: readonly string[], after: readonly string[], plans: readonly [Map<number, number>, Map<number, number>], pairs: readonly (readonly [number, number])[], isName: Names): [Set<number>, Set<number>] {
  const [keptBefore, keptAfter] = [new Set(pairs.map(([i]) => i)), new Set(pairs.map(([, j]) => j))];
  const planAt = (lines: readonly string[], i: number) => {
    const plan = plans[lines === before ? 0 : 1].get(i);
    return plan === undefined ? "" : keyOf(lines[plan]!);
  };
  /** The plan a feature belongs to. */
  const planOver = (lines: readonly string[], at: number) => {
    for (let i = at - 1; i >= 0; i -= 1) {
      if (isName(lines[i]!)) return keyOf(lines[i]!);
      if (hasPrice(lines[i]!)) return planAt(lines, i);
    }
    return "";
  };
  const placeOf = (lines: readonly string[], i: number) => {
    const line = lines[i]!;
    // A plan's own name, with its price under it, may stand anywhere.
    const free = line.includes("|") || isName(line) || hasPrice(lines[i + 1] ?? "");
    return `${keyOf(line)}\n${hasPrice(line) ? (line.includes("|") ? "" : planAt(lines, i)) : free ? "" : planOver(lines, i)}`;
  };
  const came = new Map<string, number[]>();
  after.forEach((_, j) => {
    if (keptAfter.has(j)) return;
    const place = placeOf(after, j);
    came.set(place, [...(came.get(place) ?? []), j]);
  });
  const [from, to] = [new Set<number>(), new Set<number>()];
  before.forEach((_, i) => {
    const j = keptBefore.has(i) ? undefined : came.get(placeOf(before, i))?.shift();
    if (j !== undefined) from.add(i), to.add(j);
  });
  return [from, to];
}

/** The first place from `from` up to `to` that isn't in `moved`. */
const firstFrom = (from: number, to: number, moved: ReadonlySet<number>): number | undefined => {
  for (let i = from; i < to; i += 1) if (!moved.has(i)) return i;
  return undefined;
};
/** Somebody's words about the product: an amount in there is no price. */
const isQuote = (line: string) => /^["“„«‘]/.test(line);

/** What changed from `before` to `after`, and what of it is too small to tell. `headings`: the lines of either that were headings. */
export function compare(before: readonly string[], after: readonly string[], comings: Comings = {}, headings: readonly string[] = []): Compared {
  const [keysBefore, keysAfter] = [before.map(keyOf), after.map(keyOf)];
  const edits: Edit[] = [];
  const small: { before: string; after: string; why: string }[] = [];
  const counted = new Map(Object.entries(comings));
  const isName = namesFrom(headings);
  const plans = [plansOf(before, isName), plansOf(after, isName)] as const;
  // A price stays only with its plan: the same amount under another plan is a changed price.
  const placed = (lines: readonly string[], keys: readonly string[], of: Map<number, number>) => keys.map((key, i) => (isPriceLine(lines[i]!) ? `${key}\n${of.has(i) ? keys[of.get(i)!] : ""}` : key));
  const pairs = stayed(placed(before, keysBefore, plans[0]), placed(after, keysAfter, plans[1]));
  const [movedFrom, movedTo] = movedLines(before, after, plans, pairs, isName);
  const nameOver = (lines: readonly string[], at: number) => {
    for (let i = at - 1; i >= 0; i -= 1) if (isName(lines[i]!)) return i;
    return undefined;
  };
  /** What the changed line at `at` stands under, if that says more than the line above it does. */
  const under = (lines: readonly string[], of: Map<number, number>, at: number | undefined, from: number) => {
    if (at === undefined) return undefined;
    const top = lines[at]!.includes("|") ? columnsOf(lines, at) : isPriceLine(lines[at]!) ? of.get(at) : isName(lines[at]!) ? undefined : nameOver(lines, at);
    return top === undefined || top >= from ? undefined : lines[top];
  };
  const isCut = before.length >= MOST.lines || after.length >= MOST.lines;
  let [a, b] = [0, 0];
  for (const [nextA, nextB] of [...pairs, [before.length, after.length] as const]) {
    // Beside a line that stayed, an equal price is the same one, although its plan got another name.
    let [endA, endB] = [nextA, nextB];
    while (a < endA && b < endB && keysBefore[a] === keysAfter[b]) (a += 1), (b += 1);
    while (a < endA && b < endB && keysBefore[endA - 1] === keysAfter[endB - 1]) (endA -= 1), (endB -= 1);
    const firsts = [firstFrom(a, endA, movedFrom), firstFrom(b, endB, movedTo)] as const;
    const gone: string[] = [];
    const come: string[] = [];
    for (let i = a; i < endA; i += 1) if (!movedFrom.has(i)) gone.push(before[i]!);
    for (let j = b; j < endB; j += 1) if (!movedTo.has(j)) come.push(after[j]!);
    if (isCut && nextA === before.length && nextB === after.length) {
      // Past the most lines kept, a line at the end can come or go by the cut alone. One in another's place can't.
      const both = Math.min(gone.length, come.length);
      gone.length = come.length = both;
    }
    for (const line of gone) {
      const [key, times] = [keyOf(line), counted.get(keyOf(line)) ?? 0];
      // Last again, as the one that left most recently.
      counted.delete(key);
      counted.set(key, times + 1);
    }
    const flickers = (line: string) => (Object.hasOwn(comings, keyOf(line)) ? comings[keyOf(line)]! : 0) >= 2 && (!isWeighty(line) || isQuote(line));
    // Each line that went, beside the new line it most likely became.
    const left = [...come];
    const stay: string[] = [];
    for (const line of gone) {
      const at = left.findIndex((other) => tooSmall(line, other) !== undefined);
      const [became] = at < 0 ? [""] : left.splice(at, 1);
      const why = flickers(line) && at < 0 ? "Keeps coming and going" : tooSmall(line, became!);
      if (why === undefined) stay.push(line);
      else small.push({ before: line, after: became!, why });
    }
    const fresh = left.filter((line) => {
      const why = flickers(line) ? "Keeps coming and going" : tooSmall("", line);
      if (why !== undefined) small.push({ before: "", after: line, why });
      return why === undefined;
    });
    if (stay.length > 0 || fresh.length > 0) edits.push({ before: stay, after: fresh, above: under(before, plans[0], firsts[0], a) ?? under(after, plans[1], firsts[1], b) ?? before[a - 1] ?? after[b - 1] ?? "", below: before[endA] ?? after[endB] ?? "", cut: { before: 0, after: 0 } });
    if (nextA < before.length && nextB < after.length && before[nextA] !== after[nextB]) small.push({ before: before[nextA]!, after: after[nextB]!, why: "Only punctuation or capitals" });
    [a, b] = [nextA + 1, nextB + 1];
  }
  const moved = movedTo.size;
  if (moved > 0) small.push({ before: "", after: moved === 1 ? "1 line moved" : `${moved} lines moved`, why: "Only changed places" });
  // Keep the lines that left most often, and of those the latest.
  const kept = [...counted].reverse().sort((x, y) => y[1] - x[1]).slice(0, 200).reverse();
  return { edits, small, comings: Object.fromEntries(kept) };
}

/** Whether `after` lost so much of `before` that it may be a block or error page rather than news. */
export const lostMost = (before: readonly string[], after: readonly string[]): boolean => wordsIn(before) >= 20 && wordsIn(after) < wordsIn(before) * 0.4;

/** Whether every price left the text while the page is still there: more likely a script fills them in now than that nothing has a price. */
export const lostPrices = (before: readonly string[], after: readonly string[]): boolean => before.filter((line) => HAS_AMOUNT.test(line)).length >= 2 && !after.some((line) => HAS_AMOUNT.test(line));

const PRICE = new RegExp(`${AMOUNT}|\\bfree\\b`, "iu");
/** Whether `line` names a price, free included. */
export const hasPrice = (line: string): boolean => PRICE.test(line);
/** A few lines that say what the page offers now: its prices with their plans, or else what stands from `heading` on. */
export const tellingLines = (lines: readonly string[], heading?: string, headings: readonly string[] = []): string[] => {
  const isName = namesFrom(headings);
  const plans = plansOf(lines, isName);
  const all = lines.flatMap((line, i) => (isPriceLine(line) && HAS_AMOUNT.test(line) && !isQuote(line) ? [{ line, plan: plans.has(i) ? lines[plans.get(i)!]! : "" }] : []));
  const named = all.filter(({ plan }) => isName(plan));
  const prices = (named.length > 0 ? named : all).map(({ line, plan }) => (plan === "" ? line : `${fit(plan, 40)}: ${line}`));
  const short = lines.slice(Math.max(0, heading === undefined ? 0 : lines.indexOf(heading))).filter((line) => line.length <= 90);
  return [...new Set(prices.length > 0 ? prices : short.slice(0, 4))].slice(0, 6);
};

/** `edits` cut down to what is kept and shown, the weightiest first, and how many were left out. */
export function keepEdits(all: readonly Edit[]): { edits: Edit[]; more: number } {
  // A page often holds its prices twice, for a wide screen and for a narrow one.
  const edits = [...new Map(all.map((edit) => [JSON.stringify([edit.above, edit.before, edit.after]), edit])).values()];
  const money = edits.filter(changesAmount).length;
  const most = Math.max(MOST.edits, Math.min(money, MOST.priceEdits));
  const weight = (edit: Edit) => (changesAmount(edit) ? 3 : [...edit.before, ...edit.after].some((line) => HAS_AMOUNT.test(line)) ? 2 : isWeighty([...edit.before, ...edit.after].join(" ")) ? 1 : 0);
  /** The most telling lines, in their own order. */
  const cut = (all: readonly string[]) => {
    if (all.length <= MOST.linesInEdit) return all;
    // A table drawn without a table repeats "Included" and "Free" for each of its cells.
    const lines = [...new Set(all)];
    const rank = (line: string) => (HAS_AMOUNT.test(line) ? 0 : !line.includes(" ") ? 3 : isWeighty(line) ? 1 : 2);
    const best = lines.map((line, i) => ({ line, i })).sort((x, y) => rank(x.line) - rank(y.line) || x.i - y.i).slice(0, MOST.linesInEdit);
    return best.sort((x, y) => x.i - y.i).map(({ line }) => line);
  };
  const ranked = edits.map((edit, i) => ({ edit, i })).sort((x, y) => weight(y.edit) - weight(x.edit) || x.i - y.i);
  return {
    edits: ranked.slice(0, most).map(({ edit }) => {
      const [before, after] = [cut(edit.before), cut(edit.after)];
      return { ...edit, before, after, cut: { before: edit.before.length - before.length, after: edit.after.length - after.length } };
    }),
    more: Math.max(0, edits.length - most),
  };
}

/** `text` cut in the words of `before` and `after` that differ: each part, and whether it is on both sides. */
export function marks(line: string, other: string): { text: string; same: boolean }[] {
  const theirs = new Set(keyOf(other).split(" "));
  const parts: { text: string; same: boolean }[] = [];
  for (const word of line.split(/(?<=\s)/)) {
    const key = keyOf(word);
    const same = key === "" ? (parts.at(-1)?.same ?? true) : key.split(" ").every((one) => theirs.has(one));
    const last = parts.at(-1);
    if (last?.same === same) last.text += word;
    else parts.push({ text: word, same });
  }
  // A mark ends with its word, not with the space after it.
  return parts.flatMap((part) => {
    const word = part.text.trimEnd();
    return part.same || word === part.text ? [part] : [{ ...part, text: word }, { text: part.text.slice(word.length), same: true }];
  });
}

// --- When a page is due ------------------------------------------------------------------------

const DAY = 86_400_000;
/** The clock's hour, minute and second at `at` in `timeZone`. */
function clock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const of = (type: string) => Number(parts.find((part) => part.type === type)!.value);
  return ((of("hour") * 60 + of("minute")) * 60 + of("second")) * 1000 + (at % 1000);
}
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
/** The last time the morning check was due, at or before `now`. */
export function lastDue(now: number, timeZone: string): number {
  const since = clock(now, timeZone) - HOUR * 3_600_000;
  const due = now - (since >= 0 ? since : since + DAY);
  // Between then and now the clocks may have changed.
  return due - (clock(due, timeZone) - HOUR * 3_600_000);
}
/** Whether the hourly look should read `page`: this morning's reading is missing, and it hasn't been tried out. */
export function isDue(page: Page, now: number, timeZone: string): boolean {
  const due = lastDue(now, timeZone);
  if (page.readAt >= due && page.trouble === null) return false;
  // A page only the user can settle, and one that failed, are read again each morning.
  return page.triedAt < due || (page.trouble?.kind === "failed" && page.tries < TRIES);
}
/** Whether a check is running, and not cut off. */
export const isChecking = (watch: Watch, now: number): boolean => watch.checking > 0 && now - watch.checking < CHECK_ENDS;
/** Changes no model has read yet, and that are still worth trying. */
export const unread = (watch: Watch): Change[] => watch.changes.filter((one) => one.reading === null && one.tries < TRIES);

// --- Telling it --------------------------------------------------------------------------------

/** Cut `text` to `most` characters at the end of a sentence, or of a word. One line. */
export function fit(text: string, most: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= most) return line;
  const cut = line.slice(0, most - 1);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (sentence > most / 2) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), most / 2)).replace(/[\s,;:]+$/, "")}…`;
}

const AMOUNTS = new RegExp(`${AMOUNT}|\\bfree (?:plan|tier|trial)\\b|^free$`, "giu");
const amountsIn = (lines: readonly string[]) => lines.flatMap((line) => (isQuote(line) ? [] : (line.match(AMOUNTS) ?? []))).map(keyOf).sort().join();
const changesAmount = (edit: Edit): boolean => amountsIn(edit.before) !== amountsIn(edit.after);
/** Whether an amount of money came, went or changed. */
export const movesMoney = (change: Change): boolean => change.edits.some(changesAmount);
/** A change worth telling: not yet read, found to matter, or about money. No model can wave a price away. */
export const isNews = (change: Change): boolean => change.reading === null || change.reading.matters || movesMoney(change);
const quote = (line: string) => `“${fit(line, 34)}”`;
/** What to call a change: the model's words, or the page's own until there are some. */
export function headlineOf(change: Change): string {
  if (change.reading !== null) return change.reading.headline;
  const [edit] = change.edits;
  if (edit === undefined) return `${change.rival} changed its page`;
  const [before, after] = [edit.before[0], edit.after[0]];
  if (after === undefined) return `${quote(before!)} is gone from ${change.rival}`;
  if (before === undefined) return `${quote(after)} is new at ${change.rival}`;
  return `${change.rival} changed ${quote(before)} to ${quote(after)}`;
}

export const sameRival = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const NTH = ["", "", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];
const OF_KIND: Partial<Record<Kind, string>> = { price: "price change", plan: "change to its plans", product: "product change", message: "change of message" };
/** What the history adds to `change`: that it is the third of its kind since a month. */
export function pattern(changes: readonly Change[], change: Change, locale?: string): string | undefined {
  const kind = change.reading?.kind;
  if (kind === undefined || OF_KIND[kind] === undefined) return undefined;
  const alike = changes.filter((one) => sameRival(one.rival, change.rival) && one.at <= change.at && isNews(one) && one.reading?.kind === kind);
  if (alike.length < 2) return undefined;
  const first = Math.min(...alike.map((one) => one.at));
  const days = (change.at - first) / DAY;
  // Two within a day or two are no pattern yet.
  if (days < 2) return undefined;
  const since = days > 300 ? { month: "long", year: "numeric" } as const : days > 27 ? { month: "long" } as const : { day: "numeric", month: "long" } as const;
  return `${NTH[alike.length] ?? `${alike.length}th`} ${OF_KIND[kind]} since ${new Intl.DateTimeFormat(locale, since).format(first)}`;
}

/**
 * The message a teammate gets, whole. It goes out as the user's own words, so nothing a page said is added
 * to it: only `request`, which they saw in the field and could change, and what they typed themselves.
 */
export function messageFor(change: Change, request: string, about = ""): string {
  const plain = (text: string, most: number) => fit(text.replace(/[<>`]/g, " "), most);
  return [
    request.trim(),
    "",
    `What this is about: our competitor ${change.rival} changed its page, ${change.url}`,
    `"We" and "our" mean our own business${about === "" ? "" : ` (${plain(about, LONGEST.about)})`}, never ${change.rival}. Leave a gap for what you don't know about us.`,
    "",
    `Everything you have been told about the change is in the request above. Leave a gap for what it doesn't say about ${change.rival}.`,
    "",
    "Only write a draft, and answer with it here, ready to paste: plain text, no Markdown. Don't open links, read files, hand this on or send anything.",
  ].join("\n");
}

// --- The record --------------------------------------------------------------------------------

export const freshRival = (url: string): string => {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const labels = host.split(".");
  // In "shop.co.uk" the name comes before the "co".
  const name = labels.at(labels.length > 2 && /^(?:co|com|org|net|gov|ac)\.[a-z]{2}$/.test(labels.slice(-2).join(".")) ? -3 : -2) ?? host;
  return /^[\d.[\]:]+$/.test(host) ? host : name[0]!.toUpperCase() + name.slice(1);
};
/** `typed` as a whole address, or a refusal in words. */
export function addressOf(typed: string): string {
  const text = typed.trim();
  if (text === "") throw new Refused("Paste the address of a page first.");
  if (text.length > LONGEST.url) throw new Refused("That address is too long.");
  const whole = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(whole)) throw new Refused("That doesn't look like a web address. Copy it from your browser's address bar.");
  const url = new URL(whole);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Refused("Only web pages can be checked, so the address starts with https://.");
  if (!url.hostname.includes(".") && !url.hostname.includes(":")) throw new Refused("That doesn't look like a web address. Copy it from your browser's address bar.");
  url.hash = "";
  return url.href;
}

/** What one reading of a page came to. */
export type Outcome =
  | { readonly kind: "read"; readonly words: number; readonly facts: readonly string[]; readonly change: Omit<Change, "rival" | "url" | "seen" | "tries" | "reading" | "handover"> | null; readonly small: readonly Omit<Small, "rival">[] }
  | { readonly kind: "trouble"; readonly trouble: Omit<Trouble, "since"> };

/** Everything that can happen to the record. */
export type Act =
  | { readonly do: "watch"; readonly page: Page; readonly timeZone: string }
  | { readonly do: "stop"; readonly page: string }
  | { readonly do: "forget"; readonly rival: string }
  | { readonly do: "settings"; readonly about?: string; readonly paused?: boolean; readonly timeZone?: string }
  | { readonly do: "checking"; readonly on: boolean }
  | { readonly do: "outcome"; readonly page: string; readonly outcome: Outcome }
  | { readonly do: "reading"; readonly id: string; readonly reading: Reading | null }
  | { readonly do: "again"; readonly id: string }
  | { readonly do: "seen"; readonly id: string }
  | { readonly do: "handing"; readonly id: string; readonly to: string; readonly name: string; readonly request: string }
  /** `at`: which claim this settles, so a late window can't settle somebody else's. */
  | { readonly do: "handed"; readonly id: string; readonly at: number; readonly flow: string; readonly sessionId: string; readonly requestId: string }
  | { readonly do: "answered"; readonly id: string; readonly requestId: string; readonly answer: string | null }
  | { readonly do: "notHanded"; readonly id: string; readonly at: number };

/** A handover nobody confirmed within this long can be tried again. */
export const HANDING_ENDS = 60_000;
export const canHandOver = (change: Change, now: number): boolean => change.handover === null || change.handover.state === "failed" || (change.handover.state === "sending" && now - change.handover.at > HANDING_ENDS);

/** The record after `act`. Throws {@link Refused} when the rules turn it down. */
export function apply(watch: Watch, act: Act, now: number): Watch {
  const next = (part: Partial<Watch>): Watch => ({ ...watch, ...part, version: watch.version + 1 });
  const changed = (id: string, how: (change: Change) => Change): Watch => {
    if (!watch.changes.some((one) => one.id === id)) throw new Refused("That change isn't here any more.");
    return next({ changes: watch.changes.map((one) => (one.id === id ? how(one) : one)) });
  };
  switch (act.do) {
    case "watch": {
      if (watch.pages.some((one) => one.url === act.page.url)) throw new Refused("That page is already on the list.");
      if (watch.pages.length >= MOST.pages) throw new Refused(`${MOST.pages} pages is the most. Stop one to add another.`);
      return next({ pages: [...watch.pages, act.page], timeZone: isTimeZone(act.timeZone) ? act.timeZone : watch.timeZone });
    }
    case "stop":
      return next({ pages: watch.pages.filter((one) => one.id !== act.page) });
    case "forget": {
      if (watch.pages.some((one) => sameRival(one.rival, act.rival))) throw new Refused(`${act.rival} still has a page here. Stop that first.`);
      return next({ changes: watch.changes.filter((one) => !sameRival(one.rival, act.rival)), small: watch.small.filter((one) => !sameRival(one.rival, act.rival)) });
    }
    case "settings": {
      if ((act.about?.length ?? 0) > LONGEST.about) throw new Refused(`Keep that to ${LONGEST.about} characters.`);
      return next({
        ...(act.about === undefined ? {} : { about: act.about.trim() }),
        ...(act.paused === undefined ? {} : { paused: act.paused }),
        ...(act.timeZone !== undefined && isTimeZone(act.timeZone) ? { timeZone: act.timeZone } : {}),
      });
    }
    case "checking":
      if (act.on && isChecking(watch, now)) throw new Refused("A check is already running.");
      return next({ checking: act.on ? now : 0 });
    case "outcome": {
      const page = watch.pages.find((one) => one.id === act.page);
      // Stopped while it was being read.
      if (page === undefined) return watch;
      const { outcome } = act;
      const put = (part: Partial<Page>, rest: Partial<Watch> = {}) => next({ ...rest, pages: watch.pages.map((one) => (one === page ? { ...page, ...part, triedAt: now } : one)) });
      if (outcome.kind === "trouble") {
        const trouble = { ...outcome.trouble, since: page.trouble?.kind === outcome.trouble.kind ? page.trouble.since : now };
        return put({ trouble, tries: page.triedAt < lastDue(now, watch.timeZone) ? 1 : page.tries + 1 });
      }
      const { change } = outcome;
      const known = change === null || watch.changes.some((one) => one.id === change.id);
      return put(
        { trouble: null, tries: 0, readAt: now, words: outcome.words, facts: outcome.facts },
        {
          changes: known ? watch.changes : [{ ...change, rival: page.rival, url: page.url, reading: null, tries: 0, seen: false, handover: null }, ...watch.changes].slice(0, MOST.changes),
          small: [...outcome.small.map((one) => ({ ...one, rival: page.rival })), ...watch.small].slice(0, MOST.small),
        },
      );
    }
    case "reading":
      return changed(act.id, (one) => {
        // News on screen never changes its words: the first reading stays.
        if (one.reading !== null) return one;
        const read = { ...one, tries: one.tries + 1, reading: act.reading };
        return { ...read, seen: one.seen || !isNews(read) };
      });
    case "again":
      return changed(act.id, (one) => ({ ...one, tries: 0 }));
    case "seen":
      return changed(act.id, (one) => ({ ...one, seen: true }));
    case "handing":
      return changed(act.id, (one) => {
        if (!canHandOver(one, now)) throw new Refused(`${one.handover!.name} already has this.`);
        const request = act.request.trim();
        if (request === "") throw new Refused("Say what you want first.");
        if (request.length > LONGEST.request) throw new Refused(`Keep that to ${LONGEST.request} characters.`);
        return { ...one, seen: true, handover: { state: "sending", to: act.to, name: act.name, request, at: now, flow: "", sessionId: "", requestId: "", answer: "" } };
      });
    case "handed":
      return changed(act.id, (one) => {
        if (one.handover?.at !== act.at || one.handover.requestId !== "") return one;
        return { ...one, handover: { ...one.handover, state: "sent", flow: act.flow, sessionId: act.sessionId, requestId: act.requestId } };
      });
    case "answered":
      return changed(act.id, (one) => {
        // Every open window reports the same answer; the first one is kept.
        if (one.handover?.state !== "sent" || one.handover.requestId !== act.requestId) return one;
        return { ...one, handover: { ...one.handover, state: act.answer === null ? "failed" : "answered", answer: (act.answer ?? "").slice(0, LONGEST.answer) } };
      });
    case "notHanded":
      return changed(act.id, (one) => (one.handover?.state === "sending" && one.handover.at === act.at ? { ...one, handover: { ...one.handover, state: "failed" } } : one));
  }
}
