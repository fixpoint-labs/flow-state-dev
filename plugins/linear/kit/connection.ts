/** Linear's own MCP server, and the check on what other people wrote there. */
import { utility } from "@flow-state-dev/core";
import { createMcpManager, type MCPManager } from "@flow-state-dev/tools/mcp";

export const keyOf = () => process.env.LINEAR_API_KEY?.trim() || undefined;

/** Asked of the model the team uses for small jobs, then the team's own. The check takes no `intent/` name, so each is resolved first. */
export const outsideText = {
  warn: async (text, ctx) => {
    const ids = ["intent/utility", "intent/chat"].map((intent) => ctx.resolveModel.resolveId(intent)).filter((id) => !id.startsWith("intent/"));
    return ids.length === 0 ? utility.outsideTextLine({ verdict: "unchecked" }) : utility.outsideTextCheck({ model: [...new Set(ids)] }).warn(text, ctx);
  },
} as Pick<utility.OutsideTextCheck, "warn"> as utility.OutsideTextCheck;

export const connectTo = (key: string): MCPManager =>
  createMcpManager({ servers: [{ name: "linear", transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } } }], outsideText });

/** Connect if need be. Answers what is wrong, or undefined. */
export async function connect(linear: MCPManager): Promise<string | undefined> {
  await linear.getTools();
  const [server] = linear.getCatalog().servers;
  if (server?.status === "connected") return undefined;
  // A failed connection is kept until it is closed: the next call tries again.
  await linear.close();
  return /\b401\b|unauthori[sz]ed|invalid.token/i.test(server?.error ?? "")
    ? "Linear didn't accept the key. Make a new one in Linear, save it under Plugins, Linear, and restart Workstation."
    : "Linear can't be reached.";
}
