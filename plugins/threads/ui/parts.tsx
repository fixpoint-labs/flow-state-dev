/** What the tab and the sheet both draw: the plugin's icon, and the two states before there is a list. */

/** Two speech bubbles, one branching off the other: the plugin's `icon.svg` in the page's own ink. */
export const ThreadsIcon = () => (
  <svg className="threads-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 3.5h9.5A1.5 1.5 0 0 1 16 5v5a1.5 1.5 0 0 1-1.5 1.5H9L6 14v-2.5H5A1.5 1.5 0 0 1 3.5 10V5A1.5 1.5 0 0 1 5 3.5z" />
    <path d="M19.5 9.5V15a1.5 1.5 0 0 1-1.5 1.5H11M11 20h6" />
  </svg>
);

/** The list before its first answer: a quiet line, or that it couldn't be read and a way to try again. */
export function NotYet({ failed, retry }: { failed: boolean; retry: () => void }) {
  if (!failed) return <p className="threads-note" role="status">Loading threads…</p>;
  return (
    <p className="threads-problem" role="alert">
      Your threads couldn't be read.{" "}
      <button type="button" className="threads-quiet" onClick={retry}>
        Try again
      </button>
    </p>
  );
}
