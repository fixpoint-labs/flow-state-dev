// FIX-2686.
/**
 * What a turn that outside text wakes may do. A message from someone the user
 * hasn't said they trust is marked on its record by the server; the turn it
 * wakes is marked on its request state, and so is every task it files, every
 * message it sends, and every turn that works on those. A marked turn keeps
 * the tools in {@link OUTSIDE_TEXT_TOOLS} and no others: it can read, file, tell and ask, and
 * the user's own reply, an ordinary turn, has the rest.
 *
 * The mark is only ever read from the server's own records, never from a
 * message's words or a caller's input. A task's mark never clears.
 *
 * A leaf: the board, the message entry and the send read it here.
 */
import { flattenMixins, getBaseMixin, resolveActivePresets } from "@flow-state-dev/core/mixin";
import { OUTSIDE_TURN } from "@flow-state-dev/core/internal";
import type { MixinRef } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { Task, TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { RECEIVED_OUTSIDE_STATE } from "./hop";
import type { WorkerMessageResourceState } from "./log-row";

/**
 * The tools a marked turn keeps, by name: each reads what the app holds or the
 * project's own repository, files or tells to the user's own team, or shows
 * the user something. Everything else is off, a tool added later included, so
 * a name belongs here only when a stranger may call it. Web lookups don't: an
 * address can carry the project's files out.
 */
export const OUTSIDE_TEXT_TOOLS: readonly string[] = [
  "globProjectSource",
  "readProjectSource",
  "grepProjectSource",
  "globSource",
  "readSource",
  "grepSource",
  "discover",
  "listProjects",
  "listRoutines",
  "listDelegates",
  "listTasks",
  "getTask",
  "loadSkill",
  "createTask",
  "tell",
  "askUser",
  "reportProgress"
];

/** What a marked turn's model is told, once: that it has fewer tools, and how the user can have the rest done. */
export const OUTSIDE_TEXT_NOTE =
  "This turn was started by text from someone outside the user's team, so it has fewer tools: it can read, file tasks, tell teammates and ask the user. " +
  "If more is needed, say what was asked for and that the user can reply here to have it done.";

/**
 * The metadata key of the mark on a task: outside text filed it, or wrote on
 * it. Its `confirm` is the approval the task waits on, when its worker isn't
 * held to {@link OUTSIDE_TEXT_TOOLS}. Server-written; a caller's filing or patch never reaches it.
 */
export const OUTSIDE_TEXT_METADATA = "workforceOutsideText";

/** Whether the running turn is marked: outside text woke it, or the task it works on is marked. */
export function turnFromOutside(ctx: Pick<BlockContext, "request">): boolean {
  return ctx.request?.state?.[RECEIVED_OUTSIDE_STATE] === true;
}

/** Whether `task` is marked. */
export function taskFromOutside(task: Pick<Task, "metadata"> | undefined): boolean {
  return task?.metadata?.[OUTSIDE_TEXT_METADATA] != null;
}

/** Leave the mark in the conversation too, so what is kept from it later leaves this turn out (`withoutOutsideTurns`). */
export function noteOutsideTurn(ctx: Pick<BlockContext, "emit">): void {
  ctx.emit.data(OUTSIDE_TURN, {}, { itemVisibility: { client: false, history: false } });
}

/** Mark the running turn when a task it works on is marked. The mark is never taken off a turn. */
export async function markTurnFrom(ctx: Pick<BlockContext, "request" | "emit">, ...tasks: readonly (Pick<Task, "metadata"> | undefined)[]): Promise<void> {
  if (!tasks.some(taskFromOutside)) return;
  noteOutsideTurn(ctx);
  await ctx.request.patchState({ [RECEIVED_OUTSIDE_STATE]: true });
}

/** Mark `task`, before outside words are written on it. One already marked keeps its mark as it is. */
export async function markTask(ledger: TaskCollectionRef, task: Task): Promise<void> {
  if (!taskFromOutside(task)) await ledger.patchMetadata(task.id, { [OUTSIDE_TEXT_METADATA]: {} });
}

/** Whether `message` is marked. A service's delivery that says nothing is: it was sent before deliveries said. */
export function messageFromOutside(message: Pick<WorkerMessageResourceState, "from" | "outside">): boolean {
  return message.outside ?? message.from.startsWith("service:");
}

/**
 * The key a mixin that carries the limit holds its limiting function under, so {@link limitsOutsideText} finds
 * it, and finds it replaced. A registered symbol, so two installed copies of this package read each other's.
 */
export const LIMITS_OUTSIDE_TEXT = Symbol.for("@flow-state-dev/workforce/limits-outside-text");

type WalkedBlock = BlockDefinition<any, any> & {
  readonly config?: {
    readonly tools?: unknown;
    readonly providerTools?: unknown;
    readonly search?: unknown;
    readonly __resolvedMixins?: readonly MixinRef[];
  };
  readonly enforcesAccess?: unknown;
};

/** Whether generator `block` carries the limit, as the mixin declares it: its preset on, and the function in it not replaced (`.with`). */
function carriesLimit(block: WalkedBlock): boolean {
  return flattenMixins([...(block.config?.__resolvedMixins ?? [])]).some((ref) => {
    const limit = (getBaseMixin(ref) as unknown as Record<symbol, unknown>)[LIMITS_OUTSIDE_TEXT];
    return limit !== undefined && resolveActivePresets(ref).some(({ preset }) => preset.disabledTools === limit);
  });
}

const limited = new WeakMap<object, boolean>();

/**
 * Whether `block`, a flow's turn, holds a marked turn to
 * {@link OUTSIDE_TEXT_TOOLS}: a generator in it carries the limit
 * (`workerTurnTools`), and nothing in it that offers a model tools goes
 * without. Read off the blocks it composes, so a coding agent's block, or a
 * turn whose model step brings its own tools only, answers `false`.
 */
export function limitsOutsideText(block: BlockDefinition<any, any> | undefined): boolean {
  if (block === undefined) return false;
  const known = limited.get(block);
  if (known !== undefined) return known;
  let carries = false;
  let open = false;
  const seen = new Set<unknown>();
  const queue: WalkedBlock[] = [block];
  while (queue.length > 0 && !open) {
    const next = queue.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    if (next.kind === "generator") {
      const { tools, providerTools, search } = next.config ?? {};
      if (carriesLimit(next)) {
        carries = true;
        // A tool that stays on may run a model of its own, which the limit on this one doesn't reach.
        queue.push(...((next.staticTools ?? []) as readonly WalkedBlock[]).filter((tool) => OUTSIDE_TEXT_TOOLS.includes(tool.name)));
      } else if (tools !== undefined || providerTools !== undefined || (search !== undefined && search !== false)) open = true;
    }
    // A coding harness's block says how it enforces access: it runs an agent with tools of its own.
    if (next.enforcesAccess !== undefined) open = true;
    queue.push(...((next.childBlocks ?? []) as readonly WalkedBlock[]));
  }
  const result = carries && !open;
  limited.set(block, result);
  return result;
}
