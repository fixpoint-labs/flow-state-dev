/**
 * Ending a process group: the one stop every caller that starts a command in
 * a group of its own uses. The host's processes (`./processes`) and the local
 * bash sandbox in `@flow-state-dev/tools` both stop theirs here.
 *
 * A group is sent SIGTERM, so a server can close its sockets and flush its
 * log, then SIGKILL if any of it is still there after the grace. A process
 * that left the group (`setsid`, a daemon) is not reached; nothing here
 * follows it.
 */

/** How long a group has to end after SIGTERM before it is sent SIGKILL, by default. */
export const STOP_GRACE_MS = 2_000;

/** How often a stopping group is checked for. */
const STOP_POLL_MS = 50;

/**
 * Send `signal` to process group `pgid` (`0` only checks it is there).
 *
 * @returns `false` when the group no longer exists (or can't be signalled).
 */
export function signalProcessGroup(pgid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch {
    return false;
  }
}

/** How long a group sent SIGKILL is waited on to be gone. */
const KILL_WAIT_MS = 1_000;

/**
 * End every group in `pgids`: SIGTERM to each, then SIGKILL to any still
 * there after `graceMs` (default {@link STOP_GRACE_MS}). Resolves once each
 * is gone, or a moment after its SIGKILL. A group already gone is skipped.
 */
export async function stopProcessGroups(pgids: Iterable<number>, options: { graceMs?: number } = {}): Promise<void> {
  let live = [...pgids].filter((pgid) => signalProcessGroup(pgid, "SIGTERM"));
  live = await whileLive(live, options.graceMs ?? STOP_GRACE_MS);
  for (const pgid of live) signalProcessGroup(pgid, "SIGKILL");
  await whileLive(live, KILL_WAIT_MS);
}

/** Wait up to `ms` for the groups to end; the ones still there. */
async function whileLive(pgids: number[], ms: number): Promise<number[]> {
  let live = pgids;
  const deadline = Date.now() + ms;
  while (live.length > 0 && Date.now() < deadline) {
    await new Promise<void>((done) => setTimeout(done, STOP_POLL_MS));
    live = live.filter((pgid) => signalProcessGroup(pgid, 0));
  }
  return live;
}
