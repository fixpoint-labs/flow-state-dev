/**
 * `FSD_CLAUDE_CODE_AUTH`: whether a server's `ANTHROPIC_API_KEY` reaches a
 * Claude Code process. Claude Code takes a key over a sign-in whenever it sees
 * one, so holding the key back is the only way a server that keeps a key for
 * direct model calls can run the harness on its `claude` sign-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyClaudeCodeAuthPreference,
  readClaudeCodeAuthPreference,
  resetClaudeCodeAuthPreferenceCache,
} from "../../src/sdk/auth-preference";

const WITH_KEY = { PATH: "/bin", HOME: "/home/u", ANTHROPIC_API_KEY: "sk-direct" };
const WITHOUT_KEY = { PATH: "/bin", HOME: "/home/u" };

beforeEach(() => resetClaudeCodeAuthPreferenceCache());

describe("readClaudeCodeAuthPreference", () => {
  it("is api-key when unset, so a server that never sets it keeps today's behaviour", () => {
    expect(readClaudeCodeAuthPreference({})).toBe("api-key");
    expect(readClaudeCodeAuthPreference({ FSD_CLAUDE_CODE_AUTH: " " })).toBe("api-key");
  });

  it("refuses an unknown value, so a typo never silently bills the key", () => {
    expect(() => readClaudeCodeAuthPreference({ FSD_CLAUDE_CODE_AUTH: "prefer_login" })).toThrow(/not one of/);
  });
});

describe("applyClaudeCodeAuthPreference", () => {
  it("api-key passes the key through", async () => {
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "api-key" })).toEqual(WITH_KEY);
  });

  it("login-only never passes the key, even with no sign-in to fall back on", async () => {
    const hasLogin = vi.fn(async () => false);
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "login-only", hasLogin })).toEqual(WITHOUT_KEY);
    expect(hasLogin).not.toHaveBeenCalled();
  });

  it("prefer-login drops the key when Claude Code finds a sign-in without it", async () => {
    const hasLogin = vi.fn(async () => true);
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin })).toEqual(WITHOUT_KEY);
    // It asked about the environment the run would have without the key.
    expect(hasLogin).toHaveBeenCalledWith(WITHOUT_KEY, expect.any(AbortSignal));
  });

  it("prefer-login keeps the key when there is no sign-in, so the run can still start", async () => {
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin: async () => false })).toEqual(WITH_KEY);
  });

  it("prefer-login keeps the key when the probe could not tell, and asks again next time", async () => {
    const hasLogin = vi.fn(async () => undefined);
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin })).toEqual(WITH_KEY);
    await Promise.resolve();
    await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin });
    expect(hasLogin).toHaveBeenCalledTimes(2);
  });

  it("prefer-login asks once per environment, not once per run", async () => {
    const hasLogin = vi.fn(async () => true);
    await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin });
    await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin });
    expect(hasLogin).toHaveBeenCalledTimes(1);
  });

  it("leaves an environment with no key alone, whatever the preference", async () => {
    const hasLogin = vi.fn(async () => true);
    expect(await applyClaudeCodeAuthPreference(WITHOUT_KEY, { preference: "prefer-login", hasLogin })).toBe(WITHOUT_KEY);
    expect(hasLogin).not.toHaveBeenCalled();
  });
});

describe("a host's default preference", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("applies when FSD_CLAUDE_CODE_AUTH is unset, so a host can prefer its sign-in in code", async () => {
    vi.stubEnv("FSD_CLAUDE_CODE_AUTH", "");
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { defaultPreference: "prefer-login", hasLogin: async () => true })).toEqual(WITHOUT_KEY);
  });

  it("gives way to an explicit FSD_CLAUDE_CODE_AUTH, so the server's own setting always wins", async () => {
    vi.stubEnv("FSD_CLAUDE_CODE_AUTH", "api-key");
    const hasLogin = vi.fn(async () => true);
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { defaultPreference: "prefer-login", hasLogin })).toEqual(WITH_KEY);
    expect(hasLogin).not.toHaveBeenCalled();
  });

  it("is what an unset variable reads as", () => {
    expect(readClaudeCodeAuthPreference({}, "prefer-login")).toBe("prefer-login");
    expect(readClaudeCodeAuthPreference({ FSD_CLAUDE_CODE_AUTH: "login-only" }, "prefer-login")).toBe("login-only");
  });
});

// The login probe is shared by every caller with the same environment. A stop is one caller's:
// it ends that caller's wait, and closes Claude Code only once no caller is waiting.
describe("a shared login probe and its callers' stops", () => {
  /** A login probe that answers `answer` when told to, or unknown once its signal aborts; records the abort. */
  function heldProbe() {
    const seen = { aborted: false, calls: 0 };
    let answer!: (found: boolean) => void;
    const hasLogin = (_env: Record<string, string>, signal?: AbortSignal) => {
      seen.calls += 1;
      return new Promise<boolean | undefined>((resolve) => {
        answer = resolve;
        signal?.addEventListener("abort", () => {
          seen.aborted = true;
          resolve(undefined);
        });
      });
    };
    return { hasLogin, seen, answer: (found: boolean) => answer(found) };
  }

  it("gives a caller that didn't stop the real answer when another caller stops", async () => {
    const probe = heldProbe();
    const first = new AbortController();
    const firstAnswer = applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin: probe.hasLogin, signal: first.signal });
    const secondAnswer = applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin: probe.hasLogin, signal: new AbortController().signal });
    first.abort();
    // The stopped caller gets no answer: its key stays.
    expect(await firstAnswer).toEqual(WITH_KEY);
    expect(probe.seen.aborted).toBe(false);
    probe.answer(true);
    expect(await secondAnswer).toEqual(WITHOUT_KEY);
    expect(probe.seen.calls).toBe(1);
  });

  it("starts no probe for a caller already stopped: nobody would wait on it or stop it", async () => {
    const probe = heldProbe();
    const stop = new AbortController();
    stop.abort();
    expect(await applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin: probe.hasLogin, signal: stop.signal })).toEqual(WITH_KEY);
    expect(probe.seen.calls).toBe(0);
  });

  it("closes the probe when its only caller stops", async () => {
    const probe = heldProbe();
    const stop = new AbortController();
    const answer = applyClaudeCodeAuthPreference(WITH_KEY, { preference: "prefer-login", hasLogin: probe.hasLogin, signal: stop.signal });
    stop.abort();
    expect(await answer).toEqual(WITH_KEY);
    expect(probe.seen.aborted).toBe(true);
  });
});
