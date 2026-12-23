/** One floor of the office, drawn at an angle: walls, windows, and a desk per teammate. A picture only; the desks' names and buttons lie over it (`stage.tsx`). */
import { memo, type ReactNode } from "react";
import { Bot } from "./bot";
import type { Desk } from "./rules";

const WALL = 1.02;
/** How steeply the floor falls away. Steep enough that a nameplate never covers the face of whoever sits in front. */
const FALL = 0.58;
type Point = readonly [number, number];
/** A place in the office on the page: `x` runs to the lower right, `y` to the lower left, `z` up. One desk has a 1 by 1 square. */
export const place = (x: number, y: number, z = 0): Point => [(x - y) * 100, (x + y) * 100 * FALL - z * 100];
const line = (...points: Point[]) => points.map((point) => point.join(",")).join(" ");

export interface Plan {
  readonly cols: number;
  readonly rows: number;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}
export function planOf(desks: number): Plan {
  const cols = desks <= 4 ? 2 : 3;
  const rows = Math.max(2, Math.ceil(desks / cols));
  return { cols, rows, box: { x: -rows * 100 - 12, y: -WALL * 100 - 12, width: (cols + rows) * 100 + 24, height: (cols + rows) * 100 * FALL + WALL * 100 + 34 } };
}
/** The middle of desk `index`'s square. */
export const spot = (plan: Plan, index: number): Point => [(index % plan.cols) + 0.5, Math.floor(index / plan.cols) + 0.5];

function Box({ x, y, z = 0, w, d, h, kind }: { x: number; y: number; z?: number; w: number; d: number; h: number; kind: string }) {
  const top = z + h;
  return (
    <g className="of-box" data-kind={kind}>
      <polygon points={line(place(x, y + d, z), place(x + w, y + d, z), place(x + w, y + d, top), place(x, y + d, top))} />
      <polygon points={line(place(x + w, y, z), place(x + w, y + d, z), place(x + w, y + d, top), place(x + w, y, top))} />
      <polygon points={line(place(x, y, top), place(x + w, y, top), place(x + w, y + d, top), place(x, y + d, top))} />
    </g>
  );
}
const Flat = ({ x, y, z, w, d, className }: { x: number; y: number; z: number; w: number; d: number; className: string }) => (
  <polygon className={className} points={line(place(x, y, z), place(x + w, y, z), place(x + w, y + d, z), place(x, y + d, z))} />
);

/** On the wall that runs to the lower right (`x`), or the one that runs to the lower left. Inside, 100 is one square and down is down. */
const OnWall = ({ side, at, high, children }: { side: "right" | "left"; at: number; high: number; children: ReactNode }) => {
  const [x, y] = side === "right" ? place(at, 0, high) : place(0, at, high);
  return <g transform={side === "right" ? `matrix(1 ${FALL} 0 1 ${x} ${y})` : `matrix(1 ${-FALL} 0 1 ${x} ${y})`}>{children}</g>;
};

function Window({ side, at, seed }: { side: "right" | "left"; at: number; seed: number }) {
  const towers = [0, 1, 2, 3, 4].map((i) => 12 + ((seed * 7 + i * 13) % 5) * 5);
  return (
    <OnWall side={side} at={at} high={0.82}>
      <rect className="of-sky" width="66" height="50" rx="2" />
      {towers.map((h, i) => (
        <g key={i}>
          <rect className="of-tower" x={i * 13.2} y={50 - h} width="12" height={h} />
          <rect className="of-tower-light" x={i * 13.2 + 3} y={50 - h + 4} width="2.5" height="3" />
          <rect className="of-tower-light" x={i * 13.2 + 7} y={50 - h + 9} width="2.5" height="3" />
        </g>
      ))}
      {seed === 0 ? <circle className="of-sun" cx="50" cy="13" r="6" /> : null}
      <path className="of-frame" d="M0 0h66v50H0zM33 0v50" />
    </OnWall>
  );
}

/** The time it is, on the wall. */
function Clock({ at, now }: { at: number; now: number }) {
  const time = new Date(now);
  const minutes = time.getMinutes();
  return (
    <OnWall side="right" at={at} high={0.62}>
      <circle className="of-clock" r="13" />
      <path className="of-hand" d="M0 0V-6.5" transform={`rotate(${((time.getHours() % 12) + minutes / 60) * 30})`} />
      <path className="of-hand" d="M0 0V-9.5" transform={`rotate(${minutes * 6})`} />
    </OnWall>
  );
}

/** Finished today, counted in fives on the whiteboard. */
function Whiteboard({ at, done }: { at: number; done: number }) {
  const shown = Math.min(done, 20);
  return (
    <OnWall side="left" at={at} high={0.82}>
      <rect className="of-board" width="82" height="50" rx="2" />
      <text className="of-board-words" x="7" y="14">
        Done today
      </text>
      {done === 0 ? (
        <text className="of-board-words" x="7" y="34" opacity=".55">
          Nothing yet
        </text>
      ) : (
        Array.from({ length: shown }, (_, i) => {
          const five = Math.floor(i / 5);
          const x = 9 + (five % 3) * 24;
          const y = 21 + Math.floor(five / 3) * 14;
          return <path key={i} className="of-tally" d={i % 5 === 4 ? `M${x - 3} ${y + 9}l19 -7` : `M${x + (i % 5) * 4} ${y}v11`} />;
        })
      )}
    </OnWall>
  );
}

const Plant = ({ x, y, tall = 1 }: { x: number; y: number; tall?: number }) => {
  const [px, py] = place(x, y, 0.2);
  return (
    <g>
      <Box x={x - 0.09} y={y - 0.09} w={0.18} d={0.18} h={0.2} kind="pot" />
      <g className="of-leaves" transform={`translate(${px} ${py}) scale(${tall})`}>
        <path d="M0 2C-26 -8 -30 -30 -24 -40 -10 -34 -2 -18 0 2z" />
        <path d="M0 2C26 -6 32 -24 27 -36 12 -30 3 -16 0 2z" />
        <path d="M0 2C-12 -20 -8 -46 2 -56 12 -44 12 -18 0 2z" />
      </g>
    </g>
  );
};

/** What stands where nobody has a desk. */
const Spare = ({ x, y, kind }: { x: number; y: number; kind: number }) =>
  kind % 2 === 0 ? (
    <g>
      <Box x={x - 0.36} y={y - 0.26} w={0.66} d={0.1} h={0.34} kind="sofa" />
      <Box x={x - 0.36} y={y - 0.16} w={0.66} d={0.24} h={0.18} kind="sofa" />
      <Plant x={x + 0.36} y={y + 0.24} />
    </g>
  ) : (
    <g>
      <Plant x={x - 0.2} y={y - 0.2} tall={1.25} />
      <Plant x={x + 0.22} y={y + 0.12} tall={0.8} />
    </g>
  );

/** A small thing of its own on every desk, so no two look the same. */
function Keepsake({ x, y, kind }: { x: number; y: number; kind: number }) {
  const [px, py] = place(x, y, 0.32);
  if (kind % 3 === 0)
    return (
      <g transform={`translate(${px} ${py})`}>
        <path className="of-mug" d="M-5 -10v8q5 4 10 0v-8z" />
        <ellipse className="of-mug-top" cy="-10" rx="5" ry="2.4" />
      </g>
    );
  if (kind % 3 === 1)
    return (
      <g transform={`translate(${px} ${py})`}>
        <path className="of-leaf" d="M-3.5 -5v-9a3.5 3.5 0 0 1 7 0v9z" />
        <path className="of-mug" d="M-5 -6h10l-1.5 7h-7z" />
      </g>
    );
  return <Box x={x - 0.05} y={y - 0.06} z={0.32} w={0.1} d={0.14} h={0.07} kind="books" />;
}

/** What a bot has to say, beside its head, where no nameplate covers it: it needs you, it is stuck, or it just finished. */
function Mark({ desk }: { desk: Desk }) {
  const kind = desk.state === "needs" ? "needs" : desk.state === "stuck" ? "stuck" : desk.state === "silent" ? "silent" : desk.line === "Just finished" ? "done" : undefined;
  if (kind === undefined) return null;
  return (
    <g className="of-mark" data-kind={kind}>
      <path d="M0 3l8 -8v-5a6 6 0 0 1 6 -6h22a6 6 0 0 1 6 6v18a6 6 0 0 1 -6 6h-22a6 6 0 0 1 -6 -6v-1z" />
      {kind === "done" ? (
        <path className="of-mark-sign" d="M17 0l6 6 11 -12" />
      ) : (
        <text x="25" y="6.5" textAnchor="middle">
          {kind === "needs" ? "?" : kind === "stuck" ? "!" : "…"}
        </text>
      )}
    </g>
  );
}

export const LIT = new Set(["working", "needs"]);

const DeskDrawing = memo(function DeskDrawing({ desk, x, y, index, ground }: { desk: Desk; x: number; y: number; index: number; ground: string }) {
  const { state, who } = desk;
  const lit = LIT.has(state);
  const papers = Math.min(6, desk.upNext.length + (lit || state === "waiting" ? 1 : 0));
  const [bx, by] = place(x, y - 0.2, 0.1);
  const [cx, cy] = place(x, y);
  const [lx, ly] = place(x - 0.31, y + 0.05, 0.32);
  const [sx, sy] = place(x - 0.14, y + 0.24, 0.32);
  return (
    <g className="of-desk" data-state={state} data-lit={lit || undefined} style={{ "--tile": `var(--team-${who.color}-tile)`, "--rug": `var(--team-${who.color}-surface)` } as never}>
      <ellipse className="of-pool" clipPath={`url(#${ground})`} cx={cx} cy={cy + 4} rx="125" ry="74" />
      <polygon className="of-rug" points={line(place(x - 0.38, y - 0.36), place(x + 0.4, y - 0.36), place(x + 0.4, y + 0.42), place(x - 0.38, y + 0.42))} />
      <Box x={x - 0.15} y={y - 0.38} z={0.12} w={0.3} d={0.05} h={0.42} kind="chair" />
      <g transform={`translate(${bx - 32} ${by - 64})`}>
        <Bot face={who.face} mood={state === "free" ? (desk.line === "Just finished" ? "glad" : "asleep") : "awake"} />
      </g>
      <Box x={x - 0.36} y={y} w={0.05} d={0.36} h={0.28} kind="wood" />
      <Box x={x - 0.3} y={y + 0.02} z={0.08} w={0.6} d={0.02} h={0.2} kind="wood" />
      <Box x={x + 0.31} y={y} w={0.05} d={0.36} h={0.28} kind="wood" />
      <Box x={x - 0.36} y={y} z={0.28} w={0.72} d={0.36} h={0.04} kind="wood" />
      <ellipse className="of-spill" cx={lx + 16} cy={ly + 7} rx="40" ry="20" />
      <Keepsake x={x + 0.3} y={y + 0.08} kind={index} />
      {Array.from({ length: papers }, (_, i) => (
        <Flat key={i} className="of-paper" x={x + 0.1 + (i % 2) * 0.012} y={y + 0.16 - (i % 3) * 0.008} z={0.325 + i * 0.016} w={0.17} d={0.13} />
      ))}
      <Flat className="of-keys" x={x - 0.14} y={y + 0.1} z={0.325} w={0.28} d={0.14} />
      {/* The screen's back, towards us, and the light it throws on the one behind it. */}
      <polygon className="of-beam" points={line(place(x - 0.14, y + 0.24, 0.34), place(x + 0.14, y + 0.24, 0.34), place(x + 0.2, y - 0.1, 0.66), place(x - 0.16, y - 0.1, 0.66))} />
      <g className="of-screen" transform={`matrix(1 ${FALL} 0 1 ${sx} ${sy})`}>
        <rect y="-19" width="28" height="19" rx="2" />
        <circle cx="14" cy="-9.5" r="2.2" />
      </g>
      <g className="of-lamp">
        <circle className="of-halo" cx={lx + 9} cy={ly - 36} r="34" />
        <ellipse cx={lx} cy={ly} rx="6" ry="3.4" />
        <path className="of-lamp-arm" d={`M${lx} ${ly}l-3 -26l8 -13`} />
        <path className="of-shade" d={`M${lx + 1} ${ly - 45}l10 -1 9 13 -18 3z`} />
      </g>
      <g transform={`translate(${bx + 31} ${by - 54})`}>
        <Mark desk={desk} />
      </g>
    </g>
  );
});

/** From the desk that handed work out to the one it waits for, along the floor's own lines. */
function Trail({ from, to }: { from: Point; to: Point }) {
  const start: Point = [from[0] + 0.02, from[1] + 0.46];
  const end: Point = [to[0] - 0.46, to[1] + 0.02];
  return <polyline className="of-trail" points={line(place(...start), place(end[0], start[1]), place(...end))} />;
}

export const Floor = memo(function Floor({ desks, first, plan, ground, doneToday, now }: { desks: readonly Desk[]; first: number; plan: Plan; ground: boolean; doneToday: number; now: number }) {
  const { cols, rows, box } = plan;
  // Light stays on its own floor, so each floor has a name of its own.
  const area = `of-ground-${first}`;
  const spots = Array.from({ length: cols * rows }, (_, index) => index);
  // Drawn from the far corner forward, so what stands in front covers what is behind.
  const forward = [...spots].sort((a, b) => (a % cols) + Math.floor(a / cols) - (b % cols) - Math.floor(b / cols));
  const index = (id: string) => desks.findIndex((desk) => desk.who.id === id);
  return (
    <svg className="of-floor" aria-hidden="true" viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}>
      <defs>
        <radialGradient id="of-pool">
          <stop offset="0" className="of-pool-in" />
          <stop offset="1" className="of-pool-out" />
        </radialGradient>
        <radialGradient id="of-shine">
          <stop offset="0.1" className="of-shine-in" />
          <stop offset="1" className="of-shine-out" />
        </radialGradient>
        <clipPath id={area}>
          <polygon points={line(place(0, 0), place(cols, 0), place(cols, rows), place(0, rows))} />
        </clipPath>
      </defs>
      <polygon className="of-slab" points={line(place(0, rows), place(cols, rows), place(cols, 0), place(cols, 0, -0.12), place(cols, rows, -0.12), place(0, rows, -0.12))} />
      <polygon className="of-ground" points={line(place(0, 0), place(cols, 0), place(cols, rows), place(0, rows))} />
      {Array.from({ length: cols * 2 - 1 }, (_, i) => (
        <polyline key={`x${i}`} className="of-board-line" points={line(place((i + 1) / 2, 0), place((i + 1) / 2, rows))} />
      ))}
      <polygon className="of-wall" points={line(place(0, 0), place(cols, 0), place(cols, 0, WALL), place(0, 0, WALL))} />
      <polygon className="of-wall" data-side="left" points={line(place(0, 0), place(0, rows), place(0, rows, WALL), place(0, 0, WALL))} />
      <polyline className="of-skirting" points={line(place(0, rows), place(0, 0), place(cols, 0))} />
      {Array.from({ length: cols }, (_, i) => (i === 0 && ground ? <Clock key={i} at={0.5} now={now} /> : <Window key={i} side="right" at={i + 0.18} seed={ground ? i - 1 : i} />))}
      {Array.from({ length: rows }, (_, i) => (i === 0 && ground ? <Whiteboard key={i} at={1.08} done={doneToday} /> : <Window key={i} side="left" at={i + 0.84} seed={i + 3} />))}
      {desks.flatMap((desk, i) =>
        desk.waitsFor.flatMap((id) => {
          const other = index(id);
          return other < 0 || other === i ? [] : [<Trail key={`${desk.who.id}>${id}`} from={spot(plan, i)} to={spot(plan, other)} />];
        }),
      )}
      {forward.map((i) => {
        const [x, y] = spot(plan, i);
        const desk = desks[i];
        return desk === undefined ? <Spare key={i} x={x} y={y} kind={i} /> : <DeskDrawing key={desk.who.id} desk={desk} x={x} y={y} index={first + i} ground={area} />;
      })}
    </svg>
  );
});
