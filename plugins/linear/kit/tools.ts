/** Linear's own MCP tools for issues. Reading is free; a change is shown to the user first, and recorded. */
import { handler, type GeneratorTool } from "@flow-state-dev/core";
import { getMcpToolMeta, type MCPManager } from "@flow-state-dev/tools/mcp";
import { isUserTurn } from "@flow-state-dev/workforce";
import { cardOf, type Args } from "./card";
import { connect } from "./connection";
import { MOST_CHANGES, type Change } from "./schema";
import { change, read, resources } from "./store";

/** Of Linear's 168 tools, whose descriptions fill about 590,000 characters. Deleting is left out. */
const READS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers"];
const CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"];

/** The heading of every approval, which the page finds them by. */
const APPROVAL_TITLE = "Linear change";
const UNSURE = "Linear didn't confirm this, so it may or may not have been made. Read the issue before asking for it again.";

/** `tool`, run only once the user has seen what it will send and approved it. */
function approved(linear: MCPManager, tool: GeneratorTool, name: Change["tool"]) {
  const asking = handler({
    name: tool.name,
    description: `${tool.description} The user approves it first.`,
    resources,
    execute: async (args: Args, ctx) => {
      // Linear also takes a comment on a document, a project or a pull request, which the card couldn't name.
      if (args.target !== undefined && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
      const { prompt, ...card } = await cardOf(linear, name, args, ctx.signal);
      // A task's card has no buttons for an approval; the Linear page has them.
      const answer = await ctx.suspendForUser({ kind: "approval", title: APPROVAL_TITLE, prompt: isUserTurn(ctx) ? prompt : `${prompt}\n\nAnswer on the Linear page.` });
      if (answer.cancelled || !answer.approved) throw new Error("The user said no. Nothing was changed. Don't ask again.");

      const id = ctx.idempotencyKey ?? crypto.randomUUID();
      // Sent before, and Workstation stopped before Linear answered: never sent twice.
      if (read(ctx).changes.some((one) => one.id === id)) throw new Error(UNSURE);
      const by = (ctx.session?.state as { workerId?: unknown } | undefined)?.workerId;
      const entry: Change = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), outcome: "unsure" };
      await change(ctx, (now) => ({ state: { changes: [entry, ...now.changes].slice(0, MOST_CHANGES) }, result: undefined }));
      const result = (await linear.callTool(tool.name, args, { signal: ctx.signal, ctx }).catch(() => {
        throw new Error(UNSURE);
      })) as Args;
      // Linear's answer numbers a new issue.
      const made = (result.structuredContent?.issue ?? {}) as Partial<Record<"identifier" | "url", string>>;
      const settled: Change = { ...entry, outcome: result.isError === true ? "refused" : "done", issue: entry.issue ?? made.identifier ?? null, url: entry.url ?? made.url ?? null };
      await change(ctx, (now) => ({ state: { changes: now.changes.map((one) => (one.id === id ? settled : one)) }, result: undefined }));
      return result;
    },
  });
  return Object.assign(asking, { inputSchema: tool.inputSchema }) as unknown as GeneratorTool;
}

export const linearTools = (linear: MCPManager) => async () => {
  await connect(linear);
  return (await linear.getTools()).flatMap((tool) => {
    const name = getMcpToolMeta(tool)!.mcp.originalName;
    return READS.includes(name) ? [tool] : CHANGES.includes(name) ? [approved(linear, tool, name as Change["tool"])] : [];
  });
};
