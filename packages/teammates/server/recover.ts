/**
 * Going back after a change that stops the server from starting. Each time the server listens it
 * records what it started with (`.teammates/last-good.json`): the settings file's text and the kits
 * that ran. When a restart after a change fails, the supervisor calls {@link recoverFromFailedStart}:
 * the settings go back to that text, each kit that is new since is turned off, and the failure is
 * kept in `.teammates/last-failure.json` for the Settings screen to say what happened.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { LAST_FAILURE_FILE, type LastFailure } from "./admin-ops.ts";
import { DATA_DIR, SETTINGS_FILE, type Settings } from "./settings.ts";
import { KITS_DIR } from "./kits/manifest.ts";

/** What the server last started with, in the app folder's data folder. */
const LAST_GOOD_FILE = "last-good.json";

interface LastGood {
  /** `teammates.json`'s text, or `null` when there was none. */
  readonly settings: string | null;
  /** The kits in `kits/` that ran. */
  readonly kits: readonly string[];
  readonly at: string;
}

const settingsText = (appDir: string): string | null => {
  const file = join(appDir, SETTINGS_FILE);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
};

/** Record that the server started from the folder as it is, running `kits` from `kits/`. */
export async function recordGoodStart(appDir: string, kits: readonly string[]): Promise<void> {
  const good: LastGood = { settings: settingsText(appDir), kits: [...kits], at: new Date().toISOString() };
  mkdirSync(join(appDir, DATA_DIR), { recursive: true });
  await atomicWriteFile(join(appDir, DATA_DIR, LAST_GOOD_FILE), `${JSON.stringify(good, null, 2)}\n`);
}

/**
 * After a restart failed with `message`: put the settings back to the last good start's, turn off
 * every kit in `kits/` that is new since, and record the failure. Returns whether anything changed,
 * so starting again could work; with no good start recorded, or nothing to undo, it changes nothing.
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
  let restored: Settings;
  try {
    restored = good.settings === null ? {} : (JSON.parse(good.settings) as Settings);
  } catch {
    return false;
  }
  const off = new Set(restored.disabledKits ?? []);
  const root = join(appDir, KITS_DIR);
  const now = existsSync(root) ? readdirSync(root).filter((name) => !name.startsWith(".") && lstatSync(join(root, name)).isDirectory()) : [];
  const added = now.filter((kit) => !good.kits.includes(kit) && !off.has(kit)).sort();
  const text = added.length === 0 ? good.settings : `${JSON.stringify({ ...restored, disabledKits: [...off, ...added].sort() }, null, 2)}\n`;
  const failure: LastFailure = { message, at: new Date().toISOString(), disabledKits: added };
  await atomicWriteFile(join(appDir, DATA_DIR, LAST_FAILURE_FILE), `${JSON.stringify(failure, null, 2)}\n`);
  if (text === settingsText(appDir)) return false;
  await atomicWriteFile(join(appDir, SETTINGS_FILE), text ?? "{}\n");
  return true;
}
