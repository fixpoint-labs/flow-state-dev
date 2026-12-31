/**
 * The working dots: three small blue dots in a row that say something is
 * under way, and by how they move, what ({@link WorkingMove}). Every move
 * starts and ends as the same straight row, and a new one waits for the loop
 * under way to end, so the dots flow from one into the next. Decorative
 * (`aria-hidden`): the words beside them say what is happening. Under reduced
 * motion the row holds still.
 */
import { useEffect, useRef } from "react";
import type { WorkingMove } from "../lib/working-move";
import { cn } from "../lib/utils";

/** Where each dot rests, in px from the left. */
const ROW = [0, 9.5, 19] as const;

/** One dot at a moment: right, down (px), size and opacity. */
type Dot = readonly [x: number, y: number, size: number, opacity: number];

const ease = (u: number) => {
  const at = Math.min(1, Math.max(0, u));
  return at * at * (3 - 2 * at);
};
/** 0 before `from`, 1 after `to`, eased between. */
const ramp = (t: number, from: number, to: number) => ease((t - from) / (to - from));
/** Up to 1 and back between `from` and `to`. */
const hump = (t: number, from: number, to: number) => (t <= from || t >= to ? 0 : Math.sin((Math.PI * (t - from)) / (to - from)));
/** {@link hump} as a thrown ball goes: slow at the top. */
const arc = (t: number, from: number, to: number) => {
  const u = (t - from) / (to - from);
  return u <= 0 || u >= 1 ? 0 : 4 * u * (1 - u);
};

/** How strong the small dots are at rest, before each lights up; every other move's dots are at full strength. */
const FAINT = 0.3;

/** How long each move's loop lasts, in ms, and where its dots are at `t` in it (0 to 1). At both ends they are {@link ROW}. */
export const MOVES: Readonly<Record<WorkingMove, readonly [ms: number, at: (t: number) => readonly Dot[]]>> = {
  // They light up one after the other.
  dots: [1200, (t) => ROW.map((x, i) => [x, 0, 1, FAINT + (1 - FAINT) * hump(t, 0.125 * i, 0.6 + 0.125 * i)])],
  // The outer two come in to the middle one, which grows, and go back.
  gather: [1500, (t) => {
    const near = 9.5 * (ramp(t, 0.02, 0.36) - ramp(t, 0.58, 0.94));
    return [[near, 0, 1, 1], [9.5, 0, 1 + 0.6 * hump(t, 0.24, 0.7), 1], [19 - near, 0, 1, 1]];
  }],
  // Each goes up and comes down where it was, one after the other.
  bounce: [1050, (t) => ROW.map((x, i) => [x, -7.5 * arc(t, 0.14 * i, 0.54 + 0.14 * i), 1, 1])],
  // A magnifying glass passes along the row and back.
  lens: [1900, (t) => {
    const over = -1.3 + (3.7 * (1 - Math.cos(2 * Math.PI * t))) / 2;
    return ROW.map((x, i) => [x, 0, 1 + 0.75 * Math.exp(-(((i - over) / 0.55) ** 2)), 1]);
  }],
  // They run after each other to the right end, then to the left, then home.
  run: [1900, (t) => ROW.map((x, i) => {
    const right = [8, 13.5, 19][i]!;
    const left = [0, 5.5, 11][i]!;
    const lag = 0.03 * (2 - i);
    return [x + (right - x) * ramp(t, lag, 0.2 + lag) + (left - right) * ramp(t, 0.38 + 0.05 * i, 0.6 + 0.05 * i) + (x - left) * ramp(t, 0.78 + lag, 0.93 + lag), 0, 1, 1];
  })],
  // They go down one at a time, as keys do.
  keys: [1000, (t) => ROW.map((x, i) => {
    const from = [0, 0.46, 0.23][i]!;
    return [x, 4 * hump(t, from, from + 0.28), 1, 1];
  })],
  // One leaves on the right while the next comes in on the left.
  belt: [950, (t) => {
    const v = ramp(t, 0.05, 0.8);
    return [[9.5 * v, 0, 1, 1], [9.5 + 9.5 * v, 0, 1, 1], v < 0.5 ? [19 + 8 * v, 0, 1 - 2 * v, 1] : [-4 + 8 * (v - 0.5), 0, 2 * v - 1, 1]];
  }],
  // The last one hops low over the other two, which move up.
  hop: [1050, (t) => {
    const over = ramp(t, 0.06, 0.62);
    const up = 9.5 * ramp(t, 0.12, 0.56);
    return [[19 * over, -6.5 * arc(over, 0, 1), 1, 1], [9.5 - up, 0, 1, 1], [19 - up, 0, 1, 1]];
  }],
};

/** How strong the dots are where a loop of `move` ends. */
const restOf = (move: WorkingMove) => (move === "dots" ? FAINT : 1);

/** How many steps a loop is drawn in. */
const FRAMES = 40;

/** One dot's keyframes for a loop of `move`, its strength eased in from `from`, where the last loop left it. */
function framesOf(move: WorkingMove, dot: number, from: number): Keyframe[] {
  return Array.from({ length: FRAMES + 1 }, (_, n) => {
    const t = n / FRAMES;
    const [x, y, size, opacity] = MOVES[move][1](t)[dot]!;
    return { translate: `${x}px ${y}px`, scale: String(size), opacity: from + (opacity - from) * ease(t / 0.3) };
  });
}

/** Loop `dots` through whatever `move` answers when a loop starts, until the returned stop. */
function play(dots: readonly HTMLElement[], move: () => WorkingMove): () => void {
  let strength = restOf(move());
  // The three run together, so the first one's end is the loop's.
  let first: Animation;
  const loop = () => {
    const now = move();
    [first] = dots.map((dot, i) => dot.animate(framesOf(now, i, strength), MOVES[now][0])) as [Animation];
    strength = restOf(now);
    for (const dot of dots) dot.style.opacity = String(strength);
    first.onfinish = loop;
  };
  loop();
  return () => {
    first.onfinish = null;
  };
}

/** The dots, in a 24×20 box, making `move`. */
export function WorkingDots({ move = "dots", className }: { move?: WorkingMove; className?: string }) {
  const row = useRef<HTMLSpanElement>(null);
  const latest = useRef(move);
  // The loop under way reads it when it ends, so a new move never cuts one off.
  useEffect(() => {
    latest.current = move;
  }, [move]);
  // Plays the dots with the browser's own animations, which React has no part in, until they leave the page or motion is
  // turned down: the loop under way then ends as the row, and no other starts.
  useEffect(() => {
    const dots = [...(row.current?.children ?? [])] as HTMLElement[];
    if (dots[0]?.animate === undefined) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | undefined;
    const follow = () => {
      stop?.();
      stop = still?.matches ? undefined : play(dots, () => latest.current);
    };
    follow();
    still?.addEventListener("change", follow);
    return () => {
      still?.removeEventListener("change", follow);
      stop?.();
    };
  }, []);
  return (
    <span ref={row} aria-hidden="true" data-working={move} className={cn("relative inline-block h-5 w-6 shrink-0", className)}>
      {ROW.map((x) => (
        <span key={x} className="absolute top-[7.5px] left-0 size-[5px] rounded-full bg-brand" style={{ translate: `${x}px` }} />
      ))}
    </span>
  );
}
