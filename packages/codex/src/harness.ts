/**
 * `codexHarness()`: Codex as one harness value, for the harness kit's
 * `harnesses` slot.
 *
 * Each run, and each readiness check, usage read and model list, gets only
 * Codex's own environment (`harnessEnv` over `CODEX_PASS`). A run fed no level
 * works in `workspace-write` sandbox mode unless the options say otherwise; a
 * run fed one works in that level's sandbox (`codexAccessOptions`). With
 * `access`, the value's own level, every run is narrowed to at most it.
 */
import { harnessEnv, narrowestAccess, type Harness, type HarnessAccess } from "@flow-state-dev/core/harness";
import { checkCodexReadiness } from "./account-probe";
import { codexAgent, type CodexAgentOptions } from "./agent";
import { CODEX_PASS } from "./env-pass";
import { listCodexModels } from "./model-list";
import { readCodexUsage } from "./usage";

/** What `codexHarness` takes: the Codex block's options, less what each run feeds it. */
export type CodexHarnessOptions = Omit<CodexAgentOptions, "cwd" | "resume" | "onSession" | "onActivity" | "onEvent" | "access"> & {
  // FIX-2997.
  /**
   * The value's own level: every run is narrowed to at most it, whatever its
   * place sets (`narrowestAccess`); it never widens one. Absent: no narrowing.
   */
  access?: HarnessAccess;
};

/** How long the readiness check waits for Codex's account to answer. */
const READINESS_TIMEOUT_MS = 30_000;

/**
 * Codex as a harness value.
 *
 * @param options The Codex block's options. Its client's environment is always Codex's own.
 */
export function codexHarness(options: CodexHarnessOptions = {}): Harness {
  const { access: own, ...agentOptions } = options;
  const env = () => harnessEnv({ pass: CODEX_PASS });
  return {
    id: "codex",
    label: "Codex",
    ...(own === undefined ? {} : { access: own }),
    agent: (feeds) =>
      codexAgent({
        name: "codex",
        ...agentOptions,
        thread: { sandboxMode: "workspace-write", ...agentOptions.thread },
        client: { ...agentOptions.client, env: env() },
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
