/**
 * The stored records the Coordination tab reads, each checked by shape.
 *
 * The DevTool takes no dependency on the packages that write them. The
 * dispatch stamp is the engine's (`metadata.dispatch`), the `workforce:*` data
 * items and the message log are the workforce kit's, and all are found by
 * their pinned names. A record in another shape reads as absent: the tab then
 * says less, and never draws a half-read record as a fact.
 */
import { TASK_CHANGE_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";
import type { TaskStreamItem } from "./task-collection-state";

/** The message log's published key pattern. */
export const MESSAGE_LOG_PATTERN = "workforce/messages/*";

/** The entry a delivered message starts, so its run is a message and not a hand-over. */
export const MESSAGE_ENTRY = "onMessageReceived";

type Bag = Record<string, unknown>;

function bag(value: unknown): Bag | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Bag) : null;
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
function time(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Who dispatched a request, read off its stamp. */
export type SenderStamp = {
  block: string;
  sessionId: string;
  /** Absent on a record stored before the stamp carried it. */
  requestId?: string;
  taskId?: string;
};

// BP-031: `source` is the server's; `metadata` alone is caller-controllable, so a
// request that came in over HTTP carrying a stamp-shaped bag has no sender.
/** The sender of a dispatched request, or `null` when it wasn't dispatched. */
export function readSender(request: { source?: string; metadata?: unknown }): SenderStamp | null {
  if (request.source !== "internal" && request.source !== "task") return null;
  const stamp = bag(bag(request.metadata)?.dispatch);
  const from = bag(stamp?.from);
  const sessionId = text(from?.sessionId);
  if (stamp === null || sessionId === undefined) return null;
  return {
    block: text(from?.block) ?? "",
    sessionId,
    ...(text(from?.requestId) === undefined ? {} : { requestId: text(from?.requestId) }),
    ...(text(stamp.taskId) === undefined ? {} : { taskId: text(stamp.taskId) }),
  };
}

/** Whether a timer woke this request. The record names the entry it woke, and not who set the timer. */
export function wokenByTimer(request: { source?: string; metadata?: unknown }): boolean {
  return request.source === "internal" && bag(bag(request.metadata)?.wake) !== null;
}

/** Where a message was addressed: a worker's name, a task or a conversation. */
export type MessageTarget = { worker?: string; taskId?: string; sessionId?: string };

/** One thing a request's own items say it sent, filed or heard. */
export type CoordinationRecord =
  | { type: "filed"; at?: number; taskId: string; title: string; assignee?: string }
  | { type: "task"; at?: number; taskId: string; change: string; status?: string; title?: string; assignee?: string }
  | { type: "result"; at?: number; taskId: string; from?: string; text: string; ending: string }
  | {
      type: "sent";
      at?: number;
      to: MessageTarget;
      text: string;
      messageId?: string;
      inReplyTo?: string;
      wait?: { status: string; reply?: string; error?: string };
      refused?: string;
    }
  | { type: "received"; at?: number; messageId: string; from: string; text: string; inReplyTo?: string };

function target(value: unknown): MessageTarget {
  if (typeof value === "string") return { worker: value };
  const named = bag(value);
  return {
    ...(text(named?.task) === undefined ? {} : { taskId: text(named?.task) }),
    ...(text(named?.session) === undefined ? {} : { sessionId: text(named?.session) }),
  };
}

/** Read one item, or `null` when it says nothing about another session. */
export function readRecord(item: TaskStreamItem): CoordinationRecord | null {
  if (item.type !== "data") return null;
  const { dataType, value: raw, ts } = item as { dataType?: string; value?: unknown; ts?: number };
  const value = bag(raw);
  if (value === null) return null;
  const at = time(ts) === undefined ? {} : { at: ts as number };
  const taskId = text(value.taskId);
  switch (dataType) {
    case "workforce:task":
      if (taskId === undefined) return null;
      return { type: "filed", ...at, taskId, title: text(value.title) ?? taskId, ...optional("assignee", value.assignee) };
    case TASK_CHANGE_DATA_TYPE: {
      const task = bag(value.task);
      if (taskId === undefined || task === null) return null;
      return {
        type: "task",
        ...at,
        taskId,
        change: text(value.kind) ?? "",
        ...optional("status", task.status),
        ...optional("title", task.goal),
        ...optional("assignee", task.assignee),
      };
    }
    case "workforce:result":
      if (taskId === undefined) return null;
      return {
        type: "result",
        ...at,
        taskId,
        text: text(value.text) ?? text(value.title) ?? taskId,
        ending: text(value.ending) ?? "",
        ...optional("from", value.from),
      };
    case "workforce:sent": {
      const wait = bag(value.wait);
      return {
        type: "sent",
        ...at,
        to: target(value.to),
        text: text(value.text) ?? "",
        ...optional("messageId", value.messageId),
        ...optional("inReplyTo", value.inReplyTo),
        ...optional("refused", value.refused),
        ...(wait === null
          ? {}
          : { wait: { status: text(wait.status) ?? "", ...optional("reply", wait.reply), ...optional("error", wait.error) } }),
      };
    }
    case "workforce:received": {
      const messageId = text(value.id);
      const from = text(value.from);
      if (messageId === undefined || from === undefined) return null;
      return { type: "received", ...at, messageId, from, text: text(value.text) ?? "", ...optional("inReplyTo", value.inReplyTo) };
    }
    default:
      return null;
  }
}

function optional<K extends string>(key: K, value: unknown): { [P in K]?: string } {
  const read = text(value);
  return (read === undefined ? {} : { [key]: read }) as { [P in K]?: string };
}

/** One entry of the message log, as far as the tab uses it. */
export type MessageLogEntry = {
  id: string;
  from: string;
  to: string;
  text: string;
  fromSession: string;
  toSession: string;
  fromFlow?: string;
  toFlow?: string;
  status: string;
  at: number;
  reason?: string;
  inReplyTo?: string;
  answeredBy?: string;
  /** A closing answer kept on the message board and delivered to no session. */
  boardOnly: boolean;
  /** The request that took it, then the one it landed in. */
  takenBy?: string;
  deliveredAs?: string;
};

/** Read one log entry, or `null` when it isn't one. */
export function readMessageLogEntry(raw: unknown): MessageLogEntry | null {
  const value = bag(raw);
  const id = text(value?.id);
  const from = text(value?.from);
  const to = text(value?.to);
  const fromSession = text(value?.fromSession);
  const toSession = text(value?.toSession);
  const at = time(value?.at);
  if (value === null || !id || !from || !to || !fromSession || !toSession || at === undefined) return null;
  return {
    id,
    from,
    to,
    fromSession,
    toSession,
    at,
    text: text(value.text) ?? "",
    status: text(value.status) ?? "",
    boardOnly: value.boardOnly === true,
    ...optional("fromFlow", value.fromFlow),
    ...optional("toFlow", value.toFlow),
    ...optional("reason", value.reason),
    ...optional("inReplyTo", value.inReplyTo),
    ...optional("answeredBy", value.answeredBy),
    ...optional("takenBy", value.takenBy),
    ...optional("deliveredAs", value.deliveredAs),
  };
}
