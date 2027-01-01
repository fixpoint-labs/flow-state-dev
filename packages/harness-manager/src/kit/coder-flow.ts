/**
 * The coding worker flow, `coder`: the one flow every coding worker runs on,
 * whatever app it is in. The harness kit contributes it to workforce's
 * `workerFlows` slot, built over every harness the app filled.
 *
 * A task becomes a supervised coding run through the harness its worker's
 * `harness:` names, else the only one filled. The first claim freezes the run
 * settings on the run record, and every later attempt, steer, message and
 * session line reads them there; a follow-up that names a model of its own
 * runs on it, and the chain's next one keeps it. The task's input is declared
 * on the `onTaskReceived` entry (`./coding-task-input`). One `harnessManager`
 * per harness (and one more that waits for review), routed by the worker the
 * session runs, so another coding worker is one more `WORKER.md`. A harness
 * this machine isn't set up for fails the task at once, saying why.
 *
 * Its policy is the kit's config:
 *
 * - **Review**: the kit's `review` or the worker's `review:`; a worker can turn
 *   it on, never off.
 * - **Pull requests**: done when it merges, cancelled when it closes unmerged
 *   (`pullRequests`, on by default).
 * - **Checks**: a run that changed files is done only when `checks` (or, with
 *   `project`, its project's) pass in its worktree.
 * - **Screenshots**: photographed before and after for the review, never
 *   deciding done.
 * - **Projects**: with `project`, a task needs its session's project and runs
 *   in its checkout.
 * - **Modes**: `modes`, `defaultMode` (`./coder-modes`); the checks wrap
 *   whichever mode runs.
 * - **Tool approval**: with `approveTools`.
 * - **The app's own worker extension** (`worker`), carried and never read.
 *
 * A line typed in a task's session talks to that run's coding session (the
 * door), and a delivered message wakes it the same way.
 */
import { defineFlow, FlowConfigRefusalError, handler, router, sequencer, type DeclaredResources } from "@flow-state-dev/core";
import { OBSERVED_PULL_REQUESTS, PULL_REQUEST_EVENT, observedPullRequestsCollection, type PullRequestFollower } from "@flow-state-dev/core/harness";
import { mergeDeclaredResources, uncheckedReadsLine } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { assertDispatchEntrySupported } from "@flow-state-dev/orchestration/internal";
import { taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import { isTerminalStatus, type Task } from "@flow-state-dev/orchestration/tasks";
import {
  conversationLedgers,
  filingTaskBoard,
  messageReceivedEntry,
  messageReceivedSchema,
  runProjectLookup,
  startOwedSteerTurn,
  steerTurnEntry,
  workerConfigOf,
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type MessageReceived,
  type WorkerInstallation,
} from "@flow-state-dev/workforce";
import { stampMatches } from "@flow-state-dev/workforce/internal";
import { projectChecks, projectWorkspaceMixin } from "@flow-state-dev/projects";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";
import { codingBrief } from "../coding-brief";
import { commandCheck, type CommandCheckCommands } from "../command-check";
import type { ScreenshotCommand, ScreenshotCommands } from "../screenshots";
import type { Harness } from "@flow-state-dev/core/harness";
import type { HarnessReadinessRead } from "../readiness";
import { harnessDrainBudgetMs, harnessManager, resolveOwnership, type CompletionRunContext, type ModeSpec } from "../manager";
import { DEFAULT_IDLE_TIMEOUT_MS } from "../run-stops";
import { NETWORK_CALL_TIMEOUT_MS } from "../timeouts";
import { readClosedPullRequest } from "../await-pull-requests";
import { checkTaskModel } from "./model-check";
import { DROP_SCREENSHOTS, dropScreenshotsEntry } from "./drop-screenshots";
import { REMOVE_WORKTREES, removeWorktreesEntry } from "./remove-worktrees";
import { harnessSessionDoor, harnessTalkTurn, SessionDoorRefused, sessionTask } from "../session-door";
import { frozenRunSettingsOf, keptModelOf, readRunRecord, RUNS, chainRootOf, runRecordCollection, runTopic, type CollectionHoldingContext, type FrozenRunSettings, type RunRecordState } from "../run-record";
import { followUpRootId, runTaskBoardSegment, runIssueSegment, taskIssueSegment } from "../workspace";
import { KIT_MODE, modeOfTask, resolveCoderModes, runModeOfTask, type CoderMode, type ResolvedModes } from "./coder-modes";
import { chosenModel, requireFilled, type ModelsByHarness } from "./coder-models";
import { codingTaskInput, endsForGood, harnessOfWorker, isCheckedCodingTask, isPlanHarness, modeProblem, startProblem, trustedCodingInput, unaskedYes, type CodingTaskInput } from "./coding-task-input";
import { isTrackerIssue } from "../issue-spec";
import type { ReviewReplyPoster } from "../replies";

import { CODER_FLOW } from "../coder-flow-name";
import { workDestinationOf, type WorkDestination } from "../work-destination";
import { RECORDED_WORK_VIEW, RUN_CHANGES_VIEW } from "../coding-board-ref";
import { harnessRunChangesView } from "../run-changes";
import { recordedWorkView } from "../recorded-work-view";
import { treeChangedSince } from "@flow-state-dev/workspace/internal";

/**
 * How long a shutdown waits for a run's harness when the kit names no cap on
 * run time, or turns it off (`0`). Equal to `DEFAULT_IDLE_TIMEOUT_MS` by
 * policy, not derived from it.
 */
const SHUTDOWN_RUN_WAIT_MS = 20 * 60_000;

/** How long a run's checks may take together when the kit names no bound. */
const CHECKS_TIMEOUT_MS = 10 * 60_000;

/** How long a run's screenshots (both sides, each preparing its own tree) may take when the kit names no bound. */
const SCREENSHOTS_TIMEOUT_MS = 10 * 60_000;

/** The coding worker flow's policy: the harness kit's config. */
export interface CoderFlowOptions {
  /** Where each run works. */
  workspace: WorkspaceHost;
  /** A run that committed waits for your review before its task completes, whatever the worker's `review:` line says; a worker's `review: true` turns it on alone. A run that already pushed its commits to its open pull request isn't asked about while `pullRequests` is on: the task waits for that pull request. Default false. */
  review?: boolean;
  /** A task whose run opened a pull request waits for it to merge or close. Default true. */
  pullRequests?: boolean;
  /**
   * Where a task works and where its commits go when it doesn't say, and that
   * a task may say (`workIn`, `landOn`). In the `current-branch` needs a
   * workspace that allows it (`localRepoHost`'s `live`). A `pull-request` is
   * opened, or pushed to, when the run finishes, with nobody asked. Absent:
   * every run works in a worktree, and a review asks where its work goes.
   */
  destination?: WorkDestination;
  /**
   * The models a harness's tasks run on when they name none, by harness id: a
   * `default`, and a `simple` and a `complex` one for the tasks filed with that
   * `complexity`. What is left out runs the `default`, and that left out runs
   * the harness's own. An id that isn't a filled harness's is refused at start.
   */
  models?: ModelsByHarness;
  /** The commands a run that changed files must pass in its worktree, and how long they may take together. */
  checks?: { readonly commands: readonly string[]; readonly timeoutMs?: number };
  /**
   * Photograph the screens a run changed, before and after, once its checks
   * pass, for any changed file matching a command's `paths`; each command
   * writes one PNG per screen into `FSD_SCREENSHOTS_DIR`. `timeoutMs`
   * (default 10 minutes) is added to every run's done check. `env` is passed
   * to the commands.
   */
  screenshots?: { readonly commands?: readonly ScreenshotCommand[]; readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>> };
  /** A task works in its session's project: it needs one, runs in its checkout, and runs the project's checks. Default false. A mode's own `project` overrides the last two for its runs. */
  project?: boolean;
  /** How long a run's harness may send nothing before the run is stopped and fails. Default 20 minutes. */
  idleTimeoutMs?: number;
  /** A cap on one run's wall-clock time, however busy its harness is. Default 4 hours; `0` turns it off. */
  runTimeoutMs?: number;
  /**
   * Remove an ended task's worktree on `workspace` once `afterMs` passed
   * since it and every follow-up of it ended, when its branch merged or has
   * no commit of its own and nothing in it is uncommitted. Looked at each
   * time one of the user's coding tasks ends. The branch and the coding
   * agent's conversation are kept, so a retry, a follow-up or a message makes
   * it again. A mode's own `workspace` is left alone. Absent: every worktree
   * is kept.
   */
  removeWorktrees?: { readonly afterMs: number };
  /** What each run's branch starts with: the app's own name, such as `workstation/`. Default `fsd/`. */
  branchPrefix?: string;
  /**
   * Builds the follower each pull request a run records is handed to, on the
   * installation the coding flow is built on (workforce's
   * `(installation) => followPullRequest({ providers, installation })`), so the
   * run's session hears that pull request's reviews, comments and CI. Absent:
   * nothing follows a pull request a run opens.
   */
  onPullRequestRecorded?: (installation: WorkerInstallation) => PullRequestFollower;
  /**
   * The poster a run's replies to review comments go through (`@flow-state-dev/github`'s
   * `operatorGitHub(…).reviewReplies`): a run's brief names its reply folder,
   * and the drafts it writes there are posted, or refused with a line in its
   * session, when its turn ends. Absent: no folder is named and nothing is posted.
   */
  replies?: ReviewReplyPoster;
  /**
   * The ways a run can work, by name. Absent: the kit's one mode, `default`
   * (the coding brief; done when the harness finished). A `default` entry is
   * completed from the kit's, so an app can replace part of it; any other
   * entry names its `instructions` and `doneWhen`. A mode's `workspace` is
   * absent for the kit's.
   */
  modes?: Readonly<Record<string, Partial<CoderMode>>>;
  /** The mode a task that names none runs. Default `default`; refused when it isn't registered. */
  defaultMode?: string;
  /** A run asks the user before its tool calls (harness-manager's `approveTools`). Default false. */
  approveTools?: boolean;
  /**
   * The app's own extension of the flow: settings a worker's file may set
   * beside the flow's (a schema shape by key), documents installed on the
   * flow, and actions built on the installation. The flow never reads them.
   * A setting or action the flow already declares is refused.
   */
  worker?: CoderWorkerExtension;
}

/** The app's own part of the coding worker flow, which the flow carries and never reads. */
export interface CoderWorkerExtension {
  /** Settings a worker's file may set, beside `harness` and `review`. */
  settings?: z.ZodRawShape;
  /** Documents installed at flow level, beside the installation's (`resourcesFromDocs`). */
  resources?: DeclaredResources;
  /** Actions served beside `respond` and `harness`, built once on the installation. */
  actions?: (installation: WorkerInstallation) => Readonly<Record<string, unknown>>;
}

/**
 * The flow's settings: workforce's, `harness` naming a filled harness, `review`,
 * and the app's own. An app setting the flow already declares is refused.
 *
 * An app setting a worker must set is optional here, so the shared copy,
 * which carries no worker's settings, can be built; {@link requireWorkerSettings}
 * refuses a worker's copy that leaves it out. A setting that already takes
 * `undefined` (optional, or with a default) is kept as declared.
 */
function coderSettingsSchema(ids: readonly string[], own: z.ZodRawShape | undefined) {
  const builtIn = workerConfigSchema().extend({
    harness: z.enum(ids as [string, ...string[]]).optional(),
    review: z.boolean().optional(),
  });
  if (own === undefined) return builtIn;
  const taken = Object.keys(own).filter((key) => key in builtIn.shape);
  if (taken.length > 0) {
    throw new Error(`${CODER_FLOW}: the app's \`worker.settings\` declares ${taken.map((key) => `"${key}"`).join(", ")}, which the flow already declares.`);
  }
  const buildable = Object.fromEntries(
    Object.entries(own).map(([key, setting]) => [key, setting.safeParse(undefined).success ? setting : setting.optional()]),
  );
  return builtIn.extend(buildable);
}

/** Why a coding worker that names no harness can't be one here: several are filled, so nothing settles which it runs. */
const namesNoHarness = (ids: readonly string[]) => `name the coding agent this worker runs in \`harness:\`, one of ${ids.join(", ")}`;

/** Whether a stored worker's retired `lock` held its harness alone. */
function locksOnlyHarness(lock: unknown): boolean {
  return typeof lock === "object" && lock !== null && Object.keys(lock).every((key) => key === "harness");
}

/**
 * The flow's factory, refusing a worker's copy (one minted with a config bag)
 * that names no harness when several are filled, or leaves out an app setting
 * it must set, as `defineFlow` refuses any other bad setting, with the setting
 * named. The shared copy, minted with no bag, is not checked.
 */
function requireWorkerSettings<F extends (options?: { id?: string; config?: Record<string, unknown> }) => unknown>(
  flow: F,
  own: z.ZodRawShape | undefined,
  ids: readonly string[],
): F {
  const required = z.object(own ?? {});
  const mint = (options?: { id?: string; config?: Record<string, unknown> }) => {
    const copy = flow(options);
    if (options?.config === undefined) return copy;
    const parsed = required.safeParse(options.config);
    const issues = parsed.success ? [] : parsed.error.issues.map((issue) => ({ path: issue.path, code: issue.code as string, message: issue.message }));
    if (harnessOfWorker(options.config, ids) === undefined) issues.push({ path: ["harness"], code: "custom", message: namesNoHarness(ids) });
    if (issues.length > 0) {
      throw new FlowConfigRefusalError(
        `Flow "${CODER_FLOW}" instance "${options.id ?? CODER_FLOW}" has an invalid config bag: ` +
          issues.map((issue) => `"${issue.path.join(".")}": ${issue.message}`).join("; ") + ".",
        issues,
      );
    }
    return copy;
  };
  return Object.assign(mint, flow);
}

/**
 * Whether the run changed its worktree: files left uncommitted, or a tree that
 * differs from the commit its branch was cut at. Trees are compared, not
 * commits counted, so a run that moved its branch back still counts. No base,
 * or anything git can't answer, counts as changed, so the checks run.
 *
 * Read in the server, in the run's checkout, so through workspace's
 * `treeChangedSince`: no command the run named there runs.
 */
export async function runChangedFiles(run: CompletionRunContext): Promise<boolean> {
  if (run.baseCommit == null) return true;
  try {
    return await treeChangedSince(run.workspacePath, run.baseCommit);
  } catch {
    return true;
  }
}

/**
 * The kit's one mode, `default`: harness-manager's coding brief with the
 * worker's own instructions, and a question answered or a change committed.
 */
const DEFAULT_MODE: ModeSpec = {
  name: "default",
  instructions: (run) =>
    codingBrief(run, {
      instructions: workerConfigOf(run.ctx).instructions as string | undefined,
      terms: run.folder !== undefined ? [] : [
        "Work in this directory only. If the task asks a question, read what you need, answer it in full, and change nothing. " +
          "If it asks for a change, commit what you change with git.",
      ],
    }),
  doneWhen: { check: (run) => run.stopReport === "finished" },
};

/**
 * `mode` with the kit's checks: on a run that changed files, they must pass too, and the brief names them.
 * With the kit's `screenshots`, a run whose checks passed is then photographed (`commandCheck`'s `screenshots`).
 */
function withChecks(mode: ModeSpec, options: Pick<CoderFlowOptions, "checks" | "project" | "screenshots">): ModeSpec {
  const commands: CommandCheckCommands<CompletionRunContext> | undefined =
    options.project === true ? projectChecks(runProjectLookup) : options.checks?.commands.length ? [...options.checks.commands] : undefined;
  const pictures = options.screenshots?.commands;
  const shots: ScreenshotCommands<CompletionRunContext> | undefined = pictures?.length ? (run) => (run.folder !== undefined ? [] : [...pictures]) : undefined;
  if (commands === undefined && shots === undefined) return mode;
  const onChange: CommandCheckCommands<CompletionRunContext> = async (run) =>
    commands === undefined || run.folder !== undefined || !(await runChangedFiles(run)) ? [] : typeof commands === "function" ? commands(run) : commands;
  return commandCheck(mode, {
    commands: onChange,
    timeoutMs: options.checks?.timeoutMs ?? CHECKS_TIMEOUT_MS,
    inBrief: true,
    ...(shots === undefined
      ? {}
      : {
          screenshots: {
            commands: shots,
            timeoutMs: options.screenshots?.timeoutMs ?? SCREENSHOTS_TIMEOUT_MS,
            ...(options.screenshots?.env === undefined ? {} : { env: { ...options.screenshots.env } }),
          },
        }),
  });
}

/**
 * The kit's own mode as a coding run runs it: done when the harness says it
 * finished and, on a run that changed files, the checks pass. The brief names
 * the checks too, from the same list: before the run there is no base to
 * compare, so a question's brief names them as a change's does.
 *
 * @throws When `checks.timeoutMs` isn't a positive whole number.
 */
export function codingMode(options: Pick<CoderFlowOptions, "checks" | "project" | "screenshots">): ModeSpec {
  return withChecks(DEFAULT_MODE, options);
}

/**
 * Every mode the flow runs, each wrapped in the kit's checks, and the default.
 *
 * @throws As `resolveCoderModes` does, and as {@link codingMode} does.
 */
export function codingModes(options: Pick<CoderFlowOptions, "checks" | "project" | "screenshots" | "modes" | "defaultMode">): ResolvedModes {
  const resolved = resolveCoderModes(options, DEFAULT_MODE, CODER_FLOW);
  return {
    defaultMode: resolved.defaultMode,
    modes: Object.fromEntries(Object.entries(resolved.modes).map(([name, mode]) => [name, { ...mode, spec: withChecks(mode.spec, { ...options, project: mode.project ?? options.project }) }])),
  };
}

// FIX-3452.
/** `mode`, its brief ending with the line on what the run reads itself with nothing checking it. */
function tellingUnchecked(mode: ModeSpec, reads: readonly string[]): ModeSpec {
  return { ...mode, instructions: async (run) => `${await mode.instructions(run)}\n\n${uncheckedReadsLine(reads)}` };
}

/** The task {@link frozenRunSettingsFor} reads the frozen settings of. */
export type FrozenForTask = { readonly id: string; readonly followUpOf?: string; readonly incarnationId?: string };

/** What a task's claim finds frozen: the settings, and whether this task's own claim froze them or an earlier one of its chain. */
export type FrozenForClaim = { readonly settings: FrozenRunSettings; readonly own: boolean };

/**
 * The run settings `task`'s run froze, or `undefined` for a task whose run froze none. Read
 * under any of the app's modes: a run is keyed by the mode its first claim read, which can
 * differ from the one the task reads as now (an app's default mode changed since).
 *
 * Keyed as the manager keys the run: a follow-up by its chain's root. A record the task wrote
 * itself wins, under any mode. Only when there is none does a follow-up, which continues its
 * chain's run, take what an earlier task of its chain froze, and then only under its own mode
 * (`ownMode`): a record whose chain is the one the task was filed with ({@link chainRootOf}).
 */
async function frozenRunSettingsFor(
  ctx: CollectionHoldingContext,
  resolved: ResolvedModes,
  board: { readonly collectionId: string; readonly session: string | undefined; readonly lookup: (id: string) => Task | undefined },
  task: FrozenForTask,
  ownMode: string | undefined,
): Promise<FrozenForClaim | undefined> {
  const epic = runTaskBoardSegment(board.collectionId, board.session);
  const { lookup } = board;
  // The record's segment and the chain it is taken by name one root: `followUpOf` is the root by contract.
  const root = followUpRootId(task, lookup);
  const chainRoot = chainRootOf(task);
  const read = async ({ spec }: ResolvedModes["modes"][string], chained: boolean) => {
    // A chain's record is told by the chain it names, below.
    const record = await readRunRecord(ctx, runTopic(epic, taskIssueSegment(root), spec.name));
    // Another incarnation of this task id (deleted and filed again) froze nothing for this one.
    const claimed = { taskId: task.id, incarnationId: task.incarnationId ?? null };
    const settings = frozenRunSettingsOf(record, { ...claimed, ...(chained ? { chainRoot } : {}) });
    // On a record another task of the chain wrote last, a model of the task's own says it was claimed before.
    return settings === undefined ? undefined : { settings, own: !chained || keptModelOf(record, claimed) !== undefined };
  };
  for (const mode of Object.values(resolved.modes)) {
    const own = await read(mode, false);
    if (own !== undefined) return own;
  }
  if (ownMode === undefined || !Object.hasOwn(resolved.modes, ownMode)) return undefined;
  return read(resolved.modes[ownMode]!, true);
}

/**
 * A stored coding task as a claim reads it: its input trusted as far as its
 * stamp says (`trustedCodingInput`, which refuses a row the coder flow never checked), and the run settings its run froze under the mode that input names.
 * The claim and the coding board both read a task through this, so the board
 * shows the harness the claim will run.
 *
 * @throws TaskEndsForGoodError as `trustedCodingInput` does.
 */
export async function claimedCodingTask(
  ctx: CollectionHoldingContext,
  resolved: ResolvedModes,
  board: Parameters<typeof frozenRunSettingsFor>[2],
  task: FrozenForTask,
  raw: Record<string, unknown>,
  checked: boolean,
): Promise<{ input: Record<string, unknown>; frozen: FrozenForClaim | undefined }> {
  const input = trustedCodingInput(raw, checked, task);
  return { input, frozen: await frozenRunSettingsFor(ctx, resolved, board, task, modeOfTask(input, resolved)) };
}

/**
 * How long a shutdown waits for a coding run still going: its run, the
 * ownership wait, the checks and the screenshots. A host hands it to
 * `createFlowState` as `dispatchDrainTimeoutMs`, in place of the engine's
 * 30 s default, which would cancel the run.
 */
export function codingDrainBudgetMs(
  options: Pick<CoderFlowOptions, "checks" | "project" | "screenshots" | "runTimeoutMs" | "idleTimeoutMs" | "modes" | "defaultMode">,
): number {
  // The longest done check of any mode: a shutdown can't know which one is running.
  const timeouts = Object.values(codingModes(options).modes).map((mode) => mode.spec.doneWhen.timeoutMs);
  const doneTimeoutMs = timeouts.some((ms) => ms !== undefined) ? Math.max(...timeouts.map((ms) => ms ?? NETWORK_CALL_TIMEOUT_MS)) : undefined;
  return harnessDrainBudgetMs({
    // A cap the host named is waited out; the default cap, or none, is not.
    runTimeoutMs: options.runTimeoutMs === undefined || options.runTimeoutMs === 0 ? SHUTDOWN_RUN_WAIT_MS : options.runTimeoutMs,
    // The same term the manager prices its checkout lock with: its silence window.
    ownershipWaitMs: resolveOwnership({ runTimeoutMs: options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS, doneTimeoutMs }).ownership.waitMs,
    doneTimeoutMs,
  });
}

/**
 * The coding worker flow over `harnesses`, as a `workerFlow(…)` entry for
 * workforce's `workerFlows` slot.
 *
 * @param harnesses Every harness the app filled, by id.
 * @param readiness The agents' readiness: `refusal` is asked before each task starts.
 * @throws When no harness is filled, the modes don't resolve (`codingModes`),
 *   or `worker` declares a setting or action the flow already has.
 */
export function coderWorkerFlow(
  options: CoderFlowOptions,
  harnesses: Readonly<Record<string, Harness>>,
  readiness: Pick<HarnessReadinessRead, "refusal">,
) {
  const refusal = (harness: string) => readiness.refusal(harness);
  const ids = Object.keys(harnesses);
  if (ids.length === 0) throw new Error(`${CODER_FLOW}: no harness is filled; fill the harness kit's \`harnesses\` slot.`);
  requireFilled(options.models, ids);
  const resolved = codingModes(options);
  // Which harnesses are plan harnesses, read once off each value (its own level), never its id.
  const planHarnesses = new Set(ids.filter((id) => isPlanHarness(harnesses[id])));
  const settingsSchema = coderSettingsSchema(ids, options.worker?.settings);
  const openedPullRequest = async (ctx: BlockContext, mode: string, number: number): Promise<boolean> => {
    const host = resolved.modes[mode]?.workspace ?? options.workspace;
    const source = await host.source(ctx);
    return source.kind === "repo" && (await host.openedPullRequest?.(source.repo, number)) === true;
  };
  return workerFlow(
    (installation: WorkerInstallation) => {
      const declaration = codingTaskInput({ modes: resolved, harnesses, ...(options.destination === undefined ? {} : { destination: options.destination }), ...(options.project === true ? { project: true } : {}), openedPullRequest });
      const follower = options.onPullRequestRecorded?.(installation);
      const board = async (ctx: Parameters<typeof filingTaskBoard>[0]) => {
        const filed = await filingTaskBoard(ctx);
        return filed === undefined
          ? undefined
          : {
              tasks: filed.tasks,
              // The mode a task's run is keyed by is the one its first claim froze, so a talk finds it
              // whatever the app's default says now; a task that froze none is read as the claim reads it.
              runOf: async (task: Task) => {
                const own = runModeOfTask(task.input, resolved, isCheckedCodingTask(task));
                const frozen = await frozenFor(ctx, filed.tasks.collectionId, filed.tasks.session, (id) => filed.tasks.get(id), task, own);
                const spec = frozen !== undefined && Object.hasOwn(resolved.modes, frozen.settings.mode) ? resolved.modes[frozen.settings.mode]!.spec : undefined;
                const mode = spec !== undefined ? spec.name : own;
                // Keyed as the manager keys it: a follow-up by its root.
                return mode === undefined ? undefined : { issue: runIssueSegment(task, (id) => filed.tasks.get(id)), mode };
              },
            };
      };
      /**
       * A manager for one harness and one mode; `reviewChanges` makes a run
       * that committed wait for your review.
       */
      const manager = (id: string, harness: Harness, modeName: string, reviewChanges: boolean) => {
        const name = `${CODER_FLOW}-${id}${modeName === KIT_MODE ? "" : `-${modeName}`}${reviewChanges ? "-reviewed" : ""}`;
        const mode = resolved.modes[modeName]!;
        const workspace = mode.workspace ?? options.workspace;
        const built = harnessManager({
          name,
          ledgers: conversationLedgers,
          tenant: undefined,
          mode: harness.readsUnchecked?.length ? tellingUnchecked(mode.spec, harness.readsUnchecked) : mode.spec,
          workspace,
          ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
          ...(options.runTimeoutMs === undefined ? {} : { runTimeoutMs: options.runTimeoutMs }),
          harnessLabel: harness.label ?? harness.id,
          // The harness value's own level, composed with its place's on every turn. A `read-only`
          // one is a plan harness, whose turns the manager checks for writes.
          ...(harness.access === undefined ? {} : { harnessAccess: harness.access }),
          ...(options.branchPrefix === undefined ? {} : { branchPrefix: options.branchPrefix }),
          harness: harness.agent,
          reviewChanges,
          // The task's own `issue`, which the filing check validated; a stored row's plain field that isn't
          // a tracker issue is a filer's word, and names none.
          trackerIssueOf: (input: unknown) => {
            const issue = (input as { issue?: unknown } | null | undefined)?.issue;
            return isTrackerIssue(issue) ? issue : undefined;
          },
          pullRequestOf: (input: unknown) => (input as CodingTaskInput | null | undefined)?.pullRequest,
          awaitPullRequests: options.pullRequests !== false,
          ...(follower === undefined ? {} : { onPullRequestRecorded: follower }),
          ...(options.replies === undefined ? {} : { replies: options.replies }),
          ...(options.approveTools === true ? { approveTools: true } : {}),
          // A mode may work in its task's project when the kit doesn't, or not when it does.
          ...((mode.project ?? options.project) === true ? { uses: [projectWorkspaceMixin(runProjectLookup)] } : {}),
        });
        // The claim gate shares a task's child session between tasks, so a harness that authors
        // session state beneath `onTaskReceived` would corrupt another task's: refused here, at start, naming the entry.
        assertDispatchEntrySupported({ name: CODER_FLOW, target: "onTaskReceived", block: built });
        return built;
      };
      const modeNames = Object.keys(resolved.modes);
      const workspaceOf = (record: RunRecordState) => resolved.modes[record.frozenMode ?? resolved.defaultMode]?.workspace ?? options.workspace;
      /**
       * One harness's managers, by the mode each task runs. With one mode, its
       * manager is used as it is.
       */
      const byMode = (id: string, harness: Harness, reviewChanges: boolean) => {
        const managers = Object.fromEntries(modeNames.map((modeName) => [modeName, manager(id, harness, modeName, reviewChanges)]));
        if (modeNames.length === 1) return managers[modeNames[0]!]!;
        return router({
          name: `${CODER_FLOW}-${id}-by-mode${reviewChanges ? "-reviewed" : ""}`,
          inputSchema: taskWorkerInputSchema.passthrough(),
          routes: Object.values(managers),
          execute: (task) => managers[modeOfTask(task.input, resolved)]!,
        });
      };
      const built = Object.fromEntries(
        Object.entries(harnesses).map(([id, harness]) => [
          id,
          {
            manager: byMode(id, harness, false),
            reviewed: byMode(id, harness, true),
            door: harnessSessionDoor({ name: `${CODER_FLOW}-${id}`, harness: harness.agent, taskBoard: board, workspaceOf, onSteered: startOwedSteerTurn }),
            talk: harnessTalkTurn({ name: `${CODER_FLOW}-${id}-message`, harness: harness.agent, taskBoard: board, workspaceOf }),
          },
        ]),
      );
      type Built = (typeof built)[string];

      type Worker = Awaited<ReturnType<WorkerInstallation["resolveWorker"]>>;
      type Ctx = BlockContext;
      /**
       * The run settings a task runs with when its run record froze none: its worker's harness
       * (`harnessOfWorker`), and the model is the task's own, then the app's for its `complexity` or its `default`, then that harness's
       * `defaultModel` (`null` when it declares none). A run on a plan harness is a plan run. The review mode is the
       * worker's, with the kit's `review` a floor: a worker can turn it on, never off, so a worker
       * anyone can hire never settles a change no user saw.
       */
      const resolveSettings = (input: Record<string, unknown>, worker: Worker): FrozenRunSettings => {
        const harness = harnessOfWorker(worker.config, ids);
        if (harness === undefined) {
          throw new Error(namesNoHarness(ids));
        }
        return {
          harness,
          model: (input.model as FrozenRunSettings["model"] | undefined) ?? chosenModel(options.models?.[harness], input.complexity) ?? harnesses[harness]?.defaultModel ?? null,
          plan: planHarnesses.has(harness),
          review: options.review === true || worker.config.review === true,
          mode: modeOfTask(input, resolved),
          ...workDestinationOf(input as CodingTaskInput, options.destination),
        };
      };
      /**
       * A first claim's settings with their model checked once against what the harness lists: a
       * model it can't run is refused by name, and the app's default, or else the harness's own, frozen in its place.
       */
      const checkedSettings = async (settings: FrozenRunSettings, signal?: AbortSignal): Promise<FrozenRunSettings> => {
        const harness = harnesses[settings.harness];
        if (harness === undefined) return settings;
        const checked = await checkTaskModel(harness, settings.model, signal, options.models?.[settings.harness]?.default);
        return { ...settings, model: checked.model, modelRefused: checked.refused };
      };
      const frozenFor = (
        ctx: Ctx,
        collectionId: string,
        session: string | undefined,
        lookup: (id: string) => Task | undefined,
        task: FrozenForTask,
        ownMode: string | undefined,
      ) => frozenRunSettingsFor(ctx, resolved, { collectionId, session, lookup }, task, ownMode);
      /** The built harness a run settings' harness names, and its manager by their review mode. */
      const builtFor = (settings: FrozenRunSettings) => {
        const found = built[settings.harness];
        // A harness removed from the app fails its claimed tasks by name.
        if (found === undefined) throw new Error(`harness_removed: this task runs on harness "${settings.harness}", which this app no longer has. Nothing ran.`);
        return { ...found, id: settings.harness, manager: settings.review ? found.reviewed : found.manager };
      };
      /**
       * The run settings a line or a message in this session reaches: those its task's run froze.
       * A finished task that froze none ran before this change, so its session may be another
       * harness's: talk to it is refused by name. Any other session's are its worker's.
       */
      const sessionSettings = async (ctx: Ctx, talks: boolean): Promise<FrozenRunSettings> => {
        const worker = await installation.resolveWorker(ctx, CODER_FLOW);
        const filed = await board(ctx);
        const task = filed === undefined ? undefined : await sessionTask(filed.tasks, ctx.session.identity.id);
        if (filed !== undefined && task !== undefined) {
          const own = runModeOfTask(task.input, resolved, isCheckedCodingTask(task));
          const frozen = await frozenFor(ctx, filed.tasks.collectionId, filed.tasks.session, (id) => filed.tasks.get(id), task, own);
          if (frozen !== undefined) return frozen.settings;
          if (talks && isTerminalStatus(task.status)) throw new SessionDoorRefused("before-run-settings");
        }
        return resolveSettings({}, worker);
      };
      /**
       * Route a turn to the harness its run settings name: a task's work and steer by the settings
       * the read step resolved (which checked the mode), a line or a message by its session's.
       * A run that starts work asks whether its harness can run here.
       */
      const byHarness = (name: string, inputSchema: z.ZodTypeAny, pick: (b: Built) => BlockDefinition<any, any>, ready: boolean) =>
        router({
          name,
          inputSchema,
          routes: [...new Set(Object.values(built).flatMap((b) => [pick(b), pick({ ...b, manager: b.reviewed })]))],
          resources: { ...installation.resources, [RUNS]: runRecordCollection },
          execute: async (input, ctx) => {
            const given = input as { input?: unknown; runSettings?: FrozenRunSettings };
            const settings = given.runSettings ?? (await sessionSettings(ctx, !ready));
            const chosen = builtFor(settings);
            if (ready) {
              const missing = await refusal(chosen.id);
              if (missing !== undefined) throw new Error(missing);
            }
            return pick(chosen);
          },
        });
      /**
       * The task as a work or steer turn runs it. Its input as stored, trusted as far as the row's
       * stamp says (`trustedCodingInput`), the row read from the board the claim names, never from
       * the input the route was handed. Before its first run it is held to today's rules whatever
       * declaration stamped it (`startProblem`), and one stamped under an earlier declaration to
       * today's yes (`unaskedYes`). Then its run settings: those its run record froze, or, on
       * its first claim, resolved now and handed to the manager, which freezes them. A follow-up takes
       * its chain's, with the model it names in place of theirs.
       * The mode the settings name is the one the run takes. The claim then re-checks it.
       */
      const trusted = (name: string, block: BlockDefinition<any, any>) =>
        sequencer({ name, inputSchema: taskWorkerInputSchema.passthrough() }).step(
          async (task: { taskId: string; input?: unknown; claim?: { collectionId: string; session?: string; incarnationId?: string } }, ctx: Ctx) => {
            const claim = task.claim;
            const ledger = claim === undefined ? undefined : await conversationLedgers(claim.collectionId, ctx, claim.session, task.taskId);
            const stored = ledger?.get(task.taskId);
            // A follow-up's root may have finished: a durable board reads it by id.
            if (stored?.followUpOf !== undefined) await ledger?.load?.([stored.followUpOf]);
            const checked = stored !== undefined && isCheckedCodingTask(stored);
            const refused = { id: task.taskId, ...(stored?.followUpOf === undefined ? {} : { followUpOf: stored.followUpOf }) };
            const raw = (task.input ?? {}) as Record<string, unknown>;
            const incarnationId = stored?.incarnationId ?? claim?.incarnationId;
            const { input, frozen } =
              claim === undefined
                ? { input: trustedCodingInput(raw, checked, refused), frozen: undefined }
                : await claimedCodingTask(
                    ctx,
                    resolved,
                    { collectionId: claim.collectionId, session: claim.session, lookup: (id) => ledger?.get(id) },
                    { ...refused, ...(incarnationId === undefined ? {} : { incarnationId }) },
                    raw,
                    checked,
                  );
            const worker = await installation.resolveWorker(ctx, CODER_FLOW);
            // Before its first run, whatever declaration stamped it, the task is held to today's rules. A task
            // that froze its run settings is past them: a rule changed since must not end work already going.
            if (claim !== undefined && frozen === undefined) {
              const problem = startProblem(input, options.destination);
              if (problem !== undefined) throw endsForGood(refused, problem);
              // An earlier declaration's filing may have asked no yes where today's asks one.
              if (stored !== undefined && !stampMatches(stored, CODER_FLOW, declaration)) {
                const context = { ctx, assignee: worker.id, worker: { id: worker.id, config: worker.config }, flow: CODER_FLOW };
                const asked = await unaskedYes(declaration, input, context, stored);
                if (asked !== undefined) {
                  throw endsForGood(refused, {
                    code: "approval_needed",
                    text: `this task was filed before it had to wait for your yes, and it needs one now: ${asked} File it again to be asked, or file it to work in the default place.`,
                  });
                }
              }
            }
            const model = input.model as FrozenRunSettings["model"] | undefined;
            const runSettings =
              frozen === undefined
                ? await checkedSettings(resolveSettings(input, worker), ctx.signal)
                : frozen.own || model === undefined
                  ? frozen.settings
                  : await checkedSettings({ ...frozen.settings, model }, ctx.signal);
            const runs = { ...input, mode: runSettings.mode };
            // The claim re-checks what the filing did: the app's modes or a mode's `requires` may have changed,
            // which every later attempt would find the same.
            const problem = modeProblem(runs, resolved);
            if (problem !== undefined) throw endsForGood(refused, problem);
            return { ...task, input: runs, runSettings };
          },
          block,
        ) as BlockDefinition<any, any>;
      const anyDoor = Object.values(built)[0]!.door;
      // The app's documents meet the installation's by the flow-build rule: a shared accessor must be the same resource.
      const flowResources = mergeDeclaredResources(options.worker?.resources, { ...installation.resources, ...workerMessagesResources });
      const appActions = options.worker?.actions?.(installation) ?? {};
      const taken = Object.keys(appActions).filter((name) => name === "respond" || name === "harness");
      if (taken.length > 0) {
        throw new Error(`${CODER_FLOW}: the app's \`worker.actions\` declares ${taken.map((name) => `"${name}"`).join(", ")}, which the flow already serves.`);
      }

      return requireWorkerSettings(defineFlow({
        kind: CODER_FLOW,
        description: "The coding worker flow: a worker that codes runs each task here, in a coding harness.",
        cardinality: "collection",
        // Optional only so the shared copy, which carries no worker's settings, can be built.
        configSchema: settingsSchema,
        session: installation.session(),
        // A run's plan and pull requests, and what it changed, a file's patch at a time. Both read in its own session.
        views: { [RECORDED_WORK_VIEW]: recordedWorkView(), [RUN_CHANGES_VIEW]: harnessRunChangesView({ name: CODER_FLOW, taskBoard: board }) },
        resources: flowResources,
        actions: {
          ...appActions,
          respond: { ...anyDoor, block: byHarness(`${CODER_FLOW}-door`, anyDoor.inputSchema, (b) => b.door.block, false) },
          harness: {
            inputSchema: z.object({}),
            block: handler({
              name: `${CODER_FLOW}-harness`,
              inputSchema: z.object({}),
              outputSchema: z.object({ harness: z.string() }),
              resources: { ...installation.resources, [RUNS]: runRecordCollection },
              execute: async (_input, ctx) => ({ harness: (await sessionSettings(ctx, false)).harness }),
            }),
          },
        },
        internal: {
          actions: {
            [DROP_SCREENSHOTS]: dropScreenshotsEntry,
            ...(options.removeWorktrees === undefined ? {} : { [REMOVE_WORKTREES]: removeWorktreesEntry(options.workspace, options.removeWorktrees.afterMs) }),
            onMessageReceived: messageReceivedEntry({
              installation,
              flowKind: CODER_FLOW,
              hears: "task-sessions",
              // The talk turn takes a finished task only, so what arrives while the task is open steers it.
              steersOpenTask: true,
              // Its own pull request's subscription hears only trusted reviewers, and the checks.
              hearsOutside: true,
              // The close of a pull request the session follows, heard through its subscription (the
              // routines' poll, or the webhook), is read once from GitHub and its state and title written to the
              // record, so one merged or closed after its task ended stops reading open. A task waiting on it
              // reads it itself.
              onClosed: {
                resources: { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
                // Every entry names its host and repository, so `gh` needs no checkout of it.
                run: async (ctx, closes) =>
                  closes.event === PULL_REQUEST_EVENT
                    ? readClosedPullRequest(ctx, closes.key, {
                        cwd: process.cwd(),
                        timeoutMs: NETWORK_CALL_TIMEOUT_MS,
                        ...(closes.outcome === undefined ? {} : { outcome: closes.outcome }),
                      })
                    : undefined,
              },
              turn: sequencer({ name: `${CODER_FLOW}-message-turn`, inputSchema: messageReceivedSchema }).step(
                (received: MessageReceived) => ({ message: `Message from ${received.from}, another worker: ${received.text}` }),
                byHarness(`${CODER_FLOW}-message`, z.object({ message: z.string() }), (b) => b.talk, false),
              ),
            }),
            // The turn a steer or a delivered message owes a task it woke from its pull-request wait.
            // The steer hands the row as stored: its input is read as the claim reads it, so it runs in the mode
            // the claim ran it in, never by a field on its raw input.
            onTaskSteered: steerTurnEntry({
              name: `${CODER_FLOW}-steer-turn`,
              block: trusted(`${CODER_FLOW}-steer-read`, byHarness(`${CODER_FLOW}-steer`, taskWorkerInputSchema.passthrough(), (b) => b.manager, true)),
            }),
          },
        },
        task: {
          actions: {
            onTaskReceived: workerTaskEntry({
              name: `${CODER_FLOW}-work`,
              block: trusted(`${CODER_FLOW}-work-read`, byHarness(`${CODER_FLOW}-by-harness`, taskWorkerInputSchema.passthrough(), (b) => b.manager, true)),
              // What a coding task takes: its mode, issue, complexity and model, and,
              // with `project`, a project to work in, refused at filing when it has none.
              inputSchema: declaration,
            }),
          },
        },
      }), options.worker?.settings, ids);
    },
    // Each coding worker's `harness:` rides on its roster entry, so a screen can name it. A `lock` that
    // named only the harness said what `harness:` now does on its own, so a stored one is dropped; one
    // that held a model or a mode is refused by name.
    { roles: ["contributor"], showSettings: ["harness"], retiredSettings: [{ name: "lock", drops: locksOnlyHarness }] },
  );
}
