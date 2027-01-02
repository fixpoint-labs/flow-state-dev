import { createContext, useContext } from "react";
import { cn } from "../lib/utils";

/** A line's clock time, "3:56 PM", in the reader's locale; nothing for a line with no time. */
export function clockTime(ts: number | null | undefined): string | undefined {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return undefined;
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** A line's clock time beside its words, or nothing for one with no time. */
export function LineTime({ ts }: { ts: number | null | undefined }) {
  const at = clockTime(ts);
  return at === undefined ? null : (
    <time dateTime={new Date(ts!).toISOString()} className="shrink-0 font-mono text-xs text-text-3">
      {at}
    </time>
  );
}

/** When the line around it was said, in a plugin's chat. Absent everywhere else. */
export const SaidAt = createContext<number | undefined>(undefined);

/**
 * When the line around it was said: in sight where the chat marks the line `data-timed`, and on any other
 * line once that is pointed at. It keeps its place either way, so nothing moves.
 */
export function SaidTime({ className }: { className?: string }) {
  const ts = useContext(SaidAt);
  const at = clockTime(ts);
  return at === undefined ? null : (
    <time
      dateTime={new Date(ts!).toISOString()}
      data-part="time"
      className={cn("shrink-0 text-xs whitespace-nowrap text-text-3 tabular-nums opacity-0 transition-opacity group-hover/line:opacity-100 group-data-timed/line:opacity-100", className)}
    >
      {at}
    </time>
  );
}
