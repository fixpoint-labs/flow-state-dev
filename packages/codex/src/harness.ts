/**
 * `codexHarness()`: Codex as one harness value, for the harness kit's
 * `harnesses` slot.
 *
 * Each run, and each readiness check, usage read and model list, gets only
 * Codex's own environment (`harnessEnv` over `CODEX_PASS`).
 *
 * A run works under a permission profile of its own (`fsd_run`), built per
 * run, rather than a sandbox mode: it reads everything, and writes its
 * checkout, the temp dirs, and the git dirs its runner feeds (`gitDirs`), so
 * git works in a worktree checkout whose index, objects and refs live in the
 * primary repository's git dir. Network is on unless the options turn it off:
 * a coding run fetches and pushes, as a Claude Code or Cursor run (neither
 * sandboxed) does. What it never writes:
 *
 * - the checkout's `.git` and `.codex`: what git and Codex obey when the host
 *   or a later run works there, and for the same reason its worktree git
 *   dir's `commondir`, `gitdir` and `config.worktree`;
 * - an object store's `info` and `pack`: `info/alternates` would point the
 *   person's repository at objects of the run's choosing, and a pack is read
 *   without being re-hashed. The run's git is configured to keep fetched
 *   objects loose and never repack, so it has no need to.
 *
 * Loose objects stay writable, so a run could swap one's content: landing
 * re-hashes what it lands (`@flow-state-dev/workspace`'s `landRun`).
 *
 * That is a run fed no level. A host that names `thread.sandboxMode` gets that
 * mode instead, with the fed git dirs added to it as writable directories; a
 * run fed a level works in that level's sandbox (`codexAccessOptions`):
 * `contained` is a profile of the run's own too, with its git dirs, no temp
 * dirs and network to GitHub only. With `access`, the value's own level, every
 * run is narrowed to at most it.
 */
import { appendGitConfigEnv, harnessEnv, harnessModelId, ownLevelAccess, type Harness, type HarnessAccess, type HarnessFeeds, type HarnessModel } from "@flow-state-dev/core/harness";
import { ALL_OWN_READS } from "@flow-state-dev/core/internal";
import { newerInstalledProgram } from "@flow-state-dev/workspace/internal";
import { checkCodexReadiness } from "./account-probe";
import { codexRunProfile } from "./access";
import { codexAgent, type CodexAgentOptions } from "./agent";
import { createDefaultResolveCodexClient, readInstalledCodexSdkVersion } from "./codex-client";
import { CODEX_PASS } from "./env-pass";
import { listCodexModels } from "./model-list";
import { CODEX_UNCHECKED_READS } from "./outside-text";
import type { CodexEffort } from "./types";
import { readCodexUsage } from "./usage";

/** What `codexHarness` takes: the Codex block's options, less what each run feeds it. */
export type CodexHarnessOptions = Omit<
  CodexAgentOptions,
  "cwd" | "resume" | "writableDirectories" | "runConfig" | "onSession" | "onActivity" | "onEvent" | "access"
> & {
  // FIX-2997.
  /**
   * The value's own level: every run is narrowed to at most it, whatever its
   * place sets (`narrowestAccess`); it never widens one. Absent: no narrowing.
   */
  access?: HarnessAccess;
  /**
   * Variables set on every run over the pass-list, as given: values, not
   * names to pass. For what the host means a run to have, such as the GitHub
   * account it acts as (`gitHubAccountEnv` from `@flow-state-dev/core/harness`).
   */
  extraEnv?: Readonly<Record<string, string>>;
  /**
   * When true, runs, the model list, the limits and the sign-in check use the
   * user's own `codex` when it is newer than the one the Codex SDK carries, so
   * new models show once it is updated. This package wasn't tested against that
   * version. A program the options name (`client.codexPathOverride`) or a
   * `resolveCodexClient` of the host's stands. Default false: always the SDK's.
   */
  preferInstalled?: boolean;
};

/** How long the readiness check waits for Codex's account to answer. */
const READINESS_TIMEOUT_MS = 30_000;

/** git config for a run: fetched objects stay loose (never a pack), and nothing repacks them. */
const LOOSE_OBJECTS: ReadonlyArray<readonly [string, string]> = [
  ["transfer.unpackLimit", "2147483647"],
  ["fetch.unpackLimit", "2147483647"],
  ["gc.auto", "0"],
];

/** The sandbox options a run's block is built with, from the host's options and the run's feeds. */
function sandboxOf(thread: CodexAgentOptions["thread"], feeds: HarnessFeeds): Partial<CodexAgentOptions> {
  if (thread?.sandboxMode !== undefined) {
    return {
      thread: { networkAccessEnabled: true, ...thread },
      ...(feeds.gitDirs === undefined ? {} : { writableDirectories: feeds.gitDirs }),
    };
  }
  // Network kept on the thread too, where a level's sandbox mode reads it.
  const { additionalDirectories = [], ...rest } = thread ?? {};
  const networkAccessEnabled = rest.networkAccessEnabled ?? true;
  return {
    thread: { ...rest, networkAccessEnabled },
    // The run's git dirs, resolved once by the block; a level, or the profile below, decides what they become.
    ...(feeds.gitDirs === undefined ? {} : { writableDirectories: feeds.gitDirs }),
    runConfig: (run) =>
      codexRunProfile({
        checkout: run.workingDirectory ?? process.cwd(),
        writable: [...additionalDirectories, ...run.writableDirectories],
        tmp: true,
        network: networkAccessEnabled,
      }),
  };
}

/** The effort a fed selection names in its params, if any. */
function effortOf(model: HarnessModel | null | undefined): CodexEffort | undefined {
  const effort = typeof model === "object" && model !== null ? model.params?.effort : undefined;
  return typeof effort === "string" && effort !== "" ? (effort as CodexEffort) : undefined;
}

/**
 * Codex as a harness value. A fed model's `params.effort` is how hard that run
 * thinks (`{ id, params: { effort: "high" } }`), over the options' `effort`.
 *
 * @param options The Codex block's options. Its client's environment is always Codex's own.
 */
export function codexHarness(options: CodexHarnessOptions = {}): Harness {
  const { access: own, extraEnv, preferInstalled = false, ...agentOptions } = options;
  const env = () => ({ ...harnessEnv({ pass: CODEX_PASS }), ...extraEnv });
  // The user's own newer Codex, looked for each time, so an update is used from the next run on.
  const installed = async () => {
    if (!preferInstalled || agentOptions.client?.codexPathOverride !== undefined || agentOptions.resolveCodexClient !== undefined) return null;
    const carried = readInstalledCodexSdkVersion();
    return newerInstalledProgram("codex", carried.kind === "version" ? carried.version : null, env());
  };
  const program = async () => {
    const path = await installed();
    return path === null ? {} : { program: { path, pathDirs: [] } };
  };
  // FIX-2878: the model a run fed none runs, when the options name one outright.
  const ownModel = agentOptions.model;
  const ownEffort = agentOptions.effort;
  const defaultModel = typeof ownModel === "string" && ownModel !== "" ? ownModel : agentOptions.thread?.model;
  return {
    id: "codex",
    label: "Codex",
    readsUnchecked: agentOptions.outsideText === undefined ? ALL_OWN_READS : CODEX_UNCHECKED_READS,
    ...(own === undefined ? {} : { access: own }),
    ...(defaultModel === undefined || defaultModel === "" ? {} : { defaultModel }),
    agent: (feeds) => {
      // FIX-2878: the fed model (a task's frozen one) runs in place of the options'; with none fed, they
      // stand as given. The block takes one model setting, so with a feed `thread.model` moves into the
      // resolver as its last fallback: the fed model, then `model`, then `thread.model`.
      const fed = feeds.model;
      const { model: threadModel, ...threadRest } = agentOptions.thread ?? {};
      const client = { ...agentOptions.client, env: appendGitConfigEnv(env(), LOOSE_OBJECTS) };
      return codexAgent({
        name: "codex",
        ...(preferInstalled
          ? {
              resolveCodexClient: async (ctx, asked) => {
                const path = await installed();
                return createDefaultResolveCodexClient(path === null ? client : { ...client, codexPathOverride: path })(ctx, asked);
              },
            }
          : {}),
        ...agentOptions,
        ...sandboxOf(fed === undefined ? agentOptions.thread : threadRest, feeds),
        client,
        ...(fed === undefined
          ? {}
          : {
              model: async (ctx) =>
                harnessModelId(await fed(ctx)) ?? (typeof ownModel === "function" ? await ownModel(ctx) : ownModel) ?? threadModel,
              effort: async (ctx) => effortOf(await fed(ctx)) ?? (typeof ownEffort === "function" ? await ownEffort(ctx) : ownEffort),
            }),
        cwd: feeds.cwd,
        resume: feeds.resume,
        onSession: feeds.onSession,
        ...(feeds.onActivity === undefined ? {} : { onActivity: feeds.onActivity }),
        ...(feeds.onEvent === undefined ? {} : { onEvent: feeds.onEvent }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...ownLevelAccess(feeds.access, own),
      });
    },
    readiness: async (check) => checkCodexReadiness({ env: env(), ...(await program()), timeoutMs: READINESS_TIMEOUT_MS, ...(check?.signal === undefined ? {} : { signal: check.signal }) }),
    pass: CODEX_PASS,
    usage: async (read) => readCodexUsage({ env: env(), ...(await program()), ...(read?.signal === undefined ? {} : { signal: read.signal }) }),
    models: async () => listCodexModels({ env: env(), ...(await program()) }),
  };
}
