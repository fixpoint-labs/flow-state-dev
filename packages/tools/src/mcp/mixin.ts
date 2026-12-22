/**
 * The MCP mixin factory. Wires an MCP manager (provided or internally
 * created from `servers`) into a defineMixin with two presets:
 *   - tools: tool array filtered through filterTools, with enriched descriptions
 *   - guidance: system-prompt block generated from the live catalog
 *
 * Also contributes a requestStateSchema so flows inherit typed
 * `ctx.request.state.mcp.{disabledTools,disabledServers}` for free.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { GeneratorTool, DefinedMixin } from "@flow-state-dev/core";
import { createMcpManager } from "./manager";
import { defaultMcpGuidanceFormatter } from "./context";
import { defaultMcpFilterTools, mcpRequestStateSchema } from "./filter";
import { enrichDescription, getMcpToolMeta } from "./enrich";
import type {
  CreateMcpMixinOptions,
  EnrichDescriptionsMode,
  MCPManager,
  MCPServerConfig,
} from "./types";

function applyEnrichment(
  tools: GeneratorTool[],
  servers: MCPServerConfig[],
  mode: EnrichDescriptionsMode,
): GeneratorTool[] {
  if (mode === false) return tools;
  const byName = new Map(servers.map((s) => [s.name, s]));
  // Map to fresh objects rather than mutating. The manager caches the tool
  // list, so mutating `description` in place compounds the enrichment on
  // repeated preset invocations (e.g. "[linear] [linear] ...").
  return tools.map((tool) => {
    const meta = getMcpToolMeta(tool);
    if (!meta) return tool;
    const server = byName.get(meta.mcp.server);
    if (!server) return tool;
    const description = enrichDescription(
      tool.description ?? "",
      server,
      mode,
    );
    // Shallow spread preserves `run`, MCP_TOOL_META symbol slot, inputSchema,
    // and any other own properties added by handler() or the manager.
    return { ...tool, description } as GeneratorTool;
  });
}

export function createMcpMixin(
  options: CreateMcpMixinOptions,
): DefinedMixin {
  const manager: MCPManager =
    "manager" in options && options.manager
      ? options.manager
      : createMcpManager({ servers: (options as { servers: MCPServerConfig[] }).servers });

  const enrichMode: EnrichDescriptionsMode = options.enrichDescriptions ?? "prefix";
  const filterTools = options.filterTools ?? defaultMcpFilterTools;
  const formatGuidance = options.formatGuidance ?? defaultMcpGuidanceFormatter;

  return defineMixin({
    name: "mcp",
    requestStateSchema: mcpRequestStateSchema,
    presets: {
      tools: {
        tools: async (ctx) => {
          const raw = await manager.getTools();
          const enriched = applyEnrichment(raw, manager.getServerConfigs(), enrichMode);
          return filterTools(ctx, enriched);
        },
      },
      guidance: {
        context: [(_input, _ctx) => ({ mcp: formatGuidance(manager.getCatalog()) })],
      },
      default: ["tools", "guidance"],
    },
  });
}
