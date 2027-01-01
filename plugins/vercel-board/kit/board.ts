/** What Vercel's board tools answer, as the screens, the approvals and the check for new messages need it. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { PROFILE, type Connection, type Me } from "./schema";

export type Args = Record<string, any>;

/** The newest messages of one thread that are read. */
const MOST_REPLIES = 50;

export interface Message {
  readonly id: string;
  readonly channel: string;
  readonly text: string;
  /** Who wrote it, as Vercel checked it: `vercel:user:<id>+<profile>`. Empty when the board didn't say. */
  readonly actor: string;
  readonly handle: string;
  readonly at: number;
  /** Its task's state, on a thread's first message. */
  readonly task: string | null;
  /** Who may take its task, when only one may. */
  readonly taskFor: string | null;
}
export interface Thread {
  readonly root: Message;
  readonly replies: number;
  readonly last: Message | null;
}

export interface Page {
  readonly threads: Thread[];
  readonly cursor: string | null;
}

const json = (text: unknown): Args | undefined => {
  try {
    const data = JSON.parse(String(text));
    return typeof data === "object" && data !== null ? data : undefined;
  } catch {
    return undefined;
  }
};

/** What a result holds: JSON, as data or as text. Workstation can put its own words about outside text ahead of it. */
export function dataOf(result: Args): Args {
  if (result.structuredContent !== undefined) return result.structuredContent;
  for (const { text } of (result.content ?? []) as Args[]) {
    const data = json(text);
    if (data !== undefined) return data;
  }
  return {};
}

/** The board each call is for, and who makes it. Nothing else a caller gives decides either. */
export const scopeOf = ({ team, board }: Pick<Connection, "team" | "board">): Args => ({ teamId: team.id, ...(board === null ? {} : { boardName: board }), as: PROFILE });

/** Vercel said no. `status` is the HTTP one when it named it. */
export class Refused extends Error {
  constructor(message: string, readonly status: number | undefined) {
    super(message);
  }
}

/** Call one of Vercel's tools for the plugin's own screens. */
export async function ask(vercel: MCPManager, tool: string, args: Args, signal?: AbortSignal): Promise<Args> {
  const result = (await vercel.callTool(`mcp__vercel-board__${tool}`, args, { signal })) as Args;
  const data = dataOf(result);
  if (result.isError !== true) return data;
  const said = String(data.error?.message ?? data.message ?? (result.content as Args[] | undefined)?.at(-1)?.text ?? "").slice(0, 300);
  const status = Number(data.error?.status ?? data.status ?? data.statusCode) || (/\b403\b|permission|forbidden/i.test(said) ? 403 : /\b404\b|no_board|not.found/i.test(said) ? 404 : undefined);
  if (status === 403) throw new Refused("Vercel doesn't let this sign-in open the team's board. Under Plugins, sign out of Vercel Board and sign in again, and choose this team on Vercel's page.", 403);
  throw new Refused(`Vercel refused this${said === "" ? "." : `: ${said}`}`, status);
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function messageOf(raw: Args | null | undefined): Message | null {
  if (raw === null || raw === undefined || text(raw.id) === "" || raw.deleted === true) return null;
  return {
    id: raw.id,
    channel: text(raw.channel),
    text: text(raw.text),
    // Only what the board says of the author. A name alone proves nothing, so without an id nobody is taken for the user.
    actor: text(raw.by?.actor) || text(raw.author?.actor) || text(raw.author?.id),
    handle: text(raw.author?.handle) || text(raw.author?.name) || text(raw.author) || "someone",
    at: Date.parse(raw.createdAt) || 0,
    task: text(raw.task?.state) || null,
    taskFor: text(raw.task?.for) || null,
  };
}

export const principalOf = (actor: string) => actor.split("+")[0]!;

/** A channel's threads, the last active first. With `after`, only those active since. */
export async function threadsOf(vercel: MCPManager, connection: Connection, { after, limit = 20 }: { after?: string | null; limit?: number } = {}, signal?: AbortSignal): Promise<Page> {
  const page = await ask(vercel, "list_board_threads", { ...scopeOf(connection), channel: connection.channel, limit, ...(after == null ? {} : { after }) }, signal);
  const threads = ((page.threads ?? []) as Args[]).flatMap((one) => {
    const root = messageOf(one.message ?? one.root);
    return root === null ? [] : [{ root, replies: Number(one.replies ?? 0), last: messageOf(one.last) }];
  });
  return { threads: threads.reverse(), cursor: text(page.cursor) || null };
}

/** One thread: its first message and its latest replies, oldest first. */
export async function threadOf(vercel: MCPManager, connection: Pick<Connection, "team" | "board">, messageId: string, signal?: AbortSignal): Promise<{ messages: Message[]; earlier: number }> {
  const found = await ask(vercel, "get_board_thread", { ...scopeOf(connection), messageId, latest: MOST_REPLIES }, signal);
  const messages = [found.message ?? found.root, ...((found.replies ?? []) as Args[])].flatMap((one) => messageOf(one) ?? []);
  return { messages, earlier: Number(found.earlierReplies ?? 0) };
}

/** Who Workstation is on this board, or null when there is no board yet to know it. */
export async function identityOf(vercel: MCPManager, connection: Pick<Connection, "team" | "board">, signal?: AbortSignal): Promise<Me | null> {
  const found = await ask(vercel, "get_board_identity", scopeOf(connection), signal).catch((error: unknown) => {
    if (error instanceof Refused && error.status === 404) return {} as Args;
    throw error;
  });
  const me: Args = found.me ?? found.identity ?? found;
  const actor = text(me.actor) || text(me.actor?.id) || text(me.id);
  if (actor === "") return null;
  return { actor, principal: text(me.principal) || principalOf(actor), handle: text(me.handle) || text(me.actor?.handle) };
}

/** Whether `message` names Workstation: as Vercel keeps a mention, by its handle, or just by its name. */
export function mentions(message: Message, me: Me): boolean {
  const said = message.text.toLowerCase();
  const names = [`@[${me.actor.toLowerCase()}]`, ...(me.handle === "" ? [] : [`@${me.handle.toLowerCase()}`])];
  return names.some((name) => said.includes(name)) || new RegExp(`(^|[^\\w@/])@${PROFILE}(?![\\w/-])`).test(said);
}

const isOwn = (message: Message, me: Me) => message.actor.toLowerCase() === me.actor.toLowerCase();
export const wroteIn = (messages: readonly Message[], me: Me) => messages.some((one) => isOwn(one, me));

/** The messages of one thread that are for Workstation: after its own (`ours`: also when that is no longer read), in one whose task it was given, or naming it. Never its own. */
export function forUs(messages: readonly Message[], me: Me, ours: boolean): Message[] {
  const first = messages.findIndex((one) => isOwn(one, me));
  const given = messages[0]?.taskFor?.toLowerCase() === me.actor.toLowerCase();
  return messages.filter((one, n) => !isOwn(one, me) && (given || (first < 0 ? ours : n > first) || mentions(one, me)));
}
