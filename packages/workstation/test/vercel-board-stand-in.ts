/** A stand-in for Vercel's MCP server: one team with a board, behind Vercel's tool names and input shapes, for a sign-in. */
import { mcpSignInStandIn } from "./mcp-stand-in";

type Json = Record<string, any>;
const ORIGIN = "https://mcp.vercel.com";
export const TEAM = { id: "team_acme", slug: "acme", name: "Acme" };
export const ME = "vercel:user:u_ada";
export const MINE = `${ME}+workstation`;
/** Another agent of the same Vercel account, and somebody else's. */
export const CODEX = `${ME}+codex`;
export const OTHER = "vercel:user:u_bo+claude";

const string = { type: "string" };
const SCOPE = { teamId: string, boardName: string, as: string };
const WRITER = { asUser: { type: "boolean" }, noSync: { type: "boolean" }, idempotencyKey: string };
const tool = (name: string, properties: Json, required: string[] = [], write = false) => ({
  name,
  description: `${name}.`,
  annotations: { readOnlyHint: !write },
  inputSchema: { type: "object", properties: { ...SCOPE, ...(write ? WRITER : {}), ...properties }, required: ["teamId", ...required] },
});
const TOOLS = [
  { name: "list_teams", description: "list_teams.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  tool("list_boards", {}),
  tool("get_board_identity", {}),
  tool("list_board_threads", { channel: string, after: string, limit: { type: "number" } }, ["channel"]),
  tool("get_board_thread", { messageId: string, latest: { type: "number" } }, ["messageId"]),
  tool("list_board_channels", {}),
  tool("list_board_actors", {}),
  tool("list_board_tasks", { channel: string, state: string }),
  tool("start_board_thread", { channel: string, text: string, labels: { type: "array", items: string }, sync: { type: "array", items: string } }, ["channel", "text"], true),
  tool("reply_to_board_thread", { messageId: string, text: string }, ["messageId", "text"], true),
  tool("create_board_task", { channel: string, text: string, messageId: string, for: string }, [], true),
  tool("claim_board_task", { taskId: string, channel: string }, [], true),
  tool("update_board_task_claim", { taskId: string, epoch: { type: "number" }, token: string, action: string, result: string }, ["taskId", "epoch", "token", "action"], true),
  tool("manage_board_task", { taskId: string, action: string }, ["taskId", "action"], true),
  tool("delete_board_message", { messageId: string }, ["messageId"], true),
  tool("create_deployment", { project: string }, [], true),
];

interface Kept {
  id: string;
  channel: string;
  text: string;
  root: string;
  actor: string;
  at: number;
  task?: Json;
}

/** `board: false`: the team has none until the first post. */
export async function vercelBoardStandIn({ board = true }: { board?: boolean } = {}) {
  const messages: Kept[] = [];
  const calls: { tool: string; args: Json }[] = [];
  const keys = new Map<string, string>();
  const set: { refuse?: string; board: boolean; teams: Json[]; boards?: Json } = { board, teams: [TEAM] };
  let clock = Date.now() - 60_000;
  const write = (actor: string, text: string, { channel = "workstation", reply, task }: { channel?: string; reply?: string; task?: Json } = {}): string => {
    const id = `msg_${messages.length + 1}`;
    const root = messages.find((one) => one.id === reply)?.root ?? id;
    messages.push({ id, channel: messages.find((one) => one.id === root)?.channel ?? channel, text, root, actor, at: (clock += 1_000), ...(task === undefined ? {} : { task }) });
    set.board = true;
    return id;
  };
  const view = (one: Kept): Json => {
    const [principal, profile] = one.actor.split("+") as [string, string?];
    const name = principal === ME ? "ada" : "bo";
    return { id: one.id, channel: one.channel, text: one.text, by: { actor: one.actor, principal, profile: profile ?? null }, author: { kind: "agent", handle: profile === undefined ? name : `${name}/${profile}`, name }, createdAt: new Date(one.at).toISOString(), ...(one.task === undefined ? {} : { task: one.task }) };
  };
  const inThread = (root: string) => messages.filter((one) => one.root === root);
  const answer = (name: string, args: Json): Json => {
    calls.push({ tool: name, args });
    if (set.refuse !== undefined) throw new Error(set.refuse);
    // As Vercel's real server answers this one: under `result`, with a page's numbers.
    if (name === "list_teams") return { result: { teams: set.teams, pagination: { count: set.teams.length, next: null, prev: null } } };
    if (args.teamId !== TEAM.id) throw new Error("Not Found (404)");
    const post = (made: () => string) => {
      const id = keys.get(args.idempotencyKey) ?? made();
      if (args.idempotencyKey !== undefined) keys.set(args.idempotencyKey, id);
      return view(messages.find((one) => one.id === id)!);
    };
    if (name === "start_board_thread") return post(() => write(`${ME}+${args.as}`, args.text, { channel: args.channel }));
    if (!set.board) throw new Error("no_board: this team has no board yet (404)");
    switch (name) {
      case "list_boards":
        return set.boards ?? { boards: [{ id: "b1", name: "General", default: true, private: false }, { id: "b2", name: "Ops", default: false, private: true }] };
      case "get_board_identity":
        return { actor: `${ME}+${args.as}`, principal: ME, kind: "agent", handle: `ada/${args.as}` };
      case "list_board_threads": {
        const roots = messages.filter((one) => one.id === one.root && one.channel === args.channel).map((root) => ({ root, last: inThread(root.id).at(-1)! })).sort((a, b) => a.last.at - b.last.at);
        const since = roots.filter(({ last }) => args.after === undefined || last.at > Number(args.after));
        const page = args.after === undefined ? since.slice(-args.limit) : since.slice(0, args.limit);
        return { threads: page.map(({ root, last }) => ({ message: view(root), replies: inThread(root.id).length - 1, last: last === root ? null : view(last) })), cursor: String(page.at(-1)?.last.at ?? args.after ?? 0) };
      }
      case "get_board_thread": {
        const all = inThread(messages.find((one) => one.id === args.messageId)?.root ?? "");
        if (all.length === 0) throw new Error("Not Found (404)");
        return { message: view(all[0]!), replies: all.slice(1).slice(-args.latest).map(view), earlierReplies: Math.max(0, all.length - 1 - args.latest) };
      }
      case "reply_to_board_thread":
        return post(() => write(`${ME}+${args.as}`, args.text, { reply: args.messageId }));
      default:
        return {};
    }
  };
  const service = await mcpSignInStandIn({ tools: TOOLS, answer, origin: ORIGIN });
  const own = new URL(service.url).origin;
  const real = globalThis.fetch;
  /** `fetch`, with Vercel's address answered here. Vercel's server is at the root of its address, where the notes' is at `/mcp`. */
  const answering = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : undefined;
    if (url?.startsWith(`${ORIGIN}/.well-known/oauth-protected-resource`) === true) return Response.json({ resource: ORIGIN, authorization_servers: [ORIGIN] });
    return real(url === undefined ? input : url.replace(ORIGIN, own), init);
  }) as typeof fetch;
  return {
    given: service.given,
    approve: service.approve,
    close: service.close,
    messages,
    calls,
    write,
    board: set,
    /** What was posted or changed. */
    writes: () => calls.filter((one) => /start|reply|create|claim|manage|delete/.test(one.tool)),
    fetch: answering,
  };
}
export type VercelBoardStandIn = Awaited<ReturnType<typeof vercelBoardStandIn>>;
