/** Notion as a connector: its own MCP tools for pages, databases and comments. Each change is shown in words and recorded. Which ask the user first is set under Plugins. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineConnector, type Connector, type ConnectorToolOptions } from "@flow-state-dev/tools/connectors";
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { cardOf } from "./card";
import { dataOf, type Args } from "./notion";
import { CHANGES, MOST_CHANGES, type Change } from "./schema";
import { change, resources } from "./store";

/** Of Notion's many tools. Deleting, moving (which changes who can see a page) and sharing are left out. */
const READS = ["notion-search", "notion-fetch", "notion-list-pages", "notion-query-data-sources", "notion-get-comments", "notion-get-users", "notion-get-async-task"];

/** A tool that changes Notion: each approval says it in words, and each change is recorded. */
const changes = (notion: (ctx: BlockContext) => MCPManager, name: Change["tool"]): ConnectorToolOptions => ({
  // Done at once, so that what came of it is known, and never with what deletes the pages inside a page.
  inputSchema: (own: Args) => {
    const { allow_async: _async, allow_deleting_content: _deleting, ...properties } = own.properties ?? {};
    return { ...own, properties };
  },
  prompt: async (args: Args, ctx) => (await cardOf(notion(ctx), name, args, ctx.signal)).prompt,
  run: async ({ allow_async: _async, ...args }: Args, { ctx, id, approved, send }) => {
    const { prompt: _prompt, ...card } = await cardOf(notion(ctx), name, args, ctx.signal);
    const by = (ctx.session?.state as { workerId?: unknown } | undefined)?.workerId;
    const entry: Change = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), approved, outcome: "unsure" };
    await change(ctx, (now) => ({ state: { ...now, changes: [entry, ...now.changes.filter((one) => one.id !== id)].slice(0, MOST_CHANGES) }, result: undefined }));
    const result = (await send(args)) as Args;
    const answer = dataOf(result);
    const made = (answer.pages as Args[] | undefined)?.[0]?.url;
    // A big change can go on in the background after Notion answers.
    const outcome = result.isError === true ? "refused" : (answer.async_task ?? answer).object === "async_task" ? "unsure" : "done";
    const settled: Change = { ...entry, outcome, url: entry.url ?? (typeof made === "string" ? made : null) };
    await change(ctx, (now) => ({ state: { ...now, changes: now.changes.map((one) => (one.id === id ? settled : one)) }, result: undefined }));
    return result;
  },
});

let made: Connector | undefined;
/** The one connector, shared by the tools and the panels. Each user has their own connection in it. */
export function notionConnector(): Connector {
  const server = (ctx: BlockContext) => connector.serverOf(ctx)!;
  const connector: Connector = (made ??= defineConnector({
    name: "notion",
    title: "Notion",
    signIn: true,
    resources,
    server: { type: "http", url: "https://mcp.notion.com/mcp" },
    tools: { ...Object.fromEntries(READS.map((name) => [name, {}])), ...Object.fromEntries(CHANGES.map((name) => [name, changes(server, name)])) },
  }));
  return connector;
}
