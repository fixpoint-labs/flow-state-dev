/**
 * The project's files, read only: what a proof is checked against and what Spec Checker looks through.
 * Both read the folder as it is now, so they never disagree about what a file says.
 */
import { constants, type Dirent, existsSync } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { BlockContext } from "@flow-state-dev/core/types";
import { type Check, type Seen, Refused, says, type Spec } from "../ui/rules";

const MOST_BYTES = 1_000_000;
/** Folders nobody writes by hand, and what holds secrets or the app's own data. */
const SKIPPED = /^(?:\.git|\.flow-state|node_modules|dist|build|coverage|\.next|\.turbo|\.venv|__pycache__)$/;
const SECRET = /^\.env|\.(?:env|pem|key|p12|pfx|keystore|jks)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.(?:npmrc|yarnrc(?:\.yml)?|netrc|pypirc|htpasswd|pgpass|git-credentials|vault-token|dockercfg|ssh|aws|azure|gnupg|docker|kube)$|^kubeconfig|^auth\.json$|^service[-_]?account.*\.json$|^(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt))?$/i;
/** A file that isn't there, told apart from one that can't be read. */
class Missing extends Refused {}

/** The project: the folder Teammates is open on, or the repository that holds it. Never a whole home folder kept as a repository. */
export function projectFolder(ctx: BlockContext): string {
  const data = ctx.dataRoot ?? process.cwd();
  const at = `${data}${sep}`.lastIndexOf(`${sep}.flow-state${sep}`);
  const opened = resolve(at === -1 ? data : data.slice(0, at) || sep);
  for (let folder = opened; ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder === homedir() ? opened : folder;
    if (dirname(folder) === folder) return opened;
  }
}

/** `path`'s real place inside the project, or a refusal in words. A link that leads out is refused too. */
async function placeOf(root: string, path: string): Promise<string> {
  const parts = path.replace(/^\.\//, "").split(/[\\/]/);
  if (path.startsWith("/") || parts.some((part) => part === ".." || /^[a-z]:$/i.test(part))) throw new Refused("Give the file's path from the project's top folder.");
  if (parts.some((part) => SKIPPED.test(part) || SECRET.test(part))) throw new Refused(`${path} can't be used: it isn't one of the project's own files, or it may hold a secret.`);
  const [inside, real] = await Promise.all([realpath(root), realpath(join(root, ...parts)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new Missing(`There is no ${path} in the project.`);
    throw new Refused(`${path} can't be read.`);
  })]);
  if (!real.startsWith(inside.endsWith(sep) ? inside : `${inside}${sep}`)) throw new Refused(`${path} leads out of the project.`);
  if (real.slice(inside.length).split(sep).some((part) => SKIPPED.test(part) || SECRET.test(part))) throw new Refused(`${path} can't be used: it may hold a secret.`);
  return real;
}

const squeezed = (text: string) => text.replace(/\s+/g, " ");
const read = new Map<string, { stamp: string; text: string; flat: string }>();

/** A text file's words, kept until the file changes. */
async function textOf(place: string, path: string): Promise<{ text: string; flat: string; changed: number }> {
  // Not waiting: opening a pipe would, until somebody writes to it.
  const file = await open(place, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Refused(`${path} isn't a file.`);
    // What was opened must be what was allowed: a link may have taken its place, or a folder's, meanwhile.
    const [real, now] = await Promise.all([realpath(place), stat(place)]);
    if (real !== place || now.ino !== info.ino || now.dev !== info.dev) throw new Refused(`${path} changed while it was read. Try again.`);
    if (info.size > MOST_BYTES) throw new Refused(`${path} is too large to read.`);
    const stamp = `${info.ino}:${info.mtimeMs}:${info.ctimeMs}:${info.size}`;
    let kept = read.get(place);
    if (kept?.stamp !== stamp) {
      const text = await file.readFile("utf8");
      if (text.includes("\0")) throw new Refused(`${path} isn't a text file.`);
      kept = { stamp, text, flat: squeezed(text) };
      read.delete(place);
      read.set(place, kept);
      if (read.size > 200) read.delete(read.keys().next().value!);
    }
    return { text: kept.text, flat: kept.flat, changed: info.mtimeMs };
  } finally {
    await file.close();
  }
}

/** Refuse a proof whose file doesn't hold its text. Spacing and line breaks make no difference. */
export async function mustSay(root: string, path: string, quote: string): Promise<void> {
  const flat = squeezed(quote).trim();
  if (flat === "") throw new Refused("Give the text in the file that shows it.");
  if (!says((await textOf(await placeOf(root, path.trim()), path)).flat, flat)) throw new Refused(`${path} doesn't say that. Copy the text exactly as it is in the file, with whole words and numbers.`);
}

/** What the files say now about every check of the spec that names one. */
export async function look(root: string, spec: Spec): Promise<Seen> {
  const checks = spec.lines.flatMap((line) => line.checks).filter((check) => check.path !== "");
  if (checks.length === 0) return { checks: {} };
  try {
    await readdir(root);
  } catch {
    return { checks: {}, unreadable: root };
  }
  const one = async (check: Check): Promise<Seen["checks"][string]> => {
    try {
      const { flat, changed } = await textOf(await placeOf(root, check.path), check.path);
      return says(flat, squeezed(check.quote).trim()) ? { holds: true, changed } : { holds: false, missing: "text", changed };
    } catch (error) {
      return error instanceof Missing ? { holds: false, missing: "file" } : { holds: true, unread: true };
    }
  };
  return { checks: Object.fromEntries(await Promise.all(checks.map(async (check) => [check.id, await one(check)] as const))) };
}

/** The project's own files, by path, shallowest first. */
async function walk(root: string, under: string, most: number): Promise<{ paths: string[]; more: boolean }> {
  const paths: string[] = [];
  let folders = [under.trim().replace(/^\.?\/+|\/+$/g, "").replace(/^\.$/, "")];
  if (folders[0] !== "") await placeOf(root, folders[0]!);
  while (folders.length > 0) {
    const next: string[] = [];
    for (const folder of folders) {
      const found = await readdir(join(root, folder), { withFileTypes: true }).catch((): Dirent[] => []);
      for (const entry of found.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (SKIPPED.test(entry.name) || SECRET.test(entry.name)) continue;
        const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
        // A link is left out: it may lead out of the project.
        if (entry.isDirectory()) next.push(path);
        else if (entry.isFile()) {
          if (paths.length >= most) return { paths, more: true };
          paths.push(path);
        }
      }
    }
    folders = next;
  }
  return { paths, more: false };
}

/** The paths of up to 400 files under `under`, shallowest first, one on each line. */
export async function listFiles(root: string, under: string): Promise<string> {
  const { paths, more } = await walk(root, under, 400);
  return paths.length === 0 ? "No files there." : `${paths.join("\n")}${more ? "\nThere are more. List one folder at a time." : ""}`;
}

/** Up to 40 lines that say `text`, whatever its case and spacing, as `path:line: words`. Looks through the first 4,000 files under `under`. */
export async function searchFiles(root: string, text: string, under: string): Promise<string> {
  const wanted = squeezed(text).trim().toLowerCase();
  if (wanted === "") throw new Refused("Say what text to look for.");
  const { paths, more } = await walk(root, under, 4_000);
  const found: string[] = [];
  for (const path of paths) {
    const file = await placeOf(root, path).then((place) => textOf(place, path)).catch(() => undefined);
    if (file === undefined || !file.flat.toLowerCase().includes(wanted)) continue;
    const before = found.length;
    file.text.split("\n").forEach((line, at) => {
      if (squeezed(line).toLowerCase().includes(wanted) && found.length < 40) found.push(`${path}:${at + 1}: ${line.trim().slice(0, 200)}`);
    });
    if (found.length === before) found.push(`${path}: says that over several lines.`);
    if (found.length >= 40) return `${found.join("\n")}\nThere may be more. Search one folder, or for longer text.`;
  }
  return found.length === 0 ? `Nothing says that${more ? " in the first 4,000 files. Search one folder" : ""}.` : found.join("\n");
}

/** Up to 250 lines of the file at `path` from line `from`, and at most 14,000 characters. A line over 2,000 characters is cut. */
export async function readLines(root: string, path: string, from: number): Promise<string> {
  const { text } = await textOf(await placeOf(root, path), path);
  const all = text.split("\n");
  let size = 0;
  const shown = all.slice(from - 1, from + 249).map((line) => (line.length > 2_000 ? `${line.slice(0, 2_000)}… (line cut)` : line)).filter((line) => (size += line.length + 1) <= 14_000);
  const last = from - 1 + shown.length;
  return `${path}, lines ${from} to ${last} of ${all.length}:\n${shown.join("\n")}`;
}
