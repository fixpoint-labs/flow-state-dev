/**
 * The conversations the analyst can read: a copy of each one's newest lines, one record per
 * conversation. A plugin's tool can't read another conversation, so what the hook hears and what the
 * page reads is kept here, and goes when the conversation does.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { keepTalk, type Talk, TALKS, type Unnumbered } from "../ui/rules";
import { talkSchema } from "./schema";

export const talkResources = {
  taskMonitorTalks: defineResourceCollection({ pattern: "task-monitor-talks/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: talkSchema }),
} as const;

type Held = { readonly state: unknown };
type Records = {
  getOptional(key: string): Promise<Held | undefined>;
  getOrCreate(key: string, state: Talk): Promise<Held>;
  list(): Promise<Held[]>;
  delete(key: string): Promise<void>;
};
const recordsOf = (ctx: BlockContext) => (ctx.resources as unknown as { taskMonitorTalks: Records }).taskMonitorTalks;
/** A conversation's id as a storage key: an id can hold characters a key can't. */
const keyOf = (sessionId: string) => Buffer.from(sessionId).toString("base64url");
const parse = (held: Held): Talk => talkSchema.parse(held.state) as Talk;

export async function readTalk(ctx: BlockContext, sessionId: string): Promise<Talk | undefined> {
  const held = await recordsOf(ctx).getOptional(keyOf(sessionId));
  return held && parse(held);
}
/** Every kept conversation, the newest first. */
export const readTalks = async (ctx: BlockContext): Promise<Talk[]> => (await recordsOf(ctx).list()).map(parse).sort((a, b) => b.at - a.at);

export interface Heard {
  readonly sessionId: string;
  readonly worker: string;
  readonly title?: string;
  readonly lines: readonly Unnumbered[];
}
export async function keep(ctx: BlockContext, heard: Heard, whole: boolean): Promise<void> {
  if (heard.lines.length === 0) return;
  const records = recordsOf(ctx);
  const fresh = (await records.getOptional(keyOf(heard.sessionId))) === undefined;
  const held = await records.getOrCreate(keyOf(heard.sessionId), keepTalk(undefined, heard, heard.lines, whole));
  await retryOnConflict(() => updateStateWith(held as never, (now: unknown) => ({ state: keepTalk(talkSchema.parse(now) as Talk, heard, heard.lines, whole), result: null }) as never));
  if (fresh) await prune(ctx);
}
/** Drop the copies of conversations that are gone, and the oldest above the limit. */
export async function prune(ctx: BlockContext, there?: ReadonlySet<string>): Promise<void> {
  const talks = await readTalks(ctx);
  const gone = talks.filter((one, at) => at >= TALKS.kept || (there !== undefined && !there.has(one.sessionId)));
  for (const one of gone) await recordsOf(ctx).delete(keyOf(one.sessionId));
}
