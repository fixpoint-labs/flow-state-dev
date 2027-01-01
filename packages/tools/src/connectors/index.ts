/** Connectors: an outside service's MCP server as a teammate's tools, each held to what the user set for it. */
export { defineConnector, isConnector } from "./connector";
export type { Connector, ConnectorCall, ConnectorOptions, ConnectorStatus, ConnectorTool, ConnectorToolOptions } from "./connector";
export { connectors, CONNECTORS_FLOW, type ConnectorView } from "./kit";
export type { ToolPermission } from "./permissions";
