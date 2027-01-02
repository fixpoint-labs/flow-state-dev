/** The hub as files: a note is Markdown with its facts in front, which Obsidian and others read as they are. */
import { type Kind, KINDS, isType, type Note, type Type } from "./rules";

export interface FileNote {
  readonly title: string;
  readonly type: Type;
  readonly about: string;
  readonly tags: readonly string[];
  readonly body: string;
  readonly changed?: number;
}
export interface FileCapture {
  readonly id: string;
  readonly text: string;
  readonly kind: Kind;
  readonly situation: string;
  readonly at: number;
}

const FRONT = /^\uFEFF?---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;
const bare = (value: string): string => {
  const text = value.trim();
  if (/^".*"$/.test(text)) {
    try {
      return JSON.parse(text) as string;
    } catch {
      return text.slice(1, -1);
    }
  }
  return /^'.*'$/.test(text) ? text.slice(1, -1).replace(/''/g, "'") : text;
};

export function toMarkdown(note: Pick<Note, "title" | "type" | "about" | "tags" | "body" | "changed">): string {
  const front = [`type: ${note.type}`, `title: ${JSON.stringify(note.title)}`, ...(note.about === "" ? [] : [`description: ${JSON.stringify(note.about)}`]), ...(note.tags.length === 0 ? [] : [`tags: [${note.tags.map((tag) => JSON.stringify(tag)).join(", ")}]`]), `timestamp: ${new Date(note.changed).toISOString()}`];
  return `---\n${front.join("\n")}\n---\n\n${note.body}\n`;
}
/** A Markdown file as a note. Its name is the title when nothing in it says one. */
export function fromMarkdown(name: string, file: string): FileNote {
  const text = file.replace(/\r\n?/g, "\n");
  const front = FRONT.exec(text);
  let body = (front === null ? text : text.slice(front[0].length)).trim();
  const facts = new Map<string, string | string[]>();
  let key = "";
  for (const line of front?.[1]!.split("\n") ?? []) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    const pair = /^([\w-]+):\s*(.*)$/.exec(line);
    if (item !== null && key !== "") facts.set(key, [...[facts.get(key) ?? []].flat().filter((one) => one !== ""), bare(item[1]!)]);
    else if (pair !== null) {
      key = pair[1]!.toLowerCase();
      const list = /^\[(.*)\]$/.exec(pair[2]!.trim());
      facts.set(key, list === null ? bare(pair[2]!) : (list[1]!.match(/\s*"(?:\\.|[^"\\])*"\s*(?=,|$)|\s*'(?:''|[^'])*'\s*(?=,|$)|[^,]+/g) ?? []).map(bare).filter((one) => one !== ""));
    }
  }
  const said = (name: string) => [facts.get(name) ?? ""].flat().join(" ").trim();
  let title = said("title");
  // A first heading that is the title would stand there twice.
  const heading = /^#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\n+|$)/.exec(body);
  if (heading !== null && (title === "" || title === heading[1])) {
    title = heading[1]!;
    body = body.slice(heading[0].length).trim();
  }
  const type = said("type").toLowerCase();
  const tags = facts.get("tags") ?? [];
  const at = Date.parse(said("timestamp") || said("updated") || said("date"));
  return { title: title || name.replace(/^.*\//, "").replace(/\.(md|markdown|txt)$/i, ""), type: isType(type) ? type : "topic", about: said("description"), tags: typeof tags === "string" ? tags.split(/[,\s]+/).filter(Boolean) : tags, body, ...(at > 0 ? { changed: at } : {}) };
}

/** What the hub's older version answers to `listInbox`, as captures. @throws When it is something else. */
export function fromInbox(text: string): FileCapture[] {
  const read = JSON.parse(text) as { items?: unknown } | unknown[];
  const items = (Array.isArray(read) ? read : read.items) as Record<string, unknown>[] | undefined;
  if (!Array.isArray(items) || items.some((one) => typeof one?.content !== "string")) throw new Error("not an inbox");
  return items.map((one, i) => ({
    id: String(one.id ?? `${Date.parse(String(one.capturedAt)) || 0}-${i}`).slice(0, 150),
    text: one.content as string,
    kind: KINDS.find((kind) => kind === one.kind) ?? "thought",
    situation: typeof one.situation === "string" ? one.situation.slice(0, 4_000) : "",
    at: Date.parse(String(one.capturedAt)) || Date.now(),
  }));
}

/** Names for files, one for each title, that every system takes. */
export function fileNames(titles: readonly string[]): string[] {
  const used = new Set<string>();
  return titles.map((title) => {
    const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 100) || "Note";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return `${name}.md`;
  });
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** A zip of text files, stored as they are: notes are small, and a library for this would not be. */
export function zip(files: readonly { readonly name: string; readonly text: string }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  for (const { name, text } of files) {
    const [path, data] = [encoder.encode(name), encoder.encode(text)];
    // The fields both records share, from the version to the lengths. The day is 1 January 1980, the first there is.
    const shared = new DataView(new ArrayBuffer(26));
    [20, 0x0800, 0, 0, 0x21].forEach((value, i) => shared.setUint16(i * 2, value, true));
    shared.setUint32(10, crc(data), true);
    shared.setUint32(14, data.length, true);
    shared.setUint32(18, data.length, true);
    shared.setUint16(22, path.length, true);
    const facts = new Uint8Array(shared.buffer);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), facts, path, data);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, at, true);
    index.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), facts, new Uint8Array(tail.buffer), path);
    at += 4 + 26 + path.length + data.length;
  }
  const size = index.reduce((sum, one) => sum + one.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const all = [...parts, ...index, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, one) => sum + one.length, 0));
  let to = 0;
  for (const one of all) {
    out.set(one, to);
    to += one.length;
  }
  return out;
}
/** Hand the browser a file to save. */
export function save(name: string, data: BlobPart, type: string): void {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([data], { type }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
