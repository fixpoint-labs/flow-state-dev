/** Linear's own MCP tools for issues. An answer can be shown as a card. A change is shown to the user first, unless they turned that off, and recorded. */
import { handler, type GeneratorTool } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { getMcpToolMeta, type MCPManager } from "@flow-state-dev/tools/mcp";
import { isUserTurn } from "@flow-state-dev/workforce";
import { cardOf, type Args } from "./card";
import { entriesOf, GROUPS, isHolder, issueOf, listCardSchema, listOf, MOST_LISTED, progressOf, querySchema, wordsOfList } from "./cards";
import { connect, outsideText } from "./connection";
import { CHANGES, MOST_CHANGES, type Change } from "./schema";
import { change, read, resources } from "./store";

/** Of Linear's 168 tools, whose descriptions fill about 590,000 characters. Deleting is left out. */
const READS = ["GetCurrentUser", "SearchEntities", "ListUsers"];

/** The heading of every approval, which the page finds them by. */
const APPROVAL_TITLE = "Linear change";
const UNSURE = "Linear didn't confirm this, so it may or may not have been made. Read the issue before asking for it again.";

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

/** `tool`, whose answer the user can be shown as a card. */
function shown(linear: MCPManager, tool: GeneratorTool, name: string) {
  const showing = handler({
    name: tool.name,
    description: tool.description,
    execute: async ({ card, ...args }: Args, ctx) => {
      if (name === "ListIssues" && card) {
        const { title, first, ...look } = listCardSchema.parse(card);
        const query = querySchema.parse(args);
        const list = await listOf(linear, query, ctx.signal, Math.min(first ?? MOST_LISTED, MOST_LISTED));
        // With `first`, that Linear has more is no news.
        const value = { title, query, first: first ?? null, ...look, ...list, more: first === undefined && list.more };
        ctx.emit.data("linear:issues", value);
        const words = wordsOfList(value);
        const warning = await outsideText.warn({ source: tool.name, text: words }, ctx);
        return { content: [...(warning === undefined ? [] : [warning]), SHOWN, words].map((text) => ({ type: "text", text })) };
      }
      const answer = (await linear.callTool(tool.name, args, { signal: ctx.signal, ctx })) as Args;
      if (card !== true || answer.isError === true) return answer;
      const words = await draw(linear, name, args, answer, ctx).catch((error: unknown) => {
        if (ctx.signal?.aborted) throw error;
        return "No card could be drawn, so answer in words.";
      });
      return { ...answer, content: [...answer.content, { type: "text", text: words }] };
    },
  });
  const { jsonSchema, ...rest } = tool.inputSchema as unknown as Args;
  const inputSchema = { ...rest, jsonSchema: { ...jsonSchema, properties: { ...jsonSchema.properties, card: CARDS[name] }, required: [...(jsonSchema.required ?? []), "card"] } };
  return Object.assign(showing, { inputSchema }) as unknown as GeneratorTool;
}

/**
 * The same each time this one call runs, and another for each other call. `ctx.idempotencyKey` is that for a
 * step, but isn't set for a tool, so it is read from where the call stands in its request.
 */
function idOf(ctx: BlockContext): string {
  const id = ctx._blockIdentity?.blockInstanceId;
  if (id === undefined) throw new Error("This call can't be told from another, so nothing was sent.");
  return id;
}

/** `tool`, run only once the user has seen what it will send and approved it, or let every change of its kind through. */
function approved(linear: MCPManager, tool: GeneratorTool, name: Change["tool"]) {
  const asking = handler({
    name: tool.name,
    description: `${tool.description} The user approves it first, unless they turned that off for it.`,
    resources,
    execute: async (args: Args, ctx) => {
      // Linear also takes a comment on a document, a project or a pull request, which the card couldn't name.
      if (args.target !== undefined && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
      const { prompt, ...card } = await cardOf(linear, name, args, ctx.signal);
      const id = idOf(ctx);
      // This runs again from the top once the user answers: one that was asked about still waits for that answer.
      const approved = await change(ctx, (now) => {
        const asks = now.asked.includes(id) || !now.unasked.includes(name);
        return { state: asks && !now.asked.includes(id) ? { ...now, asked: [id, ...now.asked].slice(0, MOST_CHANGES) } : now, result: asks };
      });
      if (approved) {
        // A task's card has no buttons for an approval; the Linear page has them.
        const answer = await ctx.suspendForUser({ kind: "approval", title: APPROVAL_TITLE, prompt: isUserTurn(ctx) ? prompt : `${prompt}\n\nAnswer on the Linear page.` });
        if (answer.cancelled || !answer.approved) throw new Error("The user said no. Nothing was changed. Don't ask again.");
      }

      // Sent before, and Workstation stopped before Linear answered: never sent twice.
      if (read(ctx).changes.some((one) => one.id === id)) throw new Error(UNSURE);
      const by = (ctx.session?.state as { workerId?: unknown } | undefined)?.workerId;
      const entry: Change = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), approved, outcome: "unsure" };
      await change(ctx, (now) => ({ state: { ...now, changes: [entry, ...now.changes].slice(0, MOST_CHANGES) }, result: undefined }));
      const result = (await linear.callTool(tool.name, args, { signal: ctx.signal, ctx }).catch(() => {
        throw new Error(UNSURE);
      })) as Args;
      // Linear's answer numbers a new issue.
      const made = (result.structuredContent?.issue ?? {}) as Partial<Record<"identifier" | "url", string>>;
      const settled: Change = { ...entry, outcome: result.isError === true ? "refused" : "done", issue: entry.issue ?? made.identifier ?? null, url: entry.url ?? made.url ?? null };
      await change(ctx, (now) => ({ state: { ...now, changes: now.changes.map((one) => (one.id === id ? settled : one)) }, result: undefined }));
      ctx.emit.data("linear:change", settled);
      return result;
    },
  });
  return Object.assign(asking, { inputSchema: tool.inputSchema }) as unknown as GeneratorTool;
}

export const linearTools = (linear: MCPManager) => async () => {
  await connect(linear);
  return (await linear.getTools()).flatMap((tool) => {
    const name = getMcpToolMeta(tool)!.mcp.originalName;
    if (name in CARDS) return [shown(linear, tool, name)];
    return READS.includes(name) ? [tool] : (CHANGES as readonly string[]).includes(name) ? [approved(linear, tool, name as Change["tool"])] : [];
  });
};
