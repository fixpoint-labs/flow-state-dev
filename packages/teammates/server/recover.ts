/**
 * Going back after a change that stops the server from starting. Each time the server listens it
 * records the settings it started with (`.teammates/last-good.json`, the settings file's text). When
 * a restart after a change fails, the supervisor calls {@link recoverFromFailedStart}: the settings
 * go back to that text, and the failure is kept in `.teammates/last-failure.json` for the Settings
 * screen to say what happened. {@link folderFingerprint} is how the page knows a change waits for a
 * restart.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { ENV_FILE } from "./env-file.ts";
import { DATA_DIR, SETTINGS_FILE } from "./settings.ts";

/** What the server last started with, in the app folder's data folder. */
const LAST_GOOD_FILE = "last-good.json";

/** Where a start that failed after a change is recorded, for the page to show. */
const LAST_FAILURE_FILE = "last-failure.json";

interface LastGood {
  /** `teammates.json`'s text, or `null` when there was none. */
  readonly settings: string | null;
  readonly at: string;
}

/** A start that failed after a change, which Teammates undid. */
export interface LastFailure {
  readonly message: string;
  readonly at: string;
}

const settingsText = (appDir: string): string | null => {
  const file = join(appDir, SETTINGS_FILE);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
};

/** Record that the server started from the folder's settings as they are. */
export async function recordGoodStart(appDir: string): Promise<void> {
  const good: LastGood = { settings: settingsText(appDir), at: new Date().toISOString() };
  mkdirSync(join(appDir, DATA_DIR), { recursive: true });
  await atomicWriteFile(join(appDir, DATA_DIR, LAST_GOOD_FILE), `${JSON.stringify(good, null, 2)}\n`);
}

/**
 * After a restart failed with `message`: put the settings back to the last good start's, and record
 * the failure. Returns whether the settings changed, so starting again could work; with no good start
 * recorded, or nothing to undo, it changes nothing.
 */
export async function recoverFromFailedStart(appDir: string, message: string): Promise<boolean> {
  const goodFile = join(appDir, DATA_DIR, LAST_GOOD_FILE);
  if (!existsSync(goodFile)) return false;
  let good: LastGood;
  try {
    good = JSON.parse(readFileSync(goodFile, "utf8")) as LastGood;
  } catch {
    return false;
  }
  const failure: LastFailure = { message, at: new Date().toISOString() };
  await atomicWriteFile(join(appDir, DATA_DIR, LAST_FAILURE_FILE), `${JSON.stringify(failure, null, 2)}\n`);
  if (good.settings === settingsText(appDir)) return false;
  if (good.settings === null) rmSync(join(appDir, SETTINGS_FILE), { force: true });
  else await atomicWriteFile(join(appDir, SETTINGS_FILE), good.settings);
  return true;
}

/** The start failure the supervisor recorded, if any. */
export function readLastFailure(appDir: string): LastFailure | null {
  const file = join(appDir, DATA_DIR, LAST_FAILURE_FILE);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as LastFailure;
  } catch {
    return null;
  }
}

/**
 * What the server is built from, as one hash: `teammates.json` and `.env.local`. The server keeps the
 * one it started with; a different one now means a change waits for a restart.
 */
export function folderFingerprint(appDir: string): string {
  const hash = createHash("sha256");
  for (const name of [SETTINGS_FILE, ENV_FILE]) {
    const file = join(appDir, name);
    hash.update(`${name}\0${existsSync(file) ? readFileSync(file) : ""}\0`);
  }
  return hash.digest("hex");
}

/** Forget the recorded start failure: the person has read it. */
export function clearLastFailure(appDir: string): void {
  rmSync(join(appDir, DATA_DIR, LAST_FAILURE_FILE), { force: true });
}
