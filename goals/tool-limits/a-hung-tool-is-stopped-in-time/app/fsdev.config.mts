/**
 * What `fsdev run` loads for the tool-limits goal: one flow, `limits`, and the
 * host that serves it (`buildHost`, which `stop.mts` serves in-process). Each
 * action is a generator on the real AI SDK adapter (`createAiSdkModelResolver`
 * over `@ai-sdk/openai`'s chat model) against the goal's scripted model at
 * `GOAL_MODEL_URL`, with the tool its leg grades:
 *
 * - `mcp-default`, `mcp-own`, `stop`: an MCP server (`createMcpMixin`) at
 *   `GOAL_MCP_URL` that holds every call open; `mcp-default` sets no limit,
 *   the others `timeoutMs: 2000`.
 * - `mcp-connect`: an MCP server whose `tools/list` never answers, `timeoutMs: 2000`.
 * - `mcp-relay`: not a generator. A handler that calls the held tool through
 *   `connectProjectMcp`'s `call`, the relay a coding run's tools go through
 *   (`callTool`), with `timeoutMs: 2000` on the project's server.
 * - `stopped`, `retry`: a counting tool that appends `{ attempt, t }` to
 *   `$GOAL_TMP/ticks.ndjson` every 100ms until its `ctx.signal` aborts, under
 *   `flowTools.defaults.timeoutMs: 1000` (and `retry: { maxAttempts: 3 }` for
 *   `retry`). The flow's tool defaults are read from `GOAL_LEG`, since each leg
 *   is its own process.
 *
 * `GOAL_CONTROL=no-limit` sets `timeoutMs: false` on every MCP server.
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, generator, handler } from "@flow-state-dev/core";
import { createAiSdkModelResolver } from "@flow-state-dev/core/models";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createOpenAI } from "@ai-sdk/openai";
// Not dependencies of `goals`: reached in the tree, as goals/coordinators does for bash.
import { createMcpMixin } from "../../../../packages/tools/src/mcp/index.ts";
import { connectProjectMcp } from "../../../../packages/projects/src/project-mcp-tools.ts";

export function buildHost(extra: Record<string, unknown> = {}) {
  const MODEL_URL = process.env.GOAL_MODEL_URL ?? "";
  const MCP_URL = process.env.GOAL_MCP_URL ?? "";
  if (MODEL_URL === "" || MCP_URL === "") throw new Error("GOAL_MODEL_URL and GOAL_MCP_URL name the goal's local servers");
  const leg = process.env.GOAL_LEG ?? "";
  const noLimit = process.env.GOAL_CONTROL === "no-limit";

  const provider = createOpenAI({ baseURL: `${MODEL_URL}/v1`, apiKey: "goal" });
  const modelResolver = createAiSdkModelResolver((id: string) => provider.chat(id));

  /** A server's own limit, unless the control takes every limit off. */
  const limit = (timeoutMs: number | undefined) => (noLimit ? { timeoutMs: false as const } : timeoutMs === undefined ? {} : { timeoutMs });
  const mcp = (action: string, mode: "hold" | "stuck-list", timeoutMs: number | undefined) =>
    createMcpMixin({ servers: [{ name: "hang", transport: { type: "http", url: `${MCP_URL}/${mode}/${action}` }, ...limit(timeoutMs) }] });

  let attempts = 0;
  const count = handler({
    name: "count",
    description: "Counts until it is told to stop.",
    inputSchema: z.object({}),
    outputSchema: z.object({ counted: z.number() }),
    // Stops only by reading its signal: no timer of its own ends it.
    execute: (_input, ctx) =>
      new Promise((_resolve, reject) => {
        const attempt = ++attempts;
        const file = join(process.env.GOAL_TMP ?? ".", "ticks.ndjson");
        const tick = () => appendFileSync(file, `${JSON.stringify({ attempt, t: Date.now() })}\n`);
        tick();
        const timer = setInterval(tick, 100);
        const stop = () => {
          clearInterval(timer);
          reject(ctx.signal!.reason);
        };
        if (ctx.signal?.aborted) stop();
        else ctx.signal?.addEventListener("abort", stop, { once: true });
      }),
  });

  const relay = handler({
    name: "mcp-relay",
    inputSchema: z.object({ message: z.string() }),
    execute: async (_input, ctx) => {
      const url = `${MCP_URL}/hold/mcp-relay`;
      const servers = { hang: { url, ...limit(2_000) } };
      const config = { name: "hang", transport: { type: "http" as const, url }, ...limit(2_000) };
      const plan = { project: {} as never, visibility: "shared" as never, owner: "goal-user", configs: [config], secrets: [], skipped: [] };
      const connection = await connectProjectMcp(servers, plan);
      try {
        const tool = connection.servers[0]?.tools[0];
        if (tool === undefined) throw new Error(`the relay connected to no tool: ${JSON.stringify(connection.failed)}`);
        return await tool.call({}, { signal: ctx.signal });
      } finally {
        await connection.close();
      }
    },
  });

  const input = z.object({ message: z.string() });
  const shown = { itemVisibility: { client: true, history: true } };
  const chat = (name: string, tool: string, more: Record<string, unknown>) =>
    generator({ name, model: `${tool}.${name}`, inputSchema: input, prompt: "Answer in one sentence.", user: (i: { message: string }) => i.message, ...shown, ...more });

  const toolDefaults =
    leg === "stopped" ? { timeoutMs: 1_000 } : leg === "retry" ? { timeoutMs: 1_000, retry: { maxAttempts: 3, baseDelayMs: 0 } } : undefined;

  const limits = defineFlow({
    kind: "limits",
    ...(toolDefaults === undefined ? {} : { tools: { defaults: toolDefaults } }),
    actions: {
      "mcp-default": chat("mcp-default", "mcp__hang__wait", { uses: [mcp("mcp-default", "hold", undefined)] }),
      "mcp-own": chat("mcp-own", "mcp__hang__wait", { uses: [mcp("mcp-own", "hold", 2_000)] }),
      stop: chat("stop", "mcp__hang__wait", { uses: [mcp("stop", "hold", 2_000)] }),
      "mcp-connect": chat("mcp-connect", "none", { uses: [mcp("mcp-connect", "stuck-list", 2_000)] }),
      "mcp-relay": { block: relay, inputSchema: input },
      stopped: chat("stopped", "count", { tools: [count] }),
      retry: chat("retry", "count", { tools: [count] }),
    },
  } as never)();

  return createFlowState({
    flows: [limits],
    modelResolver,
    stores: { default: { primary: inMemoryStores() } },
    ...extra,
  } as never);
}

export default buildHost();
