// FIX-3536.
/**
 * A hired worker's task that server code files for something that outlives
 * the filing, such as a work item: its owner. It goes on the board of the
 * worker's lead, in the user's own conversation with the lead, as a schedule's
 * does, so only a lead gives its worker work.
 *
 * What differs is who hears about it. The owner names each piece of work by a
 * line of its own, and there is one task for a line: filing it again finds
 * the one that's there, finished or not. The lead's conversation tells the
 * owner what came of the filing, since the caller only learns that it was
 * sent. And the task's ending is a line in that conversation that wakes no
 * model there: the owner decides what comes next, and hears the ending through
 * `orchestration.taskSettled`.
 *
 * Writing to such a task and cancelling it go the same way.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { ActionConfig, BlockContext, ConcurrencyKey, InternalEntry } from "@flow-state-dev/core/types";
import { readEveryTask } from "@flow-state-dev/orchestration/internal";
import { z } from "zod";
import { criteriaState, deriveWorkerSessionId } from "../workers/derive-session-id";
import type { RosterWorker, WorkerInstallation } from "../workers/installation";
import { conversationLedgerAt } from "./ledger";

/** The internal entry on a flow that keeps a board: file, write to, or cancel an owner's task. */
export const TASK_FOR_OWNER_ENTRY = "taskForOwner";

/**
 * The metadata key holding the owner's line. It marks the task as an owner's,
 * and an ending of one wakes no turn in the lead's conversation. Beside it is
 * the owner's own key. A model can edit both, so neither proves anything.
 */
const OWNERS_LINE = "ownersLine";

/** Whether a task was filed for an owner that decides what comes next. */
export const isForOwner = (task: { readonly metadata?: Readonly<Record<string, unknown>> }): boolean => typeof task.metadata?.[OWNERS_LINE] === "string";

const requestSchema = z
  .object({
    /** The owner, as one metadata key and its value. */
    owner: z.object({ key: z.string().min(1), value: z.string().min(1) }).strict(),
    line: z.string().min(1),
    do: z.union([
      z
        .object({
          file: z
            .object({
              assignee: z.string().min(1),
              goal: z.string().min(1),
              title: z.string().min(1).optional(),
              context: z.string().optional(),
              priority: z.number().optional(),
              input: z.record(z.unknown()).optional(),
              metadata: z.record(z.unknown()).optional(),
            })
            .strict(),
        })
        .strict(),
      z.object({ message: z.string().min(1) }).strict(),
      z.object({ cancel: z.literal(true) }).strict(),
    ]),
    /** Where the answer goes: an internal entry of the owner's. */
    answer: z.object({ flowKind: z.string(), action: z.string(), sessionId: z.string() }).strict(),
  })
  .strict();

type OwnersRequest = z.infer<typeof requestSchema>;
/** One thing to do with an owner's task. */
export type ForOwner = OwnersRequest["do"];
/** What the owner's entry is sent: where the task is once it's filed, or why something was refused. */
export const ownersAnswerSchema = z.object({ line: z.string(), filed: z.object({ task: z.string(), session: z.string() }).optional(), refused: z.string().optional() }).strict();

const listedAs = (worker: RosterWorker, assignee: string): boolean => worker.delegates !== "all" && worker.delegates.includes(assignee);

/** The worker who gives `assignee` its work: the one whose file names it, else one that may hand work to anybody. */
async function leadOf(ctx: BlockContext, installation: WorkerInstallation, assignee: string): Promise<RosterWorker | undefined> {
  const flows = installation.workerFlows();
  const leads = (await installation.roster(ctx)).filter((worker) => {
    if (worker.id === assignee || worker.problem !== undefined || worker.delegatesExcept?.includes(assignee) === true) return false;
    const entries = (flows[worker.flow]?.flow as { internal?: { actions?: Record<string, unknown> } } | undefined)?.internal?.actions;
    return entries !== undefined && Object.hasOwn(entries, TASK_FOR_OWNER_ENTRY) && (worker.delegates === "all" || listedAs(worker, assignee));
  });
  return leads.find((worker) => listedAs(worker, assignee)) ?? leads[0];
}

/**
 * Do one thing with an owner's task, as the running user. This answers once
 * the lead's conversation was asked to; what came of it goes to `answer`.
 *
 * The block declares `installation.resources`.
 *
 * @param assignee Whose task it is: its lead is found on the user's roster.
 * @returns Why it couldn't be asked, in a sentence, or nothing.
 */
export async function fileForOwner(ctx: BlockContext, installation: WorkerInstallation, assignee: string, request: OwnersRequest): Promise<{ readonly refused: string } | undefined> {
  const worker = await installation.rosterWorker(ctx, assignee);
  if (worker === undefined) return { refused: `There's no worker "${assignee}" on your roster.` };
  const lead = await leadOf(ctx, installation, assignee);
  if (lead === undefined) return { refused: `Nobody on your roster can hand "${assignee}" a task.` };
  const { userId, orgId } = ctx.session.identity;
  if (userId === undefined || orgId === undefined) return { refused: "A task needs a user in an organization." };
  const criteria = { worker: lead.id };
  const sent = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: TASK_FOR_OWNER_ENTRY,
    flowKind: lead.flow,
    session: { id: await deriveWorkerSessionId({ userId, orgId, flow: lead.flow, criteria }), state: criteriaState(criteria) },
    payload: request,
    from: "workforce-task-for-owner",
  });
  return sent.ok ? undefined : { refused: `The task couldn't be handed over: ${sent.refused}: ${sent.detail}` };
}

/** One of an owner's requests at a time in a conversation, so a line never gets two tasks. No other entry holds this key. */
const ownersLine: ConcurrencyKey = (ctx) => (ctx.sessionId === undefined ? undefined : `${ctx.tenantId ?? ""}\u0000owners\u0000${ctx.sessionId}`);

/**
 * The entry, over the board's own filing and editing: the blocks behind its
 * `createTask_tasks` and `updateTask_tasks`, so an owner's task passes every
 * check any other does.
 */
export function taskForOwnerEntry(filing: ActionConfig, editing: ActionConfig): InternalEntry {
  const plannedSchema = z.object({ call: z.enum(["file", "edit", "none"]), input: z.unknown(), task: z.string().optional(), refused: z.string().optional() });
  type Planned = z.infer<typeof plannedSchema>;
  const plan = handler({
    name: "owners-task-plan",
    inputSchema: requestSchema,
    outputSchema: plannedSchema,
    execute: async ({ owner, line, do: what }, ctx): Promise<Planned> => {
      const board = await conversationLedgerAt(ctx);
      if (board === undefined) return { call: "none", input: null, refused: "This conversation keeps no tasks." };
      const mine = (await readEveryTask(board)).filter((task) => task.metadata?.[owner.key] === owner.value && task.metadata[OWNERS_LINE] === line).at(-1);
      if ("file" in what) {
        if (mine !== undefined) return { call: "none", input: null, task: mine.id };
        const { metadata, ...task } = what.file;
        return { call: "file", input: { ...task, metadata: { ...metadata, [owner.key]: owner.value, [OWNERS_LINE]: line } } };
      }
      if (mine === undefined) return { call: "none", input: null, refused: `There's no task for "${line}".` };
      return { call: "edit", task: mine.id, input: { id: mine.id, ...("message" in what ? { message: what.message } : { status: "cancelled" }) } };
    },
  });
  const answeredSchema = plannedSchema.partial().extend({ ok: z.boolean().optional(), taskId: z.string().optional(), error: z.string().optional() }).passthrough();
  const tell = handler({
    name: "owners-task-told",
    inputSchema: answeredSchema,
    outputSchema: z.void(),
    parentInputSchema: requestSchema,
    execute: async (came, ctx) => {
      const { answer, line, do: what } = ctx.parent!.input;
      const refused = came.refused ?? (came.ok === false ? (came.error ?? "The board gave no reason.") : undefined);
      const task = came.taskId ?? came.task;
      const said = refused !== undefined ? { refused } : "file" in what && task !== undefined ? { filed: { task, session: ctx.session.identity.id } } : undefined;
      // A message or a cancel that worked is no news: the task says so itself.
      if (said === undefined) return;
      const sent = await dispatchThroughSeam(ctx, {
        type: "internal",
        action: answer.action,
        flowKind: answer.flowKind,
        session: { id: answer.sessionId },
        payload: { line, ...said },
        from: "workforce-task-for-owner",
      });
      // Thrown, so the request says so. Asking again finds the task and answers again.
      if (!sent.ok) throw new Error(`The owner of "${line}" wasn't told: ${sent.refused}: ${sent.detail}`);
    },
  });
  return {
    inputSchema: requestSchema,
    block: sequencer({ name: "task-for-owner", inputSchema: requestSchema })
      .step(plan)
      .stepIf((planned: Planned) => planned.call === "file", (planned: Planned) => planned.input as never, filing.block as never)
      .stepIf((planned: Planned) => planned.call === "edit", (planned: Planned) => planned.input as never, editing.block as never)
      .step(tell as never),
    concurrency: { policy: "defer", key: ownersLine },
  } as InternalEntry;
}
