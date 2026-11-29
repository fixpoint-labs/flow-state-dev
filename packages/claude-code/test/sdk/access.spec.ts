/**
 * `claudeCodeAgent({ access })` (FIX-2900, FIX-2997): each level the run is
 * fed maps to Claude Code's own limits, whatever the host's option bag allows.
 * A run fed `read-only` reaches the SDK with reading tools only, and loads
 * nothing from its checkout that could widen that or start a process.
 * `contained` runs in the containment sandbox on its folder, with no file
 * tool that writes. `full` runs with no sandbox. A run
 * fed nothing gets the host's options.
 *
 * The first half reads the options the block hands a scripted `query`. The
 * second drives the installed Agent SDK against a fake CLI that records its
 * arguments, so the claim is about how a real run is started.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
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

  it("the block lists every level, and so does the harness's", async () => {
    expect(claudeCodeAgent({}).enforcesAccess).toEqual(["read-only", "contained", "full"]);
    const feeds = { cwd: () => "/tmp/run", worktree: () => "/tmp/run", resume: () => null, onSession: () => {}, onUsage: () => {}, access: () => "read-only" as const };
    expect(claudeCodeHarness().agent(feeds).enforcesAccess).toEqual(["read-only", "contained", "full"]);
  });
});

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

  it("has no file tool that writes, so it writes through the sandboxed shell alone", async () => {
    const root = place();
    // A host that offers and approves the file tools: they still aren't there.
    const options = await optionsFor("contained", { ...WIDE, cwd: () => root, tools: ["Bash", "Read", "Write", "Edit"] } as never);
    expect(options.disallowedTools).toEqual(expect.arrayContaining(["Write", "Edit", "MultiEdit", "NotebookEdit"]));
    expect(options.disallowedTools).not.toContain("Bash");
    expect(options.disallowedTools).not.toContain("Read");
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
    expect((options as { hooks?: unknown }).hooks).toBeUndefined();
  });
});

describe("a Claude Code harness value", () => {
  it("says its own level", () => {
    expect(claudeCodeHarness({ access: "contained" }).access).toBe("contained");
    expect(claudeCodeHarness().access).toBeUndefined();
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
