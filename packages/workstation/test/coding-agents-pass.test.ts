/**
 * The keys an operator names (`workstation.pass`, `WORKSTATION_PASS`) reach every coding agent's run, and no
 * key it didn't name does; a task re-run on another coder keeps them. Claude Code thinks at high effort
 * unless the task's model names another. Each harness's block is replaced by a recorder, so what is read
 * is what the harness hands it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { utility } from "@flow-state-dev/core";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";

const seen = vi.hoisted(() => ({ claude: undefined as any, codex: undefined as any, cursor: undefined as any }));
vi.mock("../../../packages/claude-code/src/sdk/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  claudeCodeAgent: (options: unknown) => ((seen.claude = options), {}),
}));
vi.mock("../../../packages/codex/src/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  codexAgent: (options: unknown) => ((seen.codex = options), {}),
}));
vi.mock("../../../packages/cursor/src/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  cursorAgent: (options: unknown) => ((seen.cursor = options), {}),
}));

const { codingAgents } = await import("../src/lib/coding-harnesses.ts");
const feeds = { cwd: () => "/tmp/run", worktree: () => "/tmp/run", resume: () => undefined, onSession: () => {}, onUsage: () => {} } as never;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Each coder's run environment, as its block was handed it. */
async function envs(pass: readonly string[], account?: Parameters<typeof codingAgents>[0]) {
  for (const harness of (await codingAgents(account, pass)).harnesses()) harness.agent(feeds);
  return { claude: seen.claude.env, codex: seen.codex.client.env, cursor: seen.cursor.env } as Record<string, Record<string, string>>;
}

describe("Workstation's coding agents", () => {
  it("hand every coder's run the keys the operator named, and no key it didn't", async () => {
    vi.stubEnv("LINEAR_API_KEY", "lin-named");
    vi.stubEnv("UNNAMED_SERVER_KEY", "server-only");
    for (const [coder, env] of Object.entries(await envs(["LINEAR_API_KEY"]))) {
      expect(env.LINEAR_API_KEY, coder).toBe("lin-named");
      expect(env, coder).not.toHaveProperty("UNNAMED_SERVER_KEY");
    }
    for (const [coder, env] of Object.entries(await envs([]))) expect(env, coder).not.toHaveProperty("LINEAR_API_KEY");
  });

  // Codex's and Cursor's own start drops a direct key; that each names none of its own is pinned here.
  it("start with the coder's own key and no key for direct model calls", async () => {
    const own = { claude: "CLAUDE_CODE_API_KEY", codex: "CODEX_API_KEY", cursor: "CURSOR_API_KEY" } as const;
    for (const name of [...DIRECT_API_KEY_NAMES, ...Object.values(own)]) vi.stubEnv(name, `value-of-${name}`);
    for (const [coder, env] of Object.entries(await envs([]))) {
      const keys = Object.keys(env).filter((name) => name.endsWith("_API_KEY"));
      expect(keys, coder).toEqual([own[coder as keyof typeof own]]);
    }
  });

  it("let the GitHub account's variables win over a named key of the same name", async () => {
    vi.stubEnv("GH_TOKEN", "the-operators");
    const account = { token: "the-agents", name: "Agent", email: "agent@example.com" };
    for (const [coder, env] of Object.entries(await envs(["GH_TOKEN"], account))) expect(env.GH_TOKEN, coder).toBe("the-agents");
  });

  // Which program that is, and when it is the SDK's instead, is each harness's to pin.
  it("start the user's own Claude Code and Codex when those are newer", async () => {
    for (const harness of (await codingAgents(undefined, [])).harnesses()) harness.agent(feeds);
    expect(seen.claude.resolveClaudeAgent).toBeTypeOf("function");
    expect(seen.codex.resolveCodexClient).toBeTypeOf("function");
  });

  // A model's own effort winning over this default is claude-code's to pin.
  it("run Claude Code at high effort by default", async () => {
    const claude = (await codingAgents(undefined, [])).harnesses().find((harness) => harness.id === "claude-code")!;
    claude.agent(feeds);
    expect(seen.claude.effort).toBe("high");
  });

  // Their own web tools are out of the check's reach, and their runs are told that much.
  it("have what they read themselves checked, all three, and Codex and Cursor told what isn't", async () => {
    const outsideText = utility.outsideTextCheck({ model: "typesafe-ai/jev" });
    const harnesses = (await codingAgents(undefined, [], { outsideText })).harnesses();
    for (const harness of harnesses) harness.agent(feeds);
    expect([seen.claude.outsideText, seen.codex.outsideText, seen.cursor.outsideText]).toEqual([outsideText, outsideText, outsideText]);
    expect(harnesses.map((harness) => [harness.id, harness.readsUnchecked])).toEqual([["claude-code", undefined], ["codex", ["web search"]], ["cursor", ["web search", "web fetch"]]]);
  });

  // Off, a run is the same whoever operates the machine; on, Claude Code reads the operator's own ~/.claude too.
  it("load the operator's own Claude Code settings only when the setting turns them on", async () => {
    const claudeRun = async (on?: boolean) => {
      const agents = on === undefined ? await codingAgents(undefined, []) : await codingAgents(undefined, [], { claudeUserSettings: on });
      agents.harnesses().find((harness) => harness.id === "claude-code")!.agent(feeds);
      return seen.claude;
    };
    expect((await claudeRun()).settingSources).toEqual(["project"]);
    expect((await claudeRun(false)).settingSources).toEqual(["project"]);
    const on = await claudeRun(true);
    expect(on.settingSources).toEqual(["user", "project"]);
    expect(on.settings.disableAllHooks).toBe(true);
  });

  // A read-only turn has no shell, so GitHub reads are one tool its host serves; the token stays in the server.
  it("give Claude Code's runs a GitHub reader only when the setting is on, and no coder's run the token", async () => {
    vi.stubEnv("GITHUB_TOKEN", "from-the-server-env");
    const built = async (githubReads?: { token: string | undefined }) => {
      for (const harness of (await codingAgents(undefined, [], githubReads === undefined ? {} : { githubReads })).harnesses()) harness.agent(feeds);
      return { claude: seen.claude, codex: seen.codex, cursor: seen.cursor };
    };
    const off = await built();
    expect(off.claude.readTools).toBeUndefined();
    const on = await built({ token: "ghp_operator" });
    expect(Object.keys(on.claude.readTools)).toEqual(["github"]);
    expect(on.claude.readTools.github.tools.map((tool: { name: string }) => tool.name)).toEqual(["readGitHub"]);
    // Only Claude Code takes one: Codex's and Cursor's read-only runs are still offline.
    expect(on.codex.readTools).toBeUndefined();
    expect(on.cursor.readTools).toBeUndefined();
    for (const env of [on.claude.env, on.codex.client.env, on.cursor.env]) expect(JSON.stringify(env)).not.toContain("ghp_operator");
  });

  // A `full` run's `gh` acts as the agent account when there is one; a read-only turn reading as the operator would see more than the run that carries its plan out.
  it("read GitHub as the agents' account when there is one, else as the operator", async () => {
    const seenAuth: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => (seenAuth.push((init.headers as Record<string, string>).authorization!), Response.json({})));
    try {
      const readAs = async (account?: Parameters<typeof codingAgents>[0]) => {
        for (const harness of (await codingAgents(account, [], { githubReads: { token: "ghp_operator" } })).harnesses()) harness.agent(feeds);
        await seen.claude.readTools.github.tools[0].call({ path: "/repos/o/r/pulls/1" }, {});
        return seenAuth.at(-1);
      };
      expect(await readAs()).toBe("Bearer ghp_operator");
      expect(await readAs({ token: "ghp_agent", name: "Agent", email: "agent@example.com" })).toBe("Bearer ghp_agent");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Off, Codex reaches what Claude Code does (Linear, the PR's branch); on, it still commits and has the network, and writes only its own folders.
  it("run Codex unsandboxed unless the setting turns its sandbox on, and never have it commit through the host", async () => {
    const codexRun = async (codexSandbox?: boolean) => {
      const codex = (await codingAgents(undefined, [], { codexSandbox })).harnesses().find((harness) => harness.id === "codex")!;
      // `contained` is the level under which a run is told it can't commit.
      expect(codex.access).toBeUndefined();
      codex.agent(feeds);
      return seen.codex;
    };
    for (const off of [await codexRun(), await codexRun(false)]) {
      expect(off.thread).toMatchObject({ sandboxMode: "danger-full-access", approvalPolicy: "never", networkAccessEnabled: true });
      expect(off.runConfig).toBeUndefined();
    }
    const on = await codexRun(true);
    expect(on.thread.sandboxMode).toBeUndefined();
    const profile = on.runConfig({ workingDirectory: "/tmp/run", writableDirectories: ["/repo/.git/objects"] }).join("\n");
    expect(profile).toContain('":root"="read"');
    for (const written of ["/tmp/run", "/repo/.git/objects", ":tmpdir", ":slash_tmp"]) expect(profile).toContain(`"${written}"="write"`);
    expect(profile).toContain("network.enabled=true");
  });
});
