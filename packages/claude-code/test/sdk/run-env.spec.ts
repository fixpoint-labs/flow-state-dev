/**
 * What a Claude Code process starts with. The `claude` program takes a key it
 * finds in its environment over a sign-in, so a server's key for direct model
 * calls would bill every coding run to an account nobody chose for coding.
 * Claude Code gets its own key, or none and its own sign-in.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { claudeCodeRunEnv } from "../../src/sdk/run-env";

afterEach(() => vi.unstubAllEnvs());

describe("claudeCodeRunEnv", () => {
  it("drops every key for direct model calls, whoever put it there", () => {
    const direct = Object.fromEntries(DIRECT_API_KEY_NAMES.map((name) => [name, "sk-direct"]));
    expect(claudeCodeRunEnv({ PATH: "/bin", ...direct })).toEqual({ PATH: "/bin" });
  });

  it("hands Claude Code its own key under the name the program reads, over a direct key", () => {
    expect(claudeCodeRunEnv({ ANTHROPIC_API_KEY: "sk-direct", CLAUDE_CODE_API_KEY: "sk-own" })).toEqual({ ANTHROPIC_API_KEY: "sk-own" });
  });

  it("reads an empty key as none, so it doesn't hide a sign-in", () => {
    expect(claudeCodeRunEnv({ PATH: "/bin", CLAUDE_CODE_API_KEY: " " })).toEqual({ PATH: "/bin" });
  });

  it("keeps every other way to sign in", () => {
    const env = { CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_AUTH_TOKEN: "g", ANTHROPIC_BASE_URL: "http://gateway" };
    expect(claudeCodeRunEnv(env)).toEqual(env);
  });

  // An ignored setting would leave a person believing it still picks who pays.
  it("refuses FSD_CLAUDE_CODE_AUTH by name, saying what replaces it", () => {
    vi.stubEnv("FSD_CLAUDE_CODE_AUTH", "prefer-login");
    expect(() => claudeCodeRunEnv({})).toThrow(/FSD_CLAUDE_CODE_AUTH is gone.*CLAUDE_CODE_API_KEY.*Remove FSD_CLAUDE_CODE_AUTH/);
  });
});
