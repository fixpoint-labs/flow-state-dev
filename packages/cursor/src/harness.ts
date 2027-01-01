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
import { harnessEnv, ownLevelAccess, type Harness, type HarnessAccess, type HarnessModel } from "@flow-state-dev/core/harness";
import { ALL_OWN_READS } from "@flow-state-dev/core/internal";
import { cursorAgent, type CursorAgentOptions } from "./agent";
import { CURSOR_PASS } from "./env-pass";
import { listCursorModels } from "./model-list";
import { CURSOR_UNCHECKED_READS } from "./outside-text";
import { checkCursorReadiness } from "./sign-in";
import type { CursorModelSelection } from "./types";

// FIX-2878.
/** A model as Cursor takes it: a selection's params as Cursor's `{ id, value }` pairs. */
function cursorSelection(model: HarnessModel): string | CursorModelSelection {
  if (typeof model === "string") return model;
  const params = Object.entries(model.params ?? {}).map(([id, value]) => ({ id, value: String(value) }));
  return params.length === 0 ? { id: model.id } : { id: model.id, params };
}

/** A model Cursor takes, as a harness value names it: its params as one record. */
function harnessModelOf(selection: string | CursorModelSelection): HarnessModel {
  if (typeof selection === "string" || selection.params === undefined || selection.params.length === 0) {
    return typeof selection === "string" ? selection : selection.id;
  }
  return { id: selection.id, params: Object.fromEntries(selection.params.map((param) => [param.id, param.value])) };
}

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
  const { access: own, extraEnv, ...given } = options;
  // The block takes one model setting and the harness always names `model`, so a model named in
  // `agent` or `send` moves into it: `model`, then `agent.model`, then `send.model`.
  const { model: agentModel, ...agentBag } = given.agent ?? {};
  const { model: sendModel, ...sendBag } = given.send ?? {};
  const agentOptions = {
    ...given,
    model: given.model ?? agentModel ?? sendModel,
    ...(given.agent === undefined ? {} : { agent: agentBag }),
    ...(given.send === undefined ? {} : { send: sendBag }),
  };
  const env = () => ({ ...harnessEnv({ pass: CURSOR_PASS }), ...extraEnv });
  // FIX-2878: what a run fed no model runs: the options' model, else Cursor's own pick.
  const ownModel = agentOptions.model ?? "default";
  return {
    id: "cursor",
    label: "Cursor",
    readsUnchecked: agentOptions.outsideText === undefined ? ALL_OWN_READS : CURSOR_UNCHECKED_READS,
    ...(own === undefined ? {} : { access: own }),
    ...(typeof ownModel === "function" ? {} : { defaultModel: harnessModelOf(ownModel) }),
    agent: (feeds) =>
      cursorAgent({
        name: "cursor",
        ...agentOptions,
        // The fed model (a task's frozen one) runs in place of the options'; with none fed, they stand.
        model:
          feeds.model === undefined
            ? ownModel
            : async (ctx) => {
                const fed = await feeds.model!(ctx);
                if (fed !== undefined) return cursorSelection(fed);
                return typeof ownModel === "function" ? ownModel(ctx) : ownModel;
              },
        agent: { mode: "agent", ...agentOptions.agent, local: { sandboxOptions: { enabled: false }, ...agentOptions.agent?.local } },
        env: env(),
        cwd: feeds.cwd,
        resume: feeds.resume,
        onSession: feeds.onSession,
        ...(feeds.onSteerable === undefined ? {} : { onSteerable: feeds.onSteerable }),
        ...(feeds.onActivity === undefined ? {} : { onActivity: feeds.onActivity }),
        ...(feeds.onEvent === undefined ? {} : { onEvent: feeds.onEvent }),
        // Its own level narrows what the runner fed; with none, the feed goes as it came.
        ...ownLevelAccess(feeds.access, own),
      }),
    readiness: () => checkCursorReadiness(env()),
    pass: CURSOR_PASS,
    models: () => listCursorModels({ env: env() }),
  };
}
