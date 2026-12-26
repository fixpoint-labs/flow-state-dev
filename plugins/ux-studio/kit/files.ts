/**
 * The files of a brainstorm, under Teammates' data folder:
 *
 *   ux-studio/<user>/<brainstorm>/<screen>/   screen.webp, screen.png, and page.html, styles.css, assets/ when its page was copied
 *   ux-studio/<user>/<brainstorm>/<set key>/  brief.md for the coding agent, then its pages and a picture of each
 *   ux-studio/<user>/<brainstorm>/<build>/    brief.md for the coding agent that builds
 *
 * Every name in a path is an id the server made or checked (`schema.ts`), never words.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import type { BlockContext } from "@flow-state-dev/core/types";
import { drawGoal, type Idea, MOST, readTold, type Round, type Screen } from "../ui/rules";
import { type Picture, photographIdea, readInside } from "./chrome";
import type { Copied } from "./copy-page";

/** One brainstorm's folder. A user's are theirs alone: the folder's name is made from who they are. */
export function folderOf(ctx: BlockContext, brainstorm: string): string {
  const who = ctx.user.identity;
  const user = createHash("sha256").update(JSON.stringify([who.orgId ?? "", who.userId])).digest("hex").slice(0, 20);
  return resolve(ctx.dataRoot ?? flowStateDataPath(process.cwd(), "app"), "ux-studio", user, brainstorm);
}
export const forget = (ctx: BlockContext, brainstorm: string): Promise<void> => rm(folderOf(ctx, brainstorm), { recursive: true, force: true });

async function put(folder: string, files: Readonly<Record<string, string | Uint8Array>>): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (const [name, body] of Object.entries(files)) await writeFile(join(folder, name), body);
}

/** Keep a picture of the app, with the copy of its page. */
export async function keepScreen(folder: string, screen: string, picture: Picture, copy: Copied): Promise<void> {
  const at = join(folder, screen);
  await put(at, { "screen.webp": picture.sharp, "screen.png": picture.plain });
  if (copy.html === "") return;
  await put(at, { "page.html": copy.html, "styles.css": copy.css });
  await put(join(at, "assets"), Object.fromEntries(copy.assets.map(({ name, base64 }) => [name.slice("assets/".length), Buffer.from(base64, "base64")])));
}
/** What kind of image `bytes` are, by how they start: a name or a type can say anything. */
function imageKind(bytes: Uint8Array): "png" | "jpg" | "webp" | undefined {
  const starts = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
  return starts.startsWith("\x89PNG") ? "png" : starts.startsWith("\xff\xd8\xff") ? "jpg" : starts.startsWith("RIFF") && starts.endsWith("WEBP") ? "webp" : undefined;
}
/** Keep an image the user gave. Answers whether it is one. */
export async function keepImage(folder: string, screen: string, bytes: Uint8Array): Promise<boolean> {
  const kind = imageKind(bytes);
  if (kind === undefined || bytes.length > MOST.fileBytes) return false;
  await put(join(folder, screen), { [`screen.${kind}`]: bytes });
  return true;
}
const MIME = { webp: "image/webp", png: "image/png", jpg: "image/jpeg" } as const;
/** The picture `name` of `folder` as a data address, the sharpest kept. */
export async function pictureIn(folder: string, name: string): Promise<string | null> {
  for (const kind of ["webp", "png", "jpg"] as const) {
    const bytes = await readFile(join(folder, `${name}.${kind}`)).catch(() => undefined);
    if (bytes !== undefined) return `data:${MIME[kind]};base64,${bytes.toString("base64")}`;
  }
  return null;
}
/** The path of screen `screen`'s picture for a coding agent to open: the plain one where there are two. */
export async function screenPath(folder: string, screen: string): Promise<string> {
  const names = await readdir(join(folder, screen)).catch(() => [] as string[]);
  return join(folder, screen, ["screen.png", "screen.jpg", "screen.webp"].find((name) => names.includes(name)) ?? "screen.png");
}

/** What a coding agent can open of idea `idea`: its picture and its page, whichever there are. */
export async function ideaPaths(folder: string, idea: string): Promise<{ picture: string | undefined; page: string | undefined }> {
  const names = await readdir(folder).catch(() => [] as string[]);
  const at = (name: string) => (names.includes(name) ? join(folder, name) : undefined);
  return { picture: at(`${idea}.png`), page: at(`${idea}.html`) };
}

export async function keepBrief(folder: string, name: string, text: string): Promise<string> {
  await put(join(folder, name), { "brief.md": text });
  return join(folder, name);
}
export const goalOf = (folder: string, round: Pick<Round, "key">): string => drawGoal(join(folder, round.key), round.key);

/**
 * Where in its checkout a coding agent leaves its pages: Teammates' own folder for what a run hands the
 * server, which git ignores there, so a set of ideas is never taken for a change to the project.
 */
export const outFolder = (key: string): string => join(".flow-state", "data", "harness-manager", "ux-studio", key);
const TAKEN = /^[\w-]+\.(html|css|svg|png|jpg|jpeg|webp|woff2)$/;

/** Take in what a coding agent drew in `checkout`: keep its pages, and photograph each. */
export async function takeIdeas(folder: string, checkout: string, round: Round, screens: readonly Screen[]): Promise<Idea[]> {
  const out = join(checkout, outFolder(round.key));
  const kept = join(folder, round.key);
  const names = (await readdir(out).catch(() => [] as string[])).filter((name) => TAKEN.test(name)).slice(0, 60);
  for (const name of names) {
    const bytes = await readInside([out], name);
    if (bytes !== undefined) await put(kept, { [name]: bytes });
  }
  const told = readTold((await readInside([out], "ideas.json"))?.toString("utf8") ?? "", round.screens);
  const ideas: Idea[] = [];
  for (const [at, one] of told.entries()) {
    const id = `i${round.n}-${at + 1}`;
    const screen = screens.find((each) => each.id === one.screen);
    if (screen === undefined) continue;
    // Under the idea's own name too, for a later set that goes on from it.
    const page = await readInside([kept], one.file);
    if (page !== undefined) await put(kept, { [`${id}.html`]: page });
    const idea = { id, screen: screen.id, title: one.title, why: one.why, changes: one.changes, effort: one.effort };
    try {
      const picture = await photographIdea([kept, join(folder, screen.id)], one.file, screen.size);
      await put(kept, { [`${id}.webp`]: picture.sharp, [`${id}.png`]: picture.plain });
      ideas.push({ ...idea, width: picture.width, height: picture.height, noPicture: null });
    } catch (error) {
      ideas.push({ ...idea, width: screen.width, height: screen.height, noPicture: error instanceof Error ? error.message : "It couldn't be drawn." });
    }
  }
  return ideas;
}
