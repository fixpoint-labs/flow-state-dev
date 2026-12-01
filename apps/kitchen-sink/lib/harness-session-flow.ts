/**
 * Kitchen Sink's wiring of `@flow-state-dev/harness-manager`'s harness
 * session flow, which every coding harness mode uses.
 *
 * Server only. Kitchen Sink supplies three things and the package does the rest:
 *
 * - **Where a session works**: its own git worktree of the repository
 *   (`lib/harness-worktree.ts`), from the one reader of the host setting
 *   (`lib/harness-workspace.ts`).
 * - **The host's commands** (`readHarnessCommands`): the setup command a fresh
 *   worktree runs, and the checks a finished turn runs (the package's `verify`),
 *   which each turn's prompt also names (`inBrief`).
 * - **Its goal controls** (`lib/goal-control.ts`): each swaps one feed for a
 *   broken stand-in, so a goal leg can be seen to fail. Read only in a
 *   test-mode build.
 *
 * Nothing here names a harness. A mode supplies only its block.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import {
  harnessSessionFeeds,
  harnessSessionFlow,
  type HarnessSessionWorkspace,
} from "@flow-state-dev/harness-manager";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { checkoutGitDirs } from "@flow-state-dev/workspace";

import { goalControl } from "./goal-control";
import { readHarnessCommands, readHarnessWorkspace } from "./harness-workspace";
import { locateSessionWorktree, provisionSessionWorktree, sessionBranch, sessionProcesses, sessionPullRequestRepository } from "./harness-worktree";

/** The repository harness sessions work on. The flow is registered only while there is one. */
function repository(): string {
  const workspace = readHarnessWorkspace();
  if (!workspace.ok) throw new Error(workspace.reason);
  return workspace.repository;
}

/** Each session's own worktree of the repository, on its own branch, set up by the host's setup command. */
const workspace: HarnessSessionWorkspace = {
  provision: async (place, request) => {
    const { setup } = readHarnessCommands();
    const made = await provisionSessionWorktree(repository(), place, process.env, {
      ...(setup === undefined ? {} : { setup }),
      ...(request?.onSetup === undefined ? {} : { onSetup: request.onSetup }),
    });
    return { path: made.path, access: made.access, ...(made.setup === undefined ? {} : { setup: made.setup }) };
  },
  locate: (place) => locateSessionWorktree(repository(), place),
  // What a sandboxed harness (Codex) may write for git to work in the worktree.
  gitDirs: (place) => {
    const repo = repository();
    return checkoutGitDirs({ repository: repo, checkout: locateSessionWorktree(repo, place), branch: sessionBranch(place) });
  },
  // What the host runs in the worktree, named with its address in each turn's brief.
  processes: (place) => sessionProcesses(repository(), place),
  // No branch leaves the turn-end check out, so goal leg **b** can be seen to fail.
  branch: (place) => (goalControl() === "no-backstop" || !readHarnessWorkspace().ok ? null : sessionBranch(place)),
  pullRequestRepository: (place) => sessionPullRequestRepository(repository(), place),
};

/** `feeds` with the goal control in force applied. */
function withGoalControls(feeds: HarnessFeeds, defaultModel: string | undefined): HarnessFeeds {
  return {
    ...feeds,
    // Never holds an offer under the control, so goal legs **k** and **w** can be seen to fail.
    onSteerable: (steer, ctx) => feeds.onSteerable?.(goalControl() === "no-live-steer" ? null : steer, ctx),
    // Hands the harness the mode's default whatever was picked, so the goal's
    // "the harness ran the picked model" leg can be seen to fail.
    model: (ctx) => (goalControl() === "ignore-model" ? defaultModel : feeds.model?.(ctx)),
    // Hands the run the repository itself, so goal leg **w** can be seen to fail.
    cwd: (ctx) => (goalControl() === "main-checkout" ? repository() : feeds.cwd(ctx)),
    worktree: (ctx) => (goalControl() === "main-checkout" ? repository() : feeds.worktree(ctx)),
    // Hands back nothing, so goal legs **c** and **s** can be seen to fail.
    resume: async (ctx) => {
      const asked = await feeds.resume(ctx);
      return goalControl() === "no-resume" ? null : asked;
    },
  };
}

/** How long a turn's checks may take together. */
const HARNESS_CHECKS_TIMEOUT_MS = 10 * 60_000;

/** The feeds a mode's block gets, for a test that reads the block's options. */
export function kitchenSinkHarnessFeeds(kind: string, defaultModel?: string): HarnessFeeds {
  return withGoalControls(harnessSessionFeeds(kind, workspace, defaultModel), defaultModel);
}

/** Options for {@link kitchenSinkHarnessFlow}. */
export interface KitchenSinkHarnessFlowOptions {
  /** The flow kind, one per harness mode (`claude-code-session`). */
  readonly kind: string;
  /** Build the harness block from the feeds. */
  readonly agent: (feeds: HarnessFeeds) => HarnessBlock;
  /**
   * The model a session with none runs on, and the one the `ignore-model`
   * goal control hands the harness. Unset, the harness runs its own default.
   */
  readonly defaultModel?: string;
  /**
   * The user approves each tool call the harness isn't pre-allowed: the turn
   * waits on them (the package's `approveTools`). Off by default.
   */
  readonly approveTools?: boolean;
  /** What the harness is called, for the error a silent turn ends with. */
  readonly harnessLabel?: string;
}

/** A harness mode's session flow. */
export function kitchenSinkHarnessFlow(options: KitchenSinkHarnessFlowOptions) {
  const { checks } = readHarnessCommands();
  return harnessSessionFlow({
    kind: options.kind,
    workspace,
    ...(options.defaultModel === undefined ? {} : { defaultModel: options.defaultModel }),
    ...(options.approveTools === true ? { approveTools: true } : {}),
    ...(options.harnessLabel === undefined ? {} : { harnessLabel: options.harnessLabel }),
    // The host's checks, after a turn the harness finished; the turn notice shows them, and each turn's prompt names them.
    ...(checks.length === 0 ? {} : { verify: { commands: [...checks], timeoutMs: HARNESS_CHECKS_TIMEOUT_MS, inBrief: true } }),
    agent: (feeds) => options.agent(withGoalControls(feeds, options.defaultModel)),
  });
}
