/**
 * The facts of one document: which sentences state them, what each rests on, and how they follow
 * the document from version to version. Pure, and one copy for the screens and the server.
 *
 * What is known of a sentence stays true while that sentence stays as it is. So a new version only
 * has its new sentences checked, and a fact whose sentence is gone goes with it.
 */
import { clip, corrected, find, linkTo, LONGEST, type Material, oneLine, prove, readable, Refused, siteOf, type Source, type Swap, whole } from "./text";

/** `backed`: a source states it. `disputed`: a source says otherwise. `none`: nothing the document was made from settles it. */
export type Kind = "backed" | "disputed" | "none";
export interface Passage {
  readonly source: Source;
  readonly words: string;
}
export interface Fact {
  readonly id: string;
  /** The words that state it, exactly as they stand in the document's Markdown. */
  readonly says: string;
  /** The sentence it stands in, by {@link keyOf}. */
  readonly sentence: string;
  readonly kind: Kind;
  readonly why: string;
  /** What settles it. For `none`, the closest there is, if any. */
  readonly passage: Passage | null;
  /** A disputed fact that another source does state: the two disagree. */
  readonly other: Passage | null;
  /** A disputed fact: the words the source supports, or null. */
  readonly wording: string | null;
  /** The user stands by it as it is, and may say why. */
  readonly kept: { readonly note: string } | null;
}
/** A text the user added here as a source. Screens get it without its text. */
export interface Added {
  readonly id: string;
  readonly name: string;
  readonly text: string;
}
export interface Sheet {
  /** The version checked last. 0: none yet. */
  readonly n: number;
  readonly facts: readonly Fact[];
  /** The sentences looked at that state nothing to check, by {@link keyOf}. */
  readonly plain: readonly string[];
  /** What the last check could look in, by {@link materialKey}: something new gives a fact without a source another chance. */
  readonly tried: readonly string[];
  readonly added: readonly Added[];
  /** The model that decides, and whether it is also the one the document was written on. */
  readonly judge: { readonly model: string; readonly same: boolean } | null;
  /** Which check is at work, and since when. */
  readonly checking: { readonly by: string; readonly at: number } | null;
  /** Why the last check didn't finish. */
  readonly trouble: string | null;
}
export const EMPTY: Sheet = { n: 0, facts: [], plain: [], tried: [], added: [], judge: null, checking: null, trouble: null };

/** Sentences in one check and in one question to the model, sentences of a document that are tracked, and lengths in characters: all sources of one check, one of them, and what one question carries of them. */
export const MOST = { check: 60, batch: 20, tracked: 400, sources: 300_000, source: 80_000, question: 48_000, added: 5, addedText: 40_000 } as const;
/** A check that hasn't ended after this long won't. */
const STUCK = 4 * 60_000;

/** A short key for `text`, the same everywhere. */
export function keyOf(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const materialKey = (one: Material): string => keyOf(`${one.how}\n${one.at}\n${one.title}\n${one.text}`);

export interface Sentence {
  readonly key: string;
  /** As a reader sees it. */
  readonly words: string;
  /** Where it stands in the Markdown. */
  readonly start: number;
  readonly end: number;
  /** The heading over it, and for a row of a table its column names. */
  readonly under: string;
  /** The sentence before it in the same paragraph. */
  readonly before: string;
}
const SHORT = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|Inc|Ltd|Co|No|vs|approx|ca|e\.g|i\.e|etc|\p{Lu})\.$/u;
/** The sentences of a document, list items and table rows each on their own. Headings and code are left out. */
export function sentences(content: string): Sentence[] {
  const found: Sentence[] = [];
  let under = "";
  let columns = "";
  let fence = "";
  let block: { start: number; end: number } | undefined;
  const push = (start: number, end: number, before: string): string => {
    const raw = content.slice(start, end);
    const from = start + (raw.length - raw.trimStart().length);
    const words = readable(raw).words.trim();
    if (!/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(words)) return before;
    const over = columns === "" ? under : [under, columns].filter(Boolean).join(", in a table of ");
    // The heading counts too: "40 seats" means something else under another one.
    found.push({ key: keyOf(`${over}\n${words}`), words, start: from, end: start + raw.trimEnd().length, under: over, before });
    return words;
  };
  const flush = () => {
    if (block === undefined) return;
    const { start, end } = block;
    block = undefined;
    const text = content.slice(start, end);
    let [from, before] = [0, ""];
    for (const hit of text.matchAll(/[.!?…]["”’')\]*_]*\s+(?=["“‘'(*_[]*[\p{Lu}\p{N}])/gu)) {
      const stop = hit.index + hit[0].trimEnd().length;
      if (SHORT.test(text.slice(from, hit.index + 1))) continue;
      before = push(start + from, start + stop, before);
      from = hit.index + hit[0].length;
    }
    push(start + from, end, before);
  };
  let at = 0;
  for (const line of content.split("\n")) {
    const [start, end] = [at, at + line.length];
    at = end + 1;
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== "") {
      if (mark?.startsWith(fence)) fence = "";
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.+)$/.exec(line);
    const row = /^\s*\|/.test(line);
    const item = /^\s*(?:>\s*)*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/.exec(line);
    if (mark !== undefined || heading !== null || row || item !== null || line.trim() === "") flush();
    if (!row) columns = "";
    if (mark !== undefined) fence = mark;
    else if (heading !== null) under = clip(readable(heading[1]!).words.trim(), 120);
    else if (row) {
      if (/^[\s|:-]+$/.test(line)) continue;
      if (columns === "") columns = clip(readable(line).words.trim(), 200);
      else push(start, end, "");
    } else if (line.trim() !== "" && !/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      if (item !== null || block === undefined) block = { start: start + (item?.[0].length ?? 0), end };
      else block.end = end;
    }
  }
  flush();
  return found.slice(0, MOST.tracked);
}

export const toReview = (fact: Fact): boolean => fact.kind !== "backed" && fact.kept === null;
export const working = (sheet: Sheet, now: number): boolean => sheet.checking !== null && now - sheet.checking.at < STUCK;

/** What is left to look at in `content`: sentences not looked at yet, and with `again` those whose facts have no source. */
export function due(sheet: Sheet, content: string, again: boolean): Sentence[] {
  const known = new Set([...sheet.plain, ...sheet.facts.map((fact) => fact.sentence)]);
  const retry = new Set(again ? sheet.facts.filter((fact) => fact.kind === "none" && fact.kept === null).map((fact) => fact.sentence) : []);
  const seen = new Set<string>();
  return sentences(content).filter(({ key }) => (!known.has(key) || retry.has(key)) && !seen.has(key) && seen.add(key));
}
/** Whether there is something among `materials` the last check couldn't look in. */
export const somethingNew = (sheet: Sheet, materials: readonly Material[]): boolean => {
  const tried = new Set(sheet.tried);
  return materials.some((one) => !tried.has(materialKey(one)));
};

/** Take the sheet for one check. Undefined when another is at work. */
export const begin = (sheet: Sheet, by: string, at: number): Sheet | undefined => (working(sheet, at) ? undefined : { ...sheet, checking: { by, at }, trouble: null });

export interface Outcome {
  readonly n: number;
  readonly content: string;
  /** The sentences that were settled. One a model didn't answer for isn't among them. */
  readonly settled: readonly string[];
  readonly facts: readonly Omit<Fact, "id" | "kept">[];
  readonly tried: readonly string[];
  readonly judge: Sheet["judge"];
  readonly trouble: string | null;
}
/** The sheet with a check's outcome in it. */
export function landed(sheet: Sheet, by: string, { n, content, settled, facts, tried, judge, trouble }: Outcome): Sheet {
  // Another check took over, because this one seemed stuck. Its own answers stand.
  if (sheet.checking?.by !== by) return sheet;
  const here = new Set(sentences(content).map((one) => one.key));
  const done = new Set(settled);
  const stays = (key: string) => here.has(key) && !done.has(key);
  const added: Fact[] = [];
  for (const fact of facts) {
    const id = keyOf(`${fact.sentence}\n${oneLine(fact.says)}`);
    if (done.has(fact.sentence) && !added.some((one) => one.id === id)) added.push({ ...fact, id, kept: sheet.facts.find((one) => one.id === id)?.kept ?? null });
  }
  const stated = new Set(added.map((fact) => fact.sentence));
  return {
    ...sheet,
    n,
    facts: [...sheet.facts.filter((fact) => stays(fact.sentence)), ...added],
    plain: [...sheet.plain.filter(stays), ...settled.filter((key) => !stated.has(key))],
    tried,
    judge: judge ?? sheet.judge,
    checking: null,
    trouble,
  };
}

const factOf = (sheet: Sheet, id: string): Fact => {
  const fact = sheet.facts.find((one) => one.id === id);
  if (fact === undefined) throw new Refused("That fact isn't in the document any more.");
  return fact;
};
/** Keep a fact as it is, with a note, or with null take that back. */
export function keep(sheet: Sheet, id: string, note: string | null): Sheet {
  const fact = factOf(sheet, id);
  return { ...sheet, facts: sheet.facts.map((one) => (one === fact ? { ...one, kept: note === null ? null : { note: clip(note, LONGEST.why) } } : one)) };
}
export function addSource(sheet: Sheet, { id, name, text }: Added): Sheet {
  if (sheet.added.length >= MOST.added) throw new Refused(`A document can have ${MOST.added} sources of yours. Remove one first.`);
  if (text.trim().length < 20) throw new Refused("That is too short to check against. Paste more of it.");
  if (text.length > MOST.addedText) throw new Refused(`That is ${text.length.toLocaleString("en-US")} characters. Add at most ${MOST.addedText.toLocaleString("en-US")}: the part this document is about.`);
  // What had no source may have one now, so it is looked at again.
  return { ...sheet, added: [...sheet.added, { id, name: clip(name, 80) || "Your source", text }], facts: sheet.facts.filter((fact) => fact.kind !== "none" || fact.kept !== null) };
}
/** Take a source away. What rested on it is checked again. */
export function removeSource(sheet: Sheet, id: string): Sheet {
  const gone = sheet.added.find((one) => one.id === id);
  if (gone === undefined) return sheet;
  const rested = ({ passage, other }: Fact) => [passage, other].some((one) => one?.source.how === "added" && one.source.title === gone.name);
  return { ...sheet, added: sheet.added.filter((one) => one !== gone), facts: sheet.facts.filter((fact) => !rested(fact)) };
}
export const asMaterials = (added: readonly Added[]): Material[] => added.map(({ name, text }) => ({ how: "added", title: name, at: "", text }));

/** Where each fact stands in `content` now, in that order. One whose sentence is gone isn't there. */
export function placed(facts: readonly Fact[], content: string): { fact: Fact; start: number; end: number; sentence: Sentence }[] {
  const all = sentences(content);
  return facts
    .flatMap((fact) => {
      const sentence = all.find((one) => one.key === fact.sentence);
      const hit = sentence === undefined ? undefined : find(content.slice(sentence.start, sentence.end), fact.says);
      return hit === undefined ? [] : [{ fact, start: sentence!.start + hit.start, end: sentence!.start + hit.end, sentence: sentence! }];
    })
    .sort((a, b) => a.start - b.start);
}

/** `content` with the words the source supports in place of each of `facts`. */
export function putRight(content: string, facts: readonly Fact[]): string {
  const places = placed(facts, content).filter(({ fact }) => fact.wording !== null);
  if (places.length === 0) throw new Refused("Those words aren't in the document any more.");
  let [next, last] = [content, Infinity];
  for (const { fact, start, end } of places.reverse()) {
    const span = whole(content, { start, end });
    if (span.end > last) continue;
    next = next.slice(0, span.start) + fact.wording! + next.slice(span.end);
    last = span.start;
  }
  return next;
}

/** One version of the document, as Artifacts keeps it. */
export interface Edition {
  readonly n: number;
  readonly by: string;
  readonly at: number;
  readonly session: string;
  readonly content: string;
}
const bag = (words: string) => new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu));
function alike(a: string, b: string): number {
  const [one, two] = [bag(a), bag(b)];
  return (2 * [...one].filter((word) => two.has(word)).length) / (one.size + two.size || 1);
}
/** The version that first said `says` in the words it has now, and what that sentence said before. `editions` newest first. */
export function cameIn(editions: readonly Edition[], says: string): { edition: Edition; before: string | undefined } | undefined {
  let found: Edition | undefined;
  for (const edition of editions) {
    const place = find(edition.content, says);
    if (place !== undefined) {
      found = edition;
      continue;
    }
    if (found === undefined) return undefined;
    const now = sentences(found.content).find((one) => find(one.words, says) !== undefined)?.words ?? says;
    const [best] = sentences(edition.content)
      .map(({ words }) => ({ words, close: alike(words, now) }))
      .sort((a, b) => b.close - a.close);
    return { edition: found, before: best !== undefined && best.close >= 0.6 ? best.words : undefined };
  }
  return found === undefined ? undefined : { edition: found, before: undefined };
}

/** The pieces of `materials` to put before a model for `asked`, within `most` characters: everything when it fits, else the paragraphs that share the most telling words and numbers. */
export function relevant(materials: readonly Material[], asked: readonly Pick<Sentence, "words" | "under">[], most: number = MOST.question): Material[] {
  if (materials.reduce((sum, one) => sum + one.text.length, 0) <= most) return [...materials];
  const wanted = bag(asked.map((one) => `${one.words} ${one.under}`).join(" "));
  const pieces = materials.flatMap((one, of) => {
    const parts: { of: number; at: number; text: string; words: Set<string> }[] = [];
    let text = "";
    const put = () => {
      if (text.trim() !== "") parts.push({ of, at: parts.length, text, words: bag(text) });
      text = "";
    };
    for (const line of one.text.split("\n")) {
      // One very long line, such as a page without breaks, is cut between words.
      for (const part of line.match(/.{1,1500}(?:\s|$)|.{1,1500}/gu) ?? [""]) {
        if (text.length + part.length > 1_500) put();
        text += `${part}\n`;
      }
    }
    put();
    return parts;
  });
  const holding = new Map<string, number>();
  for (const { words } of pieces) for (const word of words) if (wanted.has(word)) holding.set(word, (holding.get(word) ?? 0) + 1);
  const score = ({ words }: (typeof pieces)[number]) => [...words].reduce((sum, word) => sum + (holding.has(word) ? (Math.log(1 + pieces.length / holding.get(word)!) * (/\d/.test(word) ? 3 : 1)) : 0), 0);
  let room = most;
  const taken = new Set(
    pieces
      .map((piece) => ({ piece, score: score(piece) }))
      .filter((one) => one.score > 0)
      .sort((a, b) => b.score - a.score)
      .filter(({ piece }) => (piece.text.length <= room ? ((room -= piece.text.length), true) : false))
      .map(({ piece }) => piece),
  );
  return materials.flatMap((one, of) => {
    const kept = pieces.filter((piece) => piece.of === of && taken.has(piece));
    return kept.length === 0 ? [] : [{ ...one, text: kept.map((piece, i) => (i > 0 && kept[i - 1]!.at !== piece.at - 1 ? `[…]\n${piece.text}` : piece.text)).join("") }];
  });
}

/** What the finder said of one fact: the sentence it is in, and the passages that settle it. */
export interface Finding {
  readonly sentence: number;
  readonly fact: string;
  readonly passages: readonly { readonly source: number; readonly words: string }[];
}
export interface Evidence extends Passage {
  readonly around: string;
}
export interface Claimed {
  readonly says: string;
  readonly sentence: string;
  readonly context: string;
  readonly evidence: readonly Evidence[];
}
/** The findings that hold: the fact stands in that sentence, and each passage stands word for word in a source. */
export function proved(content: string, asked: readonly Sentence[], materials: readonly Material[], findings: readonly Finding[]): Claimed[] {
  const taken: { start: number; end: number }[] = [];
  return findings.flatMap(({ sentence, fact, passages }) => {
    const one = asked[sentence - 1];
    if (one === undefined) return [];
    const raw = content.slice(one.start, one.end);
    const hit = find(raw, fact, (start, end) => taken.every((other) => one.start + end <= other.start || one.start + start >= other.end));
    if (hit === undefined) return [];
    const span = whole(raw, hit);
    if (span.end - span.start > LONGEST.claim) return [];
    taken.push({ start: one.start + span.start, end: one.start + span.end });
    const evidence = passages.slice(0, 2).flatMap(({ source, words }): Evidence[] => {
      // The model may name the wrong source for words that do stand in another.
      const from = [materials[source - 1], ...materials].find((material) => material !== undefined && prove(material, words) !== undefined);
      if (from === undefined) return [];
      const { passage, around } = prove(from, words)!;
      return [{ source: { how: from.how, title: clip(from.title, 120), at: from.at }, words: passage, around }];
    });
    return [{ says: raw.slice(span.start, span.end), sentence: one.key, context: [one.under, one.before, one.words].filter(Boolean).join(" / "), evidence }];
  });
}
export interface Ruling {
  readonly verdict: "supports" | "contradicts" | "unclear";
  readonly why: string;
  readonly swaps: readonly Swap[];
}
/** What a fact comes to, given a ruling for each piece of its evidence. A source that says otherwise counts before one that agrees. */
export function settle({ says, sentence, evidence }: Claimed, rulings: readonly Ruling[]): Omit<Fact, "id" | "kept"> {
  const passageOf = (at: number): Passage | null => (at === -1 ? null : { source: evidence[at]!.source, words: evidence[at]!.words });
  const against = rulings.findIndex((one) => one.verdict === "contradicts");
  const by = rulings.findIndex((one) => one.verdict === "supports");
  const fact = { says, sentence, other: null, wording: null };
  if (against !== -1) return { ...fact, kind: "disputed", why: clip(rulings[against]!.why, LONGEST.why), passage: passageOf(against), other: passageOf(by), wording: corrected(says, rulings[against]!.swaps) };
  if (by !== -1) return { ...fact, kind: "backed", why: clip(rulings[by]!.why, LONGEST.why), passage: passageOf(by) };
  return { ...fact, kind: "none", why: evidence.length === 0 ? "" : clip(rulings[0]!.why, LONGEST.why), passage: passageOf(evidence.length - 1) };
}

/** How the facts stand, the ones to act on first: "1 disputed, 2 without a source, 9 backed". */
export function inShort(facts: readonly Fact[]): string {
  const count = (kind: Kind) => facts.filter((fact) => fact.kind === kind && fact.kept === null).length;
  const [disputed, none, backed, kept] = [count("disputed"), count("none"), count("backed"), facts.filter((fact) => fact.kept !== null).length];
  return [disputed && `${disputed} disputed`, none && `${none} without a source`, backed && `${backed} backed`, kept && `${kept} kept by you`].filter(Boolean).join(", ");
}

const quoted = ({ source, words }: Passage): string => `“${words}” ${[...new Set([source.title, siteOf(source), linkTo(source, words)?.split("#")[0]])].filter(Boolean).join(", ")}`;
/** The document to hand on, in Markdown: a number after each backed fact, the sentence and source behind it, and then every fact that nothing confirms. */
export function withSources(content: string, facts: readonly Fact[]): string {
  const all = placed(facts, content);
  const backed = all.filter(({ fact }) => fact.kind === "backed");
  const text = backed.reduceRight((now, { start, end }, i) => ((at) => `${now.slice(0, at)} [${i + 1}]${now.slice(at)}`)(whole(content, { start, end }).end), content);
  const open = all.filter(({ fact }) => fact.kind !== "backed").map(({ fact: { says, kind, why, passage, kept } }) => {
    const parts = [kind === "none" ? "No source." : `Disputed. ${why} ${quoted(passage!)}`, kept === null ? "" : kept.note === "" ? "Kept by the writer." : `Kept by the writer: ${kept.note}`];
    return `- “${readable(says).words}” ${parts.filter(Boolean).join(" ")}`;
  });
  return [text.trimEnd(), backed.length > 0 && `## Sources\n\n${backed.map(({ fact }, i) => `${i + 1}. ${quoted(fact.passage!)}`).join("\n")}`, open.length > 0 && `## Not confirmed\n\n${open.join("\n")}`].filter(Boolean).join("\n\n");
}
