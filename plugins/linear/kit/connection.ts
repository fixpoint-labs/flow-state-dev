/** The one connection to Linear's MCP server: which of its tools may be called, and what goes wrong in plain words. */
import { createMcpManager, redactSecrets, type MCPManager } from "@flow-state-dev/tools/mcp";

export const LINEAR = "https://mcp.linear.app/mcp";
export const KEY = "LINEAR_API_KEY";

/** Linear offers many more, deleting and merging among them. Only these are ever called. */
const READS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers"] as const;
const WRITES = ["CreateIssue", "UpdateIssue", "PostComment"] as const;
export type Read = (typeof READS)[number];
export type Write = (typeof WRITES)[number];

const TIMEOUT_MS = 30_000;

/** Something the user or the teammate can act on. Its words never hold the key. */
export class LinearProblem extends Error {
  /** `unsure`: the call may have worked. */
  constructor(message: string, readonly kind: "no-key" | "unreachable" | "refused" | "unsure") {
    super(message);
    this.name = "LinearProblem";
  }
}

const NO_KEY = `There is no Linear key yet. The user adds one under Plugins, Linear, and restarts Workstation. Never ask for the key in a conversation.`;

interface Open {
  readonly manager: MCPManager;
  readonly key: string;
  calls: number;
  done: boolean;
}

export interface Connection {
  readonly host: string;
  readonly hasKey: () => boolean;
  /** Read from Linear. A lost connection is opened again once. */
  read(tool: Read, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>>;
  /** Change something in Linear. Never sent twice: a call that gets no answer throws `unsure`. */
  write(tool: Write, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>>;
}

export function connectTo(address: string): Connection {
  let open: Open | undefined;
  const key = () => process.env[KEY]?.trim() || undefined;

  /** Let a connection go: closed once the calls on it are over, and never used again. */
  const drop = (one: Open) => {
    if (open === one) open = undefined;
    one.done = true;
    if (one.calls === 0) void one.manager.close().catch(() => {});
  };

  const current = async (): Promise<Open> => {
    const now = key();
    if (now === undefined) throw new LinearProblem(NO_KEY, "no-key");
    if (open !== undefined && open.key !== now) drop(open);
    const one = (open ??= {
      manager: createMcpManager({ servers: [{ name: "linear", transport: { type: "http", url: address, headers: { Authorization: `Bearer ${now}` } }, timeoutMs: TIMEOUT_MS }] }),
      key: now,
      calls: 0,
      done: false,
    });
    await one.manager.getTools();
    const [server] = one.manager.getCatalog().servers;
    if (server?.status === "connected") return one;
    // The manager keeps a failed connection, so the next call needs a new one.
    drop(one);
    const said = redactSecrets(server?.error ?? "no answer", [now]).slice(0, 300);
    throw /\b401\b|unauthori[sz]ed|invalid.token/i.test(said)
      ? new LinearProblem("Linear didn't accept the key. The user can make a new one in Linear, save it under Plugins, Linear, and restart Workstation.", "refused")
      : new LinearProblem(`Linear can't be reached: ${said}`, "unreachable");
  };

  const call = async (tool: Read | Write, args: Record<string, unknown>, signal?: AbortSignal) => {
    const one = await current();
    one.calls += 1;
    let answer: { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] };
    try {
      answer = (await one.manager.callTool(`mcp__linear__${tool}`, args, signal === undefined ? {} : { signal })) as typeof answer;
    } catch (error) {
      signal?.throwIfAborted();
      const said = redactSecrets(error instanceof Error ? error.message : String(error), [one.key]).slice(0, 300);
      throw new LinearProblem(`Linear didn't answer: ${said}`, "unreachable");
    } finally {
      one.calls -= 1;
      if (one.done && one.calls === 0) void one.manager.close().catch(() => {});
    }
    const words = redactSecrets((answer.content ?? []).map((part) => part.text ?? "").join("\n"), [one.key]);
    if (answer.isError === true) throw new LinearProblem(`Linear refused that. It answered: ${JSON.stringify(words.slice(0, 500))}`, "refused");
    return (answer.structuredContent ?? {}) as Record<string, unknown>;
  };
  const unanswered = (error: unknown) => error instanceof LinearProblem && error.kind === "unreachable";

  const read: Connection["read"] = async (tool, args, signal) => {
    const before = open;
    try {
      return await call(tool, args, signal);
    } catch (error) {
      if (!unanswered(error)) throw error;
      // Linear ends a connection left alone for hours. One that was open already gets a second try on a new one.
      if (before === undefined) throw error;
      drop(before);
      return call(tool, args, signal);
    }
  };

  return {
    host: new URL(address).host,
    hasKey: () => key() !== undefined,
    read,
    write: async (tool, args, signal) => {
      // An approval can wait for hours. This finds a dead connection before the change is sent.
      await read("GetCurrentUser", {}, signal);
      try {
        return await call(tool, args, signal);
      } catch (error) {
        if (!unanswered(error) && !(signal?.aborted ?? false)) throw error;
        throw new LinearProblem("Linear didn't confirm this in time, so it may or may not have been made. Read the issue before asking for it again.", "unsure");
      }
    },
  };
}
