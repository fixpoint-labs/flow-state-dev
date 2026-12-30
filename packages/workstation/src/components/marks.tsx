/**
 * Small marks the Workstation screens share: the terminal a coding task's tile carries, and the dot that says
 * something waits on you.
 */
import { cn } from "../lib/utils";

/** The terminal mark a coding task's tile carries. */
export function TerminalIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="4 17 10 11 4 5" />
      <line x1="12" y1="19" x2="20" y2="19" />
    </svg>
  );
}

/**
 * The one mark of something waiting on you: a small yellow dot. Never a fill or a label: the words beside it
 * say what waits, and the dot only says that it does.
 */
export function AttentionDot({ className }: { className?: string }) {
  return <span aria-hidden data-attention-dot className={cn("size-2 shrink-0 rounded-full bg-attention", className)} />;
}
