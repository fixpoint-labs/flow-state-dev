/**
 * The closure's own controls, as scratch patches applied while the code under
 * test loads (`goals/lib/module-patch.mts`); nothing is written to the
 * checkout. Each defeats one mechanism, and must FAIL the rows `goal.md` names
 * for it. A child's control a host row also fails under is run by the child's
 * own name, from the child's own patch list.
 */
import type { ModulePatch } from "../../../lib/index.mts";
import { PATCHES as OWN_CODER } from "../../../harness-manager/a-task-runs-on-its-own-coder/controls.mts";

const INPUT = "packages/harness-manager/src/kit/coding-task-input.ts";
const FLOW = "packages/harness-manager/src/kit/coder-flow.ts";
const MODELS = "packages/harness-manager/src/kit/model-check.ts";
const CODE_WITH = "packages/harness-manager/src/kit/code-with.ts";

/** The controls the closure owns that the host legs (b and d) grade, by `GOAL_CONTROL` name. */
export const CLOSURE: Record<string, ModulePatch[]> = {
  // b1: a filing from inside a coding run takes the kit's default, not the run's own settings.
  "kit-fallback": [{ module: INPUT, from: String.raw`if \(run !== undefined\) return run;`, to: "if (run !== undefined) return { harness: defaultHarness!, plan: defaultPlan === true };" }],
  // b7: a line through a run's door runs on the conversation's current pick, over what the run froze.
  "door-takes-pick": [
    { module: CODE_WITH, from: String.raw`trace\.kind === "unlinked" \|\| trace\.through\.some\(\(state\) => state\[TASK_FLOW_STATE_KEY\] === CODER_FLOW\)`, to: 'trace.kind === "unlinked"' },
    {
      module: FLOW,
      from: String.raw`if \(frozen !== undefined\) return frozen;`,
      to: 'if (frozen !== undefined) { const now = await (await import("./code-with")).conversationPick(ctx as never).catch(() => undefined); return now === undefined ? frozen : { ...frozen, harness: now.harness, model: now.model ?? null }; }',
    },
  ],
  // d1: run settings a caller sends as the filing request's metadata are taken as the pick.
  "trust-metadata": [
    {
      module: INPUT,
      from: String.raw`const run = runSettingsOf\(ctx\.session as object\);`,
      to: "$&\n    const sent = (ctx as { request?: { metadata?: { harness?: string; plan?: boolean } } }).request?.metadata;\n    if (typeof sent?.harness === \"string\") return { harness: sent.harness, plan: sent.plan === true };",
    },
  ],
  // d2: a lock is read where a task is filed, never where it is claimed, so a stored task reaches a locked worker.
  "lock-on-meant-worker": [{ module: FLOW, from: String.raw`if \(locked !== undefined\) throw new Error\(`, to: "if (false) throw new Error(" }],
  // d2: a lock compares the harness alone; its model, plan and mode are never read.
  "lock-harness-only": [{ module: INPUT, from: String.raw`for \(const field of \["mode", "harness", "model", "plan"\] as const\) \{`, to: 'for (const field of ["harness"] as const) {' }],
  // d3: a model its harness couldn't list is run unchecked.
  "skip-failed-catalog": [{ module: MODELS, from: String.raw`if \(why === undefined\) return \{ model, refused: null \};`, to: 'if (why === undefined || list.status !== "models") return { model, refused: null };' }],
  // d4: a plan run is let onto a harness that writes.
  "ignore-plan": [{ module: FLOW, from: String.raw`if \(runSettings\.plan === true && harnesses\[runSettings\.harness\] !== undefined && !planHarnesses\.has\(runSettings\.harness\)\) \{`, to: "if (false) {" }],
  // d8: a filing whose conversation is gone takes the server's default.
  "no-root-default": [{ module: CODE_WITH, from: String.raw`throw new TaskWriteRefusedError\("no_root", [^;]*;`, to: "return undefined;" }],
  // d9: a filing with no pick carries nothing, so its worker's own harness runs.
  "empty-no-pick": [{ module: INPUT, from: String.raw`if \(defaultHarness === undefined\) return \{\};`, to: "return {};" }],
};

/** Every control a host leg understands: the closure's own, then the own-coder goal's by its own name. */
export const HOST_CONTROLS: Record<string, ModulePatch[]> = { ...OWN_CODER, ...CLOSURE };
