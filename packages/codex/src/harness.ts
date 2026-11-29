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
 * run fed a level works in that level's sandbox (`codexAccessOptions`), and
 * neither the profile nor the git dirs apply. With `access`, the value's own
 * level, every run is narrowed to at most it.
 */
import { harnessEnv, narrowestAccess, type Harness, type HarnessAccess, type HarnessFeeds } from "@flow-state-dev/core/harness";
import { basename, dirname, join } from "node:path";
import { checkCodexReadiness } from "./account-probe";
import { codexAgent, type CodexAgentOptions } from "./agent";
import { CODEX_PASS } from "./env-pass";
import { listCodexModels } from "./model-list";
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
};

/** How long the readiness check waits for Codex's account to answer. */
const READINESS_TIMEOUT_MS = 30_000;

/** The permission profile each run is handed, by name. */
const RUN_PROFILE = "fsd_run";

/** git config for a run: fetched objects stay loose (never a pack), and nothing repacks them. */
const LOOSE_OBJECTS: ReadonlyArray<readonly [string, string]> = [
  ["transfer.unpackLimit", "2147483647"],
  ["fetch.unpackLimit", "2147483647"],
  ["gc.auto", "0"],
];

/** `env` with `config` added as `GIT_CONFIG_*` pairs after any it already counts. */
function withGitConfig(env: Record<string, string>, config: ReadonlyArray<readonly [string, string]>): Record<string, string> {
  const at = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10) || 0;
  const out: Record<string, string> = { ...env, GIT_CONFIG_COUNT: String(at + config.length) };
  config.forEach(([key, value], i) => {
    out[`GIT_CONFIG_KEY_${at + i}`] = key;
    out[`GIT_CONFIG_VALUE_${at + i}`] = value;
  });
  return out;
}

/**
 * The run's permission profile as raw `--config` overrides. Raw, because the
 * SDK's `config` object turns nested keys into dotted ones, and a path is not
 * a key that survives that.
 */
function runProfile(checkout: string, writable: readonly string[], network: boolean): string[] {
  const entries: Array<readonly [string, "read" | "write"]> = [
    [":root", "read"],
    [":tmpdir", "write"],
    [":slash_tmp", "write"],
    [checkout, "write"],
    [join(checkout, ".git"), "read"],
    [join(checkout, ".codex"), "read"],
  ];
  for (const dir of writable) {
    entries.push([dir, "write"]);
    // An object store (`checkoutGitDirs` names it `objects`): its loose objects only.
    if (basename(dir) === "objects") entries.push([join(dir, "info"), "read"], [join(dir, "pack"), "read"]);
    // A worktree's own git dir: its index and HEAD, never where it finds the common dir, its
    // checkout or its own config, which the host's git obeys when it works in the checkout.
    if (basename(dirname(dir)) === "worktrees") {
      for (const file of ["commondir", "gitdir", "config.worktree"]) entries.push([join(dir, file), "read"]);
    }
  }
  // JSON's string escapes are TOML basic-string escapes.
  const table = entries.map(([path, access]) => `${JSON.stringify(path)}=${JSON.stringify(access)}`).join(",");
  return [
    `default_permissions="${RUN_PROFILE}"`,
    `permissions.${RUN_PROFILE}.filesystem={${table}}`,
    `permissions.${RUN_PROFILE}.network.enabled=${network}`,
  ];
}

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
    runConfig: async (run, ctx) =>
      runProfile(
        run.workingDirectory ?? process.cwd(),
        [...additionalDirectories, ...(feeds.gitDirs === undefined ? [] : await feeds.gitDirs(ctx))],
        networkAccessEnabled,
      ),
  };
}

/**
 * Codex as a harness value.
 *
 * @param options The Codex block's options. Its client's environment is always Codex's own.
 */
export function codexHarness(options: CodexHarnessOptions = {}): Harness {
  const { access: own, extraEnv, ...agentOptions } = options;
  const env = () => ({ ...harnessEnv({ pass: CODEX_PASS }), ...extraEnv });
  return {
    id: "codex",
    label: "Codex",
    ...(own === undefined ? {} : { access: own }),
    agent: (feeds) =>
      codexAgent({
        name: "codex",
        ...agentOptions,
        ...sandboxOf(agentOptions.thread, feeds),
        client: { ...agentOptions.client, env: withGitConfig(env(), LOOSE_OBJECTS) },
        cwd: feeds.cwd,
        resume: feeds.resume,
        onSession: feeds.onSession,
        ...(feeds.onActivity === undefined ? {} : { onActivity: feeds.onActivity }),
        ...(feeds.onEvent === undefined ? {} : { onEvent: feeds.onEvent }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...(own !== undefined
          ? { access: async (ctx) => narrowestAccess(await feeds.access?.(ctx), own) }
          : feeds.access === undefined
            ? {}
            : { access: feeds.access }),
      }),
    readiness: (check) => checkCodexReadiness({ env: env(), timeoutMs: READINESS_TIMEOUT_MS, ...(check?.signal === undefined ? {} : { signal: check.signal }) }),
    pass: CODEX_PASS,
    usage: (read) => readCodexUsage({ env: env(), ...(read?.signal === undefined ? {} : { signal: read.signal }) }),
    models: () => listCodexModels({ env: env() }),
  };
}
