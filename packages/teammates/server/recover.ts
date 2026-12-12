/**
 * Going back after a change that stops the server from starting. Each start that builds records the
 * folder's settings file as it was (`<dataRoot>/last-good.json`); a start that fails after a change
 * puts that text back with {@link recoverFromFailedStart}. Only the settings: the failure itself is
 * the app kit's to record (`createAppCli`'s `start`), and the Settings screen reads it from there.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FLOW_STATE_DIR, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { atomicWriteFile } from "@flow-state-dev/engine/host";

/** What the server last started with, in the app's data root. */
const LAST_GOOD_FILE = "last-good.json";

interface LastGood {
  /** `.flow-state/settings.json`'s text. */
  readonly settings: string;
  readonly at: string;
}

const settingsFile = (workingRoot: string) => join(workingRoot, FLOW_STATE_DIR, SETTINGS_FILE);

const settingsText = (workingRoot: string): string | null => {
  const file = settingsFile(workingRoot);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
};

/** Record that the server started from the folder's settings as they are. */
export async function recordGoodStart(workingRoot: string, dataRoot: string): Promise<void> {
  const settings = settingsText(workingRoot);
  if (settings === null) return;
  const good: LastGood = { settings, at: new Date().toISOString() };
  mkdirSync(dataRoot, { recursive: true });
  await atomicWriteFile(join(dataRoot, LAST_GOOD_FILE), `${JSON.stringify(good, null, 2)}\n`);
}

/**
 * After a start failed: put the folder's settings back to the last good start's. Returns whether they
 * changed, so starting again could work; with no good start recorded, or nothing to undo, it changes
 * nothing.
 */
export async function recoverFromFailedStart(workingRoot: string, dataRoot: string): Promise<boolean> {
  const goodFile = join(dataRoot, LAST_GOOD_FILE);
  if (!existsSync(goodFile)) return false;
  let good: LastGood;
  try {
    good = JSON.parse(readFileSync(goodFile, "utf8")) as LastGood;
  } catch {
    return false;
  }
  if (typeof good.settings !== "string" || good.settings === settingsText(workingRoot)) return false;
  await atomicWriteFile(settingsFile(workingRoot), good.settings);
  return true;
}
