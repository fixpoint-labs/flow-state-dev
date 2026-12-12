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

/** One settings file a failed restart put back. Names its settings, never their values. */
export interface RolledBackFile {
  /** Whose file: the user's or the folder's. */
  readonly scope: "user" | "folder";
  /** The settings file put back. */
  readonly file: string;
  /** The settings that differ between the text that failed and the one put back; `null`: the whole file (one side isn't a JSON object). */
  readonly settings: string[] | null;
  /** When the start that read the text put back came up, as an ISO timestamp. */
  readonly lastGoodAt: string;
  /** Where the text that failed is kept, beside the file's last-good record. */
  readonly failedCopy: string;
}

/** One failed start. */
export interface LastFailure {
  readonly message: string;
  /** When, as an ISO timestamp. */
  readonly at: string;
  /** The settings files put back after it; absent when nothing was. */
  readonly rolledBack?: RolledBackFile[];
  /** The start with the settings put back, when it failed too. */
  readonly retry?: { readonly message: string; readonly at: string };
}

const FILE = "last-failure.json";

function write(dataRoot: string, failure: LastFailure): void {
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

function isRolledBackFile(value: unknown): value is RolledBackFile {
  const v = value as Partial<RolledBackFile> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    (v.scope === "user" || v.scope === "folder") &&
    typeof v.file === "string" &&
    (v.settings === null || (Array.isArray(v.settings) && v.settings.every((s) => typeof s === "string"))) &&
    typeof v.lastGoodAt === "string" &&
    typeof v.failedCopy === "string"
  );
}

/** The last failed start, or `null` when none is recorded or the record doesn't read. A record from before `rolledBack` reads without it. */
export function readLastFailure(dataRoot: string): LastFailure | null {
  const file = join(dataRoot, FILE);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<LastFailure>;
    if (typeof raw.message !== "string" || typeof raw.at !== "string") return null;
    const rolledBack = Array.isArray(raw.rolledBack) ? raw.rolledBack.filter(isRolledBackFile) : [];
    const retry = raw.retry;
    return {
      message: raw.message,
      at: raw.at,
      ...(rolledBack.length === 0 ? {} : { rolledBack }),
      ...(typeof retry?.message === "string" && typeof retry.at === "string" ? { retry: { message: retry.message, at: retry.at } } : {}),
    };
  } catch {
    return null;
  }
}

/** Forget the last failed start. */
export function clearLastFailure(dataRoot: string): void {
  rmSync(join(dataRoot, FILE), { force: true });
}
