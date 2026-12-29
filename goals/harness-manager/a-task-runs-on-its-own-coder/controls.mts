/**
 * This goal's named controls, as scratch patches to the code under test as it
 * loads (`goals/lib/module-patch.mts`). Each one defeats one mechanism, and
 * must FAIL the signal `goal.md` names for it. `from` reads the same in the
 * TypeScript source and in tsx's JavaScript output, so no patch names a type.
 */
import type { ModulePatch } from "../../lib/index.mts";

const INPUT = "packages/harness-manager/src/kit/coding-task-input.ts";
const FLOW = "packages/harness-manager/src/kit/coder-flow.ts";
const MANAGER = "packages/harness-manager/src/manager.ts";
const MODELS = "packages/harness-manager/src/kit/model-check.ts";
const POSTCHECK = "packages/harness-manager/src/plan-postcheck.ts";
const LEDGER = "packages/workforce/src/task-input/checked-ledger.ts";

/** Each named control, by its `GOAL_CONTROL` name. */
export const PATCHES: Record<string, ModulePatch[]> = {
  // Coder: every task runs on the first agent filled, whatever its worker's file names.
  "first-harness": [{ module: INPUT, from: String.raw`return typeof config\.harness === "string" \? config\.harness : `, to: "return filled.length > 0 ? filled[0] : " }],
  // Refused: an agent, a plan setting or the old feature marker on a filing or an edit is taken.
  "accept-fields": [{ module: INPUT, from: String.raw`if \(Object\.hasOwn\(sent, field\)\)`, to: "if (false)" }],
  // Model: a model the coder's agent doesn't list is filed.
  "unchecked-model": [{ module: INPUT, from: String.raw`if \(instead !== undefined\) \{`, to: "if (false) {" }],
  // Model: the model a task names never reaches its run.
  "ignore-model": [{ module: FLOW, from: String.raw`model: \(?input\.model[^?]*\?\? `, to: "model: " }],
  // Freeze, Default, Review: each claim settles its task again.
  "claim-re-resolves": [{ module: FLOW, from: String.raw`\? frozen\.settings`, to: "? await checkedSettings(resolveSettings(input, worker), ctx.signal)" }],
  // Freeze: a line in a run's session re-reads its worker instead of what the first claim froze.
  "re-resolve": [{ module: FLOW, from: String.raw`if \(frozen !== undefined\) return frozen\.settings;`, to: "" }],
  // Default: a task with no model freezes none, so each attempt runs whatever the harness's default is then.
  "null-default": [{ module: MODELS, from: String.raw`if \(model === null\) return \{ model: await fallback\(\), refused: null \};`, to: "if (model === null) return { model: null, refused: null };" }],
  // Review: each attempt reads the worker's review line now, not the frozen one.
  "live-review": [{ module: FLOW, from: String.raw`\? frozen\.settings`, to: "? { ...frozen.settings, review: options.review === true || worker.config.review === true }" }],
  // Outdated: a task the filing check never stamped is read as if it were.
  "trust-stored": [
    { module: "packages/workforce/src/task-input/filing-check.ts", from: String.raw`if \(!stampMatches\(task, flow, declaration\) && declaration\.serverOwned\.length > 0\) \{`, to: "if (false) {" },
    { module: INPUT, from: String.raw`if \(stamped\) return raw;`, to: "return raw;" },
  ],
  // Postcheck: a plan run's writes are never checked.
  "no-postcheck": [{ module: POSTCHECK, from: String.raw`export async function planRunWrote\(run[^)]*\)[^{]*\{`, to: "$& return undefined;" }],
  // Postcheck: the check reads every ref in the repository, not only the run's own.
  "unscoped-postcheck": [
    {
      module: POSTCHECK,
      from: String.raw`if \(await workingTreeChanged\(cwd\)\) return "staged changes in its index that its worktree doesn't show";`,
      to: '$&\n  if ((await import("node:child_process")).execFileSync("git", ["for-each-ref", "--format=%(objectname)"], { cwd, encoding: "utf8" }).split("\\n").some((at) => at !== "" && at !== base)) return "moved a ref in the repository";',
    },
  ],
  // Resume: a session from before the freeze is resumed, and talked to, as if its harness were known.
  "match-by-source": [
    { module: MANAGER, from: String.raw`const previousSessionId = freezing \? null : `, to: "const previousSessionId = " },
    { module: FLOW, from: String.raw`if \(talks && isTerminalStatus\(task\.status\)\) throw new SessionDoorRefused\("before-run-settings"\);`, to: "" },
  ],
  // Mode: a filing's mode is not checked against the registered set or its requires.
  "unchecked-mode": [{ module: INPUT, from: String.raw`if \(mode !== undefined\) throw new TaskWriteRefusedError\(mode\.code, `, to: "if (false) throw new TaskWriteRefusedError(mode.code, " }],
  // Mode: each attempt runs the app's current default mode, not the one its first claim froze.
  "live-mode": [{ module: FLOW, from: String.raw`const runs = \{ \.\.\.input, mode: runSettings\.mode \};`, to: "const runs = { ...input, mode: resolved.defaultMode };" }],
  // Mode: the default mode is not written at filing, so a claim reads the default it finds then.
  "claim-default": [{ module: INPUT, from: String.raw`return checked;`, to: "return input;" }],
  // Mode: the claim doesn't re-check the mode's required input.
  "no-claim-requires": [{ module: FLOW, from: String.raw`if \(problem !== undefined\) throw new Error\(`, to: "if (false) throw new Error(" }],
  // Mode: a filing naming no mode skips the required-input check.
  "raw-mode-requires": [{ module: INPUT, from: String.raw`const mode = modeProblem\(checked, resolved\);`, to: "const mode = input.mode === undefined ? undefined : modeProblem(checked, resolved);" }],
  // Mode: a filing that names an issue and no mode is taken as feature work.
  "issue-is-implement": [{ module: INPUT, from: String.raw`input\.mode : resolved\.defaultMode;`, to: 'input.mode : input.issue !== undefined ? "implement" : resolved.defaultMode;' }],
  // Mode: the registry lookup reaches through the prototype, so `constructor` reads as a mode.
  "inherited-key-mode": [{ module: INPUT, from: String.raw`if \(!Object\.hasOwn\(resolved\.modes, mode\)\) \{`, to: "if (!(mode in resolved.modes)) {" }],
  // Mode update: an edit of a task's input is written unchecked.
  "unchecked-update": [{ module: LEDGER, from: String.raw`if \(patch\.input === undefined && patch\.assignee === undefined\) return write\(id, patch\);`, to: "return write(id, patch);" }],
};

/** The tags each control must turn red, and the co-failures it is allowed. */
export const GRADES: Record<string, { mustFail: string[]; alsoRed?: string[] }> = {
  "first-harness": { mustFail: ["Coder:child-own", "Coder:child-frozen", "Coder:assigned", "Coder:moved", "Plan:planner"], alsoRed: ["Freeze:door-talk", "Freeze:retry", "Postcheck:by-name"] },
  "accept-fields": { mustFail: ["Refused:filing", "Refused:update", "Refused:nothing-filed"] },
  "unchecked-model": { mustFail: ["Model:unlisted"] },
  "ignore-model": { mustFail: ["Model:runs"] },
  "claim-re-resolves": { mustFail: ["Freeze:retry", "Default:retry-frozen", "Review:frozen"] },
  "re-resolve": { mustFail: ["Freeze:door-talk"] },
  "null-default": { mustFail: ["Default:retry-frozen", "Default:moved"] },
  "live-review": { mustFail: ["Review:frozen"] },
  "trust-stored": { mustFail: ["Outdated:refused"] },
  "no-postcheck": { mustFail: ["Postcheck:by-name"] },
  "unscoped-postcheck": { mustFail: ["Postcheck:others-move"] },
  "match-by-source": { mustFail: ["Resume:door-refused", "Resume:fresh-session"] },
  "unchecked-mode": { mustFail: ["Mode:unknown", "Mode:needs-issue", "Mode:nothing-filed", "Mode:default-needs-issue"], alsoRed: ["Mode update:refused"] },
  "live-mode": { mustFail: ["Mode:held-keeps", "Mode:claimed-keeps", "Mode:requires-gained"], alsoRed: ["Review:frozen"] },
  "claim-default": { mustFail: ["Mode:held-keeps"] },
  "no-claim-requires": { mustFail: ["Mode:requires-gained"] },
  "raw-mode-requires": { mustFail: ["Mode:default-needs-issue"] },
  "issue-is-implement": { mustFail: ["Mode:child-default"] },
  "inherited-key-mode": { mustFail: ["Mode:unknown"] },
  "unchecked-update": { mustFail: ["Mode update:refused"], alsoRed: ["Refused:update"] },
};
