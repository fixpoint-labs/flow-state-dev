/**
 * The environment and permissions a Claude Code run started through
 * `claudeCodeHarness()` is handed: exactly Claude Code's pass list, never a
 * server variable outside it, since a run's model has a shell; the working
 * folder's own settings with hooks off; and `plan` mode only on the
 * `claude-code-plan` value. The Claude Code block is replaced by a recorder,
 * so the options the harness hands it are what's read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ options: [] as Array<Record<string, any>> }));
vi.mock("../../src/sdk/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  claudeCodeAgent: (options: Record<string, unknown>) => (seen.options.push(options), {}),
}));

const { claudeCodeHarness } = await import("../../src/sdk/harness");
const { CLAUDE_CODE_PASS } = await import("../../src/sdk/env-pass");
const { harnessEnv } = await import("@flow-state-dev/core/harness");

const SECRET = "LAB_SERVER_ONLY_SECRET";
const feeds = { cwd: () => "/tmp/run", worktree: () => "/tmp/run", resume: () => undefined, onSession: () => {}, onUsage: () => {} };

beforeEach(() => {
  seen.options.length = 0;
  vi.stubEnv(SECRET, "server-only");
});
afterEach(() => vi.unstubAllEnvs());

describe("a Claude Code run from claudeCodeHarness()", () => {
  it.each([
    [{}, "claude-code", "acceptEdits"],
    [{ plan: true }, "claude-code-plan", "plan"],
  ])("%o is %s, gets only Claude Code's pass list, project settings with hooks off, in %s mode", (options, id, mode) => {
    const harness = claudeCodeHarness(options);
    expect(harness.id).toBe(id);
    harness.agent(feeds as never);
    const [built] = seen.options;
    expect(Object.keys(built!.env)).not.toContain(SECRET);
    expect(built!.env).toEqual(harnessEnv({ pass: CLAUDE_CODE_PASS }));
    expect(built!.permissionMode).toBe(mode);
    expect(built!.settingSources).toEqual(["project"]);
    expect(built!.settings).toEqual({ disableAllHooks: true });
    expect(built!.recordWork).toBe(true);
    expect(built!.allowedTools).toEqual(["Read", "Write", "Edit", "Bash"]);
  });

  it.each([false, true])("appends extraAllowedTools with plan=%s while keeping project settings", (plan) => {
    claudeCodeHarness({
      plan,
      extraAllowedTools: ["Grep", "Glob", "Skill"],
    }).agent(feeds as never);
    const [built] = seen.options;
    expect(built!.allowedTools).toEqual(["Read", "Write", "Edit", "Bash", "Grep", "Glob", "Skill"]);
    expect(built!.permissionMode).toBe(plan ? "plan" : "acceptEdits");
    expect(built!.settingSources).toEqual(["project"]);
    expect(built!.settings).toEqual({ disableAllHooks: true });
  });

  // FIX-2878, FIX-2900: a plan run is a read-only run, so the vendor holds it, not only its prompt.
  it.each([undefined, "full", "contained"] as const)("feeds a plan run read-only when its place feeds %s, and an edit run what it was fed", async (fed) => {
    const withAccess = { ...feeds, ...(fed === undefined ? {} : { access: () => fed }) };
    claudeCodeHarness({ plan: true }).agent(withAccess as never);
    claudeCodeHarness().agent(withAccess as never);
    const [plan, edit] = seen.options as Array<{ access?: (ctx: unknown) => Promise<string | undefined> }>;
    expect(await plan!.access!({})).toBe("read-only");
    expect(edit!.access === undefined ? undefined : await edit!.access({})).toBe(fed);
  });

  // A run stays the same whoever operates the machine unless the host opts in; opted in, it reads
  // the operator's own settings as the CLI does, and a hook in them still never runs.
  it.each([false, true])("loads the operator's own settings only with userSettings, hooks off either way (plan=%s)", (plan) => {
    claudeCodeHarness({ plan }).agent(feeds as never);
    claudeCodeHarness({ plan, userSettings: false }).agent(feeds as never);
    claudeCodeHarness({ plan, userSettings: true }).agent(feeds as never);
    const [unset, off, on] = seen.options;
    expect(unset!.settingSources).toEqual(["project"]);
    expect(off!.settingSources).toEqual(["project"]);
    expect(on!.settingSources).toEqual(["user", "project"]);
    expect(on!.settings).toEqual({ disableAllHooks: true });
  });

  it("keeps only the default tool list when extraAllowedTools is omitted", () => {
    claudeCodeHarness().agent(feeds as never);
    expect(seen.options.at(-1)!.allowedTools).toEqual(["Read", "Write", "Edit", "Bash"]);
  });

  it("can fence skill shell snippets without turning off hooks", () => {
    claudeCodeHarness({ disableSkillShellExecution: true }).agent(feeds as never);
    expect(seen.options.at(-1)!.settings).toEqual({ disableAllHooks: true, disableSkillShellExecution: true });
  });

  it("sets the host's extraEnv over the pass list, so a run can act as an account of its own", () => {
    claudeCodeHarness({ extraEnv: { GH_TOKEN: "ghp_agent", GIT_AUTHOR_NAME: "FSD Agent" } }).agent(feeds as never);
    expect(seen.options[0]!.env).toEqual({ ...harnessEnv({ pass: CLAUDE_CODE_PASS }), GH_TOKEN: "ghp_agent", GIT_AUTHOR_NAME: "FSD Agent" });
  });
});
