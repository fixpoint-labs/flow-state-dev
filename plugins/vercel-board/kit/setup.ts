/** Connecting a board: one way, for the Board tab and for the relay, whom the user can ask for it in words. */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Connector } from "@flow-state-dev/tools/connectors";
import { subscriptionResources } from "@flow-state-dev/workforce";
import { z } from "zod";
import { ask, identityOf, listOf, newest, none404, threadsOf, Unread, type Page } from "./board";
import { unfollow } from "./events";
import { channelSchema, type Connection } from "./schema";
import { change, read } from "./store";

type Choice = Omit<Connection, "me">;

export function setupOf({ serverOf, connect, resources: connectorResources }: Connector) {
  const resources = { ...connectorResources, ...subscriptionResources };
  /** Vercel, as the user. */
  const vercelOf = async (ctx: BlockContext) => {
    const problem = await connect(ctx);
    if (problem !== undefined) throw new Error(problem);
    return serverOf(ctx)!;
  };
  const teamsOf = async (ctx: BlockContext) =>
    listOf(await ask(await vercelOf(ctx), "list_teams", { limit: 100 }, ctx.signal), "teams", "list_teams").map((team) => ({ id: String(team.id), name: String(team.name || team.slug || team.id) }));
  const boardsOf = async (ctx: BlockContext, team: string) => {
    const found = await ask(await vercelOf(ctx), "list_boards", { teamId: team }, ctx.signal).catch((error) => ({ boards: [], ...none404(error) }));
    return listOf(found, "boards", "list_boards").map((board) => ({ name: String(board.name), main: board.default === true || board.isDefault === true, private: board.private === true }));
  };
  const connectTo = async (ctx: BlockContext, choice: Choice): Promise<{ empty: boolean; connection: Connection }> => {
    const vercel = await vercelOf(ctx);
    // An answer that can't be read doesn't keep the board from being connected and written to: the next check says so in the tab.
    const unread = (error: unknown) => {
      if (error instanceof Unread) return null;
      throw error;
    };
    const connection: Connection = { ...choice, me: await identityOf(vercel, choice, ctx.signal).catch(unread) };
    // What is there already is nobody's news: it is heard from now on.
    const page: Partial<Page> | null = await threadsOf(vercel, connection, { limit: 1 }, ctx.signal).catch(none404).catch(unread);
    const threads = page?.threads ?? [];
    const before = read(ctx).connection;
    if (before !== null) await unfollow(ctx, before);
    await change(ctx, () => ({ connection, marks: [{ cursor: page?.cursor ?? null, at: newest(threads) + 1, read: Date.now() }], ours: [], problem: null, checkedAt: Date.now() }));
    return { empty: page !== null && threads.length === 0, connection };
  };
  return { resources, vercelOf, teamsOf, boardsOf, connectTo };
}

const same = (one: string, other: string) => one.toLowerCase() === other.trim().toLowerCase();

/** The relay's own tool to connect a board. It posts nothing, and a turn that outside text woke doesn't get it. */
export function setupMixin(connector: Connector) {
  const { resources, teamsOf, boardsOf, connectTo } = setupOf(connector);
  const connectBoard = handler({
    name: "connectBoard",
    description:
      "Connects a Vercel Board and one channel of it to Workstation, when the user asks for a board to be set up, connected or changed. It posts nothing. A team with no board gets one, and a new channel is made, by the first thread started there: start that thread next.",
    inputSchema: z.object({
      team: z.string().describe('The Vercel team, by name. "" when the user named none.'),
      board: z.string().describe('A board of that team, by name. "" for the team\'s main board.'),
      channel: z.string().describe("The channel, in lower-case letters, digits and dashes, such as workstation or dev/login."),
    }),
    resources,
    execute: async (wanted, ctx) => {
      const channel = channelSchema.safeParse(wanted.channel);
      if (!channel.success) throw new Error(channel.error.issues[0]!.message);
      const teams = await teamsOf(ctx);
      const team = wanted.team.trim() === "" ? (teams.length === 1 ? teams[0] : undefined) : teams.find((one) => same(one.name, wanted.team) || same(one.id, wanted.team));
      if (team === undefined) return { connected: false, why: teams.length === 0 ? "This sign-in reaches no Vercel team." : "Ask the user which of these teams to use.", teams: teams.map(({ name }) => name) };
      const boards = await boardsOf(ctx, team.id);
      const named = wanted.board.trim() === "" ? undefined : boards.find((one) => same(one.name, wanted.board));
      if (named === undefined && wanted.board.trim() !== "") return { connected: false, why: "The team has no board of that name, and only its main board can be made from here.", boards: boards.map(({ name }) => name) };
      const choice: Choice = { team, board: named === undefined || named.main ? null : named.name, channel: channel.data };
      const now = read(ctx).connection;
      const already = now !== null && now.team.id === team.id && now.board === choice.board && now.channel === choice.channel;
      const { empty } = already ? { empty: false } : await connectTo(ctx, choice);
      return { connected: true, team: team.name, channel: choice.channel, ...(boards.length === 0 ? { next: "The team has no board yet. Start the first thread in this channel to make it." } : empty ? { next: "Nobody has written in this channel yet. Start the first thread to make it." } : {}) };
    },
  });
  return defineMixin({ name: "vercel-board-setup", resources, presets: { tools: { tools: [connectBoard] }, default: [] } });
}
