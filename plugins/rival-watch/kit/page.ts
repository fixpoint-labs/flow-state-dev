/**
 * Reading somebody else's page: fetching it, and taking the lines a visitor would read.
 *
 * The address is the user's, but every redirect is the page's own, so each hop is held to the public
 * internet, and a name is checked by the connection itself: the address approved is the one connected to.
 */
import { lookup } from "node:dns/promises";
import { request as overHttp } from "node:http";
import { request as overHttps } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { brotliDecompress, gunzip, inflate } from "node:zlib";
import { promisify } from "node:util";
import { countWords, hasPrice, LONGEST, MOST } from "../ui/rules";

const TIME = 20_000;
const BYTES = 3 * 1024 * 1024;
const HOPS = 5;
/** Fewer words than this is a page that draws itself later, in a browser. */
const FEWEST_WORDS = 12;

/** Why a page couldn't be read, in words for the user. */
export class Unreadable extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) blocked.addSubnet(net, bits, "ipv4");
const global = new BlockList();
global.addSubnet("2000::", 3, "ipv6");
// Inside the public range and still not public: documentation, protocol use, and ways to wrap an IPv4 address.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) blocked.addSubnet(net, bits, "ipv6");

/** Whether `address` is on the public internet. */
export function isPublic(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !blocked.check(address, "ipv4");
  return version === 6 && global.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

const PRIVATE = "That address is on a private network. Only public web pages can be watched.";
const publicOnly: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, verbatim: true }).then(
    (found) => {
      if (found.length === 0 || found.some(({ address }) => !isPublic(address))) callback(new Unreadable(PRIVATE), "");
      else if (options.all) callback(null, found);
      else callback(null, found[0]!.address, found[0]!.family);
    },
    (error: NodeJS.ErrnoException) => callback(error, ""),
  );
};

/** Tests only: `127.0.0.1:port` pairs that may be read although they aren't public, named by whoever runs the server. */
const testHosts = () => (process.env.RIVAL_WATCH_TEST_HOSTS ?? "").split(",").filter((host) => /^127\.0\.0\.1:\d+$/.test(host));

interface Got {
  readonly status: number;
  readonly location: string | undefined;
  readonly type: string;
  readonly body: Buffer;
}
const unzip: Record<string, (body: Buffer, options: { maxOutputLength: number }) => Promise<Buffer>> = { gzip: promisify(gunzip), "x-gzip": promisify(gunzip), deflate: promisify(inflate), br: promisify(brotliDecompress) };

function hop(url: URL, signal: AbortSignal): Promise<Got> {
  const test = testHosts().includes(url.host);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Unreadable("The page sends visitors somewhere that isn't a web page.");
  // A number is never looked up, so it is checked here.
  if (!test && (isIP(host) ? !isPublic(host) : /(^|\.)localhost\.?$/i.test(host))) throw new Unreadable(PRIVATE);
  return new Promise((done, fail) => {
    const sent = (url.protocol === "https:" ? overHttps : overHttp)(
      url,
      {
        signal,
        ...(test ? {} : { lookup: publicOnly }),
        // No connection is kept, so none is reused for a name checked earlier.
        agent: false,
        headers: { "user-agent": "Mozilla/5.0 (compatible; RivalWatch/1.0)", accept: "text/html,application/xhtml+xml,text/plain;q=0.8", "accept-language": "en,*;q=0.5", "accept-encoding": "gzip, deflate, br" },
      },
      (got) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        got.on("error", fail);
        got.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > BYTES) got.destroy(new Unreadable("The page is too large to read."));
          else chunks.push(chunk);
        });
        got.on("end", () => {
          const status = got.statusCode ?? 0;
          const packed = Buffer.concat(chunks);
          const open = unzip[String(got.headers["content-encoding"] ?? "").toLowerCase()];
          const answer = (body: Buffer) => done({ status, location: got.headers.location, type: String(got.headers["content-type"] ?? "text/html"), body });
          if (open === undefined || packed.length === 0) answer(packed);
          else open(packed, { maxOutputLength: BYTES }).then(answer, () => fail(new Unreadable("The page came back garbled.")));
        });
      },
    );
    sent.on("error", fail);
    sent.end();
  });
}

/** A page's title or main heading that says it is for signing in. */
const SIGN_IN_TITLE = /<(title|h1)\b[^>]*>(?:(?!<\/\1)[\s\S]){0,200}?\b(log|sign)[ -]?in\b/i;
/** The same for a page that isn't there, sent as if it were. */
const NOT_THERE = /<(title|h1)\b[^>]*>(?:(?!<\/\1)[\s\S]){0,200}?(\b404\b|\bnot found\b|\bpage (?:doesn['’]t|does not|no longer) exist)/i;
const SIGN_IN = /(^|[/_.-])(log-?in|sign-?in|sso|auth|captcha|challenge)([/_.?-]|$)/i;

function inWords(error: unknown): Unreadable {
  for (let cause = error, depth = 0; cause instanceof Error && depth < 4; cause = cause.cause, depth += 1) if (cause instanceof Unreadable) return cause;
  const code = (error as NodeJS.ErrnoException).code ?? "";
  if ((error as Error).name === "AbortError" || (error as Error).name === "TimeoutError" || code === "ETIMEDOUT") return new Unreadable("The page took too long to answer.");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new Unreadable("The site couldn't be found. Check the address and your connection.");
  if (/CERT|SSL|TLS/.test(code)) return new Unreadable("The site's security certificate didn't check out.");
  return new Unreadable("The site didn't answer.");
}

const MOST_HEADINGS = 200;
/** What a page said, and where it was in the end. */
export interface Read {
  readonly lines: string[];
  /** Its host and path once every redirect was followed. */
  readonly where: string;
  /** The page's main heading, when it is one of the lines. */
  readonly heading: string | undefined;
  /** Every heading: plans are named in them. */
  readonly headings: string[];
}
/** The headings in `html` of the levels `levels`. */
export function headingsIn(html: string, levels = "1-6"): string[] {
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const opens = new RegExp(`<h([${levels}])[\\s>]`, "g");
  const found: string[] = [];
  for (let open = opens.exec(lower); open !== null && found.length < MOST_HEADINGS; open = opens.exec(lower)) {
    const to = lower.indexOf(`</h${open[1]}`, open.index);
    if (to < 0) break;
    found.push(...linesOf(html.slice(open.index, to)).slice(0, 1));
    opens.lastIndex = to;
  }
  return found;
}

/** The lines a visitor reads at `address`. Throws {@link Unreadable} for anything that isn't the page itself. */
export async function readPage(address: string): Promise<Read> {
  const signal = AbortSignal.timeout(TIME);
  let url = new URL(address);
  try {
    for (let hops = 0; ; hops += 1) {
      const got = await hop(url, signal);
      if (got.status >= 300 && got.status < 400 && got.location !== undefined) {
        if (hops === HOPS || !URL.canParse(got.location, url)) throw new Unreadable("The page keeps sending visitors elsewhere.");
        url = new URL(got.location, url);
        continue;
      }
      if (got.status === 404 || got.status === 410) throw new Unreadable("The page isn't there any more (not found).");
      if (got.status === 401 || got.status === 403 || got.status === 429) throw new Unreadable(`The site turned the reader away (${got.status}).`);
      if (got.status < 200 || got.status >= 300) throw new Unreadable(`The site answered with an error (${got.status}).`);
      if (!/html|text\/plain/i.test(got.type)) throw new Unreadable("That address isn't a web page with text on it.");
      if (/(log|sign)-?in\/?$/i.test(url.pathname) || (hops > 0 && SIGN_IN.test(url.pathname))) throw new Unreadable("The page asks visitors to sign in.");
      const charset = /charset=["']?([\w-]+)/i.exec(got.type)?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(got.body.toString("latin1", 0, 2048))?.[1] ?? "utf-8";
      let text: string;
      try {
        text = new TextDecoder(charset).decode(got.body);
      } catch {
        text = got.body.toString("utf8");
      }
      const lines = /html/i.test(got.type) ? linesOf(text) : tidy(text.split("\n"));
      if (/type\s*=\s*["']?password/i.test(text) && (countWords(lines) < 60 || SIGN_IN_TITLE.test(text))) throw new Unreadable("The page asks visitors to sign in.");
      if (countWords(lines) < 300 && NOT_THERE.test(text)) throw new Unreadable("The page isn't there any more (not found).");
      if (countWords(lines) < FEWEST_WORDS) throw new Unreadable("Almost no text came back. The page may need a browser to draw itself, or a sign-in.");
      return { lines, where: (url.host.replace(/^www\./, "") + url.pathname).replace(/\/$/, ""), heading: headingsIn(text, "1")[0], headings: headingsIn(text) };
    }
  } catch (error) {
    throw inWords(error);
  }
}

// --- From HTML to lines ------------------------------------------------------------------------

/** Parts with nothing to read, or the same on every page of a site. */
const SKIP = new Set(["script", "style", "noscript", "svg", "template", "iframe", "nav", "textarea", "title", "object", "video", "audio", "canvas", "dialog", "math"]);
/** Read only when a price is inside: a card can have a footer, and seats can be picked from a list. */
const ASIDE = new Set(["footer", "select"]);
/** Their insides aren't tags. */
const RAW = new Set(["script", "style", "textarea", "title", "noscript", "iframe"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "img", "ins", "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strike", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr"]);
/** Tags a page may leave open, so a hidden one can't be followed to its end. */
const LOOSE = new Set(["li", "p", "td", "th", "tr", "dt", "dd", "option"]);
const HIDDEN = /\saria-hidden\s*=\s*["']?true|\sstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;
/** Whether a tag hides its insides. The word "hidden" in a list of class names says nothing: most of those show on a wide screen. */
const hides = (tag: string) => HIDDEN.test(tag) || (/\shidden(?=[\s=>/])/i.test(tag.replace(/=\s*(?:"[^"]*"|'[^']*')/g, "=")) && !/until-found/i.test(tag));
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢", bull: "•", middot: "·", times: "×", check: "✓", rarr: "→", larr: "←", shy: "", zwnj: "", zwj: "" };
const LONGEST_TAG = 20_000;

const decoded = (text: string) =>
  text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});?/gi, (all, name: string) => {
    if (name[0] !== "#") return NAMED[name] ?? NAMED[name.toLowerCase()] ?? all;
    const code = name[1]!.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });

/** Where the tag that opens at `from` ends, quotes respected; -1 when it doesn't. */
function endOfTag(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length && i - from < LONGEST_TAG; i += 1) {
    const char = html[i]!;
    if (quote !== "") quote = char === quote ? "" : quote;
    else if (char === ">") return i;
    else if ((char === '"' || char === "'") && html[i - 1] === "=") quote = char;
  }
  return -1;
}

/** The lines of text in `html`, in order: one per block, long ones cut at their sentences. */
export function linesOf(html: string): string[] {
  // Letter by letter, so every place in `lower` is the same place in `html`.
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  let broken = 0;
  const lines: string[] = [];
  let text = "";
  /** Inside a table's row: its cells are one line, or a tick that left a plan couldn't be told from one that stayed. */
  let row = false;
  const flush = () => {
    lines.push(text);
    text = "";
  };
  /** Text from another tag. A price and its unit, or a name and its badge, stand apart on screen without a space between them. */
  const say = (more: string) => {
    text += /\d$/.test(text) && /^[a-z]{2}/i.test(more) && !/^(st|nd|rd|th)\b/i.test(more) ? ` ${more}` : /\p{Ll}$/u.test(text) && /^\p{Lu}/u.test(more) ? ` ${more}` : more;
  };
  /** The part being left out, and how many of its own kind are open inside it. */
  let skipping: { name: string; depth: number } | undefined;
  /** The outermost part that isn't on show. It stays when it holds a price: yearly prices wait behind a switch. */
  let aside: { name: string; depth: number; lines: number; text: string } | undefined;
  const settle = () => {
    if (aside === undefined) return;
    const { lines: from, text: before } = aside;
    const own = lines.length === from ? text.slice(before.length) : text;
    if (![...lines.slice(from), own].some((line) => /\d/.test(line) && hasPrice(decoded(line)))) {
      lines.length = from;
      text = before;
    } else if (lines.length === from) text = `${before} ${own} `;
    aside = undefined;
  };
  for (let at = 0; at < html.length; ) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      if (skipping === undefined) say(html.slice(at));
      break;
    }
    if (skipping === undefined) say(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[open + 1] ?? "")) {
      if (skipping === undefined) text += "<";
      at = open + 1;
      continue;
    }
    const end = endOfTag(html, open + 1);
    if (end < 0) {
      // A page made of tags that never end is not worth the time.
      if ((broken += 1) > 50) break;
      at = open + 1;
      continue;
    }
    at = end + 1;
    const [, slash, name] = /^(\/?)([a-z][a-z\d:-]*)/.exec(lower.slice(open + 1, Math.min(end, open + 60))) ?? [];
    if (name === undefined) continue;
    const closes = slash === "/";
    const tag = html.slice(open, end + 1);
    const empty = VOID.has(name) || tag.endsWith("/>");
    if (!closes && RAW.has(name) && !empty) {
      const close = lower.indexOf(`</${name}`, at);
      at = close < 0 ? html.length : close;
      if (skipping === undefined) skipping = { name, depth: 1 };
      else if (skipping.name === name) skipping.depth += 1;
      continue;
    }
    if (skipping !== undefined) {
      if (skipping.name === name && !empty) skipping.depth += closes ? -1 : 1;
      if (skipping.depth === 0) skipping = undefined;
      continue;
    }
    if (aside?.name === name && !empty && (aside.depth += closes ? -1 : 1) === 0) settle();
    // Small figures set high: the cents of a price, or the number of a footnote.
    if (name === "sup" && !closes && /\d$/.test(text)) text += /^\d\d\s*</.test(html.slice(at, at + 12)) ? "." : /^\d/.test(html.slice(at, at + 1)) ? " " : "";
    if (name === "tr" || name === "table") row = !closes && name === "tr";
    if (row && (name === "td" || name === "th")) text += closes ? "" : " | ";
    // A whole page laid out in a cell is still told line by line.
    else if (row && (name === "div" || name === "p" || name === "br") && text.length < 300) text += " ";
    else if (!INLINE.has(name)) flush();
    // Links side by side are words apart.
    else if (name === "a") text += " ";
    if (!closes && !empty && SKIP.has(name)) skipping = { name, depth: 1 };
    else if (!closes && !empty && aside === undefined && (ASIDE.has(name) || (!LOOSE.has(name) && hides(tag)))) aside = { name, depth: 1, lines: lines.length, text };
  }
  settle();
  flush();
  return tidy(lines.map(decoded));
}

/** Lines as they are kept: spaces evened out, empty ones dropped, long ones cut at their sentences. */
function tidy(raw: readonly string[]): string[] {
  const lines: string[] = [];
  /** A currency sign that stands alone goes with the number after it. */
  let sign = "";
  for (const one of raw) {
    // Control marks and marks that turn text around could make a line read as something else.
    let line = one
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
      .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/ ([.,;:!?)])/g, "$1")
      .replace(/^[| ]+/, "")
      .trim();
    if (/^\p{Sc}$/u.test(line)) {
      sign = line;
      continue;
    }
    if (sign !== "" && line !== "") {
      if (/^\d/.test(line)) line = sign + line;
      sign = "";
    }
    if (/^(skip|jump) to (the )?(main )?(content|navigation)$/i.test(line)) continue;
    if (!/[\p{L}\p{N}✓✔✗✘✕✖]/u.test(line)) continue;
    for (const part of line.length > 240 ? line.split(/(?<=[.!?]) /) : [line]) for (let i = 0; i < part.length; i += LONGEST.line) lines.push(part.slice(i, i + LONGEST.line));
    if (lines.length >= MOST.lines) return lines.slice(0, MOST.lines);
  }
  return lines;
}
