// FIX-3180, carrying FIX-3181's condition (c) pieces as agreed with FIX-3151 for FIX-3169; FIX-3191 D3.
/**
 * The last failed start of an app: what failed and when, kept in the app's
 * data folder so the next start's Settings screen can show it. Written by
 * `createAppCli`'s `start` when its runtime fails to come up, read by the
 * admin flow, and cleared by its `clearFailure` action once read. When the
 * start followed a restart, it also says which settings files were put back
 * to the last good start's (`last-good.ts`), and, when the start with them
 * failed too, that failure.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lastFailure, type LastFailureAnswer, type RolledBackFile } from "../../admin/contract";

const FILE = "last-failure.json";

function write(dataRoot: string, failure: LastFailureAnswer): void {
  mkdirSync(dataRoot, { recursive: true });
  writeFileSync(join(dataRoot, FILE), `${JSON.stringify(failure)}\n`);
}

/** Record that the start of the app whose data folder is `dataRoot` failed with `message`, replacing an earlier record. */
export function recordFailure(dataRoot: string, message: string, rolledBack?: RolledBackFile[]): void {
  write(dataRoot, { message, at: new Date().toISOString(), ...(rolledBack === undefined || rolledBack.length === 0 ? {} : { rolledBack }) });
}

/**
 * Record that the start with the settings put back failed with `message`, beside
 * the failure that put them back. With no such record, as {@link recordFailure}.
 */
export function recordRetryFailure(dataRoot: string, message: string): void {
  const first = readLastFailure(dataRoot);
  if (first?.rolledBack === undefined) return recordFailure(dataRoot, message);
  write(dataRoot, { ...first, retry: { message, at: new Date().toISOString() } });
}

/** The last failed start, or `null` when none is recorded or the record doesn't read. A record from before `rolledBack` reads without it. */
export function readLastFailure(dataRoot: string): LastFailureAnswer | null {
  const file = join(dataRoot, FILE);
  if (!existsSync(file)) return null;
  try {
    const parsed = lastFailure.safeParse(JSON.parse(readFileSync(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Forget the last failed start. */
export function clearLastFailure(dataRoot: string): void {
  rmSync(join(dataRoot, FILE), { force: true });
}
