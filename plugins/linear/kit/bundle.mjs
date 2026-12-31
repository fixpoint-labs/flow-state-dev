// ../../plugins/linear/kit/index.ts
import { defineKit, defineMixin, handler } from "@flow-state-dev/core";
import { createMcpManager, getMcpToolMeta } from "@flow-state-dev/tools/mcp";
var READS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers"];
var CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"];
function linearTools(key) {
  const linear = createMcpManager({ servers: [{ name: "linear", transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } } }] });
  const nameOf = async (id, signal) => {
    const answer = await linear.callTool("mcp__linear__RetrieveEntities", { entities: [{ type: "Issue", id }], selectByType: { Issue: { identifier: true, title: true } } }, { signal });
    const issue = answer.structuredContent?.entities?.[0];
    return issue === void 0 ? id : `${issue.identifier} ${issue.title}`;
  };
  const approved = (tool, change) => {
    const asking = handler({
      name: tool.name,
      description: `${tool.description} The user approves it first.`,
      execute: async (args, ctx) => {
        if (args.target !== void 0 && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
        const id = args.issue?.id ?? args.target?.id;
        const about = id === void 0 ? "A new issue" : await nameOf(id, ctx.signal);
        const lines = Object.entries(args).map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
        const sent = [about, ...lines].join("\n").replace(/`|[^\P{C}\n\t]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
        const answer = await ctx.suspendForUser({ kind: "approval", title: `Linear: ${change}`, prompt: `\`\`\`text
${sent}
\`\`\`` });
        if (answer.cancelled || !answer.approved) throw new Error("The user said no. Nothing was changed. Don't ask again.");
        return linear.callTool(tool.name, args, { signal: ctx.signal });
      }
    });
    return Object.assign(asking, { inputSchema: tool.inputSchema });
  };
  return async () => {
    const tools = await linear.getTools();
    if (linear.getConnectedServerNames().length === 0) await linear.close();
    return tools.flatMap((tool) => {
      const name = getMcpToolMeta(tool).mcp.originalName;
      return READS.includes(name) ? [tool] : CHANGES.includes(name) ? [approved(tool, name)] : [];
    });
  };
}
var index_default = defineKit({
  name: "linear",
  requires: [{ kitName: "workforce", slots: { uses: "workforce.uses" } }],
  contributes: () => {
    const key = process.env.LINEAR_API_KEY?.trim();
    return { "workforce.uses": [defineMixin({ name: "linear", presets: { tools: { tools: key ? linearTools(key) : [] }, default: [] } })] };
  },
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
