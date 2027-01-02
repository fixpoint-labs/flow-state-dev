/**
 * What an artifact is and how the list of them may change: pure rules, one copy for the screens and
 * the server. A version never changes once it is saved; a change is always one more version.
 */

/** One saved version. Its content is stored on its own, under `key`. */
export interface Version {
  readonly n: number;
  readonly key: string;
  /** When it was saved, in milliseconds. */
  readonly at: number;
  /** The teammate who made it, or "" for the user. */
  readonly by: string;
  /** What changed, in one line. May be empty. */
  readonly note: string;
  /** Its length in characters. */
  readonly size: number;
  /** The conversation it came from, or "". */
  readonly session: string;
  /** The reply it was kept from, or "". */
  readonly reply: string;
  /** The model that wrote it, where a teammate saved it. */
  readonly model?: string;
}
export interface Artifact {
  readonly id: string;
  readonly title: string;
  /** The id of its kind. */
  readonly kind: string;
  /** Oldest first, never empty. */
  readonly versions: readonly Version[];
  readonly sample: boolean;
  /** The conversation with Maker about it. None until the user first writes to Maker there. */
  readonly chat?: string;
}
/** A conversation with Maker about something that isn't made yet. The first thing saved in it takes it over. */
export interface Making {
  readonly session: string;
  readonly at: number;
  /** What the user asked for, on one line. */
  readonly text: string;
  /** The kind or the template the user chose, or "". */
  readonly kind: string;
  readonly template: string;
  /** Make it on Maker's own model and not the template's. */
  readonly own: boolean;
}
const TALK = "talk-";
/** In the address in place of an artifact's id, while the thing is still being made in conversation `session`. */
export const inTalk = (session: string): string => TALK + session;
export const talkIn = (item: string | undefined): string | undefined => (item?.startsWith(TALK) ? item.slice(TALK.length) : undefined);
export interface Library {
  readonly artifacts: readonly Artifact[];
  /** Oldest first. */
  readonly making?: readonly Making[];
}
export const EMPTY: Library = { artifacts: [] };

/** The teammates that run a coding agent, each on its own. */
export const CODERS = ["teammates.claude-code", "teammates.codex", "teammates.cursor"] as const;
export const isCoder = (id: string | null | undefined): boolean => (CODERS as readonly string[]).includes(id ?? "");

/** An artifact as a list shows it: without its versions' details. */
export interface Listed {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly sample: boolean;
  /** Who made the newest version, its number and its time. */
  readonly by: string;
  readonly n: number;
  readonly at: number;
  /** What that version's content is stored by. */
  readonly key: string;
  /** Every conversation its versions came from. */
  readonly sessions: readonly string[];
  /** Every reply kept in it. */
  readonly replies: readonly string[];
  /** The conversation with Maker about it. */
  readonly chat?: string;
}

/** The most artifacts a user keeps, the conversations that may wait for something new, the newest versions kept of each, and lengths in characters. */
export const LIMITS = { artifacts: 300, making: 20, versions: 30, title: 120, note: 200, content: 200_000, data: 200_000 } as const;

/** Why a change was refused, in words for the user or a teammate. `gone`: what it was about was deleted. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly code?: "gone",
  ) {
    super(message);
  }
}
/** Where `find` stands in `text`. `which` names it in a refusal, for when it isn't there, or is there twice. */
export function onlyPlace(text: string, find: string, which: string): number {
  if (find === "") throw new Refused(`${which} is empty.`);
  const at = text.indexOf(find);
  if (at < 0) throw new Refused(`${which} isn't in it. Copy it exactly as it stands there, with its spaces and line breaks. Nothing was changed.`);
  if (text.indexOf(find, at + 1) >= 0) throw new Refused(`${which} is in it more than once. Take in more of what stands around it, so it fits one place only. Nothing was changed.`);
  return at;
}

/** `text` on one line, cut to `most` characters. */
export const oneLine = (text: string, most: number): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= most ? line : `${line.slice(0, most - 1).trimEnd()}…`;
};

/** A title of at most the length one may have, cut between words. */
export const titled = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= LIMITS.title ? line : line.slice(0, LIMITS.title + 1).replace(/\s\S*$/, "").slice(0, LIMITS.title);
};

export const latest = (artifact: Artifact): Version => artifact.versions.at(-1)!;
export const find = (library: Library, id: string): Artifact => {
  const found = library.artifacts.find((one) => one.id === id);
  if (found === undefined) throw new Refused("That artifact isn't there any more.", "gone");
  return found;
};
export const listed = ({ id, title, kind, sample, versions, chat }: Artifact): Listed => {
  const { by, n, at, key } = versions.at(-1)!;
  const given = (of: (one: Version) => string) => [...new Set(versions.map(of).filter((one) => one !== ""))];
  return { id, title, kind, sample, by, n, at, key, sessions: given((one) => one.session), replies: given((one) => one.reply), ...(chat === undefined ? {} : { chat }) };
};

const put = (library: Library, artifact: Artifact): Library => ({ ...library, artifacts: library.artifacts.map((one) => (one.id === artifact.id ? artifact : one)) });
/** The newest versions an artifact keeps. */
const kept = (versions: readonly Version[]): readonly Version[] => versions.slice(-LIMITS.versions);

export type NewVersion = Omit<Version, "n">;

/** Keep something new. The first real artifact replaces the sample. Made in a conversation that waits for it, it takes that conversation over. */
export function add(library: Library, artifact: Omit<Artifact, "versions" | "sample">, version: NewVersion): Library {
  const real = library.artifacts.filter((one) => !one.sample);
  if (real.length >= LIMITS.artifacts) throw new Refused(`Artifacts holds ${LIMITS.artifacts} at most. Delete one you don't need first.`);
  const here = library.making?.find((one) => one.session === version.session);
  return { ...without(library, here?.session), artifacts: [...real, { ...artifact, title: titled(artifact.title) || "Untitled", sample: false, ...(here === undefined ? {} : { chat: here.session }), versions: [{ ...version, note: oneLine(version.note, LIMITS.note), n: 1 }] }] };
}

/** The list without the conversation `session` among those that wait for something to be made. */
export const without = (library: Library, session: string | undefined): Library => (session === undefined || library.making === undefined ? library : { ...library, making: library.making.filter((one) => one.session !== session) });

/** Have conversation `session` be the one about artifact `id`. One it has already stays. */
export function talkAbout(library: Library, id: string, session: string): Library {
  const artifact = find(library, id);
  if (artifact.sample) throw new Refused("A sample can't be changed. Keep a copy first.");
  return artifact.chat === undefined ? put(library, { ...artifact, chat: session }) : library;
}

/** Have conversation `one` wait for what is made in it. */
export function makeIn(library: Library, one: Making): Library {
  const making = library.making ?? [];
  if (making.length >= LIMITS.making) throw new Refused(`Maker has ${LIMITS.making} things started already. Finish one, or dismiss one under Maker’s work.`);
  return { ...library, making: [...making, { ...one, text: oneLine(one.text, LIMITS.title) }] };
}

/** Add a version to artifact `id`. Its kind stays: a document's next version is a document. */
export function addVersion(library: Library, id: string, kind: string, version: NewVersion, newest = latest(find(library, id)).n): Library {
  const artifact = find(library, id);
  if (latest(artifact).n !== newest) throw new Refused(`Its newest version is ${latest(artifact).n}, not ${newest}: someone saved it meanwhile. Read that version, make your change to it, and save again with newest ${latest(artifact).n}.`);
  if (artifact.kind !== kind) throw new Refused("A new version has to be the same kind of thing as the artifact it belongs to.");
  return put(library, { ...artifact, versions: kept([...artifact.versions, { ...version, note: oneLine(version.note, LIMITS.note), n: latest(artifact).n + 1 }]) });
}

export function rename(library: Library, id: string, title: string): Library {
  const next = titled(title);
  if (next === "") throw new Refused("Give it a title.");
  return put(library, { ...find(library, id), title: next });
}

export function remove(library: Library, id: string): Library {
  const gone = find(library, id);
  return { ...library, artifacts: library.artifacts.filter((one) => one !== gone) };
}

/** Make artifact `from` the next versions of artifact `into`: the same weekly report from another conversation, say. */
export function moveInto(library: Library, from: string, into: string): Library {
  const moved = find(library, from);
  const target = find(library, into);
  if (from === into) throw new Refused("Choose another artifact.");
  if (moved.kind !== target.kind) throw new Refused("Only two of the same kind can be joined.");
  const next = moved.versions.map((version, at) => ({ ...version, n: latest(target).n + 1 + at }));
  const chat = target.chat ?? moved.chat;
  return remove(put(library, { ...target, ...(chat === undefined ? {} : { chat }), versions: kept([...target.versions, ...next]) }), from);
}

/** The keys of the content no artifact of `after` holds any more. */
export function dropped(before: Library, after: Library): string[] {
  const held = new Set(after.artifacts.flatMap((one) => one.versions.map((version) => version.key)));
  return before.artifacts.flatMap((one) => one.versions.map((version) => version.key)).filter((key) => !held.has(key));
}

/** The ids of the artifacts of `before` that `after` no longer has: what they kept beside their versions goes with them. */
export function gone(before: Library, after: Library): string[] {
  const held = new Set(after.artifacts.map((one) => one.id));
  return before.artifacts.map((one) => one.id).filter((id) => !held.has(id));
}

// --- What an app keeps: the text its localStorage holds, one record per artifact.

/** What an app saved: key and value, both text. */
export type Data = Readonly<Record<string, string>>;
/** One change an app made to its storage. */
export type DataChange = { readonly op: "set"; readonly key: string; readonly value: string } | { readonly op: "remove"; readonly key: string } | { readonly op: "clear" };

/** The length of `data` as the limit counts it: every key and every value, in characters. */
export const sizeOf = (data: Data): number => Object.entries(data).reduce((sum, [key, value]) => sum + key.length + value.length, 0);

/** `data` with `changes` made in order. A result past the limit is refused, and nothing is changed. */
export function applyData(data: Data, changes: readonly DataChange[]): Data {
  // A map, not an object: a key called `__proto__` is a key like any other.
  const next = new Map(Object.entries(data));
  for (const change of changes) {
    if (change.op === "clear") next.clear();
    else if (change.op === "remove") next.delete(change.key);
    else next.set(change.key, change.value);
  }
  const result = Object.fromEntries(next);
  if (sizeOf(result) > LIMITS.data) throw new Refused(`This app's saved data would be ${sizeOf(result).toLocaleString("en")} characters, and an app keeps ${LIMITS.data.toLocaleString("en")} at most. What it saved so far is kept.`);
  return result;
}

/** `changes` with what the later ones undo left out, so a long run of presses is sent as what it comes to. */
export function squash(changes: readonly DataChange[]): DataChange[] {
  const out: DataChange[] = [];
  for (const change of changes) {
    if (change.op === "clear") out.length = 0;
    else {
      const at = out.findIndex((one) => one.op !== "clear" && one.key === change.key);
      if (at >= 0) out.splice(at, 1);
    }
    out.push(change);
  }
  return out;
}

/** `changes` in runs that each fit one send: no more than a message holds, and no more than `most` characters. */
export function chunked(changes: readonly DataChange[], most: number = LIMITS.data): DataChange[][] {
  const runs: DataChange[][] = [];
  let size = 0;
  for (const change of changes) {
    const weight = change.op === "set" ? change.key.length + change.value.length : change.op === "remove" ? change.key.length : 0;
    const last = runs.at(-1);
    if (last === undefined || last.length >= MOST_CHANGES || size + weight > most) {
      runs.push([change]);
      size = weight;
    } else {
      last.push(change);
      size += weight;
    }
  }
  return runs;
}

/** The most changes one message holds. */
export const MOST_CHANGES = 500;
/**
 * `said` as changes, or nothing when it is not a list of them that fits. It comes from the app, which
 * can say anything, so it is read piece by piece and never trusted to be what it looks like.
 */
export function readChanges(said: unknown): DataChange[] | undefined {
  if (!Array.isArray(said) || said.length > MOST_CHANGES) return undefined;
  const out: DataChange[] = [];
  for (const one of said as unknown[]) {
    if (typeof one !== "object" || one === null) return undefined;
    const { op, key, value } = one as { op?: unknown; key?: unknown; value?: unknown };
    if (op === "clear") out.push({ op });
    else if (op === "remove" && typeof key === "string" && key.length <= LIMITS.data) out.push({ op, key });
    else if (op === "set" && typeof key === "string" && typeof value === "string" && key.length + value.length <= LIMITS.data) out.push({ op, key, value });
    else return undefined;
  }
  return out;
}

/** What the server, a teammate and the list need to know of a kind. How it is drawn is its component's. */
export interface KindFacts {
  readonly id: string;
  readonly title: string;
  /** Its title for more than one. */
  readonly plural: string;
  /** Of a downloaded file, without the dot. */
  readonly extension: string;
  readonly mime: string;
  /** How a teammate writes one. */
  readonly about: string;
}

export const BUILT_IN: readonly KindFacts[] = [
  {
    id: "document",
    title: "Document",
    plural: "Documents",
    extension: "md",
    mime: "text/markdown",
    about: "Markdown: headings, lists, tables, quotes and code. No HTML. Start with one top heading, and use tables for facts that compare.",
  },
  {
    id: "app",
    title: "App",
    plural: "Apps",
    extension: "html",
    mime: "text/html",
    about:
      "One complete HTML page with its own <style> and <script>: a calculator, a form, a checklist, a small game. It runs in a closed box, so nothing from the web loads: no libraries, fonts, images by address or requests. Draw with CSS, SVG or canvas. It must work from 360 pixels wide up, set all its own colours, use real buttons and labels, and every control must do its job. To copy, call navigator.clipboard.writeText on a press. alert, confirm, prompt and downloads don't work: ask and answer in the page. localStorage is kept for this artifact, as text, up to 200,000 characters of keys and values, and a new version opens onto what an older one saved: read it defensively and keep old key names working.",
  },
  {
    id: "design",
    title: "Screen design",
    plural: "Designs",
    extension: "html",
    mime: "text/html",
    about:
      'How the screens of a product look, side by side, to look at and not to use. One HTML file: first one <style> that all screens share, then <section data-screen="Sign in" data-size="390x844 1280x800"> for each screen, in the order a user meets them. data-size lists every width and height to show the screen at. Each is drawn alone as a page of that size, so the section must fill it (min-height: 100vh), and @media (max-width: 700px) gives a phone its own layout. Use at most 8 screens, and 2 sizes unless more are wanted. Write the words and values the real screen would show, never placeholder text. Set every colour and one spacing scale as variables on :root. Draw icons and pictures as inline SVG or CSS: nothing from the web loads and no script runs. Keep a screen\'s name when you change it.',
  },
  {
    id: "drawing",
    title: "Drawing",
    plural: "Drawings",
    extension: "svg",
    mime: "image/svg+xml",
    about: "One <svg> element with a viewBox: a diagram, a logo, a layout. No scripts and nothing from the web. Give it a background colour, and text of at least 14 units. A letter is about 0.6 of its size wide: size each box to its longest line and break long ones with <tspan>, so no text leaves its box and no two shapes overlap.",
  },
];

/** The start of a screen in a design. */
const SCREEN = /<section\b[^>]*\sdata-screen\s*=/i;

/** Why `content` can't be kept as `kind`, or nothing. */
export function wrongWith(kind: string, content: string): string | undefined {
  if (content.trim() === "") return "There is nothing in it.";
  if (content.length > LIMITS.content) return `It is ${content.length.toLocaleString("en")} characters long, and a version holds ${LIMITS.content.toLocaleString("en")} at most.`;
  if (kind === "app" && !/<[a-z][^>]*>/i.test(content)) return "An app is an HTML page, and this has no HTML in it.";
  if (kind === "design" && !SCREEN.test(content)) return 'A screen design has a <section data-screen="…"> for each screen, and this has none.';
  if (kind === "drawing" && !/<svg[\s/>]/i.test(content)) return "A drawing is an SVG, and this has no <svg> in it.";
  return undefined;
}

const FENCE = /^(`{3,}|~{3,})[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm;
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const inTag = (text: string, tag: string) => new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, "i").exec(text)?.[1]?.replace(/&(amp|lt|gt|quot|#39);/g, (_, sign: string) => SIGNS[sign]!).trim();
const heading = (markdown: string) => /^#{1,3}[ \t]+(.+?)[ \t#]*$/m.exec(markdown.replace(FENCE, ""))?.[1]?.replace(/[*_`]/g, "");

export interface Found {
  readonly kind: string;
  readonly title: string;
  readonly content: string;
}

/** The code blocks of a reply. One of Markdown runs on past the blocks inside it. */
function blocksIn(text: string): { language: string; content: string }[] {
  const outer = /^(`{3,})[ \t]*(?:markdown|md)[ \t]*\n/im.exec(text);
  if (outer !== null) {
    const lines = text.slice(outer.index + outer[0].length).split("\n");
    let inside = false;
    for (const [at, line] of lines.entries()) {
      const fence = /^(`{3,})[ \t]*(\S*)/.exec(line);
      if (fence === null) continue;
      if (fence[2] !== "") inside = true;
      else if (inside) inside = false;
      else if (fence[1]!.length >= outer[1]!.length) return [{ language: "markdown", content: lines.slice(0, at).join("\n").trim() }];
    }
  }
  return [...text.matchAll(FENCE)].map((match) => ({ language: match[2]!.toLowerCase(), content: match[3]!.trim() }));
}

/**
 * What is worth keeping in a reply, or nothing: the apps, designs, drawings and blocks of other kinds
 * it is mostly made of, else the reply itself when it is long or built like a document.
 */
export function worthKeeping(reply: string, kinds: readonly KindFacts[] = BUILT_IN): readonly Found[] {
  const text = reply.trim();
  const blocks = blocksIn(text);
  const bare = blocks.length === 0 && /^(<!doctype html|<html[\s>]|<svg[\s/>])/i.test(text) ? [{ language: "", content: text }] : [];
  const candidates = [...blocks, ...bare].flatMap(({ language, content }): Found[] => {
    if (/^(markdown|md)$/.test(language)) return [{ kind: "document", content, title: titled(heading(content) ?? heading(text) ?? "Document") }];
    if (/<svg[\s/>]/i.test(content) && /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s/>]/i.test(content)) return [{ kind: "drawing", content, title: titled(inTag(content, "title") ?? heading(text) ?? "Drawing") }];
    if (/^(html)?$/.test(language) && SCREEN.test(content)) return [{ kind: "design", content, title: titled(inTag(content, "title") ?? heading(text) ?? "Screen design") }];
    if (/^(html)?$/.test(language) && /<(!doctype|html|body|style|script)[\s>]/i.test(content)) return [{ kind: "app", content, title: titled(inTag(content, "title") ?? inTag(content, "h1") ?? heading(text) ?? "App") }];
    const other = kinds.find((kind) => !BUILT_IN.some((one) => one.id === kind.id) && language !== "" && (kind.id === language || kind.extension === language));
    return other === undefined ? [] : [{ kind: other.id, content, title: titled(heading(text) ?? other.title) }];
  });
  const largest = Math.max(...candidates.map((one) => one.content.length));
  // An icon beside an app is a part of the answer, not a thing to keep.
  const made = candidates.filter((one) => one.content.length * 10 >= largest);
  // A long explanation with a snippet in it is a document, not an app.
  if (made.length > 0 && made.reduce((sum, one) => sum + one.content.length, 0) * 2 >= text.length)
    return made.map((one, at) => {
      const before = made.slice(0, at).filter((other) => other.title === one.title).length;
      return before === 0 ? one : { ...one, title: titled(`${one.title} ${before + 1}`) };
    });
  if (text.length < 400 && heading(text) === undefined && !/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(text)) return [];
  return [{ kind: "document", content: text, title: titled(heading(text) ?? text.replace(FENCE, "").replace(/[*_`#>|]/g, "").split(/(?<=[.!?:])\s|\n/)[0]!.trim()) || "Document" }];
}

/** What a file or pasted text is. */
export function kindOf(content: string, fileName = "", kinds: readonly KindFacts[] = BUILT_IN): string {
  const extension = /\.(\w+)$/.exec(fileName)?.[1]?.toLowerCase();
  if ((extension === undefined || /^html?$/.test(extension)) && content.trimStart().startsWith("<") && SCREEN.test(content)) return "design";
  const named = kinds.find((kind) => kind.extension === extension || (kind.id === "app" && extension === "htm"));
  if (named !== undefined) return named.id;
  const start = content.trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s/>]/i.test(start)) return "drawing";
  return /^<(!doctype html|html|head|body|style|script|div|main)[\s>]/i.test(start) ? "app" : "document";
}

/** A title for pasted text, from its own words. */
export const titleOf = (content: string, kind: string): string =>
  titled((kind === "document" ? heading(content) : (inTag(content, "title") ?? inTag(content, "h1"))) ?? "");

/** A file name for one version. */
export function fileName(title: string, n: number, extension: string): string {
  const base = title.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 60);
  return `${base || "artifact"}-v${n}.${extension}`;
}

/** What of a page can be read: its words, without its code. */
export const readable = (kind: string, content: string): string =>
  kind === "app" || kind === "design" || kind === "drawing" ? content.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&(amp|lt|gt|quot|#39);/g, (_, sign: string) => SIGNS[sign]!) : content;

/** The words around the first place `words` stand in `text`, or nothing when they don't. */
export function around(text: string, words: string): string | undefined {
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  if (at < 0) return undefined;
  const from = Math.max(0, at - 30);
  return `${from === 0 ? "" : "…"}${oneLine(text.slice(from, at + words.length + 90), 100)}`;
}

/** Words named from each end of a longer part. */
const EDGE = 6;
/** Where a part stands, when its words alone stand in more than one place. */
export interface Place {
  /** Which of the places with these words it is, from 1. */
  readonly nth: number;
  /** The whole line, item or table row it is in. */
  readonly line: string;
  /** The heading above it, or "". */
  readonly under: string;
}
const ORDINAL = ["", "1st", "2nd", "3rd"];
/**
 * Which part is meant, by its first and last words, and by its place when those aren't enough. Enough
 * for Maker to find it, and short, because a request counts as the user's own words and the document's are not.
 */
export function partCalled(text: string, place?: Place): string {
  const words = text.trim().split(/\s+/);
  const some = (from: readonly string[]) => `“${oneLine(from.join(" "), 120)}”`;
  const part = words.length <= EDGE * 2 ? some(words) : `from ${some(words.slice(0, EDGE))} to ${some(words.slice(-EDGE))}`;
  if (place === undefined) return `In the part ${part}`;
  const line = oneLine(place.line, 80);
  return [`In the ${ORDINAL[place.nth] ?? `${place.nth}th`} ${part}`, ...(line === oneLine(text, 80) || line === "" ? [] : [`in the line “${line}”`]), ...(place.under === "" ? [] : [`under “${oneLine(place.under, 60)}”`])].join(", ");
}
/** Where among `all` the words `part` stand that start at `start`: which one it is, and of how many. */
export function whichOf(all: string, part: string, start: number): { nth: number; of: number } {
  const starts: number[] = [];
  if (part !== "") for (let at = all.indexOf(part); at >= 0; at = all.indexOf(part, at + 1)) starts.push(at);
  return { nth: Math.max(1, starts.filter((at) => at <= start).length), of: starts.length };
}
