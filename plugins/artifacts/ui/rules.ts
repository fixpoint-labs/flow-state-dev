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
}
export interface Artifact {
  readonly id: string;
  readonly title: string;
  /** The id of its kind. */
  readonly kind: string;
  /** Oldest first, never empty. */
  readonly versions: readonly Version[];
  readonly sample: boolean;
}
export interface Library {
  readonly artifacts: readonly Artifact[];
}
export const EMPTY: Library = { artifacts: [] };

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
  /** Every conversation its versions came from. */
  readonly sessions: readonly string[];
  /** Every reply kept in it. */
  readonly replies: readonly string[];
}

/** The most artifacts a user keeps, the newest versions kept of each, and lengths in characters. `maker` is the longest content Maker may read or write. */
export const LIMITS = { artifacts: 300, versions: 30, title: 120, note: 200, content: 200_000, maker: 60_000 } as const;

/** Why a change was refused, in words for the user or a teammate. */
export class Refused extends Error {}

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
  if (found === undefined) throw new Refused("That artifact isn't there any more.");
  return found;
};
export const listed = ({ id, title, kind, sample, versions }: Artifact): Listed => {
  const { by, n, at } = versions.at(-1)!;
  const given = (of: (one: Version) => string) => [...new Set(versions.map(of).filter((one) => one !== ""))];
  return { id, title, kind, sample, by, n, at, sessions: given((one) => one.session), replies: given((one) => one.reply) };
};

const put = (library: Library, artifact: Artifact): Library => ({ artifacts: library.artifacts.map((one) => (one.id === artifact.id ? artifact : one)) });
/** The newest versions an artifact keeps. */
const kept = (versions: readonly Version[]): readonly Version[] => versions.slice(-LIMITS.versions);

export type NewVersion = Omit<Version, "n">;

/** Keep something new. The first real artifact replaces the sample. */
export function add(library: Library, artifact: Omit<Artifact, "versions" | "sample">, version: NewVersion): Library {
  const real = library.artifacts.filter((one) => !one.sample);
  if (real.length >= LIMITS.artifacts) throw new Refused(`Artifacts holds ${LIMITS.artifacts} at most. Delete one you don't need first.`);
  return { artifacts: [...real, { ...artifact, title: titled(artifact.title) || "Untitled", sample: false, versions: [{ ...version, note: oneLine(version.note, LIMITS.note), n: 1 }] }] };
}

/** Add a version to artifact `id`. Its kind stays: a document's next version is a document. */
export function addVersion(library: Library, id: string, kind: string, version: NewVersion): Library {
  const artifact = find(library, id);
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
  return { artifacts: library.artifacts.filter((one) => one !== gone) };
}

/** Make artifact `from` the next versions of artifact `into`: the same weekly report from another conversation, say. */
export function moveInto(library: Library, from: string, into: string): Library {
  const moved = find(library, from);
  const target = find(library, into);
  if (from === into) throw new Refused("Choose another artifact.");
  if (moved.kind !== target.kind) throw new Refused("Only two of the same kind can be joined.");
  const next = moved.versions.map((version, at) => ({ ...version, n: latest(target).n + 1 + at }));
  return remove(put(library, { ...target, versions: kept([...target.versions, ...next]) }), from);
}

/** The keys of the content no artifact of `after` holds any more. */
export function dropped(before: Library, after: Library): string[] {
  const held = new Set(after.artifacts.flatMap((one) => one.versions.map((version) => version.key)));
  return before.artifacts.flatMap((one) => one.versions.map((version) => version.key)).filter((key) => !held.has(key));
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
      "One complete HTML page with its own <style> and <script>: a calculator, a form, a mock-up of a screen, a small game. It runs in a closed box, so nothing from the web loads: no libraries, fonts, images by address or requests. Draw with CSS, SVG or canvas. It must work from 360 pixels wide up, set all its own colours, use real buttons and labels, and every control must do its job. To copy, call navigator.clipboard.writeText on a press. alert, confirm, prompt and downloads don't work: ask and answer in the page. localStorage works but is forgotten when the page reloads.",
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

/** Why `content` can't be kept as `kind`, or nothing. */
export function wrongWith(kind: string, content: string): string | undefined {
  if (content.trim() === "") return "There is nothing in it.";
  if (content.length > LIMITS.content) return `It is ${content.length.toLocaleString("en")} characters long, and a version holds ${LIMITS.content.toLocaleString("en")} at most.`;
  if (kind === "app" && !/<[a-z][^>]*>/i.test(content)) return "An app is an HTML page, and this has no HTML in it.";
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
 * What is worth keeping in a reply, or nothing: the app, the drawing or the block of another kind it
 * is mostly made of, else the reply itself when it is long or built like a document.
 */
export function worthKeeping(reply: string, kinds: readonly KindFacts[] = BUILT_IN): Found | undefined {
  const text = reply.trim();
  const blocks = blocksIn(text);
  const bare = blocks.length === 0 && /^(<!doctype html|<html[\s>]|<svg[\s/>])/i.test(text) ? [{ language: "", content: text }] : [];
  const candidates = [...blocks, ...bare].flatMap(({ language, content }): Found[] => {
    if (/^(markdown|md)$/.test(language)) return [{ kind: "document", content, title: titled(heading(content) ?? heading(text) ?? "Document") }];
    if (/<svg[\s/>]/i.test(content) && /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s/>]/i.test(content)) return [{ kind: "drawing", content, title: titled(inTag(content, "title") ?? heading(text) ?? "Drawing") }];
    if (/^(html)?$/.test(language) && /<(!doctype|html|body|style|script)[\s>]/i.test(content)) return [{ kind: "app", content, title: titled(inTag(content, "title") ?? inTag(content, "h1") ?? heading(text) ?? "App") }];
    const other = kinds.find((kind) => !BUILT_IN.some((one) => one.id === kind.id) && language !== "" && (kind.id === language || kind.extension === language));
    return other === undefined ? [] : [{ kind: other.id, content, title: titled(heading(text) ?? other.title) }];
  });
  const largest = candidates.sort((a, b) => b.content.length - a.content.length)[0];
  // A long explanation with a snippet in it is a document, not an app.
  if (largest !== undefined && largest.content.length * 2 >= text.length) return largest;
  if (text.length < 400 && heading(text) === undefined && !/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(text)) return undefined;
  return { kind: "document", content: text, title: titled(heading(text) ?? text.replace(FENCE, "").replace(/[*_`#>|]/g, "").split(/(?<=[.!?:])\s|\n/)[0]!.trim()) || "Document" };
}

/** What a file or pasted text is. */
export function kindOf(content: string, fileName = "", kinds: readonly KindFacts[] = BUILT_IN): string {
  const extension = /\.(\w+)$/.exec(fileName)?.[1]?.toLowerCase();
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

/** Words named from each end of a longer part. */
const EDGE = 6;
/**
 * Which part is meant, by its first and last words. Enough for Maker to find it, and short, because a
 * request counts as the user's own words and the document's are not.
 */
export function partCalled(text: string): string {
  const words = text.trim().split(/\s+/);
  const some = (from: readonly string[]) => `“${from.join(" ").slice(0, 60)}”`;
  return words.length <= EDGE * 2 ? `In the part ${some(words)}` : `In the part from ${some(words.slice(0, EDGE))} to ${some(words.slice(-EDGE))}`;
}
