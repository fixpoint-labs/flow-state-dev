/**
 * The files Kit Builder's tools read and write (`kit-builder.ts`), as plain functions over an app
 * folder. Every write lands in one kit's folder, `kits/<name>/`, and nowhere else:
 *
 * - the kit's name is a kit name ({@link kitDir}), so it can't point outside `kits/`, and the
 *   built-in starter team, which isn't in `kits/`, is read-only;
 * - the path is relative, with `/` between names and no empty, `.` or `..` part;
 * - every part of it is a name a kit holds, the names {@link walkKit} and `pack` take: nothing
 *   hidden (so no `.env.local` or `.teammates/`), no `node_modules`, no build output;
 * - no folder on the way, the kit's own and `kits/` included, and not the file itself, is a link;
 * - a file is at most {@link MAX_KIT_FILE_BYTES}.
 *
 * So `teammates.json`, `.env.local`, the data folder and the package's own files are out of reach.
 * A change takes effect when the server restarts, as every change to the folder does.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { adminKits } from "../admin-ops.ts";
import { KIT_FILE, KITS_DIR, KitError, starterKit, STARTER_KIT, walkKit } from "./manifest.ts";
import { kitDir, NOT_PACKED } from "./share.ts";

/** The largest file Kit Builder writes or reads, in bytes. */
export const MAX_KIT_FILE_BYTES = 256 * 1024;

/** A kit, as Kit Builder lists it. */
export interface BuilderKit {
  readonly name: string;
  readonly description: string | null;
  readonly enabled: boolean;
  /** The starter team that ships with Teammates: read it, never change it. */
  readonly builtIn: boolean;
  /** Its files, by path in the kit; the starter team's are its `workforce/` folder. */
  readonly files: readonly string[];
  /** Why it can't run, when it can't. */
  readonly problem: string | null;
}

/** Every kit in the app folder at `appDir`, on or off, the starter team first. */
export function builderKits(appDir: string): BuilderKit[] {
  return adminKits(appDir).map((kit) => {
    let files: string[] = [];
    try {
      files = kitFiles(appDir, kit.name);
    } catch (error) {
      if (!(error instanceof KitError)) throw error;
    }
    return { name: kit.name, description: kit.manifest?.description ?? null, enabled: kit.enabled, builtIn: kit.builtIn, files, problem: kit.problem };
  });
}

/** Kit `name`'s files, by path in the kit. @throws KitError as {@link writeKitFile} does for the kit. */
export function kitFiles(appDir: string, name: string): string[] {
  if (name === STARTER_KIT) return walkKit(starterKit().workforceDir!).map((rel) => `workforce/${rel}`);
  return walkKit(openKit(appDir, name), NOT_PACKED);
}

/**
 * The text of `path` in kit `name`: a kit in `kits/`, or the starter team's `workforce/` folder.
 * @throws KitError on a path or kit {@link writeKitFile} refuses, a file that isn't there, or one too large.
 */
export function readKitFile(appDir: string, name: string, path: string): { path: string; content: string } {
  const segments = kitPath(path);
  let file: string;
  if (name === STARTER_KIT) {
    if (segments[0] !== "workforce") throw new KitError([`The starter team's files are its workforce/ folder; "${path}" isn't one of them.`]);
    file = join(starterKit().workforceDir!, ...segments.slice(1));
  } else {
    file = join(openKit(appDir, name), ...segments);
    refuseLinks(appDir, name, segments);
  }
  const shown = shownPath(name, path);
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new KitError([`${shown} isn't a file.`]);
  const bytes = lstatSync(file).size;
  if (bytes > MAX_KIT_FILE_BYTES) throw new KitError([`${shown} is ${bytes} bytes; Kit Builder reads files of at most ${MAX_KIT_FILE_BYTES} bytes.`]);
  return { path: shown, content: readFileSync(file, "utf8") };
}

/**
 * Write `content` to `path` in kit `name` in `kits/`, making the folders on the way.
 * @throws KitError, writing nothing, on a name that isn't a kit's, the starter team, a kit that
 *   isn't there, a path outside the kit or that a kit doesn't hold, a link, or a file too large.
 */
export async function writeKitFile(appDir: string, name: string, path: string, content: string): Promise<{ path: string; bytes: number; created: boolean }> {
  const file = changeable(appDir, name, path);
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_KIT_FILE_BYTES) throw new KitError([`${shownPath(name, path)} would be ${bytes} bytes; a kit file is at most ${MAX_KIT_FILE_BYTES} bytes here.`]);
  const created = !existsSync(file);
  mkdirSync(join(file, ".."), { recursive: true });
  await atomicWriteFile(file, content);
  return { path: shownPath(name, path), bytes, created };
}

/**
 * Delete `path` in kit `name` in `kits/`. A kit keeps its `kit.json`.
 * @throws KitError as {@link writeKitFile} does, or when the file isn't there.
 */
export function deleteKitFile(appDir: string, name: string, path: string): void {
  const file = changeable(appDir, name, path);
  if (path === KIT_FILE) throw new KitError([`A kit keeps its ${KIT_FILE}: without it, kits/${name} isn't a kit. Change it instead.`]);
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new KitError([`${shownPath(name, path)} isn't a file.`]);
  rmSync(file);
}

/** The file at `path` in kit `name`, which may be written. @throws KitError on every refusal {@link writeKitFile} names. */
function changeable(appDir: string, name: string, path: string): string {
  if (name === STARTER_KIT) {
    throw new KitError([`"${STARTER_KIT}" is the built-in team: Kit Builder reads it as an example and never changes it. Make a kit of your own and change that.`]);
  }
  const segments = kitPath(path);
  const dir = openKit(appDir, name);
  refuseLinks(appDir, name, segments);
  return join(dir, ...segments);
}

/** Kit `name`'s folder in `kits/`, checked to be a kit and no link. */
function openKit(appDir: string, name: string): string {
  const dir = kitDir(appDir, name);
  for (const at of [join(appDir, KITS_DIR), dir]) {
    if (existsSync(at) && lstatSync(at).isSymbolicLink()) throw linked(at === dir ? `kits/${name}` : KITS_DIR);
  }
  if (!existsSync(join(dir, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in kits/. Make it first.`]);
  return dir;
}

/** Refuse when a folder on the way to `segments` in kit `name`, or the file itself, is a link. */
function refuseLinks(appDir: string, name: string, segments: readonly string[]): void {
  const dir = kitDir(appDir, name);
  for (let i = 1; i <= segments.length; i += 1) {
    const at = join(dir, ...segments.slice(0, i));
    if (!existsSync(at) && !isLink(at)) return;
    if (isLink(at)) throw linked(shownPath(name, segments.slice(0, i).join("/")));
  }
}

const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

const linked = (shown: string) => new KitError([`${shown} is a link. Kit Builder never follows one: a kit's files are its own.`]);

const shownPath = (name: string, path: string) => (name === STARTER_KIT ? `starter/${path}` : `kits/${name}/${path}`);

/** `path`'s parts, when it is a path in a kit to a file a kit holds. @throws KitError naming why it isn't. */
function kitPath(path: string): string[] {
  const segments = path.split("/");
  if (path === "" || isAbsolute(path) || /^[a-zA-Z]:/.test(path) || path.includes("\\") || path.includes("\0") || segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new KitError([`"${path}" isn't a path in the kit: use "/" between names, with no leading "/" and no empty, "." or ".." part, such as workforce/blocks/greet.ts.`]);
  }
  const held = segments.find((s) => s.startsWith(".") || s === "node_modules" || NOT_PACKED.has(s));
  if (held !== undefined) {
    throw new KitError([`"${path}": a kit doesn't hold ${held.startsWith(".") ? "hidden files or folders" : `a ${held} folder`}, so Teammates wouldn't read it and Export would leave it out.`]);
  }
  return segments;
}
