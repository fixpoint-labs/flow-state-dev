/** The slider over the month: how much work was open, what was decided, what failed, and the handle. */
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Failure, type History, keyTarget, openCounts, type Said, type Stop, startOfDay } from "./rules";
import { clock, longDate, shortDate, weekday } from "./words";

const TALL = 152;
const LINE = 80;
const FLOOR = 128;
const HILL = 34;
const EDGE = 12;
const DAY = 86_400_000;
const MINUTE = 60_000;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720];
/** How near an end of the track a tick's words may sit before they hang over it. */
const NEAR = 34;

export interface Tied {
  readonly failure: Failure;
  readonly said: Said;
}

export function Track({
  history,
  decided,
  ties,
  followed,
  stops,
  from,
  now,
  at,
  about,
  hint,
  dragging,
  onDragging,
  onMove,
}: {
  history: History;
  decided: readonly Said[];
  ties: readonly Tied[];
  /** The failure being followed back: its arc is drawn as the handle passes. */
  followed: Tied | undefined;
  stops: readonly Stop[];
  from: number;
  now: number;
  at: number;
  /** What the slider's value means, for a screen reader. */
  about: string;
  /** Say that the handle can be dragged. */
  hint: boolean;
  dragging: boolean;
  onDragging: (on: boolean) => void;
  /** Move the handle. `null`: now. */
  onMove: (at: number | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const clip = useId();
  const [wide, setWide] = useState(680);
  useEffect(() => {
    const node = box.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry!.contentRect.width > 0 && setWide(entry!.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const x = useCallback((time: number) => EDGE + ((time - from) / Math.max(1, now - from)) * (wide - 2 * EDGE), [from, now, wide]);

  // Steps, not slopes: a task was open or it wasn't.
  const hill = useMemo(() => {
    const counts = openCounts(history, from, now);
    const top = counts.reduce((most, { n }) => Math.max(most, n), 3);
    const y = (count: number) => FLOOR - (count / top) * HILL;
    return `M${x(from)},${FLOOR}${counts.map(({ at: time, n }) => `H${x(time).toFixed(1)}V${y(n).toFixed(1)}`).join("")}H${x(now).toFixed(1)}V${FLOOR}Z`;
  }, [history, from, now, x]);
  const ticks = useMemo(() => ticksOf(from, now, wide), [from, now, wide]);
  const inRange = <T extends { readonly at: number }>(all: readonly T[]) => all.filter((one) => one.at >= from);

  // Dragging. The page's sheet would close on a press that ends outside it, so the pointer is captured.
  const dragged = useRef<number | null>(null);
  const marks = useMemo(() => [...decided, ...history.failures], [decided, history.failures]);
  const under = (event: PointerEvent) => {
    const left = event.clientX - box.current!.getBoundingClientRect().left;
    if (left >= wide - EDGE - 3) return null;
    const near = marks.reduce<number | undefined>((best, { at: time }) => (Math.abs(x(time) - left) < 6 && (best === undefined || Math.abs(x(time) - left) < Math.abs(x(best) - left)) ? time : best), undefined);
    return near ?? Math.max(from, from + ((left - EDGE) / (wide - 2 * EDGE)) * (now - from));
  };
  const end = useCallback(() => {
    dragged.current = null;
    onDragging(false);
  }, [onDragging]);
  useEffect(() => {
    if (!dragging) return;
    // Esc puts the handle back, and must not reach the sheet, which would close.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || dragged.current === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onMove(dragged.current >= now ? null : dragged.current);
      end();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, now, onMove, end]);

  const onKeyDown = (event: KeyboardEvent) => {
    const to = keyTarget(event.key, at, from, now, stops);
    if (to === undefined) return;
    event.preventDefault();
    onMove(to);
  };

  const here = x(at);
  return (
    <div
      ref={box}
      className="tm-track"
      role="slider"
      tabIndex={0}
      aria-label="Day"
      aria-valuemin={from}
      aria-valuemax={now}
      aria-valuenow={Math.round(at)}
      aria-valuetext={`${weekday(at)} ${longDate(at)}, ${clock(at)}. ${about}`}
      data-dragging={dragging || undefined}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragged.current = at;
        onDragging(true);
        onMove(under(event));
      }}
      onPointerMove={(event) => dragged.current !== null && onMove(under(event))}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <svg width={wide} height={TALL} viewBox={`0 0 ${wide} ${TALL}`} aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <rect x={here} y={0} width={Math.max(0, wide - here)} height={TALL} />
          </clipPath>
        </defs>
        {ticks.map(({ at: time, words }) => (
          <g key={time}>
            <line className="tm-tick" x1={x(time)} x2={x(time)} y1={FLOOR} y2={FLOOR + 5} />
            {words === undefined ? null : (
              <text className="tm-tick-words" data-end={x(time) < NEAR ? "left" : x(time) > wide - NEAR ? "right" : undefined} x={x(time) < NEAR ? Math.max(4, x(time) - 8) : Math.min(wide, x(time) + (x(time) > wide - NEAR ? 8 : 0))} y={FLOOR + 19}>
                {words}
              </text>
            )}
          </g>
        ))}
        <path className="tm-hill" d={hill} />
        <line className="tm-floor" x1={EDGE} x2={wide - EDGE} y1={FLOOR} y2={FLOOR} />
        {ties.filter((one) => one.said.at >= from).map(({ failure, said }) => (
          <path key={failure.key} className="tm-arc" d={arc(x(said.at), x(failure.at))} />
        ))}
        {inRange(decided).map((one) => (
          <Diamond key={one.key} x={x(one.at)} />
        ))}
        {inRange(history.failures).map((one) => (
          <Cross key={one.key} x={x(one.at)} />
        ))}
        <rect className="tm-veil" x={here} y={0} width={Math.max(0, wide - here)} height={FLOOR + 1} />
        {followed === undefined ? null : (
          <>
            <g clipPath={`url(#${clip})`}>
              <path className="tm-arc" data-followed d={arc(x(Math.max(from, followed.said.at)), x(followed.failure.at))} />
            </g>
            {followed.failure.at < from ? null : <Cross x={x(followed.failure.at)} />}
          </>
        )}
        <line className="tm-hand" x1={here} x2={here} y1={4} y2={FLOOR} />
        {followed === undefined || followed.said.at < from ? null : <Diamond x={x(followed.said.at)} followed />}
        {hint ? (
          <text className="tm-hint" x={here - 14} y={18} aria-hidden="true">
            ← Drag back to any day
          </text>
        ) : null}
        <circle className="tm-grip" cx={here} cy={FLOOR} r={12} />
        <path className="tm-grip-lines" d={`M${here - 2.5},${FLOOR - 3.5}v7M${here + 2.5},${FLOOR - 3.5}v7`} />
      </svg>
    </div>
  );
}

function Diamond({ x, followed = false }: { x: number; followed?: boolean }) {
  const half = followed ? 7 : 4.5;
  return <rect className="tm-decided" data-followed={followed || undefined} x={x - half} y={LINE - half} width={half * 2} height={half * 2} rx={1.5} transform={`rotate(45 ${x} ${LINE})`} />;
}

function Cross({ x }: { x: number }) {
  return (
    <g className="tm-failed">
      <circle cx={x} cy={LINE} r={7.5} />
      <path d={`M${x - 2.8},${LINE - 2.8}l5.6,5.6m0,-5.6l-5.6,5.6`} />
    </g>
  );
}

/** From what was said, up and over to what failed. */
function arc(a: number, b: number): string {
  const high = Math.min(LINE - 14, 22 + Math.abs(b - a) / 3.5);
  return `M${a},${LINE - 8}C${a},${LINE - 8 - high} ${b},${LINE - 8 - high} ${b},${LINE - 9}`;
}

/** A tick for every day, or for minutes and hours while the history is short, with words where there is space for them. */
function ticksOf(from: number, now: number, wide: number): { at: number; words?: string }[] {
  const space = Math.max(1, Math.floor((wide - 2 * EDGE) / 76));
  const ticks: { at: number; words?: string }[] = [];
  if (now - from <= 2 * DAY) {
    const every = (STEPS.find((minutes) => (now - from) / (minutes * MINUTE) <= space) ?? 720) * MINUTE;
    // Whole steps by the clock on the wall: 9:00, 9:15, 9:30.
    const midnight = startOfDay(from);
    for (let at = midnight + Math.ceil((from - midnight) / every) * every; at <= now; at += every) ticks.push({ at, words: clock(at) });
    return ticks;
  }
  const every = [1, 2, 7, 14].find((step) => (now - from) / DAY / step <= space) ?? 14;
  // By the calendar, not by 24 hours, so a clock change moves nothing.
  for (let day = new Date(from), i = 0; day.getTime() <= now; day.setDate(day.getDate() + 1), i += 1) ticks.push({ at: day.getTime(), ...(i % every === 0 ? { words: shortDate(day.getTime()) } : {}) });
  return ticks;
}
