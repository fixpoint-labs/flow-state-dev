/**
 * How the Coordination tab stays short on a busy session: which events share
 * a line, which bands share a band, and which workers share a lane. Nothing
 * that failed, was refused or is unanswered is ever folded out of sight.
 */
import type { Coordination, CoordinationBand, CoordinationEvent, CoordinationLane, EventStatus } from "./coordination";
import { SELF_LANE, eventStatusOf } from "./coordination";

/** This many alike become one line, and this many bands one band. */
const GROUP_FROM = 4;
const BANDS_FROM = 3;
/** The lanes drawn before the quietest fold into one. */
const MAX_LANES = 6;

/** What the tab shows: everything, or one kind of thing. */
export type CoordinationFilter = "all" | "handovers" | "messages" | "problems";

/** A line of an open band: one event, or a group of alike ones. */
export type EventLine = { event: CoordinationEvent; group?: undefined } | { event: CoordinationEvent; group: CoordinationEvent[] };

export const isHandover = (event: CoordinationEvent): boolean => event.kind === "handover" || event.kind === "result";
/** Failed or refused. */
export const isFailure = (event: CoordinationEvent): boolean => event.status === "failed" || event.status === "refused";
/** Sent from here and with nothing back yet. */
export const isStillOut = (event: CoordinationEvent): boolean =>
  !event.inbound && (event.status === "waiting" || (event.kind === "handover" && event.status === "running"));

export function matchesFilter(event: CoordinationEvent, filter: CoordinationFilter): boolean {
  if (filter === "all") return true;
  if (filter === "handovers") return isHandover(event);
  if (filter === "messages") return !isHandover(event);
  return isFailure(event) || isStillOut(event);
}

/** Put four or more alike events (one kind, one way, one worker) on one line, at the first one's place. */
export function groupEvents(events: readonly CoordinationEvent[]): EventLine[] {
  const alike = new Map<string, CoordinationEvent[]>();
  const keyOf = (event: CoordinationEvent): string | null =>
    event.status === "done" || event.status === "running" ? JSON.stringify([event.kind, event.inbound, event.lane]) : null;
  for (const event of events) {
    const key = keyOf(event);
    if (key !== null) alike.set(key, [...(alike.get(key) ?? []), event]);
  }
  const lines: EventLine[] = [];
  for (const event of events) {
    const key = keyOf(event);
    const group = key === null ? undefined : alike.get(key);
    if (group === undefined || group.length < GROUP_FROM) lines.push({ event });
    else if (group[0] === event) lines.push({ event, group });
  }
  return lines;
}

/** One band as drawn: a request, or a run of alike requests. */
export type DrawnBand = {
  key: string;
  first: CoordinationBand;
  bands: CoordinationBand[];
  events: CoordinationEvent[];
  startedAt: number;
  /** Absent while one still runs. */
  endedAt?: number;
  status: EventStatus;
};

const COLLAPSES: ReadonlySet<CoordinationBand["cause"]> = new Set(["result", "message", "reply", "dispatch"]);

function alikeBands(a: CoordinationBand, b: CoordinationBand): boolean {
  return (
    COLLAPSES.has(a.cause) && a.cause === b.cause && a.causeLane === b.causeLane &&
    a.request?.action === b.request?.action &&
    a.request !== null && b.request !== null &&
    eventStatusOf(a.request.status) === "done" && eventStatusOf(b.request.status) === "done"
  );
}

/** Collapse three or more back-to-back requests of one kind from one worker. */
export function collapseBands(bands: readonly CoordinationBand[]): DrawnBand[] {
  const drawn: DrawnBand[] = [];
  for (let at = 0; at < bands.length; ) {
    let end = at + 1;
    while (end < bands.length && alikeBands(bands[at]!, bands[end]!)) end += 1;
    if (end - at < BANDS_FROM) end = at + 1;
    drawn.push(draw(bands.slice(at, end)));
    at = end;
  }
  return drawn;
}

function draw(bands: CoordinationBand[]): DrawnBand {
  const first = bands[0]!;
  const events = bands.flatMap((band) => band.events);
  if (first.request === null) {
    const startedAt = events[0]?.at ?? 0;
    return { key: "untied", first, bands, events, startedAt, endedAt: startedAt, status: "unknown" };
  }
  const last = bands.at(-1)!.request!;
  const open = last.endedAt === undefined && ["running", "waiting"].includes(eventStatusOf(last.status));
  return {
    key: first.request.id,
    first,
    bands,
    events,
    startedAt: first.request.startedAt,
    ...(open ? {} : { endedAt: Math.max(first.request.startedAt, last.endedAt ?? last.startedAt) }),
    status: eventStatusOf(last.status),
  };
}

/** A column of the log: one lane, or the quietest ones together. */
export type DrawnLane = CoordinationLane & { members: string[] };

/** The lanes to draw. Past six, the busiest keep theirs and the rest share the last. */
export function drawnLanes(coordination: Coordination, showAll: boolean): DrawnLane[] {
  const lanes = coordination.lanes.map((lane) => ({ ...lane, members: [lane.id] }));
  if (showAll || lanes.length <= MAX_LANES) return lanes;
  const count = new Map<string, number>();
  for (const band of coordination.bands) {
    for (const event of band.events) count.set(event.lane, (count.get(event.lane) ?? 0) + 1);
  }
  const busiest = new Set(
    lanes
      .filter((lane) => lane.id !== SELF_LANE)
      .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0))
      .slice(0, MAX_LANES - 2)
      .map((lane) => lane.id),
  );
  const kept = lanes.filter((lane) => lane.id === SELF_LANE || busiest.has(lane.id));
  const rest = lanes.filter((lane) => !kept.includes(lane));
  return [
    ...kept,
    { id: "more", name: `${rest.length} more`, sessions: rest.flatMap((lane) => lane.sessions), members: rest.map((lane) => lane.id) },
  ];
}

/** A stretch of time; no end while it still runs. */
export type Span = { from: number; to: number };

/** When each lane was working: this session's requests, and each hand-over's run. */
export function laneSpans(coordination: Coordination, lanes: readonly DrawnLane[]): Span[][] {
  return lanes.map((lane) => {
    const spans: Span[] = [];
    for (const band of coordination.bands) {
      if (lane.id === SELF_LANE && band.request !== null) {
        const open = eventStatusOf(band.request.status) === "running";
        spans.push({ from: band.request.startedAt, to: open ? Infinity : (band.request.endedAt ?? band.request.startedAt) });
      }
      for (const event of band.events) {
        if (event.kind !== "handover" || !lane.members.includes(event.lane) || event.otherRequestId === undefined) continue;
        spans.push({ from: event.at, to: event.status === "running" && event.endedAt === undefined ? Infinity : (event.endedAt ?? event.at) });
      }
    }
    return spans;
  });
}

/** Totals for the header line and the table beside the log. */
export function totals(events: readonly CoordinationEvent[]): { sent: number; back: number; out: number; failed: number } {
  return {
    sent: events.filter((event) => !event.inbound).length,
    back: events.filter((event) => event.inbound).length,
    out: events.filter(isStillOut).length,
    // A failed task is one failure, however it was drawn: its result coming back is not a second.
    failed: events.filter((event) => isFailure(event) && event.kind !== "result").length,
  };
}
