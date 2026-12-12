// FIX-3191 (epic FIX-3165).
/**
 * The settings a start last came up with, and putting them back once after a
 * failed restart. Each good start records the text of every settings file it
 * read, each kept with its owner (D1): the folder's `.flow-state/settings.json`
 * in the folder's `data/<app>/last-good.folder.json`, and on a one-person
 * install the user's `~/.flow-state/settings.json` in
 * `~/.flow-state/data/<app>/last-good.user.json`, never in the working folder.
 * So a file goes back only from its own owner's record, and an undo never moves
 * folder bytes into user scope, where the `trustedOnly` filter doesn't apply.
 *
 * A path checked before a write can be swapped for a link before it, so a
 * misrouted write is made harmless rather than prevented: each scope's records
 * have their own names, so one redirected into the other scope's folder lands on
 * a name that scope never reads; each record names its scope and the settings
 * file it snapshots, and one that names another is never put back; and record
 * files are opened without following a link at the leaf.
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
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, flowStateDataPath, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText, isUnsafeObjectKey } from "@flow-state-dev/core/helpers";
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
  /** Whose file it snapshots. */
  readonly scope: SettingsScope;
  /** The absolute path of the settings file it snapshots. */
  readonly settingsPath: string;
  /** `settings.json`'s text, or `null` when there was none. */
  readonly settings: string | null;
  /** When the start that read it came up, as an ISO timestamp. */
  readonly at: string;
}

/** A scope's last-good record: a name of its own, which the other scope never reads. */
const lastGoodFile = (scope: SettingsScope): string => `last-good.${scope}.json`;

/** The text that failed, kept beside the scope's last-good record it was replaced from. */
const failedFile = (scope: SettingsScope): string => `failed-settings.${scope}.json`;

/** The files a scope keeps in its record folder: what a start checks is a real file before it keeps or uses one. */
export function recordFiles(scope: SettingsScope): readonly string[] {
  return [lastGoodFile(scope), failedFile(scope)];
}

/** Without following a link at the leaf: `O_NOFOLLOW`, or where the platform has none, a check right before. */
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

function openNoFollow(path: string, flags: number, mode?: number): number {
  if (NOFOLLOW === 0 && lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true) throw new Error(`${path} is a link`);
  return openSync(path, flags | NOFOLLOW, mode);
}

/** Write `text` to `path` atomically, following no link: a fresh temporary file, then a rename, which replaces a link rather than writing through it. */
function writeNoFollow(path: string, text: string): void {
  const temp = `${path}.${process.pid}.tmp`;
  rmSync(temp, { force: true });
  const fd = openNoFollow(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}

/** `path`'s text, following no link; `undefined` when there is none. */
function readNoFollow(path: string): string | undefined {
  let fd: number;
  try {
    fd = openNoFollow(path, constants.O_RDONLY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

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
    // Best effort, per scope: a record that can't be written costs that scope's next undo, never another's or this start.
    try {
      mkdirSync(file.recordDir, { recursive: true });
      const record: LastGood = { scope: file.scope, settingsPath: settingsPathOf(file), settings: texts.get(file.folder) ?? null, at };
      writeNoFollow(join(file.recordDir, lastGoodFile(file.scope)), `${JSON.stringify(record)}\n`);
    } catch (error) {
      process.stderr.write(`Couldn't record the ${file.scope} settings this start came up with: ${errorText(error)}\n`);
    }
  }
}

/** The settings file `file` names. */
function settingsPathOf(file: StartSettingsFile): string {
  return join(file.folder, SETTINGS_FILE);
}

/**
 * `file`'s last-good record, or `undefined` when there is none, it doesn't read,
 * or it names another scope or settings file (then one line says so): a record
 * is put back only into the file it says it snapshots.
 */
function readLastGood(file: StartSettingsFile): LastGood | undefined {
  const path = join(file.recordDir, lastGoodFile(file.scope));
  let raw: Partial<LastGood>;
  try {
    const text = readNoFollow(path);
    if (text === undefined) return undefined;
    raw = JSON.parse(text) as Partial<LastGood>;
  } catch {
    return undefined;
  }
  if (!((typeof raw.settings === "string" || raw.settings === null) && typeof raw.at === "string")) return undefined;
  if (raw.scope !== file.scope || raw.settingsPath !== settingsPathOf(file)) {
    process.stderr.write(`Not putting back ${settingsPathOf(file)}: its record ${path} is for ${String(raw.scope)} settings at ${String(raw.settingsPath)}\n`);
    return undefined;
  }
  return { scope: raw.scope, settingsPath: raw.settingsPath, settings: raw.settings, at: raw.at };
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
    const good = readLastGood(file);
    if (good === undefined) continue;
    const failedCopy = join(file.recordDir, failedFile(file.scope));
    let failed: string | null | undefined;
    await replaceSettingsText(file.folder, (current) => {
      if (current === good.settings) return undefined;
      failed = current;
      // The text that failed is kept with its own owner before the file changes.
      writeNoFollow(failedCopy, current ?? "");
      return good.settings;
    });
    if (failed === undefined) continue;
    rolledBack.push({ scope: file.scope, file: settingsPathOf(file), settings: changedSettings(failed, good.settings), lastGoodAt: good.at, failedCopy });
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
