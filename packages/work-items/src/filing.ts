/**
 * Hired workers' tasks for an item. Each is for one line of the plan, or for anything else the
 * orchestrator named, and goes on the board of the worker's lead, as any task a user files does.
 *
 * The item keeps where each task is, or why it was refused, and never how far it is: the task says
 * that, read fresh. So a line has one task however often it's filed, and a task that's gone reads
 * as lost, never as not filed yet.
 */
import type { DeclaredResources } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { readCommittedTask } from "@flow-state-dev/orchestration/internal";
import { isTerminalStatus } from "@flow-state-dev/orchestration/tasks";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { fileForOwner, conversationLedgerAt, conversationLedgerResources, type ForOwner } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { WORK_ITEM_FLOW } from "./names";
import { committedRecord, itemId, itemSessionId, principalOf, refOfId, savedRecord, workItemRefSchema, writeRecord, workItemResources, type Filing, type WorkItemRecord, type WorkItemRef } from "./record";
import { FILED_ENTRY } from "./wake";

/** How a task and an item belong together: it's `for` the item, `opened` it, or `workedOn` it. */
export const workItemTaskLinkSchema = z.enum(["for", "opened", "workedOn"]);
/** {@link workItemTaskLinkSchema}'s type. */
export type WorkItemTaskLink = z.infer<typeof workItemTaskLinkSchema>;
/**
 * The key of a task's link to an item in its `metadata`. One for each item, so two links never
 * overwrite each other. It points at the item and proves nothing: a model can edit a task's
 * details, so nobody may do more because of one.
 */
export const taskLinkKey = (item: WorkItemRef): string => `${TASK_LINK}${itemId(item)}`;
/** What every {@link taskLinkKey} starts with. */
const TASK_LINK = "workItem:";
/** The item a key of a task's `metadata` links it to; undefined for any other key, and for one that names no item. */
export function linkedItem(key: string): WorkItemRef | undefined {
  const id = key.slice(TASK_LINK.length);
  if (!key.startsWith(TASK_LINK) || !id.includes(":")) return undefined;
  try {
    return workItemRefSchema.safeParse(refOfId(id)).data;
  } catch {
    // The key holds a `%` that encodes nothing.
    return undefined;
  }
}

/** What a block that files, reads, writes to or cancels an item's tasks declares as its `resources`. */
export const itemTaskResources = (installation: WorkerInstallation): DeclaredResources =>
  ({ ...workItemResources, ...installation.resources, ...conversationLedgerResources }) as DeclaredResources;

/** How long a filing may go unanswered. */
const SENT_AGAIN_MS = 5 * 60_000;
/** Whether what was sent may still be answered: by this user, and not long ago. Otherwise the line is as good as never filed. */
const onItsWay = ({ sent, by }: Extract<Filing, { sent: string }>, userId: string): boolean => by === userId && Date.now() - Date.parse(sent) < SENT_AGAIN_MS;

/** A task to file for an item. */
export interface ItemTask {
  /** What it's for: a line of the plan, or a few words of your own. There's one task for a line. */
  readonly line: string;
  /** The hired worker who does it, by id. */
  readonly assignee: string;
  readonly goal: string;
  readonly title?: string;
  readonly context?: string;
  /** A board takes the highest first. 0 when left out. */
  readonly priority?: number;
  /** What the worker's flow takes, such as a coding task's repository. */
  readonly input?: Readonly<Record<string, unknown>>;
}

/** Nobody but the user an item is for files its tasks or says what came of one. A filing that was under way when somebody else took the item over lands nowhere. */
const NOT_THEIRS = "Somebody else has the item now, so nothing was filed.";

/** How one of an item's tasks is. */
export interface ItemTaskStatus {
  readonly line: string;
  /** `refused`: it was never filed, and `why` says so. `lost`: it was filed, and it's gone, or only the user who filed it can read it. `open` with no `task`: it was just sent, and nothing has come of it yet. */
  readonly status: "open" | "done" | "failed" | "cancelled" | "lost" | "refused";
  /** Left out for one that's refused or on its way. */
  readonly task?: string;
  readonly assignee?: string;
  readonly why?: string;
  /** What the worker answered, once it's done. */
  readonly output?: unknown;
}

async function ask(ctx: BlockContext, installation: WorkerInstallation, item: WorkItemRef, assignee: string, line: string, what: ForOwner): Promise<{ refused: string } | undefined> {
  const answer = { flowKind: WORK_ITEM_FLOW, action: FILED_ENTRY, sessionId: await itemSessionId(principalOf(ctx), item) };
  return fileForOwner(ctx, installation, assignee, { owner: { key: taskLinkKey(item), value: "for" satisfies WorkItemTaskLink }, line, do: what, answer });
}

/**
 * File a task for an item, as the user whose orchestrator runs it. A line that has one keeps it, and
 * a refused line isn't filed again until the plan changes or somebody starts the item again.
 *
 * The block declares `resources: itemTaskResources(installation)`.
 *
 * @returns Where the line's task is or why it was refused, or null while the filing is on its way:
 *   the item says what came of it, and its orchestrator runs again then.
 */
export async function fileItemTask(ctx: BlockContext, installation: WorkerInstallation, item: WorkItemRef, { line, ...file }: ItemTask): Promise<Filing | null> {
  const { userId } = principalOf(ctx);
  const record = await committedRecord(ctx, item);
  if (record !== undefined && record.forUser !== userId) return { refused: NOT_THEIRS };
  const known = record?.filed[line];
  if (known !== undefined && !("sent" in known)) return known;
  // The board finds the line's task when it's there, so one that was never answered can be sent again.
  if (known !== undefined && onItsWay(known, userId)) return null;
  await saveFiling(ctx, item, line, { sent: new Date().toISOString(), by: userId });
  const refused = await ask(ctx, installation, item, file.assignee, line, { file: { ...file, ...(file.input === undefined ? {} : { input: { ...file.input } }) } });
  if (refused === undefined) return null;
  await saveFiling(ctx, item, line, refused);
  return refused;
}

/** Keep what came of filing a line. Where a task is stays: a later refusal is about what was done to it, and goes in the note. */
export async function saveFiling(ctx: BlockContext, item: WorkItemRef, line: string, filing: Filing): Promise<void> {
  const { userId } = principalOf(ctx);
  await writeRecord(ctx, item, userId, (record, at) => {
    if (record.forUser !== userId) return { refused: NOT_THEIRS };
    const known = record.filed[line];
    if ("refused" in filing && known !== undefined && "task" in known) return { next: { ...record, note: { text: `The task for "${line}" didn't take that: ${filing.refused}`, at } }, what: `the task for "${line}" refused something: ${filing.refused}` };
    if ("sent" in filing && known !== undefined && !("sent" in known)) return null;
    if (JSON.stringify(known) === JSON.stringify(filing)) return null;
    return { next: { ...record, filed: { ...record.filed, [line]: filing } }, what: "task" in filing ? `filed a task: ${line}` : "sent" in filing ? `sent a task: ${line}` : `a task was refused: ${line}: ${filing.refused}` };
  });
}

/** The task for one line, as it's stored now, or undefined when it's gone. It's in the conversation of whoever filed it, so to anybody else it's gone too. */
async function taskAt(ctx: BlockContext, { task, session, by }: Extract<Filing, { task: string }>) {
  if (by !== principalOf(ctx).userId) return undefined;
  try {
    const board = await conversationLedgerAt(ctx, session);
    // A board that isn't there can't say a task is gone.
    if (board === undefined) throw new Error("This block reads an item's tasks: declare `resources: itemTaskResources(installation)` on it.");
    await board.load?.([task]);
    return readCommittedTask(board, task);
  } catch (error) {
    // A conversation that was deleted took its tasks with it.
    if (error instanceof Error && error.name === "SessionNotFoundError") return undefined;
    throw error;
  }
}

/**
 * Every task filed for an item, and every line that was refused, each as it is now.
 *
 * The block declares `resources: itemTaskResources(installation)`.
 */
export async function itemTasks(ctx: BlockContext, item: WorkItemRef): Promise<ItemTaskStatus[]> {
  const record = await savedRecord(ctx, item);
  const { userId } = principalOf(ctx);
  const filed = Object.entries(record?.filed ?? {}).filter(([, filing]) => !("sent" in filing) || onItsWay(filing, userId));
  return Promise.all(
    filed.map(async ([line, filing]): Promise<ItemTaskStatus> => {
      if ("refused" in filing) return { line, status: "refused", why: filing.refused };
      if ("sent" in filing) return { line, status: "open" };
      const task = await taskAt(ctx, filing);
      if (task === undefined) return { line, status: "lost", task: filing.task };
      return {
        line,
        status: isTerminalStatus(task.status) ? (task.status as "done" | "failed" | "cancelled") : "open",
        task: filing.task,
        ...(task.assignee === undefined ? {} : { assignee: task.assignee }),
        ...(task.error === undefined ? {} : { why: task.error }),
        ...(task.status === "done" && task.output !== undefined ? { output: task.output } : {}),
      };
    }),
  );
}

/** The lines whose task is gone. */
export async function lostLines(ctx: BlockContext, record: WorkItemRecord): Promise<string[]> {
  const lines = await Promise.all(Object.entries(record.filed).map(async ([line, filing]) => ("task" in filing && (await taskAt(ctx, filing)) === undefined ? [line] : [])));
  return lines.flat();
}

/**
 * Write to the worker on one of an item's tasks, or cancel it.
 *
 * The block declares `resources: itemTaskResources(installation)`.
 *
 * @returns Why it can't be asked, or nothing. What the task itself refuses goes in the item's note.
 */
export async function changeItemTask(ctx: BlockContext, installation: WorkerInstallation, item: WorkItemRef, line: string, change: { readonly message: string } | { readonly cancel: true }): Promise<string | undefined> {
  const filing = (await savedRecord(ctx, item))?.filed[line];
  const task = filing === undefined || !("task" in filing) ? undefined : await taskAt(ctx, filing);
  if (task?.assignee === undefined) return `There's no task for "${line}".`;
  return (await ask(ctx, installation, item, task.assignee, line, change))?.refused;
}
