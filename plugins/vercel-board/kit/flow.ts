/** The plugin's flow: connecting a board, what the screens read from it, and the check for new messages every minute. */
import { defineFlow, defineView, dispatcher, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";
import type { Connector } from "@flow-state-dev/tools/connectors";
import { subscriptionResources } from "@flow-state-dev/workforce";
import { z } from "zod";
import { ask, forUs, identityOf, Refused, scopeOf, threadOf, threadsOf, wroteIn, type Args, type Message, type Page, type Thread } from "./board";
import { DELIVER, eventOf, EVENTS, follow, unfollow } from "./events";
import { channelSchema, connectionSchema, stateSchema, type Connection, type State } from "./schema";
import { change, read } from "./store";

const teamSchema = connectionSchema.shape.team;
/** How long a message is offered again after it was first read. A delivery that broke off holds its message for ten minutes; one that arrived is never repeated. */
const OFFERED_MS = 15 * 60_000;
/** The most threads one answer of the board lists, and the most such pages one check reads: the next check goes on from there. */
const PAGE = 50;
const MOST_PAGES = 5;
/** The most threads that are remembered as Workstation's own. */
const MOST_OURS = 500;

const none = z.object({});
/** A team with no board yet, or a channel nobody has posted in: nothing is there, and the first post makes it. */
const none404 = (error: unknown): Args => {
  if (error instanceof Refused && error.status === 404) return {};
  throw error;
};
/** One event for one follower, as the events flow takes it. */
const deliverySchema = z.object({ subscription: z.string(), event: z.unknown() });

export function createFlow({ serverOf, connect, look, resources: connectorResources }: Connector) {
  const resources = { ...connectorResources, ...subscriptionResources };
  /** Vercel, as the user. */
  const vercelOf = async (ctx: BlockContext) => {
    const problem = await connect(ctx);
    if (problem !== undefined) throw new Error(problem);
    return serverOf(ctx)!;
  };
  const connectionOf = (ctx: BlockContext): Connection => {
    const { connection } = read(ctx);
    if (connection === null) throw new Error("No board is connected.");
    return connection;
  };
  /** Start to hear a channel from now on: what is there already is nobody's news. */
  const startAt = async (ctx: BlockContext, connection: Connection): Promise<Pick<State, "marks"> & { empty: boolean }> => {
    const { threads = [], cursor = null }: Partial<Page> = await threadsOf(await vercelOf(ctx), connection, { limit: 1 }, ctx.signal).catch(none404);
    return { marks: [{ cursor, at: newest(threads) + 1, read: Date.now() }], empty: threads.length === 0 };
  };

  const teams = handler({
    name: "teams",
    inputSchema: none,
    resources,
    execute: async (_input, ctx) => {
      const found = await ask(await vercelOf(ctx), "list_teams", { limit: 100 }, ctx.signal);
      const listed = (Array.isArray(found) ? found : (found.teams ?? [])) as Args[];
      return { teams: listed.map((team) => ({ id: String(team.id), name: String(team.name || team.slug || team.id) })) };
    },
  });
  const boards = handler({
    name: "boards",
    inputSchema: z.object({ team: z.string() }),
    resources,
    execute: async ({ team }, ctx) => {
      const found = await ask(await vercelOf(ctx), "list_boards", { teamId: team }, ctx.signal).catch(none404);
      return { boards: ((found.boards ?? []) as Args[]).map((board) => ({ name: String(board.name), main: board.default === true || board.isDefault === true, private: board.private === true })) };
    },
  });
  const connectBoard = handler({
    name: "connectBoard",
    inputSchema: z.object({ team: teamSchema, board: z.string().max(200).nullable(), channel: channelSchema }),
    resources,
    execute: async ({ team, board, channel }, ctx) => {
      const before = read(ctx).connection;
      const me = await identityOf(await vercelOf(ctx), { team, board }, ctx.signal);
      const connection: Connection = { team, board, channel, me };
      const { marks, empty } = await startAt(ctx, connection);
      if (before !== null) await unfollow(ctx, before);
      await change(ctx, () => ({ connection, marks, ours: [], problem: null, checkedAt: Date.now() }));
      return { empty };
    },
  });
  const post = handler({
    name: "post",
    description: "Posts the channel's first message, whose whole text the user was shown and pressed a button for.",
    inputSchema: z.object({ text: z.string().trim().min(1).max(2_000), key: z.string().min(8).max(64) }),
    resources,
    execute: async ({ text, key }, ctx) => {
      const connection = connectionOf(ctx);
      const vercel = await vercelOf(ctx);
      await ask(vercel, "start_board_thread", { ...scopeOf(connection), channel: connection.channel, text, idempotencyKey: key }, ctx.signal);
      const me = connection.me ?? (await identityOf(vercel, connection, ctx.signal));
      await change(ctx, (now) => (now.connection === null ? {} : { connection: { ...now.connection, me } }));
      return { posted: true };
    },
  });
  const leave = handler({
    name: "leave",
    inputSchema: none,
    resources,
    execute: async (_input, ctx) => {
      const { connection } = read(ctx);
      if (connection !== null) await unfollow(ctx, connection);
      await change(ctx, () => ({ connection: null, marks: [], ours: [], problem: null, checkedAt: null, trustOwn: false }));
      return {};
    },
  });
  const trust = handler({
    name: "trust",
    inputSchema: z.object({ on: z.boolean() }),
    resources,
    execute: async ({ on }, ctx) => {
      await change(ctx, () => ({ trustOwn: on }));
      return {};
    },
  });
  const threads = handler({
    name: "threads",
    inputSchema: none,
    resources,
    execute: async (_input, ctx) => {
      const { threads: found = [] }: Partial<Page> = await threadsOf(await vercelOf(ctx), connectionOf(ctx), {}, ctx.signal).catch(none404);
      return { threads: found };
    },
  });
  const thread = handler({
    name: "thread",
    inputSchema: z.object({ id: z.string().min(1).max(200) }),
    resources,
    execute: async ({ id }, ctx) => threadOf(await vercelOf(ctx), connectionOf(ctx), id, ctx.signal),
  });

  const fetchNew = handler({
    name: "fetchNew",
    inputSchema: none,
    outputSchema: z.array(deliverySchema),
    resources,
    execute: async (_input, ctx) => {
      const { connection, marks } = read(ctx);
      if (connection === null || look(ctx).status === "signed-out") return [];
      try {
        const vercel = await vercelOf(ctx);
        const me = connection.me ?? (await identityOf(vercel, connection, ctx.signal));
        if (me === null) return [];
        const kept = marks.slice(Math.max(0, marks.findLastIndex((mark) => mark.read <= Date.now() - OFFERED_MS)));
        const from = kept[0] ?? { cursor: null, at: Date.now() };
        const threads: Thread[] = [];
        let { cursor } = from;
        for (let pages = 0; pages < MOST_PAGES && threads.length === pages * PAGE; pages += 1) {
          const page = await threadsOf(vercel, connection, { after: cursor, limit: PAGE }, ctx.signal);
          threads.push(...page.threads);
          cursor = page.cursor ?? cursor;
        }
        const news: { root: Message; message: Message }[] = [];
        const ours = new Set(read(ctx).ours);
        for (const { root } of threads) {
          const { messages } = await threadOf(vercel, connection, root.id, ctx.signal);
          news.push(...forUs(messages, me, ours.has(root.id)).filter((message) => message.at >= from.at).map((message) => ({ root, message })));
          if (wroteIn(messages, me)) ours.add(root.id);
        }
        const last = kept.at(-1);
        const reached = last !== undefined && last.cursor === cursor ? [] : [{ cursor, at: Math.max(last?.at ?? 0, newest(threads)), read: Date.now() }];
        const subscription = news.length === 0 ? "" : await follow(ctx, connection);
        await change(ctx, (now) =>
          // Another board was connected meanwhile: its own marks stand.
          now.connection?.team.id !== connection.team.id || now.connection.board !== connection.board || now.connection.channel !== connection.channel
            ? {}
            : { connection: { ...now.connection, me }, marks: [...kept, ...reached], ours: [...ours].slice(-MOST_OURS), checkedAt: Date.now(), problem: null },
        );
        return news.sort((a, b) => a.message.at - b.message.at).map(({ root, message }) => ({ subscription, event: eventOf(connection, me, root, message) }));
      } catch (error) {
        if (ctx.signal?.aborted) throw error;
        await change(ctx, () => ({ problem: errorText(error).slice(0, 400), checkedAt: Date.now() }));
        return [];
      }
    },
  });
  const deliver = dispatcher({ name: "deliver", action: DELIVER, flowKind: EVENTS, inputSchema: deliverySchema, session: { key: ({ subscription }) => `deliver-${subscription}` } });
  const check = sequencer({ name: "check", inputSchema: none }).step(fetchNew).forEach(deliver, { maxConcurrency: 1 });

  const show = defineView({
    scope: "user",
    description: "Whether the user is signed in to Vercel, which board is connected, and when it was last checked.",
    block: handler({
      name: "show",
      inputSchema: none,
      outputSchema: stateSchema.omit({ marks: true, ours: true }).extend({ signedIn: z.boolean() }),
      resources,
      execute: (_input, ctx) => {
        const { marks: _marks, ours: _ours, ...shown } = read(ctx);
        return { ...shown, signedIn: look(ctx).status !== "signed-out" };
      },
    }),
  });
  const actions = { teams, boards, connectBoard, post, leave, trust, threads, thread, check };
  return defineFlow({
    kind: "vercel-board",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show },
    // A minute's reading kept for a day is plenty.
    session: { retention: { maxAge: "24h" } },
    schedules: { static: { check: { cron: "* * * * *", input: {}, block: check, description: "Reads what is new in the connected channel. No model is asked." } } },
  })({ id: "vercel-board" });
}

/** When the newest of these threads was last written in. */
const newest = (threads: readonly Thread[]) => Math.max(0, ...threads.map(({ root, last }) => Math.max(root.at, last?.at ?? 0)));
