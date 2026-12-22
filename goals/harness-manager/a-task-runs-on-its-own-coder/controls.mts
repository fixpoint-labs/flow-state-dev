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
  // Inherit: a filing from inside a coding run carries nothing, so its worker's own harness runs.
  "worker-only": [{ module: INPUT, from: String.raw`if \(run !== undefined\) return run;`, to: "if (run !== undefined) return {};" }],
  // Freeze: a line in a run's session re-reads its worker instead of what the first claim froze.
  "re-resolve": [{ module: FLOW, from: String.raw`if \(frozen !== undefined\) return frozen;`, to: "if (frozen !== undefined) return resolveSettings({}, worker);" }],
  // Default: a task with no model freezes none, so each attempt runs whatever the harness's default is then.
  "null-default": [{ module: MODELS, from: String.raw`if \(model === null\) return \{ model: await fallback\(\), refused: null \};`, to: "if (model === null) return { model: null, refused: null };" }],
  // Review: each attempt reads the worker's review line now, not the frozen one.
  "live-review": [{ module: FLOW, from: String.raw`const runSettings = frozen \?\? `, to: "const runSettings = frozen !== undefined ? { ...frozen, review: options.review === true || worker.config.review === true } : " }],
  // Legacy: an unmarked stored row's run settings are honoured.
  "trust-stored": [
    { module: "packages/workforce/src/task-input/filing-check.ts", from: String.raw`if \(!stampMatches\(task, flow, declaration\) && declaration\.serverOwned\.length > 0\) \{`, to: "if (false) {" },
    { module: INPUT, from: String.raw`if \(stamped\) return raw;`, to: "return raw;" },
  ],
  // Plan: the task's own plan setting decides, not the harness.
  "filer-plan": [{ module: INPUT, from: String.raw`return onPlanHarness \|\| input\.plan === true;`, to: "return input.plan === true;" }],
  // Lock, No-pick: no worker's lock is read.
  "no-lock": [{ module: INPUT, from: String.raw`if \(lock === undefined\) return undefined;`, to: "return undefined;" }],
  // Lock: a locked value compares by reference, so a model with params never equals its lock.
  "lock-by-reference": [{ module: INPUT, from: String.raw`if \(pinned === undefined \|\| deepEqual\(pinned, asked\)\) continue;`, to: "if (pinned === undefined || pinned === asked) continue;" }],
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
  // Mode: a child filed from inside a coding run carries its parent's mode.
  "inherit-mode": [
    { module: FLOW, from: String.raw`harness: chosen\.id,`, to: "mode: settings.mode, harness: chosen.id," },
    { module: INPUT, from: String.raw`check: \(input, \{ worker \}\) => \{`, to: "check: (input, { worker, ctx }) => {" },
    { module: INPUT, from: String.raw`const checked[^=]*= \{ \.\.\.input, mode: modeIn\(input, resolved\) \};`, to: "const checked = { ...input, mode: input.mode ?? runSettingsOf(ctx.session)?.mode ?? modeIn(input, resolved) };" },
  ],
  // Mode: the registry lookup reaches through the prototype, so `constructor` reads as a mode.
  "inherited-key-mode": [{ module: INPUT, from: String.raw`if \(!Object\.hasOwn\(resolved\.modes, mode\)\) \{`, to: "if (!(mode in resolved.modes)) {" }],
  // Mode lock: the lock compares the filer's raw `input.mode`, not the resolved one.
  "raw-mode-lock": [
    { module: INPUT, from: String.raw`const locked = taskLockProblem\(worker, checked, options\);`, to: "const locked = taskLockProblem(worker, input, options);" },
    { module: INPUT, from: String.raw`mode: modeIn\(input, options\.modes\),`, to: "mode: input.mode," },
  ],
  // Mode lock: a lock's mode is never compared.
  "no-mode-lock": [{ module: INPUT, from: String.raw`for \(const field of \["mode", `, to: "for (const field of [" }],
  // Mode lock: the claim compares the lock with the stored row, not the mode it resolved.
  "lock-reads-row": [{ module: FLOW, from: String.raw`\{ \.\.\.runs, harness: runSettings\.harness, `, to: "{ ...task.input, mode: undefined, harness: runSettings.harness, " }],
  // Legacy write: a filing or update that sends `harnessFeature` is taken.
  "accept-legacy-write": [{ module: INPUT, from: String.raw`if \(Object\.hasOwn\(sent, LEGACY_MARKER\)\) \{`, to: "if (false) {" }],
  // Mode update: an edit of a task's input is written unchecked.
  "unchecked-update": [{ module: LEDGER, from: String.raw`if \(patch\.input === undefined && patch\.assignee === undefined\) return write\(id, patch\);`, to: "return write(id, patch);" }],
};

/** The tags each control must turn red, and the co-failures it is allowed. */
export const GRADES: Record<string, { mustFail: string[]; alsoRed?: string[] }> = {
  "worker-only": { mustFail: ["Inherit:filed"] },
  "re-resolve": { mustFail: ["Freeze:door-talk"] },
  "null-default": { mustFail: ["Default:retry-frozen", "Default:moved"], alsoRed: ["Inherit:harness-model", "Inherit:frozen", "No-pick:runs-alpha"] },
  "live-review": { mustFail: ["Review:frozen"] },
  "trust-stored": { mustFail: ["Legacy:inert"] },
  "filer-plan": { mustFail: ["Plan:planner"] },
  "no-lock": { mustFail: ["Lock:move-refused", "Lock:claim-refused", "Lock:params"], alsoRed: ["Mode lock:filing", "Mode lock:claim", "Mode update:refused", "Mode lock:default"] },
  "lock-by-reference": { mustFail: ["Lock:exact"] },
  "no-postcheck": { mustFail: ["Postcheck:by-name"] },
  "unscoped-postcheck": { mustFail: ["Postcheck:others-move"] },
  "match-by-source": { mustFail: ["Resume:door-refused", "Resume:fresh-session"] },
  "unchecked-mode": { mustFail: ["Mode:unknown", "Mode:needs-issue", "Mode:nothing-filed", "Mode:default-needs-issue"], alsoRed: ["Mode update:refused"] },
  "live-mode": { mustFail: ["Mode:held-keeps", "Mode:claimed-keeps", "Mode:requires-gained"], alsoRed: ["Mode lock:claim", "Review:frozen"] },
  "claim-default": { mustFail: ["Mode:held-keeps"] },
  "no-claim-requires": { mustFail: ["Mode:requires-gained"] },
  "raw-mode-requires": { mustFail: ["Mode:default-needs-issue"] },
  "inherit-mode": { mustFail: ["Mode:child-default"] },
  "inherited-key-mode": { mustFail: ["Mode:unknown"] },
  "raw-mode-lock": { mustFail: ["Mode lock:agrees"], alsoRed: ["Mode lock:default"] },
  "no-mode-lock": { mustFail: ["Mode lock:filing", "Mode lock:claim", "Mode lock:default"], alsoRed: ["Mode update:refused"] },
  "lock-reads-row": { mustFail: ["Mode lock:claim"] },
  "accept-legacy-write": { mustFail: ["Legacy write:filing", "Legacy write:update"] },
  "unchecked-update": { mustFail: ["Mode update:refused"], alsoRed: ["Lock:move-refused", "Legacy write:update"] },
};
