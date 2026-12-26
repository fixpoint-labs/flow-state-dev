/** The drawing's geometry: a pose is one list of numbers, so any two poses can be eased between. */
import { type Look, MOST_FLOWERS, MOST_LEAVES } from "./rules";

/** The drawing's box, and where the stem leaves the soil: left of the middle, since it droops to the right. */
export const BOX = { width: 96, height: 128 } as const;
const BASE = { x: 36, y: 94 } as const;

/** `[stem length, droop, then per leaf: open, curl, place on the stem, then per flower: open]` */
export type Pose = readonly number[];
const LEAF = 2;
const FLOWER = LEAF + 3 * MOST_LEAVES;

/** How far the stem bends for no, one, two, and three or more questions. The first one has to show. */
const DROOP = [0, 0.4, 0.8, 1.25] as const;

/** The pose a plant that looks like `look` rests in. */
export function poseOf(look: Pick<Look, "leaves" | "curled" | "flowers" | "questions">): Pose {
  const { leaves, curled } = look;
  const pose = [20 + 5.6 * leaves, DROOP[Math.min(3, look.questions)]!];
  for (let i = 0; i < MOST_LEAVES; i += 1) pose.push(i < leaves ? 1 : 0, i < leaves && i >= leaves - curled ? 1 : 0, i < leaves ? 0.26 + (0.74 * i) / (leaves - 1) : 1);
  for (let i = 0; i < MOST_FLOWERS; i += 1) pose.push(i < look.flowers && look.questions === 0 ? 1 : 0);
  return pose;
}

/** One step of a damped spring from `at` toward `to`: a change settles in about 0.7 seconds, a little past and back. */
export function step(at: number[], speed: number[], to: Pose, seconds: number): boolean {
  let moving = false;
  for (let i = 0; i < to.length; i += 1) {
    speed[i]! += ((to[i]! - at[i]!) * 110 - speed[i]! * 12.5) * seconds;
    at[i]! += speed[i]! * seconds;
    // The stem's length is in units, everything else runs from 0 to 1.
    const near = i === 0 ? 0.05 : 0.002;
    if (Math.abs(to[i]! - at[i]!) > near || Math.abs(speed[i]!) > near * 10) moving = true;
  }
  return moving;
}

type Point = readonly [number, number];
const round = (n: number) => Math.round(n * 100) / 100;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** From `from`, `length` along `angle`: 0 is up, and it grows clockwise. */
const along = ([x, y]: Point, angle: number, length: number): Point => [x + Math.sin(angle) * length, y - Math.cos(angle) * length];

/** A smooth line through the middles of `points`, ending on the last. */
const smooth = (points: readonly Point[]) =>
  points
    .slice(1, -1)
    .map(([x, y], i) => {
      const next = points[i + 2]!;
      const last = i === points.length - 3;
      return `Q${round(x)} ${round(y)} ${round(last ? next[0] : (x + next[0]) / 2)} ${round(last ? next[1] : (y + next[1]) / 2)}`;
    })
    .join("");
const line = (points: readonly Point[]) => `M${round(points[0]![0])} ${round(points[0]![1])}${smooth(points)}`;

/** One leaf's paths. `curl` is 0 for open and 1 for curled. */
export interface LeafShape {
  readonly blade: string;
  /** The half in shade, and the rib between. */
  readonly shade: string;
  readonly rib: string;
  /** 0 open and green, 1 curled and dull. */
  readonly curl: number;
}
/** Every path of one drawing. */
export interface Shapes {
  readonly stem: string;
  readonly leaves: readonly LeafShape[];
  readonly flowers: readonly { readonly x: number; readonly y: number; readonly size: number; readonly stalk: string }[];
}

const STEM_STEPS = 28;
const RIB_STEPS = 10;

function leafShape(from: Point, tangent: number, side: 1 | -1, place: number, open: number, curl: number): LeafShape {
  const at = clamp(curl, -0.15, 1.1);
  const rise = place ** 5;
  // Open, it leans out from the stem; curled, it hangs from it and rolls in at the tip.
  const angle = mix(tangent + side * mix(1.12, 0.05, rise), side * mix(2.35, 2.7, rise), at);
  const bend = side * mix(0.5, 1.25, at);
  const length = mix(26, 22, place) * open * mix(1, 0.92, at);
  const width = mix(8.6, 7.4, place) * open * mix(1, 0.75, at);
  let point = along(from, angle, 1.4 * open);
  const rib: Point[] = [from, point];
  const left: Point[] = [point];
  const right: Point[] = [point];
  for (let i = 1; i <= RIB_STEPS; i += 1) {
    const t = i / RIB_STEPS;
    const heading = angle + bend * t;
    point = along(point, heading, length / RIB_STEPS);
    rib.push(point);
    const half = width * Math.sin(Math.PI * t ** 0.72) ** 0.85 * (i === RIB_STEPS ? 0 : 1);
    left.push(along(point, heading - Math.PI / 2, half));
    right.push(along(point, heading + Math.PI / 2, half));
  }
  const back = (points: readonly Point[]) => [...points].reverse();
  const join = (there: readonly Point[], home: readonly Point[]) => {
    const start = back(home);
    return `${line(there)}L${round(start[0]![0])} ${round(start[0]![1])}${smooth(start)}Z`;
  };
  return { blade: join(left, right), shade: join(side === 1 ? right : left, rib.slice(1)), rib: line(rib.slice(1, -1)), curl: clamp(curl, 0, 1) };
}

/** The paths that draw `pose`, inside `BOX`. */
export function shapesOf(pose: Pose): Shapes {
  const [length, droop] = [pose[0]!, pose[1]!];
  const stem: Point[] = [[BASE.x, BASE.y]];
  const tangents = [0];
  for (let i = 1; i <= STEM_STEPS; i += 1) {
    const t = i / STEM_STEPS;
    // A slight S when upright. Weight bends the soft top more than the woody foot.
    const angle = 0.13 * Math.sin(t * Math.PI * 1.6) + droop * 1.95 * t ** 1.5;
    stem.push(along(stem.at(-1)!, angle, length / STEM_STEPS));
    tangents.push(angle);
  }
  const at = (place: number): { point: Point; tangent: number } => {
    const exact = clamp(place, 0, 1) * STEM_STEPS;
    const i = Math.min(STEM_STEPS - 1, Math.floor(exact));
    const [a, b] = [stem[i]!, stem[i + 1]!];
    return { point: [mix(a[0], b[0], exact - i), mix(a[1], b[1], exact - i)], tangent: mix(tangents[i]!, tangents[i + 1]!, exact - i) };
  };
  const leaves: LeafShape[] = [];
  for (let i = 0; i < MOST_LEAVES; i += 1) {
    const [open, curl, place] = [pose[LEAF + 3 * i]!, pose[LEAF + 3 * i + 1]!, pose[LEAF + 3 * i + 2]!];
    if (open <= 0.02) continue;
    const { point, tangent } = at(place);
    leaves.push(leafShape(point, tangent, i % 2 === 0 ? 1 : -1, place, open, curl));
  }
  const flowers = Array.from({ length: MOST_FLOWERS }, (_, i) => {
    const size = Math.max(0, pose[FLOWER + i]!);
    const { point, tangent } = at([0.94, 0.72, 0.54, 0.83, 0.3][i]!);
    const side = i % 2 === 0 ? -1 : 1;
    const end = along(point, tangent + side * [0.75, 1, 1.15, 0.6, 1.3][i]!, [14, 15, 17, 16, 15][i]! * size);
    return { x: round(end[0]), y: round(end[1]), size: round(size), stalk: line([point, along(point, tangent + side * 0.4, 7 * size), end]) };
  }).filter((flower) => flower.size > 0.02);
  return { stem: line(stem), leaves, flowers };
}
