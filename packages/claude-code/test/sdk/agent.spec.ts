import { createHash } from "node:crypto";
import { spawn as spawnChild, type ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { mkdir as mkdirAsync, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, win32 } from "node:path";
import { testBlock, createTestContext } from "@flow-state-dev/testing";
import { normalizeResourcePath } from "@flow-state-dev/core/types";
import { isWindowsReservedName } from "@flow-state-dev/core/helpers";
import { CLAUDE_CODE_PASS } from "../../src/sdk/env-pass";
import { harnessEnv, harnessRunNamespace } from "@flow-state-dev/core/harness";
import { defineMixin, handler, isAbortLike, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import {
  abortExitGrace,
  claudeCodeAgent,
  forwardSignalToController,
  CLAUDE_CODE_SESSION_ID_KEY,
  CLAUDE_CODE_AGENT_RUNS_KEY,
} from "../../src/sdk/agent";
import { harnessRunHandleSchema } from "@flow-state-dev/core/harness";
import { createDefaultResolveClaudeCodeAgent } from "../../src/sdk/sdk-client";
import { ClaudeCodeSdkNotInstalledError, ClaudeCodeAgentRunError, ClaudeCodeAgentAbortedError } from "../../src/sdk/errors";
import {
  CLAUDE_CODE_SOURCE,
  type ClaudeCodeAgentHandle,
  type ClaudeCodeSdkMessage,
  type ResolveClaudeCodeAgent,
  type ClaudeCodeQueryOptions,
} from "../../src/sdk/types";

/** Build an async-iterable scripted `query` from a fixed message list. */
function scriptedQuery(
  messages: ClaudeCodeSdkMessage[],
  spy?: (args: { prompt: unknown; options?: ClaudeCodeQueryOptions }) => void,
): ResolveClaudeCodeAgent {
  return () => ({
    query: async function* (args) {
      spy?.(args);
      for (const m of messages) yield m;
    },
  });
}

const RESULT_OK: ClaudeCodeSdkMessage = {
  type: "result",
  subtype: "success",
  result: "final answer",
  session_id: "sess_new",
  usage: { input_tokens: 50, output_tokens: 10 },
  total_cost_usd: 0.01,
};

describe("claudeCodeAgent", () => {
  it("emits message, reasoning, tool_output, and container items in stream order", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "system", subtype: "init", session_id: "sess_new" },
      {
        type: "assistant",
        message: {
          content: [
            { type: "thinking", thinking: "thinking..." },
            { type: "text", text: "working on it" },
            { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
          ],
        },
      },
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      },
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "toolu_agent", name: "Agent", input: { task: "sub" } }],
        },
      },
      {
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_agent", content: "child done" }],
        },
      },
      RESULT_OK,
    ];

    // Whole-message (non-partial) path: the script carries complete content
    // blocks with no stream_event deltas, so partials must be OFF for the
    // text/thinking blocks to surface as items.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(messages),
      includePartialMessages: false,
    });
    const { items, error } = await testBlock(block, { input: { prompt: "do the thing" } });

    expect(error).toBeNull();
    const kinds = items.map((i) => i.type);
    // reasoning + message + tool_output + container appear, in this relative order.
    expect(kinds).toContain("reasoning");
    expect(kinds).toContain("message");
    expect(kinds).toContain("tool_output");
    expect(kinds).toContain("container");

    const reasoningIdx = kinds.indexOf("reasoning");
    const messageIdx = kinds.indexOf("message");
    const toolIdx = kinds.indexOf("tool_output");
    const containerIdx = kinds.indexOf("container");
    expect(reasoningIdx).toBeLessThan(messageIdx);
    expect(messageIdx).toBeLessThan(toolIdx);
    expect(toolIdx).toBeLessThan(containerIdx);

    // tool_output completed with the result.
    const tool = items.find((i) => i.type === "tool_output") as
      | { status: string; output: unknown; toolCall: { name: string } }
      | undefined;
    expect(tool?.status).toBe("completed");
    expect(tool?.output).toBe("ok");
    expect(tool?.toolCall.name).toBe("Bash");
  });

  it("coalesces partial token deltas into the final message text", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
      },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } },
      },
      { type: "result", subtype: "success", result: "Hello", session_id: "sess_x" },
    ];

    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { items, output } = await testBlock(block, { input: { prompt: "hi" } });

    const message = items.find((i) => i.type === "message") as
      | { status: string; content: Array<{ text: string }> }
      | undefined;
    expect(message?.status).toBe("completed");
    expect(message?.content[0].text).toBe("Hello");
    expect((output as ClaudeCodeAgentHandle).finalMessage).toBe("Hello");
  });

  it("emits exactly ONE message item when partials precede the whole assistant message", async () => {
    // Realistic SDK sequence with includePartialMessages ON (the default): the
    // SDK streams text deltas AND then the whole `assistant` message for the
    // same turn. The whole message must NOT produce a second item — the partial
    // stream is the single source of truth; the whole message only closes it.
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
      },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } },
      },
      { type: "assistant", message: { content: [{ type: "text", text: "Hello" }] } },
      RESULT_OK,
    ];

    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { items } = await testBlock(block, { input: { prompt: "hi" } });

    const messageItems = items.filter((i) => i.type === "message");
    expect(messageItems).toHaveLength(1);
    const message = messageItems[0] as { status: string; content: Array<{ text: string }> };
    expect(message.status).toBe("completed");
    expect(message.content[0].text).toBe("Hello");
  });

  it("closes the streaming item on each whole assistant message so two turns stay separate", async () => {
    // Two text turns, each as [delta, whole assistant message]. The whole
    // message of turn 1 must close turn 1's streaming item before turn 2's
    // delta opens a new one — otherwise both turns coalesce into a single item.
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "one" } },
      },
      { type: "assistant", message: { content: [{ type: "text", text: "one" }] } },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "two" } },
      },
      { type: "assistant", message: { content: [{ type: "text", text: "two" }] } },
      RESULT_OK,
    ];

    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { items } = await testBlock(block, { input: { prompt: "hi" } });

    const messageItems = items.filter((i) => i.type === "message") as Array<{
      content: Array<{ text: string }>;
    }>;
    expect(messageItems).toHaveLength(2);
    expect(messageItems.map((m) => m.content[0].text)).toEqual(["one", "two"]);
  });

  it("emits exactly ONE message item on the partials-OFF whole-message path", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "assistant", message: { content: [{ type: "text", text: "just one" }] } },
      RESULT_OK,
    ];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(messages),
      includePartialMessages: false,
    });
    const { items } = await testBlock(block, { input: { prompt: "hi" } });

    const messageItems = items.filter((i) => i.type === "message") as Array<{
      content: Array<{ text: string }>;
    }>;
    expect(messageItems).toHaveLength(1);
    expect(messageItems[0].content[0].text).toBe("just one");
  });

  it("reports a cached run's whole input on the handle, cache reads and writes included", async () => {
    // The handle's `usage` is what a host records as the run's spend when the
    // sign-in bills no dollar cost; dropping the cached part under-reports it.
    const cached: ClaudeCodeSdkMessage = {
      ...RESULT_OK,
      usage: { input_tokens: 5, output_tokens: 10, cache_read_input_tokens: 400, cache_creation_input_tokens: 45 },
    };
    const { output } = await testBlock(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([cached]) }), {
      input: { prompt: "go" },
    });

    expect((output as ClaudeCodeAgentHandle).usage).toEqual({ inputTokens: 450, outputTokens: 10 });
  });

  it("persists the SDK session id and appends the handle after a run", async () => {
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK]) });
    const { state, output } = await testBlock(block, { input: { prompt: "go" } });

    expect(state.session[CLAUDE_CODE_SESSION_ID_KEY]).toBe("sess_new");
    const runs = state.session[CLAUDE_CODE_AGENT_RUNS_KEY] as ClaudeCodeAgentHandle[];
    expect(runs).toHaveLength(1);
    expect(runs[0].sessionId).toBe("sess_new");

    const handle = output as ClaudeCodeAgentHandle;
    expect(handle.source).toBe(CLAUDE_CODE_SOURCE);
    expect(handle.status).toBe("completed");
    expect(handle.resultSubtype).toBe("success");
    expect(handle.usage).toEqual({ inputTokens: 50, outputTokens: 10 });
    expect(handle.cost).toEqual({ usd: 0.01, basis: "reported" });
  });

  it("resumes a prior session id on a second run", async () => {
    const spy = vi.fn();
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy) });
    await testBlock(block, {
      input: { prompt: "again" },
      session: { state: { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" } },
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].options?.resume).toBe("sess_prior");
  });

  it("gives the run its own working directory, resolved per invocation", async () => {
    const spy = vi.fn();
    const seen: string[] = [];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      // A resolver rather than a constant is the shape that matters: one flow
      // build serves every row, so the directory has to be derivable per run.
      // It derives from the CONTEXT — which run this is — and not from anything
      // the caller sent; see the prompt-reachability test below.
      cwd: (ctx) => {
        seen.push(ctx.session.identity.id);
        return `/work/checkouts/${ctx.session.identity.id}`;
      },
    });

    await testBlock(block, { input: { prompt: "FIX-1219" } });

    expect(spy.mock.calls[0][0].options?.cwd).toBe("/work/checkouts/test-session");
    // Called once per invocation — not once at
    // build time, which would make one directory serve every run.
    expect(seen).toEqual(["test-session"]);
  });

  it("installs the mixins it is handed on the block itself", async () => {
    // Without this slot a caller who wants the agent to carry a mixin has
    // to abandon the factory and hand-roll the block. The mixin carries
    // session state rather than tools, because the agent is a handler and
    // tools are a generator-only slot.
    const mixin = defineMixin({
      name: "agent-uses-probe",
      sessionStateSchema: z.object({
        probe: z.string().nullable().default(null),
      }),
    });
    const block = claudeCodeAgent({ uses: [mixin] }) as unknown as {
      config: { uses?: unknown[]; __resolvedMixins?: unknown[] };
    };

    expect(block.config.uses).toEqual([mixin]);
    // Stored is not the same as installed: assert it was actually resolved,
    // which is what a mixin has to be to do anything.
    expect(block.config.__resolvedMixins).toHaveLength(1);
  });

  it("declares no mixins when handed none", async () => {
    // BP-035's off state. Absent must stay absent rather than becoming an
    // empty array — a block that declares an empty mixin set is not the
    // same shape as one that declares none.
    const block = claudeCodeAgent({}) as unknown as {
      config: Record<string, unknown>;
    };

    expect("uses" in block.config).toBe(false);
  });

  it("forwards the run's environment, settings sources and sandbox settings", async () => {
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      settingSources: ["user"],
      env: { PATH: "/usr/bin", CI: "1" },
      sandbox: { enabled: true },
    });

    await testBlock(block, { input: { prompt: "go" } });

    const options = spy.mock.calls[0][0].options;
    expect(options?.settingSources).toEqual(["user"]);
    expect(options?.env).toEqual({ PATH: "/usr/bin", CI: "1" });
    expect(options?.sandbox).toEqual({ enabled: true });
  });

  describe("the system prompt a run starts from", () => {
    // Why this matters: the `claude` CLI starts every run from Claude Code's
    // own prompt, and that prompt is what tells the agent to keep its to-do
    // list. Left absent, the SDK sends an EMPTY custom prompt instead, and the
    // plan record stays empty on every real run. So "omitted" must reach the
    // SDK as the preset, and every value a host chose must reach it untouched.
    const CLAUDE_CODE_PROMPT = { type: "preset", preset: "claude_code" };

    async function promptHandedToSdk(
      options: Partial<Parameters<typeof claudeCodeAgent>[0]>,
      session?: Record<string, unknown>,
    ): Promise<unknown> {
      const spy = vi.fn();
      const block = claudeCodeAgent({
        resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
        ...options,
      });
      await testBlock(block, {
        input: { prompt: "go" },
        ...(session ? { session: { state: session } } : {}),
      });
      return spy.mock.calls[0][0].options?.systemPrompt;
    }

    it("asks for Claude Code's own prompt, nothing appended, when the host gives none", async () => {
      expect(await promptHandedToSdk({})).toEqual(CLAUDE_CODE_PROMPT);
    });

    it("forwards every prompt the host chose exactly as given", async () => {
      const long = "You are a narrow agent. ".repeat(200);
      const preset = { type: "preset" as const, preset: "claude_code" as const, append: "Commit." };
      const blocks = ["static instructions", "session context"];
      // A string still REPLACES Claude Code's prompt: it must not be wrapped
      // into the preset or appended to it.
      expect(await promptHandedToSdk({ systemPrompt: "Be terse." })).toBe("Be terse.");
      expect(await promptHandedToSdk({ systemPrompt: long })).toBe(long);
      // `""` is the spelling of the blank start, and must not read as "absent"
      // and pick up the default.
      expect(await promptHandedToSdk({ systemPrompt: "" })).toBe("");
      expect(await promptHandedToSdk({ systemPrompt: preset })).toBe(preset);
      expect(await promptHandedToSdk({ systemPrompt: blocks })).toBe(blocks);
    });

    it("applies the same rule on every path that reaches the SDK", async () => {
      // One place decides the default, so no path keeps the blank prompt: a
      // detached run resuming an earlier session, an in-session run resuming
      // its own, and a run with recording on or off all get the preset.
      expect(
        await promptHandedToSdk({ detached: true, resume: () => "sess_prev" }),
      ).toEqual(CLAUDE_CODE_PROMPT);
      expect(
        await promptHandedToSdk({}, { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" }),
      ).toEqual(CLAUDE_CODE_PROMPT);
      expect(await promptHandedToSdk({ recordWork: false })).toEqual(CLAUDE_CODE_PROMPT);
      expect(await promptHandedToSdk({ recordWork: true })).toEqual(CLAUDE_CODE_PROMPT);
      // And a host's own value survives each of them unchanged.
      expect(
        await promptHandedToSdk({ detached: true, resume: () => "sess_prev", systemPrompt: "" }),
      ).toBe("");
      expect(
        await promptHandedToSdk({ systemPrompt: "Be terse." }, { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" }),
      ).toBe("Be terse.");
    });
  });

  describe("the tools a run is offered", () => {
    // Why this matters: outside its terminal, Claude Code on its current models
    // offers its to-do tools only when `allowedTools` names one. A run that
    // isn't offered them can't keep a list, so the plan record stays empty
    // however the agent is asked. Every run gets them, whatever list the host
    // passes; a host that wants them off says so in `disallowedTools`.
    const TODO_TOOLS = ["TaskCreate", "TaskUpdate", "TaskGet", "TaskList"];

    async function handedToSdk(options: Partial<Parameters<typeof claudeCodeAgent>[0]>) {
      const spy = vi.fn();
      await testBlock(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy), ...options }), {
        input: { prompt: "go" },
      });
      return spy.mock.calls[0][0].options as { allowedTools?: string[]; disallowedTools?: string[] };
    }

    it("names Claude Code's to-do tools when the host names nothing", async () => {
      expect((await handedToSdk({})).allowedTools).toEqual(TODO_TOOLS);
    });

    it("adds them to the host's own list instead of replacing it, once each", async () => {
      const options = await handedToSdk({ allowedTools: ["Bash(git status)", "TaskCreate"] });
      expect(options.allowedTools).toEqual(["Bash(git status)", "TaskCreate", "TaskUpdate", "TaskGet", "TaskList"]);
    });

    it("adds Grep and Glob too, but only under bypassPermissions, where naming them allows nothing new", async () => {
      // Claude Code offers its search tools outside its terminal only when they are named here.
      // They check paths for permission, so naming them for a host that prompts would approve
      // searches outside the working directory that it would otherwise be asked about.
      expect((await handedToSdk({ permissionMode: "bypassPermissions" })).allowedTools).toEqual([...TODO_TOOLS, "Grep", "Glob"]);
      expect(
        (await handedToSdk({ permissionMode: "bypassPermissions", allowedTools: ["Grep", "Bash"] })).allowedTools,
      ).toEqual(["Grep", "Bash", ...TODO_TOOLS, "Glob"]);
      expect((await handedToSdk({})).allowedTools).toEqual(TODO_TOOLS);
      expect((await handedToSdk({ permissionMode: "default" })).allowedTools).toEqual(TODO_TOOLS);
      expect((await handedToSdk({ permissionMode: "acceptEdits" })).allowedTools).toEqual(TODO_TOOLS);
    });

    it("leaves the host's disallowedTools as the way to turn them off", async () => {
      const options = await handedToSdk({ disallowedTools: ["TaskCreate"] });
      expect(options.disallowedTools).toEqual(["TaskCreate"]);
    });
  });

  it("resolves sandbox settings per run, so they can name the run's own paths", async () => {
    // The settings that confine a run name the directory it works in, and one
    // flow build serves many runs. A build-time constant can say "sandboxed"
    // but not "sandboxed to THIS workspace" — the only form that contains
    // anything.
    const spy = vi.fn();
    const seen: string[] = [];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      sandbox: (ctx) => {
        seen.push(ctx.session.identity.id);
        return { filesystem: { allowWrite: [`/work/${ctx.session.identity.id}`] } };
      },
    });

    await testBlock(block, { input: { prompt: "run-7" } });

    expect(spy.mock.calls[0][0].options?.sandbox).toEqual({
      filesystem: { allowWrite: ["/work/test-session"] },
    });
    expect(seen).toEqual(["test-session"]);
  });

  it("loads no filesystem settings when handed an empty list", async () => {
    // `[]` and absent are DIFFERENT instructions: absent loads every source,
    // `[]` loads none. Passing the option through as `undefined` would collapse
    // the isolating one into the permissive one, silently.
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      settingSources: [],
    });

    await testBlock(block, { input: { prompt: "go" } });

    expect(spy.mock.calls[0][0].options?.settingSources).toEqual([]);
  });

  it("names neither settingSources nor sandbox when they are not set, so the SDK's own defaults stand", async () => {
    // BP-035: the off state. A key present with `undefined` is not the same as
    // an absent key to a callee that checks `in` — and for `settingSources` the
    // difference decides whether the run reads CLAUDE.md out of its workspace.
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
    });

    await testBlock(block, { input: { prompt: "go" } });

    const options = spy.mock.calls[0][0].options ?? {};
    expect("settingSources" in options).toBe(false);
    expect("sandbox" in options).toBe(false);
    // `env` and `settings` are never left to the SDK: its defaults are the
    // server's whole environment and every hook the repository declares.
    expect(options.env).toEqual(harnessEnv({ pass: CLAUDE_CODE_PASS }));
    expect(options.settings).toEqual({ disableAllHooks: true });
  });

  it("resolves a symlinked directory to one physical path for both halves", async () => {
    // `path.resolve` is lexical, so without this the recorder keys the symlink
    // spelling while the spawned SDK process reports the physical path — and
    // the recorder's own divergence check then reads an ordinary write as a
    // contested key, writes a gap, and leaves the row permanently `pending`.
    const base = mkdtempSync(join(tmpdir(), "cwd-symlink-"));
    const real = join(base, "real");
    const link = join(base, "link");
    mkdirSync(real, { recursive: true });
    symlinkSync(real, link);

    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      cwd: () => link,
    });
    await testBlock(block, { input: { prompt: "go" } });

    // The physical directory, which is what the child process will report as
    // its own cwd — so the recorder's keys and the harness's paths agree.
    expect(spy.mock.calls[0][0].options?.cwd).toBe(realpathSync(real));
    expect(spy.mock.calls[0][0].options?.cwd).not.toBe(link);

    rmSync(base, { recursive: true, force: true });
  });

  it("hands back a directory it cannot resolve, rather than dropping it", async () => {
    // Both halves still see ONE value, which is the invariant. An unusable
    // directory is left to fail in the SDK, where the error belongs.
    const spy = vi.fn();
    const missing = join(tmpdir(), `cwd-missing-${Date.now()}`);
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      cwd: () => missing,
    });
    await testBlock(block, { input: { prompt: "go" } });

    expect(spy.mock.calls[0][0].options?.cwd).toBe(missing);
  });

  it("forwards no working directory when none is configured", async () => {
    // §9's first row. Asserted as ABSENT rather than as a default
    // value: handing the SDK an explicit `process.cwd()` would look identical
    // in a passing run and is a different call.
    const spy = vi.fn();
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy) });
    await testBlock(block, { input: { prompt: "go" } });

    expect(spy.mock.calls[0][0].options).not.toHaveProperty("cwd");
  });

  it("forwards an AbortController to query so the SDK run is cancellable", async () => {
    const spy = vi.fn();
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy) });
    await testBlock(block, { input: { prompt: "go" } });

    const controller = spy.mock.calls[0][0].options?.abortController;
    expect(controller).toBeInstanceOf(AbortController);
  });

  it("forwardSignalToController aborts immediately when ctx.signal is already aborted", () => {
    const already = AbortSignal.abort();
    const controller = forwardSignalToController(already);
    expect(controller.signal.aborted).toBe(true);
  });

  it("forwardSignalToController aborts the controller when ctx.signal aborts later", () => {
    const source = new AbortController();
    const controller = forwardSignalToController(source.signal);
    expect(controller.signal.aborted).toBe(false);
    source.abort();
    expect(controller.signal.aborted).toBe(true);
  });

  it("tolerates an absent ctx.signal without throwing", () => {
    const controller = forwardSignalToController(undefined);
    expect(controller.signal.aborted).toBe(false);
  });

  // FIX-1301: a fired deadline must stop the run when `ctx.signal` fires, not
  // when the SDK's own stream eventually settles. The SDK's `abortController`
  // forwarding still tells the vendor to stop (the test above proves it is
  // still wired), but LAB-153's POC found a vendor cancel can wait for its
  // stdout to close, and the Claude Code SDK path has the same shape — so the
  // block must stop WAITING on its own signal rather than on the SDK's
  // generator settling.
  //
  // The block does wait a bounded grace for the vendor's process to exit (see
  // the nested describe below). The vendors in these tests never exit, so they
  // run with a short grace: what they pin is that the bound, not the vendor,
  // decides when the block settles.
  describe("stops on ctx.signal firing, not on the SDK stream settling", () => {
    const shippedGraceMs = abortExitGrace.ms;
    /** A grace far inside each test's 500ms race bound. */
    beforeEach(() => {
      abortExitGrace.ms = 50;
    });
    afterEach(() => {
      abortExitGrace.ms = shippedGraceMs;
    });

    /** A `query` whose generator never advances past its first message, abort
     * or no abort — the fake vendor stream that never closes. */
    function hangingQueryAfterFirstMessage(onFirstMessage: () => void): ResolveClaudeCodeAgent {
      return () => ({
        query: async function* () {
          yield {
            type: "system",
            subtype: "init",
            session_id: "sess_seen_before_abort",
          } as ClaudeCodeSdkMessage;
          onFirstMessage();
          await new Promise(() => {}); // never resolves, abort or not
        },
      });
    }

    /** Races `promise` against a short real-time bound so a hang fails fast
     * with a clear message instead of vitest's own (much longer) test timeout. */
    async function withRaceTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
      const TIMED_OUT = Symbol("timed-out");
      const winner = await Promise.race([
        promise,
        new Promise<typeof TIMED_OUT>((resolve) => setTimeout(() => resolve(TIMED_OUT), ms)),
      ]);
      if (winner === TIMED_OUT) {
        throw new Error(
          `did not settle within ${ms}ms — still waiting on the vendor stream instead of ctx.signal`,
        );
      }
      return winner as T;
    }

    it("rejects promptly with an abort-like error when ctx.signal fires mid-stream", async () => {
      let sawFirstMessage: () => void = () => {};
      const firstMessageSeen = new Promise<void>((resolve) => {
        sawFirstMessage = resolve;
      });
      const block = claudeCodeAgent({
        resolveClaudeAgent: hangingQueryAfterFirstMessage(() => sawFirstMessage()),
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstMessageSeen;
      controller.abort();

      let caught: unknown = null;
      await expect(
        withRaceTimeout(runPromise.catch((err) => {
          caught = err;
          throw err;
        }), 500),
      ).rejects.toBeTruthy();
      expect(isAbortLike(caught)).toBe(true);
    });

    // A host tells a stop from a failure with core's `isAbortLike`, whatever
    // stopped it: harness-manager stops runs with a deadline (a TimeoutError),
    // a plain Error for a steer, and no reason at all. The signal's own reason
    // failed that reader for the first two, so a stopped run read as a broken
    // one, and a harness used as a generator's tool handed the model a failed
    // call instead of stopping it.
    it.each([
      ["no reason", undefined],
      ["a timeout", new DOMException("The deadline passed.", "TimeoutError")],
      ["a plain Error", new Error("[harness-manager] stopped for a steer")],
    ])("throws a stop that is abort-like by core's reader for a stop with %s, naming the session to resume", async (_label, reason) => {
      let sawFirstMessage: () => void = () => {};
      const firstMessageSeen = new Promise<void>((resolve) => {
        sawFirstMessage = resolve;
      });
      const block = claudeCodeAgent({
        resolveClaudeAgent: hangingQueryAfterFirstMessage(() => sawFirstMessage()),
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstMessageSeen;
      controller.abort(reason);
      const caught = await withRaceTimeout(runPromise.then(() => null, (err: unknown) => err), 500);

      expect(isAbortLike(caught)).toBe(true);
      expect(caught).toBeInstanceOf(ClaudeCodeAgentAbortedError);
      expect((caught as ClaudeCodeAgentAbortedError).sessionId).toBe("sess_seen_before_abort");
      expect((caught as ClaudeCodeAgentAbortedError).reason).toBe(controller.signal.reason);
      // The stable code a host that must branch without the class reads.
      expect((caught as ClaudeCodeAgentAbortedError).code).toBe("CLAUDE_CODE_AGENT_ABORTED");
    });

    it("still writes the session id observed before the abort into session state", async () => {
      let sawFirstMessage: () => void = () => {};
      const firstMessageSeen = new Promise<void>((resolve) => {
        sawFirstMessage = resolve;
      });
      const block = claudeCodeAgent({
        resolveClaudeAgent: hangingQueryAfterFirstMessage(() => sawFirstMessage()),
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstMessageSeen;
      controller.abort();
      await withRaceTimeout(runPromise.catch(() => {}), 500);

      expect(
        (runtime.ctx.session.state as Record<string, unknown>)[CLAUDE_CODE_SESSION_ID_KEY],
      ).toBe("sess_seen_before_abort");
    });

    // A host that waits for a person on a tool call (harness-manager's
    // `approveTools`) holds the call and stops the run from inside its feed.
    // That stop is the wait the approval card shows, not a failure: an error
    // item would sit above the card as if the turn broke.
    describe("a stop for a held call", () => {
      /** Runs the block with a feed that answers `decision` and fires the run's stop from inside it. */
      async function runStoppedFromTheFeed(decision: "held" | "deny") {
        const controller = new AbortController();
        const block = claudeCodeAgent({
          resolveClaudeAgent: () => ({
            query: async function* (args) {
              yield { type: "system", subtype: "init", session_id: "sess_held" } as ClaudeCodeSdkMessage;
              await args.options?.canUseTool?.("Bash", { command: "touch marker" }, {});
              await new Promise(() => {}); // the vendor stream never closes on its own
            },
          }),
          onToolApproval: () => {
            controller.abort(new Error("[harness-session] stopped for a tool approval"));
            return decision === "held" ? { decision: "held" } : { decision: "deny", message: "no" };
          },
        });
        const runtime = await createTestContext({ declaredResources: block.declaredResources });
        (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;
        let caught: unknown = null;
        await withRaceTimeout(
          Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never)).catch((err) => {
            caught = err;
          }),
          500,
        );
        return { caught, errors: runtime.getItems().filter((i) => i.type === "error") };
      }

      it("leaves no error item, and still throws the stop with its reason for the host to read", async () => {
        const { caught, errors } = await runStoppedFromTheFeed("held");
        expect(errors).toEqual([]);
        expect(isAbortLike(caught)).toBe(true);
        expect(((caught as ClaudeCodeAgentAbortedError | null)?.reason as Error | undefined)?.message).toBe(
          "[harness-session] stopped for a tool approval",
        );
      });

      it("still shows the error item when the call stopped on was not held", async () => {
        // The control: the same stop after a deny is a stop of a working run.
        const { errors } = await runStoppedFromTheFeed("deny");
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: "ABORT_ERR" });
      });
    });

    // A run stopped right after it starts is the run a host resumes next — and
    // the vendor's process keeps writing that session's transcript for a while
    // after it is told to stop. Settling before it has exited hands the host a
    // session id the vendor cannot find yet ("No conversation found").
    describe("waits, bounded, for the vendor's process to exit before settling", () => {
      /** A `query` shaped like the real SDK on abort: it honors the forwarded
       * `abortController`, but its stream only ends once the process has
       * exited — `lateWriteMs` after the abort, the window in which the
       * transcript is still being written. Never ends without an abort. */
      function vendorStillWritingAfterAbort(lateWriteMs: number) {
        const state = { transcriptComplete: false, sawFirstMessage: Promise.resolve() };
        let sawFirst: () => void = () => {};
        state.sawFirstMessage = new Promise<void>((resolve) => {
          sawFirst = resolve;
        });
        const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
          query: async function* (args) {
            const signal = args.options!.abortController!.signal;
            yield { type: "system", subtype: "init", session_id: "sess_early" } as ClaudeCodeSdkMessage;
            sawFirst();
            await new Promise<void>((resolve) => {
              const exitLater = () =>
                setTimeout(() => {
                  state.transcriptComplete = true;
                  resolve();
                }, lateWriteMs);
              if (signal.aborted) exitLater();
              else signal.addEventListener("abort", exitLater, { once: true });
            });
            throw new DOMException("Claude Code process aborted by user", "AbortError");
          },
        });
        return { state, resolveClaudeAgent };
      }

      it("does not settle an aborted run until the vendor's transcript is complete", async () => {
        abortExitGrace.ms = shippedGraceMs;
        const vendor = vendorStillWritingAfterAbort(100);
        const block = claudeCodeAgent({ resolveClaudeAgent: vendor.resolveClaudeAgent });
        const runtime = await createTestContext({ declaredResources: block.declaredResources });
        const controller = new AbortController();
        (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

        const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
        await vendor.state.sawFirstMessage;
        controller.abort();

        const caught = await withRaceTimeout(
          runPromise.then(
            () => null,
            (err) => err,
          ),
          2_000,
        );
        expect(isAbortLike(caught)).toBe(true);
        // The id the host will resume from is persisted, and by the time the
        // block hands control back the vendor has finished writing it.
        expect(
          (runtime.ctx.session.state as Record<string, unknown>)[CLAUDE_CODE_SESSION_ID_KEY],
        ).toBe("sess_early");
        expect(vendor.state.transcriptComplete).toBe(true);
      });

      it("waits for the process itself, not the SDK stream, which can end while the process is still writing", async () => {
        // The SDK's shutdown is bounded at ~2s: past that its stream ends (and
        // its `return()` resolves) whether or not the process has exited. So
        // this fake ends its stream the moment it is aborted, while the real
        // child process it spawned — through the block's spawn hook, as the
        // SDK does — finishes "writing" 150ms after its stdin closes.
        abortExitGrace.ms = shippedGraceMs;
        const state = { transcriptComplete: false };
        let sawFirst: () => void = () => {};
        const sawFirstMessage = new Promise<void>((resolve) => {
          sawFirst = resolve;
        });
        const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
          query: async function* (args) {
            const opts = args.options!;
            const spawnOptions = {
              command: process.execPath,
              args: [
                "-e",
                "process.stdin.resume(); process.stdin.on('end', () => setTimeout(() => process.exit(0), 150));",
              ],
              env: { ...process.env },
              signal: new AbortController().signal,
            };
            const child = (opts.spawnClaudeCodeProcess?.(spawnOptions) ??
              spawnChild(spawnOptions.command, spawnOptions.args, {
                stdio: ["pipe", "pipe", "pipe"],
              })) as ChildProcess;
            child.once("exit", () => {
              state.transcriptComplete = true;
            });
            const signal = opts.abortController!.signal;
            const aborted = new Promise<void>((resolve) => {
              if (signal.aborted) resolve();
              else signal.addEventListener("abort", () => resolve(), { once: true });
            });
            yield { type: "system", subtype: "init", session_id: "sess_early" } as ClaudeCodeSdkMessage;
            sawFirst();
            await aborted;
            child.stdin!.end(); // what the SDK's close() does first
            throw new DOMException("Claude Code process aborted by user", "AbortError");
          },
        });
        const block = claudeCodeAgent({ resolveClaudeAgent });
        const runtime = await createTestContext({ declaredResources: block.declaredResources });
        const controller = new AbortController();
        (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

        const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
        await sawFirstMessage;
        controller.abort();

        const caught = await withRaceTimeout(
          runPromise.then(
            () => null,
            (err) => err,
          ),
          2_000,
        );
        expect(isAbortLike(caught)).toBe(true);
        expect(state.transcriptComplete).toBe(true);
      });

      it("with no grace, settles on the signal without waiting for the exit", async () => {
        abortExitGrace.ms = 0;
        const vendor = vendorStillWritingAfterAbort(200);
        const block = claudeCodeAgent({ resolveClaudeAgent: vendor.resolveClaudeAgent });
        const runtime = await createTestContext({ declaredResources: block.declaredResources });
        const controller = new AbortController();
        (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

        const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
        await vendor.state.sawFirstMessage;
        controller.abort();

        const caught = await withRaceTimeout(
          runPromise.then(
            () => null,
            (err) => err,
          ),
          100,
        );
        expect(isAbortLike(caught)).toBe(true);
        expect(vendor.state.transcriptComplete).toBe(false);
      });
    });

    it("rejects immediately when ctx.signal is already aborted before the first message", async () => {
      let neverCalled = true;
      const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
        query: async function* () {
          neverCalled = false;
          await new Promise(() => {}); // never resolves
        },
      });
      const block = claudeCodeAgent({
        resolveClaudeAgent,
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = AbortSignal.abort();

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      const caught = await withRaceTimeout(
        runPromise.then(
          () => null,
          (err) => err,
        ),
        500,
      );
      expect(isAbortLike(caught)).toBe(true);
      // Whether the fake generator ever got a chance to run is not the point
      // of this test (queueMicrotask ordering can go either way); the point
      // is that the block does not WAIT for it.
      void neverCalled;
    });

    it("does not double-settle when ctx.signal aborts after the run already completed", async () => {
      const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK]) });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const handle = (await block.config.execute?.(
        { prompt: "go" },
        runtime.ctx as never,
      )) as ClaudeCodeAgentHandle;
      expect(handle.status).toBe("completed");

      const onUnhandledRejection = vi.fn();
      process.on("unhandledRejection", onUnhandledRejection);
      controller.abort();
      // Let any dangling abort listener's rejection surface as an unhandled
      // rejection if it is going to.
      await new Promise((resolve) => setTimeout(resolve, 10));
      process.off("unhandledRejection", onUnhandledRejection);
      expect(onUnhandledRejection).not.toHaveBeenCalled();
    });

    it("stops touching items/records once the abort branch has already torn them down", async () => {
      // A vendor stream that keeps yielding buffered messages for a while
      // AFTER the kill — the interleaving this fix has to survive, not just
      // the "hangs forever" shape above. The second message is held behind a
      // gate the test only opens once the abort branch's own cleanup
      // (`finalizeOpenItems`, session-id persistence) has already run.
      let sawFirstMessage: () => void = () => {};
      const firstMessageSeen = new Promise<void>((resolve) => {
        sawFirstMessage = resolve;
      });
      let releaseSecondMessage: () => void = () => {};
      const canYieldSecondMessage = new Promise<void>((resolve) => {
        releaseSecondMessage = resolve;
      });
      const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
        query: async function* () {
          yield {
            type: "system",
            subtype: "init",
            session_id: "sess_seen_before_abort",
          } as ClaudeCodeSdkMessage;
          sawFirstMessage();
          await canYieldSecondMessage;
          yield {
            type: "assistant",
            message: { content: [{ type: "text", text: "should never surface" }] },
          } as ClaudeCodeSdkMessage;
          await new Promise(() => {}); // then hangs forever
        },
      });

      const block = claudeCodeAgent({
        resolveClaudeAgent,
        includePartialMessages: false,
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstMessageSeen;
      controller.abort();
      await withRaceTimeout(runPromise.catch(() => {}), 500);

      // The abort branch's cleanup has now run. Only NOW let the abandoned
      // loop see the second message.
      releaseSecondMessage();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(runtime.getItems().some((i) => i.type === "message")).toBe(false);
    });

    it("waits for its OWN in-flight item write before finalizing — never leaving an item in_progress or writing a delta after its close", async () => {
      // The gap Bugbot's review named: `raced` was previously checked only
      // BEFORE `emitTranslatedEvent`/`closeStreamingItems`, not after those
      // awaits return, so an abort landing WHILE one of those calls is still
      // resolving let the abort branch's `finalizeOpenItems` run past a
      // `state.message` that hadn't been set yet — and then the abandoned
      // write set it anyway, immediately after, with nobody left to close it.
      //
      // The partials (streaming) path is what exercises this: the first
      // `content_block_delta` opens the message item via a SEQUENCE of
      // `ctx.response.emit` calls (`item.added` → `content.added` →
      // `content.delta`) inside ONE `emitTranslatedEvent` call — held open
      // here by intercepting the FIRST `emit` so the abort fires mid-write.
      const messages: ClaudeCodeSdkMessage[] = [
        {
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
        },
        // A second delta right behind it: with the fix, `raced` stops the
        // loop before this one is ever touched — proving no delta lands
        // after the close, not merely that the first one gets closed.
        {
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } },
        },
      ];
      const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const originalEmit = runtime.response.emit.bind(runtime.response);
      let releaseFirstEmit: () => void = () => {};
      const firstEmitHeld = new Promise<void>((resolve) => {
        releaseFirstEmit = resolve;
      });
      let sawFirstEmit: () => void = () => {};
      const firstEmitStarted = new Promise<void>((resolve) => {
        sawFirstEmit = resolve;
      });
      let emitCount = 0;
      (runtime.response as { emit: typeof originalEmit }).emit = async (event: unknown) => {
        emitCount += 1;
        if (emitCount === 1) {
          sawFirstEmit();
          await firstEmitHeld;
        }
        return originalEmit(event);
      };

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstEmitStarted;
      controller.abort();

      // While OUR OWN write is still held open, the run must not settle —
      // that would mean the abort branch finalized past it, exactly the bug.
      let settledEarly = false;
      runPromise.catch(() => {}).then(() => {
        settledEarly = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(settledEarly).toBe(false);

      releaseFirstEmit();
      const caught = await withRaceTimeout(
        runPromise.then(
          () => null,
          (err) => err,
        ),
        500,
      );
      expect(isAbortLike(caught)).toBe(true);

      // No message item is left `in_progress` — the interrupted write got a
      // terminal `item.done`, not an orphaned open item.
      const messageItems = runtime.getItems().filter((i) => i.type === "message") as Array<{
        status: string;
      }>;
      expect(messageItems.some((i) => i.status === "in_progress")).toBe(false);

      // No `content.delta` was ever written after the item's terminal
      // `item.done` — including the second delta, which never lands at all.
      const events = runtime.response.getEvents();
      const doneIndex = events.findIndex(
        (e) => e.type === "item.done" && (e as { item?: { type?: string } }).item?.type === "message",
      );
      expect(doneIndex).toBeGreaterThan(-1);
      expect(events.slice(doneIndex + 1).some((e) => e.type === "content.delta")).toBe(false);
    });

    it("classifies the abort branch by which racer won, not by the reason's error shape — a TimeoutError reason still gets the in-flight-write wait and a stop error", async () => {
      // A caller-supplied `AbortSignal.timeout(...)` rejects with a
      // `TimeoutError` DOMException, which `isAbortLike` does not recognize
      // (it only matches `AbortError`-shaped reasons). Deciding the abort
      // branch from `isAbortLike(err)` therefore misses this signal
      // entirely — skipping the in-flight-write wait and wrapping the
      // reason as `ClaudeCodeAgentRunError` instead of throwing a stop. The
      // branch must be decided by which racer won
      // (`ctx.signal.aborted`), never by the reason's shape.
      const messages: ClaudeCodeSdkMessage[] = [
        {
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
        },
      ];
      const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      const controller = new AbortController();
      (runtime.ctx as unknown as { signal: AbortSignal }).signal = controller.signal;

      const originalEmit = runtime.response.emit.bind(runtime.response);
      let releaseFirstEmit: () => void = () => {};
      const firstEmitHeld = new Promise<void>((resolve) => {
        releaseFirstEmit = resolve;
      });
      let sawFirstEmit: () => void = () => {};
      const firstEmitStarted = new Promise<void>((resolve) => {
        sawFirstEmit = resolve;
      });
      (runtime.response as { emit: typeof originalEmit }).emit = async (event: unknown) => {
        sawFirstEmit();
        await firstEmitHeld;
        return originalEmit(event);
      };

      const runPromise = Promise.resolve(block.config.execute?.({ prompt: "go" }, runtime.ctx as never));
      await firstEmitStarted;
      const timeoutReason = new DOMException("The operation timed out.", "TimeoutError");
      controller.abort(timeoutReason);

      // While our own write is still held open, the run must not settle —
      // proves the in-flight-write wait still runs for a TimeoutError reason.
      let settledEarly = false;
      runPromise.catch(() => {}).then(() => {
        settledEarly = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(settledEarly).toBe(false);

      releaseFirstEmit();
      const caught = await withRaceTimeout(
        runPromise.then(
          () => null,
          (err) => err,
        ),
        500,
      );

      // A stop, never a ClaudeCodeAgentRunError: abort-like to core's reader
      // though the reason is a TimeoutError, with the caller's own reason on it.
      expect(caught).toBeInstanceOf(ClaudeCodeAgentAbortedError);
      expect(caught).not.toBeInstanceOf(ClaudeCodeAgentRunError);
      expect((caught as ClaudeCodeAgentAbortedError).reason).toBe(timeoutReason);
      expect(isAbortLike(caught)).toBe(true);

      const messageItems = runtime.getItems().filter((i) => i.type === "message") as Array<{
        status: string;
      }>;
      expect(messageItems.some((i) => i.status === "in_progress")).toBe(false);
    });
  });

  it("ends a run by saying how long it took", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(0);
      const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
        query: async function* () {
          vi.setSystemTime((5 * 60 + 24) * 1000);
          yield RESULT_OK;
        },
      });
      const { items } = await testBlock(claudeCodeAgent({ resolveClaudeAgent }), { input: { prompt: "go" } });
      const statuses = items.filter((i) => i.type === "status").map((i) => String((i as { message: string }).message));
      expect(statuses).toContain("Claude Code agent run completed in 5 mins, 24 seconds.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says Claude Code is starting before the SDK has said anything", async () => {
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* () {
        yield RESULT_OK;
      },
    });
    const { items } = await testBlock(claudeCodeAgent({ resolveClaudeAgent }), { input: { prompt: "go" } });
    const statuses = items.filter((i) => i.type === "status").map((i) => String((i as { message: string }).message));
    expect(statuses[0]).toBe("Starting Claude Code…");
  });

  it("clears the starting line once the SDK speaks, so it does not sit beside the answer", async () => {
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* () {
        yield { type: "assistant", message: { content: [{ type: "text", text: "hi" }] } } as ClaudeCodeSdkMessage;
        yield RESULT_OK;
      },
    });
    const { items } = await testBlock(claudeCodeAgent({ resolveClaudeAgent, includePartialMessages: false }), {
      input: { prompt: "go" },
    });
    const statuses = items.filter((i) => i.type === "status").map((i) => String((i as { message: string }).message));
    expect(statuses.slice(0, 2)).toEqual(["Starting Claude Code…", ""]);
  });

  it("routes onToolApproval deny onto canUseTool and emits a status item", async () => {
    let decision: { behavior: string; message?: string } | undefined;
    const messages: ClaudeCodeSdkMessage[] = [RESULT_OK];
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* (args) {
        // Exercise the canUseTool adapter the block built.
        decision = await args.options?.canUseTool?.("Bash", { command: "rm -rf /" }, {});
        for (const m of messages) yield m;
      },
    });

    const block = claudeCodeAgent({
      resolveClaudeAgent,
      onToolApproval: () => ({ decision: "deny", message: "nope" }),
    });
    const { items } = await testBlock(block, { input: { prompt: "danger" } });

    expect(decision).toEqual({ behavior: "deny", message: "nope" });
    const status = items.find(
      (i) => i.type === "status" && String((i as { message: string }).message).includes("Denied tool"),
    );
    expect(status).toBeDefined();
  });

  it("records a held call as waiting on a person, not denied, and stops the turn without running it", async () => {
    // A held call waits for a person's answer outside this run (a manager
    // stops the run and resumes its session after the answer). The SDK must
    // not run it, and the turn must stop rather than go on without it.
    let decision: { behavior: string; message?: string; interrupt?: boolean } | undefined;
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* (args) {
        decision = await args.options?.canUseTool?.("Bash", { command: "touch marker" }, {});
        yield RESULT_OK;
      },
    });

    const block = claudeCodeAgent({
      resolveClaudeAgent,
      onToolApproval: () => ({ decision: "held" }),
    });
    const { items } = await testBlock(block, { input: { prompt: "go" } });

    expect(decision).toMatchObject({ behavior: "deny", interrupt: true });
    const statuses = items
      .filter((i) => i.type === "status")
      .map((i) => String((i as { message: string }).message));
    expect(statuses.some((s) => s.includes("Waiting on approval: Bash"))).toBe(true);
    expect(statuses.some((s) => s.includes("Denied tool"))).toBe(false);
  });

  it("persists approval decisions durably and without dedupe-colliding on repeats", async () => {
    // The SDK calls canUseTool(toolName, input, extra). Approving the SAME tool
    // twice must yield TWO durable (non-transient) decision items — the audit
    // trail must replay, and emit.status's same-string dedupe must not swallow
    // the second identical approval.
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* (args) {
        const extra = { signal: new AbortController().signal };
        await args.options?.canUseTool?.("Bash", { command: "ls" }, extra);
        await args.options?.canUseTool?.("Bash", { command: "pwd" }, extra);
        yield RESULT_OK;
      },
    });

    const block = claudeCodeAgent({
      resolveClaudeAgent,
      onToolApproval: () => ({ decision: "allow" }),
    });
    const { items } = await testBlock(block, { input: { prompt: "go" } });

    const approvals = items.filter(
      (i) =>
        i.type === "status" &&
        String((i as { message: string }).message).includes("Approved tool"),
    ) as Array<{ transient?: boolean }>;
    // Both approvals survive the dedupe and both are durable.
    expect(approvals).toHaveLength(2);
    for (const a of approvals) expect(a.transient).not.toBe(true);
  });

  it("nests a sub-agent's inner items under its container via ownedBy", async () => {
    // A Task/Agent spawn opens a container; the sub-agent's own assistant/tool
    // messages carry parent_tool_use_id = the task's tool_use id. Those inner
    // items must be owned by (nested under) the container, not top-level peers.
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "toolu_task", name: "Task", input: { task: "sub" } }],
        },
      },
      // Inner assistant text produced inside the sub-agent loop.
      {
        type: "assistant",
        parent_tool_use_id: "toolu_task",
        message: { content: [{ type: "text", text: "sub result" }] },
      },
      // Inner tool call + result inside the sub-agent loop.
      {
        type: "assistant",
        parent_tool_use_id: "toolu_task",
        message: {
          content: [{ type: "tool_use", id: "toolu_inner", name: "Read", input: { path: "a" } }],
        },
      },
      {
        type: "user",
        parent_tool_use_id: "toolu_task",
        message: { content: [{ type: "tool_result", tool_use_id: "toolu_inner", content: "ok" }] },
      },
      // The sub-agent returns: closes the container.
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "toolu_task", content: "done" }] },
      },
      RESULT_OK,
    ];

    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(messages),
      includePartialMessages: false,
    });
    const { items } = await testBlock(block, { input: { prompt: "spawn" } });

    const container = items.find((i) => i.type === "container") as
      | { id: string; blockName?: string; label?: string; startedAt?: number; provenance: { blockInstanceId: string } }
      | undefined;
    expect(container).toBeDefined();
    // Ownership keys off the container's provenance.blockInstanceId, not its item id.
    const ownerId = container!.provenance.blockInstanceId;
    expect(ownerId).not.toBe(container!.id);

    const innerMessage = items.find((i) => i.type === "message") as
      | { ownedBy?: string }
      | undefined;
    const innerTool = items.find((i) => i.type === "tool_output") as
      | { ownedBy?: string }
      | undefined;
    expect(innerMessage?.ownedBy).toBe(ownerId);
    expect(innerTool?.ownedBy).toBe(ownerId);
    // The closed container preserves its identifying fields (not blockName "agent").
    expect(container!.blockName).toBe("Task");
    expect(container!.label).toBe("Sub-agent: Task");
    expect(typeof container!.startedAt).toBe("number");
  });

  it("returns an errored handle and an error item (no throw) on error_max_turns", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "result", subtype: "error_max_turns", result: "too many turns", session_id: "sess_e" },
    ];
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { output, error, items } = await testBlock(block, { input: { prompt: "loop" } });

    expect(error).toBeNull();
    const handle = output as ClaudeCodeAgentHandle;
    expect(handle.status).toBe("errored");
    expect(handle.resultSubtype).toBe("error_max_turns");
    expect(items.some((i) => i.type === "error")).toBe(true);
  });

  it("wraps a mid-stream SDK throw in ClaudeCodeAgentRunError and rethrows", async () => {
    const resolveClaudeAgent: ResolveClaudeCodeAgent = () => ({
      query: async function* () {
        yield { type: "system", subtype: "init" } as ClaudeCodeSdkMessage;
        throw new Error("stream exploded");
      },
    });
    const block = claudeCodeAgent({ resolveClaudeAgent });
    const { error, items } = await testBlock(block, { input: { prompt: "boom" } });

    expect(error?.cause).toBeInstanceOf(ClaudeCodeAgentRunError);
    expect(items.some((i) => i.type === "error")).toBe(true);
  });

  it("throws a validation error before query on an empty prompt", async () => {
    const spy = vi.fn();
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy) });
    const { error } = await testBlock(block, { input: { prompt: "   " } });

    expect(error?.cause).toBeInstanceOf(ClaudeCodeAgentRunError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("marks a tool left open at stream end as incomplete", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "toolu_open", name: "Bash", input: {} }] },
      },
      RESULT_OK,
    ];
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { items } = await testBlock(block, { input: { prompt: "leave it open" } });

    const tool = items.find((i) => i.type === "tool_output") as { status: string } | undefined;
    expect(tool?.status).toBe("incomplete");
  });

  it("the default resolver throws ClaudeCodeSdkNotInstalledError when the SDK import fails", async () => {
    // Simulate an absent peer dependency by injecting a rejecting importer —
    // the resolver must surface the typed error regardless of what's installed.
    const resolve = createDefaultResolveClaudeCodeAgent(() =>
      Promise.reject(new Error("Cannot find package '@anthropic-ai/claude-agent-sdk'")),
    );
    const fakeCtx = {} as Parameters<typeof resolve>[0];
    await expect(resolve(fakeCtx)).rejects.toBeInstanceOf(ClaudeCodeSdkNotInstalledError);
  });

  it("nests a sub-agent's streamed (partials) inner text under its container via ownedBy", async () => {
    // With partials ON, sub-agent inner text arrives as stream_event deltas
    // carrying parent_tool_use_id — the streamed item must still nest, not float
    // up as a top-level peer.
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "toolu_task", name: "Task", input: { task: "sub" } }],
        },
      },
      {
        type: "stream_event",
        parent_tool_use_id: "toolu_task",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "sub streamed" } },
      },
      // Whole assistant message is the partials-ON close boundary for the stream.
      {
        type: "assistant",
        parent_tool_use_id: "toolu_task",
        message: { content: [{ type: "text", text: "sub streamed" }] },
      },
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "toolu_task", content: "done" }] },
      },
      RESULT_OK,
    ];

    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(messages),
      includePartialMessages: true,
    });
    const { items } = await testBlock(block, { input: { prompt: "spawn" } });

    const container = items.find((i) => i.type === "container") as
      | { id: string; provenance: { blockInstanceId: string } }
      | undefined;
    expect(container).toBeDefined();
    const innerMessage = items.find((i) => i.type === "message") as { ownedBy?: string } | undefined;
    expect(innerMessage?.ownedBy).toBe(container!.provenance.blockInstanceId);
  });

  it("reports an errored handle for an unrecognized result subtype", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "result",
        subtype: "error_some_future_mode",
        errors: ["nope"],
        session_id: "s",
      } as ClaudeCodeSdkMessage,
    ];
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { output, error, items } = await testBlock(block, { input: { prompt: "x" } });

    expect(error).toBeNull();
    expect((output as ClaudeCodeAgentHandle).status).toBe("errored");
    expect(items.some((i) => i.type === "error")).toBe(true);
  });

  it("reports a failed run when a success result carries is_error", async () => {
    // The SDK ends a turn that hit an API error with subtype "success" AND
    // `is_error: true`, putting the error text in `result`. Reading the
    // subtype alone records that run as a success: a flow downstream sees a
    // completed handle and no error item, and the failure surfaces later as
    // missing output with nothing to trace it back to.
    const messages: ClaudeCodeSdkMessage[] = [
      {
        type: "result",
        subtype: "success",
        is_error: true,
        result: "API Error: 529 overloaded",
        session_id: "sess_api",
      },
    ];
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) });
    const { output, error, items, state } = await testBlock(block, { input: { prompt: "x" } });

    // Still a return, not a throw — the same contract as every errored result.
    expect(error).toBeNull();
    const handle = output as ClaudeCodeAgentHandle;
    expect(handle.status).toBe("errored");
    expect(handle.outcome).toBe("failed");
    // The vendor's own word is kept as reported, beside the verdict.
    expect(handle.resultSubtype).toBe("success");

    const errorItem = items.find((i) => i.type === "error") as
      | { message?: string; code?: string }
      | undefined;
    expect(errorItem?.message).toBe("API Error: 529 overloaded");
    expect(errorItem?.code).toBe("is_error");

    // What the session records is the failure, not a success.
    const runs = state.session[CLAUDE_CODE_AGENT_RUNS_KEY] as ClaudeCodeAgentHandle[];
    expect(runs.at(-1)).toMatchObject({ status: "errored", outcome: "failed" });
  });

  it("keeps a success result with is_error: false a completed run", async () => {
    // The other side of the line above: the flag, not its presence, decides.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([{ ...RESULT_OK, is_error: false } as ClaudeCodeSdkMessage]),
    });
    const { output, items } = await testBlock(block, { input: { prompt: "x" } });

    expect((output as ClaudeCodeAgentHandle).status).toBe("completed");
    expect((output as ClaudeCodeAgentHandle).outcome).toBe("finished");
    expect(items.some((i) => i.type === "error")).toBe(false);
  });

});

/**
 * `detached: true` — the mode that runs the block as dispatched background work.
 *
 * `defineFlow` refuses a dispatched entry whose block (or any block under it)
 * authors a `sessionStateSchema`, because the block runs in a child session it
 * may share with other rows. A background job is one run in one child session,
 * so the conversation state this block keeps — a resume handle and a run log —
 * has no reader on that path. Detaching stops it being
 * declared, stops the reads and writes that go with it, and stops the resume.
 *
 * The option is three-state — `true`, `false`, omitted — and omitted must keep
 * meaning the default. So each state is asserted EXPLICITLY below rather than
 * inferred from its neighbour, and both observable consequences are pinned for
 * each: whether the schema is declared, and whether the SDK is handed a
 * `resume`. A polarity slip reverses behaviour with no type error, since
 * `boolean | undefined` accepts either sense of the flag.
 */
describe("claudeCodeAgent — task attribution", () => {
  // A run inside a task-board task entry: the entry's leading tap marks the task
  // scope, and the agent runs as a later step. Every item the run produces must
  // carry that taskId, or it is missing from the task's own view (Shift Manager's task
  // screen reads items by taskId). Driven through the real block over a
  // scripted SDK stream, so every emit site the stream reaches is covered, not
  // just the ones a per-site test happens to name.
  it("stamps the task's id on every item of a run, in the state each item settles in", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "system", subtype: "init", session_id: "sess_task" },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "plan" } } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "work" } } },
      {
        type: "assistant",
        message: {
          content: [
            { type: "thinking", thinking: "plan" },
            { type: "text", text: "working" },
            { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
            { type: "tool_use", id: "toolu_agent", name: "Agent", input: { task: "sub" } },
          ],
        },
      },
      {
        type: "assistant",
        parent_tool_use_id: "toolu_agent",
        message: { content: [{ type: "tool_use", id: "toolu_inner", name: "Read", input: { path: "a" } }] },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_orphan", content: "late" }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_agent", content: "child done" }] } },
      RESULT_OK,
    ];
    const markTask = handler({
      name: "mark-task",
      inputSchema: z.object({ prompt: z.string() }),
      execute: (_input, ctx) => {
        (ctx as { _markTaskScope?: (taskId: string) => void })._markTaskScope?.("row-7--implement");
      },
    });
    const entry = sequencer({ name: "task-entry", inputSchema: z.object({ prompt: z.string() }) })
      .tap(markTask)
      .step(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages) }));

    const { items, error } = await testBlock(entry, { input: { prompt: "do the thing" } });

    expect(error).toBeNull();
    // The run's own items; the framework's status/trace items are not this emitter's.
    const RUN_TYPES = new Set(["message", "reasoning", "tool_output", "container", "error"]);
    const runItems = items.filter((i) => RUN_TYPES.has(i.type));
    expect(new Set(runItems.map((i) => i.type))).toEqual(
      new Set(["message", "reasoning", "tool_output", "container"]),
    );
    for (const item of runItems) {
      expect({ id: item.id, type: item.type, taskId: item.taskId }).toEqual({
        id: item.id,
        type: item.type,
        taskId: "row-7--implement",
      });
    }
  });
});

describe("claudeCodeAgent — inside an owned container", () => {
  // The Container Ownership contract (`docs/architecture/streaming.md`): every
  // item emitted inside a container carries that container's `ownedBy`, and a
  // nested container's own item carries the outer owner. A Claude Code run
  // placed inside a container must show its steps inside it, as Codex and
  // Cursor runs do; a sub-agent's own steps still show inside the sub-agent.
  // Driven through the real block inside a real sequencer that declares a
  // container, so the owner comes from the runtime, not a hand-built identity.
  it("stamps the container's owner on every top-level item and sub-agent box, and the sub-agent's on its own items", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "system", subtype: "init", session_id: "sess_owned" },
      {
        type: "assistant",
        message: {
          content: [
            { type: "thinking", thinking: "plan" },
            { type: "text", text: "working" },
            { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
          ],
        },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } },
      {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "toolu_agent", name: "Agent", input: { task: "sub" } }] },
      },
      {
        type: "assistant",
        parent_tool_use_id: "toolu_agent",
        message: { content: [{ type: "tool_use", id: "toolu_inner", name: "Read", input: { path: "a" } }] },
      },
      {
        type: "user",
        parent_tool_use_id: "toolu_agent",
        message: { content: [{ type: "tool_result", tool_use_id: "toolu_inner", content: "ok" }] },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_agent", content: "child done" }] } },
      { type: "result", subtype: "error_max_turns", result: "too many turns", session_id: "sess_owned" },
    ];
    const owned = sequencer({
      name: "owned-run",
      inputSchema: z.object({ prompt: z.string() }),
      container: { component: "harness-run" },
    }).step(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages), includePartialMessages: false }));

    const { items, error } = await testBlock(owned, { input: { prompt: "do the thing" } });

    expect(error).toBeNull();
    const outer = items.find((i) => i.type === "container" && i.blockName === "owned-run") as
      | { provenance: { blockInstanceId: string } }
      | undefined;
    expect(outer).toBeDefined();
    const outerOwner = outer!.provenance.blockInstanceId;
    const subagent = items.find((i) => i.type === "container" && i.blockName === "Agent") as
      | { provenance: { blockInstanceId: string } }
      | undefined;
    expect(subagent).toBeDefined();
    const subagentOwner = subagent!.provenance.blockInstanceId;

    const RUN_TYPES = new Set(["message", "reasoning", "tool_output", "container", "error"]);
    const runItems = items.filter((i) => RUN_TYPES.has(i.type) && i !== outer);
    expect(new Set(runItems.map((i) => i.type))).toEqual(
      new Set(["message", "reasoning", "tool_output", "container", "error"]),
    );
    const ownership = runItems.map((i) => {
      const callId = (i as { toolCall?: { callId?: string } }).toolCall?.callId;
      return { type: i.type, callId, ownedBy: (i as { ownedBy?: string }).ownedBy };
    });
    // Spelled out from the script above, not derived from what was emitted: the
    // sub-agent's own tool call (`toolu_inner`) sits in the sub-agent's box;
    // every other step, and the sub-agent box itself, sits in the container.
    const expectedOwnership = [
      { type: "reasoning", callId: undefined, ownedBy: outerOwner },
      { type: "message", callId: undefined, ownedBy: outerOwner },
      { type: "tool_output", callId: "toolu_1", ownedBy: outerOwner },
      { type: "container", callId: undefined, ownedBy: outerOwner },
      { type: "tool_output", callId: "toolu_inner", ownedBy: subagentOwner },
      { type: "error", callId: undefined, ownedBy: outerOwner },
    ];
    expect(ownership).toEqual(expectedOwnership);
  });
});

describe("claudeCodeAgent — detached", () => {
  /** The read the board's refusal performs, spelled the same way. */
  function authoredSessionStateSchema(block: unknown): unknown {
    return (block as { config?: { sessionStateSchema?: unknown } }).config?.sessionStateSchema;
  }

  /**
   * Run the block against a provider that ALWAYS returns a saved session, and
   * report the `resume` the SDK was handed. `undefined` means the provider was
   * never consulted.
   *
   * The assertion is on the OPTIONS HANDED TO THE SDK, not on the schema:
   * suppressing the declaration and the `ctx.session` read while leaving the
   * provider resolution intact would resume a prior conversation with every
   * declared-schema assertion still passing. The shipped default provider
   * returns nothing for an empty key, which is exactly why that would hide.
   */
  async function resumeHandedToSdk(options: { detached?: boolean }): Promise<unknown> {
    const spy = vi.fn();
    const resumingProvider = {
      async resolve() {
        return { sdkSessionId: "sess_saved" };
      },
      async release() {},
    };
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      sessionProvider: resumingProvider,
      ...options,
    });
    await testBlock(block, {
      input: { prompt: "go" },
      session: { state: { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" } },
    });
    return spy.mock.calls[0][0].options?.resume;
  }

  it("declares the conversation-state schema and resumes when the option is omitted", async () => {
    // A caller who never heard of this option must be unaffected, and
    // this is the assertion that fails if the default ever flips.
    expect(authoredSessionStateSchema(claudeCodeAgent())).toBeDefined();
    expect(await resumeHandedToSdk({})).toBe("sess_saved");
  });

  it("declares the conversation-state schema and resumes when `detached: false`", async () => {
    // Spelled out rather than folded into the omitted case: `false` and
    // `undefined` are different values arriving at the same read site, and only
    // asserting both catches a read that collapses one into the other.
    expect(authoredSessionStateSchema(claudeCodeAgent({ detached: false }))).toBeDefined();
    expect(await resumeHandedToSdk({ detached: false })).toBe("sess_saved");
  });

  it("declares no schema and hands the SDK no `resume` when `detached: true`", async () => {
    // The board's refusal reads exactly this field, on the block and on every
    // block composed under it, before any context exists.
    expect(authoredSessionStateSchema(claudeCodeAgent({ detached: true }))).toBeUndefined();
    expect(await resumeHandedToSdk({ detached: true })).toBeUndefined();
  });

  it("writes no session state when `detached: true`", async () => {
    // Suppressing only the DECLARATION would leave the writes landing under a
    // key nothing declared — the silent-corruption shape the board's refusal
    // exists to prevent, not a smaller version of the same behaviour.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK]),
      detached: true,
    });
    const { state, output, error } = await testBlock(block, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(state.session[CLAUDE_CODE_SESSION_ID_KEY]).toBeUndefined();
    expect(state.session[CLAUDE_CODE_AGENT_RUNS_KEY]).toBeUndefined();
    // The run still happened and still reports what it observed — the handle is
    // the return value, which is a different thing from persisted state.
    expect((output as ClaudeCodeAgentHandle).sessionId).toBe("sess_new");
  });

  it("writes session state when `detached: false`", async () => {
    // The contrast that makes the assertion above able to fail: the same run on
    // the in-session path DOES persist both keys.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK]),
      detached: false,
    });
    const { state, error } = await testBlock(block, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(state.session[CLAUDE_CODE_SESSION_ID_KEY]).toBe("sess_new");
    expect(state.session[CLAUDE_CODE_AGENT_RUNS_KEY]).toHaveLength(1);
  });
});

/**
 * `resume` and `onSession` — how a background run is CONTINUED, and how the
 * host learns which conversation it is in (LAB-154).
 *
 * Two feeds of the harness contract, and the pair only makes sense together:
 * the resolver says which session to continue, the hook says which session the
 * run turned out to be in. A host that has one without the other either cannot
 * continue a run it killed, or continues one the vendor never confirmed.
 *
 * **Both are background-path only.** In-session, the block's own conversation
 * state already owns continuity, so an explicit id or a second writer would be
 * a second owner racing the first — refused at construction, where a host can
 * still act on it, rather than at run time on one unlucky request.
 */
describe("claudeCodeAgent — resume and onSession", () => {
  /** A run that names ONE session on the init message and keeps naming it. */
  const NAMES_THEN_FINISHES: ClaudeCodeSdkMessage[] = [
    { type: "system", subtype: "init", session_id: "sess_named" },
    { ...RESULT_OK, session_id: "sess_named" },
  ];

  /** Report the `resume` the SDK was handed for one configuration. */
  async function resumeHandedToSdk(
    options: Parameters<typeof claudeCodeAgent>[0],
  ): Promise<unknown> {
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      ...options,
    });
    await testBlock(block, { input: { prompt: "go" } });
    return spy.mock.calls[0][0].options?.resume;
  }

  it("hands the SDK the id the resolver returned", async () => {
    expect(
      await resumeHandedToSdk({ detached: true, resume: () => "sess_prev" }),
    ).toBe("sess_prev");
  });

  it("hands the SDK nothing when the resolver returns null or an empty string", async () => {
    // The two spellings of "start fresh". `null` is what a manager's state
    // carries on attempt 1; `""` is what an over-eager `?? ""` produces. Both
    // must reach the SDK as ABSENT, not as `resume: ""` — an empty resume is a
    // value the SDK is entitled to interpret, and byte-for-byte today's
    // detached behaviour is no `resume` key at all.
    expect(
      await resumeHandedToSdk({ detached: true, resume: () => null }),
    ).toBeUndefined();
    expect(
      await resumeHandedToSdk({ detached: true, resume: () => "" }),
    ).toBeUndefined();
  });

  it("still does not consult the session provider when a resolver is given", async () => {
    // The resolver is an ADDITION to the background path, not a re-opening of
    // the in-session one. A provider consulted here would resume a conversation
    // the host never asked for, and the resolver's own answer would mask it on
    // every attempt that has an id — so this fails only on attempt 1, which is
    // the shape that hides longest.
    const resolve = vi.fn(async () => ({ sdkSessionId: "sess_provider" }));
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      sessionProvider: { resolve, release: async () => {} },
      detached: true,
      resume: () => null,
    });
    await testBlock(block, {
      input: { prompt: "go" },
      session: { state: { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" } },
    });

    expect(resolve).not.toHaveBeenCalled();
    expect(spy.mock.calls[0][0].options?.resume).toBeUndefined();
  });

  it("calls the hook with the id from the SDK's first message, before the next one is consumed", async () => {
    // **The ordering is the whole point of the hook.** A host that learned the
    // id from the returned handle has nothing to resume in exactly the case
    // resume exists for — a run the deadline killed mid-stream returns no
    // handle at all. So the assertion is not merely "the hook was called with
    // the right id"; it is that it was called before the run consumed anything
    // it could die on.
    const seen: string[] = [];
    const onSession = vi.fn((id: string) => {
      seen.push(`hook:${id}`);
    });
    const block = claudeCodeAgent({
      resolveClaudeAgent: () => ({
        query: async function* () {
          yield { type: "system", subtype: "init", session_id: "sess_named" };
          seen.push("second-message");
          yield { ...RESULT_OK, session_id: "sess_named" };
        },
      }),
      detached: true,
      onSession,
    });

    const { error } = await testBlock(block, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(seen).toEqual(["hook:sess_named", "second-message"]);
  });

  it("has already called the hook when the run is then aborted mid-stream", async () => {
    // The deadline kill, which is the case the write side exists for: the run
    // names its session and is then cut off, so it returns no handle. The id
    // has to be out of the block by then or the next attempt starts fresh.
    const onSession = vi.fn();
    const controller = new AbortController();
    const block = claudeCodeAgent({
      resolveClaudeAgent: () => ({
        query: async function* () {
          yield { type: "system", subtype: "init", session_id: "sess_named" };
          controller.abort();
          throw new Error("aborted");
        },
      }),
      detached: true,
      onSession,
    });

    const { error } = await testBlock(block, {
      input: { prompt: "go" },
      signal: controller.signal,
    });

    // The run was stopped, not broken: the signal reaches the block now.
    expect(isAbortLike(error)).toBe(true);
    expect(onSession).toHaveBeenCalledWith("sess_named", expect.anything());
  });

  it("announces the session BEFORE anything that can throw consumes the message", async () => {
    // **The property the hook's placement exists for, pinned so a merge cannot
    // quietly move it.**
    //
    // `onSession` sits at the first point the id is known and above everything
    // that follows — translation, emission, the recorder. The reason is not
    // tidiness: a run that dies mid-stream returns no handle, so the hook is the
    // ONLY way its id reaches the host, and every line below it is a line that
    // can prevent it running.
    //
    // FIX-1301 rewrites this same loop (a race against `ctx.signal`, with an
    // early return per iteration). Whichever change lands second grafts the
    // other in, and the resolution to catch is one that slides this hook down
    // past the work — it compiles, it reads fine, and no other test notices,
    // because the resume tests never make emission fail.
    //
    // So: the message that names the session is also the message whose emission
    // throws. The hook must already have fired.
    const onSession = vi.fn();
    const block = claudeCodeAgent({
      // ONE message, carrying the session id AND content whose emission fails.
      // Both halves happen in a single iteration, which is what makes this a
      // test about ORDER rather than about two messages.
      resolveClaudeAgent: scriptedQuery([
        {
          type: "assistant",
          session_id: "sess_named",
          message: { content: [{ type: "text", text: "hello" }] },
        },
        { ...RESULT_OK, session_id: "sess_named" },
      ]),
      detached: true,
      includePartialMessages: false,
      onSession,
    });

    const runtime = await createTestContext({ declaredResources: block.declaredResources });
    const realEmit = runtime.ctx.response.emit.bind(runtime.ctx.response);
    (runtime.ctx.response as { emit: unknown }).emit = async (event: {
      type?: string;
    }) => {
      // The first item this run tries to record fails the request.
      if (event?.type === "item.added") {
        throw new Error("the request record rejected the item");
      }
      return realEmit(event as never);
    };

    await expect(
      block.config.execute?.({ prompt: "go" }, runtime.ctx as never),
    ).rejects.toThrow(/rejected the item/);

    // The run failed on its very first emission — and the host was still told
    // which session it was in. Move the hook below the emission and this is
    // never called.
    expect(onSession).toHaveBeenCalledWith("sess_named", expect.anything());
  });

  it("announces the session on a run whose signal has ALREADY fired", async () => {
    // **A merge guard for FIX-1301, and the one case that discriminates.**
    //
    // That change turns this loop into a promise raced against `ctx.signal`,
    // with every iteration opening `if (ctx.signal.aborted) return;`. Whoever
    // resolves the conflict has to graft this hook into that loop, and there are
    // two placements. Above the guard — capture the id, announce it, then bail —
    // keeps the behaviour this test names. Below it, the loop returns before the
    // id is ever read, and the hook stops firing on the abort path.
    //
    // That is the path the hook exists for. A killed run returns no handle, so
    // the hook is the ONLY way its session reaches the host — and a host that
    // never learns it starts the next attempt over in a tree it has never seen,
    // which is the whole defect this PR removes.
    //
    // The signal is fired BEFORE the run starts rather than mid-stream, and
    // that is what makes the test discriminate. Abort part-way through and the
    // id was already announced on an earlier iteration, so both placements pass
    // and the test proves nothing — measured, on the first version of this
    // guard. Already-aborted is the case where the naming message and the
    // abort check land in the same iteration, which is where the two
    // placements actually differ.
    //
    // It is a real case, not a contrived one: a deadline that expires while the
    // vendor is starting up still leaves a session the vendor created, and that
    // session is worth continuing.
    const onSession = vi.fn();
    const controller = new AbortController();
    controller.abort();

    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([
        { type: "system", subtype: "init", session_id: "sess_named" },
        { ...RESULT_OK, session_id: "sess_named" },
      ]),
      detached: true,
      onSession,
    });

    // The block is driven directly with a context whose `signal` is genuinely
    // aborted. `testBlock`'s own signal option does not reach `ctx.signal` —
    // measured, and worth stating: a version of this test that used it read
    // `aborted === false` inside the loop and passed against the very
    // resolution it exists to catch.
    const runtime = await createTestContext({ declaredResources: block.declaredResources });
    Object.defineProperty(runtime.ctx, "signal", {
      value: controller.signal,
      configurable: true,
    });

    // This was a bare `await` when the test was written, because on that base
    // an already-fired signal still let the run finish. FIX-1301 makes it
    // REJECT instead — that is the point of the change, and this run rejecting
    // is expected, not a failure. Asserted rather than swallowed, so the merge
    // pins BOTH behaviours here: the run ends on its own signal, AND the host
    // still learned the session before it did.
    await expect(
      block.config.execute?.({ prompt: "go" }, runtime.ctx as never),
    ).rejects.toThrow();

    // However the run ends, the host was told which session it was in.
    expect(onSession).toHaveBeenCalledWith("sess_named", expect.anything());
  });

  it("calls the hook on a run whose result is errored", async () => {
    // An errored terminal result is a RETURN, not a throw — this lab's whole
    // premise. The session exists and the failure was not a resume failure, so
    // the id has to reach the host the same way it does on a clean run.
    const onSession = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([
        { type: "system", subtype: "init", session_id: "sess_named" },
        { type: "result", subtype: "error_max_turns", session_id: "sess_named" },
      ]),
      detached: true,
      onSession,
    });

    const { output, error } = await testBlock(block, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect((output as ClaudeCodeAgentHandle).status).toBe("errored");
    expect(onSession).toHaveBeenCalledWith("sess_named", expect.anything());
  });

  it("calls the hook once per distinct session id, not once per message carrying it", async () => {
    // Every message carries `session_id`. A hook fired per message would make
    // the host's write — a durable row, in the case this exists for — a write
    // per streamed message on the hot path.
    const onSession = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(NAMES_THEN_FINISHES),
      detached: true,
      onSession,
    });

    await testBlock(block, { input: { prompt: "go" } });

    expect(onSession).toHaveBeenCalledTimes(1);
  });

  it("fires again when the run turns out to be in a DIFFERENT session than it was sent", async () => {
    // A resume the vendor could not honour is entitled to answer with a session
    // of its own, and what the hook reports is the session the run IS in, not
    // the one it was asked for. The host records the second id, so the next
    // attempt continues the conversation that actually happened.
    const ids: string[] = [];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([
        { type: "system", subtype: "init", session_id: "sess_fresh" },
        { ...RESULT_OK, session_id: "sess_fresh" },
      ]),
      detached: true,
      resume: () => "sess_gone",
      onSession: (id) => {
        ids.push(id);
      },
    });

    await testBlock(block, { input: { prompt: "go" } });

    expect(ids).toEqual(["sess_fresh"]);
  });

  it("confirms the session it was told to resume, rather than staying silent about it", async () => {
    // The trap in deduping: seed the "already announced" id with the one the
    // host SENT and a run that resumed perfectly reports nothing. A host whose
    // record is cleared per attempt — which a manager's is, so a refused resume
    // starts fresh — would then lose the session on every successful resume.
    const ids: string[] = [];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([
        { type: "system", subtype: "init", session_id: "sess_prev" },
        { ...RESULT_OK, session_id: "sess_prev" },
      ]),
      detached: true,
      resume: () => "sess_prev",
      onSession: (id) => {
        ids.push(id);
      },
    });

    await testBlock(block, { input: { prompt: "go" } });

    expect(ids).toEqual(["sess_prev"]);
  });

  it("refuses `resume` at construction when the run is not detached", () => {
    // Construction, not run time: session state already owns continuity there,
    // and a host can still fix a refusal that arrives at `defineFlow`.
    expect(() => claudeCodeAgent({ resume: () => "sess_prev" })).toThrow(
      /in-session/i,
    );
    expect(() =>
      claudeCodeAgent({ detached: false, resume: () => "sess_prev" }),
    ).toThrow(/in-session/i);
  });

  it("refuses `onSession` at construction when the run is not detached", () => {
    expect(() => claudeCodeAgent({ onSession: () => {} })).toThrow(/in-session/i);
    expect(() => claudeCodeAgent({ detached: false, onSession: () => {} })).toThrow(
      /in-session/i,
    );
  });
});

/**
 * `recordWork` — the option that turns "what the run did" into ordinary state.
 *
 * The artifact under test here is the CONTENT of two resource collections, not
 * the items or the scope state, so these tests need a handle on the resources
 * the run wrote through. See the note below on how they get one.
 *
 * **Why most of this block still drives `block.config.execute`.**
 *
 * The rule everywhere else is that a test dispatches a block the way consumers
 * do — `testBlock` — so a public-composition regression cannot pass while the
 * test stays green. These tests assert on the ROWS the recorder wrote, which
 * needs a handle on `ctx.resources` after the run, and for a long time
 * `TestBlockResult` had no such field: `createTestContext({ declaredResources })`
 * was the only way to hold the collections the assertions read.
 *
 * **That gap is now closed** — `testBlock` returns `resources`, and the
 * empty-cwd test below uses it. The remaining call sites here are pre-existing
 * and have not been moved yet, because several pin a namespace literal built
 * from `harnessRunNamespace(ctx)`, and the value legitimately changes when the
 * executor supplies `_blockIdentity` (see below). Moving them is a mechanical
 * follow-up, not a judgement call, and it should happen.
 *
 * **The cost of the old route, concretely**, since "couples to internals" reads
 * as style until you price it: `harnessRunNamespace` reads `ctx._blockIdentity`, which
 * only the executor sets. A hand-dispatched run therefore takes the `"0"`
 * fallback branch, so these tests pin a namespace shape production never
 * produces. That is the reason to move them, not tidiness.
 */
describe("claudeCodeAgent — recordWork", () => {
  /** A real run's shapes, trimmed to what the recorder consumes. */
  const RECORDING_SCRIPT: ClaudeCodeSdkMessage[] = [
    { type: "system", subtype: "init", session_id: "sess_new" },
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_c",
            name: "TaskCreate",
            input: { subject: "Create the file", description: "…", activeForm: "Creating" },
          },
        ],
      },
    },
    {
      type: "user",
      tool_use_result: { task: { id: "5", subject: "Create the file" } },
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_c",
            content: "Task #5 created successfully: Create the file",
          },
        ],
      },
    },
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_u",
            name: "TaskUpdate",
            input: { taskId: "5", status: "in_progress" },
          },
        ],
      },
    },
    {
      type: "user",
      tool_use_result: { success: true, taskId: "5" },
      message: {
        content: [{ type: "tool_result", tool_use_id: "toolu_u", content: "Updated task #5 status" }],
      },
    },
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_w",
            name: "Write",
            input: { file_path: "/work/notes.txt", content: "HELLO" },
          },
        ],
      },
    },
    {
      type: "user",
      tool_use_result: { type: "create", filePath: "/work/notes.txt" },
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_w",
            content: "File created successfully at: /work/notes.txt",
          },
        ],
      },
    },
    RESULT_OK,
  ];

  /**
   * The same run, plus a plan create the harness never answers — so the run
   * ends with a row owed to all THREE collections (a file op, a plan item, and
   * a gap for the create that was lost).
   */
  const RECORDING_SCRIPT_WITH_GAP: ClaudeCodeSdkMessage[] = [
    ...RECORDING_SCRIPT.slice(0, -1),
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_lost",
            name: "TaskCreate",
            input: { subject: "Draft the follow-up", description: "…", activeForm: "Drafting" },
          },
        ],
      },
    },
    // …and the stream ends without a result for it.
    RESULT_OK,
  ];

  it("is off by default and declares nothing", () => {
    // The pull-request record is its own option, on by default; off here so the
    // assertion is about recordWork alone.
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK]), recordPullRequests: false });
    expect(block.declaredResources).toBeUndefined();
  });

  it("declares all four collections when on", () => {
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK]),
      recordWork: true,
      recordPullRequests: false,
    });
    expect(Object.keys(block.declaredResources ?? {}).sort()).toEqual([
      "observed-file-ops",
      "observed-gaps",
      "observed-plan",
      "observed-plan-list",
    ]);
  });

  it("declares EVERY collection readable by clients, or the read route answers 403", () => {
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK]),
      recordWork: true,
    });
    for (const config of Object.values(block.declaredResources ?? {})) {
      expect((config as { client?: { state?: { read?: boolean } } }).client?.state?.read).toBe(true);
    }
  });

  it("declares every collection lazily prefetched", () => {
    // Rows are namespaced per run and a child session is reused across runs, so an
    // eager collection would bulk-load every historical run's rows before this
    // run touched one of its own keys.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK]),
      recordWork: true,
    });
    for (const config of Object.values(block.declaredResources ?? {})) {
      expect((config as { prefetchMode?: string }).prefetchMode).toBe("lazy");
    }
  });

  it("treats an empty resolved directory as unset, on BOTH halves", async () => {
    // The bug this pins: `""` is not nullish, so it survived into the SDK's
    // query options while the recorder read the same value as unset. Both
    // halves are asserted in one test, because a test on either alone is what
    // let it through — `canonicalFilePathKey(raw, "")` was already covered.
    const spy = vi.fn();
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(RECORDING_SCRIPT, spy),
      recordWork: true,
      includePartialMessages: false,
      cwd: () => "",
    });
    // Dispatched through `testBlock`, not `block.config.execute`. That is not
    // housekeeping here: `harnessRunNamespace` reads `ctx._blockIdentity`, which only
    // the executor sets, so a hand-dispatched run takes the `"0"` fallback
    // branch and this test would have pinned a namespace production never
    // produces. `resources` gives the written rows without giving that up.
    const { error, resources } = await testBlock(block, { input: { prompt: "go" } });

    expect(error).toBeNull();

    // The SDK is handed nothing — not an explicit `""`, which is a different
    // call from forwarding no directory at all.
    expect(spy.mock.calls[0][0].options).not.toHaveProperty("cwd");

    // And the record is keyed against the process directory, unchanged: the
    // path the recorder saw, with no resolved-directory prefix in front of it.
    const fileOps = resources["observed-file-ops"] as {
      list(): Promise<Array<{ path: string }>>;
    };
    const fileRows = await fileOps.list();
    expect(fileRows).toHaveLength(1);
    expect(fileRows[0].path.endsWith("/work/notes.txt")).toBe(true);
  });

  it("records the run's file operations and plan into the two collections", async () => {
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(RECORDING_SCRIPT),
      recordWork: true,
      includePartialMessages: false,
    });
    const runtime = await createTestContext({ declaredResources: block.declaredResources });
    await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);

    const runId = harnessRunNamespace(runtime.ctx as never);
    const resources = runtime.ctx.resources as unknown as Record<
      string,
      { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
    >;

    const fileRows = await resources["observed-file-ops"].list();
    expect(fileRows.map((r) => r.path)).toEqual([
      `observed-file-ops/${runId}/work/notes.txt`,
    ]);
    expect(fileRows[0].state).toMatchObject({ lastKind: "created", outcome: "applied" });

    // The plan is the conversation's, keyed by the session the SDK confirmed,
    // so the next turn of it updates these rows; files stay the run's.
    const planRows = await resources["observed-plan"].list();
    expect(planRows.map((r) => r.path)).toEqual([`observed-plan/conversation/sess_new/5`]);
    expect(planRows[0].state).toMatchObject({
      title: "Create the file",
      status: "in_progress",
      lastOutcome: "applied",
      requestId: runtime.ctx.request.identity.id,
    });
    // And the run points at it, so a reader that knows only the run finds it.
    const markers = await resources["observed-plan-list"].list();
    expect(markers.find((r) => r.path === `observed-plan-list/${runId}`)?.state).toMatchObject({
      conversation: "conversation/sess_new",
    });
  });

  it("records all three collections when the request id carries path syntax", async () => {
    // The request id is CALLER-SUPPLIED — `sendOptions.requestId` rides the
    // action request body through to `ctx.request.identity.id` — and it goes
    // into the namespace that keys all three collections. Raw, an id holding a
    // `..` segment is rejected by `normalizeResourcePath`, so every file key,
    // every plan key AND every gap key is unkeyable at once. The gap rows are
    // the fallback that exists to record "we lost something", so when they die
    // with the rest the run finishes CLEAN with three empty collections and
    // nothing anywhere saying anything was dropped.
    for (const requestId of ["release/../42", "tenant/a/run"]) {
      const block = claudeCodeAgent({
        resolveClaudeAgent: scriptedQuery(RECORDING_SCRIPT_WITH_GAP),
        recordWork: true,
        includePartialMessages: false,
      });
      const runtime = await createTestContext({
        requestId,
        declaredResources: block.declaredResources,
      });
      await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);

      const runId = harnessRunNamespace(runtime.ctx as never);
      const resources = runtime.ctx.resources as unknown as Record<
        string,
        { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
      >;

      const fileRows = await resources["observed-file-ops"].list();
      expect(fileRows.map((r) => r.path)).toEqual([`observed-file-ops/${runId}/work/notes.txt`]);
      expect(fileRows[0].state).toMatchObject({ lastKind: "created", outcome: "applied" });

      const planRows = await resources["observed-plan"].list();
      expect(planRows.map((r) => r.path)).toEqual([`observed-plan/conversation/sess_new/5`]);

      // The gap row matters most: it is the record OF a loss, so if it shares
      // the doomed namespace there is nothing left to notice the failure by.
      const gapRows = await resources["observed-gaps"].list();
      expect(gapRows).toHaveLength(1);
      expect(String(gapRows[0].state.reason)).toContain("Draft the follow-up");
    }
  });

  it("keeps the request id to ONE key segment, whatever syntax it carries", () => {
    // The invariant, stated against the normalizer that actually rejects these
    // rather than against a copy of its rules: whatever a caller supplies, the
    // composed namespace has to be a usable key, and the id has to stay one
    // segment so the path segments after it belong to the file and nothing else.
    const ids = [
      "release/../42",
      "..",
      ".",
      "a\\b",
      `x${String.fromCharCode(7)}y`,
      "100%",
      "a/b/c",
    ];
    for (const id of ids) {
      const ns = harnessRunNamespace({ request: { identity: { id } } } as never);
      expect(() => normalizeResourcePath(`${ns}/work/notes.txt`)).not.toThrow();
      expect(ns.split("/")).toHaveLength(2);
    }
  });

  it("leaves an already-keyable request id byte for byte, bar one", () => {
    // Rows written before this change are still keyed by the raw id, so an id
    // the normalizer already accepted must key the same after it — otherwise
    // the fix orphans the very records it exists to protect. `.` and `...` are
    // in here because only `..` is rejected: escaping every run of dots would
    // move rows that were keyed fine.
    for (const id of ["plain-42", "a[1]", "x.y", ".", "...", "a-b_c", "req:1"]) {
      const ns = harnessRunNamespace({ request: { identity: { id } } } as never);
      expect(ns).toBe(`${id}/0#0`);
    }
    // The one exception, and it is forced: injectivity needs `%` escaped first,
    // or a literal `a%2Fb` could not be told from an encoded `a/b`. An id
    // carrying a `%` therefore moves, and that is a documented migration.
    expect(harnessRunNamespace({ request: { identity: { id: "a%b" } } } as never)).toBe("a%25b/0#0");
  });

  it("keeps apart two request ids a lossy sanitiser would collide", () => {
    // Stripping or replacing the offending characters would also be "safe", and
    // is the wrong fix: it maps distinct ids onto ONE namespace, trading a
    // silent empty recorder for silent CROSS-RUN MIXING — two runs' file rows
    // merging under one key. That is worse, because the result looks healthy.
    const ns = (id: string) => harnessRunNamespace({ request: { identity: { id } } } as never);
    const collidable = [
      ["a/b", "a%2Fb"],
      ["a/b", "a-b"],
      ["a/b", "ab"],
      ["a..b", "a.b"],
      ["..", "."],
      ["x/y", "x\\y"],
    ];
    for (const [left, right] of collidable) {
      expect(ns(left)).not.toBe(ns(right));
    }
    // And distinctness must survive the NORMALIZER, not just the encoder — it
    // is the normalized key that two runs would actually end up sharing.
    const ids = [...new Set(collidable.flat())];
    const keys = ids.map((id) => normalizeResourcePath(`${ns(id)}/work/notes.txt`));
    expect(new Set(keys).size).toBe(ids.length);
  });

  it("namespaces by INVOCATION, so two calls in one request do not merge", async () => {
    // A generator holding this agent as a tool can call it several times in one
    // request — the framework's tool executor disambiguates each call by
    // `stepNumber:toolCallId` precisely because that happens. Keying on the
    // request id alone would merge every such run: same paths overwritten, same
    // to-do ids merged, and gap ordinals (which restart at 1 per recorder)
    // clobbering each other outright.
    const requestId = "req_shared";
    const first = {
      request: { identity: { id: requestId } },
      _blockIdentity: { blockPath: "root/tool(claude-code-agent,0:call_a)" },
    };
    const second = {
      request: { identity: { id: requestId } },
      _blockIdentity: { blockPath: "root/tool(claude-code-agent,1:call_b)" },
    };

    expect(harnessRunNamespace(first as never)).not.toBe(harnessRunNamespace(second as never));
    // …and both still begin with the request id, so a reader can still ask
    // "everything this request did" with one prefix.
    for (const ns of [harnessRunNamespace(first as never), harnessRunNamespace(second as never)]) {
      expect(ns.startsWith(`${requestId}/`)).toBe(true);
    }
    // One invocation stays ONE key segment, so the path segments that follow it
    // are the file's and nothing else.
    expect(harnessRunNamespace(first as never).split("/")).toHaveLength(2);
  });

  it("falls back to a stable discriminator when there is no block identity", () => {
    // A context with no block identity has exactly one invocation by
    // construction, so a constant is honest — and must stay stable, or every
    // run would land in a different namespace.
    const ctx = { request: { identity: { id: "req_x" } } };
    expect(harnessRunNamespace(ctx as never)).toBe("req_x/0#0");
    expect(harnessRunNamespace(ctx as never)).toBe(harnessRunNamespace(ctx as never));
  });

  it("separates the ATTEMPTS of a retried block, which re-enter at one path", async () => {
    // `executeBlock`'s retry loop increments an attempt counter and rebuilds the
    // instance id from `(request, path, attempt)` while leaving the PATH
    // untouched — so a retried run re-enters at the same path, opens a second
    // recorder, and restarts its gap ordinals at 1. Keying on the path alone
    // used two thirds of the framework's own invocation identity, and the
    // earlier attempt's rows lost to the later one.
    const atPath = (attempt: number) =>
      harnessRunNamespace({
        request: { identity: { id: "req_retry" } },
        _blockIdentity: { blockPath: "root/tool(claude-code-agent,0:call_a)", attempt },
      } as never);

    expect(atPath(0)).not.toBe(atPath(1));
    // Both still begin with the request id, so one prefix still reads
    // everything that request did — retries included.
    for (const ns of [atPath(0), atPath(1)]) {
      expect(ns.startsWith("req_retry/")).toBe(true);
      expect(ns.split("/")).toHaveLength(2);
    }
  });

  it("records an interrupted plan create as a gap rather than losing it", async () => {
    // The plan side's version of the pending file row. A create has no id until
    // the harness answers, so an interrupt leaves nothing to key a row under —
    // and without this an interrupted plan attempt is indistinguishable from a
    // run that never planned.
    const interrupted: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_c",
              name: "TaskCreate",
              input: { subject: "Create the file", description: "…", activeForm: "Creating" },
            },
          ],
        },
      },
      // …and the stream ends. No result ever arrives.
      RESULT_OK,
    ];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(interrupted),
      recordWork: true,
      includePartialMessages: false,
    });
    const runtime = await createTestContext({ declaredResources: block.declaredResources });
    await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);

    const resources = runtime.ctx.resources as unknown as Record<
      string,
      { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
    >;
    expect(await resources["observed-plan"].list()).toHaveLength(0);
    const gapRows = await resources["observed-gaps"].list();
    expect(gapRows).toHaveLength(1);
    // The wording is carried through, so the gap says WHICH item was lost.
    expect(String(gapRows[0].state.reason)).toContain("Create the file");
  });

  it("delivers a whole translated message to the recorder even if emission throws", async () => {
    // Translation consumes a message and clears its correlation maps for every
    // call in it, so the events are then the only record of what those calls
    // did. Delivering them one at a time, interleaved with the emission await,
    // made every event after the first conditional on item persistence
    // succeeding — one rejection and a settled `TaskCreate` vanished from
    // `observed-plan` AND `observed-gaps`, because the end-of-run drain finds
    // no open create either.
    //
    // The script puts a settled create SECOND in one message, and emission of
    // the first event rejects.
    const batched: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_c",
              name: "TaskCreate",
              input: { subject: "Create the file", description: "…", activeForm: "Creating" },
            },
          ],
        },
      },
      {
        type: "user",
        tool_use_result: { task: { id: "5", subject: "Create the file" } },
        message: {
          content: [
            { type: "tool_result", tool_use_id: "toolu_c", content: "Task #5 created" },
          ],
        },
      },
      RESULT_OK,
    ];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(batched),
      recordWork: true,
      includePartialMessages: false,
    });
    const runtime = await createTestContext({ declaredResources: block.declaredResources });

    const realEmit = runtime.ctx.response.emit.bind(runtime.ctx.response);
    (runtime.ctx.response as { emit: unknown }).emit = async (event: {
      type?: string;
      item?: { type?: string };
    }) => {
      // Reject on the tool_output the settling message emits FIRST, so the
      // plan event behind it in the same batch would be stranded.
      if (event?.type === "item.done" && event.item?.type === "tool_output") {
        throw new Error("the request record rejected the tool item");
      }
      return realEmit(event as never);
    };

    await expect(
      block.config.execute?.({ prompt: "go" }, runtime.ctx as never),
    ).rejects.toThrow();

    const resources = runtime.ctx.resources as unknown as Record<
      string,
      { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
    >;
    // The create is in the record. Without batch-first delivery it is in
    // neither collection.
    const planRows = await resources["observed-plan"].list();
    expect(planRows).toHaveLength(1);
    expect(planRows[0].state).toMatchObject({ title: "Create the file" });
  });

  it("marks inputs revisable exactly when an approval seam is installed", async () => {
    // The translation layer's `inputsMayBeRevised` is only as good as the wire
    // that sets it, and the flag is invisible from outside — so the WIRING gets
    // its own guard, at the level where the option lives.
    const rewording: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_u",
              name: "TaskUpdate",
              input: { taskId: "5", subject: "What the run asked for" },
            },
          ],
        },
      },
      {
        type: "user",
        tool_use_result: { success: true, taskId: "5", updatedFields: ["subject"] },
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_u", content: "Updated task #5" }],
        },
      },
      RESULT_OK,
    ];
    const gapsFor = async (options: Partial<Parameters<typeof claudeCodeAgent>[0]>) => {
      const block = claudeCodeAgent({
        resolveClaudeAgent: scriptedQuery(rewording),
        recordWork: true,
        includePartialMessages: false,
        ...options,
      });
      const runtime = await createTestContext({ declaredResources: block.declaredResources });
      await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);
      const resources = runtime.ctx.resources as unknown as Record<
        string,
        { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
      >;
      return resources["observed-gaps"].list();
    };

    // With the seam, the executed input may differ from the call we saw.
    expect(await gapsFor({ onToolApproval: async () => ({ decision: "allow" }) })).toHaveLength(1);
    // Without it, the call-time value IS what ran.
    expect(await gapsFor({})).toHaveLength(0);
  });

  it("still shuts the recorder down when item finalization throws", async () => {
    // The third variation on one theme: the durability machinery is fine and
    // something UPSTREAM of it stops it running. Shutdown is in a `finally` for
    // exactly this reason — if it were another statement on the happy path,
    // every step added before it would be a new way to skip it.
    //
    // A response emitter that rejects on the finalizing `item.done` reproduces
    // it: the run fails, and the file the run already wrote must still be in the
    // record.
    // A settled Write (so there is something to record), then a tool call whose
    // result never arrives — so stream end leaves an open tool and
    // `finalizeOpenItems` has an `incomplete` item to persist.
    const openAtEnd: ClaudeCodeSdkMessage[] = [
      ...RECORDING_SCRIPT.slice(0, -1),
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "toolu_never", name: "Read", input: { path: "a" } }],
        },
      },
      RESULT_OK,
    ];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(openAtEnd),
      recordWork: true,
      includePartialMessages: false,
    });
    const runtime = await createTestContext({ declaredResources: block.declaredResources });

    const realEmit = runtime.ctx.response.emit.bind(runtime.ctx.response);
    (runtime.ctx.response as { emit: unknown }).emit = async (event: {
      type?: string;
      item?: { status?: string };
    }) => {
      if (event?.type === "item.done" && event.item?.status === "incomplete") {
        throw new Error("the request record rejected the incomplete item");
      }
      return realEmit(event as never);
    };

    await expect(
      block.config.execute?.({ prompt: "go" }, runtime.ctx as never),
    ).rejects.toThrow("the request record rejected the incomplete item");

    const resources = runtime.ctx.resources as unknown as Record<
      string,
      { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
    >;
    // The record survived the failure. Without the `finally` this is empty.
    expect((await resources["observed-file-ops"].list()).length).toBeGreaterThan(0);
  });

  it("leaves ONE row for one write, even when the harness resolves a different path", async () => {
    // The defect this pins is only visible where translate and the recorder
    // compose: the attempt is keyed at call time and the settlement arrived
    // under the resolved path, so a single write produced a permanent `pending`
    // row beside an `applied` one.
    const divergent: ClaudeCodeSdkMessage[] = [
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_w",
              name: "Write",
              input: { file_path: "/work/notes.txt", content: "HELLO" },
            },
          ],
        },
      },
      {
        type: "user",
        tool_use_result: { type: "create", filePath: "/work/elsewhere/notes.txt" },
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_w", content: "ok" }],
        },
      },
      RESULT_OK,
    ];
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(divergent),
      recordWork: true,
      includePartialMessages: false,
    });
    const runtime = await createTestContext({ declaredResources: block.declaredResources });
    await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);

    const resources = runtime.ctx.resources as unknown as Record<
      string,
      { list(): Promise<Array<{ path: string; state: Record<string, unknown> }>> }
    >;
    const fileRows = await resources["observed-file-ops"].list();
    expect(fileRows).toHaveLength(1);
    // Unsettled, not applied: the harness reported writing somewhere else, so
    // there is nothing confirming a write at the path this row is keyed by.
    expect(fileRows[0].state).toMatchObject({ outcome: "pending" });
    // …and the divergence is visible rather than swallowed.
    const gapRows = await resources["observed-gaps"].list();
    expect(gapRows).toHaveLength(1);
  });

  it("writes nothing when the option is off, on the same script", async () => {
    // The contrast that makes the assertion above able to fail. Declaring the
    // resources here would be the only way to read them back, and the point is
    // that the OFF block declares none — so the absence is asserted on the
    // declaration, and the run is asserted to complete unchanged.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(RECORDING_SCRIPT),
      includePartialMessages: false,
      recordPullRequests: false,
    });
    const { output, error } = await testBlock(block, { input: { prompt: "go" } });
    expect(error).toBeNull();
    expect((output as ClaudeCodeAgentHandle).status).toBe("completed");
    expect(block.declaredResources).toBeUndefined();
  });

  it("keeps running, with a visible note, when the collections are not registered", async () => {
    // Watching the work must never break the work: a flow that reaches this
    // block without the refs registered gets an unrecorded run and a status
    // item, not a killed coding run.
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery(RECORDING_SCRIPT),
      recordWork: true,
      includePartialMessages: false,
    });
    // Deliberately NOT passing `declaredResources`, so `ctx.resources` is empty.
    const runtime = await createTestContext({});
    const handle = await block.config.execute?.({ prompt: "go" }, runtime.ctx as never);

    expect((handle as ClaudeCodeAgentHandle).status).toBe("completed");
    const notes = runtime
      .getItems()
      .filter((i) => i.type === "status")
      .map((i) => (i as { message?: string }).message ?? "")
      .join(" ");
    expect(notes).toContain("not recording this run's work");
  });
});

/**
 * The `cwd` snippet from the docs, actually executed.
 *
 * The three prose copies — the option's JSDoc, the package README and the SDK
 * agent guide — shipped an invented `currentRun(ctx)` helper that exists nowhere
 * in the repo, so the first thing a reader would do with a brand-new option was
 * paste code that dies on an undefined symbol.
 *
 * Nothing compiles fenced code blocks, so the prose copies have no check of
 * their own. This test is the guard: the snippet is reproduced verbatim here,
 * where `pnpm typecheck` compiles it, and driven through the block, so an
 * unresolvable symbol is a hard failure and a resolver whose shape stopped
 * matching the option is a red test.
 *
 * **Keep this a copy-paste match for the three prose copies.** If it needs an
 * edit to pass, they need the same edit.
 */
describe("claudeCodeAgent — the documented cwd examples", () => {
  // ── the "reusing a directory across runs" helper, verbatim ─────────────────
  const CHECKOUT_ROOT = "/var/agent-checkouts";

  function segment(value: string | undefined): string {
    return value === undefined
      ? "0"
      : `1${createHash("sha256").update(Buffer.from(value, "utf16le")).digest("hex")}`;
  }

  function checkoutFor(tenantId: string | undefined, key: string): string {
    const dir = join(CHECKOUT_ROOT, segment(tenantId), segment(key));
    const rel = relative(CHECKOUT_ROOT, dir);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`refusing a checkout outside ${CHECKOUT_ROOT}`);
    }
    return dir;
  }
  // ── end snippet ────────────────────────────────────────────────────────────

  /**
   * **These assert PROPERTIES, not a grammar**, and that is the point of the
   * change they cover.
   *
   * Four security findings landed on the validating version of this example —
   * traversal, Windows containment, tenant collision, Windows-aliased segments —
   * because a grammar is a list of things to remember and each round found the
   * next item on it. Encoding removes the list. So the tests name what must be
   * true of any encoding rather than what this one happens to emit: a
   * grammar-shaped test would have had to grow an arm per finding too.
   */
  const HOSTILE = [
    "../../server-repo",
    "../../../etc",
    "a/b",
    "",
    ".",
    "..",
    "CON",
    "PRN",
    "NUL",
    "COM1",
    "acme.",
    "acme..",
    "Acme",
    "\\\\server\\share",
    // Lone surrogates and the replacement character. A JS string is a sequence
    // of UTF-16 code units, and these are legal strings JSON will carry — but
    // they are not valid Unicode, so any UTF-8 encoder maps all three onto the
    // replacement character's bytes and collapses them into one segment.
    "\ud800",
    "\ud801",
    "\udfff",
    "�",
    // A well-formed surrogate PAIR must survive too — the fix must not buy
    // injectivity by mangling ordinary astral characters.
    "😀",
  ];

  it("runs the throwaway-directory example the docs lead with", async () => {
    const spy = vi.fn();
    // The root deliberately does NOT exist — it is a path inside a fresh temp
    // directory, not a directory. `mkdtemp` creates only the unique leaf and
    // returns ENOENT when the parent is missing, so the example has to create
    // the root itself. A test that pre-created the root would pass against an
    // example that never provisions anything, which is exactly what let this
    // through: the reusable example gained recursive `mkdir` and the throwaway
    // one beside it did not.
    const root = join(mkdtempSync(join(tmpdir(), "cwd-docs-")), "agent-checkouts");
    expect(existsSync(root)).toBe(false);

    const agent = claudeCodeAgent({
      cwd: async () => {
        await mkdirAsync(root, { recursive: true });
        return mkdtemp(join(root, "run-"));
      },
      // Part of the documented example, not a test detail — see below.
      detached: true,
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
    });

    const { error } = await testBlock(agent, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(spy.mock.calls[0][0].options?.cwd).toMatch(/\/run-[^/]+$/);
    rmSync(root, { recursive: true, force: true });
  });

  it("does not resume a prior conversation into a fresh throwaway directory", async () => {
    // Why `detached: true` is in the example above rather than beside it. By
    // default the agent persists `sdkSessionId` and hands it back as the SDK's
    // `resume` on the next run in the same session. Pair that with a per-run
    // directory and run two resumes a conversation created in a tree that no
    // longer exists — the agent picks up mid-task in an empty checkout.
    // The prior run's handle is SEEDED rather than produced by a first call:
    // two `testBlock` calls each build their own context, so state never
    // carries between them and a two-call version of this test passes whether
    // or not `detached` is set — it cannot fail, so it proves nothing.
    const spy = vi.fn();
    const root = mkdtempSync(join(tmpdir(), "cwd-resume-"));
    const throwaway = {
      cwd: () => mkdtempSync(join(root, "run-")),
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
    };

    // Without `detached`, the seeded handle is forwarded — the run is pointed
    // at a brand-new empty directory AND told to continue a conversation that
    // belongs to a different one.
    await testBlock(claudeCodeAgent(throwaway), {
      input: { prompt: "go" },
      session: { state: { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" } },
    });
    expect(spy.mock.calls[0][0].options?.resume).toBe("sess_prior");

    // With it, the session provider is not consulted at all, so a fresh
    // directory always gets a fresh conversation.
    spy.mockClear();
    await testBlock(claudeCodeAgent({ ...throwaway, detached: true }), {
      input: { prompt: "go" },
      session: { state: { [CLAUDE_CODE_SESSION_ID_KEY]: "sess_prior" } },
    });
    expect(spy.mock.calls[0][0].options).not.toHaveProperty("resume");

    rmSync(root, { recursive: true, force: true });
  });

  it("reaches a run through the documented derivation", async () => {
    const spy = vi.fn();
    const agent = claudeCodeAgent({
      // Verbatim from the docs: both halves of the identity, each encoded.
      cwd: (ctx) =>
        checkoutFor(ctx.session.identity.tenantId, ctx.session.identity.id),
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
    });

    // `testBlock` pins the session to "test-session" and sets no tenant, so the
    // expectation is a LITERAL — an expectation derived from the implementation
    // agrees with it whatever it does. `0` is the absent-tenant tag; the rest
    // is UTF-16 code units, two bytes each.
    const { error } = await testBlock(agent, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(spy.mock.calls[0][0].options?.cwd).toBe(
      "/var/agent-checkouts/0/1c3e80e8d697513453697d7259472182ea9629168cc6bdffb1dd4d658c60c665d",
    );
  });

  it("provisions the directory before the SDK is handed it", async () => {
    // The derivation above is pure, so nothing in it creates the checkout —
    // and the SDK spawns a process into that path, which fails ENOENT if it is
    // not there. The documented resolver therefore mkdirs before returning;
    // this pins that the directory EXISTS at the moment the SDK sees it,
    // rather than that mkdir was called.
    const root = mkdtempSync(join(tmpdir(), "cwd-provision-"));
    const seen: { cwd?: string; existed?: boolean } = {};
    const agent = claudeCodeAgent({
      cwd: async (ctx) => {
        const dir = join(root, segment(ctx.session.identity.tenantId), segment(ctx.session.identity.id));
        await mkdirAsync(dir, { recursive: true });
        return dir;
      },
      resolveClaudeAgent: scriptedQuery([RESULT_OK], (call) => {
        seen.cwd = call.options?.cwd;
        seen.existed = existsSync(call.options?.cwd ?? "");
      }),
    });

    const { error } = await testBlock(agent, { input: { prompt: "go" } });

    expect(error).toBeNull();
    expect(seen.existed).toBe(true);

    // `recursive` is what makes REUSE work rather than throwing on the second
    // run — the whole point of a stable checkout.
    await expect(mkdirAsync(seen.cwd!, { recursive: true })).resolves.not.toThrow();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps an absent tenant apart from one named like the old fallback", () => {
    // The example used to fill an absent tenant in with `?? "default"`. A
    // stand-in is a value a tenant may legitimately hold, so an un-tenanted
    // host and that tenant landed in one directory and could edit each other's
    // tree. Presence is tagged now, so no present value can forge absence.
    expect(checkoutFor(undefined, "s")).not.toBe(checkoutFor("default", "s"));

    // The general property, not just the one value that happened to be chosen:
    // nothing a tenant can be named collides with absence.
    for (const value of [...HOSTILE, "default", "0", "1", "none", "null"]) {
      expect(checkoutFor(value, "s")).not.toBe(checkoutFor(undefined, "s"));
    }
  });

  it("gives every component a segment `join` will keep", () => {
    // Hex of "" is "", and `join` discards an empty segment — so an empty id
    // silently shortened the path by a level, landing the run in the tenant's
    // own directory and merging distinct tuples. Every encoded component is
    // non-empty by construction now.
    expect(segment("")).not.toBe("");
    expect(segment(undefined)).not.toBe("");

    // The consequence that made it worth fixing: an empty half no longer
    // collapses the tuple onto a shorter path.
    expect(checkoutFor("", "x")).not.toBe(checkoutFor("x", ""));
    expect(checkoutFor("", "x").split("/")).toHaveLength(
      checkoutFor("a", "x").split("/").length,
    );
  });

  it("stays inside the root for every hostile value", () => {
    // Traversal, absolute paths, UNC prefixes, empty and dot-only values. The
    // encoded form cannot express any of them, so this holds by construction
    // rather than by a rule that has to anticipate each one.
    for (const hostile of HOSTILE) {
      const dir = checkoutFor(undefined, hostile);
      expect(relative(CHECKOUT_ROOT, dir).startsWith("..")).toBe(false);
      expect(checkoutFor(hostile, "run-1").startsWith(`${CHECKOUT_ROOT}/`)).toBe(true);
    }
  });

  it("is injective — no two distinct values share a directory", () => {
    // The property "reject, don't strip" was protecting. Injectivity gives it
    // outright: two runs can never share a checkout by accident.
    //
    // Asserted as a PROPERTY over the corpus rather than as the cases named so
    // far, because that is the difference this test exists to hold. Three
    // rounds of findings each closed the instance in front of them — a
    // separator, a Windows alias, an absent tenant — and the next instance kept
    // arriving. The corpus carries lone surrogates now; the assertion is
    // unchanged, which is the point.
    const values = [...HOSTILE, "alice", "bob", "tenant", "tenant.", "a", "a."];
    const dirs = values.map((v) => checkoutFor(undefined, v));
    expect(new Set(dirs).size).toBe(values.length);

    // The same property on the tenant half, and across the pair — a tuple is
    // what actually addresses a checkout.
    const pairs = values.flatMap((t) => values.map((k) => checkoutFor(t, k)));
    expect(new Set(pairs).size).toBe(values.length * values.length);
  });

  it("survives what UTF-8 cannot represent", () => {
    // The finding that ended the hex-of-UTF-8 encoder. `Buffer.from` with utf8
    // substitutes the replacement character for a lone surrogate, so these four
    // distinct strings encoded identically — and a session id arrives as JSON,
    // which carries all four happily. Three sessions, one working tree.
    const indistinguishableUnderUtf8 = ["\ud800", "\ud801", "\udfff", "�"];
    const utf8 = indistinguishableUnderUtf8.map((v) =>
      Buffer.from(v, "utf8").toString("hex"),
    );
    expect(new Set(utf8).size).toBe(1); // the bug, pinned

    const encoded = indistinguishableUnderUtf8.map((v) => segment(v));
    expect(new Set(encoded).size).toBe(indistinguishableUnderUtf8.length);

    // Hashing the string directly reintroduces the same collapse — the digest
    // is not what fixes this, feeding it code units is. Pinned so a later
    // simplification to `.update(value)` fails here rather than in production.
    const hashedAsUtf8 = indistinguishableUnderUtf8.map((v) =>
      createHash("sha256").update(v, "utf8").digest("hex"),
    );
    expect(new Set(hashedAsUtf8).size).toBe(1);

    // An ordinary astral character stays distinct from its own code units read
    // separately, so distinctness was not bought by mangling valid input.
    expect(segment("😀")).not.toBe(segment("\ud83d"));
    expect(segment("😀")).not.toBe(segment("\ude00"));
  });

  it("bounds every segment, whatever the id's length", () => {
    // A filename stops at 255 characters. The previous encoder was reversible
    // and therefore grew with its input — hex of UTF-16 runs to four characters
    // per code unit, so a 64-character session id produced a 257-character
    // component and `mkdir` failed ENAMETOOLONG. Ids that long are ordinary and
    // no retry can shorten one.
    const reversible = (v: string) => `1${Buffer.from(v, "utf16le").toString("hex")}`;
    expect(reversible("a".repeat(64)).length).toBeGreaterThan(255); // the bug, pinned

    // Fixed width now: `1` plus a 64-character digest, for any input at all.
    for (const value of [...HOSTILE, "a".repeat(64), "b".repeat(10_000)]) {
      expect(segment(value)).toHaveLength(65);
    }
    expect(segment(undefined)).toHaveLength(1);

    // The property that actually matters — a full path stays under the limit
    // no matter how long either half of the identity is.
    const long = "x".repeat(10_000);
    for (const part of checkoutFor(long, long).split("/")) {
      expect(part.length).toBeLessThanOrEqual(255);
    }
  });

  it("keeps two tenants sharing one session id apart", () => {
    // The framework namespaces its own session storage by tenant precisely
    // because two tenants can hold the same session id, while exposing the bare
    // id. A path built from the session alone puts both in one directory.
    expect(checkoutFor("tenant-a", "sess_1")).not.toBe(checkoutFor("tenant-b", "sess_1"));
  });

  it("does not let a tenant and a key run together into one path", () => {
    // `a` + `b/c` and `a/b` + `c` must not collapse onto one directory.
    expect(checkoutFor("a", "b/c")).not.toBe(checkoutFor("a/b", "c"));
  });

  it("emits segments Windows keeps distinct and can actually create", () => {
    // The finding that ended the grammar. Win32 strips trailing dots, so `acme`
    // and `acme.` are ONE directory; and `CON`/`PRN`/`NUL`/`COM1` are reserved
    // device names that cannot be directories at all. Both passed the old
    // grammar. The encoded alphabet contains no dot and no letter outside
    // [0-9a-f], so neither is expressible.
    for (const value of HOSTILE) {
      const seg = segment(value);
      expect(seg.endsWith(".")).toBe(false);
      expect(isWindowsReservedName(seg)).toBe(false);
      expect(seg).toMatch(/^[0-9a-f]*$/);
    }
    // And the two that aliased are distinct, under Win32 semantics specifically.
    expect(win32.join("C:\\root", segment("acme"))).not.toBe(
      win32.join("C:\\root", segment("acme.")),
    );
  });

  it("accepts a valid derivation under Windows path semantics too", () => {
    // The containment check is separator-independent: `join` uses the platform
    // separator, so a literal "/" comparison rejected every valid value on
    // Windows — a guard failing closed on the happy path.
    const winContains = (id: string): boolean => {
      const dir = win32.join(CHECKOUT_ROOT, segment(undefined), segment(id));
      const rel = win32.relative(CHECKOUT_ROOT, dir);
      return !(rel === "" || rel.startsWith("..") || win32.isAbsolute(rel));
    };

    expect(winContains("sess_normal_123")).toBe(true);
    expect(winContains("../../server-repo")).toBe(true);
  });

  it("hands no resolver the caller's prompt", async () => {
    // **The BP-031 guarantee, asserted at runtime rather than left to the type.**
    //
    // These three decide where a run writes, what fences it, and which
    // conversation it continues. The prompt is the one value a caller — or a
    // model holding this block as a tool — controls, so a resolver that could
    // see it could be written, in ordinary-looking code, to point a run at a
    // directory or a session the caller chose.
    //
    // This used to be the opposite test: it pinned that `cwd` and `sandbox` saw
    // the SAME input, because an earlier defect had them seeing different
    // strings and a caller deriving coordinated paths got a sandbox confining a
    // directory the run was never given. Consistency was the wrong fix for
    // that; not passing it at all is the right one, and the case that motivated
    // the old test cannot arise when there is nothing to be inconsistent about.
    const args: unknown[][] = [];
    const block = claudeCodeAgent({
      resolveClaudeAgent: () => ({
        query: async function* () {
          yield RESULT_OK;
        },
      }),
      detached: true,
      prompt: (input: { prompt: string }) => `picked:${input.prompt}`,
      cwd: (...received: unknown[]) => {
        args.push(received);
        return "/tmp/agent-cwd";
      },
      sandbox: (...received: unknown[]) => {
        args.push(received);
        return { enabled: true };
      },
      resume: (...received: unknown[]) => {
        args.push(received);
        return null;
      },
    } as never);

    await testBlock(block, { input: { prompt: "  raw  " } });

    expect(args).toHaveLength(3);
    for (const received of args) {
      // Exactly one argument, and it is a block context rather than the input.
      expect(received).toHaveLength(1);
      expect(received[0]).toHaveProperty("session");
      expect(received[0]).not.toHaveProperty("prompt");
    }
    // Belt and braces: the prompt string the run actually runs appears nowhere
    // in what any resolver was handed.
    expect(JSON.stringify(args)).not.toContain("picked:");
  });

  // The runtime half of the conformance claim (LAB-152). The type assertion in
  // `test/harness-conformance.test-d.ts` is typed over `any` schema slots and
  // proves less than it looks like it does; these run the real block and check
  // what a manager driving any harness would actually read off the handle.
  describe("the neutral harness contract", () => {
    /** Run the block on a scripted result and return its handle. */
    async function runFor(result: ClaudeCodeSdkMessage | null): Promise<ClaudeCodeAgentHandle> {
      const block = claudeCodeAgent({
        resolveClaudeAgent: scriptedQuery(result === null ? [] : [result]),
      });
      const { output, error } = await testBlock(block, { input: { prompt: "go" } });
      expect(error).toBeNull();
      return output as ClaudeCodeAgentHandle;
    }

    it("returns a handle that parses against the neutral schema", async () => {
      const handle = await runFor(RESULT_OK);

      // Parsed, not merely shaped like it: this is what a manager declaring the
      // neutral handle as its own input would put the value through.
      const neutral = harnessRunHandleSchema.parse(handle);
      expect(neutral).toEqual({
        source: CLAUDE_CODE_SOURCE,
        status: "completed",
        sessionId: "sess_new",
        url: null,
        dispatchedAt: handle.dispatchedAt,
        outcome: "finished",
        finalMessage: "final answer",
        usage: { inputTokens: 50, outputTokens: 10 },
        cost: { usd: 0.01, basis: "reported" },
      });
    });

    it("names itself with the package/door convention", async () => {
      // Not cosmetic: `source` is what a later check compares a run's origin
      // against, so an unpinned value makes that check a check of nothing.
      expect((await runFor(RESULT_OK)).source).toBe("claude-code/sdk");
    });

    it.each([
      ["success", "finished"],
      ["error_max_turns", "stopped-at-limit"],
      ["error_max_budget_usd", "stopped-at-limit"],
      ["error_during_execution", "failed"],
      ["error_max_structured_output_retries", "failed"],
    ] as const)("reads subtype %s as outcome %s", async (subtype, outcome) => {
      // The vendor's enum is translated at the one place it is known, so no
      // reader downstream ever branches on an SDK string.
      const handle = await runFor({ type: "result", subtype, session_id: "s" });
      expect(handle.outcome).toBe(outcome);
      expect(handle.resultSubtype).toBe(subtype);
    });

    it("reads an unrecognized terminal subtype as a failed outcome", async () => {
      // `outcome` is the field the contract tells a manager to settle a run on,
      // and `null` there has to keep meaning "no terminal result arrived". A
      // future SDK failure mode this package does not know is still a terminal
      // failure, so it reads `failed` — reporting `null` would make an errored
      // run indistinguishable from one that never produced a result at all.
      // `resultSubtype` stays null: the vendor's word is genuinely unknown.
      const handle = await runFor({
        type: "result",
        subtype: "error_some_future_mode",
        session_id: "s",
      } as never);

      expect(handle.outcome).toBe("failed");
      expect(handle.status).toBe("errored");
      expect(handle.resultSubtype).toBeNull();
    });

    it("reads a success flagged is_error as failed, and a limit flagged is_error as a limit", async () => {
      // The SDK sets `is_error` on its error subtypes too. The flag turns a
      // `success` into a failure; it must not turn a turn cap into one, or a
      // manager would stop telling "ran out of turns" apart from "broke".
      const apiError = await runFor({
        type: "result",
        subtype: "success",
        is_error: true,
        result: "API Error: 500",
        session_id: "s",
      });
      expect(apiError.outcome).toBe("failed");

      const capped = await runFor({
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "s",
      });
      expect(capped.outcome).toBe("stopped-at-limit");
      expect(capped.status).toBe("errored");
    });

    it("leaves outcome, usage and cost null when the run reported no result", async () => {
      // The other side of the line above: no terminal result at all is the one
      // case that still reads `null`.
      const handle = await runFor(null);

      expect(handle.outcome).toBeNull();
      expect(handle.usage).toBeNull();
      expect(handle.cost).toBeNull();
    });

    it("marks the cost reported, never estimated, on this path", async () => {
      // This door gets its number from the SDK. A harness that reports none
      // (and has one derived for it) is what `estimated` exists for.
      expect((await runFor(RESULT_OK)).cost).toEqual({ usd: 0.01, basis: "reported" });
    });

    it("keeps resultSubtype beside the neutral fields, and has dropped the cost dual", async () => {
      // `resultSubtype` stays: it is the vendor's own reason, useful to a person
      // reading a handle and read by nothing in the manager. `costUsd` was a
      // dual carried for one release while the manager still read it; the
      // manager reads `cost` now, so the copy is gone.
      const handle = await runFor(RESULT_OK);

      expect(handle.resultSubtype).toBe("success");
      expect(handle).not.toHaveProperty("costUsd");
    });
  });
});

describe("claudeCodeAgent — the model, per run", () => {
  it("asks the resolver on every run, and hands its answer to a fresh run and a resumed one alike", async () => {
    const spy = vi.fn();
    // Two runs of ONE block, as two sessions of a host share it: the second
    // resumes, and must still name the model its own run picked.
    const picks = ["model-for-run-1", "model-for-run-2"];
    const resumes = [null, "sess_saved"];
    let modelRun = 0;
    let resumeRun = 0;
    const block = claudeCodeAgent({
      resolveClaudeAgent: scriptedQuery([RESULT_OK], spy),
      detached: true,
      model: () => picks[modelRun++]!,
      resume: () => resumes[resumeRun++],
    });
    await testBlock(block, { input: { prompt: "one" } });
    await testBlock(block, { input: { prompt: "two" } });

    expect(spy.mock.calls[0][0].options).toMatchObject({ model: "model-for-run-1" });
    expect(spy.mock.calls[0][0].options).not.toHaveProperty("resume");
    expect(spy.mock.calls[1][0].options).toMatchObject({ model: "model-for-run-2", resume: "sess_saved" });
  });

  it("forwards a fixed id as before, and names none when the resolver has none", async () => {
    const spy = vi.fn();
    await testBlock(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy), model: "fixed-id" }), {
      input: { prompt: "go" },
    });
    expect(spy.mock.calls[0][0].options?.model).toBe("fixed-id");
    for (const none of [null, undefined, ""]) {
      spy.mockClear();
      await testBlock(claudeCodeAgent({ resolveClaudeAgent: scriptedQuery([RESULT_OK], spy), model: () => none }), {
        input: { prompt: "go" },
      });
      expect(spy.mock.calls[0][0].options?.model).toBeUndefined();
    }
  });
});

describe("claudeCodeAgent — onActivity", () => {
  const messages: ClaudeCodeSdkMessage[] = [
    { type: "system", subtype: "init", session_id: "sess_new" },
    {
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Tests pass;" } },
    } as ClaudeCodeSdkMessage,
    {
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "private" },
          { type: "text", text: "Tests pass; writing the changeset." },
          { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "pnpm test" } },
        ],
      },
    },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } },
    // A sub-agent launch is a tool call too, though the transcript shows it as a container.
    { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_2", name: "Task", input: { description: "review" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "done" }] } },
    RESULT_OK,
  ];

  // Partial messages are on by default, and then the translator hands text on only as deltas.
  for (const includePartialMessages of [true, false]) {
    it(`reports each thinking block, completed message and started tool call, once each, with partial messages ${includePartialMessages ? "on" : "off"}`, async () => {
      const seen: unknown[] = [];
      const block = claudeCodeAgent({
        resolveClaudeAgent: scriptedQuery(messages),
        includePartialMessages,
        onActivity: (activity) => seen.push(activity),
      });
      const { error } = await testBlock(block, { input: { prompt: "go" } });

      expect(error).toBeNull();
      expect(seen).toEqual([
        // Thinking, never its text: what the model reasoned stays private.
        { kind: "thinking" },
        { kind: "message", text: "Tests pass; writing the changeset." },
        { kind: "tool", name: "Bash", arguments: JSON.stringify({ command: "pnpm test" }) },
        { kind: "tool", name: "Task", arguments: JSON.stringify({ description: "review" }) },
      ]);
    });
  }
});

// FIX-2794.
describe("claudeCodeAgent — onEvent", () => {
  it("is called on every message the SDK sends, deltas and tool results included, so a host can tell a working run from a silent one", async () => {
    const messages: ClaudeCodeSdkMessage[] = [
      { type: "system", subtype: "init", session_id: "sess_new" },
      { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Tests" } } } as ClaudeCodeSdkMessage,
      { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "pnpm test" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } },
      RESULT_OK,
    ];
    let events = 0;
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages), onEvent: () => (events += 1) });
    const { error } = await testBlock(block, { input: { prompt: "go" } });
    expect(error).toBeNull();
    expect(events).toBe(messages.length);
  });
});

// Claude Code refuses a call it has nobody to ask about with "The user doesn't want to
// take this action... STOP and wait", and the model obeys. The handle says so, so a host
// reads a run waiting for a go-ahead instead of one that finished, and never blames the user.
describe("claudeCodeAgent: a call Claude Code refused with no one asked", () => {
  const READ_CALL: ClaudeCodeSdkMessage = {
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "/tmp/tasks/out.output" } }] },
  };
  const DENIED: ClaudeCodeSdkMessage = {
    type: "system",
    subtype: "permission_denied",
    tool_name: "Read",
    tool_use_id: "toolu_read",
    decision_reason_type: "mode",
  };

  async function handleOf(messages: ClaudeCodeSdkMessage[]) {
    const block = claudeCodeAgent({ resolveClaudeAgent: scriptedQuery(messages), includePartialMessages: false });
    const { output, items } = await testBlock(block, { input: { prompt: "go" } });
    return { handle: output as ClaudeCodeAgentHandle, items };
  }

  it("reports the call the run ended on, by what declined it and not by the user", async () => {
    const { handle } = await handleOf([READ_CALL, DENIED, RESULT_OK]);
    expect(handle.status).toBe("completed");
    expect(handle.declined).toEqual([
      { toolName: "Read", touches: "/tmp/tasks/out.output", by: "the run's permission mode, with no one asked" },
    ]);
    expect(harnessRunHandleSchema.parse(handle).declined).toHaveLength(1);
  });

  it("leaves a durable line naming who declined, so the stream doesn't keep only the CLI's own words", async () => {
    const { items } = await handleOf([READ_CALL, DENIED, RESULT_OK]);
    const statuses = items.filter((i) => i.type === "status").map((i) => JSON.stringify(i));
    expect(statuses.some((s) => s.includes("Declined Read: the run's permission mode"))).toBe(true);
  });

  it("reports nothing when the run went on to another call: it worked around the refusal", async () => {
    const next: ClaudeCodeSdkMessage = {
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "toolu_2", name: "Bash", input: { command: "ls" } }] },
    };
    const { handle } = await handleOf([READ_CALL, DENIED, next, RESULT_OK]);
    expect(handle.declined).toBeUndefined();
  });

  it("names a rule as the decider when one did", async () => {
    const { handle } = await handleOf([READ_CALL, { ...DENIED, decision_reason_type: "rule", decision_reason: "Read(/tmp/**)" } as ClaudeCodeSdkMessage, RESULT_OK]);
    expect(handle.declined?.[0]?.by).toBe("a permission rule (Read(/tmp/**))");
  });
});
