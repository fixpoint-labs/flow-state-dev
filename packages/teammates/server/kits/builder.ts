/**
 * The files Kit Builder's tools read and write (`kit-builder.ts`), as plain functions over an app
 * folder. Every file is read, written, listed and deleted through a host place
 * (`createHostPlace` from `@flow-state-dev/workspace`) opened at one kit's folder, `kits/<name>/`,
 * which refuses a path that leaves it, by `..` or through a link. Over that, the kit's own rules:
 *
 * - the kit's name is a kit name ({@link kitDir}), the kit has its `kit.json`, and neither `kits/`
 *   nor the kit's folder is a link (a place opens the folder a link points at), a kit made new too;
 * - the built-in starter team, which isn't in `kits/`, is read-only;
 * - a path is written the way a kit lists it, with `/` and from inside the kit;
 * - every name in it is one a kit holds, the names `walkKit` (`manifest.ts`) and `pack` take: nothing hidden
 *   (so no `.env.local` or `.teammates/`), no `node_modules`, no build output;
 * - a file is at most {@link MAX_KIT_FILE_BYTES}, and a kit keeps its `kit.json`.
 *
 * So `teammates.json`, `.env.local`, the data folder and the package's own files are out of reach.
 * A change takes effect when the server restarts, as every change to the folder does.
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { errorText } from "@flow-state-dev/core/helpers";
import { createHostPlace, type HostPlace } from "@flow-state-dev/workspace";
import { adminKits } from "../admin-ops.ts";
import { KIT_FILE, KITS_DIR, KitError, starterKit, STARTER_KIT } from "./manifest.ts";
import { createKit, kitDir, NOT_PACKED } from "./share.ts";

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
export async function builderKits(appDir: string): Promise<BuilderKit[]> {
  return Promise.all(
    adminKits(appDir).map(async (kit) => {
      let files: string[] = [];
      try {
        files = await kitFiles(appDir, kit.name);
      } catch (error) {
        if (!(error instanceof KitError)) throw error;
      }
      return { name: kit.name, description: kit.manifest?.description ?? null, enabled: kit.enabled, builtIn: kit.builtIn, files, problem: kit.problem };
    }),
  );
}

/** Kit `name`'s files, by path in the kit; a link is never listed. @throws KitError as {@link writeKitFile} does for the kit. */
export async function kitFiles(appDir: string, name: string): Promise<string[]> {
  const { place, prefix } = kitPlace(appDir, name);
  // A place lists under a folder, so the kit's own top-level files are read beside it.
  const top = readdirSync(place.root, { withFileTypes: true }).filter((entry) => holds(entry.name));
  const files = [...top.filter((entry) => entry.isFile()).map((entry) => entry.name), ...(await place.list(top.filter((entry) => entry.isDirectory()).map((entry) => entry.name)))];
  return files.filter((path) => path.split("/").every(holds)).map((path) => prefix + path).sort();
}

/**
 * The text of `path` in kit `name`: a kit in `kits/`, or the starter team's `workforce/` folder.
 * @throws KitError on a path or kit {@link writeKitFile} refuses, a file that isn't there, or one too large.
 */
export async function readKitFile(appDir: string, name: string, path: string): Promise<{ path: string; content: string }> {
  kitPath(path);
  const { place, prefix } = kitPlace(appDir, name);
  if (!path.startsWith(prefix)) throw new KitError([`The starter team's files are its ${prefix} folder; "${path}" isn't one of them.`]);
  const shown = shownPath(name, path);
  const content = await placed(shown, () => place.read(path.slice(prefix.length)));
  if (content === null) throw new KitError([`${shown} isn't a file.`]);
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_KIT_FILE_BYTES) throw new KitError([`${shown} is ${bytes} bytes; Kit Builder reads files of at most ${MAX_KIT_FILE_BYTES} bytes.`]);
  return { path: shown, content };
}

/**
 * Write `content` to `path` in kit `name` in `kits/`, making the folders on the way.
 * @throws KitError, writing nothing, on a name that isn't a kit's, the starter team, a kit that
 *   isn't there, a path outside the kit or that a kit doesn't hold, a link, or a file too large.
 */
export async function writeKitFile(appDir: string, name: string, path: string, content: string): Promise<{ path: string; bytes: number; created: boolean }> {
  const place = changeable(appDir, name, path);
  const shown = shownPath(name, path);
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_KIT_FILE_BYTES) throw new KitError([`${shown} would be ${bytes} bytes; a kit file is at most ${MAX_KIT_FILE_BYTES} bytes here.`]);
  const created = (await placed(shown, () => place.read(path))) === null;
  await placed(shown, () => place.write(path, content));
  return { path: shown, bytes, created };
}

/**
 * Delete `path` in kit `name` in `kits/`. A kit keeps its `kit.json`.
 * @throws KitError as {@link writeKitFile} does, or when the file isn't there.
 */
export async function deleteKitFile(appDir: string, name: string, path: string): Promise<void> {
  const place = changeable(appDir, name, path);
  // A Mac's disk reads Kit.json as kit.json: every spelling of it is the manifest.
  if (posix.normalize(path).toLowerCase() === KIT_FILE) throw new KitError([`A kit keeps its ${KIT_FILE}: without it, kits/${name} isn't a kit. Change it instead.`]);
  const shown = shownPath(name, path);
  if (!(await placed(shown, () => place.remove(path)))) throw new KitError([`${shown} isn't a file.`]);
}

/**
 * Make kit `name` in `kits/`, as the Kits screen makes one, once `kits/` is no link: a kit made
 * through one would be written where it points.
 * @throws KitError as `createKit` does, or naming the link.
 */
export async function createBuilderKit(appDir: string, name: string, options: { description?: string } = {}): Promise<string> {
  refuseLinks(appDir, name);
  return createKit(appDir, name, options);
}

/** The place for kit `name`, which may be changed, once `path` is one a kit holds. @throws KitError on every refusal {@link writeKitFile} names. */
function changeable(appDir: string, name: string, path: string): HostPlace {
  if (name === STARTER_KIT) {
    throw new KitError([`"${STARTER_KIT}" is the built-in team: Kit Builder reads it as an example and never changes it. Make a kit of your own and change that.`]);
  }
  kitPath(path);
  return kitPlace(appDir, name).place;
}

/**
 * A place at kit `name`'s folder, and the prefix of the kit's paths in it: the starter team's
 * `workforce/` folder, or a kit in `kits/` checked to be a kit and no link.
 */
function kitPlace(appDir: string, name: string): { place: HostPlace; prefix: string } {
  if (name === STARTER_KIT) return { place: createHostPlace(starterKit().workforceDir!), prefix: "workforce/" };
  const dir = refuseLinks(appDir, name);
  // Checked before the place opens: opening one makes its folder.
  if (!existsSync(join(dir, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in kits/. Make it first.`]);
  return { place: createHostPlace(dir), prefix: "" };
}

/** Kit `name`'s folder, once neither `kits/` nor it is a link. @throws KitError naming the link, or a name that isn't a kit's. */
function refuseLinks(appDir: string, name: string): string {
  const dir = kitDir(appDir, name);
  for (const [at, shown] of [[join(appDir, KITS_DIR), KITS_DIR], [dir, `${KITS_DIR}/${name}`]] as const) {
    if (existsSync(at) && lstatSync(at).isSymbolicLink()) throw new KitError([`${shown} is a link. Kit Builder never follows one: a kit's files are its own.`]);
  }
  return dir;
}

/** What `run` does with the place, a refusal of the path named as `shown`'s. */
async function placed<T>(shown: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new KitError([`${shown}: ${errorText(error)}`]);
  }
}

const shownPath = (name: string, path: string) => (name === STARTER_KIT ? `starter/${path}` : `kits/${name}/${path}`);

/** Whether `segment` is a name a kit holds; `.` and `..` are left to the place. */
const holds = (segment: string) => segment === "." || segment === ".." || !(segment.startsWith(".") || segment === "node_modules" || NOT_PACKED.has(segment));

/** Check `path` is written as a path in a kit, to a file a kit holds. @throws KitError naming why it isn't. */
function kitPath(path: string): void {
  // A place reads "/x" as "x" and "a\\b" as "a/b", past the names below: refused, so the path checked is the one written.
  if (isAbsolute(path) || /^[a-zA-Z]:/.test(path) || path.includes("\\")) {
    throw new KitError([`"${path}" isn't a path in the kit: use "/" between names, from inside the kit, such as workforce/blocks/greet.ts.`]);
  }
  const held = path.split("/").find((segment) => !holds(segment));
  if (held !== undefined) {
    throw new KitError([`"${path}": a kit doesn't hold ${held.startsWith(".") ? "hidden files or folders" : `a ${held} folder`}, so Teammates wouldn't read it and Export would leave it out.`]);
  }
}
