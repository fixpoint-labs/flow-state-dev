/**
 * The lock on disk that keeps two hosts — or two processes — sharing a root
 * from provisioning one place or one clone at the same time.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, refreshLock, releaseLock, tryAcquireLock, type LockBounds } from "../src/lock";
import { tempDir } from "./git-fixtures";

let dir: string;
let path: string;
const bounds: LockBounds = { waitMs: 2_000, pollMs: 10, staleAfterMs: 400, heartbeatMs: 50 };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  dir = tempDir("lock");
  path = join(dir, ".lock");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("one holder at a time", () => {
  it("makes a second taker wait until the first releases", async () => {
    const first = await acquireLock(path, bounds);
    let secondHeld = false;
    const second = acquireLock(path, bounds).then((lease) => {
      secondHeld = true;
      return lease;
    });

    await pause(100);
    expect(secondHeld).toBe(false);
    releaseLock(first);
    releaseLock(await second);
    expect(existsSync(path)).toBe(false);
  });

  it("keeps a live holder's lock past the stale bound, so it is never taken from under it", async () => {
    // The holder refreshes the lock while it works, so only a holder that
    // stopped — a process that died — ever looks stale.
    const first = await acquireLock(path, bounds);
    let secondHeld = false;
    const second = acquireLock(path, bounds).then((lease) => {
      secondHeld = true;
      return lease;
    });

    await pause(bounds.staleAfterMs * 2);
    expect(secondHeld).toBe(false);
    releaseLock(first);
    releaseLock(await second);
  });

  it("gives up after its wait bound rather than waiting forever", async () => {
    const first = await acquireLock(path, bounds);
    await expect(acquireLock(path, { ...bounds, waitMs: 100 })).rejects.toThrow(/still held/);
    releaseLock(first);
  });
});

describe("a holder that died", () => {
  it("has its lock taken once it is older than the stale bound", async () => {
    writeFileSync(path, JSON.stringify({ token: "a process that died" }));
    const old = (Date.now() - bounds.staleAfterMs * 2) / 1000;
    utimesSync(path, old, old);

    const lease = await acquireLock(path, bounds);
    expect(JSON.parse(readFileSync(path, "utf8")).token).toBe(lease.token);
    releaseLock(lease);
  });
});

describe("release", () => {
  it("never removes a lock another taker holds now", async () => {
    // A holder whose lock was taken as stale must not remove its successor's.
    const first = await acquireLock(path, bounds);
    rmSync(path);
    const second = await acquireLock(path, bounds);

    releaseLock(first);
    expect(existsSync(path)).toBe(true);
    releaseLock(second);
    expect(existsSync(path)).toBe(false);
  });
});

describe("one try, never a wait", () => {
  it("takes a free lock at once", () => {
    const lease = tryAcquireLock(path, bounds);
    expect(lease).toBeDefined();
    expect(existsSync(path)).toBe(true);
    releaseLock(lease!);
    expect(existsSync(path)).toBe(false);
  });

  it("answers undefined while a live holder has it, and leaves that lock alone", async () => {
    const first = await acquireLock(path, bounds);
    const held = readFileSync(path, "utf8");
    expect(tryAcquireLock(path, bounds)).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(held);
    releaseLock(first);
  });

  it("takes a lock left by a holder that died, under the same stale rule a wait uses", () => {
    writeFileSync(path, JSON.stringify({ token: "gone" }));
    const old = new Date(Date.now() - bounds.staleAfterMs * 3);
    utimesSync(path, old, old);
    const lease = tryAcquireLock(path, bounds);
    expect(lease).toBeDefined();
    expect(readFileSync(path, "utf8")).not.toContain("gone");
    releaseLock(lease!);
  });
});

// FIX-2794.
describe("a holder that refreshes its lock as its work goes", () => {
  const unrefreshed: LockBounds = { waitMs: 2_000, pollMs: 10, staleAfterMs: 400 };
  const aged = (ms: number) => {
    const then = new Date(Date.now() - ms);
    utimesSync(path, then, then);
  };

  it("keeps a lock live past the stale window: refreshed, a lock no timer touched is still held", async () => {
    const lease = await acquireLock(path, unrefreshed);
    aged(1_000);
    refreshLock(lease);
    expect(tryAcquireLock(path, unrefreshed)).toBeUndefined();
    releaseLock(lease);
  });

  it("never refreshes a lock that is no longer its own, so a replacement's lock goes stale on its own terms", async () => {
    const lease = await acquireLock(path, unrefreshed);
    aged(1_000);
    const replacement = tryAcquireLock(path, unrefreshed)!;
    expect(replacement).toBeDefined();
    aged(1_000);
    refreshLock(lease);
    // Still aged: the old holder's refresh didn't touch the replacement's lock.
    const taker = tryAcquireLock(path, unrefreshed);
    expect(taker).toBeDefined();
    releaseLock(taker!);
  });
});

// FIX-2995.
describe("a holder whose process is gone", () => {
  // Long enough that only a liveness judgement, never the age rule, can free
  // the lock inside one of these tests.
  const patient: LockBounds = { waitMs: 300, pollMs: 10, staleAfterMs: 60 * 60_000 };
  const deadPid = (): number => spawnSync(process.execPath, ["-e", ""]).pid!;
  /** A lock this process really wrote, then rewritten as `edit` says. */
  const leftBehind = async (edit: (record: Record<string, unknown>) => void): Promise<void> => {
    const lease = await acquireLock(path, patient, { owner: "task-1#1" });
    const record = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    releaseLock(lease);
    edit(record);
    writeFileSync(path, JSON.stringify(record));
  };

  it("has its lock taken at once when the process that wrote it has exited on this host", async () => {
    // A server stopped mid-run: its lock is fresh, its process is gone.
    await leftBehind((record) => {
      record.pid = deadPid();
    });
    const lease = await acquireLock(path, patient);
    expect(JSON.parse(readFileSync(path, "utf8")).token).toBe(lease.token);
    releaseLock(lease);
  });

  it("has its lock taken when its pid now names a different process, since pids are reused", async () => {
    await leftBehind((record) => {
      record.pid = process.pid;
      record.started = "a start time no live process has";
    });
    const lease = tryAcquireLock(path, patient);
    expect(lease).toBeDefined();
    releaseLock(lease!);
  });

  it("keeps waiting on a holder whose process is alive", async () => {
    await leftBehind(() => undefined);
    await expect(acquireLock(path, patient)).rejects.toThrow(/still held/);
  });

  it("keeps waiting on a lock written on another host, whose pids say nothing here", async () => {
    await leftBehind((record) => {
      record.pid = deadPid();
      record.host = "some-other-host";
    });
    await expect(acquireLock(path, patient)).rejects.toThrow(/still held/);
  });

  it("keeps waiting on a lock in the old shape, which names no host", async () => {
    writeFileSync(path, JSON.stringify({ owner: "old", token: "old", pid: deadPid(), at: Date.now() }));
    expect(tryAcquireLock(path, patient)).toBeUndefined();
  });

  it("tells a waiter who holds the lock, once, so a run can say what it is waiting on", async () => {
    const first = await acquireLock(path, patient, { owner: "task-1#1" });
    const seen: unknown[] = [];
    await expect(acquireLock(path, patient, { onHeld: (holder) => seen.push(holder) })).rejects.toThrow(/still held/);
    expect(seen).toEqual([expect.objectContaining({ owner: "task-1#1", pid: process.pid })]);
    releaseLock(first);
  });
});

// FIX-2995: what `ps` prints, and which pids `kill` sees, depend on more than the host.
describe("a holder judged from another environment on the same host", () => {
  const patient: LockBounds = { waitMs: 200, pollMs: 10, staleAfterMs: 60 * 60_000 };

  it("keeps waiting on a live holder whose start time was read under another timezone", async () => {
    const tz = process.env.TZ;
    try {
      process.env.TZ = "America/New_York";
      const lease = await acquireLock(path, patient, { owner: "a run in New York" });
      if (lease.timer !== undefined) clearInterval(lease.timer);
      process.env.TZ = "Asia/Tokyo";
      // Past the second a holder seen alive is trusted without a fresh `ps`.
      await pause(1_100);
      expect(tryAcquireLock(path, patient)).toBeUndefined();
      releaseLock(lease);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it.runIf(existsSync("/proc/self/ns/pid"))("keeps waiting on a lock written in another pid namespace, whose pids say nothing here", async () => {
    const lease = await acquireLock(path, patient, { owner: "a run in a container" });
    const record = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    releaseLock(lease);
    expect(typeof record.pidNamespace).toBe("string");
    writeFileSync(path, JSON.stringify({ ...record, pid: spawnSync(process.execPath, ["-e", ""]).pid, pidNamespace: "pid:[1]" }));
    expect(tryAcquireLock(path, patient)).toBeUndefined();
  });
});
