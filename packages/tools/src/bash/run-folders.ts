// FIX-1287.
/**
 * How long a `run` workspace lives: its folder goes when its request ends.
 *
 * `run` is one folder per request, so unlike `session`, `user` and `org`, whose
 * folders are reused and kept on purpose, its folder count grows with traffic.
 * Three pieces keep it bounded, and none of them touches any other scope:
 *
 * - **A lease.** While a request uses its folder it holds a refreshing lock
 *   beside it (`<folder>.lock`). A live lease is what says "this request is
 *   alive", across processes, so nothing else removes the folder under it.
 * - **A ledger entry.** One small file per folder, under
 *   `<data root>/workspaces/run-ledger/`, holding the folder's full scope key
 *   (tenant, request id, incarnation). It is the only list the sweep reads.
 * - **Removal at request end.** A request-end hook removes the folder once the
 *   request's last background work has drained. A request that suspends keeps
 *   its folder (its resume is the same request) and marks its entry suspended.
 *
 * The start-up sweep removes a folder only when its ledger entry names it, its
 * lease is stale (the process that held it died) and it is not suspended. It
 * never lists `<data root>/workspaces/run/`: every tenant's folders share that
 * parent, and a folder the sweep cannot name from a ledger entry is not its to
 * remove. Each folder's path is rebuilt from its entry with `scopeFolder`, so
 * the sweep removes exactly what a request with that key would have used.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { onRequestEnded } from "@flow-state-dev/core/internal";
import {
  acquireLock,
  frameComponents,
  releaseLock,
  scopeComponents,
  scopeFolder,
  tryAcquireLock,
  type LockBounds,
  type LockLease,
  type ScopePrincipal,
  workspacesRoot,
} from "@flow-state-dev/workspace";

/**
 * A lease is refreshed every 10 seconds and judged dead after a minute
 * without one. The wait covers a sweep that holds a dead request's lease while
 * it removes the folder.
 */
const LEASE_BOUNDS: LockBounds = { waitMs: 60_000, pollMs: 50, staleAfterMs: 60_000, heartbeatMs: 10_000 };

/** The sweep holds a lease only while it removes one folder, so it never refreshes it. */
const SWEEP_BOUNDS: LockBounds = { waitMs: 0, pollMs: 50, staleAfterMs: LEASE_BOUNDS.staleAfterMs };

/** What a ledger entry records: the request's scope key, and whether it is parked. */
interface LedgerEntry {
  tenantId?: string;
  requestId: string;
  requestIncarnation?: string;
  /** Set when the request suspended: its resume will use the folder again. */
  suspended?: true;
}

/** A folder this process holds the lease of. */
interface HeldFolder {
  folder: string;
  ledger: string;
  entry: LedgerEntry;
  lease: LockLease;
  /** Whether a request-end hook will remove the folder. */
  endHooked: boolean;
}

/** Leases this process holds, by ledger path (one per root and scope key). */
const held = new Map<string, Promise<HeldFolder>>();

/** One start-up sweep per root per process. */
const sweeps = new Map<string, Promise<string[]>>();

function ledgerDirectory(root: string): string {
  return path.join(workspacesRoot(root), "run-ledger");
}

/**
 * The ledger file for a scope key: a full SHA-256 of the framed key, so two
 * keys never share an entry.
 */
function ledgerPath(root: string, principal: ScopePrincipal): string {
  return ledgerPathOf(root, entryFor(principal));
}

function ledgerPathOf(root: string, entry: LedgerEntry): string {
  const key = frameComponents(scopeComponents("request", principalOf(entry)));
  return path.join(ledgerDirectory(root), `${createHash("sha256").update(key).digest("hex")}.json`);
}

function entryFor(principal: ScopePrincipal): LedgerEntry {
  return {
    ...(principal.tenantId !== undefined ? { tenantId: principal.tenantId } : {}),
    requestId: principal.requestId,
    ...(principal.requestIncarnation !== undefined ? { requestIncarnation: principal.requestIncarnation } : {}),
  };
}

/** The principal an entry stands for, as far as the request scope reads one. */
function principalOf(entry: LedgerEntry): ScopePrincipal {
  return {
    requestId: entry.requestId,
    requestIncarnation: entry.requestIncarnation,
    tenantId: entry.tenantId,
    // Not a component of the request scope; present only to fill the type.
    sessionId: "",
  };
}

/** The folder an entry names, built as the request that wrote it built it. */
function folderOf(root: string, entry: LedgerEntry): string {
  return scopeFolder(root, "request", principalOf(entry));
}

const leasePath = (folder: string): string => `${folder}.lock`;

/** An entry read back, or `undefined` when it is gone or is not one this module wrote. */
async function readEntry(file: string): Promise<LedgerEntry | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(file, "utf-8"));
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object") return undefined;
  const value = parsed as Record<string, unknown>;
  const optionalString = (v: unknown) => v === undefined || typeof v === "string";
  if (typeof value.requestId !== "string") return undefined;
  if (!optionalString(value.tenantId) || !optionalString(value.requestIncarnation)) return undefined;
  return value as unknown as LedgerEntry;
}

async function writeEntry(file: string, entry: LedgerEntry): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(entry));
  await fs.rename(temp, file);
}

/**
 * Remove a folder, its ledger entry, then its lease, and the request id's
 * directory above it when nothing else is in it (another incarnation of the
 * same id keeps it). Called only while holding the folder's lease.
 */
async function removeFolder(folder: string, ledger: string, lease: LockLease): Promise<void> {
  try {
    await fs.rm(folder, { recursive: true, force: true });
    await fs.rm(ledger, { force: true });
  } finally {
    releaseLock(lease);
  }
  await fs.rmdir(path.dirname(folder)).catch(() => {});
}

/**
 * Hold the lease of the `run` folder `principal` names, and record it in the
 * ledger, before the folder is used. Idempotent per request: a second call (a
 * sandbox rebuilt after an idle release) returns the lease already held.
 *
 * Registers the request-end hook that removes the folder. `beforeRemove` runs
 * first, to release the sandbox working in it.
 */
export async function holdRunFolder(
  ctx: object,
  root: string,
  principal: ScopePrincipal,
  beforeRemove: () => Promise<void>,
): Promise<void> {
  const ledger = ledgerPath(root, principal);
  const existing = held.get(ledger);
  if (existing) {
    await existing;
    return;
  }
  const holding = (async (): Promise<HeldFolder> => {
    const entry = entryFor(principal);
    const folder = folderOf(root, entry);
    const lease = await acquireLock(leasePath(folder), LEASE_BOUNDS, {
      owner: "bash run workspace",
      what: `the run workspace at ${folder}`,
    });
    try {
      await writeEntry(ledger, entry);
    } catch (error) {
      releaseLock(lease);
      throw error;
    }
    const record: HeldFolder = { folder, ledger, entry, lease, endHooked: false };
    record.endHooked = onRequestEnded(ctx, async (ending) => {
      await beforeRemove();
      await endRunFolder(ledger, ending.status === "suspended");
    });
    return record;
  })();
  held.set(ledger, holding);
  try {
    await holding;
  } catch (error) {
    held.delete(ledger);
    throw error;
  }
}

/**
 * Remove the request's folder now, for a caller releasing the sandbox, when
 * no request-end hook will (a context the engine did not build). A request
 * the hook covers is left to it: the hook runs after the request's background
 * work, which may still use the folder.
 */
export async function releaseRunFolder(root: string, principal: ScopePrincipal): Promise<void> {
  const ledger = ledgerPath(root, principal);
  const holding = held.get(ledger);
  if (!holding) return;
  const record = await holding.catch(() => undefined);
  if (!record || record.endHooked) return;
  await endRunFolder(ledger, false);
}

/**
 * The request is over (`suspended: false`): remove its folder. Or it parked
 * (`suspended: true`): keep the folder for its resume, mark its entry so the
 * sweep leaves it, and let the lease go. Best-effort: errors are logged.
 */
async function endRunFolder(ledger: string, suspended: boolean): Promise<void> {
  const holding = held.get(ledger);
  if (!holding) return;
  held.delete(ledger);
  const record = await holding.catch(() => undefined);
  if (!record) return;
  try {
    if (suspended) {
      // The mark is what keeps the sweep off a parked folder once the lease
      // goes, so the lease goes only after the mark is written. A failed write
      // keeps the lease (and the folder) until this process exits.
      await writeEntry(ledger, { ...record.entry, suspended: true });
      releaseLock(record.lease);
      return;
    }
    await removeFolder(record.folder, ledger, record.lease);
  } catch (err) {
    console.warn(`[bash] could not remove the run workspace at ${record.folder}:`, (err as Error).message);
  }
}

/**
 * Remove the `run` folders of requests that died without ending: each entry in
 * the ledger whose lease is stale and which is not suspended. A live request's
 * folder, in this process or another, holds a fresh lease and is left alone.
 *
 * @returns the folders removed.
 */
export async function sweepRunFolders(root: string): Promise<string[]> {
  const directory = ledgerDirectory(root);
  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const ledger = path.join(directory, name);
    const seen = await readEntry(ledger);
    if (!seen) continue;
    const folder = folderOf(root, seen);
    // The ledger name must be this key's own, or the entry is not one a
    // request wrote: never remove a folder an entry merely claims.
    if (ledgerPathOf(root, seen) !== ledger) continue;
    const lease = tryAcquireLock(leasePath(folder), SWEEP_BOUNDS, { owner: "bash run workspace sweep" });
    if (!lease) continue;
    // Read again under the lease: the request may have ended, or parked,
    // between the first read and taking it.
    const entry = await readEntry(ledger);
    if (!entry || entry.suspended) {
      releaseLock(lease);
      continue;
    }
    try {
      await removeFolder(folder, ledger, lease);
      removed.push(folder);
    } catch (err) {
      console.warn(`[bash] could not sweep the run workspace at ${folder}:`, (err as Error).message);
    }
  }
  return removed;
}

/** Run the start-up sweep for `root` once in this process, in the background. */
export function sweepRunFoldersOnce(root: string): Promise<string[]> {
  let sweep = sweeps.get(root);
  if (!sweep) {
    sweep = sweepRunFolders(root).catch((err: unknown) => {
      console.warn(`[bash] the run workspace sweep failed:`, (err as Error).message);
      return [];
    });
    sweeps.set(root, sweep);
  }
  return sweep;
}
