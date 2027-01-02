/** What the screens and Producer both do: start a song, and have a take of it made. */
import { randomBytes } from "node:crypto";
import type { BlockContext } from "@flow-state-dev/core/types";
import { cannot, dollars, lengthOf, MODELS, nameOf, type ModelId, type Plan, priceOf, Refused, sketchOf, type Song, soundsSame, titleFor } from "../ui/rules";
import { hasKey, lastsOf, type Made, MAKERS } from "./makers";
import { sketch } from "./sketch";
import { add, change, dropSound, keepSound, needOne } from "./store";

const newId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;

export const begin = (ctx: BlockContext, from: { brief: string; by: Song["by"]; title?: string; plan?: Plan; sample?: boolean }): Promise<Song> =>
  add(ctx, {
    id: newId("m"),
    title: from.title ?? titleFor(from.brief),
    brief: from.brief,
    by: from.by,
    at: Date.now(),
    rev: 1,
    edition: 1,
    chat: null,
    plan: from.plan ?? null,
    past: [],
    takes: [],
    best: null,
    sample: from.sample ?? false,
  });

/** A music model may take minutes. Longer than this, it won't come. */
const LONGEST_MS = 10 * 60_000;
/** What is being made by this process, by take. A take that says it is being made and isn't here was cut off. */
const going = new Map<string, AbortController>();

/** The song with takes that were cut off when Workstation stopped shown as such. */
export const settled = (song: Song): Song =>
  song.takes.every((take) => take.state !== "making" || going.has(take.id))
    ? song
    : { ...song, takes: song.takes.map((take) => (take.state === "making" && !going.has(take.id) ? { ...take, state: "failed" as const, why: `Workstation was closed while it was being made.${take.model === "sketch" ? "" : " It may still have been charged."}` } : take)) };

/** Store what `settled` shows, so a take that was cut off can be deleted and makes no other wait. */
export async function mend(ctx: BlockContext, song: Song): Promise<void> {
  const shown = settled(song);
  for (const [at, take] of song.takes.entries()) if (shown.takes[at] !== take) await change(ctx, song.id, { do: "failed", take: take.id, why: shown.takes[at]!.why });
}

/** Make a take and wait for it. `price` is what the user saw on the button: a plan that costs more by now is refused. */
export async function make(ctx: BlockContext, id: string, { model, part, follows, price, draft = false }: { model: ModelId; part: string | null; follows: boolean; price: number; draft?: boolean }): Promise<Song> {
  let song = await needOne(ctx, id);
  const { plan } = song;
  if (plan === null) throw new Refused("This song has no plan yet.");
  const why = cannot(model, plan, part);
  if (why !== undefined) throw new Refused(why);
  if (!hasKey(model)) throw new Refused(`${MODELS[model].label} needs ${MODELS[model].env}. Add it in Settings.`);
  const cost = priceOf(model, plan, part);
  if (cost > price) throw new Refused(`The plan changed: this take is ${dollars(cost)} now. Press again if that's fine.`);
  await mend(ctx, song);

  const take = newId("t");
  const stop = new AbortController();
  going.set(take, stop);
  try {
    await change(ctx, id, {
      do: "make",
      take: { id: take, at: Date.now(), model, part, follows: follows && MODELS[model].follows, state: "making", why: "", seconds: lengthOf(plan, part), cost, mediaType: "", timed: false, heard: false, draft, plan },
    });
    try {
      const signal = AbortSignal.any([stop.signal, ctx.signal, AbortSignal.timeout(LONGEST_MS)]);
      let made: Made;
      if (model === "sketch") made = await sketch(plan, part, signal);
      else made = await MAKERS[model]({ plan, part, signal, ...(follows && MODELS[model].follows ? { over: await sketch(plan, null, signal, true) } : {}) });
      await keepSound(ctx, take, made);
      // Stopped just as it came.
      stop.signal.throwIfAborted();
      const before = await needOne(ctx, id);
      song = await change(ctx, id, { do: "came", take, seconds: lastsOf(made) ?? lengthOf(plan, part), cost: made.cost ?? cost, mediaType: made.mediaType, timed: made.words !== undefined });
      // A draft takes the place of the one before it.
      for (const gone of before.takes) if (gone.draft && !song.takes.some((one) => one.id === gone.id)) await dropSound(ctx, gone.id).catch(() => undefined);
    } catch (error) {
      await dropSound(ctx, take).catch(() => undefined);
      song = await change(ctx, id, { do: "failed", take, why: reason(error, stop.signal, model) });
    }
    return song;
  } finally {
    going.delete(take);
  }
}
/** Make the free sketch of the plan as it is now, unless there is one. `draft`: after a change by hand, of which many may follow. */
export async function makeSketch(ctx: BlockContext, id: string, draft = false): Promise<Song> {
  const song = settled(await needOne(ctx, id));
  return song.plan === null || sketchOf(song) !== undefined ? song : make(ctx, id, { model: "sketch", part: null, follows: false, price: 0, draft });
}
/** The same for Producer, with what came of it in words. What it wrote stands, also when no sketch came. */
export async function sketchFor(ctx: BlockContext, song: Song): Promise<string> {
  try {
    const last = song.takes.findLast((take) => take.model === "sketch" && take.part === null && take.state === "ready");
    const now = await makeSketch(ctx, song.id);
    const made = sketchOf(now);
    if (made === undefined) return `No new sketch came: ${now.takes.at(-1)?.why ?? "there is no plan"}`;
    if (song.takes.some((take) => take.id === made.id)) return `${nameOf(made)} is already of this plan.`;
    return `${nameOf(made)}, a free sketch of it, is in Takes now.${last !== undefined && soundsSame(last.plan, made.plan) ? ` It sounds the same as ${nameOf(last)}: a sketch can't play what changed, so that is heard only in a take by a music model.` : ""}`;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return `No new sketch was made: ${error.message}`;
  }
}
const reason = (error: unknown, stopped: AbortSignal, model: ModelId): string => {
  const charged = model === "sketch" ? "" : " It may still be charged.";
  if (stopped.aborted) return `You stopped it.${charged}`;
  if (error instanceof Refused) return error.message;
  const name = (error as Error).name;
  return name === "TimeoutError" ? `It took longer than 10 minutes.${charged}` : name === "AbortError" ? `It was stopped.${charged}` : `It didn't work (${error instanceof Error ? error.message : String(error)}).${charged}`;
};

/** Stop a take of `song` that is being made. */
export function stopTake(song: Song, take: string): void {
  if (song.takes.some((one) => one.id === take)) going.get(take)?.abort();
}
