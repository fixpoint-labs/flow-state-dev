/**
 * The keys an operator names (`teammates.pass`, `TEAMMATES_PASS`) reach every coding agent's run, and no
 * key it didn't name does; a task re-run on another coder keeps them. Claude Code thinks at high effort
 * unless the task's model names another. Each harness's block is replaced by a recorder, so what is read
 * is what the harness hands it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("Teammates' coding agents", () => {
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

  // A model's own effort winning over this default is claude-code's to pin.
  it("run Claude Code at high effort by default", async () => {
    const claude = (await codingAgents(undefined, [])).harnesses().find((harness) => harness.id === "claude-code")!;
    claude.agent(feeds);
    expect(seen.claude.effort).toBe("high");
  });

  // Off, a run is the same whoever operates the machine; on, Claude Code reads the operator's own ~/.claude too.
  it("load the operator's own Claude Code settings only when the setting turns them on", async () => {
    const claudeRun = async (on?: boolean) => {
      const agents = on === undefined ? await codingAgents(undefined, []) : await codingAgents(undefined, [], on);
      agents.harnesses().find((harness) => harness.id === "claude-code")!.agent(feeds);
      return seen.claude;
    };
    expect((await claudeRun()).settingSources).toEqual(["project"]);
    expect((await claudeRun(false)).settingSources).toEqual(["project"]);
    const on = await claudeRun(true);
    expect(on.settingSources).toEqual(["user", "project"]);
    expect(on.settings.disableAllHooks).toBe(true);
  });
});
