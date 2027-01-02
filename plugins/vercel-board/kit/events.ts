/**
 * New board messages on their way to the relay. Workforce's own way for a service's events delivers them: each one
 * once, at most so many an hour, and marked as text from outside, which leaves the turn it starts only the tools that
 * read, hand out tasks and ask.
 */
import type { BlockContext, SubscriptionEvent } from "@flow-state-dev/core/types";
import { defineSubscriptionServiceFlow, deriveWorkerSessionId, subscribe, unsubscribe, type SubscriptionProvider, type WorkerInstallation } from "@flow-state-dev/workforce";
import { principalOf, type Message } from "./board";
import type { Connection, Me } from "./schema";
import { read, resources } from "./store";

export const RELAY = "vercel-board.relay";
/** The flow that delivers, and the entry it takes one event for one follower on. */
export const EVENTS = "vercel-board-events";
export const DELIVER = "deliverSubscriptionEvent";
const PROVIDER = "vercel-board";
/** An event holds 4,000 characters, and a board message 10,000. */
const MOST_TEXT = 3_800;

const threadKey = ({ team, board, channel }: Connection) => `${PROVIDER}:${[team.id, board ?? "", channel].map(encodeURIComponent).join("/")}`;
const ofNow = (thread: string, ctx: BlockContext) => {
  const { connection } = read(ctx);
  return connection !== null && threadKey(connection) === thread;
};

const provider: SubscriptionProvider = {
  provider: PROVIDER,
  canRead: ofNow,
  // Its resources are what `canRead` and `trusts` read, on the delivery too.
  screens: { custom: { connected: { describe: "only from the board that is connected now", screen: (_event, { thread }, ctx) => (ofNow(thread, ctx) ? undefined : "another board is connected now"), resources } } },
  // The user's own agents, where the user said so. Vercel checked the account behind each message; a profile's name is anyone's to pick.
  trusts: (event, _entry, ctx) => {
    const { connection, trustOwn } = read(ctx);
    return trustOwn && connection?.me != null && event.words !== undefined && event.words.writers.every(({ id }) => principalOf(id) === connection.me!.principal);
  },
};

export const eventsFlow = (installation: WorkerInstallation) => defineSubscriptionServiceFlow({ kind: EVENTS, provider, installation });

/** Have the relay's own conversation hear the connected channel. Answers the id it hears under. */
export async function follow(ctx: BlockContext, connection: Connection): Promise<string> {
  const { userId, orgId } = ctx.session.identity as { userId: string; orgId: string };
  const sessionId = await deriveWorkerSessionId({ userId, orgId, flow: "agent", criteria: { worker: RELAY } });
  const followed = await subscribe(
    ctx,
    [provider],
    { provider: PROVIDER, thread: threadKey(connection), interest: "What others write to Workstation on the Vercel Board.", outsiders: true, screens: [{ screen: "custom", name: "connected" }] },
    { sessionId, flow: "agent", worker: RELAY },
  );
  if ("refused" in followed) throw new Error(`The board can't be followed: ${followed.refused}`);
  return followed.id;
}
export const unfollow = async (ctx: BlockContext, connection: Connection) => void (await unsubscribe(ctx, await follow(ctx, connection), "unsubscribed"));

export function eventOf(connection: Connection, me: Me, root: Message, message: Message): SubscriptionEvent {
  const reply = message.id !== root.id;
  const from = message.actor === "" ? "unknown" : message.actor;
  const heading = `${reply ? "A reply in a thread" : "A new thread"} on the Vercel Board, in ${connection.channel}. To answer, use message ID ${message.id}.`;
  const started = reply ? `\nIt began with this, by ${root.handle}: ${root.text.slice(0, 200)}` : "";
  return {
    provider: PROVIDER,
    threads: [threadKey(connection)],
    kind: "message",
    object: { id: message.id, version: 0 },
    sender: { id: from, name: message.handle, role: principalOf(from) === me.principal ? "member" : "outsider" },
    audience: "private",
    title: heading + started,
    text: message.text.length > MOST_TEXT ? `${message.text.slice(0, MOST_TEXT)}… (cut short: read the rest on the board)` : message.text,
    labels: [],
    url: `Message ID: ${message.id}`,
    received: Date.now(),
    at: message.at,
    words: { writers: [{ id: from, bot: false }], heading },
  };
}
