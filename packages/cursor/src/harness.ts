/**
 * `cursorHarness()`: Cursor as one harness value, for the harness kit's
 * `harnesses` slot.
 *
 * Each run, readiness check and model list gets only Cursor's own
 * environment (`harnessEnv` over `CURSOR_PASS`). A local Cursor run must
 * name its model: `"default"`, Cursor's own pick, unless the options name
 * one. A run fed no level has its sandbox off, as a coding run already works
 * in its own worktree; a run fed one works under that level's limits
 * (`cursorCreateOptionsFor`). With `access`, the value's own level, every run
 * is narrowed to at most it.
 */
import { harnessEnv, narrowestAccess, type Harness, type HarnessAccess } from "@flow-state-dev/core/harness";
import { cursorAgent, type CursorAgentOptions } from "./agent";
import { CURSOR_PASS } from "./env-pass";
import { listCursorModels } from "./model-list";
import { checkCursorReadiness } from "./sign-in";

/** What `cursorHarness` takes: the Cursor block's options, less what each run feeds it. */
export type CursorHarnessOptions = Omit<CursorAgentOptions, "cwd" | "resume" | "onSession" | "onSteerable" | "onActivity" | "onEvent" | "access"> & {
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

/**
 * Cursor as a harness value.
 *
 * @param options The Cursor block's options. Its environment is always Cursor's own.
 */
export function cursorHarness(options: CursorHarnessOptions = {}): Harness {
  const { access: own, extraEnv, ...agentOptions } = options;
  const env = () => ({ ...harnessEnv({ pass: CURSOR_PASS }), ...extraEnv });
  return {
    id: "cursor",
    label: "Cursor",
    ...(own === undefined ? {} : { access: own }),
    agent: (feeds) =>
      cursorAgent({
        name: "cursor",
        model: "default",
        ...agentOptions,
        agent: { mode: "agent", ...agentOptions.agent, local: { sandboxOptions: { enabled: false }, ...agentOptions.agent?.local } },
        env: env(),
        cwd: feeds.cwd,
        resume: feeds.resume,
        onSession: feeds.onSession,
        ...(feeds.onSteerable === undefined ? {} : { onSteerable: feeds.onSteerable }),
        ...(feeds.onActivity === undefined ? {} : { onActivity: feeds.onActivity }),
        ...(feeds.onEvent === undefined ? {} : { onEvent: feeds.onEvent }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...(own !== undefined
          ? { access: async (ctx) => narrowestAccess(await feeds.access?.(ctx), own) }
          : feeds.access === undefined
            ? {}
            : { access: feeds.access }),
      }),
    readiness: () => checkCursorReadiness(env()),
    pass: CURSOR_PASS,
    models: () => listCursorModels({ env: env() }),
  };
}
