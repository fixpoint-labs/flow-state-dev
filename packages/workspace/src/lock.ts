/**
 * A lock on disk, so that two holders — in one process or in two — that share
 * a directory never work in one place at the same time.
 *
 * Two kinds of holder use it. A workspace host holds one while it provisions a
 * place or touches a clone, and REFRESHES it while it works (`heartbeatMs`): a
 * provision has no fixed deadline, so its lock is stale once its holder stopped
 * refreshing it, which is what a process that died does. A caller whose work
 * says when it is alive refreshes the lock itself, as that work goes
 * (`refreshLock`; harness-manager's checkout lease does on its run's events),
 * and sizes `staleAfterMs` past the longest a live holder goes between
 * refreshes.
 *
 * - **Acquiring is atomic**: an `O_EXCL` create either wins or does not.
 * - **Contention waits rather than fails**, up to `waitMs`. Two provisions of
 *   one place are ordinary, and failing one would spend a run's attempt on a
 *   lock.
 * - **A stale lock is taken only if it is still the one that was judged**
 *   (inode and bytes, re-read just before the unlink), and taking it only
 *   clears the path — the taker then competes for the `O_EXCL` create like
 *   any other waiter. Remove-then-create would let two waiters that judged one
 *   stale lock each remove the other's fresh one.
 * - **Release removes only this acquisition's lock**, by the token written in
 *   it, so a holder that overran and was displaced cannot free its
 *   replacement's lock. Compare-then-unlink is two syscalls, not one; a lock
 *   could change hands between them. That residual is narrow (a holder must
 *   release and another acquire between two adjacent syscalls) and is not
 *   closed here.
 * - **A permanent read failure is raised, not spun on.** Only a lock that
 *   vanished between the failed create and the read is retried at once.
 * - **A holder whose process is gone is dead at once**, without waiting out
 *   `staleAfterMs`. The lock names its process by host, pid namespace, pid and
 *   that pid's start time; a pid is judged only where it means the same
 *   process (the host and pid namespace that wrote it), and only a pid that is
 *   gone, or now names a process started at another time (pids are reused),
 *   counts as dead. Anything it can't judge (another host or namespace, a lock
 *   in the old shape, no `ps`) falls back to the age rule.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname } from "node:path";
import { GIT_TIMEOUT_MS } from "./exec";

/** How a lock is waited on and judged. */
export interface LockBounds {
  /** How long to wait for a live holder before failing. */
  waitMs: number;
  /** How often to re-check a held lock. */
  pollMs: number;
  /** A lock not refreshed for this long belongs to a holder that is gone. */
  staleAfterMs: number;
  /**
   * How often a holder refreshes its lock, well under `staleAfterMs`. Absent:
   * never, and `staleAfterMs` has to outlast the longest legitimate hold.
   */
  heartbeatMs?: number;
}

/** How one acquisition waits. All optional. */
export interface AcquireOptions {
  /** Who holds it, written into the lock file for a person reading it. */
  owner?: string;
  /** The clock. Injectable so a wait's arithmetic can be tested. */
  now?: () => number;
  /**
   * Stop waiting when this aborts. Checked before the first create and woken
   * by the sleep itself, so a cancelled waiter neither takes the lock nor
   * waits out a poll interval. Interrupting the wait is safe: nothing has
   * been made yet.
   */
  signal?: AbortSignal;
  /** What the lock guards, for the error a waiter gives up with. Defaults to the lock's path. */
  what?: string;
  /**
   * Called once, the first time the lock is found held by a live holder, with
   * what the lock file says about that holder — so a caller can say what it
   * is waiting on. Never called when the lock is free or its holder is dead.
   */
  onHeld?: (holder: LockHolder) => void;
}

/** What a lock file says about who holds it. Every field is absent on a lock that didn't write it. */
export interface LockHolder {
  owner?: string;
  pid?: number;
  /** The host the holder ran on. */
  host?: string;
  /** The holder's pid namespace (Linux's `/proc/self/ns/pid`); absent where there is none to read. */
  pidNamespace?: string;
  /** When the holder's process started, as `ps` reports it. */
  started?: string;
  /** When the lock was taken, in ms. */
  at?: number;
}

/**
 * The host's bounds. The wait outlasts a provision's git calls run back to
 * back, each at its own timeout, so a waiter fails only on a holder that is
 * wedged rather than slow.
 */
export const HOST_LOCK_BOUNDS: LockBounds = {
  waitMs: 8 * GIT_TIMEOUT_MS,
  pollMs: 50,
  staleAfterMs: 60_000,
  heartbeatMs: 10_000,
};

/**
 * A held lock. Hand it to `releaseLock` on every exit.
 *
 * `path` and `token` are plain values, so a holder can write them down (a
 * run's own state, say) and release from there; the token is what tells this
 * acquisition's lock from an identical-looking one a replacement made.
 */
export interface LockLease {
  /** The lock file. */
  path: string;
  /** Written into the lock file; unique to this acquisition. */
  token: string;
  /** Stops the refresh, when there is one. */
  timer?: ReturnType<typeof setInterval>;
}

/**
 * Wait `ms`, or until `signal` aborts, whichever is first. Resolves either
 * way; the caller checks the signal. An already-aborted signal returns at
 * once, since `abort` never replays for a listener armed after it fired.
 */
export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });

/** Wait for, and take, the lock at `path`. */
export async function acquireLock(
  path: string,
  bounds: LockBounds = HOST_LOCK_BOUNDS,
  options: AcquireOptions = {},
): Promise<LockLease> {
  const { now = Date.now, signal, owner, onHeld } = options;
  const what = options.what ?? `the lock at ${path}`;
  const stopIfCancelled = (): void => {
    if (signal?.aborted !== true) return;
    throw new Error(
      `the wait for ${what} was cancelled before it took the lock. Stopping rather than ` +
        `taking a place whose work this caller can no longer use.`,
    );
  };
  stopIfCancelled();
  mkdirSync(dirname(path), { recursive: true });
  const deadline = now() + bounds.waitMs;
  let told = false;

  for (;;) {
    const taken = attempt(path, bounds, owner, now);
    if (taken === "again") continue;
    if (!("held" in taken)) {
      if (bounds.heartbeatMs === undefined) return taken;
      const timer = setInterval(() => refresh(path, taken.token), bounds.heartbeatMs);
      timer.unref();
      return { ...taken, timer };
    }
    if (!told && onHeld !== undefined) {
      told = true;
      onHeld(taken.held);
    }
    if (now() >= deadline) throw stillHeld(bounds, what, path);
    // Never past the deadline the caller was given.
    await sleep(Math.min(bounds.pollMs, deadline - now()), signal);
    stopIfCancelled();
  }
}

/**
 * Take the lock at `path` if it is free now, or `undefined` when a live holder
 * has it. Never waits: for a caller that does something else when the lock is
 * held, such as a read serving what it already has instead of fetching.
 *
 * A lock left by a holder that died counts as free, judged by the same stale
 * rule a waiting acquire uses, so a crash can't keep a try failing for ever.
 * The lease refreshes itself as an acquired one does; release it the same way.
 */
export function tryAcquireLock(
  path: string,
  bounds: LockBounds = HOST_LOCK_BOUNDS,
  options: Pick<AcquireOptions, "owner" | "now"> = {},
): LockLease | undefined {
  const { now = Date.now, owner } = options;
  mkdirSync(dirname(path), { recursive: true });
  for (;;) {
    const taken = attempt(path, bounds, owner, now);
    if (taken === "again") continue;
    if ("held" in taken) return undefined;
    if (bounds.heartbeatMs === undefined) return taken;
    const timer = setInterval(() => refresh(path, taken.token), bounds.heartbeatMs);
    timer.unref();
    return { ...taken, timer };
  }
}

/**
 * Run `operation` holding the lock at `path`, for a caller that can't wait
 * asynchronously (a host's synchronous startup). The wait blocks the thread,
 * so it is only for a lock held for milliseconds; `bounds.heartbeatMs` is
 * ignored, and `staleAfterMs` has to outlast the longest hold. Released on
 * every exit.
 */
export function withLockSync<T>(path: string, bounds: LockBounds, operation: () => T, what = `the lock at ${path}`): T {
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + bounds.waitMs;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const taken = attempt(path, bounds, undefined, Date.now);
    if (taken === "again") continue;
    if (!("held" in taken)) {
      try {
        return operation();
      } finally {
        releaseLock(taken);
      }
    }
    if (Date.now() >= deadline) throw stillHeld(bounds, what, path);
    Atomics.wait(pause, 0, 0, Math.max(1, Math.min(bounds.pollMs, deadline - Date.now())));
  }
}

/**
 * One try at the lock: taken, `"again"` when a stale lock was cleared or the
 * holder released between the create and the read, or `{ held }` by a live
 * holder.
 */
function attempt(
  path: string,
  bounds: LockBounds,
  owner: string | undefined,
  now: () => number,
): LockLease | "again" | { held: LockHolder } {
  const token = randomUUID();
  try {
    const record = {
      owner,
      token,
      pid: process.pid,
      host: hostname(),
      pidNamespace: OWN_PID_NAMESPACE,
      started: ownStart(),
      at: now(),
    };
    writeFileSync(path, JSON.stringify(record), { flag: "wx" });
    return { path, token };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }

  try {
    const victim = statSync(path);
    const held = readFileSync(path, "utf8");
    const holder = readHolder(held);
    if (now() - victim.mtimeMs > bounds.staleAfterMs || processGone(holder, now)) {
      const current = statSync(path);
      if (current.ino === victim.ino && readFileSync(path, "utf8") === held) rmSync(path, { force: true });
      return "again";
    }
    return { held: holder };
  } catch (error) {
    // Released between the failed create and the read: try again. Anything
    // else (a directory at the path, no permission) would fail the same way
    // on every pass, so it is raised rather than spun on.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "again";
  }
}

/** The holder a lock file names; empty for one that isn't a lock record (half-written, foreign). */
function readHolder(text: string): LockHolder {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const holder: LockHolder = {};
    if (typeof parsed.owner === "string") holder.owner = parsed.owner;
    if (typeof parsed.pid === "number") holder.pid = parsed.pid;
    if (typeof parsed.host === "string") holder.host = parsed.host;
    if (typeof parsed.pidNamespace === "string") holder.pidNamespace = parsed.pidNamespace;
    if (typeof parsed.started === "string") holder.started = parsed.started;
    if (typeof parsed.at === "number") holder.at = parsed.at;
    return holder;
  } catch {
    return {};
  }
}

/**
 * Whether the process a lock names is certainly gone: written on this host and
 * in this pid namespace (a container on the same host, or `unshare --pid`,
 * sees other pids under one hostname), and its pid is not running, or is running a process started at another
 * time. Anything it can't tell is alive, which leaves the lock to the age
 * rule — taking a live holder's lock puts two runs in one checkout, while
 * waiting on a dead one only costs time.
 */
function processGone(holder: LockHolder, now: () => number): boolean {
  if (holder.pid === undefined || holder.host !== hostname()) return false;
  if (holder.pidNamespace !== OWN_PID_NAMESPACE) return false;
  try {
    process.kill(holder.pid, 0);
  } catch (error) {
    // EPERM: the pid runs, as another user. Only "no such process" is gone.
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
  if (holder.started === undefined) return false;
  // `kill` above is cheap and catches the exit; `ps` is a process spawn, so a
  // holder already seen alive with this start time is re-read at most once a
  // second rather than on every 50ms poll. Missing a pid reused inside that
  // second only means the next read, or the age rule, frees the lock.
  const key = `${holder.pid}:${holder.started}`;
  const seen = seenAlive.get(key);
  if (seen !== undefined && now() - seen < 1_000) return false;
  const started = startOf(holder.pid);
  if (started === undefined || started === holder.started) {
    if (seenAlive.size > 256) seenAlive.clear();
    seenAlive.set(key, now());
    return false;
  }
  return true;
}

/** This process's pid namespace, or `undefined` off Linux, where every process on the host shares one. */
const OWN_PID_NAMESPACE: string | undefined = (() => {
  try {
    return readlinkSync("/proc/self/ns/pid");
  } catch {
    return undefined;
  }
})();

/**
 * `ps`'s environment, the same for every reader: `lstart` prints local time
 * with named weekdays and months, so a holder and a waiter with different
 * `TZ` or locale would read one process's start differently and call a live
 * holder reused. The system `ps`, not whatever `PATH` finds first.
 */
const PS_ENV = { TZ: "UTC", LC_ALL: "C", PATH: "/usr/bin:/bin" };

/** When a holder was last read alive by `ps`, by pid and start time. */
const seenAlive = new Map<string, number>();

let ownStarted: string | undefined | null = null;
/** This process's start time, read once, the same way a waiter reads a holder's. */
function ownStart(): string | undefined {
  if (ownStarted === null) ownStarted = startOf(process.pid);
  return ownStarted;
}

/**
 * When `pid` started, as `ps` prints it (`lstart`, to the second, in UTC and
 * the C locale; the same format on Linux and macOS), or `undefined` when it
 * can't be read. Only compared with another reading of the same kind, never
 * parsed.
 */
function startOf(pid: number): string | undefined {
  try {
    const out = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: PS_ENV,
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out === "" ? undefined : out;
  } catch {
    return undefined;
  }
}

/** The error a waiter gives up with. */
function stillHeld(bounds: LockBounds, what: string, path: string): Error {
  return new Error(
    `waited ${bounds.waitMs}ms for ${what} and it is still held. Treating that as a ` +
      `wedged holder rather than ordinary contention; if nothing holds it, remove ${path}.`,
  );
}

/** Release a lock this acquisition holds. Never removes another taker's. Idempotent. */
export function releaseLock(lease: LockLease): void {
  if (lease.timer !== undefined) clearInterval(lease.timer);
  if (holds(lease.path, lease.token)) rmSync(lease.path, { force: true });
}

// FIX-2794.
/**
 * Mark a held lock live now, for a holder that refreshes it as its own work
 * goes rather than on a timer. Touches nothing that isn't this acquisition's
 * (a lock released, or taken over since), and never throws.
 */
export function refreshLock(lease: Pick<LockLease, "path" | "token">): void {
  refresh(lease.path, lease.token);
}

/** Mark the lock live, if it is still this acquisition's. */
function refresh(path: string, token: string): void {
  if (!holds(path, token)) return;
  try {
    const now = new Date();
    utimesSync(path, now, now);
  } catch {
    // Gone between the read and the touch; nothing of ours to keep alive.
  }
}

function holds(path: string, token: string): boolean {
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { token?: unknown }).token === token;
  } catch {
    return false;
  }
}
