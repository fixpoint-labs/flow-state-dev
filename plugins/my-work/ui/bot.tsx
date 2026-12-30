/** Workstation's bots, drawn again here since a screen can't import them: the same face and colour as in the sidebar, awake or asleep. */
import type { ReactNode } from "react";

interface FaceParts {
  head: ReactNode;
  eyes: ReactNode;
  antenna: ReactNode;
  /** Where the eyes sit, for shut ones. */
  eyeY: number;
  eyeX: readonly number[];
}

const ROUND_EYES = (y: number, xs: readonly number[], r = 3.5) => xs.map((x) => <circle key={x} cx={x} cy={y} r={r} />);
const BALL_ANTENNA = (
  <>
    <path d="M32 15V7" />
    <circle cx="32" cy="5.5" r="2.5" />
  </>
);

const FACES: Record<string, FaceParts> = {
  pip: {
    head: <rect x="14" y="15" width="36" height="28" rx="10" />,
    eyes: ROUND_EYES(28, [25, 39]),
    antenna: BALL_ANTENNA,
    eyeY: 28,
    eyeX: [25, 39],
  },
  tally: {
    head: (
      <>
        <rect x="11" y="16" width="42" height="26" rx="4" />
        <path d="M11 25H7v8h4M53 25h4v8h-4" />
      </>
    ),
    eyes: [<rect key="l" x="20" y="26.5" width="9" height="4" rx="1" />, <rect key="r" x="35" y="26.5" width="9" height="4" rx="1" />],
    antenna: (
      <>
        <path d="M32 16V8" />
        <rect x="28.5" y="3.5" width="7" height="4.5" rx="1" />
      </>
    ),
    eyeY: 28.5,
    eyeX: [24.5, 39.5],
  },
  bolt: {
    head: <rect x="15" y="15" width="34" height="28" rx="6" />,
    eyes: [<rect key="l" x="21.5" y="24.5" width="6" height="6" rx="1" />, <rect key="r" x="36.5" y="24.5" width="6" height="6" rx="1" />],
    antenna: (
      <>
        <path d="M32 15l-3-4 5-2-3-5" />
        <circle cx="31" cy="4" r="1.5" />
      </>
    ),
    eyeY: 27.5,
    eyeX: [24.5, 39.5],
  },
  dot: {
    head: <circle cx="32" cy="29" r="15" />,
    eyes: <circle cx="32" cy="27.5" r="5" />,
    antenna: (
      <>
        <path d="M32 14V8" />
        <circle cx="32" cy="6" r="2.5" />
      </>
    ),
    eyeY: 27.5,
    eyeX: [32],
  },
  hex: {
    head: <path d="M32 14l16 7.5v15L32 44l-16-7.5v-15z" />,
    eyes: ROUND_EYES(28.5, [25.5, 38.5], 3.2),
    antenna: (
      <>
        <path d="M32 14V7" />
        <path d="M29 7h6" />
      </>
    ),
    eyeY: 28.5,
    eyeX: [25.5, 38.5],
  },
  sprocket: {
    head: (
      <>
        <circle cx="32" cy="29" r="13" />
        <path d="M32 13v3M32 42v3M16 29h3M45 29h3M20.7 17.7l2.1 2.1M41.2 38.2l2.1 2.1M20.7 40.3l2.1-2.1M41.2 19.8l2.1-2.1" />
      </>
    ),
    eyes: ROUND_EYES(28, [27, 37], 3),
    antenna: (
      <>
        <path d="M32 13V8" />
        <circle cx="32" cy="6" r="2" />
      </>
    ),
    eyeY: 28,
    eyeX: [27, 37],
  },
  visor: {
    head: <rect x="14" y="15" width="36" height="28" rx="8" />,
    eyes: <rect x="19" y="24.5" width="26" height="7" rx="3.5" />,
    antenna: (
      <>
        <path d="M32 15V8" />
        <path d="M29.5 5.5l2.5-2.5 2.5 2.5-2.5 2.5z" />
      </>
    ),
    eyeY: 28,
    eyeX: [25, 39],
  },
  dome: {
    head: <path d="M14 43V31a18 18 0 0 1 36 0v12z" />,
    eyes: ROUND_EYES(30, [25, 39]),
    antenna: (
      <>
        <path d="M32 13V7" />
        <circle cx="32" cy="5" r="2" />
      </>
    ),
    eyeY: 30,
    eyeX: [25, 39],
  },
  pod: {
    head: (
      <>
        <rect x="13" y="17" width="38" height="24" rx="12" />
        <circle cx="10" cy="29" r="2.5" />
        <circle cx="54" cy="29" r="2.5" />
      </>
    ),
    eyes: [<ellipse key="l" cx="25" cy="28" rx="2.5" ry="4" />, <ellipse key="r" cx="39" cy="28" rx="2.5" ry="4" />],
    antenna: (
      <>
        <path d="M32 17c-3-1.5 3-3 0-4.5s3-3 0-4.5" />
        <circle cx="32" cy="5.5" r="2" />
      </>
    ),
    eyeY: 28,
    eyeX: [25, 39],
  },
  telly: {
    head: (
      <>
        <rect x="12" y="15" width="40" height="29" rx="5" />
        <rect x="17" y="20" width="30" height="20" rx="3" />
      </>
    ),
    eyes: ROUND_EYES(28.5, [26, 38], 3),
    antenna: (
      <>
        <path d="M30 15l-6-9M34 15l6-9" />
        <circle cx="24" cy="6" r="1.8" />
        <circle cx="40" cy="6" r="1.8" />
      </>
    ),
    eyeY: 28.5,
    eyeX: [26, 38],
  },
  chip: {
    head: (
      <>
        <rect x="17" y="15" width="30" height="28" rx="3" />
        <path d="M17 21h-4M17 29h-4M17 37h-4M47 21h4M47 29h4M47 37h4" />
      </>
    ),
    eyes: [<path key="l" d="M25 24.5l3.5 3.5-3.5 3.5-3.5-3.5z" />, <path key="r" d="M39 24.5l3.5 3.5-3.5 3.5-3.5-3.5z" />],
    antenna: (
      <>
        <path d="M32 15V9" />
        <path d="M28.5 9h7L32 4z" />
      </>
    ),
    eyeY: 28,
    eyeX: [25, 39],
  },
};

const NAMES = Object.keys(FACES);
const COLORS = ["coral", "amber", "mint", "teal", "iris", "orchid", "rose", "slate"];
const FORMER: Record<string, string> = { blue: "iris", green: "mint", violet: "orchid" };

/** A stable pick for a teammate that names no look, the same one Workstation makes. */
function pick(id: string, among: readonly string[]): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return among[hash % among.length]!;
}

export function lookOf(id: string, icon: unknown, color: unknown): { face: string; color: string } {
  const face = typeof icon === "string" ? icon.trim().toLowerCase() : "";
  const named = typeof color === "string" ? color.trim().toLowerCase() : "";
  const known = FORMER[named] ?? named;
  return { face: NAMES.includes(face) ? face : pick(id, NAMES), color: COLORS.includes(known) ? known : pick(id, COLORS) };
}

/** A bot from the shoulders up, on a 64 by 64 grid. Its colour is `--tile`. */
export function Bot({ face, mood }: { face: string; mood: "asleep" | "awake" | "glad" }) {
  const parts = FACES[face] ?? FACES.pip!;
  return (
    <g className="of-bot" data-mood={mood}>
      <path className="of-bot-body" d="M16 66v-11a9 9 0 0 1 9-9h14a9 9 0 0 1 9 9v11z" />
      <g className="of-bot-head">
        {parts.antenna}
        <g className="of-bot-skull">{parts.head}</g>
        {mood === "asleep" ? (
          parts.eyeX.map((x) => <path key={x} d={`M${x - 4} ${parts.eyeY}q4 3.5 8 0`} fill="none" />)
        ) : (
          <g className="of-bot-eyes">{parts.eyes}</g>
        )}
        <path d={mood === "glad" ? "M27 36q5 4.5 10 0" : "M28.5 37h7"} fill="none" />
      </g>
    </g>
  );
}
