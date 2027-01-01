/**
 * What a Claude Code run's process can read out of its environment.
 *
 * Driven through the **installed Agent SDK** against a fake CLI that records
 * the environment it was started with, so the claim is about the real spawn
 * rather than about the options object the block builds. A model with a shell
 * tool can read anything that environment holds, which is why the default and
 * the allowlisted case are both pinned here: the default holds only Claude
 * Code's pass list, and a host's own list is what it relies on to keep its
 * secrets out of the run.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testBlock } from "@flow-state-dev/testing";
import { harnessEnv } from "@flow-state-dev/core/harness";
import { claudeCodeAgent } from "../../src/sdk/agent";
import type { ClaudeCodeQuery, ResolveClaudeCodeAgent } from "../../src/sdk/types";

const FAKE_CLI = resolve(import.meta.dirname, "fake-claude-env.mjs");
const SECRET = "HARNESS_ENV_SPEC_SERVER_SECRET";

/** The real SDK's `query`, pointed at the fake CLI instead of the real one. */
const realSdkWithFakeCli: ResolveClaudeCodeAgent = async () => {
  const sdk = (await import("@anthropic-ai/claude-agent-sdk")) as unknown as { query: ClaudeCodeQuery };
  return {
    query: (args) =>
      sdk.query({ ...args, options: { ...args.options, pathToClaudeCodeExecutable: FAKE_CLI } as never }),
  };
};

/** Run the block once in a fresh directory; return the environment its process saw. */
async function envSeenByRun(env?: Record<string, string>): Promise<Record<string, string>> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "harness-env-")));
  const block = claudeCodeAgent({
    resolveClaudeAgent: realSdkWithFakeCli,
    cwd: () => dir,
    ...(env !== undefined ? { env } : {}),
  });
  // The fake exits 1 once it has written the file, so the run fails — for that
  // reason and no other. Anything else (the SDK never reaching the spawn, a
  // missing `node`) would leave no file and must not pass as "saw nothing".
  const result = await testBlock(block, { input: { prompt: "go" } });
  expect(String(result.error?.message)).toMatch(/exited with code 1/);
  const file = join(dir, "seen-env.json");
  expect(existsSync(file)).toBe(true);
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the environment a Claude Code run's process inherits", () => {
  it("is only Claude Code's pass list when no env is given, so a server secret never reaches the run", async () => {
    // A direct `claudeCodeAgent()` is as safe as the harness kit's: a host that
    // forgets `env` must not hand a model with a shell every secret it holds.
    vi.stubEnv(SECRET, "server-only");
    vi.stubEnv("CLAUDE_CODE_API_KEY", "sk-for-the-run");

    const seen = await envSeenByRun();

    expect(SECRET in seen).toBe(false);
    // Named in the pass list, so the run can still sign in and find its tools.
    expect(seen.ANTHROPIC_API_KEY).toBe("sk-for-the-run");
    expect(seen.PATH).toBe(process.env.PATH);
  });

  it("holds no key for direct model calls, so the run signs in instead", async () => {
    // A server keeps the key for direct model calls; the harness must not bill it.
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-for-direct-calls");

    const seen = await envSeenByRun();

    expect("ANTHROPIC_API_KEY" in seen).toBe(false);
    expect(seen.PATH).toBe(process.env.PATH);
  });

  it("is the server's whole process.env when the host passes it, secrets included, less the keys for direct model calls", async () => {
    // The way back to the old behaviour is explicit, never the default.
    vi.stubEnv(SECRET, "server-only");

    vi.stubEnv("ANTHROPIC_API_KEY", "sk-for-direct-calls");

    const seen = await envSeenByRun({ ...(process.env as Record<string, string>) });

    expect(seen[SECRET]).toBe("server-only");
    expect("ANTHROPIC_API_KEY" in seen).toBe(false);
  });

  it("holds only what harnessEnv names, so an unnamed server secret never reaches the run", async () => {
    vi.stubEnv(SECRET, "server-only");
    vi.stubEnv("HARNESS_ENV_SPEC_PASSED", "for-the-run");

    const seen = await envSeenByRun(harnessEnv({ pass: ["PATH", "HARNESS_ENV_SPEC_PASSED"] }));

    expect(SECRET in seen).toBe(false);
    expect(seen.HARNESS_ENV_SPEC_PASSED).toBe("for-the-run");
    // PATH is passed only because it was named; here the SDK finds `node` through it to start the fake.
    expect(seen.PATH).toBe(process.env.PATH);
    // Nothing else is carried over. The SDK sets four markers of its own on
    // every process it starts, and macOS adds `__CF_USER_TEXT_ENCODING` to
    // every process that links CoreFoundation — which Node does — whatever
    // environment its parent handed it. None came from the server's
    // environment, so none is what this spec is measuring; everything
    // beyond them is what was named.
    const notFromTheServer = [
      "BUN_ENABLE_CRASH_REPORTING",
      "CLAUDE_AGENT_SDK_VERSION",
      "CLAUDE_CODE_ENTRYPOINT",
      "CLAUDE_CODE_SDK_READS_SESSION_STATE",
      "__CF_USER_TEXT_ENCODING",
    ];
    expect(Object.keys(seen).filter((k) => !notFromTheServer.includes(k)).sort()).toEqual([
      "HARNESS_ENV_SPEC_PASSED",
      "PATH",
    ]);
  });
});
