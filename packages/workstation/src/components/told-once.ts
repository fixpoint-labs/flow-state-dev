/**
 * What a conversation tells with one line instead of two. A task's own entry
 * says how it ended, and a message's says how it was answered, so the result
 * or the answer isn't drawn again right under it. Once there is something
 * between them you would have read past, the later line stays, to mark when
 * it came; the first one tells it all the same.
 */
import type { DataItem } from "@flow-state-dev/core/items";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { ItemLine } from "@flow-state-dev/react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  SENT_MESSAGE_DATA_TYPE,
  TASK_RESULT_DATA_TYPE,
  type FiledTaskValue,
  type ReceivedMessageValue,
  type SentMessageValue,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
import { taskStatus, workerOf } from "../lib/task";
import { moveOf } from "../lib/working-move";
import { drawsLine } from "./lines";

/** A task, a message between workers, or a task's ending: what stands together in one stack. */
const STACKED: readonly string[] = [FILED_TASK_DATA_TYPE, SENT_MESSAGE_DATA_TYPE, RECEIVED_MESSAGE_DATA_TYPE, TASK_RESULT_DATA_TYPE];

/** Whether `line` leaves a stack of tasks in one piece: it is one of them, the calls that only started them, or draws nothing. */
function staysInStack(line: ItemLine): boolean {
  if (line.kind === "data") return STACKED.includes(line.item.dataType);
  if (line.kind === "steps") return line.items.every((item) => item.type !== "tool_output" || moveOf(item.toolCall.name) === "gather");
  return !drawsLine(line);
}

/** A message between this conversation's worker and another one, `by` either of them; no `other` when it went to a session whose worker isn't known here. */
interface Message {
  id: string;
  by: "us" | "them";
  other: string | undefined;
  answers: string | undefined;
  /** Whose words it ends on: the other one's, once a message that waited for its answer has it. */
  last: "us" | "them";
}

/** `line` as a message of an exchange; `undefined` for any other line, and for one that was never sent. One sent to a task went to the worker on it. */
function messageOf(line: ItemLine, tasks: readonly CodingBoardTask[] | undefined): Message | undefined {
  if (line.kind !== "data") return undefined;
  if (line.item.dataType === RECEIVED_MESSAGE_DATA_TYPE) {
    const { id, from, inReplyTo } = line.item.value as Partial<ReceivedMessageValue>;
    return id === undefined || from === undefined ? undefined : { id, by: "them", other: from, answers: inReplyTo, last: "them" };
  }
  if (line.item.dataType !== SENT_MESSAGE_DATA_TYPE) return undefined;
  const { messageId, to, inReplyTo, wait } = line.item.value as Partial<SentMessageValue>;
  if (messageId === undefined || to === undefined) return undefined;
  const task = typeof to === "object" && "task" in to ? tasks?.find((row) => row.id === to.task) : undefined;
  return { id: messageId, by: "us", other: typeof to === "string" ? to : task && workerOf(task), answers: inReplyTo, last: wait?.status === "answered" ? "them" : "us" };
}

/** Messages that answer one another. `here` is the entry that tells the next one, until something comes between. */
interface Exchange {
  other: string | undefined;
  first: string;
  here: string | undefined;
  last: Message["last"];
}

export interface ToldOnce {
  /** The lines the conversation doesn't draw, by line id: an entry above tells them. */
  folded: ReadonlySet<string>;
  /** The messages an entry tells after its own, by the id of its item. */
  later: ReadonlyMap<string, readonly DataItem[]>;
}

/**
 * Read `lines` for what is told once. `divided` says whether a divider is
 * drawn before a line; like a reply or a line of yours, it is something
 * between.
 *
 * A result folds into its task while the task's entry can say it: not for a
 * task the board no longer has, nor for one tried again since, whose entry
 * tells the later attempt.
 *
 * A message folds into the one it answers, or, when it names none, into the
 * last one that went the other way between the same two. What a worker does
 * before it answers is part of answering, so its steps come between only
 * while it is the other one's answer that is awaited.
 */
export function toldOnce(lines: readonly ItemLine[], tasks: readonly CodingBoardTask[] | undefined, divided: (line: ItemLine, index: number) => boolean): ToldOnce {
  // One line for each task at most: its last result's.
  const results = new Map<string, string>();
  let stack = new Set<string>();
  const answers = new Set<string>();
  const later = new Map<string, DataItem[]>();
  const exchanges = new Set<Exchange>();
  const byMessage = new Map<string, Exchange>();
  lines.forEach((line, i) => {
    const parted = divided(line, i);
    const between = parted || !staysInStack(line);
    if (between) {
      stack = new Set();
      for (const exchange of exchanges) if (parted || line.kind !== "steps" || exchange.last === "us") exchange.here = undefined;
    }
    if (line.kind !== "data") return;
    const { dataType, value, ts } = line.item;
    if (dataType === FILED_TASK_DATA_TYPE) stack.add((value as FiledTaskValue).taskId);
    if (dataType === TASK_RESULT_DATA_TYPE) {
      const { taskId } = value as Partial<TaskResultValue>;
      if (taskId === undefined) return;
      results.delete(taskId);
      const task = tasks?.find((row) => row.id === taskId);
      // Open again only if the board wrote it after this ending; a row from before is one the next read brings up to date.
      const triedAgain = task !== undefined && taskStatus(task) === "running" && (task.updatedAt ?? 0) > (ts ?? 0);
      if (stack.has(taskId) && (tasks === undefined || task !== undefined) && !triedAgain) results.set(taskId, line.id);
      return;
    }
    const message = messageOf(line, tasks);
    if (message === undefined) return;
    const answered =
      message.answers === undefined
        ? [...exchanges].filter((exchange) => exchange.here !== undefined && exchange.other !== undefined && exchange.other === message.other && exchange.last !== message.by).at(-1)
        : byMessage.get(message.answers);
    const exchange = answered ?? { other: message.other, first: line.item.id, here: undefined, last: message.last };
    if (answered !== undefined) later.get(exchange.first)!.push(line.item);
    if (exchange.here === undefined) {
      exchange.here = line.item.id;
      later.set(line.item.id, []);
    } else {
      if (exchange.here !== exchange.first) later.get(exchange.here)!.push(line.item);
      answers.add(line.id);
    }
    exchange.last = message.last;
    exchanges.add(exchange);
    byMessage.set(message.id, exchange);
  });
  return { folded: new Set([...results.values(), ...answers]), later };
}
