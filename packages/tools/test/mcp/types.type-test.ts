/**
 * Type-level tests for MCP mixin composition.
 *
 * Confirms the `requestStateSchema` contributed by `createMcpMixin`
 * merges into a flow's request state, giving `ctx.request.state.mcp.*` a
 * typed surface at consumption sites without casts.
 */
import { createMcpMixin } from "../../src/mcp";
import type { MCPServerConfig } from "../../src/mcp";

const linear: MCPServerConfig = {
  name: "linear",
  transport: { type: "http", url: "https://mcp.linear.app/mcp" },
};

const mixin = createMcpMixin({ servers: [linear] });

// The mixin exposes a requestStateSchema at runtime.
const _schema: NonNullable<typeof mixin.requestStateSchema> = mixin.requestStateSchema!;

// The schema parses the expected shape.
const _parsed = _schema.parse({ mcp: { disabledTools: ["x"], disabledServers: ["y"] } });
const _disabledTools: string[] | undefined = _parsed?.mcp?.disabledTools;
const _disabledServers: string[] | undefined = _parsed?.mcp?.disabledServers;

void _disabledTools;
void _disabledServers;
