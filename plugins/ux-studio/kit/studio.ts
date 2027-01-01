/** What the screens and the teammate both do: start a brainstorm, ask for a set, take in what was drawn. */
import { randomBytes } from "node:crypto";
import type { BlockContext } from "@flow-state-dev/core/types";
import { addressOf, apply, type Brainstorm, type Build, buildGoal, type Change, drawGoal, drawing, line, MOST, Refused, type Screen, SIZES, titleFor } from "../ui/rules";
import { buildBrief, drawBrief } from "./briefs";
import { mayRunPages, photographApp } from "./chrome";
import { drop, forget, handOut, keepImage, keepScreen, takeBack, takeIdeas } from "./files";
import type { Source, Start } from "./schema";
import { add, change, needOne, readOne } from "./store";

/** A new id. No underscore in it: a set's key is its brainstorm's id, an underscore, and more. */
const newId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;

/** Take the pictures `source` names and keep their files. Answers them, and the photographed page's title. */
async function pictures(ctx: BlockContext, brainstorm: string, source: Source, localOnly: boolean): Promise<{ screens: Screen[]; title: string }> {
  const at = Date.now();
  if (source.from === "app") {
    const url = addressOf(source.address, localOnly);
    const { copy, title, ...picture } = await photographApp(url, source.size, localOnly);
    const id = newId("s");
    await keepScreen(ctx, `${brainstorm}/${id}`, picture, copy);
    return { screens: [{ id, label: line(title || new URL(url).host, MOST.title), at, size: source.size, width: picture.width, height: picture.height, url, copied: copy.html !== "", fresh: false }], title };
  }
  const screens: Screen[] = [];
  for (const image of source.images) {
    const id = newId("s");
    if (!(await keepImage(ctx, `${brainstorm}/${id}`, Buffer.from(image.base64, "base64")))) throw new Refused(`${line(image.name, 60)} isn't a picture UX Studio can read. Use a PNG, JPEG or WebP of up to 6 MB.`);
    // A phone's picture is narrow, whatever its density.
    screens.push({ id, label: line(image.name.replace(/\.\w+$/, ""), MOST.title) || "Image", at, size: image.width / image.height < 0.75 ? "phone" : "desktop", width: image.width, height: image.height, url: null, copied: false, fresh: false });
  }
  return { screens, title: screens[0]!.label };
}

/** The screen of a brainstorm for one that doesn't exist yet. There is nothing to go by but what the user says of it. */
function notYet(wish: string, size: Screen["size"]): Screen {
  if (wish === "") throw new Refused("Say what the new screen is for.");
  const { width, height } = SIZES[size];
  return { id: newId("s"), label: "New screen", at: Date.now(), size, width, height, url: null, copied: false, fresh: true };
}

export async function begin(ctx: BlockContext, from: { wish: string; source: Start; by: Brainstorm["by"] }): Promise<Brainstorm> {
  const id = newId("b");
  const wish = from.wish.trim().slice(0, MOST.wish);
  try {
    const { screens, title } = from.source.from === "new" ? { screens: [notYet(wish, from.source.size)], title: "" } : await pictures(ctx, id, from.source, from.by === "teammate");
    const one: Brainstorm = { id, title: titleFor(from.source.from === "new" ? wish.split(/\n|(?<=[.!?])\s/)[0]! : wish, title, screens[0]!.url), wish, by: from.by, at: Date.now(), rev: 1, screens, given: [], chat: null, rounds: [], builds: [], chosen: [], seen: 0, archived: false, sample: false };
    await add(ctx, one);
    return one;
  } catch (error) {
    await forget(ctx, id);
    throw error;
  }
}

export async function addPictures(ctx: BlockContext, id: string, source: Source): Promise<Brainstorm> {
  const one = await needOne(ctx, id);
  if (one.sample) throw new Refused("This is the sample. Start a brainstorm of your own to add pictures.");
  if (one.screens.length >= MOST.screens) throw new Refused(`A brainstorm holds ${MOST.screens} pictures. Start another one for more.`);
  return change(ctx, id, { do: "screens", screens: (await pictures(ctx, id, source, false)).screens });
}

/** Keep the pictures the user gave in the conversation, for the brief of every set from now on. */
export async function give(ctx: BlockContext, id: string, source: Extract<Source, { from: "images" }>): Promise<Brainstorm> {
  const before = await needOne(ctx, id);
  const { screens } = await pictures(ctx, id, source, false);
  const one = await change(ctx, id, { do: "give", pictures: screens });
  for (const gone of [...before.given, ...screens]) if (![...one.given, ...one.screens].some((kept) => kept.id === gone.id)) await drop(ctx, `${id}/${gone.id}`);
  return one;
}

/** The task that carries a set, for whoever files it. */
export interface ToFile {
  readonly title: string;
  readonly goal: string;
  readonly key: string;
}
const pictured = (one: Brainstorm, id: string): boolean => one.screens.some((screen) => screen.id === id && !screen.fresh);
/** Hand out what the set that is open on `one` needs, with its brief. */
async function toFile(ctx: BlockContext, one: Brainstorm): Promise<ToFile> {
  const round = drawing(one)!;
  const from = one.rounds.filter((earlier) => earlier.ideas.some((idea) => idea.id === round.from)).map((earlier) => earlier.key);
  const seen = one.rounds.filter((earlier) => earlier.n < round.n).map((earlier) => earlier.key);
  const folder = await handOut(ctx, one.id, round.key, { screens: [...round.screens.filter((id) => pictured(one, id)), ...one.given.map((picture) => picture.id)], sets: from, seen }, (at) => drawBrief(at, one, round));
  return { title: `UI ideas: ${one.title}`, goal: drawGoal(folder, round.key), key: round.key };
}

/** Ask for a set: write its brief and put it on the record. A set that was asked for and never filed is answered again, not asked twice. */
export async function ask(ctx: BlockContext, id: string, by: { note: string; from: string | null; works: boolean; coder: string | null }): Promise<{ one: Brainstorm; file: ToFile }> {
  const now = await needOne(ctx, id);
  if (drawing(now)?.task === null) return { one: now, file: await toFile(ctx, now) };
  // Said now, not once the agent has drawn them.
  if (by.works) mayRunPages();
  const asked: Change = { do: "ask", ...by, key: `${id}_${randomBytes(12).toString("hex")}`, at: Date.now() };
  // Its files first: without them there is nothing to put on the record.
  const file = await toFile(ctx, apply(now, asked));
  return { one: await change(ctx, id, asked), file };
}

/** Hand out what a build needs, with its brief, and answer its task. */
export async function buildToFile(ctx: BlockContext, one: Brainstorm, build: Pick<Build, "id" | "ideas" | "note">): Promise<Omit<ToFile, "key">> {
  const sets = one.rounds.filter((round) => round.ideas.some((idea) => build.ideas.includes(idea.id)));
  const ideas = sets.flatMap((round) => round.ideas).filter((idea) => build.ideas.includes(idea.id));
  const folder = await handOut(ctx, one.id, build.id, { screens: ideas.map((idea) => idea.screen).filter((id) => pictured(one, id)), sets: sets.map((round) => round.key) }, (at) => buildBrief(at, one, build));
  return { title: ideas.length === 1 ? `Build: ${ideas[0]!.title}` : `Build ${ideas.length} ideas: ${one.title}`, goal: buildGoal(folder, one.id, build.id) };
}

/** What a set's task came to: where the agent worked, or why there is nothing. */
export type Ending = { readonly checkout: string } | { readonly failed: string };

/** Take in the end of the set that `key` names. Answers `undefined` when it isn't one that is being drawn. */
export async function settle(ctx: BlockContext, key: string, ending: Ending): Promise<Brainstorm | undefined> {
  const id = key.slice(0, key.indexOf("_"));
  const one = id === "" ? undefined : await readOne(ctx, id);
  const round = one === undefined ? undefined : drawing(one);
  if (one === undefined || round?.key !== key) return undefined;
  let failed = "failed" in ending ? ending.failed : null;
  let ideas: Awaited<ReturnType<typeof takeIdeas>> = [];
  if ("checkout" in ending) {
    ideas = await takeIdeas(ctx, id, ending.checkout, round, one.screens);
    if (ideas.length === 0) failed = "The coding agent finished without leaving any ideas.";
  }
  const next = await change(ctx, id, { do: "came", key, ideas, failed: failed === null ? null : line(failed, 400), at: Date.now() });
  await takeBack(ctx, id, key);
  return next;
}

