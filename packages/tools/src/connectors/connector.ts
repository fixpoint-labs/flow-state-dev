/**
 * `defineConnector`: an outside service's MCP server as tools for a teammate, each held to what the
 * user set for it. A tool the server marks as reading runs by itself, any other asks the user first,
 * and the user can change that for each one, or turn it off.
 */
import { Validator, type Schema, type SchemaDraft } from "@cfworker/json-schema";
import { defineMixin, FlowError, handler, utility, type DefinedMixin, type GeneratorTool } from "@flow-state-dev/core";
import { logicalBlockIdOf } from "@flow-state-dev/core/internal";
import type { BlockContext, DeclaredResourceEntry } from "@flow-state-dev/core/types";
import { createMcpManager, getMcpToolMeta, MCP_TOOL_META, type MCPManager, type MCPTransportConfig } from "../mcp";
import { answered, waitOnUser, askedName, chosenPermission, connectorResources, endCall, freshRecordOf, recordOf, type ConnectorRecord, type ToolPermission } from "./permissions";

type Args = Record<string, unknown>;

/** One call of a tool, as a connector's own `run` is given it. The user has let it through. */
export interface ConnectorCall {
  readonly ctx: BlockContext;
  /** The same each time this call runs, and another for each other call. */
  readonly id: string;
  /** Whether the user approved this call, rather than letting every one through. */
  readonly approved: boolean;
  /** Calls the tool on the service, and answers what it answered. */
  readonly send: (args: Args) => Promise<unknown>;
}

/** What a connector says about one of the service's tools. */
export interface ConnectorToolOptions {
  /** Until the user sets another. Default: `allow` for a tool the service says only reads, else `ask`. */
  readonly permission?: ToolPermission;
  /** What the approval shows, as Markdown. Everything that is sent must be in it. Default: every argument, as sent. */
  readonly prompt?: (args: Args, ctx: BlockContext) => Promise<string> | string;
  /** Runs in place of the plain call, only once it is let through. */
  readonly run?: (args: Args, call: ConnectorCall) => Promise<unknown>;
  /** The JSON Schema of what the model gives, from the service's own. An argument added here never reaches the service unless `run` sends it. */
  readonly inputSchema?: (own: Args) => Args;
}

export interface ConnectorOptions {
  /** Its key, and the server part of each tool's name (`mcp__<name>__<tool>`): letters, digits and dashes. */
  readonly name: string;
  /** The service's name, as people read it. */
  readonly title: string;
  /** The service's MCP server. Unset while there is no key for it: the connector then has no tools, and says why. */
  readonly server: MCPTransportConfig | undefined;
  /** The tools it offers, by the service's own names. Default: all of them. */
  readonly tools?: Readonly<Record<string, ConnectorToolOptions>>;
  /** What the tools' own `run` and `prompt` read and write. */
  readonly resources?: Readonly<Record<string, DeclaredResourceEntry>>;
}

/** One tool, as a settings page shows it. */
export interface ConnectorTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly permission: ToolPermission;
}

export type ConnectorStatus = "no-key" | "connecting" | "connected" | "failed";

const CONNECTOR = Symbol.for("fsdev.connector");

export interface Connector {
  readonly [CONNECTOR]: true;
  readonly name: string;
  readonly title: string;
  /**
   * Its tools, off until a worker's file picks them (`mixins: { <name>: [tools] }`), so a kit gives
   * it to every worker (`workforce.slots.uses`) and one teammate has it.
   */
  readonly mixin: DefinedMixin;
  /** The service's own client, for a connector's own screens. Unset with no key. Its calls ask nobody. */
  readonly server: MCPManager | undefined;
  /** How the connection stands, without waiting on it: a first look starts it. */
  readonly look: (ctx: BlockContext) => { status: ConnectorStatus; problem: string | null; tools: ConnectorTool[] };
  /** Connect if it isn't, trying again after a failure. Answers what is wrong, or undefined. */
  readonly connect: () => Promise<string | undefined>;
}

/** Whether `value` is what {@link defineConnector} returns, also one built with another copy of this package. */
export const isConnector = (value: unknown): value is Connector => typeof value === "object" && value !== null && (value as Partial<Connector>)[CONNECTOR] === true;

/** The check on what the service answers, by the model the team uses for small jobs, then the team's own. It takes no `intent/` name, so each is resolved first. */
const outsideText = {
  warn: async (text, ctx) => {
    const ids = ["intent/utility", "intent/chat"].map((intent) => ctx.resolveModel.resolveId(intent)).filter((id) => !id.startsWith("intent/"));
    return ids.length === 0 ? utility.outsideTextLine({ verdict: "unchecked" }) : utility.outsideTextCheck({ model: [...new Set(ids)] }).warn(text, ctx);
  },
} as Pick<utility.OutsideTextCheck, "warn"> as utility.OutsideTextCheck;

/** `text` in a code block, with a character nobody sees written as its code, so nothing hides from whoever approves. */
function shownWhole(text: string): string {
  const visible = text.replace(/[^\P{C}\n\t]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
  // Longer than any run of backticks inside, so nothing can close the block.
  const fence = "`".repeat(Math.max(2, ...[...visible.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return `${fence}json\n${visible}\n${fence}`;
}

/** `CreateIssue`, `create_issue` → "Create issue". */
const wordsOf = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A "no" to the model that a flow's retries leave alone: trying again could ask the user, or change something, twice. */
const refusal = (message: string, cause?: unknown) => new FlowError(message, { retryable: false, ...(cause === undefined ? {} : { cause }) });

/** The call's id, the same on each try of it and once the user answered. */
function callIdOf(ctx: BlockContext): string {
  const id = logicalBlockIdOf(ctx);
  if (id === undefined) throw refusal("This call can't be told from another, so nothing was sent.");
  return id;
}

/**
 * What is wrong with `args` by the JSON Schema the model was given, or undefined. The `additionalProperties`
 * at its top is the MCP client's own, not the service's, so it isn't held against a call. Nor is a `format`, such
 * as `uuid`, which JSON Schema leaves as a note by default: a connector's own `run` may take a wider one. A schema
 * that can't be checked refuses nothing: the service has the last word.
 */
function misfit(schema: Args | undefined, args: Args): string | undefined {
  if (schema === undefined) return undefined;
  const { additionalProperties: _client, ...own } = schema;
  const draft: SchemaDraft = /draft-0?([47])\b/.exec(String(own.$schema))?.[1] as SchemaDraft | undefined ?? (String(own.$schema).includes("2019-09") ? "2019-09" : "2020-12");
  try {
    const { valid, errors } = new Validator(JSON.parse(JSON.stringify(own, (key, value: unknown) => (key === "format" && typeof value === "string" ? undefined : value))) as Schema, draft, false).validate(args);
    return valid ? undefined : errors.slice(0, 10).map(({ instanceLocation, error }) => `- ${instanceLocation}: ${error}`).join("\n");
  } catch {
    return undefined;
  }
}

/** How long a failed connection is left alone by the turns that want its tools: each step of a turn asks for them. */
const RETRY_AFTER_MS = 60_000;

/**
 * A connector for one outside service.
 *
 * @param options Its name, its server, and what is special about any of its tools.
 * @returns What a kit gives `workforce.slots.uses` (its `mixin`) and `connectors.slots.connectors` (itself).
 * @throws When the name can't be part of a tool's name.
 */
export function defineConnector({ name, title, server, tools: picked, resources: own = {} }: ConnectorOptions): Connector {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/i.test(name)) throw new Error(`connector: "${name}" isn't a name of letters, digits and dashes.`);
  const manager = server === undefined ? undefined : createMcpManager({ servers: [{ name, transport: server }], outsideText });
  const resources = { ...own, ...connectorResources };
  const offered = (tool: string) => picked === undefined || Object.hasOwn(picked, tool);
  const optionsOf = (tool: string): ConnectorToolOptions => (picked !== undefined && Object.hasOwn(picked, tool) ? picked[tool]! : {});
  const listed = () => (manager?.getCatalog().servers[0]?.tools ?? []).filter((tool) => offered(tool.originalName));
  const permissionOf = (record: ConnectorRecord, tool: string, readOnly: boolean): ToolPermission => chosenPermission(record, name, tool) ?? optionsOf(tool).permission ?? (readOnly ? "allow" : "ask");

  const problemOf = (): string | undefined => {
    const entry = manager?.getCatalog().servers[0];
    if (entry?.status !== "errored") return undefined;
    // The server's own words stay in the log: they can hold anything.
    return /\b401\b|unauthori[sz]ed|invalid.token/i.test(entry.error ?? "") ? `${title} didn't accept the key.` : `${title} can't be reached.`;
  };
  /** When the last try to connect ended. */
  let triedAt = 0;
  const tryNow = async () => {
    await manager?.getTools();
    triedAt = Date.now();
  };
  let trying: Promise<void> | undefined;
  const load = () => (trying ??= tryNow());
  /** Connects if it isn't, trying a failed one again only when it failed `after` milliseconds ago or more. */
  const connect = async (after = 0): Promise<string | undefined> => {
    if (manager === undefined) return `There is no key for ${title}.`;
    const first = load();
    await first;
    if (problemOf() === undefined || Date.now() - triedAt < after) return problemOf();
    // A failed connection is kept until it is closed. Two callers share one new try.
    if (trying === first) trying = manager.close().then(tryNow);
    await trying;
    return problemOf();
  };

  /** `tool`, held to what the user set for it. */
  const held = (tool: GeneratorTool, own: string, readOnly: boolean): GeneratorTool => {
    const { prompt, run, inputSchema } = optionsOf(own);
    const label = wordsOf(own);
    const given = tool.inputSchema as unknown as { jsonSchema?: Args };
    const schema = inputSchema === undefined ? given : { ...given, jsonSchema: inputSchema(given.jsonSchema ?? { type: "object" }) };
    const guard = handler({
      name: tool.name,
      description: `${tool.description ?? label}${readOnly ? "" : " The user may be asked to approve it first."}`,
      resources,
      execute: async (args: Args, ctx) => {
        const id = callIdOf(ctx);
        const record = await freshRecordOf(ctx);
        const unsure = `${title} didn't confirm this, so it may or may not have been done. Look before asking for it again.`;
        // Sent before, and the app stopped or the time ran out before the service answered: never sent twice.
        if (record.over.includes(id)) throw refusal(unsure);
        const permission = permissionOf(record, own, readOnly);
        // This runs again from the top once the user answers: a call they were asked about still waits for that answer.
        const asked = Object.hasOwn(record.asked, id);
        if (!asked && permission === "off") throw refusal(`The user turned this tool of ${title} off. Nothing was sent.`);
        const asks = asked || permission === "ask";
        // Before the user is asked: a yes to a call the service would refuse is worth nothing. A read nobody is asked about
        // goes as it is, and the service answers for itself.
        const wrong = asked || (readOnly && !asks) ? undefined : misfit(schema.jsonSchema, args);
        if (wrong !== undefined) throw refusal(`${title} doesn't take these arguments, so nothing was sent. Correct them and call it again.\n${wrong}`);
        if (asks) {
          const words = prompt === undefined ? `Use ${title}: ${label}?\n\n${shownWhole(JSON.stringify(args, null, 2))}` : await prompt(args, ctx);
          await waitOnUser(ctx, id, askedName(name, own));
          const answer = await ctx.suspendForUser({ kind: "approval", title: `${title}: ${label}`, prompt: words });
          if (answer.cancelled || !answer.approved) {
            await endCall(ctx, id);
            throw refusal("The user said no. Nothing was sent. Don't ask again.");
          }
          await answered(ctx, id);
        }
        const send = async (sending: Args) => {
          if (readOnly) return manager!.callTool(tool.name, sending, { signal: ctx.signal, ctx });
          if (!(await endCall(ctx, id))) throw refusal(unsure);
          return manager!.callTool(tool.name, sending, { signal: ctx.signal, ctx }).catch((error: unknown) => {
            if (ctx.signal?.aborted) throw error;
            throw refusal(unsure, error);
          });
        };
        return run === undefined ? send(args) : run(args, { ctx, id, approved: asks, send });
      },
    });
    return Object.assign(guard, { inputSchema: schema, [MCP_TOOL_META]: getMcpToolMeta(tool) }) as unknown as GeneratorTool;
  };

  const mixin = defineMixin({
    name,
    resources,
    presets: {
      tools: {
        tools: async (ctx) => {
          if (manager === undefined || (await connect(RETRY_AFTER_MS)) !== undefined) return [];
          const all = await manager.getTools();
          const record = recordOf(ctx);
          const waiting = new Set(Object.values(record.asked));
          return listed().flatMap(({ name: full, originalName, readOnly }) => {
            const tool = all.find((one) => one.name === full);
            // One that is off isn't given at all, and is refused if it is called anyway. While a call of it waits for an
            // answer it is given, so the turn can go on from there; any other call is still refused.
            const left = permissionOf(record, originalName, readOnly) === "off" && !waiting.has(askedName(name, originalName));
            return tool === undefined || left ? [] : [held(tool, originalName, readOnly)];
          });
        },
      },
      default: [],
    },
  }) as unknown as DefinedMixin;

  return {
    [CONNECTOR]: true,
    name,
    title,
    mixin,
    server: manager,
    connect: () => connect(),
    look: (ctx) => {
      if (manager === undefined) return { status: "no-key", problem: null, tools: [] };
      void load();
      const problem = problemOf();
      const record = recordOf(ctx);
      const connected = manager.getCatalog().servers[0]?.status === "connected";
      return {
        status: problem !== undefined ? "failed" : connected ? "connected" : "connecting",
        problem: problem ?? null,
        tools: listed().map((tool) => ({
          name: tool.originalName,
          title: tool.title ?? wordsOf(tool.originalName),
          description: tool.description,
          readOnly: tool.readOnly,
          permission: permissionOf(record, tool.originalName, tool.readOnly),
        })),
      };
    },
  };
}
