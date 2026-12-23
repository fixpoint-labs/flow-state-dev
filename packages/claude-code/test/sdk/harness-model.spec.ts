// FIX-2878.
/**
 * `claudeCodeHarness()` and the model a run is fed. A coding task's first
 * claim freezes a model and the runner feeds it, so the run must hand Claude
 * Code that model's id; with none fed, Claude Code's own default runs. The
 * Claude Code block is replaced by a recorder, so the options the harness
 * hands it are what's read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ options: [] as Array<Record<string, any>> }));
vi.mock("../../src/sdk/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  claudeCodeAgent: (options: Record<string, unknown>) => (seen.options.push(options), {}),
}));

const { claudeCodeHarness } = await import("../../src/sdk/harness");

const feeds = { cwd: () => "/tmp/run", worktree: () => "/tmp/run", resume: () => null, onSession: () => {}, onUsage: () => {} };
const ctx = {} as never;

beforeEach(() => {
  seen.options.length = 0;
});

describe("claudeCodeHarness and the model feed", () => {
  it("hands Claude Code the fed model's id, a selection's included", async () => {
    claudeCodeHarness().agent({ ...feeds, model: () => ({ id: "claude-opus-5" }) });
    claudeCodeHarness().agent({ ...feeds, model: () => "claude-sonnet-5" });
    expect(await seen.options[0]!.model(ctx)).toBe("claude-opus-5");
    expect(await seen.options[1]!.model(ctx)).toBe("claude-sonnet-5");
  });

  it("names no model when none is fed, so Claude Code's own default runs", () => {
    const harness = claudeCodeHarness();
    harness.agent(feeds);
    expect(seen.options[0]!.model).toBeUndefined();
    expect(harness.defaultModel).toBeUndefined();
  });

  // A model selection's effort wins, as Cursor's params do; the option is the effort for a model that names none.
  it("runs at the fed selection's effort, else the option's, else Claude Code's own", async () => {
    claudeCodeHarness({ effort: "high" }).agent({ ...feeds, model: () => ({ id: "claude-big-2", params: { effort: "max" } }) });
    claudeCodeHarness({ effort: "high" }).agent({ ...feeds, model: () => ({ id: "claude-big-2" }) });
    claudeCodeHarness({ effort: "high" }).agent({ ...feeds, model: () => "claude-mid-5" });
    claudeCodeHarness({ effort: "high" }).agent(feeds);
    claudeCodeHarness().agent({ ...feeds, model: () => ({ id: "claude-big-2", params: { effort: "low" } }) });
    claudeCodeHarness().agent({ ...feeds, model: () => "claude-mid-5" });
    claudeCodeHarness().agent(feeds);
    const effort = (options: Record<string, any>) => (typeof options.effort === "function" ? options.effort(ctx) : options.effort);
    expect(await effort(seen.options[0]!)).toBe("max");
    expect(await effort(seen.options[1]!)).toBe("high");
    expect(await effort(seen.options[2]!)).toBe("high");
    expect(await effort(seen.options[3]!)).toBe("high");
    expect(await effort(seen.options[4]!)).toBe("low");
    expect(await effort(seen.options[5]!)).toBeUndefined();
    expect(seen.options[6]!.effort).toBeUndefined();
  });
});
