/**
 * What a run loaded, as the run reported it: the effort the block asks for
 * reaches the SDK, and one keyed `claude-code-loaded` line carries the
 * model and skills from `init`, each `CLAUDE.md` the query handle's
 * `getContextUsage()` names, and the effort the first tool hook reports (the
 * asked one, labelled asked, until then). The scripted SDK answers
 * `getContextUsage()` and fires the callbacks the block handed it, as Claude
 * Code does.
 */
import { describe, expect, it } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import { claudeCodeAgent } from "../../src/sdk/agent";
import { CLAUDE_CODE_LOADED, readClaudeCodeLoaded } from "../../src/sdk/loaded";
import type { ClaudeCodeQueryOptions, ClaudeCodeSdkMessage, ResolveClaudeCodeAgent } from "../../src/sdk/types";

type Step = ClaudeCodeSdkMessage | ((options: ClaudeCodeQueryOptions) => Promise<void>);

/**
 * A scripted `query`: each step yields a message, or calls the hooks the block handed it. Its handle
 * answers `getContextUsage()` with `memoryFiles`, when given.
 */
function scripted(steps: Step[], seen: { options?: ClaudeCodeQueryOptions } = {}, memoryFiles?: string[]): ResolveClaudeCodeAgent {
  return () => ({
    query: (args) => {
      seen.options = args.options;
      const run = (async function* () {
        for (const step of steps) {
          if (typeof step === "function") await step(args.options!);
          else yield step;
        }
      })();
      return memoryFiles === undefined
        ? run
        : Object.assign(run, { getContextUsage: async () => ({ memoryFiles: memoryFiles.map((path) => ({ path, type: "Project", tokens: 9 })) }) });
    },
  });
}

/** Fire every callback the run was handed for `event`, as the SDK would. */
const fire = (event: string, input: Record<string, unknown>) => async (options: ClaudeCodeQueryOptions) => {
  for (const matcher of (options.hooks?.[event] ?? []) as Array<{ hooks: Array<(input: unknown) => Promise<unknown>> }>) {
    for (const hook of matcher.hooks) await hook({ hook_event_name: event, ...input });
  }
};

const INIT: ClaudeCodeSdkMessage = { type: "system", subtype: "init", session_id: "s1", model: "claude-big-2", skills: ["zebra-check", "issue-spec"] };
const RESULT: ClaudeCodeSdkMessage = { type: "result", subtype: "success", result: "done", session_id: "s1" };

const lines = (items: readonly { type: string }[]) =>
  items.filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === CLAUDE_CODE_LOADED) as unknown as Array<{ key?: string; value: unknown }>;

describe("claudeCodeAgent's effort", () => {
  it("hands the SDK the effort it is given, fixed or resolved, and none when it is given none", async () => {
    const fixed: { options?: ClaudeCodeQueryOptions } = {};
    await testBlock(claudeCodeAgent({ resolveClaudeAgent: scripted([RESULT], fixed), effort: "high" }), { input: { prompt: "go" } });
    expect(fixed.options?.effort).toBe("high");

    const resolved: { options?: ClaudeCodeQueryOptions } = {};
    await testBlock(claudeCodeAgent({ resolveClaudeAgent: scripted([RESULT], resolved), effort: async () => "max" as const }), { input: { prompt: "go" } });
    expect(resolved.options?.effort).toBe("max");

    const none: { options?: ClaudeCodeQueryOptions } = {};
    await testBlock(claudeCodeAgent({ resolveClaudeAgent: scripted([RESULT], none) }), { input: { prompt: "go" } });
    expect(none.options).not.toHaveProperty("effort");
  });
});

describe("the claude-code-loaded line", () => {
  it("names the model, skills and CLAUDE.md files the run reported, and the effort asked until a tool reports one", async () => {
    const block = claudeCodeAgent({
      effort: "high",
      resolveClaudeAgent: scripted([INIT, RESULT], {}, ["/repo/CLAUDE.md", "/repo/CLAUDE.md"]),
    });
    const { items, error } = await testBlock(block, { input: { prompt: "go" } });
    expect(error).toBeNull();
    const shown = lines(items);
    expect(shown.length).toBeGreaterThan(0);
    expect(readClaudeCodeLoaded(shown.at(-1)!.value)).toEqual({
      model: "claude-big-2",
      instructions: ["/repo/CLAUDE.md"],
      skills: ["zebra-check", "issue-spec"],
      effort: { level: "high", reported: false },
    });
    expect(new Set(shown.map((line) => line.key)).size).toBe(1);
  });

  it("takes the effort the run's first tool reports over the one asked, on the same line", async () => {
    const block = claudeCodeAgent({
      effort: "high",
      resolveClaudeAgent: scripted([
        INIT,
        fire("PreToolUse", { tool_name: "Skill", tool_input: { skill: "zebra-check" }, effort: { level: "medium" } }),
        fire("PreToolUse", { tool_name: "Read", tool_input: {}, effort: { level: "low" } }),
        RESULT,
      ], {}, ["/repo/CLAUDE.md"]),
    });
    const { items } = await testBlock(block, { input: { prompt: "go" } });
    const shown = lines(items);
    expect(new Set(shown.map((line) => line.key)).size).toBe(1);
    expect(readClaudeCodeLoaded(shown.at(-1)!.value)).toEqual({
      model: "claude-big-2",
      instructions: ["/repo/CLAUDE.md"],
      skills: ["zebra-check", "issue-spec"],
      effort: { level: "medium", reported: true },
    });
  });

  it("says nothing of effort when none was asked and no tool reported one, and no CLAUDE.md when the run names none", async () => {
    const { items } = await testBlock(claudeCodeAgent({ resolveClaudeAgent: scripted([INIT, RESULT]) }), { input: { prompt: "go" } });
    expect(readClaudeCodeLoaded(lines(items).at(-1)!.value)).toMatchObject({ effort: null, instructions: [] });
  });

  it("ignores a sub-agent's tool: it may think at another level", async () => {
    const block = claudeCodeAgent({
      effort: "high",
      resolveClaudeAgent: scripted([INIT, fire("PreToolUse", { tool_name: "Read", agent_id: "a1", effort: { level: "low" } }), RESULT]),
    });
    const { items } = await testBlock(block, { input: { prompt: "go" } });
    expect(readClaudeCodeLoaded(lines(items).at(-1)!.value)?.effort).toEqual({ level: "high", reported: false });
  });

  it("draws no line for a run that reports nothing", async () => {
    const block = claudeCodeAgent({ effort: "high", resolveClaudeAgent: scripted([fire("PreToolUse", { tool_name: "Read", effort: { level: "high" } }), RESULT], {}, ["/repo/CLAUDE.md"]) });
    const { items } = await testBlock(block, { input: { prompt: "go" } });
    expect(lines(items)).toEqual([]);
  });
});
