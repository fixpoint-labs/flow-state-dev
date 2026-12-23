/** The six, drawn. One body and one set of features; hair, clothes and things of their own on top. What a face shows comes from what they feel and what they still hold against you. */
import type { ReactNode } from "react";

/** How a face looks: reading, or what it thinks of what it read. `cross` has its arms folded. */
export type Look = "reading" | "glad" | "easy" | "unsure" | "sour" | "cross";

interface Drawn {
  readonly skin: string;
  readonly shade: string;
  readonly top: string;
  readonly brow: string;
  /** Behind the head. */
  readonly back?: ReactNode;
  /** Over the head and clothes. */
  readonly front: ReactNode;
  /** Over the chest, and under folded arms. */
  readonly wear?: ReactNode;
}
const DRAWN: Readonly<Record<string, Drawn>> = {
  marge: {
    skin: "#f0c9ae",
    shade: "#dca88a",
    top: "#5d6f8c",
    brow: "#8b8f98",
    back: <path d="M24 60C20 26 34 14 50 14s30 12 26 46c-1 8-5 12-9 12H33c-4 0-8-4-9-12Z" fill="#c9ccd3" />,
    wear: (
      <>
        <path d="M38 84 50 102 62 84 66 87 52 116H48L34 87Z" fill="#f6f1e7" />
        <path d="M50 102V122" stroke="#45546d" strokeWidth="1.6" />
        <g fill="#45546d">
          <circle cx="46" cy="109" r="1.4" />
          <circle cx="46" cy="116" r="1.4" />
        </g>
      </>
    ),
    front: (
      <>
        <path d="M27 50C26 28 38 19 52 19c14 0 22 10 21 30-5-3-9-9-11-15-7 9-22 13-35 16Z" fill="#dfe1e6" />
        <g fill="none" stroke="#7a3d5c" strokeWidth="2">
          <circle cx="41" cy="53" r="7.5" fill="#fff" fillOpacity=".25" />
          <circle cx="59" cy="53" r="7.5" fill="#fff" fillOpacity=".25" />
          <path d="M48.500 52.500q1.500-1.500 3 0" />
        </g>
      </>
    ),
  },
  theo: {
    skin: "#8d5a3c",
    shade: "#734428",
    top: "#3f8f7d",
    brow: "#1f1a1a",
    wear: (
      <>
        <path d="M32 87c5 10 31 10 36 0l5 3c-7 15-39 15-46 0Z" fill="#33776a" />
        <path d="M43 98v13M57 98v11" stroke="#f3efe4" strokeWidth="1.800" strokeLinecap="round" />
      </>
    ),
    front: (
      <>
        <path d="M28 46c-3-20 8-30 23-30s25 10 21 30c-2-5-4-9-6-11-9 2-23 2-32-1-3 3-5 7-6 12Z" fill="#1f1a1a" />
        <path d="M34 19c3-6 8-3 9-7 3 3 6 0 9-2 1 4 6 1 8 5 4-1 5 3 6 6Z" fill="#1f1a1a" />
        <path d="M25 52C23 22 35 11 50 11s27 11 25 41" fill="none" stroke="#e8e4da" strokeWidth="4" />
        <rect x="20" y="46" width="9" height="17" rx="4.500" fill="#e2573b" />
        <rect x="71" y="46" width="9" height="17" rx="4.500" fill="#e2573b" />
      </>
    ),
  },
  ines: {
    skin: "#d79a6e",
    shade: "#bd7d51",
    top: "#e2a13b",
    brow: "#3b2320",
    back: (
      <>
        <circle cx="50" cy="13" r="10" fill="#3b2320" />
        <path d="M25 58C20 28 34 17 50 17s30 11 25 41c-2 7-6 9-9 9H34c-3 0-7-2-9-9Z" fill="#3b2320" />
      </>
    ),
    wear: <path d="M36 85c2 9 8 14 14 14s12-5 14-14l-6-3H42Z" fill="#d79a6e" />,
    front: (
      <>
        <path d="M27 50c-1-20 10-29 23-29s24 9 23 29c-4-4-7-9-8-14-4-4-9-6-15-6s-11 2-15 6c-1 5-4 10-8 14Z" fill="#3b2320" />
        <path d="M41 14c6-4 12-4 18 0l-1 4c-5-3-11-3-16 0Z" fill="#e2573b" />
        <g fill="none" stroke="#f2c14e" strokeWidth="2.200">
          <circle cx="27" cy="69" r="4" />
          <circle cx="73" cy="69" r="4" />
        </g>
      </>
    ),
  },
  walt: {
    skin: "#f3cdb8",
    shade: "#e0a88f",
    top: "#7fae8a",
    brow: "#e9e6df",
    wear: (
      <>
        <g stroke="#5f9270" strokeWidth="1.600">
          <path d="M28 92v30M39 88v34M61 88v34M72 92v30M18 104h64M16 115h68" />
        </g>
        <path d="M38 84 50 95 62 84 67 90 56 102 50 95 44 102 33 90Z" fill="#eaf2e6" />
      </>
    ),
    front: (
      <>
        <path d="M27 58c-5-3-6-14-1-22 3 3 4 7 4 11ZM73 58c5-3 6-14 1-22-3 3-4 7-4 11Z" fill="#f4f2ec" />
        <path d="M37 27c4-4 10-6 15-5" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="3" strokeLinecap="round" />
      </>
    ),
  },
  otto: {
    skin: "#e6b795",
    shade: "#cf9671",
    top: "#4a4650",
    brow: "#4d4038",
    wear: <path d="M37 78h26v11c-7 5-19 5-26 0Z" fill="#3c3841" />,
    front: (
      <>
        <path d="M28 54c0 21 9 29 22 29s22-8 22-29c-3 5-5 7-8 8-8-4-20-4-28 0-3-1-5-3-8-8Z" fill="#6b5a4e" />
        <path d="M24 37c1-15 12-22 27-22 14 0 24 7 25 20-16-5-34-5-52 2Z" fill="#7b4b3a" />
        <path d="M23 38c17-8 37-9 57-2 3 1 3 5-1 5-18-5-36-5-54 1-4 1-5-2-2-4Z" fill="#653a2c" />
      </>
    ),
  },
  bea: {
    skin: "#c98a63",
    shade: "#ad6e49",
    top: "#e58aa0",
    brow: "#8e3b22",
    back: (
      <g fill="#b5502d">
        <circle cx="50" cy="22" r="16" />
        <circle cx="31" cy="29" r="14" />
        <circle cx="69" cy="29" r="14" />
        <circle cx="23" cy="46" r="13" />
        <circle cx="77" cy="46" r="13" />
        <circle cx="25" cy="63" r="11" />
        <circle cx="75" cy="63" r="11" />
      </g>
    ),
    wear: (
      <>
        <path d="M34 122V98h32v24ZM30 86l8 14M70 86l-8 14" fill="#4a6fa8" stroke="#4a6fa8" strokeWidth="6" />
        <path d="m50 103 2 4.200 4.600.6-3.400 3.200.9 4.600-4.100-2.300-4.100 2.300.9-4.600-3.400-3.200 4.600-.6Z" fill="#f2c14e" />
      </>
    ),
    front: (
      <g fill="#c65c35">
        <circle cx="37" cy="29" r="9" />
        <circle cx="50" cy="26" r="9" />
        <circle cx="63" cy="29" r="9" />
      </g>
    ),
  },
};

const MOUTH: Readonly<Record<Look, string>> = {
  reading: "M46 68q4 1 8 0",
  glad: "M41 65q9 12 18 0Z",
  easy: "M43 67q7 5 14 0",
  unsure: "M44 69q4-3 7-1t6-1",
  sour: "M43 71q7-6 14 0",
  cross: "M43 71q7-5 14 0",
};
const BROWS: Readonly<Record<Look, string>> = {
  reading: "M36 45q5-3 9 0M55 45q4-3 9 0",
  glad: "M35 42q5-5 10-1M55 41q5-4 10 1",
  easy: "M36 44q5-3 9 0M55 44q4-3 9 0",
  unsure: "M36 42q5-4 9-1M55 46q4-2 9-1",
  sour: "M36 43l9 3M64 43l-9 3",
  cross: "M35 43l11 5M65 43l-11 5",
};

/** One of the six. Decorative: the words beside it say who it is and how they are. */
export function Portrait({ who, look }: { who: string; look: Look }) {
  const it = DRAWN[who]!;
  const tired = look === "cross" || look === "sour";
  return (
    <svg viewBox="0 0 100 122" aria-hidden="true" className="fg-face" data-look={look}>
      <g className="fg-body">
        <path d="M10 124c0-27 14-38 40-38s40 11 40 38Z" fill={it.top} />
        <path d="M42 70h16v15c0 9-16 9-16 0Z" fill={it.shade} />
        {it.wear}
      </g>
      <g className="fg-head">
        {it.back}
        <circle cx="28" cy="56" r="4.500" fill={it.shade} />
        <circle cx="72" cy="56" r="4.500" fill={it.shade} />
        <path d="M28 47c0-16 9-25 22-25s22 9 22 25c0 20-9 33-22 33S28 67 28 47Z" fill={it.skin} />
        {it.front}
        {who === "walt" ? <path d="M50 62c-4-2-10-1-12 4 5 2 10 1 12-1 2 2 7 3 12 1-2-5-8-6-12-4Z" fill="#f4f2ec" /> : null}
        <path d="M50 54q-3 5 .5 6" fill="none" stroke={it.shade} strokeWidth="1.800" strokeLinecap="round" />
        <path d={BROWS[look]} fill="none" stroke={it.brow} strokeWidth="2.600" strokeLinecap="round" />
        <g className="fg-eyes">
          <circle cx="41" cy={look === "reading" ? 55 : 53} r="2.500" fill="#1d1a1a" />
          <circle cx="59" cy={look === "reading" ? 55 : 53} r="2.500" fill="#1d1a1a" />
          {tired || look === "reading" ? <path d={look === "reading" ? "M36.500 52.500h9M54.500 52.500h9" : "M36.500 50.500l9 1.500M63.500 50.500l-9 1.500"} stroke={it.shade} strokeWidth="2.400" strokeLinecap="round" /> : null}
        </g>
        <path transform={who === "walt" ? "translate(0 3)" : undefined} d={MOUTH[look]} fill={look === "glad" ? "#7c2f2f" : "none"} stroke={who === "otto" ? "#2e2320" : "#7c2f2f"} strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {look === "cross" ? (
        <g className="fg-arms">
          <path d="M12 124c0-10 4-16 11-18l42 6c5 1 5 9 0 9l-30 3Z" fill={it.top} />
          <path d="M88 124c0-10-4-16-11-18l-42 7c-5 1-5 9 0 9l30 2Z" fill={it.top} />
          <path d="M12 124c0-10 4-16 11-18l42 6c5 1 5 9 0 9M88 124c0-10-4-16-11-18l-42 7c-5 1-5 9 0 9" fill="none" stroke="#000" strokeOpacity=".28" strokeWidth="1.800" />
          <path d="M33 114c-5-1-9 1-9 4s4 4 9 3Z" fill={it.skin} />
          <path d="M67 113c5-1 9 1 9 4s-4 4-9 3Z" fill={it.skin} />
        </g>
      ) : null}
    </svg>
  );
}

/** Where someone sat. */
export function EmptyChair() {
  return (
    <svg viewBox="0 0 100 122" aria-hidden="true" className="fg-face fg-chair">
      <g fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M27 124V58c0-8 5-13 13-13h20c8 0 13 5 13 13v66" />
        <path d="M27 72h46M27 92h46" strokeWidth="4" />
      </g>
      <g transform="rotate(-5 52 76)">
        <path d="M36 62h30v26H36Z" fill="#f7e08a" />
        <path d="M41 69h20M41 75h20M41 81h11" stroke="#8a7424" strokeWidth="1.800" strokeLinecap="round" />
      </g>
    </svg>
  );
}
