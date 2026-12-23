/** The night as a strip of sky: dusk while the tray fills, dark while jobs run, dawn when the last is in. One star per finished job, at the hour it finished. */
import type { ReactNode } from "react";
import { isMoving, type Night, type Seen, skyOf } from "./rules";

export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const HEIGHTS = [34, 62, 20, 50, 28, 66, 42, 14];

export function Sky({ night, seen, now, children }: { night: Night; seen: readonly Seen[]; now: number; children: ReactNode }) {
  const sky = skyOf(night, seen);
  const ended = seen.filter((one) => one.at !== null && !isMoving(one.is));
  const from = night.startedAt ?? now;
  const to = Math.max(from + 60_000, sky === "night" ? now : 0, ...ended.map((one) => one.at!));
  return (
    <header className="ns-sky" data-sky={sky}>
      <i data-of="dusk" />
      <i data-of="night" />
      <i data-of="dawn" />
      <div className="ns-sky-words">{children}</div>
      <div className="ns-heaven" aria-hidden>
        <b className="ns-moon" />
        <b className="ns-sun" />
        {ended.map((one) => (
          <span key={`${one.job.id} ${one.job.turn}`} className="ns-star" data-is={one.is} title={`${one.job.text}: ${clock(one.at!)}`} style={{ left: `${6 + (84 * (one.at! - from)) / (to - from)}%`, top: `${HEIGHTS[night.jobs.indexOf(one.job) % HEIGHTS.length]}%` }}>
            <svg viewBox="0 0 24 24">
              <path d="M12 1.5c1 6.6 3.9 9.5 10.5 10.5C15.9 13 13 15.9 12 22.5 11 15.9 8.1 13 1.5 12 8.1 11 11 8.1 12 1.500Z" />
            </svg>
          </span>
        ))}
      </div>
      <svg className="ns-hills" viewBox="0 0 720 60" preserveAspectRatio="none" aria-hidden>
        <path data-far d="M0 34C90 8 190 14 290 30S520 44 720 12V60H0Z" />
        <path d="M0 48C120 28 250 40 380 46S610 30 720 38V60H0Z" />
      </svg>
      <svg className="ns-house" viewBox="0 0 34 30" aria-hidden>
        <path d="M1 14 17 1l16 13v3h-3v13H4V17H1Z" />
        <rect className="ns-lamp" x="12" y="15" width="10" height="8" rx="1" />
      </svg>
      {night.startedAt === null ? null : (
        <div className="ns-hours" aria-hidden>
          <span>{clock(from)}</span>
          <span>{sky === "night" ? "Now" : clock(to)}</span>
        </div>
      )}
    </header>
  );
}
