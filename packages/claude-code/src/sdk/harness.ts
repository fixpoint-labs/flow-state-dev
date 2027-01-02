/**
 * `claudeCodeHarness()`: Claude Code as one harness value, for the harness
 * kit's `harnesses` slot, the same way Codex and Cursor are filled.
 *
 * Each run gets only Claude Code's environment, records its work, may read,
 * write, edit and run commands in `acceptEdits`, and reads the folder's own
 * settings with every hook off: a turn could write a hook that runs itself on
 * the next. `userSettings: true` adds the operator's own `~/.claude` settings,
 * hooks still off. `plan: true` gives `claude-code-plan`, in `plan` mode, whose own
 * level is `read-only`.
 */
import type { utility } from "@flow-state-dev/core";
import { harnessEnv, harnessModelId, ownLevelAccess, type Harness, type HarnessAccess, type HarnessModel } from "@flow-state-dev/core/harness";
import { checkClaudeCodeReadiness } from "./account-probe";
import { claudeCodeAgent } from "./agent";
import { CLAUDE_CODE_PASS } from "./env-pass";
import { listClaudeCodeModels } from "./model-list";
import type { ClaudeCodeMcpTools } from "./mcp-tools";
import type { ClaudeCodeEffort } from "./types";
import { createDefaultResolveClaudeCodeAgent, installedClaudeCodeImporter } from "./sdk-client";
import { readClaudeCodeUsage } from "./usage";

const DEFAULT_ALLOWED_TOOLS = ["Read", "Write", "Edit", "Bash"] as const;

/** Options for {@link claudeCodeHarness}. */
export interface ClaudeCodeHarnessOptions {
  /**
   * Plan only: the value is `claude-code-plan` ("Claude Code (plan)"), whose
   * runs work in `plan` permission mode and are fed `read-only`: its own level
   * is `read-only`, whatever `access` says. Fill both values for an app that
   * has workers of each kind.
   */
  plan?: boolean;
  /**
   * Variables set on every run over the pass-list, as given: values, not
   * names to pass. For what the host means a run to have, such as the GitHub
   * account it acts as (`gitHubAccountEnv` from `@flow-state-dev/core/harness`).
   */
  extraEnv?: Readonly<Record<string, string>>;
  /**
   * Tools appended to the kit default (`Read`, `Write`, `Edit`, `Bash`) without
   * asking. The agent block still adds Claude Code's to-do tools. Applies in
   * both `acceptEdits` and `plan` mode; the SDK still enforces the selected mode.
   * Under `acceptEdits`, name `Skill`, `Grep` and `Glob` explicitly to offer them
   * (they are not auto-injected like under `bypassPermissions`). Pre-approving
   * search skips path prompts, including for paths outside the working
   * directory; this is no sandbox. To drop a default tool, use `disallowedTools`
   * on a custom agent block instead of this harness.
   */
  extraAllowedTools?: string[];
  /**
   * When true, shell snippets embedded in skill files do not run. Defaults to
   * false so harness runs match an interactive Claude Code session; set true when
   * `Skill` is pre-approved but those snippets should stay fenced off from Bash.
   */
  disableSkillShellExecution?: boolean;
  /**
   * The value's own level: every run is narrowed to at most it, whatever its
   * place sets (`narrowestAccess`); it never widens one. Absent: no narrowing.
   * Ignored with `plan`, whose level is always `read-only`.
   */
  access?: HarnessAccess;
  /**
   * How hard a run thinks when the model it is fed names no effort: a
   * selection's `params.effort` (`{ id, params: { effort: "max" } }`, one of
   * the variants the model list reports) wins. Absent: Claude Code's own.
   */
  effort?: ClaudeCodeEffort;
  /**
   * When true, a run also loads the operator's own Claude Code settings
   * (`~/.claude`: their `CLAUDE.md`, skills, agents, plugins, MCP servers and
   * `settings.json`), as the `claude` CLI does, under the folder's. Their hooks
   * stay off. Default false: a run is the same whoever operates the machine.
   */
  userSettings?: boolean;
  /**
   * When true, runs, the model list and the sign-in check use the user's own
   * `claude` when it is newer than the one the Agent SDK carries, so new models
   * show once it updates itself. This package wasn't tested against that
   * version. Default false: always the SDK's.
   */
  preferInstalled?: boolean;
  /**
   * Tools the host vouches are read-only, served to a `read-only` run, which
   * has no shell and no other network (`claudeCodeAgent`'s `readTools`). The
   * host is the judge of "reads only".
   */
  readTools?: ClaudeCodeMcpTools;
  // FIX-3452.
  /** The check on what a run's own tools read from outside: {@link claudeCodeAgent}'s `outsideText`. */
  outsideText?: utility.OutsideTextCheck;
}

/** The effort a fed selection names in its params, if any. */
function effortOf(model: HarnessModel | null | undefined): ClaudeCodeEffort | undefined {
  const effort = typeof model === "object" && model !== null ? model.params?.effort : undefined;
  return typeof effort === "string" && effort !== "" ? (effort as ClaudeCodeEffort) : undefined;
}

/**
 * Claude Code as a harness value.
 *
 * @example
 *   createFlowState({
 *     kits: [workforce({ … }), harnesses({ workspace })],
 *     fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), claudeCodeHarness({ plan: true })] },
 *   });
 */
export function claudeCodeHarness(options: ClaudeCodeHarnessOptions = {}): Harness {
  const plan = options.plan === true;
  const allowedTools = [...new Set([...DEFAULT_ALLOWED_TOOLS, ...(options.extraAllowedTools ?? [])])];
  const env = () => ({ ...harnessEnv({ pass: CLAUDE_CODE_PASS }), ...options.extraEnv });
  const program = () => (options.preferInstalled === true ? { importSdk: installedClaudeCodeImporter(env()) } : {});
  // The plan value is read-only on its own level, the mark a host reads to know
  // its runs are plan runs, and no level asked of it widens that.
  const own = plan ? "read-only" : options.access;
  return {
    id: plan ? "claude-code-plan" : "claude-code",
    label: plan ? "Claude Code (plan)" : "Claude Code",
    ...(own === undefined ? {} : { access: own }),
    agent: ({ model, ...feeds }) =>
      claudeCodeAgent({
        ...feeds,
        // The fed model's id (a task's frozen one); with none fed, Claude Code's own default.
        ...(model === undefined ? {} : { model: async (ctx) => harnessModelId(await model(ctx)) }),
        // The fed selection's effort, else the option's; with neither, Claude Code's own.
        ...(model === undefined
          ? options.effort === undefined
            ? {}
            : { effort: options.effort }
          : { effort: async (ctx) => effortOf(await model(ctx)) ?? options.effort }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...ownLevelAccess(feeds.access, own),
        ...(options.outsideText === undefined ? {} : { outsideText: options.outsideText }),
        ...(options.readTools === undefined ? {} : { readTools: options.readTools }),
        env: env(),
        ...(options.preferInstalled === true ? { resolveClaudeAgent: createDefaultResolveClaudeCodeAgent(installedClaudeCodeImporter(env())) } : {}),
        detached: true,
        recordWork: true,
        allowedTools,
        permissionMode: plan ? "plan" : "acceptEdits",
        settingSources: options.userSettings === true ? ["user", "project"] : ["project"],
        settings: {
          disableAllHooks: true,
          ...(options.disableSkillShellExecution === true ? { disableSkillShellExecution: true } : {}),
        },
      }),
    readiness: (check) => checkClaudeCodeReadiness({ env: env(), ...program(), ...(check?.signal === undefined ? {} : { signal: check.signal }) }),
    pass: CLAUDE_CODE_PASS,
    usage: (read) => readClaudeCodeUsage({ env: env(), ...program(), ...(read?.signal === undefined ? {} : { signal: read.signal }) }),
    models: (list) => listClaudeCodeModels({ env: env(), ...program(), ...(list?.signal === undefined ? {} : { signal: list.signal }) }),
  };
}
