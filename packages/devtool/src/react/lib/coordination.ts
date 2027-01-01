/**
 * What a session's requests handed over, said and heard, joined across the
 * sessions involved. The Coordination tab's model; pure, so every join is
 * testable without a server.
 *
 * ## How a hand-over finds the request that made it
 *
 * In this order, and never by guessing from times:
 *
 * 1. a task's first run belongs to the request that filed the task, matched
 *    by the task id on the run's dispatch stamp;
 * 2. any other run belongs to the request its stamp names as the sender;
 * 3. a run stored before stamps named one, and whose filing isn't in this
 *    session, belongs to the request that claimed its task;
 * 4. what is left goes in one band of its own, "Not tied to a request".
 *
 * Rule 1 comes first because a board hands a task over from a request the
 * session sends itself (its board waking up). That request is folded into the
 * one that caused it, but it can take up tasks several requests filed.
 */
import type { ChildSessionStatus, ChildSessionSummary } from "@flow-state-dev/client";
import { decodeDispatchRunEntry, decodeDispatchRunKey } from "./dispatch-run-links";
import {
  MESSAGE_ENTRY,
  readRecord,
  readSender,
  wokenByTimer,
  type CoordinationRecord,
  type MessageLogEntry,
  type MessageTarget,
  type SenderStamp,
} from "./coordination-records";
import type { TaskStreamItem } from "./task-collection-state";
import { shortSessionId } from "./utils";

/** The lane of the session on screen. Every other lane's id is its name. */
export const SELF_LANE = "";

/** A request as the model reads it: one of this session's, or one of a session it started. */
export type CoordinationRequest = {
  id: string;
  action: string;
  status: string;
  startedAt: number;
  endedAt?: number;
  source?: string;
  metadata?: unknown;
};

/** A session this one started, and its requests, or `null` when they couldn't be read. */
export type ChildRead = { session: ChildSessionSummary; requests: readonly CoordinationRequest[] | null };

export type CoordinationInput = {
  sessionId: string;
  requests: readonly (CoordinationRequest & { items: readonly TaskStreamItem[] })[];
  children: readonly ChildRead[];
  /** Whether every child session and its requests were read. When not, a task with no run found is not called "not started". */
  childrenComplete: boolean;
  /** The user's message log, or `null` when it wasn't read. */
  messages: readonly MessageLogEntry[] | null;
};

/**
 * `waiting` is out with no answer, or not started. `unknown` is a fact the
 * records don't hold: a message sent where the message log can't be read.
 */
export type EventStatus = "done" | "running" | "failed" | "refused" | "waiting" | "unknown";

/** One thing that crossed between this session and another. */
export type CoordinationEvent = {
  id: string;
  kind: "handover" | "message" | "question" | "reply" | "result";
  /** Whether it came to this session rather than from it. */
  inbound: boolean;
  /** The other side's lane. */
  lane: string;
  at: number;
  /** When a hand-over's run ended, or a question's wait did. */
  endedAt?: number;
  status: EventStatus;
  text: string;
  /** Why it failed, was refused, or has no answer. */
  reason?: string;
  /** The other session, and the flow instance that owns it. */
  session?: { id: string; flowId?: string };
  taskId?: string;
  messageId?: string;
  /** The request in this session its result or answer came back in. */
  backIn?: string;
  /** The request in the other session it started or landed in. */
  otherRequestId?: string;
};

/** One request of this session, with what it sent and heard. */
export type CoordinationBand = {
  /** `null` for the band of events no request could be named for. */
  request: CoordinationRequest | null;
  /** Its number in the session, counted over the requests that get a band. */
  number: number;
  startedBy: string;
  /** The lane of the worker that caused it, when one did. */
  causeLane?: string;
  /** What a worker's request brought: collapsing bands compares it. */
  cause: "outside" | "message" | "question" | "reply" | "result" | "failure" | "self" | "timer" | "dispatch" | "untied";
  /** The request in this session it goes back to. */
  from?: string;
  /** The session's notes to itself folded in here, and how many still run. */
  ownRuns: number;
  ownRunning: number;
  events: CoordinationEvent[];
};

/** A lane: this session, or every session of one worker. */
export type CoordinationLane = { id: string; name: string; sessions: string[] };

export type Coordination = {
  bands: CoordinationBand[];
  lanes: CoordinationLane[];
  /** The number of the band a request is in, its own or the one it was folded into. */
  numberOf: ReadonlyMap<string, number>;
};

type Own = CoordinationInput["requests"][number] & { records: CoordinationRecord[]; sender: SenderStamp | null };
type Filing = { requestId: string; title?: string; assignee?: string; at?: number; drawn: boolean };

/** A request's status as an event's. */
export function eventStatusOf(status: string): EventStatus {
  if (status === "completed") return "done";
  if (status === "in_progress" || status === "created") return "running";
  if (status === "suspended") return "waiting";
  return "failed";
}

function childStatus(status: ChildSessionStatus | undefined): EventStatus {
  if (status === undefined) return "waiting";
  if (status === "active") return "running";
  return status === "completed" ? "done" : "failed";
}

/** Join one session's requests, the sessions it started and its messages. */
export function buildCoordination(input: CoordinationInput): Coordination {
  const { sessionId } = input;
  const own: Own[] = [...input.requests]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((request) => ({
      ...request,
      sender: readSender(request),
      records: dedupeSent(request.items.flatMap((item) => readRecord(item) ?? [])),
    }));
  const ownIds = new Set(own.map((request) => request.id));
  const messages = new Map((input.messages ?? []).map((entry) => [entry.id, entry]));

  // A question's line has no message id until its wait ends, so a waiting one is
  // paired with the log's by what it says and to whom, oldest first. Without
  // this it would be drawn twice: once from the item, once from the log.
  const named = new Set(own.flatMap(({ records }) => records.flatMap((record) => (record.type === "sent" ? (record.messageId ?? []) : []))));
  const unnamed = [...messages.values()].filter((entry) => entry.fromSession === sessionId && !named.has(entry.id)).sort((a, b) => a.at - b.at);
  for (const { records } of own) {
    for (const record of records) {
      if (record.type !== "sent" || record.wait === undefined || record.messageId !== undefined) continue;
      const at = unnamed.findIndex(
        (entry) => entry.text === record.text && (entry.to === record.to.worker || entry.toSession === record.to.sessionId),
      );
      if (at !== -1) record.messageId = unnamed.splice(at, 1)[0]!.id;
    }
  }

  // --- What each request filed, claimed, sent and heard, by the id that joins it. ---
  const filed = new Map<string, Filing>();
  const claimed = new Map<string, string>();
  const tasks = new Map<string, { at: number; status?: string; title?: string; assignee?: string }>();
  const results = new Map<string, { requestId: string; ending: string; at?: number }>();
  const sentIn = new Map<string, string>();
  const receivedIn = new Map<string, string>();
  for (const request of own) {
    for (const record of request.records) {
      if (record.type === "filed") {
        filed.set(record.taskId, { ...record, requestId: request.id, drawn: true });
      } else if (record.type === "task") {
        if (record.change === "added" && !filed.has(record.taskId)) {
          filed.set(record.taskId, { ...record, requestId: request.id, drawn: false });
        }
        if (record.change === "claimed" && !claimed.has(record.taskId)) claimed.set(record.taskId, request.id);
        const at = record.at ?? 0;
        if (at >= (tasks.get(record.taskId)?.at ?? 0)) tasks.set(record.taskId, { ...record, at });
      } else if (record.type === "result") {
        results.set(record.taskId, { requestId: request.id, ending: record.ending, ...(record.at === undefined ? {} : { at: record.at }) });
      } else if (record.type === "sent" && record.messageId !== undefined) {
        sentIn.set(record.messageId, request.id);
      } else if (record.type === "received") {
        receivedIn.set(record.messageId, request.id);
      }
    }
  }

  // --- Lanes: who works in which session. ---
  const lanes = new Map<string, CoordinationLane>([[SELF_LANE, { id: SELF_LANE, name: "this session", sessions: [sessionId] }]]);
  const workerOf = new Map<string, string>();
  for (const entry of messages.values()) {
    workerOf.set(entry.fromSession, entry.from);
    if (!entry.boardOnly) workerOf.set(entry.toSession, entry.to);
  }
  const lane = (name: string, session?: string): string => {
    const held = lanes.get(name) ?? { id: name, name, sessions: [] };
    lanes.set(name, held);
    if (session !== undefined && !held.sessions.includes(session)) held.sessions.push(session);
    return name;
  };
  const taskWorker = (taskId: string | undefined): string | undefined =>
    taskId === undefined ? undefined : (filed.get(taskId)?.assignee ?? tasks.get(taskId)?.assignee);

  // --- Every run a dispatch from here started elsewhere. ---
  type Run = { child: ChildSessionSummary; request: CoordinationRequest | null; sender: SenderStamp | null; taskId?: string };
  const messageRuns = new Set([...messages.values()].flatMap((entry) => [entry.takenBy, entry.deliveredAs]));
  const runs: Run[] = [];
  for (const { session: child, requests } of input.children) {
    const key = decodeDispatchRunKey(child.topic);
    const keyTask = key?.policy === "per-task" ? { taskId: key.taskId } : {};
    const started = [...(requests ?? [])].sort((a, b) => a.startedAt - b.startedAt);
    let found = false;
    for (const request of started) {
      const sender = readSender(request);
      if (sender?.sessionId !== sessionId) continue;
      found = true;
      // A message landing in a session this one started is a message, drawn as one.
      if (request.action === MESSAGE_ENTRY || messageRuns.has(request.id)) continue;
      runs.push({ child, request, sender, ...(sender.taskId === undefined ? keyTask : { taskId: sender.taskId }) });
    }
    // The list says the session exists, whether or not its requests could be read or have begun.
    if (!found) runs.push({ child, request: null, sender: null, ...keyTask });
  }
  for (const run of runs) {
    const entry = decodeDispatchRunEntry(run.child.coordinate)?.action ?? run.request?.action;
    const name =
      taskWorker(run.taskId) ??
      workerOf.get(run.child.id) ??
      ([run.child.flowId, entry].filter(Boolean).join(" / ") || shortSessionId(run.child.id));
    workerOf.set(run.child.id, name);
    lane(name, run.child.id);
  }
  const laneOfSession = (id: string): string => lane(workerOf.get(id) ?? shortSessionId(id), id);

  // --- Which requests get a band, and which fold into another. ---
  const foldedInto = new Map<string, string>();
  // Which request started each run, and every one that started a run in each session.
  const runStartedBy = new Map<string, string>();
  const childStartedBy = new Map<string, Set<string>>();
  for (const request of own) {
    const sender = request.sender;
    // The session's own notes to itself. A failed one keeps a band: folding it would hide the failure.
    if (sender?.sessionId === sessionId && sender.requestId !== undefined && ownIds.has(sender.requestId)) {
      if (eventStatusOf(request.status) !== "failed") foldedInto.set(request.id, sender.requestId);
    }
    // An answer the asking request waited for lands in a request of its own that only wakes it.
    const heard = request.records.filter((record) => record.type === "received");
    const answers = heard.length > 0 ? heard : logEntriesLandedIn(messages, request.id);
    const question = answers.length === 1 ? answers[0]!.inReplyTo : undefined;
    const waitedIn = question === undefined ? undefined : sentIn.get(question);
    if (
      waitedIn !== undefined && waitedIn !== request.id && question !== undefined &&
      waitAnswered(own, waitedIn, question) && request.records.every((record) => record.type === "received")
    ) {
      foldedInto.set(request.id, waitedIn);
    }
  }
  const rootOf = (id: string): string => {
    const seen = new Set<string>();
    let at = id;
    while (foldedInto.has(at) && !seen.has(at)) {
      seen.add(at);
      at = foldedInto.get(at)!;
    }
    return at;
  };

  // --- Place each event under a request. ---
  const placed = new Map<string, CoordinationEvent[]>();
  const untied: CoordinationEvent[] = [];
  const place = (requestId: string | undefined, event: CoordinationEvent) => {
    if (requestId === undefined || !ownIds.has(requestId)) {
      untied.push(event);
      return;
    }
    const root = rootOf(requestId);
    const held = placed.get(root);
    if (held === undefined) placed.set(root, [event]);
    else held.push(event);
  };

  const runsOfTask = new Map<string, Run[]>();
  for (const run of runs) {
    if (run.taskId === undefined) continue;
    const held = runsOfTask.get(run.taskId);
    if (held === undefined) runsOfTask.set(run.taskId, [run]);
    else held.push(run);
  }
  for (const held of runsOfTask.values()) held.sort((a, b) => startOf(a) - startOf(b));

  for (const run of runs) {
    const { taskId, child, request } = run;
    const ofTask = taskId === undefined ? [run] : runsOfTask.get(taskId)!;
    const filing = taskId === undefined ? undefined : filed.get(taskId);
    const known = taskId === undefined ? undefined : tasks.get(taskId);
    const isLast = ofTask.at(-1) === run;
    const tiedTo =
      (ofTask[0] === run ? filing?.requestId : undefined) ??
      run.sender?.requestId ??
      filing?.requestId ??
      (taskId === undefined ? undefined : claimed.get(taskId));
    if (tiedTo !== undefined) {
      if (request !== null) runStartedBy.set(request.id, tiedTo);
      childStartedBy.set(child.id, (childStartedBy.get(child.id) ?? new Set()).add(tiedTo));
    }
    const back = isLast && taskId !== undefined ? results.get(taskId) : undefined;
    const backIn = back?.requestId ?? answeredFrom(own, child.id, request?.id);
    // A run that ended normally can have ended its task badly; the task's own ending wins.
    const ending = isLast ? taskEnding(back?.ending, known?.status) : undefined;
    place(tiedTo, {
      id: `run:${request?.id ?? child.id}`,
      kind: "handover",
      inbound: false,
      lane: workerOf.get(child.id)!,
      at: startOf(run),
      ...(request?.endedAt === undefined ? {} : { endedAt: request.endedAt }),
      status: ending ?? (request === null ? childStatus(child.status) : eventStatusOf(request.status)),
      text: filing?.title ?? known?.title ?? request?.action ?? child.topic ?? shortSessionId(child.id),
      session: { id: child.id, ...(child.flowId === undefined ? {} : { flowId: child.flowId }) },
      ...(taskId === undefined ? {} : { taskId }),
      ...(backIn === undefined ? {} : { backIn }),
      ...(request === null ? {} : { otherRequestId: request.id }),
    });
  }

  // A task filed for a worker with no run of its own yet, or one this session ran itself.
  for (const [taskId, filing] of filed) {
    if (!filing.drawn || runsOfTask.has(taskId)) continue;
    const back = results.get(taskId);
    const known = tasks.get(taskId);
    const ending = taskEnding(back?.ending, known?.status);
    const filedBy = own.find((request) => request.id === filing.requestId)!;
    place(filing.requestId, {
      id: `task:${taskId}`,
      kind: "handover",
      inbound: false,
      lane: lane(filing.assignee ?? known?.assignee ?? "unassigned"),
      at: filing.at ?? filedBy.startedAt,
      ...(back?.at === undefined ? {} : { endedAt: back.at }),
      status: ending ?? (known?.status === "running" ? "running" : input.childrenComplete ? "waiting" : "unknown"),
      ...(ending === undefined && known?.status !== "running"
        ? { reason: input.childrenComplete ? "Filed, and no run has started yet." : "Not every session this one started could be read, so its run may be missing here." }
        : {}),
      text: filing.title ?? taskId,
      taskId,
      ...(back === undefined ? {} : { backIn: back.requestId }),
    });
  }

  const drawnMessages = new Set<string>();
  for (const request of own) {
    for (const [index, record] of request.records.entries()) {
      const at = record.at ?? request.startedAt;
      if (record.type === "result") {
        const session = request.sender?.sessionId;
        const elsewhere = session !== undefined && session !== sessionId;
        place(request.id, {
          id: `result:${request.id}:${index}`,
          kind: "result",
          inbound: true,
          lane: lane(record.from ?? taskWorker(record.taskId) ?? "unassigned", elsewhere ? session : undefined),
          at,
          status: record.ending === "completed" ? "done" : "failed",
          text: record.text,
          taskId: record.taskId,
          ...(elsewhere ? { session: sessionRef(input.children, messages, session) } : {}),
        });
      } else if (record.type === "received") {
        if (drawnMessages.has(record.messageId)) continue;
        drawnMessages.add(record.messageId);
        const entry = messages.get(record.messageId);
        const session = entry?.fromSession ?? request.sender?.sessionId;
        place(request.id, {
          id: `message:${record.messageId}`,
          kind: record.inReplyTo === undefined ? "message" : "reply",
          inbound: true,
          lane: lane(record.from, session),
          at,
          status: "done",
          text: record.text,
          messageId: record.messageId,
          ...(session === undefined ? {} : { session: sessionRef(input.children, messages, session) }),
        });
      } else if (record.type === "sent") {
        const entry = record.messageId === undefined ? undefined : messages.get(record.messageId);
        if (record.messageId !== undefined) drawnMessages.add(record.messageId);
        const to = addressee(record.to, entry, { taskWorker, workerOf });
        const session = entry?.boardOnly ? undefined : (entry?.toSession ?? record.to.sessionId);
        const name = lane(to, session);
        const answer = record.wait === undefined ? undefined : answerOf(messages, record.messageId, entry?.answeredBy);
        const answered = record.wait?.status === "answered" || answer !== undefined;
        place(request.id, {
          id: `message:${record.messageId ?? `${request.id}:${index}`}`,
          kind: record.wait !== undefined ? "question" : record.inReplyTo !== undefined ? "reply" : "message",
          inbound: false,
          lane: name,
          // A waited question's line is stamped when its wait ends, so the log's time comes first.
          at: entry?.at ?? at,
          ...sentStatus(record, entry, answered),
          ...(answered && answer !== undefined ? { endedAt: answer.at } : {}),
          text: record.text,
          ...(record.messageId === undefined ? {} : { messageId: record.messageId }),
          ...(session === undefined ? {} : { session: sessionRef(input.children, messages, session) }),
          ...(entry?.deliveredAs === undefined ? {} : { otherRequestId: entry.deliveredAs }),
          ...(answer === undefined || receivedIn.get(answer.id) === undefined ? {} : { backIn: receivedIn.get(answer.id) }),
        });
        // The answer a turn waited for is that call's own result, so it is drawn where it was read.
        if (record.wait?.status === "answered") {
          if (answer !== undefined) drawnMessages.add(answer.id);
          place(request.id, {
            id: `answer:${record.messageId ?? `${request.id}:${index}`}`,
            kind: "reply",
            inbound: true,
            lane: name,
            at: answer?.at ?? at,
            status: "done",
            text: answer?.text ?? record.wait.reply ?? "",
            ...(answer === undefined ? {} : { messageId: answer.id }),
            ...(session === undefined ? {} : { session: sessionRef(input.children, messages, session) }),
          });
        }
      }
    }
  }

  // Messages the log holds for this session that none of its requests drew.
  for (const entry of messages.values()) {
    const inbound = entry.toSession === sessionId && !entry.boardOnly;
    if (drawnMessages.has(entry.id) || (!inbound && entry.fromSession !== sessionId)) continue;
    // A turn's closing answer is written to the log and to no item: it goes with the message it answers.
    const landedIn = inbound ? (entry.deliveredAs ?? entry.takenBy) : entry.inReplyTo === undefined ? undefined : receivedIn.get(entry.inReplyTo);
    const other = inbound ? entry.fromSession : entry.toSession;
    place(landedIn, {
      id: `message:${entry.id}`,
      kind: entry.inReplyTo === undefined ? "message" : "reply",
      inbound,
      lane: lane(inbound ? entry.from : entry.to, entry.boardOnly ? undefined : other),
      at: entry.at,
      ...loggedStatus(entry),
      text: entry.text,
      messageId: entry.id,
      ...(entry.boardOnly ? {} : { session: sessionRef(input.children, messages, other) }),
    });
  }

  // A dispatch back from another session that is neither a message nor a result: a plain `{ from: true }` reply.
  for (const request of own) {
    const from = request.sender?.sessionId;
    if (from === undefined || from === sessionId) continue;
    if (placed.get(rootOf(request.id))?.some((event) => event.inbound)) continue;
    if (request.action === MESSAGE_ENTRY) continue;
    place(request.id, {
      id: `reply:${request.id}`,
      kind: childStartedBy.has(from) ? "reply" : "message",
      inbound: true,
      lane: laneOfSession(from),
      at: request.startedAt,
      status: "done",
      text: request.action,
      session: sessionRef(input.children, messages, from),
    });
  }

  // --- Bands, in the order the requests began. ---
  const numberOf = new Map<string, number>();
  const bands: CoordinationBand[] = [];
  for (const request of own) {
    if (foldedInto.has(request.id)) continue;
    const events = (placed.get(request.id) ?? []).sort(byTime);
    const folded = own.filter((candidate) => candidate.id !== request.id && candidate.sender?.sessionId === sessionId && rootOf(candidate.id) === request.id);
    bands.push({
      request,
      number: bands.length + 1,
      ...causeOf(request, events, { sessionId, laneOfSession, filed, sentIn, runStartedBy, childStartedBy, ownIds }),
      ownRuns: folded.length,
      ownRunning: folded.filter((run) => eventStatusOf(run.status) === "running").length,
      events,
    });
    numberOf.set(request.id, bands.length);
  }
  for (const request of own) {
    const number = numberOf.get(rootOf(request.id));
    if (number !== undefined) numberOf.set(request.id, number);
  }
  if (untied.length > 0) {
    untied.sort(byTime);
    bands.push({
      request: null,
      number: 0,
      startedBy: "Between this session and another; the request isn't recorded",
      cause: "untied",
      ownRuns: 0,
      ownRunning: 0,
      events: untied,
    });
  }

  const self = lanes.get(SELF_LANE)!;
  self.name = workerOf.get(sessionId) ?? self.name;
  // Lanes read left to right in the order the session first dealt with each worker.
  const order = [SELF_LANE, ...bands.flatMap((band) => band.events.map((event) => event.lane))];
  const ordered = [...lanes.values()].filter((held) => order.includes(held.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { bands, lanes: ordered, numberOf };
}

function startOf(run: { child: ChildSessionSummary; request: CoordinationRequest | null }): number {
  return run.request?.startedAt ?? run.child.createdAt;
}

function byTime(a: CoordinationEvent, b: CoordinationEvent): number {
  return a.at - b.at;
}

/** Keep one record per sent message: a question's line is written again when it is answered. */
function dedupeSent(records: CoordinationRecord[]): CoordinationRecord[] {
  const kept: CoordinationRecord[] = [];
  const at = new Map<string, number>();
  for (const record of records) {
    const held = record.type === "sent" && record.messageId !== undefined ? at.get(record.messageId) : undefined;
    if (held !== undefined) {
      // The last line has the outcome; the first has when it was sent.
      kept[held] = { ...record, at: kept[held]!.at };
      continue;
    }
    if (record.type === "sent" && record.messageId !== undefined) at.set(record.messageId, kept.length);
    kept.push(record);
  }
  return kept;
}

/** How a task ended, from its result or the last change seen, or `undefined` while it hasn't. */
function taskEnding(ending: string | undefined, status: string | undefined): EventStatus | undefined {
  if (ending !== undefined) return ending === "completed" ? "done" : "failed";
  if (status === "done") return "done";
  return status === "failed" || status === "cancelled" ? "failed" : undefined;
}

/** The request in this session a child's run sent back to, for a flow that replies with a plain dispatch. */
function answeredFrom(own: readonly Own[], childId: string, childRequestId: string | undefined): string | undefined {
  if (childRequestId === undefined) return undefined;
  return own.find((request) => request.sender?.sessionId === childId && request.sender.requestId === childRequestId)?.id;
}

function logEntriesLandedIn(messages: ReadonlyMap<string, MessageLogEntry>, requestId: string): MessageLogEntry[] {
  return [...messages.values()].filter((entry) => entry.deliveredAs === requestId || entry.takenBy === requestId);
}

function waitAnswered(own: readonly Own[], requestId: string, messageId: string): boolean {
  return own
    .find((request) => request.id === requestId)!
    .records.some((record) => record.type === "sent" && record.messageId === messageId && record.wait?.status === "answered");
}

function answerOf(
  messages: ReadonlyMap<string, MessageLogEntry>,
  messageId: string | undefined,
  answeredBy: string | undefined
): MessageLogEntry | undefined {
  if (answeredBy !== undefined) return messages.get(answeredBy);
  if (messageId === undefined) return undefined;
  return [...messages.values()].find((entry) => entry.inReplyTo === messageId && entry.status !== "refused");
}

function addressee(
  to: MessageTarget,
  entry: MessageLogEntry | undefined,
  known: { taskWorker: (taskId: string | undefined) => string | undefined; workerOf: ReadonlyMap<string, string> }
): string {
  return (
    entry?.to ??
    to.worker ??
    known.taskWorker(to.taskId) ??
    (to.sessionId === undefined ? undefined : (known.workerOf.get(to.sessionId) ?? shortSessionId(to.sessionId))) ??
    to.taskId ??
    "unknown"
  );
}

type StatusAndReason = Pick<CoordinationEvent, "status" | "reason">;

function loggedStatus(entry: MessageLogEntry): StatusAndReason {
  const reason = entry.reason === undefined ? {} : { reason: entry.reason };
  if (entry.status === "delivered" || entry.boardOnly) return { status: "done" };
  if (entry.status === "refused" || entry.status === "undeliverable") return { status: "refused", ...reason };
  return { status: "waiting", ...reason };
}

function sentStatus(
  record: Extract<CoordinationRecord, { type: "sent" }>,
  entry: MessageLogEntry | undefined,
  answered: boolean
): StatusAndReason {
  if (record.refused !== undefined) return { status: "refused", reason: record.refused };
  const logged = entry === undefined ? undefined : loggedStatus(entry);
  if (logged?.status === "refused") return logged;
  if (record.wait !== undefined) {
    if (answered) return { status: "done" };
    if (record.wait.status === "failed") return { status: "failed", ...(record.wait.error === undefined ? {} : { reason: record.wait.error }) };
    return { status: "waiting", ...(record.wait.status === "running" ? { reason: "The wait ended with no answer. One that comes later arrives as a message." } : {}) };
  }
  return logged ?? { status: "unknown" };
}

function sessionRef(children: readonly ChildRead[], messages: ReadonlyMap<string, MessageLogEntry>, id: string): { id: string; flowId?: string } {
  const flowId =
    children.find(({ session }) => session.id === id)?.session.flowId ??
    [...messages.values()].flatMap((entry) => (entry.toSession === id ? entry.toFlow : entry.fromSession === id ? entry.fromFlow : undefined) ?? [])[0];
  return { id, ...(flowId === undefined ? {} : { flowId }) };
}

const OUTSIDE: Record<string, string> = {
  http: "the app",
  webhook: "a webhook",
  scheduled: "a schedule",
  mcp: "an MCP call",
};

/** Who started a request, and which earlier request that goes back to. */
function causeOf(
  request: Own,
  events: readonly CoordinationEvent[],
  known: {
    sessionId: string;
    laneOfSession: (id: string) => string;
    filed: ReadonlyMap<string, Filing>;
    sentIn: ReadonlyMap<string, string>;
    runStartedBy: ReadonlyMap<string, string>;
    childStartedBy: ReadonlyMap<string, ReadonlySet<string>>;
    ownIds: ReadonlySet<string>;
  }
): Pick<CoordinationBand, "startedBy" | "cause" | "causeLane" | "from"> {
  if (wokenByTimer(request)) return { cause: "timer", startedBy: "a timer; who set it isn't recorded" };
  const sender = request.sender;
  if (sender === null) {
    const source = request.source ?? "http";
    return { cause: "outside", startedBy: OUTSIDE[source] ?? source };
  }
  if (sender.sessionId === known.sessionId) {
    const from = sender.requestId !== undefined && known.ownIds.has(sender.requestId) ? { from: sender.requestId } : {};
    return { cause: "self", startedBy: "this session itself", ...from };
  }

  const heard = events.find((event) => event.inbound);
  const lane = heard?.lane ?? known.laneOfSession(sender.sessionId);
  // The run that sent it says which request it goes back to. Without one, the session does only if a single request started it.
  const starters = [...(known.childStartedBy.get(sender.sessionId) ?? [])];
  const child =
    (sender.requestId === undefined ? undefined : known.runStartedBy.get(sender.requestId)) ?? (starters.length === 1 ? starters[0] : undefined);
  const at = (requestId: string | undefined) => (requestId === undefined ? {} : { from: requestId });
  if (heard?.kind === "result") {
    const filing = heard.taskId === undefined ? undefined : known.filed.get(heard.taskId)?.requestId;
    return heard.status === "failed"
      ? { cause: "failure", causeLane: lane, startedBy: `${lane}'s failed task`, ...at(filing ?? child) }
      : { cause: "result", causeLane: lane, startedBy: `${lane}'s result`, ...at(filing ?? child) };
  }
  if (heard?.kind === "reply" || heard?.kind === "message") {
    const answered = request.records.find((record) => record.type === "received")?.inReplyTo;
    const cause = heard.kind;
    return { cause, causeLane: lane, startedBy: `${lane}'s ${cause}`, ...at((answered === undefined ? undefined : known.sentIn.get(answered)) ?? child) };
  }
  return { cause: "dispatch", causeLane: lane, startedBy: `a dispatch from ${lane}`, ...at(child) };
}
