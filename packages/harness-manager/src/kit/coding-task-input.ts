/**
 * What a coding task takes: the coder flow's task-input declaration, on
 * workforce's filing check (`taskInputSchema`). Every write that files a task
 * for a coding worker, or moves one onto it, passes it: `createTask`, a batch,
 * an edit or a move, the conversation's sole-delegate fill, a routed task
 * and a judgment turn's filing all reach the one check.
 *
 * - **The filer's fields.** `mode`, one of the app's registered modes;
 *   `issue`, the tracker issue the task works on; `pullRequest`, an open pull
 *   request to work on instead of a new branch; `workIn` and `landOn`, where
 *   it works and where its commits go, in an app that lets a task choose
 *   (its `destination`); `complexity`, for an app that runs simple and complex
 *   work on different models (its `models`); and `model`, one of the
 *   coder's own harness's models to run on instead of its default. With no
 *   `mode`, the app's `defaultMode` is written in at filing, then the mode is
 *   checked against the registered set (its own keys only, so `constructor`
 *   is no mode) and against its `requires`. A `model` the coder's harness
 *   doesn't list is refused with the ones it does; when the list can't be
 *   read the task is filed, and its claim falls back to the default and says
 *   so. The rest of `input` is the filer's own.
 * - **`harness` and `plan` are refused, by name.** The worker a task is filed
 *   to settles both: a coder runs the one harness its `harness:` names, and a
 *   coder on a read-only harness plans. Another agent is another coder.
 * - **`doneWhen` and `workspace`** are a mode's, never a task's: a filer's are
 *   dropped.
 * - **`harnessFeature`**, the marker a task named feature work with before
 *   modes, is refused on any write.
 * - **A wider place waits for the user's yes.** A task a teammate files into the
 *   user's current branch, onto a pull request where the default keeps work
 *   local, or onto a pull request the app's account didn't open, starts once
 *   the user approves it. One the user files starts as filed.
 * - **Only a task this check stamped runs** ({@link trustedCodingInput}), under
 *   this declaration or an earlier one. Its first claim asks today's rules
 *   again ({@link startProblem}, and {@link unaskedYes} for an earlier stamp);
 *   one never stamped, or that no longer fits, ends at that claim, by name,
 *   spending no retry, and says how to carry its work on.
 */
import { TaskWriteRefusedError } from "@flow-state-dev/orchestration/tasks";
import { TaskEndsForGoodError } from "@flow-state-dev/orchestration/task-board";
import { taskInputSchema, type TaskInputCheckContext, type TaskInputRecord, type TaskInputSchema } from "@flow-state-dev/workforce";
import { filledForOf } from "@flow-state-dev/workforce/internal";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { harnessModelLabel, harnessModelSchema, type Harness, type HarnessModel, type HarnessModelInfo } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { isTrackerIssue, TRACKER_ISSUE_REFUSED } from "../issue-spec";
import { CODER_FLOW } from "../coder-flow-name";
import type { ResolvedModes } from "./coder-modes";
import { quotedList as listed } from "./quoted-list";
import { taskComplexitySchema } from "./coder-models";
import { unlistedModel, variantParams } from "./model-check";
import { landOnSchema, widerPlace, workDestinationProblem, workInSchema, type WorkDestination } from "../work-destination";

/** What a filer may not set on a coding task: a mode's own done check and workspace. */
const SERVER_OWNED = ["doneWhen", "workspace"] as const;

/** What no coding task carries, and what to do instead: refused on any write, never dropped in silence. */
const REFUSED_FIELDS: Readonly<Record<string, string>> = {
  harness: "The coder a task is filed to settles its agent; file it to the coder you want.",
  plan: "The coder a task is filed to settles whether it only plans; file it to a coder on a read-only agent.",
  // The marker a task named feature work with before modes: a silent drop would turn feature work into the default mode.
  harnessFeature: 'File mode: "implement" with issue instead.',
};

/** A coding task's input. */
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
      .describe(
        "The tracker issue the task works on, such as ENG-142, when the user or the work names the issue this task is for: " +
          "its pull request's title and description then name it, so the tracker links the two. Leave it out for an issue the task only mentions. " +
          "A mode that needs one refuses a task without it.",
      ),
    pullRequest: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "The number of an open pull request to work on, when the change belongs on it: the work starts from its branch and is pushed there, " +
          "and no second pull request is opened. Leave it out for new work, and for a follow-up, which stays where its task works.",
      ),
    workIn: workInSchema
      .optional()
      .describe(
        'Where the work happens: "worktree", a checkout and branch of its own, or "current-branch", the user\'s own checkout on the branch they have ' +
          "checked out, where the commits stay. One task at a time works there, and none starts over uncommitted changes. " +
          'For work that changes no code, such as a report or drawings, "temp-folder": an empty folder of its own, from which it reads the project as it is now, uncommitted changes included. ' +
          "Leave it out for the repository's default. A follow-up works where its task did.",
      ),
    landOn: landOnSchema
      .optional()
      .describe(
        'Where a worktree\'s commits go when the work is done: "pull-request", a new one opened for the user, or "local-branch", which stays on this ' +
          "machine. For an open pull request, name it in pullRequest instead. Leave it out for the repository's default. A follow-up lands where its task did.",
      ),
    complexity: taskComplexitySchema
      .optional()
      .describe(
        'How much the work takes, "simple" or "complex", where your instructions say this app runs the two on different models. ' +
          "Leave it out when neither clearly fits, and for a follow-up, which keeps its session's model. A model named in model wins over it.",
      ),
    model: harnessModelSchema
      .optional()
      .describe(
        "The model to run on instead of this coder's default, when the user asks for one: its id, or { id, params } where the agent " +
          'takes params, such as { effort: "high" }. One the coder\'s agent doesn\'t list is refused with those it does. ' +
          "A follow-up that names none keeps the model its session last ran on.",
      ),
  })
  .passthrough();

/** A coding task's input, as the claim hands it on. */
export type CodingTaskInput = z.infer<typeof codingTaskInputSchema>;

/**
 * Whether a harness value is a plan harness: its own level
 * (`Harness.access`) is `read-only`, so every run of it is fed `read-only`
 * and writes nothing: a plan run.
 * Read off the value, never its id, so no vendor's id is a plan boundary here.
 */
export function isPlanHarness(harness: Pick<Harness, "access"> | undefined): boolean {
  return harness?.access === "read-only";
}

/**
 * What a filer is offered: `workIn` and `landOn` only where a task may choose them, so no model reads
 * of a choice its app refuses. Sent anyway, they pass through here and are refused by name.
 */
const offeredSchema = (choosesDestination: boolean) =>
  (choosesDestination ? codingTaskInputSchema : codingTaskInputSchema.omit({ workIn: true, landOn: true })) as unknown as z.ZodType<TaskInputRecord, z.ZodTypeDef, unknown>;

const nothingFiled = "Nothing was filed.";

/** The task a claim refuses, as its refusal names it: a follow-up goes on its chain's root. */
export type RefusedCodingTask = Pick<Task, "id" | "followUpOf">;

/** How to carry on a refused task's work: a follow-up, which runs in its session, or a new filing. */
const carryOn = (task: RefusedCodingTask) =>
  `To carry on its work, file a follow-up with createTask({ followUpOf: "${task.followUpOf ?? task.id}" }) saying what it should do, ` +
  "or file it again to the coder you want. Nothing ran.";

/**
 * A claim's refusal that no retry can change, since every attempt reads the
 * same stored task: it ends the task on this attempt, and says how to carry on.
 */
export function endsForGood(task: RefusedCodingTask, problem: { code: string; text: string }): TaskEndsForGoodError {
  return new TaskEndsForGoodError(`${problem.code}: ${problem.text} ${carryOn(task)}`, { taskId: task.id });
}

/**
 * The input a coding route reads: `raw`, when the coder flow's filing check
 * wrote it ({@link isCheckedCodingTask}), so its fields are the checked ones.
 *
 * @throws TaskEndsForGoodError `task_outdated` for any other task, one never
 *   checked: what it asked for can't be told, so it never runs in the default
 *   mode, and no retry reads it differently.
 */
export function trustedCodingInput(raw: TaskInputRecord, checked: boolean, task: RefusedCodingTask): TaskInputRecord {
  if (checked) return raw;
  throw endsForGood(task, { code: "task_outdated", text: "this task was stored before coding tasks were checked as they're filed, so what it asked for can't be read." });
}

/** A field a coding task refuses, and what to do instead, or `undefined` for none. */
function refusedField(input: TaskInputRecord): { code: string; text: string } | undefined {
  const field = Object.keys(REFUSED_FIELDS).find((name) => Object.hasOwn(input, name));
  return field === undefined ? undefined : { code: `${field}_refused`, text: `a coding task takes no ${field}. ${REFUSED_FIELDS[field]}` };
}

/** Why `issue` isn't a tracker issue, or `undefined` when it is one or there is none. */
function issueProblem(issue: unknown): { code: string; text: string } | undefined {
  return issue === undefined || (typeof issue === "string" && isTrackerIssue(issue))
    ? undefined
    : { code: "issue_malformed", text: `issue ${JSON.stringify(issue)} isn't a tracker issue. ${TRACKER_ISSUE_REFUSED}` };
}

/**
 * Why a checked coding task can't start as it is stored, under today's rules:
 * a field a coding task refuses, an issue that isn't a tracker issue, or a
 * place to work this app won't take. `undefined` when it can. Asked at a
 * task's first claim, whatever declaration stamped it; a task that froze its
 * run settings is past it. The mode is `modeProblem`'s, at every claim, and
 * the model the claim's model check's, which falls back to the default.
 */
export function startProblem(input: TaskInputRecord, destination: WorkDestination | undefined): { code: string; text: string } | undefined {
  return refusedField(input) ?? issueProblem(input.issue) ?? workDestinationProblem(input as CodingTaskInput, destination);
}

/**
 * The yes a task stamped under an earlier declaration needs before its first
 * run and never got: what `confirm` asks of it now, unless the task carries an
 * approval with those words, which it was claimed past. `undefined` when it
 * needs none. A filing under the current declaration asked already, so a
 * caller asks this only of an older one: `confirm` is not in the fingerprint,
 * so the filing that stamped it may have asked less, or nothing.
 */
export async function unaskedYes(
  declaration: TaskInputSchema,
  input: TaskInputRecord,
  context: TaskInputCheckContext,
  task: Pick<Task, "holds">,
): Promise<string | undefined> {
  const asked = await declaration.confirm?.(structuredClone(input), context);
  if (asked === undefined) return undefined;
  const approved = (task.holds ?? []).some((hold) => hold.source.kind === "task" && hold.ask.kind === "approval" && hold.ask.prompt === asked);
  return approved ? undefined : asked;
}

/**
 * Whether the coder flow's filing check wrote this stored task's input, under
 * its current declaration or an earlier one, so its `mode` and `issue` are
 * checked ones. A reader of a stored coding task outside the flow asks this
 * before it reads either: on any other task they were a model's free fields.
 * The stamp is server-written, so no filer can claim one. A claim checks a
 * task stamped under an earlier declaration again before it runs.
 */
export function isCheckedCodingTask(task: Pick<Task, "metadata">): boolean {
  return filledForOf(task)?.flow === CODER_FLOW;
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

/**
 * The harness a coding worker runs on: the one its `harness:` names, else the
 * only one `filled`. `undefined` when neither settles it, which the flow
 * refuses at start.
 */
export function harnessOfWorker(config: Readonly<Record<string, unknown>>, filled: readonly string[]): string | undefined {
  return typeof config.harness === "string" ? config.harness : filled.length === 1 ? filled[0] : undefined;
}

/**
 * What a refused model can be instead: the ids `listed` holds, or, when the
 * id is one of them and only its params aren't, that id with each params it takes.
 */
function modelChoices(asked: HarnessModel, models: readonly HarnessModelInfo[]): string {
  const id = typeof asked === "string" ? asked : asked.id;
  const variants = (models.find((info) => info.id === id) as { variants?: { params: unknown }[] } | undefined)?.variants;
  const params = (variants ?? []).map((variant) => variantParams(variant.params)).filter((set) => set !== undefined);
  return listed(params.length === 0 ? models.map((info) => info.id) : params.map((set) => harnessModelLabel({ id, params: set } as HarnessModel)));
}

/** What {@link codingTaskInput} builds the declaration from: the app's modes and its harnesses. */
export interface CodingTaskInputOptions {
  readonly modes: ResolvedModes;
  /** The harnesses the kit was filled with, by id: a task's `model` is checked against its coder's. */
  readonly harnesses: Readonly<Record<string, Harness>>;
  /** Where tasks work and land by default; absent, a task can't choose either. */
  readonly destination?: WorkDestination;
  /**
   * Whether the account this app pushes as opened pull request `number`, for a task in `mode`.
   * Absent, or when it can't tell, a teammate's task on a pull request waits for the user's yes.
   */
  readonly openedPullRequest?: (ctx: BlockContext, mode: string, number: number) => Promise<boolean>;
  /** A coding task needs a project to work in (the kit's `project`). */
  readonly project?: boolean;
}

/**
 * The coder flow's task-input declaration, for its `onTaskReceived` entry.
 */
export function codingTaskInput(options: CodingTaskInputOptions): TaskInputSchema {
  const { modes: resolved, harnesses } = options;
  return taskInputSchema(offeredSchema(options.destination !== undefined), {
    serverOwned: SERVER_OWNED,
    refuse: (sent) => {
      const refused = refusedField(sent);
      if (refused !== undefined) throw new TaskWriteRefusedError(refused.code, `${refused.text} ${nothingFiled}`);
    },
    check: async (input, { worker }) => {
      const checked: TaskInputRecord = { ...input, mode: modeIn(input, resolved) };
      const problem = modeProblem(checked, resolved) ?? issueProblem(checked.issue) ?? workDestinationProblem(checked as CodingTaskInput, options.destination);
      if (problem !== undefined) throw new TaskWriteRefusedError(problem.code, `${problem.text} ${nothingFiled}`);
      const { model } = checked as CodingTaskInput;
      const id = harnessOfWorker(worker.config, Object.keys(harnesses));
      const harness = id === undefined ? undefined : harnesses[id];
      const instead = model === undefined || harness === undefined ? undefined : await unlistedModel(harness, model);
      if (instead !== undefined) {
        throw new TaskWriteRefusedError(
          "model_unlisted",
          `"${worker.id}" runs on ${harness!.label ?? harness!.id}, which doesn't list model ${harnessModelLabel(model!)}. It lists ${modelChoices(model!, instead)}. ${nothingFiled}`,
        );
      }
      return checked;
    },
    confirm: async (input, { ctx }) => {
      const { pullRequest } = input as CodingTaskInput;
      const wider = widerPlace(input as CodingTaskInput, options.destination);
      if (wider === "current-branch") return "This task would work in your current branch and leave its commits there. Start it?";
      if (wider === "pull-request") {
        return `This task would ${pullRequest === undefined ? "open a pull request" : `push its commits to pull request #${pullRequest}`}, and your tasks don't by default. Start it?`;
      }
      if (options.destination === undefined || pullRequest === undefined) return undefined;
      const yours = await options.openedPullRequest?.(ctx, modeIn(input, resolved), pullRequest).catch(() => false);
      return yours === true ? undefined : `This task would push its commits to pull request #${pullRequest}, which this app can't tell is yours. Start it?`;
    },
    ...(options.project === true ? { project: "required" as const } : {}),
  });
}
