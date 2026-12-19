/**
 * What a coding task takes: the coder flow's task-input declaration, on
 * workforce's filing check (`taskInputSchema`). Every write that files a task
 * for a coding worker, or moves one onto it, passes it: `createTask`, a batch,
 * an edit or a move, the conversation's sole-delegate fill, a workstream
 * target, a routed task and a judgment turn's filing all reach the one check.
 *
 * - **The filer's fields.** `mode`, one of the app's registered modes, and
 *   `issue`, the tracker issue the task works on. With no `mode`, the app's
 *   `defaultMode` is written in at filing, then the mode is checked against
 *   the registered set (its own keys only, so `constructor` is no mode) and
 *   against its `requires`. The rest of `input` is the filer's own.
 * - **The run settings** (`harness`, `model`, `plan`) are server-owned: a
 *   filer's are dropped, and the filler writes them, decided once per call so
 *   a replay stores what the first attempt filled. From inside a coding run
 *   they are that run's; below one, the run's stamped on each task filed
 *   below it (`carriedRun`), once the filing traces to its conversation; otherwise, for a task a user files from the
 *   board for a coder locked to a harness (as a hire locks it), that harness (the assignment is the
 *   pick; a model's filing never takes it); otherwise the agent `chosenHarness` names: the
 *   conversation's *Code with* pick (`conversationPick`), then the kit's `defaultHarness` with its
 *   default model, then the worker's own `harness:`. With none of them nothing is chosen, and the
 *   filing is refused (`harness_unchosen`) with the question that names the ready agents
 *   (`nothingChosen`): readiness never picks one. Under a pick or the default, the
 *   plan setting is the one the harness implies (on only for a plan harness,
 *   {@link isPlanHarness}), so a stored task says what its run is. A follow-up carries none
 *   of those when it continues its chain's run: it carries what the task that
 *   opened that run stores ({@link chainSettings}), so a stored task names the
 *   coder it runs on. A plan harness runs every
 *   task as a plan run, and a task asking for plan on another harness is
 *   refused at its claim. The model's choice of worker is honoured: the filler,
 *   not the worker, decides the coder. A claim that finds a row filled under
 *   another declaration fills nothing: an unmarked value is absent.
 * - **`doneWhen` and `workspace`** are a mode's, never a task's: a filer's are
 *   dropped.
 * - **A worker's `lock:`** names values its tasks must run with. A filing that
 *   differs on a locked field is refused by name, an inherited one too; it is
 *   never swapped to fit.
 * - **`harnessFeature`**, the marker a task named feature work with before
 *   modes, is refused on any write, and a stored task carrying it is refused at
 *   its claim, by name: it is never read.
 * - **Only a row this check stamped honours its `mode` and `issue`**
 *   ({@link trustedCodingInput}). On a row stored before, they were whatever a
 *   model wrote, with no meaning: such a row runs the default mode on no
 *   issue.
 */
import { toolCallOf } from "@flow-state-dev/orchestration/internal";
import { TaskWriteRefusedError } from "@flow-state-dev/orchestration/tasks";
import { taskInputSchema, type TaskInputFollowUp, type TaskInputRecord, type TaskInputSchema, type TaskInputWorker } from "@flow-state-dev/workforce";
import { stampMatches } from "@flow-state-dev/workforce/internal";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import type { BlockContext } from "@flow-state-dev/core/types";
import { harnessModelLabel, harnessModelSchema, type Harness, type HarnessModel } from "@flow-state-dev/core/harness";
import { deepEqual } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { isTrackerIssue, TRACKER_ISSUE_REFUSED } from "../issue-spec";
import { CODER_FLOW } from "../coder-flow-name";
import type { ResolvedModes } from "./coder-modes";
import { quotedList as listed } from "./quoted-list";
import { carriedRun, conversationPick } from "./code-with";
import { chosenHarness, nothingChosen } from "../chosen-harness";
import type { HarnessReadinessView } from "../readiness";

/** The run settings a coding task carries, written by the server only. */
const RUN_SETTINGS = ["harness", "model", "plan"] as const;

/** What a filer may not set on a coding task: the run settings, and a mode's own done check and workspace. */
const SERVER_OWNED = [...RUN_SETTINGS, "doneWhen", "workspace"] as const;

/** The marker a task named feature work with before modes: refused on a write and at a claim, never read. */
const LEGACY_MARKER = "harnessFeature";

/**
 * A coding task's input. Declared in full, the run settings included, so the
 * declaration (and the stamp a filed row carries) does not change as later
 * settings start being filled.
 */
export const codingTaskInputSchema = z
  .object({
    mode: z
      .string()
      .min(1)
      .optional()
      .describe("The work this task is, one of this app's modes. Leave it out for the app's default mode."),
    issue: z
      .string()
      .optional()
      .describe("The tracker issue the task works on, such as ENG-142. A mode that needs one refuses a task without it."),
    harness: z.string().optional().describe("Written by the server."),
    // The shared schema: its JSON Schema, and so the stamp's fingerprint, is the inline union's it replaced.
    model: harnessModelSchema.optional().describe("Written by the server."),
    plan: z.boolean().optional().describe("Written by the server."),
  })
  .passthrough();

/** A coding task's input, as the claim hands it on. */
export type CodingTaskInput = z.infer<typeof codingTaskInputSchema>;

/** The run settings the server wrote on a task: none, or some of the three. */
export interface RunSettings {
  readonly harness?: string;
  readonly model?: HarnessModel;
  readonly plan?: boolean;
}

/**
 * The values a worker's `lock:` fixes. A task that differs on one is refused
 * by name, at filing and at claim.
 */
export interface WorkerLock {
  readonly harness?: string;
  readonly model?: HarnessModel;
  readonly plan?: boolean;
  readonly mode?: string;
}

/**
 * Whether a harness value is a plan harness: its own level
 * (`Harness.access`) is `read-only`, so every run of it is fed `read-only`
 * and writes nothing. Its runs are plan runs whatever a task's `plan` says.
 * Read off the value, never its id, so no vendor's id is a plan boundary here.
 */
export function isPlanHarness(harness: Pick<Harness, "access"> | undefined): boolean {
  return harness?.access === "read-only";
}

/**
 * The plan setting a task runs with: always on a plan harness
 * ({@link isPlanHarness}), else the task's own (the server's fill). A task
 * asking for plan on a harness that isn't one keeps `true` here, and its
 * claim refuses it by name.
 */
export function taskPlan(input: TaskInputRecord, onPlanHarness: boolean): boolean {
  return onPlanHarness || input.plan === true;
}

/** The `lock:` a coding worker's file may carry, checked when it is hired. */
export function workerLockSchema(harnesses: readonly string[], modes: readonly string[]) {
  return z
    .object({
      harness: z.enum(harnesses as [string, ...string[]]).optional(),
      model: harnessModelSchema.optional(),
      plan: z.boolean().optional(),
      mode: z.enum(modes as [string, ...string[]]).optional(),
    })
    .strict();
}

/**
 * The run settings each running coding request resolved, by its session: the
 * route that runs a coding session notes them, and a task that request files
 * carries them. Server-set, held weakly.
 */
const noted = new WeakMap<object, RunSettings>();

/** Note the run settings the running request's coding session runs with. */
export function noteRunSettings(session: object, settings: RunSettings): void {
  noted.set(session, settings);
}

/** The run settings the running request's coding session runs with; `undefined` outside a coding run. */
function runSettingsOf(session: object): RunSettings | undefined {
  return noted.get(session);
}

const nothingFiled = "Nothing was filed.";


/** Refused at claim, ending as an attempt does. */
const refusedAtClaim = (code: string, message: string) => new TaskWriteRefusedError(code, `${message} Nothing ran.`);

/**
 * The input a coding route reads, given whether the filing check stamped the
 * row for the coder flow's current declaration. A stamped row's `mode` and
 * `issue` are the checked ones. Any other row's were a filer's free fields, so
 * they are dropped, and it runs the default mode on no issue. Its server-owned
 * values are dropped too, as the claim drops them, so every route reads a task
 * alike.
 *
 * @throws TaskWriteRefusedError `legacy_marker` for a task carrying the old
 *   `harnessFeature` marker: it is never run in another mode or on no issue.
 */
export function trustedCodingInput(raw: TaskInputRecord, stamped: boolean): TaskInputRecord {
  if (stamped) return raw;
  if (Object.hasOwn(raw, LEGACY_MARKER)) {
    throw refusedAtClaim("legacy_marker", `${LEGACY_MARKER} is no longer read; file this task again with mode and issue.`);
  }
  // As the claim's parse drops them: on a row the filler never wrote, a server-owned value is absent.
  const unfilled = Object.fromEntries(Object.entries(raw).filter(([name]) => !(SERVER_OWNED as readonly string[]).includes(name)));
  const { mode: _mode, issue: _issue, ...rest } = unfilled;
  return rest;
}

/**
 * The coder flow's declaration as the stamp names it, with and without a
 * required project: its fingerprint is the schema, the server-owned names and
 * the project rule, never the app's modes or hooks.
 */
const STAMPED_AS = (["required", "optional"] as const).map((project) =>
  taskInputSchema(codingTaskInputSchema as unknown as z.ZodType<TaskInputRecord, z.ZodTypeDef, unknown>, { serverOwned: SERVER_OWNED, project }),
);

/**
 * Whether the filing check wrote this stored task's input for the coder
 * flow's current declaration, so its `mode` and `issue` are the checked ones.
 * A reader of a stored coding task outside the flow asks this before it reads
 * either: on any other task they were a model's free fields.
 */
export function isCheckedCodingTask(task: Pick<Task, "metadata">): boolean {
  return STAMPED_AS.some((declaration) => stampMatches(task, CODER_FLOW, declaration));
}

/** The mode a checked input names: its own, or the default the filing wrote. */
function modeIn(input: TaskInputRecord, resolved: ResolvedModes): string {
  return typeof input.mode === "string" ? input.mode : resolved.defaultMode;
}

/**
 * Why `input`'s mode can't run in this app: the mode isn't one it registers
 * (an own key of the registry; an inherited name is no mode), or the task
 * lacks a field the mode requires. `undefined` when it can.
 */
export function modeProblem(input: TaskInputRecord, resolved: ResolvedModes): { code: string; text: string } | undefined {
  const mode = modeIn(input, resolved);
  const names = Object.keys(resolved.modes);
  if (!Object.hasOwn(resolved.modes, mode)) {
    return {
      code: "mode_unknown",
      text: `this app has no mode ${JSON.stringify(mode)}. Its modes are ${listed(names)}. File in one of those, or ask the user.`,
    };
  }
  const missing = resolved.modes[mode]!.requires.filter((field) => input[field] === undefined || input[field] === null || input[field] === "");
  if (missing.length > 0) {
    const without = names.filter((name) => name !== mode && missing.every((field) => !resolved.modes[name]!.requires.includes(field)));
    return {
      code: "mode_needs_input",
      text:
        `mode ${JSON.stringify(mode)} needs ${listed(missing)}, and this task has none. ` +
        `Name ${missing.length === 1 ? "it" : "them"}${without.length === 0 ? "" : `, or file it in mode ${listed(without)}`}.`,
    };
  }
  return undefined;
}

/** What the lock compares: the task's resolved values. */
interface Resolved {
  readonly harness: string | undefined;
  readonly model: HarnessModel | undefined;
  readonly plan: boolean;
  readonly mode: string;
}

/** The worker's lock, read from its configuration as declared. */
function lockOf(worker: { readonly id: string; readonly config: Readonly<Record<string, unknown>> }, schema: z.ZodTypeAny): WorkerLock | undefined {
  const raw = worker.config.lock;
  if (raw === undefined || raw === null) return undefined;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new TaskWriteRefusedError("lock_unreadable", `worker "${worker.id}"'s lock can't be read, so what its tasks must run with is unknown. ${nothingFiled}`);
  }
  return parsed.data as WorkerLock;
}

/**
 * The refusal for a task that differs from `lock` on a locked field, naming
 * the field, the worker's value and the one asked for; `undefined` when none
 * differs. Compared on the resolved values, never on what a filer sent.
 */
function lockProblem(workerId: string, lock: WorkerLock | undefined, resolved: Resolved): { code: string; text: string } | undefined {
  if (lock === undefined) return undefined;
  // A model compares whole: the same id with other params is another model.
  for (const field of ["mode", "harness", "model", "plan"] as const) {
    const pinned = lock[field];
    const asked = resolved[field];
    if (pinned === undefined || deepEqual(pinned, asked)) continue;
    const named = (value: string | HarnessModel | boolean | undefined) =>
      value === undefined ? "none" : typeof value === "boolean" ? String(value) : harnessModelLabel(value);
    return {
      code: `${field}_locked`,
      text:
        `worker "${workerId}" always runs with ${field} ${named(pinned)}; this task asked for ${named(asked)}. ` +
        `File it to a worker that isn't locked, or ask the user.`,
    };
  }
  return undefined;
}

/**
 * The lock refusal for a task with checked `input` on `worker`, or `undefined`
 * when the worker's lock takes it. The harness compared is the task's own,
 * then the worker's `harness:`, then the kit's default; the model, the task's
 * (at a claim, the one it runs: its frozen model), compared whole, params
 * included; the plan setting, the task's (the filler's, or at a claim the one
 * it runs); the mode, the task's, then the app's default. The filing check and the claim both ask it, so a
 * lock set after a task was filed refuses it at claim.
 *
 * @throws TaskWriteRefusedError `lock_unreadable` for a lock that can't be read.
 */
export function taskLockProblem(
  worker: { readonly id: string; readonly config: Readonly<Record<string, unknown>> },
  input: TaskInputRecord,
  options: Pick<CodingTaskInputOptions, "modes" | "defaultHarness" | "harnesses">,
): { code: string; text: string } | undefined {
  const schema = workerLockSchema(options.harnesses, Object.keys(options.modes.modes));
  return lockProblem(worker.id, lockOf(worker, schema), {
    harness: taskHarness(input, worker, options.defaultHarness),
    model: input.model as HarnessModel | undefined,
    plan: input.plan === true,
    mode: modeIn(input, options.modes),
  });
}

// A coder hired on a harness locks to it.
/**
 * A coder of the user's own's settings with the harness they name locked:
 * `lock: { harness }` beside any other locked field. Written on its hire and
 * each edit. A task's harness is the server's to fill, so without the lock a
 * task for a worker hired on one harness would run on another, untold; with
 * it, the filing is refused, naming the harness.
 */
export function lockedToHarness(settings: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (typeof settings.harness !== "string") return { ...settings };
  const lock = typeof settings.lock === "object" && settings.lock !== null ? (settings.lock as Record<string, unknown>) : {};
  return { ...settings, lock: { ...lock, harness: settings.harness } };
}

/**
 * The harness a task runs on, as its first claim resolves it: the task's own
 * (the server's fill), then its worker's `harness:`, then the kit's
 * `defaultHarness`; `undefined` when none names one. A filing writes the agent
 * {@link chosenHarness} gives onto the task, so for a task filed now the first
 * of these answers.
 */
export function taskHarness(
  input: TaskInputRecord,
  worker: { readonly config: Readonly<Record<string, unknown>> },
  defaultHarness: string | undefined,
): string | undefined {
  return (input.harness as string | undefined) ?? (worker.config.harness as string | undefined) ?? defaultHarness;
}

/** What {@link codingTaskInput} builds the declaration from: the kit's config and the app's modes. */
export interface CodingTaskInputOptions {
  readonly modes: ResolvedModes;
  /** The kit's `defaultHarness`: the harness a filing outside any coding run carries, and a worker naming none runs. */
  readonly defaultHarness?: string;
  /**
   * The default harness's `defaultModel` as it is now: the model a filing
   * outside any coding run carries beside it. Read at each filing.
   */
  readonly defaultModel?: () => HarnessModel | undefined;
  /** The ids the kit was filled with, for the lock. */
  readonly harnesses: readonly string[];
  /**
   * The ids of the plan harnesses among `harnesses` ({@link isPlanHarness}):
   * a filing under a pick or the default carries plan on only for one of
   * them.
   */
  readonly planHarnesses?: readonly string[];
  /** A coding task needs a project to work in (the kit's `project`). */
  readonly project?: boolean;
  /**
   * The agents' readiness rows as last read, for the question a filing with no
   * agent chosen is refused with. Absent: the question names no ready agent.
   */
  readonly readiness?: () => Promise<readonly HarnessReadinessView[]>;
}

/**
 * Whether a user made this filing: the board's own action ran as the
 * request's root block, which no model's tool call or server-side filing does
 * (a model's tool runs below its generator). Read off the runtime's block
 * identity, never a field the caller sent.
 */
function filedByUser(ctx: BlockContext): boolean {
  return ctx._blockIdentity?.blockPath === "root";
}

/**
 * The run settings a filing carries, decided once per call: the filing coding
 * run's when the request runs one, else the conversation's pick or the
 * server's default, each with the plan setting its harness implies. Recorded
 * with the call, so a replay stores what the first attempt decided.
 */
async function filledSettings(
  ctx: BlockContext,
  { defaultHarness, defaultModel, planHarnesses, modes, harnesses }: Pick<CodingTaskInputOptions, "defaultHarness" | "defaultModel" | "planHarnesses" | "modes" | "harnesses">,
  worker: TaskInputWorker,
): Promise<RunSettings> {
  // The order: the run this request runs; the root check; the run above; the conversation's pick; the default.
  const decide = async (): Promise<RunSettings> => {
    const run = runSettingsOf(ctx.session as object);
    if (run !== undefined) return run;
    // Walked first, so a filing with no root is refused whatever runs above it.
    const picked = await conversationPick(ctx);
    // Below a coding run: its settings, stamped on each task filed below it, over any pick and never a default.
    const above = await carriedRun(ctx);
    if (above !== undefined) return above;
    // A user's own assignment is a pick: it names the coder, so it runs on the harness that coder is locked to (its hire), over the conversation's pick.
    const locked = filedByUser(ctx) ? lockOf(worker, workerLockSchema(harnesses, Object.keys(modes.modes)))?.harness : undefined;
    // The pick's harness and model, else the setting's, else the worker's own `harness:`; a pick's own `plan` is inert.
    // The worker's line counts on a user's filing, or when a worker file the developer wrote sets it: a stored row's
    // `harness:` was set by a hire, approved on a prompt that doesn't name it, so a model's filing for it is asked.
    const own = (filedByUser(ctx) || worker.fromFile === true) && typeof worker.config.harness === "string" ? worker.config.harness : undefined;
    const harness = locked ?? chosenHarness({ pick: picked?.harness, setting: defaultHarness, worker: own });
    // Nothing chosen: the filing is refused with the question, unless its chain's run settings carry it.
    if (harness === undefined) return {};
    const model = locked === undefined && picked !== undefined ? picked.model : harness === defaultHarness ? defaultModel?.() : undefined;
    // The plan setting the harness implies: neither a filer nor a pick turns plan mode on or off.
    const plan = planHarnesses?.includes(harness) === true;
    return model === undefined ? { harness, plan } : { harness, model, plan };
  };
  const call = toolCallOf(ctx);
  return call !== undefined && ctx.runOnce !== undefined ? ctx.runOnce(`fsd.coder.run-settings:${call.logicalId}`, decide) : decide();
}

/**
 * The run settings a follow-up filed in `mode` carries when it continues its
 * chain's run: the ones stored on the first task of its chain in that mode,
 * its root or, in another mode than its root's, the earliest follow-up filed
 * in it. That task's first claim froze the run's settings from them, and a
 * follow-up in its mode runs on what it froze, whatever its own filing would
 * resolve to. Read as stored, a missing value too, and only off a row this
 * check filled ({@link isCheckedCodingTask}). `undefined` when no such task is
 * on the board: the follow-up opens a run of its own.
 */
function chainSettings({ of, board }: TaskInputFollowUp, mode: string, resolved: ResolvedModes): RunSettings | undefined {
  const named = board.get(of);
  const root = named?.followUpOf === undefined ? named : board.get(named.followUpOf);
  if (root === undefined) return undefined;
  const inMode = (task: Task) => isCheckedCodingTask(task) && modeIn((task.input ?? {}) as TaskInputRecord, resolved) === mode;
  const opener = inMode(root)
    ? root
    : board
        .list()
        .filter((task) => task.followUpOf === root.id && inMode(task))
        .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (opener === undefined) return undefined;
  const stored = (opener.input ?? {}) as RunSettings;
  return Object.fromEntries(RUN_SETTINGS.filter((name) => stored[name] !== undefined).map((name) => [name, stored[name]]));
}

/**
 * The coder flow's task-input declaration, for its `onTaskReceived` entry.
 */
export function codingTaskInput(options: CodingTaskInputOptions): TaskInputSchema {
  const { modes: resolved } = options;
  return taskInputSchema(codingTaskInputSchema as unknown as z.ZodType<TaskInputRecord, z.ZodTypeDef, unknown>, {
    serverOwned: SERVER_OWNED,
    refuse: (sent) => {
      // A silent drop would turn feature work into the default mode; a translation would keep a name that is going.
      if (Object.hasOwn(sent, LEGACY_MARKER)) {
        throw new TaskWriteRefusedError("legacy_marker", `${LEGACY_MARKER} is no longer accepted; file mode: "implement" with issue instead. ${nothingFiled}`);
      }
    },
    // A filing writes the chosen agent (`chosenHarness`) onto the task; a claim fills nothing and reads what was written.
    fill: async ({ ctx, at, input, followUp, worker }) => {
      if (at === "claim") return {};
      // Resolved first, so a filing with no root is refused as any other is.
      const own = await filledSettings(ctx, options, worker);
      const chain = followUp === undefined ? undefined : chainSettings(followUp, modeIn(input, resolved), resolved);
      // No pick, setting or worker names an agent: nothing is filed, and the user is asked to pick one.
      if (chain === undefined && own.harness === undefined) {
        throw new TaskWriteRefusedError("harness_unchosen", `${nothingChosen((await options.readiness?.()) ?? [])} ${nothingFiled}`);
      }
      return { ...(chain ?? own) };
    },
    check: (input, { worker }) => {
      // One order: the default mode, then the registered set and `requires`, then the lock, all on the resolved mode.
      const checked: TaskInputRecord = { ...input, mode: modeIn(input, resolved) };
      const mode = modeProblem(checked, resolved);
      if (mode !== undefined) throw new TaskWriteRefusedError(mode.code, `${mode.text} ${nothingFiled}`);
      if (checked.issue !== undefined && !isTrackerIssue(checked.issue)) {
        throw new TaskWriteRefusedError("issue_malformed", `issue ${JSON.stringify(checked.issue)} isn't a tracker issue. ${TRACKER_ISSUE_REFUSED} ${nothingFiled}`);
      }
      const locked = taskLockProblem(worker, checked, options);
      if (locked !== undefined) throw new TaskWriteRefusedError(locked.code, `${locked.text} ${nothingFiled}`);
      return checked;
    },
    ...(options.project === true ? { project: "required" as const } : {}),
  });
}
