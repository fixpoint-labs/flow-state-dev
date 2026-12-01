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
import { harnessEnv, harnessModelId, narrowestAccess, type Harness, type HarnessAccess } from "@flow-state-dev/core/harness";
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
  /**
   * Variables set on every run over the pass-list, as given: values, not
   * names to pass. For what the host means a run to have, such as the GitHub
   * account it acts as (`gitHubAccountEnv` from `@flow-state-dev/core/harness`).
   */
  extraEnv?: Readonly<Record<string, string>>;
};

/** How long the readiness check waits for Codex's account to answer. */
const READINESS_TIMEOUT_MS = 30_000;

/**
 * Codex as a harness value.
 *
 * @param options The Codex block's options. Its client's environment is always Codex's own.
 */
export function codexHarness(options: CodexHarnessOptions = {}): Harness {
  const { access: own, extraEnv, ...agentOptions } = options;
  const env = () => ({ ...harnessEnv({ pass: CODEX_PASS }), ...extraEnv });
  // FIX-2878: the model a run fed none runs, when the options name one outright.
  const ownModel = agentOptions.model;
  const defaultModel = typeof ownModel === "string" && ownModel !== "" ? ownModel : agentOptions.thread?.model;
  return {
    id: "codex",
    label: "Codex",
    ...(own === undefined ? {} : { access: own }),
    ...(defaultModel === undefined || defaultModel === "" ? {} : { defaultModel }),
    agent: (feeds) => {
      // FIX-2878: the fed model (a task's frozen one) runs in place of the options'; with none fed, they
      // stand as given. The block takes one model setting, so with a feed `thread.model` moves into the
      // resolver as its last fallback: the fed model, then `model`, then `thread.model`.
      const fed = feeds.model;
      const { model: threadModel, ...threadRest } = agentOptions.thread ?? {};
      return codexAgent({
        name: "codex",
        ...agentOptions,
        thread: { sandboxMode: "workspace-write", ...(fed === undefined ? agentOptions.thread : threadRest) },
        client: { ...agentOptions.client, env: env() },
        ...(fed === undefined
          ? {}
          : {
              model: async (ctx) =>
                harnessModelId(await fed(ctx)) ?? (typeof ownModel === "function" ? await ownModel(ctx) : ownModel) ?? threadModel,
            }),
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
      });
    },
    readiness: (check) => checkCodexReadiness({ env: env(), timeoutMs: READINESS_TIMEOUT_MS, ...(check?.signal === undefined ? {} : { signal: check.signal }) }),
    pass: CODEX_PASS,
    usage: (read) => readCodexUsage({ env: env(), ...(read?.signal === undefined ? {} : { signal: read.signal }) }),
    models: () => listCodexModels({ env: env() }),
  };
}
