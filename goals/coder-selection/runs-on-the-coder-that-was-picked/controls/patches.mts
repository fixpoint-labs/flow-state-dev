/**
 * The closure's own controls, as scratch patches applied while the code under
 * test loads (`goals/lib/module-patch.mts`); nothing is written to the
 * checkout. Each defeats one mechanism, and must FAIL the rows `goal.md` names
 * for it. A child's control a host row also fails under is run by the child's
 * own name, from the child's own patch list.
 */
import type { ModulePatch } from "../../../lib/index.mts";
import { PATCHES as OWN_CODER } from "../../../harness-manager/a-task-runs-on-its-own-coder/controls.mts";

const MODELS = "packages/harness-manager/src/kit/model-check.ts";
const MANAGER = "packages/harness-manager/src/manager.ts";
const CHECK = "packages/workforce/src/task-input/filing-check.ts";

/** The filing check off: no server-owned field is dropped from what a filer sent, and nothing is parsed. */
const OPEN_INPUT: ModulePatch[] = [
  { module: CHECK, from: String.raw`const filerFields = Object\.fromEntries\(Object\.entries\(sent\)\.filter\(\(\[name\]\) => !owned\.has\(name\)\)\);`, to: "const filerFields = { ...sent };" },
  { module: CHECK, from: String.raw`parseOrRefuse\(declaration, (rewritten|returned), assignee, flow\)`, to: "$1" },
];

/** The controls the closure owns that the host legs (b and d) grade, by `GOAL_CONTROL` name. */
export const CLOSURE: Record<string, ModulePatch[]> = {
  // b9: a run resumes whatever session its run key holds, matched by the key's ids alone, never by the task
  // and the settings the record froze.
  "match-by-id": [{ module: MANAGER, from: String.raw`const previousSessionId = freezing \? null : \(recorded\?\.sessionId \?\? null\);`, to: "const previousSessionId = recorded?.sessionId ?? null;" }],
  // d3: a model its harness couldn't list is run unchecked.
  "skip-failed-catalog": [{ module: MODELS, from: String.raw`if \(why === undefined\) return \{ model, refused: null \};`, to: 'if (why === undefined || list.status !== "models") return { model, refused: null };' }],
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
};

/** Every control a host leg understands: the closure's own, then the own-coder goal's by its own name. */
export const HOST_CONTROLS: Record<string, ModulePatch[]> = { ...OWN_CODER, ...CLOSURE };
