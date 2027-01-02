/**
 * The project's files, read only: what a proof is checked against and what Spec Checker looks through.
 * Both read the folder as it is now, so they never disagree about what a file says. In a git
 * repository the project is what git would commit: its tracked files, and new ones it doesn't ignore.
 */
import { execFile } from "node:child_process";
import { constants, type Dirent, existsSync } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { type Check, type Seen, Refused, says, type Spec, times } from "../ui/rules";
import { withoutComments } from "./comments";

const MOST_BYTES = 1_000_000;
/** Never the project's own: git's and the app's data, and what a package manager put there. */
const APART = /^(?:\.git|\.flow-state|node_modules)$/;
/** Where git can't say what is the project's own: folders that usually hold built files. */
const BUILT = /^(?:dist|build|coverage|\.next|\.turbo|\.venv|__pycache__)$/;
/** Names that suggest a secret. Refused even where git tracks the file. */
const SECRET = /^\.env(?!.*\.(?:example|sample|template)$)|\.(?:env|pem|key|p12|pfx|keystore|jks)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.(?:npmrc|yarnrc(?:\.yml)?|netrc|pypirc|htpasswd|pgpass|git-credentials|vault-token|dockercfg|ssh|aws|azure|gnupg|docker|kube)$|^kubeconfig|^auth\.json$|^service[-_]?account.*\.json$|^(?:.*[-_.])?(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt))?$|^client_secret|(?:[-_]|api|private|gcp|account|admin|service)key\.json$|\.(?:tfvars|tfstate)(?:\.|$)|^\.?my\.cnf$/i;
/** A file that isn't there, told apart from one that can't be read. */
class Missing extends Refused {}

/** The project: the folder Workstation is open on, or the repository that holds it. Never a whole home folder kept as a repository. */
export function projectFolder(ctx: { readonly dataRoot?: string }): string {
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
  if (parts.some((part) => APART.test(part))) throw new Refused(`${path} can't be used: it isn't one of the project's own files.`);
  if (parts.some((part) => SECRET.test(part))) throw new Refused(`${path} can't be used: by its name, it may hold a secret.`);
  const [inside, real] = await Promise.all([realpath(root), realpath(join(root, ...parts)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new Missing(`There is no ${path} in the project.`);
    throw new Refused(`${path} can't be read.`);
  })]);
  if (!real.startsWith(inside.endsWith(sep) ? inside : `${inside}${sep}`)) throw new Refused(`${path} leads out of the project.`);
  if (real.slice(inside.length).split(sep).some((part) => APART.test(part) || SECRET.test(part))) throw new Refused(`${path} can't be used: it leads to a file that isn't the project's own, or may hold a secret.`);
  return real;
}

/** What git says in the repository at `root`, or undefined when it can't. */
function git(root: string, ...args: string[]): Promise<string | undefined> {
  // The project's settings can't have git start a program, and a hook's environment can't send it elsewhere.
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env;
  return new Promise((done) => {
    execFile("git", ["-C", root, "--work-tree=.", "-c", "core.fsmonitor=false", "--literal-pathspecs", ...args], { env: { ...env, GIT_OPTIONAL_LOCKS: "0" }, maxBuffer: 64_000_000, timeout: 8_000 }, (error, out) =>
      done(error === null ? out : error.code === 1 && out === "" ? "" : undefined),
    );
  });
}
const shallowFirst = (paths: string[]) => {
  const depth = new Map(paths.map((path) => [path, path.split("/").length]));
  return paths.sort((a, b) => depth.get(a)! - depth.get(b)! || (a < b ? -1 : 1));
};
const pathsIn = (out: string) => shallowFirst([...new Set(out.split("\0"))].filter((path) => path !== "" && !path.endsWith("/") && !path.split("/").some((part) => APART.test(part) || SECRET.test(part))));
/** The files git counts as the project's under `folder`, or undefined where there is no repository. Refused when git can't say, since a file it ignores may be private. */
async function tracked(root: string, folder: string): Promise<string[] | undefined> {
  if (!existsSync(join(root, ".git"))) return undefined;
  const out = await git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", folder === "" ? "." : folder);
  if (out === undefined) throw new Refused("Git can't say which files belong to this project, so none are read. Run `git status` in the project's folder to see why.");
  return pathsIn(out);
}
/** `path`'s real place, when it is one of the project's own files: what may be read out, or be proof. Through a link, or in another case, the file's own name counts. */
async function ownPlace(root: string, path: string): Promise<string> {
  const place = await placeOf(root, path);
  const real = place.slice((await realpath(root)).length).split(sep).filter(Boolean).join("/");
  const names = await tracked(root, real);
  if (names?.length === 0) throw new Refused(`${path} can't be used: to git it isn't part of this project. It is ignored, or belongs to another repository inside this one.`);
  if (names === undefined && real.split("/").some((part) => BUILT.test(part))) throw new Refused(`${path} can't be used: it is in a folder that usually holds built files.`);
  return place;
}

const squeezed = (text: string) => text.replace(/\s+/g, " ");
const read = new Map<string, { stamp: string; text: string; flat: string; code: string }>();

/** A text file's words, kept until the file changes. */
async function textOf(place: string, path: string): Promise<{ text: string; flat: string; /** Without its comments. */ code: string; changed: number }> {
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
      kept = { stamp, text, flat: squeezed(text), code: squeezed(withoutComments(place, text)) };
      read.delete(place);
      read.set(place, kept);
      if (read.size > 200) read.delete(read.keys().next().value!);
    }
    return { text: kept.text, flat: kept.flat, code: kept.code, changed: info.mtimeMs };
  } finally {
    await file.close();
  }
}

/**
 * Refuse a check whose file doesn't hold its text. Spacing and line breaks make no difference. A proof's text must also
 * be code and not a comment, and be there once: of two alike, the one that counts could change unseen.
 */
export async function mustSay(root: string, path: string, quote: string, proof: boolean): Promise<void> {
  const wanted = squeezed(quote).trim();
  if (wanted === "") throw new Refused("Give the text in the file that shows it.");
  const { flat, code } = await textOf(await ownPlace(root, path.trim()), path);
  if (!says(flat, wanted)) throw new Refused(`${path} doesn't say that. Copy the text exactly as it is in the file, with whole words and numbers.`);
  if (!proof) return;
  const count = times(code, wanted);
  if (count === 0) throw new Refused(`In ${path} that text is a comment, or has one in it. A comment proves nothing. Give the code alone.`);
  if (count > 1) throw new Refused(`${path} says that ${count} times, so the one that counts could change unseen. Give more of the text around it, such as the line before.`);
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
      const { flat, code, changed } = await textOf(await placeOf(root, check.path), check.path);
      return says(check.says === "yes" ? code : flat, squeezed(check.quote).trim()) ? { holds: true, changed } : { holds: false, missing: "text", changed };
    } catch (error) {
      return error instanceof Missing ? { holds: false, missing: "file" } : { holds: true, unread: true };
    }
  };
  return { checks: Object.fromEntries(await Promise.all(checks.map(async (check) => [check.id, await one(check)] as const))) };
}

/** The files under `folder` where git can't say, shallowest first. */
async function walk(root: string, folder: string, most: number): Promise<{ paths: string[]; more: boolean }> {
  const paths: string[] = [];
  let folders = [folder];
  while (folders.length > 0) {
    const next: string[] = [];
    for (const folder of folders) {
      const found = await readdir(join(root, folder), { withFileTypes: true }).catch((): Dirent[] => []);
      for (const entry of found.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (APART.test(entry.name) || BUILT.test(entry.name) || SECRET.test(entry.name)) continue;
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

/** A folder as it was given: "" for the whole project. Refused when it isn't in the project. */
async function folderIn(root: string, under: string): Promise<string> {
  const folder = under.trim().replace(/^\.?\/+|\/+$/g, "").replace(/^\.$/, "");
  if (folder !== "") await placeOf(root, folder);
  return folder;
}

/** The paths of up to 400 files under `under`, shallowest first, one on each line. */
export async function listFiles(root: string, under: string): Promise<string> {
  const folder = await folderIn(root, under);
  const all = await tracked(root, folder);
  if (all !== undefined) {
    // Git still counts a file that was deleted and not committed.
    const gone = new Set((await git(root, "ls-files", "-z", "--deleted"))?.split("\0"));
    if (gone.size > 1) all.splice(0, all.length, ...all.filter((path) => !gone.has(path)));
  }
  const { paths, more } = all === undefined ? await walk(root, folder, 400) : { paths: all.slice(0, 400), more: all.length > 400 };
  return paths.length === 0 ? "No files there." : `${paths.join("\n")}${more ? `\nThere are ${all === undefined ? "more" : `${all.length - 400} more, deeper down`}. List one folder at a time.` : ""}`;
}

const MOST_LOOKED = 4_000;
/** The files worth reading for `wanted`. Git finds them quickly in the whole project; without it, the first {@link MOST_LOOKED}. */
async function candidates(root: string, wanted: string, folder: string): Promise<{ paths: string[]; more: boolean; /** Other repositories inside this one, which git doesn't look in. */ inside: string[] }> {
  if ((await tracked(root, folder)) === undefined) return { ...(await walk(root, folder, MOST_LOOKED)), inside: [] };
  // Git looks at one line at a time and folds the case of plain letters only, so it is given one plain word.
  const word = (wanted.match(/[\x21-\x7e]+/g) ?? []).sort((a, b) => b.length - a.length)[0];
  const out = word === undefined ? undefined : await git(root, "grep", "-l", "-z", "-F", "-i", "--no-textconv", "--untracked", "-e", word, "--", folder === "" ? "." : folder);
  const at = folder === "" ? "." : folder;
  const [staged, others] = await Promise.all([git(root, "ls-files", "-z", "--stage", "--", at), git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", at)]);
  const inside = [...(staged ?? "").split("\0").flatMap((one) => (one.startsWith("160000 ") ? [one.slice(one.indexOf("\t") + 1)] : [])), ...(others ?? "").split("\0").filter((path) => path.endsWith("/"))];
  return { paths: out === undefined ? (await tracked(root, folder)) ?? [] : pathsIn(out), more: false, inside };
}

/** Up to 40 lines that say `text`, whatever its case and spacing, as `path:line: words`. Says so whenever it didn't look at everything. */
export async function searchFiles(root: string, text: string, under: string): Promise<string> {
  const wanted = squeezed(text).trim().toLowerCase();
  if (wanted === "") throw new Refused("Say what text to look for.");
  const { paths, more, inside } = await candidates(root, wanted, await folderIn(root, under));
  const top = await realpath(root);
  const found: string[] = [];
  const unread: string[] = [];
  const partly = () => [
    ...(more ? [`Only the first ${MOST_LOOKED} files were searched. Search one folder at a time before you say that something is missing.`] : []),
    ...(inside.length === 0 ? [] : [`Not searched, as other repositories inside this one: ${inside.slice(0, 5).join(", ")}${inside.length > 5 ? ` and ${inside.length - 5} more` : ""}.`]),
    ...(unread.length === 0 ? [] : [`Not read, as too large, not text or not the project's own: ${unread.slice(0, 5).join(", ")}${unread.length > 5 ? ` and ${unread.length - 5} more` : ""}.`]),
  ];
  for (const [at, path] of paths.entries()) {
    // Git gave these names, but one that is a link, or in a folder that is, leads to another file: that one must be the project's too.
    const file = await placeOf(root, path).then(async (place) => textOf(place === join(top, path) ? place : await ownPlace(root, path), path)).catch((error: unknown) => {
      if (error instanceof Refused && !(error instanceof Missing)) unread.push(path);
      return undefined;
    });
    if (file === undefined || !file.flat.toLowerCase().includes(wanted)) continue;
    const before = found.length;
    file.text.split("\n").forEach((line, row) => {
      if (squeezed(line).toLowerCase().includes(wanted) && found.length < 40) found.push(`${path}:${row + 1}: ${line.trim().slice(0, 200)}`);
    });
    if (found.length === before) found.push(`${path}: says that over several lines.`);
    if (found.length >= 40) return [...found, `These are the first 40. ${paths.length - at - 1} more files may say it. Search one folder, or for longer text.`, ...partly()].join("\n");
  }
  return [...(found.length === 0 ? ["Nothing says that."] : found), ...partly()].join("\n");
}

/** Up to 250 lines of the file at `path` from line `from`, and at most 14,000 characters. A line over 2,000 characters is cut. */
export async function readLines(root: string, path: string, from: number): Promise<string> {
  const { text } = await textOf(await ownPlace(root, path), path);
  const all = text.split("\n");
  let size = 0;
  const shown = all.slice(from - 1, from + 249).map((line) => (line.length > 2_000 ? `${line.slice(0, 2_000)}… (line cut)` : line)).filter((line) => (size += line.length + 1) <= 14_000);
  const last = from - 1 + shown.length;
  return `${path}, lines ${from} to ${last} of ${all.length}:\n${shown.join("\n")}`;
}
