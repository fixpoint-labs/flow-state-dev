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
