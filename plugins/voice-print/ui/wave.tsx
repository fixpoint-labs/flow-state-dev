/** A draft as one line of sound: flat where it was left alone, a burst wherever it was edited. */
import { useMemo } from "react";
import type { Mark } from "./rules";

const WIDE = 600;
const TALL = 40;
const STEP = 2;

/** The line through every edit. Always as many points, so one shape can flow into the next. */
export function waveOf(marks: readonly Pick<Mark, "at" | "size">[]): string {
  const bursts = marks.map(({ at, size }) => ({ x: 16 + at * (WIDE - 32), tall: Math.min(18, 6 + 5 * Math.log2(1 + size)), wide: 7 + Math.min(8, size) }));
  let d = "";
  for (let x = 0; x <= WIDE; x += STEP) {
    let y = 0;
    for (const burst of bursts) {
      const from = x - burst.x;
      if (Math.abs(from) < burst.wide * 3) y += burst.tall * Math.exp(-((from / burst.wide) ** 2)) * Math.cos(from * 0.75);
    }
    d += `${x === 0 ? "M" : "L"}${x} ${(TALL / 2 - Math.max(-18, Math.min(18, y))).toFixed(1)}`;
  }
  return d;
}

export function Wave({ marks }: { marks: readonly Pick<Mark, "at" | "size">[] }) {
  const d = useMemo(() => waveOf(marks), [marks]);
  return (
    <svg className="vp-wave" viewBox={`0 0 ${WIDE} ${TALL}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} pathLength={1} style={{ d: `path("${d}")` } as never} />
    </svg>
  );
}
