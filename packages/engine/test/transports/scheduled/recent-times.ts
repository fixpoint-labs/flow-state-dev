/**
 * Scheduled times for tests that fire through the endpoint: a time more than
 * one period behind the latest due one is stale and runs nothing, and the
 * endpoint reads the clock on every fire. A test file pins the clock first
 * ({@link pinClock}), so the times it computes at load stay the latest due
 * ones for the first half hour of the run instead of going stale when the run
 * crosses the top of an hour or a month.
 */
import { afterAll, vi } from "vitest";
import { latestScheduledTime } from "@flow-state-dev/core/internal";

/** Mid-month and mid-hour, so a file's run reaches the next hourly time only after half an hour. */
const PINNED_AT = new Date("2026-06-15T12:30:00.000Z");

/**
 * Pins `Date` to {@link PINNED_AT} for this test file, still advancing in real
 * time (so the pin holds for the first half hour of the run), and restores
 * the real clock after the file. Call at module level,
 * before {@link recentTimes}.
 */
export function pinClock(): void {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(PINNED_AT);
  afterAll(() => {
    vi.useRealTimers();
  });
}

/** The latest scheduled time of `cron` already due on the pinned clock, then the one before it, as ISO strings. */
export function recentTimes(cron: string, timezone = "UTC"): { latest: string; previous: string } {
  if (!vi.isFakeTimers()) throw new Error("recentTimes reads a pinned clock: call pinClock() first");
  const latest = latestScheduledTime(cron, timezone, Date.now());
  const previous = latest === null ? null : latestScheduledTime(cron, timezone, latest - 1);
  if (latest === null || previous === null) throw new Error(`"${cron}" has no recent scheduled times`);
  return { latest: new Date(latest).toISOString(), previous: new Date(previous).toISOString() };
}
