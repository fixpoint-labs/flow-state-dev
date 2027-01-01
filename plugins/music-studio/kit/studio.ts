/** What the screens and Producer both do: start a song, and have a take of it made. */
import { randomBytes } from "node:crypto";
import type { BlockContext } from "@flow-state-dev/core/types";
import { cannot, dollars, lengthOf, MODELS, type ModelId, type Plan, priceOf, Refused, type Song, titleFor } from "../ui/rules";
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
    : { ...song, takes: song.takes.map((take) => (take.state === "making" && !going.has(take.id) ? { ...take, state: "failed" as const, why: "Workstation was closed while it was being made. It may still have been charged." } : take)) };

/** Store what `settled` shows, so a take that was cut off can be deleted and makes no other wait. */
export async function mend(ctx: BlockContext, song: Song): Promise<void> {
  const shown = settled(song);
  for (const [at, take] of song.takes.entries()) if (shown.takes[at] !== take) await change(ctx, song.id, { do: "failed", take: take.id, why: shown.takes[at]!.why });
}

/** Make a take and wait for it. `price` is what the user saw on the button: a plan that costs more by now is refused. */
export async function make(ctx: BlockContext, id: string, { model, part, follows, price }: { model: ModelId; part: string | null; follows: boolean; price: number }): Promise<Song> {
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
    song = await change(ctx, id, {
      do: "make",
      take: { id: take, at: Date.now(), model, part, follows: follows && MODELS[model].follows, state: "making", why: "", seconds: lengthOf(plan, part), cost, mediaType: "", timed: false, heard: false, plan },
    });
    try {
      const signal = AbortSignal.any([stop.signal, ctx.signal, AbortSignal.timeout(LONGEST_MS)]);
      let made: Made;
      if (model === "sketch") made = await sketch(plan, part, signal);
      else made = await MAKERS[model]({ plan, part, signal, ...(follows && MODELS[model].follows ? { over: await sketch(plan, null, signal) } : {}) });
      await keepSound(ctx, take, made);
      // Stopped just as it came.
      stop.signal.throwIfAborted();
      song = await change(ctx, id, { do: "came", take, seconds: lastsOf(made) ?? lengthOf(plan, part), cost: made.cost ?? cost, mediaType: made.mediaType, timed: made.words !== undefined });
    } catch (error) {
      await dropSound(ctx, take).catch(() => undefined);
      song = await change(ctx, id, { do: "failed", take, why: reason(error, stop.signal, model) });
    }
    return song;
  } finally {
    going.delete(take);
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
