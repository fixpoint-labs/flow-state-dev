/**
 * The files of a brainstorm. Each is the content of one resource in `uxStudioFiles` (`store.ts`), so it is
 * kept, read and deleted where the brainstorm itself is, on whatever storage the app has:
 *
 *   <brainstorm>/<screen>/   screen.webp, screen.png, and page.html, styles.css, assets/ when its page was copied
 *   <brainstorm>/<set key>/  the coding agent's pages, a picture of each, and <idea>.works.html for one that can be tried
 *
 * A coding agent can open only real files, so a task gets a copy of what it needs in a folder of its own
 * ({@link handOut}). Nothing is read back from there.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import type { BlockContext } from "@flow-state-dev/core/types";
import { type Idea, MOST, readTold, Refused, type Round, type Screen } from "../ui/rules";
import { type Picture, photographIdea, photographWorking, readInside, TYPES } from "./chrome";
import type { Copied } from "./copy-page";
import { inOne } from "./in-one";
import { filesOf, type Held } from "./store";

type Body = string | Uint8Array;

/** Keep `files` under `folder`, by name. */
async function put(ctx: BlockContext, folder: string, files: Readonly<Record<string, Body>>): Promise<void> {
  for (const [name, body] of Object.entries(files)) {
    const entry = await filesOf(ctx).getOrCreate(`${folder}/${name}`);
    await entry.writeFile({ bytes: typeof body === "string" ? Buffer.from(body) : body, mediaType: TYPES[extname(name).toLowerCase()] ?? "application/octet-stream", filename: name.slice(name.lastIndexOf("/") + 1) });
  }
}
/** What is kept under `folder`, by its name there. */
async function kept(ctx: BlockContext, folder: string): Promise<Map<string, Held>> {
  const files = new Map<string, Held>();
  for (const entry of await filesOf(ctx).list(`${folder}/`)) files.set(entry.path.slice(entry.path.indexOf(`/${folder}/`) + folder.length + 2), entry);
  return files;
}
const bytesOf = async (file: Held | undefined): Promise<Buffer | undefined> => (file === undefined ? undefined : Buffer.from((await file.readFile()).bytes));

/** Delete what is kept under `folder`. */
export async function drop(ctx: BlockContext, folder: string): Promise<void> {
  for (const name of (await kept(ctx, folder)).keys()) await filesOf(ctx).delete(`${folder}/${name}`);
}
/** Delete all the files of a brainstorm, and what its tasks were handed. */
export async function forget(ctx: BlockContext, brainstorm: string): Promise<void> {
  await drop(ctx, brainstorm);
  await rm(handedTo(ctx, brainstorm), { recursive: true, force: true });
}

/** Keep a picture of the app, with the copy of its page. */
export async function keepScreen(ctx: BlockContext, folder: string, picture: Picture, copy: Copied): Promise<void> {
  await put(ctx, folder, { "screen.webp": picture.sharp, "screen.png": picture.plain });
  if (copy.html === "") return;
  await put(ctx, folder, { "page.html": copy.html, "styles.css": copy.css, ...Object.fromEntries(copy.assets.map(({ name, base64 }) => [name, Buffer.from(base64, "base64")])) });
}
/** What kind of image `bytes` are, by how they start: a name or a type can say anything. */
function imageKind(bytes: Uint8Array): "png" | "jpg" | "webp" | undefined {
  const starts = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
  return starts.startsWith("\x89PNG") ? "png" : starts.startsWith("\xff\xd8\xff") ? "jpg" : starts.startsWith("RIFF") && starts.endsWith("WEBP") ? "webp" : undefined;
}
/** Keep an image the user gave. Answers whether it is one. */
export async function keepImage(ctx: BlockContext, folder: string, bytes: Uint8Array): Promise<boolean> {
  const kind = imageKind(bytes);
  if (kind === undefined || bytes.length > MOST.fileBytes) return false;
  await put(ctx, folder, { [`screen.${kind}`]: bytes });
  return true;
}
/** The picture `name`, the sharpest that `read` has, as a data address. */
export async function sharpest(name: string, read: (file: string) => Promise<Buffer | undefined>): Promise<string | null> {
  for (const kind of ["webp", "png", "jpg"]) {
    const bytes = await read(`${name}.${kind}`);
    if (bytes !== undefined) return `data:${TYPES[`.${kind}`]};base64,${bytes.toString("base64")}`;
  }
  return null;
}
export const pictureIn = (ctx: BlockContext, folder: string, name: string): Promise<string | null> =>
  sharpest(name, async (file) => bytesOf(await filesOf(ctx).getOptional(`${folder}/${file}`)));

/** Where a brainstorm's tasks find what they were handed. The folder's name is made from whose it is. */
function handedTo(ctx: BlockContext, brainstorm: string, task = ""): string {
  const who = ctx.user.identity;
  const user = createHash("sha256").update(JSON.stringify([who.orgId ?? "", who.userId])).digest("hex").slice(0, 20);
  return resolve(ctx.dataRoot ?? flowStateDataPath(process.cwd(), "app"), "ux-studio", user, brainstorm, task);
}
/**
 * Lay a copy of `folders` where a coding agent can open it, each under its own name, with the brief that
 * `write` makes of it. Answers the task's folder. A screen with no picture is refused. Of the sets in
 * `seen` only the pictures go along, those there are.
 */
export async function handOut(ctx: BlockContext, brainstorm: string, task: string, folders: { screens: readonly string[]; sets: readonly string[]; seen?: readonly string[] }, write: (folder: string) => string | Promise<string>): Promise<string> {
  const at = handedTo(ctx, brainstorm, task);
  const whole = new Set([...folders.screens, ...folders.sets]);
  for (const folder of new Set([...whole, ...(folders.seen ?? [])])) {
    const files = await kept(ctx, `${brainstorm}/${folder}`);
    if (!whole.has(folder)) for (const name of [...files.keys()]) if (!/^[\w-]+\.png$/.test(name)) files.delete(name);
    // One made before 1.4.0, which kept its pictures elsewhere.
    if (files.size === 0 && whole.has(folder)) throw new Refused("This brainstorm's pictures were saved by an older UX Studio and didn't move to this one. Start a new brainstorm.");
    for (const [name, file] of files) {
      const to = join(at, folder, name);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, (await file.readFile()).bytes);
    }
  }
  await mkdir(at, { recursive: true });
  await writeFile(join(at, "brief.md"), await write(at));
  return at;
}
/** Take back what a task was handed: it has ended. */
export const takeBack = (ctx: BlockContext, brainstorm: string, task: string): Promise<void> => rm(handedTo(ctx, brainstorm, task), { recursive: true, force: true });

/** The path of screen `screen`'s picture for a coding agent to open: the plain one where there are two. */
export async function screenPath(folder: string, screen: string): Promise<string> {
  const names = await readdir(join(folder, screen)).catch(() => [] as string[]);
  return join(folder, screen, ["screen.png", "screen.jpg", "screen.webp"].find((name) => names.includes(name)) ?? "screen.png");
}

/** The page of a working idea as it runs, in one file. */
export const workingPage = async (ctx: BlockContext, folder: string, idea: string): Promise<string | null> =>
  (await bytesOf(await filesOf(ctx).getOptional(`${folder}/${idea}.works.html`)))?.toString("utf8") ?? null;

/** What a coding agent can open of idea `idea`: its picture and its page, whichever there are. */
export async function ideaPaths(folder: string, idea: string): Promise<{ picture: string | undefined; page: string | undefined }> {
  const names = await readdir(folder).catch(() => [] as string[]);
  const at = (name: string) => (names.includes(name) ? join(folder, name) : undefined);
  return { picture: at(`${idea}.png`), page: at(`${idea}.html`) };
}

/**
 * Where in its working folder a coding agent leaves its pages: Workstation's own folder for what a run hands the
 * server. Git ignores it, so a set drawn in a checkout is never taken for a change to the project.
 */
export const outFolder = (key: string): string => join(".flow-state", "data", "harness-manager", "ux-studio", key);
const TAKEN = /^[\w-]+\.(html|css|js|svg|png|jpg|jpeg|webp|woff2)$/;

/** Take in what a coding agent drew in the folder `checkout`: keep its pages, and photograph each. */
export async function takeIdeas(ctx: BlockContext, brainstorm: string, checkout: string, round: Round, screens: readonly Screen[]): Promise<Idea[]> {
  const out = join(checkout, outFolder(round.key));
  const set = `${brainstorm}/${round.key}`;
  const drawn = new Map<string, Buffer>();
  const names = (await readdir(out).catch(() => [] as string[])).filter((name) => TAKEN.test(name)).slice(0, 60);
  for (const name of names) {
    const bytes = await readInside(out, name);
    if (bytes !== undefined) drawn.set(name, bytes);
  }
  await put(ctx, set, Object.fromEntries(drawn));
  const told = readTold((await readInside(out, "ideas.json"))?.toString("utf8") ?? "", round.screens);
  const ideas: Idea[] = [];
  for (const [at, one] of told.entries()) {
    const id = `i${round.n}-${at + 1}`;
    const screen = screens.find((each) => each.id === one.screen);
    if (screen === undefined) continue;
    // Under the idea's own name too, for a later set that goes on from it.
    const page = drawn.get(one.file);
    if (page !== undefined) await put(ctx, set, { [`${id}.html`]: page });
    const idea = { id, screen: screen.id, title: one.title, why: one.why, changes: one.changes, effort: one.effort, broke: null };
    try {
      // Its page asks for its own files, and for those of the page it was drawn from.
      const copied = await kept(ctx, `${brainstorm}/${screen.id}`);
      const read = async (path: string) => drawn.get(path) ?? bytesOf(copied.get(path));
      let picture: Picture & { broke?: string };
      if (round.works) {
        const page = await inOne(one.file, read);
        picture = await photographWorking(page, screen.size);
        await put(ctx, set, { [`${id}.works.html`]: page });
      } else picture = await photographIdea(read, one.file, screen.size);
      await put(ctx, set, { [`${id}.webp`]: picture.sharp, [`${id}.png`]: picture.plain });
      ideas.push({ ...idea, width: picture.width, height: picture.height, noPicture: null, broke: picture.broke ?? null });
    } catch (error) {
      ideas.push({ ...idea, width: screen.width, height: screen.height, noPicture: error instanceof Error ? error.message : "It couldn't be drawn." });
    }
  }
  return ideas;
}
