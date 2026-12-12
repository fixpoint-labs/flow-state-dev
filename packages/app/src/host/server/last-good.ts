// FIX-3191 (epic FIX-3165).
/**
 * The settings a start last came up with, and putting them back once after a
 * failed restart. Each good start records the text of every settings file it
 * read, each kept with its owner (D1): the folder's `.flow-state/settings.json`
 * in the folder's `data/<app>/last-good.json`, and on a one-person install the
 * user's `~/.flow-state/settings.json` in `~/.flow-state/data/<app>/last-good.json`,
 * never in the working folder. So a file goes back only from its own owner's
 * record, and an undo never moves folder bytes into user scope, where the
 * `trustedOnly` filter doesn't apply.
 *
 * A put-back writes raw text under the settings writer's lock (`settings.ts`),
 * only where the file differs from its record, never an untrusted folder's
 * file, and never `.env`. The text it replaces is kept beside that record, and
 * the setting names that differ go into the failure record (`last-failure.ts`).
 *
 * This runs in the app kit's `start`, around the whole start, `openAppFolder`
 * included, so a settings file that fails to load counts. An app's own `start`
 * hook runs after the settings load, so it can't catch that case.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, flowStateDataPath, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { isUnsafeObjectKey } from "@flow-state-dev/core/helpers";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { realOrResolved } from "../../real-path";
import { resolveScopes } from "../../scopes";
import { readSettingsText, replaceSettingsText } from "../../settings";
import type { SettingsScope } from "../../where";
import type { RolledBackFile } from "./last-failure";

/** A settings file a start reads, and where its owner keeps its last-good record. */
export interface StartSettingsFile {
  readonly scope: SettingsScope;
  /** The `.flow-state/` folder holding `settings.json`. */
  readonly folder: string;
  /** The owner's data folder for this app: the folder's `data/<app>/`, or the user scope's. */
  readonly recordDir: string;
}

interface LastGood {
  /** `settings.json`'s text, or `null` when there was none. */
  readonly settings: string | null;
  /** When the start that read it came up, as an ISO timestamp. */
  readonly at: string;
}

const LAST_GOOD_FILE = "last-good.json";

/** The text that failed, kept beside the last-good record it was replaced from. */
const FAILED_FILE = "failed-settings.json";

/** The files kept in a record folder: what a start checks is a real file before it keeps or uses one. */
export const RECORD_FILES: readonly string[] = [LAST_GOOD_FILE, FAILED_FILE];

/**
 * The settings files a start of `app` in `workingRoot` reads: the user's then
 * the folder's on a one-person install, the folder's only on a multi-principal
 * one (its start reads no principal's file). When the working root is the
 * home folder both are one file: it is the user's.
 */
export function startSettingsFiles(app: string, workingRoot: string, principals: "single" | "multi"): StartSettingsFile[] {
  const scopes = resolveScopes({ workingRoot, ...(principals === "multi" ? { principal: null, principals: "multi" as const } : {}) });
  // Checks `app` names a data folder, before it is joined under either scope.
  const folderData = flowStateDataPath(workingRoot, app);
  const seen = new Set<string>();
  const files: StartSettingsFile[] = [];
  for (const { path, scope } of scopes) {
    const real = realOrResolved(path);
    if (seen.has(real)) continue;
    seen.add(real);
    // Each scope's own data folder: `<scope's .flow-state>/data/<app>/`.
    files.push({ scope, folder: path, recordDir: scope === "folder" ? folderData : join(path, DATA_DIR, app) });
  }
  return files;
}

/** Each file's text as on disk now, by its `.flow-state/` folder. */
export function readStartTexts(files: readonly StartSettingsFile[]): Map<string, string | null> {
  return new Map(files.map((file) => [file.folder, readSettingsText(file.folder)]));
}

/**
 * Record `texts`, read before the start that just came up, as each file's last
 * good text. The record is rewritten each time, so its time is when that text
 * last started.
 */
export async function recordGoodStart(files: readonly StartSettingsFile[], texts: ReadonlyMap<string, string | null>): Promise<void> {
  const at = new Date().toISOString();
  for (const file of files) {
    if (!texts.has(file.folder)) continue;
    mkdirSync(file.recordDir, { recursive: true });
    await atomicWriteFile(join(file.recordDir, LAST_GOOD_FILE), `${JSON.stringify({ settings: texts.get(file.folder) ?? null, at } satisfies LastGood)}\n`);
  }
}

function readLastGood(recordDir: string): LastGood | undefined {
  const file = join(recordDir, LAST_GOOD_FILE);
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<LastGood>;
    return (typeof raw.settings === "string" || raw.settings === null) && typeof raw.at === "string" ? { settings: raw.settings, at: raw.at } : undefined;
  } catch {
    return undefined;
  }
}

/** What {@link rollBackSettings} did: the files it put back, and the error that stopped it part way, if one did. */
export interface RollBack {
  readonly rolledBack: RolledBackFile[];
  readonly error?: unknown;
}

/**
 * Put each of `files` back to its last good text, where it differs: the folder's
 * only when `folderTrusted`. Keeps the text it replaces beside the record.
 * Stops at the first error (a lock it can't take, a file it can't read or
 * write), reporting it beside the files put back before it.
 */
export async function rollBackSettings(files: readonly StartSettingsFile[], folderTrusted: boolean): Promise<RollBack> {
  const rolledBack: RolledBackFile[] = [];
  try {
    await rollBackEach(files, folderTrusted, rolledBack);
  } catch (error) {
    return { rolledBack, error };
  }
  return { rolledBack };
}

async function rollBackEach(files: readonly StartSettingsFile[], folderTrusted: boolean, rolledBack: RolledBackFile[]): Promise<void> {
  for (const file of files) {
    if (file.scope === "folder" && !folderTrusted) continue;
    const good = readLastGood(file.recordDir);
    if (good === undefined) continue;
    const failedCopy = join(file.recordDir, FAILED_FILE);
    let failed: string | null | undefined;
    await replaceSettingsText(file.folder, (current) => {
      if (current === good.settings) return undefined;
      failed = current;
      // The text that failed is kept with its own owner before the file changes.
      writeFileSync(failedCopy, current ?? "");
      return good.settings;
    });
    if (failed === undefined) continue;
    rolledBack.push({ scope: file.scope, file: join(file.folder, SETTINGS_FILE), settings: changedSettings(failed, good.settings), lastGoodAt: good.at, failedCopy });
  }
}

type Json = Record<string, unknown>;

/** `text` as a JSON object, or `undefined` when it isn't one. */
function parseObject(text: string | null): Json | undefined {
  if (text === null) return {};
  try {
    const raw: unknown = JSON.parse(text, (key, value: unknown) => (isUnsafeObjectKey(key) ? undefined : value));
    return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Json) : undefined;
  } catch {
    return undefined;
  }
}

/** Each leaf's dotted path in `value`, with its JSON text. */
function leaves(value: unknown, at: string, into: Map<string, string>): Map<string, string> {
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length > 0) {
    for (const [key, inner] of Object.entries(value)) leaves(inner, at === "" ? key : `${at}.${key}`, into);
  } else if (at !== "") {
    into.set(at, JSON.stringify(value));
  }
  return into;
}

/** The setting names, as dotted paths, that differ between two texts; `null` when either isn't a JSON object. */
function changedSettings(failed: string | null, good: string | null): string[] | null {
  const a = parseObject(failed);
  const b = parseObject(good);
  if (a === undefined || b === undefined) return null;
  const before = leaves(a, "", new Map());
  const after = leaves(b, "", new Map());
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).sort();
}
