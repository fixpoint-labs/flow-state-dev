/** Linear as a connector: its own MCP tools for issues. An answer can be shown as a card, and a change is recorded. Which ask the user first is set under Plugins. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineConnector, type Connector, type ConnectorToolOptions } from "@flow-state-dev/tools/connectors";
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { cardOf, linesAfter, sentFor, type Args } from "./card";
import { entriesOf, GROUPS, isHolder, issueOf, listCardSchema, listOf, MOST_LISTED, progressOf, querySchema, wordsOfList } from "./cards";
import { keyOf, outsideText } from "./connection";
import { CHANGES, MOST_CHANGES, type Change } from "./schema";
import { change, resources } from "./store";

/** Of Linear's 168 tools, whose descriptions fill about 590,000 characters. Deleting is left out. */
const READS = ["GetCurrentUser", "SearchEntities", "ListUsers"];

const SHOW = { type: "boolean", description: "Show the answer to the user as a card. False only when you look something up for yourself." };
/** The argument each of these takes beside Linear's own: how its answer is shown. */
const CARDS: Record<string, unknown> = {
  ListIssues: {
    description: `Shows the issues to the user as a card, up to ${MOST_LISTED} of them, whatever \`limit\`, \`skip\` and \`select\` say. Null only when you look something up for yourself.`,
    anyOf: [
      {
        type: "object",
        properties: {
          title: { type: "string", description: "What the list is, in a few words, such as Assigned to you." },
          groupBy: { type: "string", enum: GROUPS },
          layout: { type: "string", enum: ["list", "board"], description: "board: a column for each group. Only when the user asks for one." },
          first: { type: "integer", minimum: 1, description: "Only this many, when the user asked for a few." },
          groups: {
            type: "array",
            description: "Groups of your own in place of groupBy, such as Can start now, once you have read the issues. The rest go last, under Everything else.",
            items: { type: "object", properties: { title: { type: "string" }, issues: { type: "array", items: { type: "string" }, description: "Numbers, such as ENG-12." } }, required: ["title", "issues"] },
          },
        },
        required: ["title", "groupBy"],
      },
      { type: "null" },
    ],
  },
  RetrieveEntities: { ...SHOW, description: `${SHOW.description} An issue is shown in full, and a project, a cycle or a milestone as its progress.` },
  QueryIssueActivity: { ...SHOW, description: `${SHOW.description} It is shown as a timeline.` },
};
const SHOWN = "The user sees this as a card. Don't repeat it: add only what the card can't say.";

/** Draws what `args` asked for, and answers in words what it holds. */
async function draw(linear: MCPManager, name: string, args: Args, answer: Args, ctx: BlockContext): Promise<string> {
  if (name === "QueryIssueActivity") {
    ctx.emit.data("linear:activity", { entries: entriesOf(answer.structuredContent ?? {}), at: Date.now() });
    return SHOWN;
  }
  const entities = args.entities as { type: string; id: string }[];
  const values = await Promise.all(entities.map(({ type, id }) => (type === "Issue" ? issueOf(linear, id, ctx.signal) : isHolder(type) ? progressOf(linear, type, id, ctx.signal) : undefined)));
  const drawn = values.map((value, i) => {
    if (value === undefined) return `There is no card for ${entities[i]!.type} ${entities[i]!.id}.`;
    ctx.emit.data("total" in value ? "linear:progress" : "linear:issue", value);
    if (!("total" in value)) return undefined;
    const looks = value.looks.map((row) => `${row.id} ${row.title}: ${row.why}`);
    return [`${value.name}: ${value.done} of ${value.total} done${value.more ? ", counted over the first 1,000" : ""}. ${value.statuses.map((one) => `${one.status} ${one.count}`).join(", ")}.`, ...looks].join("\n");
  });
  return [SHOWN, ...drawn.filter((one) => one !== undefined)].join("\n\n");
}

/** A tool whose answer the user can be shown as a card. */
const shown = (linear: () => MCPManager, name: string): ConnectorToolOptions => ({
  inputSchema: (own: Args) => ({ ...own, properties: { ...own.properties, card: CARDS[name] }, required: [...(own.required ?? []), "card"] }),
  run: async ({ card, ...args }: Args, { ctx, send }) => {
    if (name === "ListIssues" && card) {
      const { title, first, ...look } = listCardSchema.parse(card);
      const query = querySchema.parse(args);
      const list = await listOf(linear(), query, ctx.signal, Math.min(first ?? MOST_LISTED, MOST_LISTED));
      // With `first`, that Linear has more is no news.
      const value = { title, query, first: first ?? null, ...look, ...list, more: first === undefined && list.more };
      ctx.emit.data("linear:issues", value);
      const words = wordsOfList(value);
      const warning = await outsideText.warn({ source: "mcp__linear__ListIssues", text: words }, ctx);
      return { content: [...(warning === undefined ? [] : [warning]), SHOWN, words].map((text) => ({ type: "text", text })) };
    }
    const answer = (await send(args)) as Args;
    if (card !== true || answer.isError === true) return answer;
    const words = await draw(linear(), name, args, answer, ctx).catch((error: unknown) => {
      if (ctx.signal?.aborted) throw error;
      return "No card could be drawn, so answer in words.";
    });
    return { ...answer, content: [...answer.content, { type: "text", text: words }] };
  },
});

/** A tool that changes Linear: each approval says it in words, and each change is recorded. */
const changes = (linear: () => MCPManager, name: Change["tool"]): ConnectorToolOptions => {
  const cardFor = async (args: Args, ctx: BlockContext) => {
    // Linear also takes a comment on a document, a project or a pull request, which the card couldn't name.
    if (args.target !== undefined && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
    const sent = await sentFor(linear(), name, args, ctx.signal);
    return { ...(await cardOf(linear(), name, sent, ctx.signal)), sent: sent.args };
  };
  return {
    prompt: async (args: Args, ctx) => (await cardFor(args, ctx)).prompt,
    run: async (args: Args, { ctx, id, approved, send }) => {
      const { prompt: _prompt, sent, ...card } = await cardFor(args, ctx);
      const by = (ctx.session?.state as { workerId?: unknown } | undefined)?.workerId;
      const entry: Change = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), approved, outcome: "unsure" };
      await change(ctx, (now) => ({ state: { ...now, changes: [entry, ...now.changes.filter((one) => one.id !== id)].slice(0, MOST_CHANGES) }, result: undefined }));
      const result = (await send(sent)) as Args;
      // Linear's answer numbers a new issue, and says what the change came to.
      const made = (result.structuredContent?.issue ?? {}) as Args;
      const settled: Change = { ...entry, outcome: result.isError === true ? "refused" : "done", issue: entry.issue ?? made.identifier ?? null, url: entry.url ?? made.url ?? null, lines: linesAfter(entry.lines, made) };
      await change(ctx, (now) => ({ state: { ...now, changes: now.changes.map((one) => (one.id === id ? settled : one)) }, result: undefined }));
      ctx.emit.data("linear:change", settled);
      return result;
    },
  };
};

function connect(key: string | undefined): Connector {
  const server = () => connector.server!;
  const connector: Connector = defineConnector({
    name: "linear",
    title: "Linear",
    resources,
    server: key === undefined ? undefined : { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } },
    tools: {
      ...Object.fromEntries(READS.map((name) => [name, {}])),
      ...Object.fromEntries(Object.keys(CARDS).map((name) => [name, shown(server, name)])),
      ...Object.fromEntries(CHANGES.map((name) => [name, changes(server, name)])),
    },
  });
  return connector;
}

let made: Connector | undefined;
/** The one connection, shared by the tools, the panels and the cards. */
export const linearConnector = () => (made ??= connect(keyOf()));
