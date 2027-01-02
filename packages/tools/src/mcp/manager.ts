/**
 * MCP manager — lazy connection to configured servers, tool caching, catalog,
 * a call path for one tool by its namespaced name, and idempotent close.
 * Per-server connection errors are isolated so one failed server does not
 * prevent others from loading.
 *
 * FSD's one MCP client: a generator's tools (`createMcpMixin`) and the
 * tools relayed to a coding run (`callTool` + the catalog's `jsonSchema`)
 * both go through it.
 */
import { FlowError, handler, type utility } from "@flow-state-dev/core";
import type { GeneratorTool } from "@flow-state-dev/core";
import { z } from "zod";
import { MCP_TOOL_META, type MCPToolMeta, type AiSdkMcpTool } from "./types";
import type {
  CreateMcpManagerOptions,
  MCPCallToolOptions,
  MCPCatalog,
  MCPCatalogServer,
  MCPCatalogTool,
  MCPClient,
  MCPManager,
  MCPServerConfig,
} from "./types";
import { errorText, withDeadline } from "@flow-state-dev/core/helpers";
import { withMcpWarning } from "../outside-text";

/** A server's limit when its config sets none: the MCP TypeScript SDK's own request default. */
const DEFAULT_TIMEOUT_MS = 60_000;

type ServerEntry = {
  config: MCPServerConfig;
  status: "pending" | "connected" | "errored";
  error?: string;
  tools: GeneratorTool[];
  catalogTools: MCPCatalogTool[];
  /** Each tool as its server's client returned it, by original name: what `callTool` executes. */
  clientTools: Record<string, AiSdkMcpTool>;
  close?: () => Promise<void>;
};

const passthroughSchema = z.record(z.unknown());

/**
 * Convert a single MCP tool definition into a framework handler block.
 *
 * Two post-construction mutations are deliberate:
 *   1. `inputSchema` is overridden with the MCP tool's native AI-SDK
 *      `jsonSchema()` wrapper (when provided) so the AI SDK can consume it
 *      directly without our passthrough Zod schema being in the way.
 *   2. The `MCP_TOOL_META` symbol-keyed marker is attached so mixin-level
 *      filters can identify MCP-origin tools without parsing tool names.
 *      This marker is invisible to the rest of the framework.
 *
 * The MCP server is authoritative for argument validation on the execute
 * path; our passthrough schema is only a permissive framework-level fallback.
 */
function mcpToolToHandler(
  serverName: string,
  originalName: string,
  mcpTool: AiSdkMcpTool,
  outsideText: utility.OutsideTextCheck | undefined,
  config: MCPServerConfig,
): GeneratorTool {
  const namespacedName = `mcp__${serverName}__${originalName}`;

  const block = handler({
    name: namespacedName,
    description: mcpTool.description ?? `Tool from MCP server: ${serverName}`,
    inputSchema: passthroughSchema,
    execute: async (input: Record<string, unknown>, ctx) => {
      if (!mcpTool.execute) {
        // Deliberate soft-fail: surface the configuration issue to the model as a
        // tool result rather than throwing. A missing `execute` is an MCP server
        // defect, but for Phase 1 we'd rather keep the flow running than abort.
        return {
          error: `Tool ${originalName} on server ${serverName} does not support execution.`,
        };
      }
      // A person's stop goes to the server's client, which cancels the request.
      const execute = mcpTool.execute;
      return withMcpWarning(outsideText, ctx, namespacedName, async () => execute(input, ctx.signal === undefined ? {} : { abortSignal: ctx.signal }), (message) => withoutConnection(message, config));
    },
  });

  // Override the passthrough Zod schema with the AI SDK jsonSchema() wrapper so
  // the generator's normalizeToolSchema passes it through unmodified. `as any`
  // is needed because the block's `inputSchema` is typed as `typeof passthroughSchema`.
  if (mcpTool.inputSchema !== undefined) {
    (block as any).inputSchema = mcpTool.inputSchema;
  }

  (block as any)[MCP_TOOL_META] = {
    mcp: { server: serverName, originalName },
  } satisfies MCPToolMeta;

  return block;
}

/** The plain JSON Schema behind an AI SDK `jsonSchema()` wrapper, or the value itself when it is one. */
function plainJsonSchema(inputSchema: unknown): Record<string, unknown> {
  const inner =
    typeof inputSchema === "object" && inputSchema !== null && "jsonSchema" in inputSchema
      ? (inputSchema as { jsonSchema: unknown }).jsonSchema
      : inputSchema;
  return typeof inner === "object" && inner !== null && !Array.isArray(inner)
    ? (inner as Record<string, unknown>)
    : { type: "object" };
}

/**
 * `text` with each secret replaced by `…`, longest first so a value and a
 * word inside it both go. Empty secrets are skipped. The one redaction rule
 * for MCP error text: this manager's connection failures and a relay's own.
 *
 * @param text The message to redact.
 * @param secrets Values that must not appear in it, such as a key or an address.
 * @returns The message with every secret taken out.
 */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  return [...new Set(secrets)]
    .filter((secret): secret is string => secret !== undefined && secret.length > 0)
    .sort((a, b) => b.length - a.length)
    .reduce((redacted, secret) => redacted.split(secret).join("…"), text);
}

/**
 * A connection failure's message with the server's header values taken out,
 * so a credential a client echoed in its error never reaches the catalog or a
 * log line. Each value is removed whole, and so is each of its credential
 * words, however short: every word but a leading scheme (`Bearer` in
 * `Bearer <key>`), which is left so the message still reads. What a sign-in
 * holds (`authProvider`) goes too.
 */
async function withoutHeaderValues(message: string, config: MCPServerConfig): Promise<string> {
  const headers = (config.transport as { headers?: Record<string, string> }).headers ?? {};
  const secrets = Object.values(headers).flatMap((value) => {
    const words = value.trim().split(/\s+/);
    return [value, ...(words.length > 1 ? words.slice(1) : words)];
  });
  const tokens = await config.transport.authProvider?.tokens();
  return redactSecrets(message, [...secrets, tokens?.access_token, tokens?.refresh_token]);
}

/** A failed call's message as the outside-text check may read it: without the server's address or its header values. */
async function withoutConnection(message: string, config: MCPServerConfig): Promise<string> {
  return redactSecrets(await withoutHeaderValues(message, config), [config.transport.url]);
}

async function defaultCreateClient(config: MCPServerConfig): Promise<MCPClient> {
  const { createMCPClient } = await import("@ai-sdk/mcp");
  return createMCPClient({
    transport: {
      type: config.transport.type,
      url: config.transport.url,
      headers: config.transport.headers,
      authProvider: config.transport.authProvider,
      fetch: config.transport.fetch,
    },
  }) as unknown as MCPClient;
}

/**
 * Each tool's `execute`, bounded once by the server's limit, so an agent's tool
 * block and `callTool` share one path: the caller's `abortSignal` joined with
 * the deadline goes to the server's client, which cancels the request when it
 * aborts.
 */
function bounded(config: MCPServerConfig, tools: Record<string, AiSdkMcpTool>): Record<string, AiSdkMcpTool> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return Object.fromEntries(
    Object.entries(tools).map(([originalName, tool]) => {
      const execute = tool.execute;
      if (execute === undefined) return [originalName, tool];
      return [
        originalName,
        {
          ...tool,
          execute: (args: unknown, options?: { abortSignal?: AbortSignal }) =>
            withDeadline(
              (signal) => execute(args, signal === undefined ? (options ?? {}) : { ...options, abortSignal: signal }),
              {
                signal: options?.abortSignal,
                timeoutMs,
                label: `tool "mcp__${config.name}__${originalName}"`,
                // The server may already have acted on the call: whether to try again is the model's call.
                onTimeout: (message) => new FlowError(message, { code: "mcp_timeout", retryable: false }),
              },
            ),
        },
      ];
    }),
  );
}

export function createMcpManager(options: CreateMcpManagerOptions): MCPManager {
  const { servers, outsideText, _createClient = defaultCreateClient } = options;
  const entries: ServerEntry[] = servers.map((config) => ({
    config,
    status: "pending",
    tools: [],
    catalogTools: [],
    clientTools: {},
  }));
  let loadPromise: Promise<GeneratorTool[]> | null = null;

  /**
   * Connect and list the server's tools within its limit. A client that
   * arrives after the limit, or whose listing passed it, is closed rather
   * than left open.
   */
  async function open(config: MCPServerConfig): Promise<{ client: MCPClient; tools: Record<string, AiSdkMcpTool> }> {
    return withDeadline(
      async (signal) => {
        const client = await _createClient(config);
        const closeIfLate = () => void client.close().catch(() => {});
        if (signal?.aborted === true) {
          closeIfLate();
          throw signal.reason;
        }
        signal?.addEventListener("abort", closeIfLate, { once: true });
        try {
          return { client, tools: await client.tools() };
        } finally {
          signal?.removeEventListener("abort", closeIfLate);
        }
      },
      { timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS, label: `MCP server "${config.name}"` },
    );
  }

  async function connect(entry: ServerEntry): Promise<void> {
    const { client, tools } = await open(entry.config);
    const mcpTools = bounded(entry.config, tools);
    const handlers: GeneratorTool[] = [];
    const catalog: MCPCatalogTool[] = [];
    for (const [originalName, mcpTool] of Object.entries(mcpTools)) {
      handlers.push(mcpToolToHandler(entry.config.name, originalName, mcpTool, outsideText, entry.config));
      catalog.push({
        name: `mcp__${entry.config.name}__${originalName}`,
        originalName,
        ...(mcpTool.title === undefined ? {} : { title: mcpTool.title }),
        description: mcpTool.description ?? `Tool from MCP server: ${entry.config.name}`,
        readOnly: mcpTool.metadata?.annotations?.readOnlyHint === true,
        inputSchema: mcpTool.inputSchema,
        jsonSchema: plainJsonSchema(mcpTool.inputSchema),
      });
    }
    entry.tools = handlers;
    entry.catalogTools = catalog;
    entry.clientTools = mcpTools;
    entry.close = () => client.close();
    entry.status = "connected";
  }

  async function loadAll(): Promise<GeneratorTool[]> {
    await Promise.allSettled(
      entries.map(async (entry) => {
        try {
          await connect(entry);
        } catch (err) {
          const message = await withoutHeaderValues(errorText(err), entry.config);
          entry.status = "errored";
          entry.error = message;
          console.warn(`[mcp] Failed to connect to "${entry.config.name}": ${message}`);
        }
      }),
    );
    return entries.flatMap((entry) => entry.tools);
  }

  return {
    async getTools() {
      if (entries.length === 0) return [];
      if (!loadPromise) loadPromise = loadAll();
      return loadPromise;
    },

    getCatalog(): MCPCatalog {
      const catalogServers: MCPCatalogServer[] = entries.map((entry) => ({
        name: entry.config.name,
        metadata: {
          description: entry.config.description,
          whenToUse: entry.config.whenToUse,
          examples: entry.config.examples,
          category: entry.config.category,
        },
        status: entry.status,
        error: entry.error,
        tools: entry.catalogTools,
      }));
      return { servers: catalogServers };
    },

    getConnectedServerNames(): string[] {
      return entries.filter((e) => e.status === "connected").map((e) => e.config.name);
    },

    getServerConfigs(): MCPServerConfig[] {
      return entries.map((e) => e.config);
    },

    async callTool(name: string, args: Record<string, unknown>, options: MCPCallToolOptions = {}): Promise<unknown> {
      if (entries.length > 0) {
        if (!loadPromise) loadPromise = loadAll();
        await loadPromise;
      }
      for (const entry of entries) {
        if (entry.status !== "connected") continue;
        const prefix = `mcp__${entry.config.name}__`;
        if (!name.startsWith(prefix)) continue;
        const tool = entry.clientTools[name.slice(prefix.length)];
        if (tool === undefined) continue;
        const { execute } = tool;
        if (!execute) throw new Error(`Tool ${name} on server ${entry.config.name} does not support execution.`);
        options.signal?.throwIfAborted();
        const call = async () => execute(args, options.signal === undefined ? {} : { abortSignal: options.signal });
        return options.ctx === undefined ? call() : withMcpWarning(outsideText, options.ctx, name, call, (message) => withoutConnection(message, entry.config));
      }
      throw new Error(`No connected MCP server has a tool named ${name}.`);
    },

    async close(): Promise<void> {
      await Promise.allSettled(entries.map((e) => e.close?.()));
      for (const entry of entries) {
        entry.status = "pending";
        entry.error = undefined;
        entry.tools = [];
        entry.catalogTools = [];
        entry.clientTools = {};
        entry.close = undefined;
      }
      loadPromise = null;
    },
  };
}
