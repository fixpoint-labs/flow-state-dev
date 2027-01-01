/**
 * The project's source, read only and with its keys hidden. Only the folder Workstation is open on,
 * never a file that holds secrets, and never through a link that leads out.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, type Dirent, type Stats } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { BlockContext } from "@flow-state-dev/core/types";
import { Refused } from "../ui/rules";
import { hideKeys, type Key } from "./keys";

/** A longer file is left out, and the coverage says so. */
export const MOST_CHARS = 100_000;
const MOST_FILES = 5_000;
/** Folders nobody writes by hand, and what holds the app's own data. */
const SKIPPED = /^(?:node_modules|bower_components|site-packages|__generated__|__pycache__|\..+)$/;
/** Names of folders a tool makes beside a package's own file. Anywhere else they are somebody's code, like `api/vendor`. */
const MADE_FOLDER = /^(?:vendor|dist|build|out|target|coverage|generated|venv|env)$/;
const PACKAGE = /^(?:package\.json|pyproject\.toml|requirements\.txt|setup\.py|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|Gemfile|mix\.exs)$/;
const SECRET = /^\.env|\.(?:env|pem|key|p12|pfx|keystore|jks)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^kubeconfig|^auth\.json$|^service[-_]?account.*\.json$|^(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt))?$/i;
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|java|kt|cs|rs|exs?|scala|html?|ejs|erb|hbs|pug|twig|graphql|sql|sh)$/i;
const MADE = /\.min\.|\.d\.[cm]?ts$|\.bundle\./i;
const TEST = /(?:^|\/)(?:__tests__|__mocks__|tests?|specs?|e2e|fixtures|mocks?|stories)\/|\.(?:test|spec|stories|e2e)\.|(?:^|\/)(?:test_[^/]+|[^/]+_test)\.\w+$/i;

/** The folder Workstation is open on. */
export function projectFolder(ctx: BlockContext): string {
  const data = ctx.dataRoot;
  const at = data === undefined ? -1 : `${data}${sep}`.lastIndexOf(`${sep}.flow-state${sep}`);
  if (data === undefined || at === -1) throw new Refused("Workstation isn’t open on a folder, so there is no code to review.");
  return resolve(data.slice(0, at) || sep);
}

/** `path`'s real place inside the project, or a refusal in words. */
async function placeOf(root: string, path: string): Promise<string> {
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === ".." || part === "." || SKIPPED.test(part)) || SECRET.test(parts.at(-1)!) || !SOURCE.test(path)) throw new Refused(`${path} isn’t one of the project’s source files.`);
  const [inside, real] = await Promise.all([realpath(root), realpath(join(root, ...parts)).catch(() => undefined)]);
  if (real === undefined) throw new Refused(`There is no ${path} in the project.`);
  if (real !== join(inside, ...parts)) throw new Refused(`${path} is a link, so it wasn’t read.`);
  return real;
}

export interface Source {
  /** The file's text with its keys hidden. The only form of it that leaves this file. */
  readonly text: string;
  readonly keys: readonly Key[];
  /** A fingerprint of the file as it is, keys included. */
  readonly hash: string;
  /** What it imports, as the ends of paths. */
  readonly imports: readonly string[];
}
const stampOf = (info: Stats): string => `${info.dev}:${info.ino}:${info.mtimeMs}:${info.ctimeMs}:${info.size}`;
const held = new Map<string, Source & { stamp: string }>();

/** A source file as it is now. Kept until it changes. */
export async function sourceOf(root: string, path: string): Promise<Source> {
  // The very file that was read before, untouched since, needs no second look.
  const known = held.get(join(root, path));
  if (known !== undefined && (await lstat(join(root, path)).then(stampOf, () => "")) === known.stamp) return known;
  const place = await placeOf(root, path);
  // Not waiting: opening a pipe would, until somebody writes to it.
  const file = await open(place, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Refused(`${path} isn’t a file.`);
    // What was opened must be what was allowed: a link may have taken its place meanwhile.
    const [real, now] = await Promise.all([realpath(place), stat(place)]);
    if (real !== place || now.ino !== info.ino || now.dev !== info.dev) throw new Refused(`${path} changed while it was read. Try again.`);
    if (info.size > MOST_CHARS * 4) throw new Refused("Too long to read.");
    const stamp = stampOf(info);
    let kept = held.get(join(root, path));
    if (kept?.stamp !== stamp) {
      const raw = await file.readFile("utf8");
      if (raw.includes("\0")) throw new Refused("Not a text file.");
      if (raw.length > MOST_CHARS) throw new Refused("Too long to read.");
      kept = { stamp, hash: createHash("sha256").update(raw).digest("hex").slice(0, 16), imports: importsOf(raw), ...hideKeys(raw) };
      held.delete(join(root, path));
      held.set(join(root, path), kept);
      if (held.size > MOST_FILES) held.delete(held.keys().next().value!);
    }
    return kept;
  } finally {
    await file.close();
  }
}

/** Where code usually meets the outside, read first when there is more than one review can take. */
const EXPOSED = /(?:^|[/._-])(?:api|routes?|router|controllers?|handlers?|actions?|server|middleware|auth|login|session|admin|upload|webhooks?|views?|pages|app|db|queries|models?)(?=[/._-])/gi;
export interface Listed {
  /** Source files, the most exposed first. */
  readonly paths: readonly string[];
  /** How many test files were left out. */
  readonly tests: number;
  /** Folders left out because a tool makes them. */
  readonly folders: readonly string[];
  /** Folders with a package's own file in them. */
  readonly homes: readonly string[];
  /** More files than are ever listed. */
  readonly more: boolean;
}
let lately: { root: string; at: number; listed: Promise<Listed> } | undefined;
/** The project's source files. Asked every few seconds by each open window, so an answer is good for three, or for `age` milliseconds. */
export function listSource(root: string, age = 3_000): Promise<Listed> {
  if (age === 0 || lately?.root !== root || Date.now() - lately.at > age) lately = { root, at: Date.now(), listed: walk(root) };
  return lately.listed;
}
async function walk(root: string): Promise<Listed> {
  const paths: string[] = [];
  const made: string[] = [];
  const homes: string[] = [];
  let tests = 0;
  let folders = [""];
  while (folders.length > 0) {
    const next: string[] = [];
    for (const folder of folders) {
      const found = await readdir(join(root, folder), { withFileTypes: true }).catch((): Dirent[] => []);
      const own = found.some((entry) => PACKAGE.test(entry.name));
      const home = folder === "" || own;
      if (own) homes.push(folder);
      for (const entry of found) {
        if (SKIPPED.test(entry.name) || (!entry.isDirectory() && SECRET.test(entry.name))) continue;
        const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
        if (home && entry.isDirectory() && MADE_FOLDER.test(entry.name)) {
          made.push(path);
          continue;
        }
        // A link is left out: it may lead out of the project.
        if (entry.isDirectory()) next.push(path);
        else if (entry.isFile() && SOURCE.test(path) && !MADE.test(path)) {
          if (TEST.test(path)) tests += 1;
          else if (paths.length >= MOST_FILES) return { paths: ordered(paths), tests, folders: made, homes, more: true };
          else paths.push(path);
        }
      }
    }
    folders = next;
  }
  return { paths: ordered(paths), tests, folders: made, homes, more: false };
}
function ordered(paths: readonly string[]): string[] {
  const score = new Map(paths.map((path) => [path, path.match(EXPOSED)?.length ?? 0]));
  return [...paths].sort((a, b) => score.get(b)! - score.get(a)! || (a < b ? -1 : 1));
}

/** Files that hold a private key by their name. A public certificate has other ones. */
const KEY_FILE = /\.(?:key|p12|pfx|jks|keystore)$|(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$|(?:key|priv)[^/]*\.pem$/i;
let latelyKeys: { root: string; at: number; paths: Promise<string[]> } | undefined;
/** Private key files that git tracks, told by their names alone: none is opened. Empty outside git. */
export function keyFiles(root: string, fresh = false): Promise<string[]> {
  if (fresh || latelyKeys?.root !== root || Date.now() - latelyKeys.at > 3_000) {
    const paths = new Promise<string[]>((done) =>
      // A project's own git settings may name a program to run while listing. Not here.
      execFile("git", ["-c", "core.fsmonitor=false", "-C", root, "ls-files", "-z"], { timeout: 5_000, maxBuffer: 32_000_000 }, (error, out) => done(error ? [] : out.split("\0").filter((path) => KEY_FILE.test(path) && !TEST.test(path) && !path.split("/").some((part) => SKIPPED.test(part))).slice(0, 20))),
    );
    latelyKeys = { root, at: Date.now(), paths };
  }
  return latelyKeys.paths;
}

/** The line `quote` starts on in `text`, whatever its spacing, or null when it isn't there. */
export const lineOf = (text: string, quote: string): number | null => linesOf(text, quote)[0] ?? null;
/** Every line it starts on. */
function linesOf(text: string, quote: string): number[] {
  const wanted = quote.replace(/\s+/g, "");
  if (wanted.length < 4) return [];
  let bare = "";
  const lines: number[] = [];
  let line = 1;
  for (const char of text) {
    if (char === "\n") line += 1;
    else if (!/\s/.test(char)) {
      bare += char;
      for (let i = 0; i < char.length; i += 1) lines.push(line);
    }
  }
  const out: number[] = [];
  for (let at = bare.indexOf(wanted); at !== -1; at = bare.indexOf(wanted, at + 1)) out.push(lines[at]!);
  return out;
}
/** `quote` so that it stands in `text` once: where it stands more often, the one nearest to `line` with lines before it. */
export function onlyQuote(text: string, quote: string, line: number): { quote: string; lengthened: boolean } {
  const starts = linesOf(text, quote);
  if (starts.length < 2) return { quote, lengthened: false };
  const start = starts.reduce((best, one) => (Math.abs(one - line) < Math.abs(best - line) ? one : best));
  const all = text.split("\n");
  const end = start - 1 + quote.split("\n").length;
  for (let from = start - 2; from >= Math.max(0, start - 9); from -= 1) {
    const longer = all.slice(from, end).join("\n").trim();
    if (linesOf(text, longer).length === 1) return { quote: longer, lengthened: true };
  }
  return { quote, lengthened: false };
}
/** Whether a quote holds code, and not only comments: words about the code prove nothing. */
export const holdsCode = (quote: string): boolean => quote.split("\n").some((line) => !/^\s*(?:$|\/\/|#(?!\[)|\/?\*|<!--|--\s|\{\/\*|"""|\'\'\')/.test(line));

const IMPORTS = /(?:from\s+|import\s+|require\(\s*|import\(\s*|include\s+|require_relative\s+)["']([^"'\n]+)["']|^\s*from\s+([\w.]+)\s+import/gm;
/** The end of the path an import names, without what stands for a folder. */
const tail = (name: string) => name.replace(/^(?:\.{1,2}\/|@\/|~\/|#)+/, "").replace(/\.[cm]?[jt]sx?$/, "");
const names = (path: string, wanted: string) => {
  const bare = path.replace(/\.\w+$/, "").replace(/\/(?:index|__init__)$/, "");
  return bare === wanted || bare.endsWith(`/${wanted}`);
};
const importsOf = (text: string) => [...text.matchAll(IMPORTS)].map((match) => (match[1] !== undefined ? tail(match[1]) : match[2]!.replace(/^\.+/, "").replaceAll(".", "/"))).filter((name) => name !== "");

/** The files around `paths`: what they import, what imports them, and where sign-in is usually checked. At most `most` characters. From an area the user left out (not `within`), only what they import. */
export async function around(root: string, paths: readonly string[], most: number, within: (path: string) => boolean): Promise<{ path: string; text: string }[]> {
  const listed = (await listSource(root)).paths;
  const all = [...listed.filter(within), ...listed.filter((path) => !within(path))].slice(0, 1_500);
  const sources = new Map<string, Source>();
  for (const path of all) {
    const source = await sourceOf(root, path).catch(() => undefined);
    if (source !== undefined) sources.set(path, source);
  }
  const wanted = paths.flatMap((path) => sources.get(path)?.imports ?? []);
  const rank = (path: string): number => {
    if (wanted.some((name) => names(path, name))) return 3;
    if (!within(path)) return 0;
    if (sources.get(path)!.imports.some((name) => paths.some((one) => names(one, name)))) return 2;
    return /(?:^|[/._-])(?:middleware|auth|session|security|server|app|main)\.\w+$/i.test(path) ? 1 : 0;
  };
  const near = [...sources.keys()].filter((path) => !paths.includes(path)).map((path) => ({ path, rank: rank(path) })).filter((one) => one.rank > 0).sort((a, b) => b.rank - a.rank);
  const taken: { path: string; text: string }[] = [];
  let size = 0;
  for (const { path } of near) {
    const { text } = sources.get(path)!;
    if (size + text.length > most) continue;
    size += text.length;
    taken.push({ path, text });
  }
  return taken;
}
/** `changed`, and those of `paths` that import one of them: what they relied on may be gone. */
export async function withImporters(root: string, changed: readonly string[], paths: Iterable<string>): Promise<string[]> {
  const more: string[] = [];
  for (const path of paths) {
    if (changed.includes(path)) continue;
    const source = await sourceOf(root, path).catch(() => undefined);
    if (source !== undefined && source.imports.some((name) => changed.some((one) => names(one, name)))) more.push(path);
  }
  return [...changed, ...more];
}
