// FIX-1802 S1 to S3; FIX-2286.
/**
 * A worker flow's task board: the session's delegation board, its delegates,
 * and everything a worker flow carries for them, over one installation and
 * one worker flow. Internal: `workerFlow` installs it on a flow that declares
 * its entry points (`../workers/worker-flow`), and the built-in `agent` and
 * `coordinator` flows install it on themselves. No app builds one.
 *
 * A worker files when its session's delegate list holds one that takes a task
 * (D1): no flag. What its flow carries for that:
 *
 * - **The model's tools**: `tools`, one mixin for the model block's `uses`,
 *   carrying Orchestration's task tools while the session files and none
 *   otherwise, read before each model call. Compose it once per turn: core
 *   refuses a turn with two tools of one name. Beside it, `askUser`,
 *   `progress`, `steers`, `delegateTools` and `messages` (`tell`).
 * - **The actions**: `actions`, the same tools as public actions named
 *   `<tool>_tasks`, which answer `no_delegation_board` while the session
 *   doesn't file, and the four delegate actions.
 * - **The view**: `views`, the task list as a session view named
 *   `listTasks_tasks`, and the delegates as one.
 * - **The entries**: `entries(...)`, the internal entries the board runs on
 *   (a run of the board), a task's ending arrives on (`onTaskSettled`), and a
 *   worker's message arrives on (`onMessageReceived`).
 */
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { defineMixin } from "@flow-state-dev/core";
import { MAX_QUESTION_PROMPT } from "@flow-state-dev/orchestration/internal";
import { TaskWriteRefusedError, type TaskInit } from "@flow-state-dev/orchestration/tasks";
import { WORKER_TASK_ENTRY } from "../worker-task-entry";
import { z } from "zod";
import { SELF_WAKES_STATE } from "./answer-again";
import { DELEGATE_SERVER_OWNED, delegateStateShape } from "../delegates/delegate-list";
import { defineWorkerDelegates, soleTaskDelegate, type TaskDelegates } from "../delegates/worker-delegates";
import { DELEGATES_VIEW } from "../delegates/delegate-keys";
import type { InferredWork } from "../coordinator/coordinator-keys";
import { INFERRED_FORWARD_METADATA, messageHopStateShape, RECEIVED_FORWARD_STATE, turnForwardOf } from "../messages/hop";
import { workerMessagesResources } from "../messages/message-log";
import { defineTellMixin } from "../messages/message-tool";
import { MESSAGE_RECEIVED_ENTRY } from "../messages/keys";
import { messageDeliveryStateShape, payMessageDebts } from "../messages/delivery";
import { messageReceivedEntry, promptedMessageTurn } from "../messages/message-received-entry";
import {
  LIMITS_OUTSIDE_TEXT,
  limitsOutsideText,
  OUTSIDE_TEXT_NOTE,
  OUTSIDE_TEXT_TOOLS,
  turnFromOutside
} from "../messages/outside-text";
import { recheckRecipient } from "../messages/send-message";
import { fileScheduledTaskEntry } from "../schedules/file-scheduled-task";
import { FILE_SCHEDULED_TASK_ENTRY, FILE_WORKER_SCHEDULED_TASK_ENTRY } from "../schedules/keys";
import {
  ROUTED_FROM_STATE_KEY,
  TASK_TITLE_STATE_KEY,
  WORKER_NAME_STATE_KEY,
  WORK_PROJECT_STATE_KEY
} from "../workers/keys";
import { taskChainLimitOf } from "../workers/chain-limit";
import { markRolePiece, takesTasks } from "../worker-roles";
import type { WorkerInstallation } from "../workers/installation";
import { TASK_FOR_OWNER_ENTRY, taskForOwnerEntry } from "./task-for-owner";
import { defineConversationTaskBoard, type RoutedFiling } from "./board";
import { taskInputSourceOf } from "../task-input/checked-ledger";
import { CHECK_TASK_ENTRY, DISPATCH_ENTRY, STEER_TURN_ENTRY } from "./board-entries";
import { checkTaskEntry } from "./task-admission";
import { TASK_SETTLED_ENTRY } from "./board-entries";
import { defineQuestionWithdrawal } from "./question-withdrawal";
import { userWaits } from "./user-waits";
import { taskProgress } from "./task-progress";
import { steerTurnEntry } from "./steer";
import { taskSteers } from "./task-steers";
import {
  AFTER_REPLY_CONCURRENCY,
  PASS_CONCURRENCY,
  CONVERSATION_BOARD_SERVER_OWNED,
  conversationBoardStateShape,
  taskSettledEntry
} from "./task-settled";

// FIX-1989, FIX-2240.
/**
 * The session state worker messages keep: the session's
 * hop count, and the messages it sent that are still owed. Both server-owned.
 */
export const workerMessageStateShape = { ...messageHopStateShape, ...messageDeliveryStateShape } as const;

/**
 * The board action a screen files a task through: filed ready, the board
 * woken. A scheduled task files through it too.
 */
const SCREEN_FILING_ACTION = "createTask_tasks";
/** The board action a screen changes, messages or cancels a task through. */
const SCREEN_EDITING_ACTION = "updateTask_tasks";

/** {@link workerMessageStateShape}'s fields, for a flow's `session.serverOwned`. */
const WORKER_MESSAGE_SERVER_OWNED: readonly string[] = Object.keys(workerMessageStateShape);

/**
 * The session-state fields this factory's delegate list and board write, and only
 * they: what a flow declares as `session.serverOwned`. `installation.session()`
 * declares the same set, so every worker flow refuses them on a caller's create.
 */
export const SESSION_BOARD_SERVER_OWNED: readonly string[] = [
  ...DELEGATE_SERVER_OWNED,
  ...CONVERSATION_BOARD_SERVER_OWNED,
  ...WORKER_MESSAGE_SERVER_OWNED,
  // The `onTaskReceived` entry writes it when it starts a routed task in a session the routing conversation doesn't own (FIX-2083).
  ROUTED_FROM_STATE_KEY,
  // A woken turn's count of its own steps' wakes (FIX-3302 D2). A seeded count would lift or
  // spend the cap on a worker filing for itself.
  SELF_WAKES_STATE,
  // Not the board's: the work-project action writes it after a membership check (FIX-2161). Here so
  // every flow declaring this list, with a board or without, refuses it on a caller's create.
  WORK_PROJECT_STATE_KEY,
  // Not the board's either: the create check and the hand-over write them as a session is born (FIX-2881).
  WORKER_NAME_STATE_KEY,
  TASK_TITLE_STATE_KEY
];

/** What a worker flow's task board is built from. */
export interface WorkerTaskBoardOptions {
  /** The worker installation the flow's workers, and their delegates, belong to. */
  readonly installation: WorkerInstallation;
  /**
   * The worker flow that carries the board: its workers are loaded on
   * it, and the tasks it hands over send their notices back to it.
   */
  readonly flowKind: string;
  // FIX-2083.
  /**
   * How a flow that routes messages files a routed task from its model's
   * turn: on a turn routing one, a filing whose result goes to the
   * conversation is handed here, which attaches the message.
   */
  readonly routes?: RoutedFiling;
  // FIX-2538 D2.
  /**
   * What the running session may do with work nobody asked for: an inferred
   * forward (an event no other subscription heard). `off` lands it as a line
   * with no turn; `observe` runs the turn, and every task it files waits on
   * the user's yes, and it sends no message; `auto` runs it as any turn. Read
   * at the turn. Unset reads `observe`: a flow that never set it holds.
   */
  readonly inferredWork?: (ctx: BlockContext) => InferredWork;
}

/** The most of a goal a confirm's prompt quotes. */
const CONFIRM_GOAL_CHARS = 600;

/** The confirm an inferred task waits on: its goal, and the event it came from. */
function inferredConfirmPrompt(goal: string, url: string): string {
  const quoted = goal.length <= CONFIRM_GOAL_CHARS ? goal : `${goal.slice(0, CONFIRM_GOAL_CHARS - 1)}…`;
  return `Nobody asked for this: it was inferred from ${url}. Run it? ${quoted}`;
}

/** The block that works a task on `flow`: its `onTaskReceived`'s. */
const taskBlockOf = (flow: unknown): BlockDefinition<any, any> | undefined =>
  (flow as { task?: { actions?: Record<string, { block?: BlockDefinition<any, any> }> } } | undefined)?.task?.actions?.[WORKER_TASK_ENTRY]?.block;

// FIX-2686 D2.
/**
 * The approval a task filed on a turn outside text woke waits on, when nothing
 * limits its worker's tools: the whole task, as its worker would read it,
 * since a stranger may have worded it and the user's yes covers all of it.
 *
 * @throws when it is too long to show whole: the turn files it shorter.
 */
function outsideConfirmPrompt(init: TaskInit, confirm: string | undefined): string {
  const { title, goal, context, input } = init;
  const parts = [
    title,
    goal,
    context === undefined ? undefined : `Context: ${context}`,
    input === undefined ? undefined : `Input: ${JSON.stringify(input)}`
  ].filter((part): part is string => part !== undefined);
  const prompt = `Text from outside your team led to this task. ${confirm ?? "Start it?"}\n\n${parts.join("\n\n")}`;
  if (prompt.length > MAX_QUESTION_PROMPT) {
    throw new TaskWriteRefusedError(
      "too_long_to_confirm",
      `this task waits for the user's yes, on a card that shows all of it, and it is ${prompt.length - MAX_QUESTION_PROMPT} characters too long for one. ` +
        "Say it in fewer words. Nothing was filed."
    );
  }
  return prompt;
}

/** The turns a worker flow's task board wakes: each `{ message }` in. */
export interface WorkerTaskBoardTurns {
  /** A worker's message arrived: the turn it wakes. Absent, the flow hears no message. */
  readonly onMessageReceived?: BlockDefinition<any, any>;
  /**
   * A task this flow filed ended: the turn it wakes, with the ending read as a
   * `getTask` call. Absent, an ending lands as a line, and wakes no turn. The
   * board's own effects (the next attempt's run, a parked filer's resume) run
   * either way.
   */
  readonly onTaskSettled?: BlockDefinition<any, any>;
  /**
   * Whether an ending in the running session wakes `onTaskSettled`: `false`
   * lands it as a line instead. Absent, every ending wakes it. The
   * coordinator's, for a routing that runs no turn of its own.
   */
  readonly endingWakes?: (ctx: BlockContext) => boolean;
  /** The turn a late steer is owed. Absent, the flow takes no late steer. */
  readonly steerTurn?: BlockDefinition<any, any>;
  /**
   * For a flow that routes messages: a conversation-result task's completion,
   * failure or cancel (`RoutedEnding` in), handed to the flow's own handling
   * instead of a line.
   */
  readonly onRouted?: BlockDefinition<any, any>;
}

/**
 * Build one worker flow's task board.
 *
 * @param options The installation, the flow's name and its routing.
 */
export function defineWorkerTaskBoard(options: WorkerTaskBoardOptions) {
  const delegates = defineWorkerDelegates(options);
  /** The running turn's inferred forward's mode, or `undefined` on any other turn (an addressed one's included). */
  const inferredOn = (ctx: BlockContext): InferredWork | undefined =>
    turnForwardOf(ctx)?.as === "inferred" ? (options.inferredWork?.(ctx) ?? "observe") : undefined;
  const board = defineConversationTaskBoard({
    delegates: delegates.taskDelegates,
    // Read per call: a builder's flow is named once it is built.
    get flowKind() {
      return options.flowKind;
    },
    // A worker's step filed `session: "new"` runs through its own `onTaskReceived` entry (FIX-2082 D2).
    takesOwnTasks: () => takesTasks(options.installation.workerFlows()[options.flowKind]),
    chainLimit: () => taskChainLimitOf(options.installation),
    // What each delegate's flow takes, read off its `onTaskReceived` entry per call (FIX-2894), its project requirement included (FIX-2333).
    taskInputOf: (flow) => taskInputSourceOf(options.installation)?.declarationOf(flow),
    workerOf: async (ctx, id) => taskInputSourceOf(options.installation)?.workerOf(ctx, id),
    // The app's session fields go down every hand-over with the filing project.
    sessionFields: options.installation.sessionFields,
    // The messages the session sent that haven't landed (FIX-2240): the pass sends them again.
    messages: {
      resources: { ...options.installation.resources, ...workerMessagesResources },
      payDebts: (ctx) => payMessageDebts(ctx, (inner, row) => recheckRecipient(inner, options.installation, row))
    },
    ...(options.routes === undefined ? {} : { routes: options.routes }),
    // On an inferred turn in `observe`, every filing waits on the user's yes.
    holdsFiling: (ctx, init) => {
      const forward = turnForwardOf(ctx);
      if (forward === undefined || inferredOn(ctx) !== "observe") return undefined;
      const prompt = inferredConfirmPrompt(init.goal, forward.url);
      // The marker names the confirm by its prompt, so a retry can tell whether the user said yes.
      return { prompt, metadata: { [INFERRED_FORWARD_METADATA]: { ...forward, confirm: prompt } } };
    },
    // On a turn outside text woke, whatever the inferred mode: a worker whose turn keeps to the short
    // list starts at once, marked; any other, a coding agent's say, waits on the user's yes. A task for
    // no one yet waits too, since who takes it isn't known. A follow-up's worker is its root's.
    confirmsFiling: async (ctx, init, confirm) => {
      if (!turnFromOutside(ctx)) return confirm;
      const worker = init.assignee === undefined ? undefined : await options.installation.rosterWorker(ctx, init.assignee);
      const flow = worker === undefined ? undefined : options.installation.workerFlows()[worker.flow]?.flow;
      return limitsOutsideText(taskBlockOf(flow)) ? confirm : outsideConfirmPrompt(init, confirm);
    }
  });

  // A message would hand inferred work on without the yes the board's filings wait on.
  const messages = defineTellMixin(options.installation, () => options.flowKind, (ctx) =>
    inferredOn(ctx) === "observe"
      ? "inferred_work_waits: nobody asked for this, so what you hand on from this turn waits on the user's yes. File it as a task for a delegate; it starts once they say yes. Nothing was sent."
      : undefined
  );

  // The manager's pieces: a flow that spreads any of them declares `manager` (`../worker-roles`).
  const managerActions = { ...board.actions, ...delegates.actions };
  for (const action of Object.values(managerActions)) markRolePiece(action, "manager");

  // FIX-2686 D1. Over every tool the generator offers, a plugin's included, not only these.
  const limit = (ctx: BlockContext) => (turnFromOutside(ctx) ? { except: OUTSIDE_TEXT_TOOLS } : []);
  // One entry for a worker turn's `uses`: every tool a worker's turn is offered over this board.
  const turnTools = defineMixin({
    name: "workerTurnTools",
    uses: [board.tools, userWaits, defineQuestionWithdrawal(() => options.flowKind), taskProgress, taskSteers, delegates.toolsMixin, messages],
    presets: {
      outsideText: {
        disabledTools: limit,
        context: (_input, ctx) => (turnFromOutside(ctx) ? OUTSIDE_TEXT_NOTE : undefined)
      },
      default: ["outsideText"]
    }
  });
  (turnTools as unknown as Record<symbol, unknown>)[LIMITS_OUTSIDE_TEXT] = limit;

  return {
    /** The session's delegates: the one check, the list a task sees, the four actions and tools. */
    delegates,
    /** The board itself: its resolver, its roster and its run. */
    board,
    /** The model's task tools, granted per call: one entry for the model block's `uses`. */
    tools: board.tools,
    /** Every tool a worker's turn is offered: the task tools, `askUser`, `cancelQuestion` while a question waits, `reportProgress`, the steers, the delegate tools and `tell`. One entry. */
    turnTools,
    // FIX-2131; FIX-3300.
    /**
     * `askUser`, on a task turn or a turn the host can stop for the user: one
     * entry for the model block's `uses`, beside `tools`.
     */
    askUser: userWaits,
    // FIX-2081 D3.
    /**
     * `reportProgress`, on a task turn holding a running row:
     * one entry for the model block's `uses`, beside `tools`.
     */
    progress: taskProgress,
    // FIX-2086.
    /**
     * The steers a running task took, in the worker's context, read
     * before each model call: one entry for the model block's `uses`, beside
     * `tools`.
     */
    steers: taskSteers,
    // FIX-2081.
    /**
     * The delegate tools a model's turn is offered: `listDelegates`
     * always, and `addDelegate`, `removeDelegate` and `setFallback` only on a
     * coordinator set to `editsOwnDelegates`. One entry for `uses`.
     */
    delegateTools: delegates.toolsMixin,
    // FIX-1989.
    /**
     * `tell`, on every turn of a session that runs a
     * worker: one entry for the model block's `uses`, beside `tools`.
     */
    messages,
    // FIX-2076.
    /**
     * Wrap a turn with its answer-again step, under the source it is handed:
     * `{ message }` in, the answer out. A worker's own steps are tasks for
     * `"self"` on its board, offered on a flow that takes tasks.
     */
    planned: board.planned,
    /** Whether the running session files now: one of its delegates takes a task. A task session files its task's pieces. */
    files: board.files as (ctx: BlockContext) => Promise<boolean>,
    /** The session's delegates as a task sees them, read now. */
    taskDelegates: delegates.taskDelegates as (ctx: BlockContext) => Promise<TaskDelegates>,
    // FIX-2083.
    /** File a routed task and start it: the write under a coordinator's one filing step. */
    fileRouted: board.fileRouted,
    /** The task actions (`<tool>_tasks`) and the four delegate actions, for the flow's `actions`. A manager's. */
    actions: managerActions,
    // FIX-2623.
    /**
     * The task list as a session view, `listTasks_tasks`, and the delegates as
     * one, `delegates`, for the flow's `views`.
     */
    views: { ...board.views, [DELEGATES_VIEW]: delegates.view },
    /** The ledger, the chain records and the message log, for the flow's `resources`. */
    resources: { ...board.resources, ...workerMessagesResources },
    /** The session state the delegates, the board and worker messages keep, for `installation.session(...)`. */
    sessionStateShape: { ...delegateStateShape, ...conversationBoardStateShape, ...workerMessageStateShape },
    /** The session-state fields only this factory writes, for the flow's `session.serverOwned`. */
    serverOwned: SESSION_BOARD_SERVER_OWNED,
    // FIX-2086; FIX-1989; FIX-2085; FIX-2083.
    /**
     * The internal entries the board needs on its flow: a run of the board
     * (`dispatch`); the ending of a task the session filed (`onTaskSettled`),
     * the two a manager is checked for; a check of the session's waiting task
     * (`CHECK_TASK_ENTRY`); the turn a late steer is owed (`STEER_TURN_ENTRY`);
     * a worker's message (`onMessageReceived`), which always wakes its turn;
     * a scheduled task's filing (`fileScheduledTask`, or
     * `fileWorkerScheduledTask` for a routine a worker made), through the
     * board's own `createTask_tasks`; and the tasks server code files for
     * something that outlives the filing (`taskForOwner`).
     *
     * @param turns The turns the entries wake ({@link WorkerTaskBoardTurns}).
     */
    entries(turns: WorkerTaskBoardTurns) {
      const fileScheduled = (byWorker: boolean) =>
        fileScheduledTaskEntry(board.actions[SCREEN_FILING_ACTION]!, async (ctx) => soleTaskDelegate(await delegates.taskDelegates(ctx)), byWorker);
      return {
        // One pass at a time per session (FIX-2078): a second waits its turn,
        // and runs once the first ends.
        [DISPATCH_ENTRY]: markRolePiece(
          { inputSchema: z.object({}).strict(), block: board.runBoard, concurrency: PASS_CONCURRENCY },
          "manager"
        ),
        [TASK_SETTLED_ENTRY]: markRolePiece(
          taskSettledEntry({
            ...(turns.onTaskSettled === undefined ? {} : { turn: turns.onTaskSettled }),
            ...(turns.endingWakes === undefined ? {} : { wakes: turns.endingWakes }),
            ...(turns.onRouted === undefined ? {} : { onRouted: turns.onRouted }),
            // A task filed on an inferred turn wakes its filer's turn as that forward's turn did (a No's
            // cancel included), so the work the user declined isn't filed again unheld.
            turnStateOf: (task) => {
              const forward = task.metadata?.[INFERRED_FORWARD_METADATA] as { as?: unknown; url?: unknown } | undefined;
              return forward?.as === "inferred" && typeof forward.url === "string"
                ? { [RECEIVED_FORWARD_STATE]: { as: "inferred", url: forward.url } }
                : undefined;
            }
          }),
          "manager"
        ),
        // A check of the session's waiting task, on the notices' line: what
        // the upgrade's backfill wakes for a row an older host held open.
        [CHECK_TASK_ENTRY]: checkTaskEntry(AFTER_REPLY_CONCURRENCY),
        // The turn a steer no request took is owed (FIX-2086 D2), on the
        // notices' line: the claim gate's check and the steer's write start it.
        ...(turns.steerTurn === undefined ? {} : { [STEER_TURN_ENTRY]: steerTurnEntry({ name: "conversation-steer-turn", turn: turns.steerTurn }) }),
        ...(turns.onMessageReceived === undefined
          ? {}
          : {
              [MESSAGE_RECEIVED_ENTRY]: messageReceivedEntry({
                turn: promptedMessageTurn(turns.onMessageReceived),
                installation: options.installation,
                flowKind: options.flowKind,
                // `off`: an inferred forward lands as a line, and no model runs on it.
                landsOnly: (ctx, message) => message.forward?.as === "inferred" && (options.inferredWork?.(ctx) ?? "observe") === "off"
              })
            }),
        [FILE_SCHEDULED_TASK_ENTRY]: fileScheduled(false),
        [FILE_WORKER_SCHEDULED_TASK_ENTRY]: fileScheduled(true),
        [TASK_FOR_OWNER_ENTRY]: taskForOwnerEntry(board.actions[SCREEN_FILING_ACTION]!, board.actions[SCREEN_EDITING_ACTION]!)
      };
    }
  };
}

/** One worker flow's task board. Internal. */
export type WorkerTaskBoardParts = ReturnType<typeof defineWorkerTaskBoard>;
