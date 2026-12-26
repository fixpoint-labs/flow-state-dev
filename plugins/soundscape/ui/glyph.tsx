/** The small signs on the buttons. */
export const PLAY = "M4 2.2v11.6L13.5 8z";
export const PAUSE = "M4 2.5h3v11H4zM9 2.5h3v11H9z";

export function Glyph({ d, line }: { d: string; line?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill={line ? "none" : "currentColor"} stroke={line ? "currentColor" : "none"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
