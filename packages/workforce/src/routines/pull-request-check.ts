// FIX-2901.
/**
 * Whether anything checks a waiting task's pull request, how often, and when it
 * last did, as one line of words: what every host's pull-request wait shows
 * beside the wait, worded once so the hosts can't drift.
 *
 * Reads the `routines` view's answer ({@link ViewedRoutine}): the task's own
 * event routines (its follows) and each one's poll. *Checked* is when the
 * provider last answered the poll, changed or not; a webhook delivery is not a
 * check, so a follow with no poll shows no time. A zod-free leaf: safe in a
 * browser bundle (`@flow-state-dev/workforce/browser`).
 */
import type { ViewedRoutine } from "./listed-routine";

/** How a waiting task's pull request is checked, as {@link pullRequestCheck} reads it. */
export type PullRequestCheckStatus =
  /** Polled, and answered within two of its intervals. */
  | "checked"
  /** Polled, but its last answer (or, never answered, its start) is older than two intervals: the poller may have stopped. */
  | "late"
  /** Polled, and not answered yet, within two intervals of its start. */
  | "pending"
  /** The app polls, but this follow's poll is gone or off: it should be checked and isn't. */
  | "stopped"
  /** Followed, but the app doesn't poll: only a change pushed to it (a webhook) reaches it. */
  | "unscheduled"
  /** Its follow is paused. */
  | "paused"
  /** Nothing follows the task's pull request. */
  | "unfollowed";

/** One line: how it stands, and its words. */
export interface PullRequestCheck {
  readonly status: PullRequestCheckStatus;
  readonly text: string;
}

/** The `routines` view's event routines that follow for task `taskId`, live or paused. */
export function followsOfTask(routines: readonly ViewedRoutine[] | undefined, taskId: string): ViewedRoutine[] {
  return (routines ?? []).filter((routine) => "event" in routine.trigger && routine.follow?.taskId === taskId);
}

/** "just now", "3 min ago", "2 h ago", "4 d ago": an age in ms, never negative. */
export function ageInWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (60 * 24))} d ago`;
}

const every = (minutes: number) => (minutes === 60 ? "every hour" : `every ${minutes} min`);

/** One follow's line at `now`. */
function checkOf(follow: ViewedRoutine, now: number): PullRequestCheck {
  if (follow.paused) return { status: "paused", text: "Not checked automatically: paused. Send a message to check now" };
  const poll = follow.follow?.poll;
  if (poll === undefined) return { status: "unscheduled", text: "Not checked on a schedule" };
  if (poll === null) return { status: "stopped", text: "Not being checked: its scheduled check stopped" };
  const lateAfter = 2 * poll.everyMinutes * 60_000;
  if (poll.checkedAt === null) {
    // Never answered: late once two intervals have passed since the poll started, so a poll failing from its first fire shows.
    const late = poll.since !== undefined && now - Date.parse(poll.since) > lateAfter;
    return { status: late ? "late" : "pending", text: `Not checked yet · ${every(poll.everyMinutes)}${late ? " · late" : ""}` };
  }
  // The browser's clock may run behind the server's: the age is clamped at zero.
  const age = now - Date.parse(poll.checkedAt);
  const late = age > lateAfter;
  return { status: late ? "late" : "checked", text: `Checked ${ageInWords(age)} · ${every(poll.everyMinutes)}${late ? " · late" : ""}` };
}

/** Which line wins when a task has more than one follow: the one that most needs a look. */
const RANK: readonly PullRequestCheckStatus[] = ["stopped", "late", "pending", "checked", "unscheduled", "paused", "unfollowed"];

/**
 * The line for a task waiting on its pull request, from its follows
 * ({@link followsOfTask}) at `now`. A task reads only its own follows: one poll
 * serves all of a user's follows on a pull request, so a paused follow reads
 * paused, never another follow's time. With several live follows (several pull
 * requests), the one that most needs a look; a live one beats a paused one.
 */
export function pullRequestCheck(follows: readonly ViewedRoutine[], now: number): PullRequestCheck {
  if (follows.length === 0) return { status: "unfollowed", text: "Not checked automatically: send a message to check now" };
  return follows.map((follow) => checkOf(follow, now)).sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status))[0]!;
}

/** How often a line drawn at `now` should be drawn again so its age keeps up: every 15 seconds. */
export const PULL_REQUEST_CHECK_TICK_MS = 15_000;
