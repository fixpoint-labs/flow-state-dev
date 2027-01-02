/**
 * Public & internal types for the MCP integration module.
 *
 * Split from mixin.ts so enrichment, context, and filter modules can
 * import types without pulling the factory and its transitive dependencies.
 */
import type { OAuthClientProvider } from "@ai-sdk/mcp";
import type { MixinPresetCtx, GeneratorTool, utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";

// ---------------------------------------------------------------------------
// Server configuration
// ---------------------------------------------------------------------------

export type MCPTransportConfig = {
  /**
   * `"http"` is the Streamable HTTP transport and the recommended default for
   * remote MCP servers. `"sse"` remains supported for servers that have not
   * migrated yet, but most providers (including Linear) are deprecating it.
   */
  type: "sse" | "http";
  url: string;
  headers?: Record<string, string>;
  /** Signs each request in, and renews what it signs with, where the server takes an OAuth sign-in in place of a key in `headers`. */
  authProvider?: OAuthClientProvider;
  /** Makes every request to the server and, with `authProvider`, to the addresses it names for signing in. Default: the global `fetch`. */
  fetch?: typeof globalThis.fetch;
};

export type MCPServerMetadata = {
  description?: string;
  whenToUse?: string;
  examples?: string[];
  category?: string;
};

export type MCPServerConfig = {
  name: string;
  transport: MCPTransportConfig;
  /**
   * How long one call to this server's tools, and connecting to it (`initialize`
   * and `tools/list`), may take, in milliseconds. Default 60s; `false` for no
   * limit. A call past it is aborted and comes back to the model as a tool
   * failure that is not retried, since the server may already have acted on it.
   */
  timeoutMs?: number | false;
} & MCPServerMetadata;

// ---------------------------------------------------------------------------
// Catalog (serializable catalog of connected servers + their tools)
// ---------------------------------------------------------------------------

export type MCPCatalogTool = {
  name: string;               // namespaced: "mcp__linear__list_issues"
  originalName: string;       // "list_issues"
  /** The name the server gives people, when it has one. */
  title?: string;
  description: string;        // pre-enrichment
  /** Whether the server says the tool only reads. Its word, unchecked: false when it says nothing. */
  readOnly: boolean;
  inputSchema: unknown;       // AI SDK jsonSchema() wrapper
  /**
   * The tool's input JSON Schema as plain JSON, as the server published it:
   * what a caller relaying the tool to another MCP client hands on unchanged.
   * `{ type: "object" }` when the server published none.
   */
  jsonSchema: Record<string, unknown>;
};

export type MCPCatalogServer = {
  name: string;
  metadata: MCPServerMetadata;
  status: "pending" | "connected" | "errored";
  error?: string;
  tools: MCPCatalogTool[];
};

export type MCPCatalog = {
  servers: MCPCatalogServer[];
};

// ---------------------------------------------------------------------------
// Tool metadata marker (attached to each GeneratorTool via symbol key)
// ---------------------------------------------------------------------------

export const MCP_TOOL_META = Symbol.for("fsdev.mcp.meta");

export type MCPToolMeta = {
  mcp: {
    server: string;
    originalName: string;
  };
};

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

export type MCPClient = {
  tools(): Promise<Record<string, AiSdkMcpTool>>;
  close(): Promise<void>;
};

export type AiSdkMcpTool = {
  title?: string;
  description?: string;
  metadata?: { annotations?: { readOnlyHint?: boolean } };
  inputSchema?: unknown;
  execute?: (args: any, options?: { abortSignal?: AbortSignal }) => Promise<unknown>;
};

/** Options for {@link MCPManager.callTool}. */
export type MCPCallToolOptions = {
  /** Aborts the call: handed to the server's client, which cancels the request. */
  signal?: AbortSignal;
  /**
   * The calling block's `ctx`. With it, the answer is checked when the manager
   * has {@link CreateMcpManagerOptions.outsideText}. A relay to a coding run
   * leaves it out: the run's own check reads the answer.
   */
  ctx?: BlockContext;
};

export type MCPManager = {
  getTools(): Promise<GeneratorTool[]>;
  getCatalog(): MCPCatalog;
  getConnectedServerNames(): string[];
  /**
   * The configs the manager was built with, headers included. A header can
   * hold a credential: never log, record or emit what this returns.
   */
  getServerConfigs(): MCPServerConfig[];
  /**
   * Call one tool by its namespaced name (`mcp__<server>__<tool>`) on its
   * server's connection, and return what the server answered, as the
   * server's client returns it (an MCP `CallToolResult`, `isError` included).
   * Connects first if `getTools()` has not run yet.
   *
   * @throws When no connected server has a tool by that name, or the call
   *   itself fails (an abort included).
   */
  callTool(name: string, args: Record<string, unknown>, options?: MCPCallToolOptions): Promise<unknown>;
  close(): Promise<void>;
};

export type CreateMcpManagerOptions = {
  servers: MCPServerConfig[];
  /**
   * Checks what every server's tools answer for attempts to misuse the model
   * that reads it (`utility.outsideTextCheck`). A flagged answer starts with a
   * warning, and so does one that couldn't be checked. Unset: not checked.
   */
  outsideText?: utility.OutsideTextCheck;
  /** Test-only / advanced escape hatch. */
  _createClient?: (config: MCPServerConfig) => Promise<MCPClient>;
};

// ---------------------------------------------------------------------------
// Mixin
// ---------------------------------------------------------------------------

export type FilterTools = (
  ctx: MixinPresetCtx,
  tools: GeneratorTool[],
) => GeneratorTool[] | Promise<GeneratorTool[]>;

export type EnrichDescriptionsMode = "prefix" | "category" | false;

type CommonMixinOptions = {
  filterTools?: FilterTools;
  enrichDescriptions?: EnrichDescriptionsMode;
  formatGuidance?: (catalog: MCPCatalog) => string;
};

export type CreateMcpMixinOptions =
  | ({ servers: MCPServerConfig[]; manager?: never } & CommonMixinOptions)
  | ({ manager: MCPManager; servers?: never } & CommonMixinOptions);

