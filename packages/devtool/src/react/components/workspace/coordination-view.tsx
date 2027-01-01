// FIX-3474.
/**
 * The Coordination tab: how this session worked with others.
 *
 * Every request is a band, with a lane for each worker the session dealt with.
 * Open a band to read that request step by step: what it handed over, what it
 * said and was told, what came back and what is still out. The whole session
 * and one request are the same picture, folded or open.
 *
 * This session's own requests come from the panel, which already holds them.
 * The sessions it started and the message log are read here, while the tab is
 * open (`use-coordination`). The joins are `lib/coordination`; how it stays
 * short on a busy session is `lib/coordination-layout`.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useCoordination } from "../../hooks/use-coordination";
import { buildCoordination, SELF_LANE, type Coordination, type CoordinationEvent } from "../../lib/coordination";
import {
  collapseBands,
  drawnLanes,
  groupEvents,
  laneSpans,
  matchesFilter,
  totals,
  isHandover,
  type CoordinationFilter,
  type DrawnBand,
} from "../../lib/coordination-layout";
import { clock, duration, phrase, statusWord } from "../../lib/coordination-words";
import { cn } from "../../lib/utils";
import { BandLanes, EventLanes, StatusSquare, type LaneGrid } from "./coordination-lanes";
import { EventDetail, WorkerDetail, WorkerTotals, type OpenSession } from "./coordination-side";
import type { RequestGroup } from "./stream-view";

const FILTERS: { value: CoordinationFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "handovers", label: "Hand-overs" },
  { value: "messages", label: "Messages" },
  { value: "problems", label: "Problems and still out" },
];

const NOTE = "px-[18px] py-4 font-fs-mono text-[11.5px] text-fs-ink4";

type Props = {
  sessionId: string | null;
  requestGroups: readonly RequestGroup[];
  /** The panel's own list of started sessions. Read again here when it changes, so the panel's Refresh reaches this tab. */
  dispatchRuns: unknown;
  onOpenSession: OpenSession;
};

export function CoordinationView({ sessionId, ...props }: Props) {
  if (sessionId === null) return <p className={NOTE}>Pick a session to see how it worked with others.</p>;
  return <SessionCoordination sessionId={sessionId} {...props} />;
}

function SessionCoordination({ sessionId, requestGroups, dispatchRuns, onOpenSession }: Props & { sessionId: string }) {
  const moved = requestGroups.map((group) => `${group.requestId}:${group.status}`).join("|");
  const { reads, isLoading, progress, refresh } = useCoordination(sessionId, { requests: moved, runs: dispatchRuns });

  const coordination = useMemo(() => {
    if (reads === null) return null;
    return buildCoordination({
      sessionId,
      requests: requestGroups.map((group) => ({
        id: group.requestId,
        action: group.action,
        status: group.status,
        startedAt: group.startedAt,
        ...(group.duration === undefined ? {} : { endedAt: group.startedAt + group.duration }),
        ...(group.source === undefined ? {} : { source: group.source }),
        metadata: group.metadata,
        items: group.items,
      })),
      children: reads.children,
      childrenComplete: reads.childrenComplete,
      messages: reads.messages,
    });
  }, [reads, requestGroups, sessionId]);

  if (reads === null || coordination === null) {
    return (
      <p className={NOTE} role="status">
        {progress === null || progress.of === 0
          ? "Reading the sessions this one worked with…"
          : `Reading the sessions this one started, ${progress.read} of ${progress.of}…`}
      </p>
    );
  }
  const problems = [...reads.problems];
  const sentBlind = coordination.bands.some((band) => band.events.some((event) => event.kind !== "handover" && event.status === "unknown"));
  if (reads.messages === null && reads.problems.length === 0 && sentBlind) {
    problems.push("This session's flow doesn't let a browser read its message log, so whether a message arrived isn't known.");
  }
  return (
    <CoordinationLog
      coordination={coordination}
      problems={problems}
      readAt={reads.readAt}
      isLoading={isLoading}
      onRefresh={() => void refresh()}
      onOpenSession={onOpenSession}
    />
  );
}

type Picked = { eventId: string } | { lane: string } | null;

/** The log and its side column, over a coordination already read. */
export function CoordinationLog({
  coordination,
  problems,
  readAt,
  isLoading,
  onRefresh,
  onOpenSession,
}: {
  coordination: Coordination;
  problems: readonly string[];
  readAt: number;
  isLoading: boolean;
  onRefresh: () => void;
  onOpenSession: OpenSession;
}) {
  const [filter, setFilter] = useState<CoordinationFilter>("all");
  const [picked, setPicked] = useState<Picked>(null);
  const [allLanes, setAllLanes] = useState(false);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  // Bands the reader opened or closed. The rest follow `firstOpen`.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());

  const bands = useMemo(() => collapseBands(coordination.bands), [coordination]);
  // The newest band with something in it starts open, and stays the one that did when newer ones arrive.
  const [firstOpen, setFirstOpen] = useState<string | null>(null);
  const newest = bands.filter((band) => band.first.request !== null && band.events.length > 0).at(-1)?.key ?? null;
  if (firstOpen === null && newest !== null) setFirstOpen(newest);

  const { ref: logRef, width } = useWidth();
  const grid = useMemo<LaneGrid>(() => {
    const lanes = drawnLanes(coordination, allLanes);
    const laneWidth = Math.max(allLanes ? 46 : 54, Math.min(92, Math.floor((width * 0.52) / lanes.length)));
    return { lanes, width: laneWidth, spans: laneSpans(coordination, lanes) };
  }, [coordination, allLanes, width]);

  const lane = picked !== null && "lane" in picked ? picked.lane : null;
  const events = useMemo(() => coordination.bands.flatMap((band) => band.events), [coordination]);
  const visible = bands.filter(
    (band) =>
      (filter === "all" || band.events.some((event) => matchesFilter(event, filter))) &&
      (lane === null || band.events.some((event) => event.lane === lane)),
  );
  const isOpen = (band: DrawnBand): boolean =>
    band.events.length > 0 && (toggled.get(band.key) ?? (filter !== "all" || lane !== null || band.key === firstOpen));

  const showAll = () => {
    setFilter("all");
    setPicked(null);
  };
  const go = useCallback(
    (requestId: string) => {
      const band = bands.find((candidate) => candidate.bands.some(({ number }) => number === coordination.numberOf.get(requestId)));
      if (band === undefined) return;
      setFilter("all");
      setPicked(null);
      setToggled((held) => new Map(held).set(band.key, true));
      setGoTo(band.key);
    },
    [bands, coordination],
  );
  const [goTo, setGoTo] = useState<string | null>(null);
  // The band may not be on screen until the filter is off, so the jump happens after that render.
  useEffect(() => {
    if (goTo === null) return;
    const button = logRef.current?.querySelector<HTMLElement>(`[data-band="${CSS.escape(goTo)}"] > div > button`);
    button?.scrollIntoView?.({ block: "center" });
    button?.focus({ preventScroll: true });
    setGoTo(null);
  }, [goTo, logRef]);

  const sum = totals(events);
  const handedOver = events.filter((event) => event.kind === "handover").length;
  const said = events.filter((event) => !isHandover(event)).length;
  const sessions = new Set(coordination.lanes.flatMap((candidate) => candidate.sessions)).size;
  const requests = coordination.bands.filter((band) => band.request !== null).length;

  const pickedEvent = picked !== null && "eventId" in picked ? findPicked(bands, picked.eventId, openGroups, filter) : null;
  const pickedLane = lane === null ? undefined : coordination.lanes.find((candidate) => candidate.id === lane);

  return (
    <div className="@container flex h-full min-h-0 flex-col" data-coordination>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-fs-ink/12 px-[18px] py-2.5">
        <p className="min-w-0 flex-[1_1_280px] font-fs-mono text-[11.5px] text-fs-ink2 [&_b]:font-semibold [&_b]:text-fs-ink">
          <b>{requests}</b> request{plural(requests)}, <b>{sessions}</b> session{plural(sessions)}, <b>{handedOver}</b> hand-over{plural(handedOver)},{" "}
          <b>{said}</b> message{plural(said)}. <b>{sum.out}</b> still out, <b className={cn(sum.failed > 0 && "text-fs-red!")}>{sum.failed}</b> failed or refused.
        </p>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className="min-h-[30px] border border-fs-ink/20 px-2.5 font-fs-mono text-[11px] font-medium text-fs-ink3 hover:text-fs-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-blue/40 aria-pressed:border-fs-ink aria-pressed:bg-fs-card aria-pressed:text-fs-ink"
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          title="Read the other sessions again"
          className="inline-flex min-h-[30px] items-center gap-1.5 font-fs-mono text-[11px] text-fs-ink3 hover:text-fs-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-blue/40"
        >
          <RefreshCw className={cn("size-3", isLoading && "animate-spin")} aria-hidden />
          read {clock(readAt)}
        </button>
      </div>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="border-b border-fs-ink/12 bg-fs-inspector px-[18px] py-2 text-[12.5px] text-fs-red">
          {problem}
        </p>
      ))}

      <div className="flex min-h-0 flex-1 flex-col overflow-auto @min-[880px]:flex-row @min-[880px]:overflow-hidden">
        <div ref={logRef} className="min-w-0 flex-1 @min-[880px]:overflow-auto" data-coordination-log>
          <LaneHeads
            grid={grid}
            picked={lane}
            onPick={(at) => {
              const head = grid.lanes[at]!;
              if (head.members[0] !== head.id) setAllLanes(true);
              else setPicked(head.id === SELF_LANE || head.id === lane ? null : { lane: head.id });
            }}
          />
          {visible.map((band) => (
            <Band
              key={band.key}
              band={band}
              open={isOpen(band)}
              filter={filter}
              lane={lane}
              grid={grid}
              numberOf={coordination.numberOf}
              openGroups={openGroups}
              pickedEvent={picked !== null && "eventId" in picked ? picked.eventId : null}
              onToggle={() => setToggled((held) => new Map(held).set(band.key, !isOpen(band)))}
              onGo={go}
              onPick={(event, grouped) => {
                if (grouped) {
                  setOpenGroups((held) => {
                    const next = new Set(held);
                    if (!next.delete(event.id)) next.add(event.id);
                    return next;
                  });
                }
                const id = grouped ? groupId(event) : event.id;
                setPicked((held) => (held !== null && "eventId" in held && held.eventId === id && !grouped ? null : { eventId: id }));
              }}
            />
          ))}
          {visible.length === 0 && (
            <p className={NOTE}>
              {bands.length === 0 ? (
                "This session has no requests yet."
              ) : (
                <>
                  Nothing here matches.{" "}
                  <button type="button" className="text-fs-blue underline" onClick={showAll}>
                    Show everything
                  </button>
                </>
              )}
            </p>
          )}
        </div>
        <aside
          aria-label="Coordination detail"
          className={cn(
            "shrink-0 border-t border-fs-ink/45 bg-fs-inspector px-4 py-3.5 text-[12.5px] @min-[880px]:w-[320px] @min-[880px]:overflow-auto @min-[880px]:border-t-0 @min-[880px]:border-l @min-[880px]:border-fs-ink/20",
            // Under the log on a narrow panel, a detail would open out of sight below it.
            picked !== null && "@max-[880px]:sticky @max-[880px]:bottom-0 @max-[880px]:z-20 @max-[880px]:max-h-[50%] @max-[880px]:overflow-auto",
          )}
        >
          {pickedEvent !== null ? (
            <EventDetail {...pickedEvent} coordination={coordination} onGo={go} onOpenSession={onOpenSession} onClose={() => setPicked(null)} />
          ) : pickedLane !== undefined ? (
            <WorkerDetail
              lane={pickedLane}
              events={events.filter((event) => event.lane === pickedLane.id)}
              onOpenSession={onOpenSession}
              onClose={() => setPicked(null)}
            />
          ) : (
            <WorkerTotals
              coordination={coordination}
              onPick={(id) => {
                // A worker folded into the last lane has no lane of its own to light up.
                if (!grid.lanes.some((candidate) => candidate.id === id)) setAllLanes(true);
                setPicked({ lane: id });
              }}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

const plural = (count: number): string => (count === 1 ? "" : "s");
const groupId = (event: CoordinationEvent): string => `group:${event.id}`;

function findPicked(bands: readonly DrawnBand[], id: string, openGroups: ReadonlySet<string>, filter: CoordinationFilter) {
  for (const drawn of bands) {
    for (const line of groupEvents(drawn.events.filter((event) => matchesFilter(event, filter)))) {
      if (line.group !== undefined && groupId(line.event) === id) {
        // Folding the group back up puts the totals back too.
        if (!openGroups.has(line.event.id)) return null;
        return { event: line.event, group: line.group, requestId: drawn.first.request?.id ?? null };
      }
    }
    for (const band of drawn.bands) {
      const event = band.events.find((candidate) => candidate.id === id);
      if (event !== undefined) return { event, requestId: band.request?.id ?? null };
    }
  }
  return null;
}

/** The log's width, which sizes the lanes. */
function useWidth(): { ref: React.RefObject<HTMLDivElement | null>; width: number } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(900);
  // The lanes are drawn to fit the log, and only the browser knows its width.
  useEffect(() => {
    if (ref.current === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function LaneHeads({ grid, picked, onPick }: { grid: LaneGrid; picked: string | null; onPick: (at: number) => void }) {
  return (
    <div className="sticky top-0 z-10 hidden justify-between border-b border-fs-ink/30 bg-fs-surface font-fs-mono @min-[560px]:flex">
      <span className="px-[18px] py-3 text-[10px] font-medium uppercase tracking-[.14em] text-fs-ink3">Request</span>
      <div className="flex shrink-0">
        {grid.lanes.map((lane, at) => (
          <button
            key={lane.id}
            type="button"
            title={lane.members.length > 1 ? lane.members.join(", ") : lane.name}
            aria-pressed={picked === lane.id}
            onClick={() => onPick(at)}
            style={{ width: grid.width }}
            className={cn(
              "flex flex-col justify-end px-0.5 pt-2 pb-1.5 text-center font-semibold leading-tight hover:bg-fs-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fs-blue/40 aria-pressed:shadow-[inset_0_-2px_var(--fs-blue)]",
              grid.width < 72 ? "text-[9.5px]" : "text-[11px]",
            )}
          >
            <span className="line-clamp-2 [overflow-wrap:anywhere]">
              {lane.name.split(/(?<=[./-])/).map((part, index) => (
                <Fragment key={index}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </span>
            <small className="block text-[9.5px] font-normal text-fs-ink4">
              {at === 0 ? "this session" : `${lane.sessions.length || "no"} session${plural(lane.sessions.length)}`}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Band({
  band,
  open,
  filter,
  lane,
  grid,
  numberOf,
  openGroups,
  pickedEvent,
  onToggle,
  onGo,
  onPick,
}: {
  band: DrawnBand;
  open: boolean;
  filter: CoordinationFilter;
  lane: string | null;
  grid: LaneGrid;
  numberOf: ReadonlyMap<string, number>;
  openGroups: ReadonlySet<string>;
  pickedEvent: string | null;
  onToggle: () => void;
  onGo: (requestId: string) => void;
  onPick: (event: CoordinationEvent, grouped: boolean) => void;
}) {
  const { first, bands, events } = band;
  const request = first.request;
  const many = bands.length > 1;
  const lines = groupEvents(events.filter((event) => matchesFilter(event, filter)));
  const from = bands.every((candidate) => candidate.from === first.from) ? first.from : undefined;
  const out = events.filter((event) => !event.inbound).length;
  const ownRuns = bands.reduce((sum, candidate) => sum + candidate.ownRuns, 0);
  const ownRunning = bands.reduce((sum, candidate) => sum + candidate.ownRunning, 0);
  const startedBy = many ? `${bands.length} ${first.cause === "reply" ? "replies" : `${first.cause}${first.cause === "dispatch" ? "es" : "s"}`} from ${first.causeLane}` : first.startedBy;
  return (
    <section data-band={band.key} className={cn("border-b border-fs-ink/20", request === null && "border border-dashed border-fs-ink/45")}>
      <div className={cn("relative flex justify-between hover:bg-fs-ink/5", open && "bg-fs-inspector")}>
        {/* The toggle covers the band; the link inside it is a button of its own, so it sits above. */}
        <button
          type="button"
          aria-expanded={events.length > 0 ? open : undefined}
          aria-label={request === null ? "Not tied to a request" : `Request ${first.number}, ${request.action}`}
          disabled={events.length === 0}
          onClick={onToggle}
          className="absolute inset-0 z-[1] enabled:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fs-blue/40"
        />
        <div className="grid min-h-[54px] min-w-0 flex-1 grid-cols-[16px_minmax(0,1fr)] gap-x-1.5 py-2 pr-2.5 pl-3.5 font-fs-mono text-[11px]">
          <ChevronRight className={cn("mt-0.5 size-3 text-fs-ink3 motion-safe:transition-transform", open && "rotate-90", events.length === 0 && "invisible")} aria-hidden />
          <div className="flex min-w-0 flex-wrap items-center gap-x-2">
            {request === null ? (
              <span className="text-xs font-semibold">Not tied to a request</span>
            ) : (
              <>
                <span className="text-fs-ink4">
                  #{first.number}
                  {many && ` to ${bands.at(-1)!.number}`}
                </span>
                <span className="min-w-0 truncate text-xs font-semibold">{request.action}</span>
                <span className="border border-fs-ink/45 px-1 text-[9.5px] uppercase tracking-[.08em] text-fs-ink3">{request.source ?? "http"}</span>
                <span className={cn("inline-flex items-center gap-1.5 text-fs-ink3", band.status === "failed" && "text-fs-red")}>
                  <StatusSquare status={band.status} />
                  {band.status === "done" ? duration((band.endedAt ?? band.startedAt) - band.startedAt) : request.status.replace("_", " ")}
                </span>
                <span className="text-fs-ink4">{clock(band.startedAt)}</span>
                {events.length > 0 && (
                  <span className="text-fs-ink4 @min-[560px]:hidden">
                    {out} out, {events.length - out} back
                  </span>
                )}
              </>
            )}
          </div>
          <p className="col-start-2 mt-0.5 min-w-0 truncate text-fs-ink3" title={request === null ? undefined : `Started by ${startedBy}`}>
            {request === null ? startedBy : `Started by ${startedBy}`}
            {from !== undefined && numberOf.has(from) && (
              <>
                , from{" "}
                <button type="button" className="relative z-[2] text-fs-blue underline underline-offset-2" onClick={() => onGo(from)}>
                  #{numberOf.get(from)}
                </button>
              </>
            )}
            {events.length === 0 && ". Nothing sent"}
            {ownRuns > 0 && `. ${ownRuns} of its own folded in${ownRunning > 0 ? `, ${ownRunning} running` : ""}`}
          </p>
        </div>
        <BandLanes grid={grid} events={events} from={band.startedAt} to={band.endedAt ?? Number.MAX_SAFE_INTEGER} open={open} />
      </div>
      {open &&
        lines.map(({ event, group }) => {
          const unfolded = group !== undefined && openGroups.has(event.id);
          return (
            <div key={event.id}>
              <EventButton
                event={event}
                group={group}
                expanded={group === undefined ? undefined : unfolded}
                picked={pickedEvent === (group === undefined ? event.id : groupId(event))}
                dimmed={lane !== null && event.lane !== lane}
                grid={grid}
                onPick={() => onPick(event, group !== undefined)}
              />
              {unfolded &&
                group.map((member) => (
                  <EventButton
                    key={member.id}
                    event={member}
                    nested
                    picked={pickedEvent === member.id}
                    dimmed={lane !== null && member.lane !== lane}
                    grid={grid}
                    onPick={() => onPick(member, false)}
                  />
                ))}
            </div>
          );
        })}
    </section>
  );
}

/** One line of an open band. */
function EventButton({
  event,
  group,
  expanded,
  nested = false,
  picked,
  dimmed,
  grid,
  onPick,
}: {
  event: CoordinationEvent;
  group?: readonly CoordinationEvent[];
  expanded?: boolean;
  nested?: boolean;
  picked: boolean;
  dimmed: boolean;
  grid: LaneGrid;
  onPick: () => void;
}) {
  const bad = event.status === "failed" || event.status === "refused";
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-pressed={expanded === undefined ? picked : undefined}
      onClick={onPick}
      data-event={event.kind}
      className={cn(
        "flex min-h-[46px] w-full justify-between border-t border-fs-ink/12 text-left hover:bg-fs-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fs-blue/40",
        picked && "shadow-[inset_0_0_0_1px_var(--fs-blue)]",
        dimmed && "opacity-30",
      )}
    >
      <span
        className={cn(
          "grid min-w-0 flex-1 grid-cols-[58px_minmax(0,1fr)_auto] content-center gap-x-2 py-1.5 pr-2.5",
          nested ? "pl-9" : "pl-3.5",
        )}
      >
        <span className="pt-0.5 font-fs-mono text-[10.5px] tabular-nums text-fs-ink4">{clock(event.at)}</span>
        <span className="truncate text-[12.5px] font-semibold">{phrase(event, group?.length)}</span>
        {group === undefined ? (
          <span className={cn("inline-flex items-center gap-1.5 font-fs-mono text-[11px] text-fs-ink3", bad && "text-fs-red")}>
            <StatusSquare status={event.status} />
            {statusWord(event)}
          </span>
        ) : (
          <span className="inline-flex max-w-[220px] flex-wrap items-center justify-end gap-0.5" title={groupStatus(group)}>
            {group.map((member) => (
              <StatusSquare key={member.id} status={member.status} />
            ))}
            <span className="sr-only">{groupStatus(group)}</span>
          </span>
        )}
        <span className="col-span-2 col-start-2 truncate text-[12.5px] text-fs-ink3">{event.text}</span>
      </span>
      <EventLanes grid={grid} event={event} count={group?.length ?? 1} />
    </button>
  );
}

function groupStatus(group: readonly CoordinationEvent[]): string {
  const running = group.filter((event) => event.status === "running").length;
  return running === 0 ? `${group.length} done` : `${group.length - running} done, ${running} running`;
}
