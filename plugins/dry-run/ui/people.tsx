/** The peg figures on the stage: one drawing, with a hat and a prop for the job. Decorative; the name is written under it. */
import type { ReactNode } from "react";
import type { Prop } from "./rules";

const WOOD = ["#f2d3ab", "#c98f5e", "#e5b583", "#8f5f3f", "#dba673", "#6f4630", "#f0c99c"];
const COAT = ["#e2694f", "#3f9c94", "#e3a63c", "#6d74d8", "#c86fa6", "#5b8f52", "#4c86c6"];
const INK = "#1b1a15";
const PAPER = "#fffdf8";

const HAT: Readonly<Record<Prop, ReactNode>> = {
  pen: <path d="M29 31c-4-13 9-22 23-21 13 1 23 9 19 20-13-6-29-6-42 1Zm22-21 3-6" fill="#3b3f73" stroke="#3b3f73" strokeWidth="3" strokeLinecap="round" />,
  megaphone: <path d="M28 34c0-15 10-24 22-24s22 9 22 24l12 3c-12 5-40 3-56-3Z" fill="#c4452f" />,
  brush: <path d="M25 30c-3-14 16-22 33-18 14 3 20 12 13 18-12-6-32-7-46 0Zm25-18 2-6" fill="#24615c" stroke="#24615c" strokeWidth="3" strokeLinecap="round" />,
  wrench: <path d="M29 31c0-14 9-21 21-21s21 7 21 21h6v5H23v-5Zm17-21h8v13h-8Z" fill="#f0b429" />,
  coin: <path d="M27 36c-1-6 1-9 4-10h38c3 1 5 4 4 10Zm4-10h38v-4H31Z" fill="#3f7a4c" opacity=".92" />,
  headset: <path d="M28 44c-3-22 9-32 22-32s25 10 22 32" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />,
  scales: (
    <g fill="#f1efe8" stroke="#c9c4b6" strokeWidth="1.2">
      <path d="M29 34c-2-16 9-25 21-25s23 9 21 25c-10-9-32-9-42 0Z" />
      {[24, 24, 24, 76, 76, 76].map((x, i) => (
        <circle key={i} cx={x + (x < 50 ? 1 : -1)} cy={[36, 46, 56][i % 3]} r="6.4" />
      ))}
    </g>
  ),
  box: <path d="M28 33c1-15 11-22 22-22s21 7 22 22l10-1c1 5-3 7-9 7H29Z" fill="#7a5a3c" />,
  lens: <path d="M24 33h52v5H24Zm8 0c1-16 5-22 18-22s17 6 18 22Z" fill="#6b6758" />,
  clipboard: <path d="M29 36c-4-17 8-27 21-27 14 0 25 9 21 27-3-11-9-15-19-15-12 0-19 4-23 15Z" fill="#4b3226" />,
};
const PROP: Readonly<Record<Prop, ReactNode>> = {
  pen: <path d="m-11 11 3-8L7-12l5 5L-3 8Zm15-20 5 5" fill={PAPER} stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />,
  megaphone: <path d="M-12-3h6L9-11v20L-6 2h-6Zm8 5 3 9" fill={PAPER} stroke={INK} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />,
  brush: <path d="m11-12-13 14M-3 1c-6 0-5 7-9 9 6 3 14 0 12-6Z" fill={PAPER} stroke={INK} strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" />,
  wrench: <path d="M-11 8-1-2c-2-6 3-11 8-9l-4 5 4 4 5-4c2 5-3 10-9 8L-7 12c-3 2-6-1-4-4Z" fill={PAPER} stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />,
  coin: (
    <g stroke={INK} strokeWidth="2.4">
      <circle r="11" fill="#f0c64a" />
      <path d="M0-6V6M3.500-3.500H-1.500a2 2 0 0 0 0 3.500h3a2 2 0 0 1 0 3.500h-5" fill="none" strokeWidth="1.8" strokeLinecap="round" />
    </g>
  ),
  headset: <path d="M-12-9h24V6H-1l-6 6V6h-5Zm6 5H6M-6 1h7" fill={PAPER} stroke={INK} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />,
  scales: <path d="M0-12V9M-7 10H7M-10-8h20m-20 0-4 9h8Zm20 0-4 9h8Z" fill={PAPER} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />,
  box: <path d="M-11-6 0-11l11 5V7L0 12-11 7Zm0 0L0-1l11-5M0-1v13" fill="#e8c79a" stroke={INK} strokeWidth="2.200" strokeLinejoin="round" />,
  lens: <path d="M4 4 11 11M5-3A8 8 0 1 1-11-3 8 8 0 0 1 5-3Z" fill={PAPER} stroke={INK} strokeWidth="2.800" strokeLinecap="round" />,
  clipboard: <path d="M-9-9H9V12H-9Zm5-3h8v5h-8ZM-4 0h8M-4 5h5" fill={PAPER} stroke={INK} strokeWidth="2.200" strokeLinejoin="round" strokeLinecap="round" />,
};
export type Mood = "still" | "speaking" | "stuck" | "unasked";
const FACE: Readonly<Record<Mood, ReactNode>> = {
  still: <path d="M45 57c3 2 7 2 10 0" fill="none" />,
  speaking: <path d="M44 55c2 8 10 8 12 0Z" fill="#7d2b20" strokeWidth="1.600" />,
  stuck: (
    <>
      <path d="M44 60c3-4 9-4 12 0" fill="none" />
      <path d="m37 38 7 3m19-3-7 3" fill="none" strokeWidth="2.400" />
    </>
  ),
  unasked: (
    <>
      <circle cx="50" cy="59" r="3" fill="#7d2b20" strokeWidth="1.600" />
      <path d="M37 38c2-3 5-3 7-2m19 2c-2-3-5-3-7-2" fill="none" strokeWidth="2.400" />
    </>
  ),
};

/** One figure. `seat` picks its wood and its coat, so neighbours differ. */
export function Peg({ prop, seat, mood }: { prop: Prop; seat: number; mood: Mood }) {
  return (
    <svg viewBox="0 0 100 160" aria-hidden="true" focusable="false">
      <path d="M31 80c1-10 37-10 38 0l11 69c-14 8-46 8-60 0Z" fill={COAT[seat % COAT.length]} />
      <path d="M58 73c7 1 10 3 11 7l11 69c-4 3-10 4-15 5Z" fill={INK} opacity=".14" />
      <path d="M36 76c4 6 24 6 28 0l-3-5H39Z" fill={PAPER} />
      <circle cx="50" cy="46" r="26" fill={WOOD[seat % WOOD.length]} />
      <path d="M60 22a26 26 0 0 1-2 49c14-10 15-36 2-49Z" fill={INK} opacity=".1" />
      <g stroke={INK} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="41" cy="47" r="1.800" fill={INK} />
        <circle cx="59" cy="47" r="1.800" fill={INK} />
        {FACE[mood]}
      </g>
      {HAT[prop]}
      <g transform="translate(50 113) scale(1.250)">{PROP[prop]}</g>
    </svg>
  );
}
