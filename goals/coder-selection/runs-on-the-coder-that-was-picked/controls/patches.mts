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
const MANAGER = "packages/harness-manager/src/manager.ts";
const CHECK = "packages/workforce/src/task-input/filing-check.ts";
const FIELDS = "packages/workforce/src/workers/session-fields.ts";

/** The filing check off: no server-owned field is dropped from what a filer sent, and nothing is parsed. */
const OPEN_INPUT: ModulePatch[] = [
  { module: CHECK, from: String.raw`const filerFields = Object\.fromEntries\(Object\.entries\(sent\)\.filter\(\(\[name\]\) => !owned\.has\(name\)\)\);`, to: "const filerFields = { ...sent };" },
  { module: CHECK, from: String.raw`parseOrRefuse\(declaration, (rewritten|returned), assignee, flow\)`, to: "$1" },
];

/** The controls the closure owns that the host legs (b and d) grade, by `GOAL_CONTROL` name. */
export const CLOSURE: Record<string, ModulePatch[]> = {
  // b1: a filing from inside a coding run takes the kit's default, not the run's own settings.
  "kit-fallback": [{ module: INPUT, from: String.raw`if \(run !== undefined\) return run;`, to: "if (run !== undefined) return { harness: defaultHarness!, plan: planHarnesses?.includes(defaultHarness!) === true };" }],
  // a6: the session-field write rule stores any field: a turn's fields parse whatever they hold, and the
  // write takes every name and value as sent. The served lab loads it through the inherited NODE_OPTIONS.
  "accept-any-fields": [
    { module: FIELDS, from: String.raw`issues\.addIssue\(`, to: "void (" },
    { module: FIELDS, from: String.raw`for \(const name of names\) \{`, to: "for (const name of names) { written[name] = values[name]; continue;" },
    { module: FIELDS, from: String.raw`fields\[name\]!?\.written`, to: "fields[name]?.written" },
  ],
  // c1: the coder Shift Manager runs is not the kit's: the kit's harness read is gone from it, as on the
  // `main` before the epic, where it answered `Flow "coder" does not define action "harness"`.
  "own-coder-flow": [
    {
      module: FLOW,
      from: String.raw`execute: async \(_input, ctx\) => \(\{ harness: \(await sessionSettings\(ctx, false\)\)\.harness \}\),`,
      to: 'execute: async () => { throw new Error(`Flow "${CODER_FLOW}" does not define action "harness"`); },',
    },
  ],
  // b7: a line through a run's door runs on the conversation's current pick, over what the run froze.
  "door-takes-pick": [
    { module: CODE_WITH, from: String.raw`trace\.kind === "unlinked" \|\| trace\.through\.some\(\(state\) => state\[TASK_FLOW_STATE_KEY\] === CODER_FLOW\)`, to: 'trace.kind === "unlinked"' },
    {
      module: FLOW,
      from: String.raw`if \(frozen !== undefined\) return frozen;`,
      to: 'if (frozen !== undefined) { const now = await (await import("./code-with")).conversationPick(ctx as never).catch(() => undefined); return now === undefined ? frozen : { ...frozen, harness: now.harness, model: now.model ?? null }; }',
    },
  ],
  // d1: run settings a caller sends as metadata are taken as the pick: the filler reads the filing
  // request's metadata first, and a first claim reads the task's stored metadata over its input.
  "trust-metadata": [
    {
      module: INPUT,
      from: String.raw`const run = runSettingsOf\(ctx\.session as object\);`,
      to:
        "$&\n    const sent = (ctx as { requestRuntime?: { metadata?: Record<string, unknown> } }).requestRuntime?.metadata;\n" +
        '    if (typeof sent?.harness === "string") return { harness: sent.harness, ...(sent.model === undefined ? {} : { model: sent.model as never }), plan: sent.plan === true };',
    },
    {
      module: FLOW,
      from: String.raw`checkedSettings\(resolveSettings\(input, worker\), ctx\.signal\)`,
      to: 'checkedSettings(resolveSettings({ ...input, ...Object.fromEntries(["harness", "model", "plan"].filter((k) => (stored?.metadata as Record<string, unknown> | undefined)?.[k] !== undefined).map((k) => [k, (stored!.metadata as Record<string, unknown>)[k]])) }, worker), ctx.signal)',
    },
  ],
  // b9: a run resumes whatever session its run key holds, matched by the key's ids alone, never by the task
  // and the settings the record froze.
  "match-by-id": [{ module: MANAGER, from: String.raw`const previousSessionId = freezing \? null : \(recorded\?\.sessionId \?\? null\);`, to: "const previousSessionId = recorded?.sessionId ?? null;" }],
  // d2: a lock is read where a task is filed, never where it is claimed, so a stored task reaches a locked worker.
  "lock-on-meant-worker": [{ module: FLOW, from: String.raw`if \(locked !== undefined\) throw new Error\(`, to: "if (false) throw new Error(" }],
  // d2: a lock compares the harness alone; its model, plan and mode are never read.
  "lock-harness-only": [{ module: INPUT, from: String.raw`for \(const field of \["mode", "harness", "model", "plan"\] as const\) \{`, to: 'for (const field of ["harness"] as const) {' }],
  // d2, d9: a user's assignment is no pick: the lock is read for the refusal only, so the assignment takes the conversation's pick or the default.
  "assignment-not-a-pick": [{ module: INPUT, from: String.raw`return ctx\._blockIdentity\?\.blockPath === "root";`, to: "return false;" }],
  // d9: a model's filing is a pick too: every filing reads the lock as its harness, as a user's does.
  "model-takes-lock": [{ module: INPUT, from: String.raw`return ctx\._blockIdentity\?\.blockPath === "root";`, to: "return true;" }],
  // d3: a model its harness couldn't list is run unchecked.
  "skip-failed-catalog": [{ module: MODELS, from: String.raw`if \(why === undefined\) return \{ model, refused: null \};`, to: 'if (why === undefined || list.status !== "models") return { model, refused: null };' }],
  // d4: a plan run is let onto a harness that writes.
  "ignore-plan": [{ module: FLOW, from: String.raw`if \(runSettings\.plan === true && harnesses\[runSettings\.harness\] !== undefined && !planHarnesses\.has\(runSettings\.harness\)\) \{`, to: "if (false) {" }],
  // d8: a filing whose conversation is gone takes the server's default.
  "no-root-default": [{ module: CODE_WITH, from: String.raw`throw new TaskWriteRefusedError\("no_root", [^;]*;`, to: "return undefined;" }],
  // d6: the filing check is off: a filer's fields, server-owned ones included, are stored as sent, unparsed.
  "open-input": OPEN_INPUT,
  // d6: a run works where its filer said. The filer's fields reach the run (as under open-input), and
  // the manager opens the run in the filer's workspace host, not in its mode's own.
  "use-filer-workspace": [
    ...OPEN_INPUT,
    {
      module: MANAGER,
      from: String.raw`const workspacePath = host\.locate\(answer, \{ place: placeFor\(location\) \}\)\.cwd;`,
      to: "const workspacePath = ((input as { input?: { workspace?: { host?: string } } }).input?.workspace?.host) ?? host.locate(answer, { place: placeFor(location) }).cwd;",
    },
  ],
  // d9: a filing with no pick carries nothing, so its worker's own harness runs.
  "empty-no-pick": [{ module: INPUT, from: String.raw`if \(harness === undefined\) return \{\};`, to: "return {};" }],
};

/** Every control a host leg understands: the closure's own, then the own-coder goal's by its own name. */
export const HOST_CONTROLS: Record<string, ModulePatch[]> = { ...OWN_CODER, ...CLOSURE };
