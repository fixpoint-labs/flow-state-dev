// BP-031.
/**
 * `projectMcpTools()`: the MCP servers a coding run on a project gets, as
 * tools relayed through FSD's own connection.
 *
 * Three parties each decide one thing. The host decides which servers exist
 * and where they live (`servers`: a name, an HTTP address, and optionally the
 * environment variable that seeds the operator's key). A project names some
 * of them (`mcpServers` on its row). Each user sets their own key
 * (`mcp-credentials/*`, at user scope), and a run uses its owner's.
 *
 * Per run, the resolver finds the run's project and owner with the same
 * reader and lookup `projectWorkspace()` uses (`run-project.ts`), so the servers and the
 * checkout always come from one read of stored, server-written data, never a
 * task's payload or a prompt. It then connects to each named server
 * with the owner's key through one `createMcpManager` (FSD's only MCP client),
 * and answers each connected server as its tools: a name, a description, the
 * input JSON Schema and a `call` that goes through that connection. The shape
 * is `claudeCodeAgent`'s `mcpTools` answer, matched structurally.
 *
 * **The key is never handed to the run.** It goes into the connection's
 * headers and nowhere else: not in the answer, not in a notice, not in a log,
 * not in a failed call's message (the server's address is taken out of it too).
 *
 * **A server it can't have is skipped and said.** A name the host no longer
 * offers, an owner with no key, or a connection that fails each leaves that
 * server out, and the run's session gets a status line naming the server and
 * why, never its address or a header. A refused lookup answers no servers and
 * says nothing: the run source refuses the same run, before anything runs.
 *
 * Read fresh on every call, so a list or a key changed between two attempts
 * applies to the second.
 */

import type { BlockContext } from "@flow-state-dev/core/types";
import type { HarnessCallbackContext } from "@flow-state-dev/core/harness";
import {
  createMcpManager,
  redactSecrets,
  type CreateMcpManagerOptions,
  type MCPCallToolOptions,
  type MCPCatalogTool,
  type MCPClient,
  type MCPServerConfig
} from "@flow-state-dev/tools/mcp";
import { isMcpServerName } from "./mcp-server-name";
import { MCP_CREDENTIALS_RESOURCE, type McpCredential } from "./mcp-credentials";
import { collectionAt, type MissingCollection } from "@flow-state-dev/core/helpers";
import { runProjectOf, type RunProject, type RunProjectLookup } from "./run-project";
import { errorText } from "@flow-state-dev/core/helpers";
import { FlowError } from "@flow-state-dev/core";

/** One MCP server a host offers: its HTTP address, and the variable that seeds the operator's key. */
export interface ProjectMcpServerConfig {
  /** The server's Streamable HTTP address, `https://…` (or `http://…`). */
  url: string;
  /**
   * An environment variable holding a key for the host's operator identity,
   * read only for that user and only while they have no stored key. For runs
   * nobody is at the keyboard for (a goal check, CI).
   */
  seedEnv?: string;
  /**
   * How long one call to this server, and connecting to it, may take, in
   * milliseconds. Default 60s; `false` for no limit. See `MCPServerConfig.timeoutMs`.
   */
  timeoutMs?: number | false;
}

/** The servers a host offers, by name. */
export type ProjectMcpServers = Readonly<Record<string, ProjectMcpServerConfig>>;

/** One tool relayed to a run: what an in-process MCP server lists and calls. */
export interface RelayedMcpTool {
  /** The tool's name on its server, unprefixed (`get_issue`). */
  name: string;
  description: string;
  /** The tool's input JSON Schema, as the server published it. */
  inputSchema: Record<string, unknown>;
  /** Call it through FSD's connection; resolves to the server's answer. */
  call(args: Record<string, unknown>, options: { signal?: AbortSignal }): Promise<unknown>;
}

/** One relayed server: its tools, and how to close its connection when the run ends. */
export interface RelayedMcpServer {
  tools: RelayedMcpTool[];
  close(): Promise<void>;
}

/** Options for {@link projectMcpTools}. */
export interface ProjectMcpToolsOptions {
  /** The host's operator user id: the one user a server's `seedEnv` stands in for. */
  operator?: string;
  /** Where `seedEnv` is read from, on each call. Default `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Test-only: how a server's client is made. Default: the tools manager's own. */
  _createClient?: (config: MCPServerConfig) => Promise<MCPClient>;
}

/**
 * The resolver a coding harness calls once per run, with that run's context
 * only, and what a harness that takes no relayed tools asks instead.
 */
export interface ProjectMcpToolsResolver {
  (ctx: HarnessCallbackContext): Promise<Record<string, RelayedMcpServer>>;
  /**
   * The servers the run's project names, without reading a key or
   * connecting: for a harness that can't take relayed tools, to say in the
   * run's session which it runs without. `[]` when the lookup refuses.
   */
  named(ctx: HarnessCallbackContext): Promise<string[]>;
}

/** An environment variable's name: upper-case letters, digits and underscores. */
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

/**
 * Build the resolver for a coding harness's per-run MCP tools.
 *
 * The block that calls it must hold `projectWorkspaceMixin(lookup)` and
 * `mcpCredentialsMixin`: the project read and the keys.
 *
 * @param lookup Which project a run works on, as the host says.
 * @param servers The servers the host offers, by name.
 * @param options `operator`, the user `seedEnv` stands in for.
 * @returns A resolver answering `{ [name]: { tools, close } }` for one run,
 *   and its `named`, the servers a run's project names.
 * @throws When built, for a name that isn't a bare name, an address that
 *   isn't an HTTP(S) URL, or a `seedEnv` that isn't a variable name. The
 *   message names the entry, never the address.
 * @example
 *   claudeCodeAgent({
 *     uses: [projectWorkspaceMixin(runProjectLookup), mcpCredentialsMixin],
 *     mcpTools: projectMcpTools(runProjectLookup, { linear: { url: "https://mcp.linear.app/mcp" } }, { operator: "u_ops" }),
 *   });
 */
export function projectMcpTools(
  lookup: RunProjectLookup,
  servers: ProjectMcpServers,
  options: ProjectMcpToolsOptions = {}
): ProjectMcpToolsResolver {
  checkProjectMcpServers(servers, "projectMcpTools");
  const resolve = async (ctx: HarnessCallbackContext): Promise<Record<string, RelayedMcpServer>> => {
    const plan = await planProjectMcp(lookup, servers, options, ctx, missingKeys);
    if (plan === undefined) return {};
    const say = (message: string) => ctx.emit.status(message, { transient: false });
    for (const { name, why } of plan.skipped) {
      say(
        why === "not-offered"
          ? `This run goes without MCP server "${name}": the project names it, and this server no longer offers it.`
          : `This run goes without MCP server "${name}": ${plan.owner}'s key for it isn't set. ` +
              `Set it in Settings, and the next run gets it.`
      );
    }
    if (plan.configs.length === 0) return {};

    const connection = await connectProjectMcp(servers, plan, options);
    for (const { name, reason } of connection.failed) {
      say(`This run goes without MCP server "${name}": FSD couldn't connect to it (${reason}).`);
    }
    const answer: Record<string, RelayedMcpServer> = {};
    for (const server of connection.servers) {
      answer[server.name] = {
        tools: server.tools.map((tool) => ({
          name: tool.originalName,
          description: tool.description,
          inputSchema: tool.jsonSchema,
          call: tool.call
        })),
        close: connection.close
      };
    }
    if (connection.servers.length === 0) await connection.close();
    return answer;
  };
  return Object.assign(resolve, {
    named: async (ctx: HarnessCallbackContext) => {
      const found = await runProjectOf(ctx, lookup);
      return found.kind === "refused" ? [] : [...found.project.mcpServers];
    }
  });
}

/**
 * What one run's or conversation's project lets it connect to: each named
 * server the host offers and the owner has a key for, as a connection config
 * carrying that key, and each one left out and why.
 */
export interface ProjectMcpPlan {
  /** The project, as `runProjectOf` found it. */
  readonly project: RunProject["project"];
  readonly visibility: RunProject["visibility"];
  /** Whose keys these are: the request's resolved user, a member of the project. */
  readonly owner: string;
  /** One config per server to connect to, its `Authorization` header holding the owner's key. */
  readonly configs: readonly MCPServerConfig[];
  /** The keys in `configs`: what a message is scrubbed of. Never emitted. */
  readonly secrets: readonly string[];
  /** The servers the project names that are left out: not offered by this host, or no key. */
  readonly skipped: ReadonlyArray<{ readonly name: string; readonly why: "not-offered" | "no-key" }>;
}

// BP-031.
/**
 * Plan the connections for one run or conversation: find its project and
 * owner with `runProjectOf` (stored, server-written data only), then
 * pair each server the project names with the owner's key (or the
 * operator's `seedEnv`).
 *
 * The block asking must hold `projectWorkspaceMixin(lookup)` and
 * `mcpCredentialsMixin`.
 *
 * @returns The plan, or `undefined` when the lookup refuses or the project
 *   names no server: nothing to connect and nothing to say.
 */
export async function planProjectMcp(
  lookup: RunProjectLookup,
  servers: ProjectMcpServers,
  options: Pick<ProjectMcpToolsOptions, "operator" | "env">,
  ctx: BlockContext,
  missing: MissingCollection
): Promise<ProjectMcpPlan | undefined> {
  const found = await runProjectOf(ctx, lookup);
  if (found.kind === "refused") return undefined;
  const named = found.project.mcpServers;
  if (named.length === 0) return undefined;

  const env = options.env ?? process.env;
  const keys = collectionAt<McpCredential>(ctx, MCP_CREDENTIALS_RESOURCE, missing);
  const configs: MCPServerConfig[] = [];
  const secrets: string[] = [];
  const skipped: Array<{ name: string; why: "not-offered" | "no-key" }> = [];
  for (const name of named) {
    const entry = Object.hasOwn(servers, name) ? servers[name] : undefined;
    if (entry === undefined) {
      skipped.push({ name, why: "not-offered" });
      continue;
    }
    const stored = (await keys.getOptional(name))?.state.value;
    const seeded = found.owner === options.operator && entry.seedEnv !== undefined ? env[entry.seedEnv] : undefined;
    const key = stored !== undefined && stored !== "" ? stored : seeded !== undefined && seeded !== "" ? seeded : undefined;
    if (key === undefined) {
      skipped.push({ name, why: "no-key" });
      continue;
    }
    secrets.push(key);
    configs.push({
      name,
      transport: { type: "http", url: entry.url, headers: { Authorization: `Bearer ${key}` } },
      ...(entry.timeoutMs === undefined ? {} : { timeoutMs: entry.timeoutMs })
    });
  }
  return { project: found.project, visibility: found.visibility, owner: found.owner, configs, secrets, skipped };
}

/** One connected tool: the catalog entry, and a call whose failure is scrubbed of the address and keys. */
export interface ProjectMcpTool extends MCPCatalogTool {
  /** With the reading block's `ctx`, the answer is checked as outside text; a relay to a coding run passes none. */
  call(args: Record<string, unknown>, options: MCPCallToolOptions): Promise<unknown>;
}

/** A plan's connections: the servers that connected, those that didn't and why, and one close for all. */
export interface ProjectMcpConnection {
  readonly servers: ReadonlyArray<{ readonly name: string; readonly tools: readonly ProjectMcpTool[] }>;
  /** Each server that failed to connect, its reason scrubbed of the address and keys. */
  readonly failed: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
  close(): Promise<void>;
}

/**
 * Connect a plan's servers through one `createMcpManager` (FSD's only MCP
 * client). A failed call's message, and a failed connection's reason, have
 * the server's address and every key in the plan taken out.
 */
export async function connectProjectMcp(
  servers: ProjectMcpServers,
  plan: ProjectMcpPlan,
  { outsideText, _createClient }: Pick<CreateMcpManagerOptions, "outsideText" | "_createClient"> = {}
): Promise<ProjectMcpConnection> {
  const manager = createMcpManager({ servers: [...plan.configs], outsideText, ...(_createClient === undefined ? {} : { _createClient }) });
  await manager.getTools();
  const connected: Array<{ name: string; tools: ProjectMcpTool[] }> = [];
  const failed: Array<{ name: string; reason: string }> = [];
  for (const server of manager.getCatalog().servers) {
    const hidden = [servers[server.name]?.url, ...plan.secrets];
    if (server.status !== "connected") {
      failed.push({ name: server.name, reason: scrub(server.error, hidden) });
      continue;
    }
    connected.push({
      name: server.name,
      tools: server.tools.map((tool) => ({
        ...tool,
        // A failed call's message reaches the run and its session: the address and keys are taken out first.
        call: (args, options) =>
          manager.callTool(tool.name, args, options).catch((error: unknown) => {
            const message = scrub(errorText(error), hidden);
            // Keep a FlowError's code and retry mark: a timed-out call may have written, and must not be retried.
            throw error instanceof FlowError
              ? new FlowError(message, { code: error.code, retryable: error.retryable })
              : new Error(message);
          })
      }))
    });
  }
  return { servers: connected, failed, close: () => manager.close() };
}

/** Refuse a host's server config that no run could use, naming the entry, never the address. */
export function checkProjectMcpServers(servers: ProjectMcpServers, caller: string): void {
  for (const [name, entry] of Object.entries(servers)) {
    const at = `${caller}: server "${isMcpServerName(name) ? name : "(invalid name)"}"`;
    if (!isMcpServerName(name)) {
      throw new Error(`${at}: a server is named by lowercase letters, digits and hyphens, such as "linear".`);
    }
    let url: URL | undefined;
    try {
      url = new URL(entry.url);
    } catch {
      url = undefined;
    }
    if (url === undefined || (url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== "") {
      throw new Error(`${at}: its url must be an http(s) address with no user or password in it.`);
    }
    if (entry.seedEnv !== undefined && !ENV_NAME.test(entry.seedEnv)) {
      throw new Error(`${at}: its seedEnv must be an environment variable's name, such as LINEAR_MCP_API_KEY.`);
    }
  }
}

/** A failure's reason, connecting or calling, with the address and any key taken out. */
function scrub(reason: string | undefined, secrets: readonly (string | undefined)[]): string {
  return redactSecrets(reason ?? "no reason given", secrets);
}

/** The block resolving a run's tools lacks the keys: name the mixin that installs them. */
const missingKeys = (accessor: string) =>
  `projectMcpTools: the block resolving a run's MCP tools does not hold "${accessor}". ` +
  `Pass mcpCredentialsMixin (and projectWorkspaceMixin) on its \`uses\`.`;
