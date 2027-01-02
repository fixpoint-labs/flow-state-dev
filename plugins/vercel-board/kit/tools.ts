/** Vercel Board as a connector: the board tools of Vercel's own MCP server, held to the one board the user connected. Which ask the user first is set under Plugins. */
import { createHash } from "node:crypto";
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineConnector, type Connector, type ConnectorToolOptions } from "@flow-state-dev/tools/connectors";
import { scopeOf, threadOf, type Args } from "./board";
import type { Connection } from "./schema";
import { read, resources } from "./store";

const READS = ["list_board_threads", "get_board_thread", "list_board_channels", "list_board_actors", "list_board_tasks"];
const WRITES = {
  start_board_thread: "Post this on your Vercel Board?",
  reply_to_board_thread: "Reply with this on your Vercel Board?",
  create_board_task: "Put this task on your Vercel Board?",
  claim_board_task: "Take this task on your Vercel Board?",
  update_board_task_claim: "Settle this task on your Vercel Board?",
  manage_board_task: "Change this task on your Vercel Board?",
} as const;
/** Set here, never by a model: which board, who writes, and that nothing goes on to Slack, GitHub or Linear by a call of its own. */
const SET = ["teamId", "boardName", "as", "asUser", "idempotencyKey", "sync"];

function connected(ctx: BlockContext): Connection {
  const { connection } = read(ctx);
  if (connection === null) throw new Error("No board is connected. Connect one with connectBoard, or have the user do it in the Board tab beside this conversation. Nothing was sent.");
  return connection;
}

const withoutSet = (args: Args): Args => Object.fromEntries(Object.entries(args).filter(([name]) => !SET.includes(name)));
const inputSchema = (own: Args): Args => ({ ...own, properties: withoutSet(own.properties ?? {}), required: ((own.required ?? []) as string[]).filter((name) => !SET.includes(name)) });

/** Invisible characters are written as their code, so nothing hides from whoever approves. */
const visible = (text: string) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
const line = (value: unknown) => visible(typeof value === "string" ? value : JSON.stringify(value)).replace(/\n/g, "\\n");
/** A long line goes on below, two spaces in: the approval's block doesn't wrap, and what runs off its edge could be missed. */
const wrapped = (text: string) => text.replace(/^(?=.{73}).*$/gm, (long) => long.replace(/(.{40,70}?\S)(?=\s)(?=.{12})\s/g, "$1\n  "));
const heading = (name: string) => name[0]!.toUpperCase() + name.slice(1).replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`);

/** What the user is shown before a post: where it goes, who can read it, and everything that is sent. */
async function promptOf(connector: Connector, question: string, args: Args, ctx: BlockContext): Promise<string> {
  const connection = connected(ctx);
  const { text, messageId, taskId, token: _token, ...others } = withoutSet(args);
  const into = messageId ?? taskId;
  const root = into === undefined ? undefined : (await threadOf(connector.serverOf(ctx)!, connection, String(into), ctx.signal)).messages[0];
  const body = [
    `Board: ${line(connection.board ?? "the main board")} of ${line(connection.team.name)}`,
    ...(root === undefined ? [] : [`Under: ${line(root.text.slice(0, 200))}`, `Started by: ${line(root.handle)}, in ${line(root.channel)}`]),
    ...Object.entries(others).map(([name, value]) => `${heading(name)}: ${line(value)}`),
    ...(text === undefined ? [] : ["", wrapped(visible(String(text)))]),
  ].join("\n");
  // Longer than any run of backticks inside, so nothing can close the block.
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return `${question} Everyone who can open the channel reads it.\n\n${fence}text\n${body}\n${fence}`;
}

let made: Connector | undefined;
/** The one connector, shared by the tools and the screens. Each user has their own connection in it. */
export function boardConnector(): Connector {
  const reading: ConnectorToolOptions = { permission: "allow", inputSchema, run: (args, { ctx, send }) => send({ ...withoutSet(args), ...scopeOf(connected(ctx)) }) };
  const posts = new Set(["start_board_thread", "reply_to_board_thread", "create_board_task"]);
  const writing = (name: string, question: string): ConnectorToolOptions => ({
    permission: "ask",
    inputSchema,
    prompt: (args, ctx) => promptOf(connector, question, args, ctx),
    run: (args, { ctx, id, send }) =>
      send({
        ...withoutSet(args),
        ...scopeOf(connected(ctx)),
        // The same on each try of one call, so the board never takes it twice.
        ...(posts.has(name) ? { idempotencyKey: createHash("sha256").update(id).digest("hex").slice(0, 32) } : {}),
      }),
  });
  const connector: Connector = (made ??= defineConnector({
    name: "vercel-board",
    title: "Vercel Board",
    signIn: true,
    resources,
    server: { type: "http", url: "https://mcp.vercel.com" },
    tools: { ...Object.fromEntries(READS.map((name) => [name, reading])), ...Object.fromEntries(Object.entries(WRITES).map(([name, question]) => [name, writing(name, question)])) },
  }));
  return connector;
}
