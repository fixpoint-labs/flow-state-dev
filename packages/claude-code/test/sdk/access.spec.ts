/**
 * `claudeCodeAgent({ access })` (FIX-2900, FIX-2997): each level the run is
 * fed maps to Claude Code's own limits, whatever the host's option bag allows.
 * A run fed `read-only` reaches the SDK with reading tools only, and loads
 * nothing from its checkout that could widen that or start a process.
 * `contained` runs in the containment sandbox on its folder, with a hook that
 * refuses a file tool's write outside it. `full` runs with no sandbox. A run
 * fed nothing gets the host's options.
 *
 * The first half reads the options the block hands a scripted `query`. The
 * second drives the installed Agent SDK against a fake CLI that records its
 * arguments, so the claim is about how a real run is started.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { claudeCodeAgent, type ClaudeCodeAgentOptions } from "../../src/sdk/agent";
import { claudeCodeHarness } from "../../src/sdk/harness";
import type { ClaudeCodeQuery, ClaudeCodeQueryOptions, ClaudeCodeSdkMessage, ResolveClaudeCodeAgent } from "../../src/sdk/types";

const RESULT_OK: ClaudeCodeSdkMessage = { type: "result", subtype: "success", result: "done", session_id: "sess_read_only" };

/** A scripted `query` that records the options the block handed it. */
function scripted(seen: ClaudeCodeQueryOptions[]): ResolveClaudeCodeAgent {
  return () => ({
    query: async function* (args) {
      seen.push(args.options!);
      yield RESULT_OK;
    },
  });
}

/** The kit's own option bag: what `claudeCodeHarness()` hands every run, plus an approval seam. */
const KIT: Partial<ClaudeCodeAgentOptions> = {
  allowedTools: ["Read", "Write", "Edit", "Bash"],
  permissionMode: "acceptEdits",
  settingSources: ["project"],
  settings: { disableAllHooks: false, permissions: { allow: ["Bash"] } },
  onToolApproval: () => ({ decision: "allow" }),
};

/** A host's bag that reaches past the place: its own wider sandbox, and a tool of its own disallowed. */
const WIDE: Partial<ClaudeCodeAgentOptions> = {
  ...KIT,
  disallowedTools: ["WebFetch"],
  sandbox: { enabled: true, filesystem: { allowWrite: ["/", "/home"] } },
};

async function optionsFor(access: HarnessAccess | undefined, options: Partial<ClaudeCodeAgentOptions> = KIT): Promise<ClaudeCodeQueryOptions> {
  const seen: ClaudeCodeQueryOptions[] = [];
  const result = await testBlock(
    claudeCodeAgent({ ...options, ...(access === undefined ? {} : { access: () => access }), resolveClaudeAgent: scripted(seen) }),
    { input: { prompt: "go" } },
  );
  expect(result.error ?? null).toBeNull();
  return seen[0]!;
}

describe("a read-only Claude Code run", () => {
  it("is offered Read, Grep and Glob only, in dontAsk, over the host's tools, mode and approval seam", async () => {
    const options = await optionsFor("read-only");
    expect(options.tools).toEqual(["Read", "Grep", "Glob"]);
    expect(options.allowedTools).toEqual(["Read", "Grep", "Glob"]);
    expect(options.permissionMode).toBe("dontAsk");
    expect(options.canUseTool).toBeUndefined();
  });

  it("loads no checkout settings, hooks or MCP servers, and relays no host MCP tools", async () => {
    let relayed = 0;
    const options = await optionsFor("read-only", { ...KIT, mcpTools: () => ((relayed += 1), {}) });
    expect(options.settingSources).toEqual([]);
    expect(options.strictMcpConfig).toBe(true);
    expect(options.mcpServers).toEqual({});
    expect(options.settings).toMatchObject({ disableAllHooks: true, disableClaudeAiConnectors: true });
    // Never resolved, so no server the host relays is even connected.
    expect(relayed).toBe(0);
  });

  // A read-only run has no shell and no fetch, so a host that wants it to read an outside
  // service has to vouch for one tool set. Nothing else the host relays gets through.
  describe("with read tools the host vouched for", () => {
    const readTools = {
      github: { tools: [{ name: "readGitHub", inputSchema: { type: "object" }, call: async () => ({}) }] },
    };
    const writeTools = { other: { tools: [{ name: "poke", inputSchema: { type: "object" }, call: async () => ({}) }] } };

    it("serves them and allows them without asking, beside the reading tools", async () => {
      const options = await optionsFor("read-only", { ...KIT, readTools });
      expect(Object.keys(options.mcpServers ?? {})).toEqual(["github"]);
      expect(options.strictMcpConfig).toBe(true);
      expect(options.tools).toEqual(["Read", "Grep", "Glob"]);
      expect(options.allowedTools).toEqual(["Read", "Grep", "Glob", "mcp__github__readGitHub"]);
      expect(options.permissionMode).toBe("dontAsk");
    });

    it("still drops every other tool the host relays", async () => {
      const options = await optionsFor("read-only", { ...KIT, readTools, mcpTools: writeTools });
      expect(Object.keys(options.mcpServers ?? {})).toEqual(["github"]);
      expect(options.allowedTools).not.toContain("mcp__other__poke");
    });

    it("leaves a run that isn't read-only with the host's tools alone: it has a shell of its own", async () => {
      const options = await optionsFor("full", { ...KIT, readTools, mcpTools: writeTools });
      expect(Object.keys(options.mcpServers ?? {})).toEqual(["other"]);
      expect((await optionsFor("full", { ...KIT, readTools })).mcpServers).toBeUndefined();
    });

    // The host serves these to every run it starts: a run that ends must not shut what the next one uses.
    it("never closes them, but still closes the tools a run that isn't read-only was handed", async () => {
      let readClosed = 0;
      let handedClosed = 0;
      const owned = { github: { ...readTools.github, close: () => void (readClosed += 1) } };
      const handed = { other: { ...writeTools.other, close: () => void (handedClosed += 1) } };
      await optionsFor("read-only", { ...KIT, readTools: owned, mcpTools: handed });
      expect([readClosed, handedClosed]).toEqual([0, 0]);
      await optionsFor("full", { ...KIT, readTools: owned, mcpTools: handed });
      expect([readClosed, handedClosed]).toEqual([0, 1]);
    });

    it("builds the read-only MCP set once: one in-process server per tool set", async () => {
      const options = await optionsFor("read-only", { ...KIT, readTools });
      const servers = Object.values(options.mcpServers ?? {}) as Array<{ instance?: unknown }>;
      expect(servers).toHaveLength(1);
      expect(options.settings).toMatchObject({ disableAllHooks: true, disableClaudeAiConnectors: true });
    });

    it("a read-only run with none is as before: no MCP server", async () => {
      expect((await optionsFor("read-only", { ...KIT, mcpTools: writeTools })).mcpServers).toEqual({});
    });
  });

  it("the block lists every level, and so does the harness's", async () => {
    expect(claudeCodeAgent({}).enforcesAccess).toEqual(["read-only", "contained", "full"]);
    const feeds = { cwd: () => "/tmp/run", worktree: () => "/tmp/run", resume: () => null, onSession: () => {}, onUsage: () => {}, access: () => "read-only" as const };
    expect(claudeCodeHarness().agent(feeds).enforcesAccess).toEqual(["read-only", "contained", "full"]);
  });
});

type PreToolUse = (input: Record<string, unknown>, id: string | undefined, o: { signal: AbortSignal }) => Promise<Record<string, unknown>>;

/** The contained run's own PreToolUse hooks, as the SDK would call them. */
function fenceOf(options: ClaudeCodeQueryOptions): (tool: string, input: Record<string, unknown>) => Promise<Record<string, unknown>> {
  const matchers = (options as { hooks?: { PreToolUse?: Array<{ hooks: PreToolUse[] }> } }).hooks?.PreToolUse ?? [];
  const hooks = matchers.flatMap((m) => m.hooks);
  return async (tool, input) => {
    for (const hook of hooks) {
      const out = await hook({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: input }, "t1", { signal: new AbortController().signal });
      if (Object.keys(out).length > 0) return out;
    }
    return {};
  };
}

const denied = (out: Record<string, unknown>) =>
  (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision === "deny";

describe("a contained Claude Code run", () => {
  const place = () => realpathSync(mkdtempSync(join(tmpdir(), "claude-contained-")));

  it("runs in the containment sandbox on its folder alone, which fails rather than run unsandboxed", async () => {
    const root = place();
    const options = await optionsFor("contained", { ...WIDE, cwd: () => root });
    // The host's wider allowWrite is gone: the place is the only writable path.
    expect(options.sandbox).toEqual({
      enabled: true,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      filesystem: { allowWrite: [root] },
    });
  });

  it("loads no checkout settings, and has no tool that moves it out of its folder", async () => {
    const root = place();
    const options = await optionsFor("contained", { ...WIDE, cwd: () => root });
    expect(options.settingSources).toEqual([]);
    expect(options.disallowedTools).toEqual(expect.arrayContaining(["WebFetch", "EnterWorktree", "ExitWorktree"]));
    // The host's approval seam stays: under contained a user may still approve a call.
    expect(options.canUseTool).toBeTypeOf("function");
  });

  it("refuses a file tool's write outside its folder, which the sandbox lets through once a host approves it", async () => {
    const root = place();
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "claude-outside-")));
    mkdirSync(join(root, "src"));
    symlinkSync(outside, join(root, "out-link"));
    const fence = fenceOf(await optionsFor("contained", { ...WIDE, cwd: () => root }));

    for (const tool of ["Write", "Edit", "MultiEdit"]) {
      expect(denied(await fence(tool, { file_path: join(outside, "x.txt") }))).toBe(true);
      expect(denied(await fence(tool, { file_path: "../escape.txt" }))).toBe(true);
      // A link inside the place that points out of it is outside.
      expect(denied(await fence(tool, { file_path: join(root, "out-link", "x.txt") }))).toBe(true);
      expect(denied(await fence(tool, { file_path: join(root, "src", "a.ts") }))).toBe(false);
      expect(denied(await fence(tool, { file_path: "src/new/b.ts" }))).toBe(false);
    }
    expect(denied(await fence("NotebookEdit", { notebook_path: join(outside, "n.ipynb") }))).toBe(true);
    expect(denied(await fence("NotebookEdit", { notebook_path: join(root, "n.ipynb") }))).toBe(false);
    // The shell is the sandbox's to fence, and reading is not a write.
    expect(denied(await fence("Bash", { command: `touch ${outside}/y` }))).toBe(false);
    expect(denied(await fence("Read", { file_path: join(outside, "x.txt") }))).toBe(false);
  });

  it("gets no run with no folder to be contained in", async () => {
    const seen: ClaudeCodeQueryOptions[] = [];
    const result = await testBlock(claudeCodeAgent({ ...KIT, access: () => "contained", resolveClaudeAgent: scripted(seen) }), { input: { prompt: "go" } });
    expect(seen).toHaveLength(0);
    expect(String(result.error?.message)).toMatch(/contained/);
  });
});

describe("a full Claude Code run", () => {
  it("runs with no sandbox, whatever the host set, and the host's other options", async () => {
    const options = await optionsFor("full", WIDE);
    expect(options.sandbox).toBeUndefined();
    expect(options.permissionMode).toBe("acceptEdits");
    expect(options.settingSources).toEqual(["project"]);
  });
});

describe("a Claude Code run fed nothing", () => {
  it("gets the host's options as before", async () => {
    const options = await optionsFor(undefined, WIDE);
    expect(options.tools).toBeUndefined();
    expect(options.permissionMode).toBe("acceptEdits");
    expect(options.allowedTools).toEqual(expect.arrayContaining(["Read", "Write", "Edit", "Bash"]));
    expect(options.settingSources).toEqual(["project"]);
    expect(options.canUseTool).toBeTypeOf("function");
    expect(options.sandbox).toEqual(WIDE.sandbox);
    expect(options.disallowedTools).toEqual(["WebFetch"]);
    // Only the run's report of what it loaded listens; no callback decides a call.
    expect(Object.keys((options as { hooks?: object }).hooks ?? {})).toEqual(["PreToolUse"]);
    expect(await fenceOf(options)("Write", { file_path: "/etc/passwd" })).toEqual({});
  });
});

describe("a Claude Code harness value", () => {
  it("says its own level", () => {
    expect(claudeCodeHarness({ access: "contained" }).access).toBe("contained");
    expect(claudeCodeHarness().access).toBeUndefined();
  });

  // FIX-2878, FIX-2900 "one vocabulary": the plan harness is read-only on its own value, the neutral
  // mark a host reads to know its runs are plan runs, so no host checks the `claude-code-plan` id. A
  // wider level asked of it can't widen it: a plan worker never writes.
  it.each([undefined, "contained", "full", "read-only"] as const)("on the plan value is read-only, asked %s", (asked) => {
    expect(claudeCodeHarness({ plan: true, ...(asked === undefined ? {} : { access: asked }) }).access).toBe("read-only");
  });
});

const FAKE_CLI = resolve(import.meta.dirname, "fake-claude-argv.mjs");
const realSdkWithFakeCli: ResolveClaudeCodeAgent = async () => {
  const sdk = (await import("@anthropic-ai/claude-agent-sdk")) as unknown as { query: ClaudeCodeQuery };
  return { query: (args) => sdk.query({ ...args, options: { ...args.options, pathToClaudeCodeExecutable: FAKE_CLI } as never }) };
};
const flagValue = (argv: string[], flag: string): string | undefined => {
  const joined = argv.find((arg) => arg.startsWith(`${flag}=`));
  if (joined !== undefined) return joined.slice(flag.length + 1);
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
};

describe("a read-only Claude Code run, through the installed SDK", () => {
  it("starts the CLI with the reading tools, dontAsk, no setting sources and the strict MCP set", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "claude-read-only-")));
    const block = claudeCodeAgent({ ...KIT, access: () => "read-only", resolveClaudeAgent: realSdkWithFakeCli, cwd: () => dir });
    const result = await testBlock(block, { input: { prompt: "go" } });
    expect(String(result.error?.message)).toMatch(/exited with code 1/);
    const file = join(dir, "seen-argv.json");
    expect(existsSync(file)).toBe(true);
    const argv = JSON.parse(readFileSync(file, "utf8")) as string[];
    expect(flagValue(argv, "--tools")).toBe("Read,Grep,Glob");
    expect(flagValue(argv, "--permission-mode")).toBe("dontAsk");
    expect(flagValue(argv, "--setting-sources")).toBe("");
    expect(argv).toContain("--strict-mcp-config");
  }, 30_000);
});
