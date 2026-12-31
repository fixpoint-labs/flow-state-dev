/** Linear's own MCP tools for issues, given to Linear Assistant. Reading is free; anything else asks the user first. */
import { defineKit, defineMixin, handler, type GeneratorTool } from "@flow-state-dev/core";
import { createMcpManager, getMcpToolMeta } from "@flow-state-dev/tools/mcp";

/** Of Linear's 168 tools, whose descriptions fill about 590,000 characters. Deleting is left out. */
const READS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers"];
const CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"];

type Args = Record<string, any>;

function linearTools(key: string) {
  const linear = createMcpManager({ servers: [{ name: "linear", transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } } }] });

  /** The issue a change names by its id, as the user knows it. */
  const nameOf = async (id: string, signal?: AbortSignal) => {
    const answer = (await linear.callTool("mcp__linear__RetrieveEntities", { entities: [{ type: "Issue", id }], selectByType: { Issue: { identifier: true, title: true } } }, { signal })) as Args;
    const issue = answer.structuredContent?.entities?.[0];
    return issue === undefined ? id : `${issue.identifier} ${issue.title}`;
  };

  /** `tool`, run only once the user has seen what it will send and approved it. */
  const approved = (tool: GeneratorTool, change: string) => {
    const asking = handler({
      name: tool.name,
      description: `${tool.description} The user approves it first.`,
      execute: async (args: Args, ctx) => {
        // Linear also takes a comment on a document, a project or a pull request, whose name isn't looked up here.
        if (args.target !== undefined && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
        const id = args.issue?.id ?? args.target?.id;
        const about = id === undefined ? "A new issue" : await nameOf(id, ctx.signal);
        const lines = Object.entries(args).map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
        // A backtick or a character nobody sees is written as its code: nothing can close the block or hide in it.
        const sent = [about, ...lines].join("\n").replace(/`|[^\P{C}\n\t]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
        const answer = await ctx.suspendForUser({ kind: "approval", title: `Linear: ${change}`, prompt: `\`\`\`text\n${sent}\n\`\`\`` });
        if (answer.cancelled || !answer.approved) throw new Error("The user said no. Nothing was changed. Don't ask again.");
        return linear.callTool(tool.name, args, { signal: ctx.signal });
      },
    });
    return Object.assign(asking, { inputSchema: tool.inputSchema }) as GeneratorTool;
  };

  return async () => {
    const tools = await linear.getTools();
    // A failed connection is kept until it is closed: the next turn tries again.
    if (linear.getConnectedServerNames().length === 0) await linear.close();
    return tools.flatMap((tool) => {
      const name = getMcpToolMeta(tool)!.mcp.originalName;
      return READS.includes(name) ? [tool] : CHANGES.includes(name) ? [approved(tool, name)] : [];
    });
  };
}

export default defineKit({
  name: "linear",
  requires: [{ kitName: "workforce", slots: { uses: "workforce.uses" } }],
  contributes: () => {
    const key = process.env.LINEAR_API_KEY?.trim();
    // Off until a worker's file picks it: `mixins: { linear: [tools] }`.
    return { "workforce.uses": [defineMixin({ name: "linear", presets: { tools: { tools: key ? linearTools(key) : [] }, default: [] } })] };
  },
  install: () => ({ flows: [] }),
});
