/**
 * The drawn half of the Coordination log: one column per lane, an arrow per
 * event, and a bar where a worker was running. Decoration for a sighted
 * reader: every fact here is also in the line's words, so it is hidden from
 * assistive technology.
 */
import type { CoordinationEvent, EventStatus } from "../../lib/coordination";
import { isHandover, type DrawnLane, type Span } from "../../lib/coordination-layout";
import { cn } from "../../lib/utils";

/** The lanes as drawn, and what every line needs to place itself on them. */
export type LaneGrid = {
  lanes: readonly DrawnLane[];
  /** One lane's width, in pixels. */
  width: number;
  spans: readonly (readonly Span[])[];
};

const LINE_HEIGHT = 46;
const BAND_HEIGHT = 54;

const center = (grid: LaneGrid, at: number): number => at * grid.width + grid.width / 2;
const laneAt = (grid: LaneGrid, lane: string): number => grid.lanes.findIndex(({ members }) => members.includes(lane));

function Canvas({ grid, height, children }: { grid: LaneGrid; height: number; children: React.ReactNode }) {
  return (
    <svg
      aria-hidden
      className="hidden h-auto shrink-0 self-stretch font-fs-mono text-[10.5px] font-medium @min-[560px]:block"
      style={{ width: grid.lanes.length * grid.width }}
      viewBox={`0 0 ${grid.lanes.length * grid.width} ${height}`}
      preserveAspectRatio="none"
    >
      {children}
    </svg>
  );
}

/** Each lane's line, and a bar where it was working between two times. */
function Lifelines({ grid, from, to, height }: { grid: LaneGrid; from: number; to: number; height: number }) {
  return grid.lanes.map((lane, at) => {
    const x = center(grid, at);
    const spans = grid.spans[at] ?? [];
    const before = spans.some((span) => span.from < from && span.to >= from);
    const after = spans.filter((span) => span.from <= to && span.to > to);
    const inside = to > from && spans.some((span) => span.from >= from && span.to <= to);
    const top = before ? 0 : height / 2 - (inside ? 6 : 0);
    const bottom = after.length > 0 ? height : height / 2 + (inside ? 6 : 0);
    return (
      <g key={lane.id}>
        <line className="stroke-fs-ink/20" x1={x} x2={x} y1={0} y2={height} />
        {bottom > top && (
          <rect
            className={after.some((span) => span.to === Infinity) ? "fill-fs-blue/30 stroke-fs-blue" : "fill-fs-ink/15 stroke-fs-ink/30"}
            x={x - 3.5}
            y={top}
            width={7}
            height={bottom - top}
          />
        )}
      </g>
    );
  });
}

/** One event's arrow, solid for work and thin for words. */
export function EventLanes({ grid, event, count }: { grid: LaneGrid; event: CoordinationEvent; count: number }) {
  const y = LINE_HEIGHT / 2;
  const other = laneAt(grid, event.lane);
  const [a, b] = event.inbound ? [center(grid, other), center(grid, 0)] : [center(grid, 0), center(grid, other)];
  const way = b > a ? 1 : -1;
  const work = isHandover(event);
  const bad = event.status === "refused" || event.status === "failed";
  const stroke = bad ? "stroke-fs-red" : "stroke-fs-ink2";
  const start = a + way * 4;
  const refused = event.status === "refused";
  const end = b - way * (refused ? 16 : 5);
  // Between two lanes, never on one: a lane count apart that is even puts the middle on a lane.
  const middle = (a + b) / 2 - (other % 2 === 0 ? (way * grid.width) / 2 : 0);
  return (
    <Canvas grid={grid} height={LINE_HEIGHT}>
      <Lifelines grid={grid} from={event.at} to={event.at} height={LINE_HEIGHT} />
      <line
        className={stroke}
        strokeWidth={work ? 1.4 : 1}
        strokeDasharray={event.status === "waiting" || event.status === "unknown" ? "3 3" : undefined}
        x1={start}
        x2={work && !refused ? end - way * 6 : end}
        y1={y}
        y2={y}
      />
      {refused ? (
        <path className={cn("fill-none", stroke)} strokeWidth={1.3} d={`M${end - 4} ${y - 4}l8 8m0-8l-8 8`} />
      ) : work ? (
        <path className={bad ? "fill-fs-red" : "fill-fs-ink2"} d={`M${end} ${y}l${-way * 9}-4.5v9z`} />
      ) : (
        <path className={cn("fill-none", stroke)} strokeWidth={1.3} d={`M${end - way * 6} ${y - 4}l${way * 6} 4l${-way * 6} 4`} />
      )}
      {count > 1 && (
        <>
          <rect className="fill-fs-card stroke-fs-ink/30" x={middle - 13} y={y - 9} width={26} height={18} />
          <text className="fill-fs-ink" textAnchor="middle" x={middle} y={y + 4}>
            {count}
          </text>
        </>
      )}
    </Canvas>
  );
}

const outline = (statuses: ReadonlySet<EventStatus>): string => {
  if (statuses.has("failed") || statuses.has("refused")) return "stroke-fs-red";
  return statuses.has("running") || statuses.has("waiting") ? "stroke-fs-blue" : "stroke-fs-ink/30";
};

/** A folded band: how much went out to each lane and came back. */
export function BandLanes({
  grid,
  events,
  from,
  to,
  open,
}: {
  grid: LaneGrid;
  events: readonly CoordinationEvent[];
  from: number;
  to: number;
  open: boolean;
}) {
  const y = BAND_HEIGHT / 2;
  const tallies = new Map<number, { out: number; back: number; statuses: Set<EventStatus> }>();
  if (!open) {
    for (const event of events) {
      const at = laneAt(grid, event.lane);
      const tally = tallies.get(at) ?? { out: 0, back: 0, statuses: new Set() };
      if (event.inbound) tally.back += 1;
      else tally.out += 1;
      tally.statuses.add(event.status);
      tallies.set(at, tally);
    }
  }
  return (
    <Canvas grid={grid} height={BAND_HEIGHT}>
      <Lifelines grid={grid} from={from} to={open ? from : to} height={BAND_HEIGHT} />
      {tallies.size > 0 && (
        <line className="stroke-fs-ink2" x1={center(grid, 0) + 4} x2={center(grid, Math.max(...tallies.keys()))} y1={y} y2={y} />
      )}
      {[...tallies].map(([at, tally]) => {
        const words = [tally.out > 0 && `▸${tally.out}`, tally.back > 0 && `◂${tally.back}`].filter(Boolean).join(" ");
        const width = Math.min(grid.width - 6, words.length * 6.6 + 10);
        return (
          <g key={at}>
            <rect className={cn("fill-fs-card", outline(tally.statuses))} x={center(grid, at) - width / 2} y={y - 10} width={width} height={20} />
            <text className="fill-fs-ink" textAnchor="middle" x={center(grid, at)} y={y + 4}>
              {words}
            </text>
          </g>
        );
      })}
    </Canvas>
  );
}

/** The small square that marks a status beside its word. */
export function StatusSquare({ status }: { status: EventStatus }) {
  return (
    <i
      aria-hidden
      className={cn(
        "inline-block size-[7px] shrink-0",
        status === "done" && "bg-fs-green",
        status === "running" && "bg-fs-blue",
        (status === "failed" || status === "refused") && "bg-fs-red",
        (status === "waiting" || status === "unknown") && "border border-dashed border-fs-ink3",
      )}
    />
  );
}
