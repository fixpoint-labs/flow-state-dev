/** The Coordination tab's words for an event: its title, its status and its times. */
import type { CoordinationEvent, EventStatus } from "./coordination";

const pad = (n: number): string => String(n).padStart(2, "0");

/** Local time of day, to the second. */
export function clock(at: number): string {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** How long something took, for a person to read. */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${pad(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

/** An event's title, for one or for a group of `count` alike. */
export function phrase(event: CoordinationEvent, count = 1): string {
  const who = event.lane;
  const many = count > 1;
  switch (event.kind) {
    case "handover":
      return many ? `${count} hand-overs to ${who}` : `Handed to ${who}`;
    case "result":
      return many ? `${count} results from ${who}` : `${who} ${event.status === "failed" ? "failed" : "finished"}`;
    case "question":
      if (many) return `${count} questions to ${who}`;
      if (event.status === "waiting") return `Asked ${who}, still waiting`;
      return `Asked ${who}${event.endedAt === undefined ? "" : `, waited ${duration(event.endedAt - event.at)}`}`;
    case "reply":
      if (many) return event.inbound ? `${count} replies from ${who}` : `${count} replies to ${who}`;
      return event.inbound ? `${who} replied` : `Replied to ${who}`;
    case "message":
      if (many) return event.inbound ? `${count} messages from ${who}` : `${count} messages to ${who}`;
      return event.inbound ? `${who} wrote` : `Told ${who}`;
  }
}

const PLAIN: Record<EventStatus, string> = {
  done: "done",
  running: "running",
  failed: "failed",
  refused: "refused",
  waiting: "waiting",
  unknown: "not known",
};

/** An event's status in the words that fit its kind. */
export function statusWord(event: CoordinationEvent): string {
  const { kind, status } = event;
  if (kind === "handover") return status === "waiting" && event.otherRequestId === undefined ? "not started" : PLAIN[status];
  if (kind === "result") return PLAIN[status];
  if (kind === "question") {
    if (status === "done") return "answered";
    return status === "refused" ? "refused" : "no answer";
  }
  if (status === "done") return "arrived";
  if (status === "waiting") return "on its way";
  return status === "unknown" ? "sent" : PLAIN[status];
}

/** Where the tab read each kind of event, for a developer checking it against the records. */
export function readFrom(event: CoordinationEvent): string {
  switch (event.kind) {
    case "handover":
      return event.otherRequestId === undefined
        ? "The task item in the sending request. No run was found for it."
        : "The dispatch stamp on the request it started, joined by task id or by the sending request's id.";
    case "result":
      return "The workforce:result item in this request.";
    case "question":
      return "The workforce:sent item in this request, with its wait.";
    case "reply":
    case "message":
      return "The request's workforce:sent or workforce:received item, joined by message id to the message log.";
  }
}
