/**
 * `claudeCodeHarness()`: Claude Code as one harness value, for the harness
 * kit's `harnesses` slot, the same way Codex and Cursor are filled.
 *
 * Each run gets only Claude Code's environment (`harnessEnv` over
 * `CLAUDE_CODE_PASS`), records its work, may read, write, edit and run
 * commands (a host can add tools with `extraAllowedTools`), and reads the
 * working folder's own settings with every hook off: a turn could write a hook
 * into `.claude/settings.json` that would run by itself on the next one.
 * `acceptEdits` is its permission mode; with
 * `plan: true` the value is `claude-code-plan`, in `plan` mode, for workers
 * that only plan, and its own level is `read-only` (`Harness.access`): every
 * run of it is fed `read-only`, and a host reads the level to know its runs
 * are plan runs.
 *
 * The collections a run records its work into are declared on the agent block
 * (`recordWork`), so the flow that runs it installs them.
 */
import { harnessEnv, harnessModelId, narrowestAccess, type Harness, type HarnessAccess } from "@flow-state-dev/core/harness";
import { checkClaudeCodeReadiness } from "./account-probe";
import { claudeCodeAgent } from "./agent";
import type { ClaudeCodeAuthPreference } from "./auth-preference";
import { CLAUDE_CODE_PASS } from "./env-pass";
import { listClaudeCodeModels } from "./model-list";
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
   * The host's `FSD_CLAUDE_CODE_AUTH` for when the server leaves it unset; an
   * explicit value in the server's environment always wins. Default `api-key`.
   */
  defaultAuth?: ClaudeCodeAuthPreference;
  // FIX-2997.
  /**
   * The value's own level: every run is narrowed to at most it, whatever its
   * place sets (`narrowestAccess`); it never widens one. Absent: no narrowing.
   * Ignored with `plan`, whose level is always `read-only`.
   */
  access?: HarnessAccess;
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
  // Every Claude Code process the value starts (run, readiness, models) signs in under one preference.
  const auth = options.defaultAuth === undefined ? {} : { defaultAuth: options.defaultAuth };
  // FIX-2878, FIX-2900: the plan value is read-only on its own level, the mark a host reads to know
  // its runs are plan runs, and no level asked of it widens that.
  const own = plan ? "read-only" : options.access;
  return {
    id: plan ? "claude-code-plan" : "claude-code",
    label: plan ? "Claude Code (plan)" : "Claude Code",
    ...(own === undefined ? {} : { access: own }),
    agent: ({ model, ...feeds }) =>
      claudeCodeAgent({
        ...feeds,
        // FIX-2878: the fed model's id (a task's frozen one); with none fed, Claude Code's own default.
        ...(model === undefined ? {} : { model: async (ctx) => harnessModelId(await model(ctx)) }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...(own === undefined ? {} : { access: async (ctx) => narrowestAccess(await feeds.access?.(ctx), own) }),
        env: env(),
        ...auth,
        detached: true,
        recordWork: true,
        allowedTools,
        permissionMode: plan ? "plan" : "acceptEdits",
        settingSources: ["project"],
        settings: {
          disableAllHooks: true,
          ...(options.disableSkillShellExecution === true ? { disableSkillShellExecution: true } : {}),
        },
      }),
    readiness: (check) => checkClaudeCodeReadiness({ env: env(), ...auth, ...(check?.signal === undefined ? {} : { signal: check.signal }) }),
    pass: CLAUDE_CODE_PASS,
    usage: (read) => readClaudeCodeUsage({ env: env(), ...(read?.signal === undefined ? {} : { signal: read.signal }) }),
    models: (list) => listClaudeCodeModels({ env: env(), ...auth, ...(list?.signal === undefined ? {} : { signal: list.signal }) }),
  };
}
