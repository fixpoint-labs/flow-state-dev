// FIX-3180, carrying FIX-3181's condition (c) pieces as agreed with FIX-3151 for FIX-3169.
/**
 * The last failed start of an app: what failed and when, kept in the app's
 * data folder so the next start's Settings screen can show it. Written by
 * `createAppCli`'s `start` when its runtime fails to come up, read by the
 * admin flow, and cleared by its `clearFailure` action once read.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One failed start. */
export interface LastFailure {
  readonly message: string;
  /** When, as an ISO timestamp. */
  readonly at: string;
}

const FILE = "last-failure.json";

/** Record that the start of the app whose data folder is `dataRoot` failed with `message`, replacing an earlier record. */
export function recordFailure(dataRoot: string, message: string): void {
  mkdirSync(dataRoot, { recursive: true });
  writeFileSync(join(dataRoot, FILE), `${JSON.stringify({ message, at: new Date().toISOString() } satisfies LastFailure)}\n`);
}

/** The last failed start, or `null` when none is recorded or the record doesn't read. */
export function readLastFailure(dataRoot: string): LastFailure | null {
  const file = join(dataRoot, FILE);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<LastFailure>;
    return typeof raw.message === "string" && typeof raw.at === "string" ? { message: raw.message, at: raw.at } : null;
  } catch {
    return null;
  }
}

/** Forget the last failed start. */
export function clearLastFailure(dataRoot: string): void {
  rmSync(join(dataRoot, FILE), { force: true });
}
