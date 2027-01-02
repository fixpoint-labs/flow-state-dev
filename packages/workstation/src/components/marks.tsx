/**
 * Small marks the Workstation screens share: the terminal a coding task's tile carries, the dot and the *you*
 * pill that say something waits on you, and the count of new replies.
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

/** The highlighter's small *you* pill: the user needs to act. */
export function YouPill({ className }: { className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground", className)}>you</span>;
}

/** How many replies and failed turns you haven't read; nothing at none. */
export function UnreadCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span aria-label={`${count} unread`} className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1.5 font-mono text-xs font-semibold text-brand-foreground">
      {count}
    </span>
  );
}
