// FIX-3227 (ER-3), replacing FIX-3191's last-good record as the put-back's source.
/**
 * The put-back of a failed restart, run by the restart parent from copies it
 * holds in memory: the enables of the app's scopes, taken each time a child
 * reports ready (so the copy always predates the next Apply), and every
 * settings file the app's start reads, taken after the old child exits and
 * before the new child exists (that child was the last good one, so every
 * save it accepted is kept, and the failing child can't have written yet).
 * Only the failing child's writes are undone. Never from a file that
 * child could write: not `trust.json`, not a record in a data folder.
 *
 * When that undoes nothing, the settings saved since the last ready are all
 * this start had that the last good one didn't, and starting on them again
 * would fail again. The settings files then go back to the copy taken at that
 * ready, so a bad save or a bad hand edit doesn't take the app down. A setting
 * applied as it was saved is no such guess: that server ran on it, so the
 * parent copies the file again when told of it (`onSettingsApplied`).
 *
 * The allow file is copied whole at that same point, and comes back as it
 * stood then (trust the failing child granted is undone; another process's
 * change before then is kept), except the app's own enables, which come back
 * as they stood at the last ready. Enables, not trees: a plugin whose files changed
 * since the copy comes back off, and one whose files are gone is dropped,
 * "removed, not restored". The settings files and the allow file are written
 * in one turn of the allow file's lock. The settings view names each file put back, and each plugin left off.
 */
import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DATA_DIR, flowStateDataPath, PLUGINS_DIR, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText, isUnsafeObjectKey } from "@flow-state-dev/core/helpers";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { DEVELOPER_SKIP, readPluginTree } from "@flow-state-dev/engine/folder";
import { realOrResolved } from "../../real-path";
import { resolveScopes, startWhere } from "../../scopes";
import { readSettingsText, replaceSettingsText, settingsFileIsLink } from "../../settings";
import { copyAllowFile, copyEnables, putBackEnables, type AllowFileCopy, type EnablesCopy, type PluginEnable } from "../../trust";
import type { SettingsScope } from "../../where";
import type { PluginPutBack, RolledBackFile } from "../../admin/contract";
import { recordFailure } from "./last-failure";
import type { RestartSupervision } from "./restart-parent";

/** How long a child a requested restart started has to report ready: an app's start builds its fills first. */
const READY_TIMEOUT_MS = 120_000;

/** A settings file a start reads, and where its owner keeps the text a put-back replaced. */
interface StartSettingsFile {
  readonly scope: SettingsScope;
  /** The `.flow-state/` folder holding `settings.json`: the scope's path. */
  readonly folder: string;
  /** The owner's data folder for this app: the folder's `data/<app>/`, or the user scope's. */
  readonly recordDir: string;
}

/**
 * The settings files a start of `app` in `workingRoot` reads: the user's then
 * the folder's on a one-person install, the folder's only on a multi-principal
 * one (its start reads no principal's file). When the working root is the
 * home folder both are one file: it is the user's.
 */
function startSettingsFiles(app: string, workingRoot: string, principals: "single" | "multi"): StartSettingsFile[] {
  const scopes = resolveScopes(startWhere(workingRoot, principals));
  // Checks `app` names a data folder, before it is joined under either scope.
  const folderData = flowStateDataPath(workingRoot, app);
  const seen = new Set<string>();
  const files: StartSettingsFile[] = [];
  for (const { path, scope } of scopes) {
    const real = realOrResolved(path);
    if (seen.has(real)) continue;
    seen.add(real);
    files.push({ scope, folder: path, recordDir: scope === "folder" ? folderData : join(path, DATA_DIR, app) });
  }
  return files;
}

/** The text that failed, kept in its owner's data folder. */
const failedFile = (scope: SettingsScope): string => `failed-settings.${scope}.json`;

/** What {@link restartPutBack} needs: the app, the folder it serves, and where its failures are recorded. */
export interface PutBackOptions {
  readonly app: string;
  readonly workingRoot: string;
  readonly principals: "single" | "multi";
  /** The app's data folder: the failed start is recorded there. */
  readonly dataRoot: string;
}

/** One settings file's copy: its text (`null`: none) and when it was taken, or no copy when it was a link or couldn't be read. */
interface SettingsCopy {
  readonly file: StartSettingsFile;
  readonly text: string | null;
  readonly at: string;
}

/** Every settings file as it stood at one moment, and why each file with no copy has none. */
interface SettingsCopies {
  readonly copies: readonly SettingsCopy[];
  readonly skipped: readonly string[];
}

/** Copy `files` as they stand now. A link gets no copy: its target's bytes are never copied into this scope's records. */
function copySettings(files: readonly StartSettingsFile[]): SettingsCopies {
  const copies: SettingsCopy[] = [];
  const skipped: string[] = [];
  const at = new Date().toISOString();
  for (const file of files) {
    const path = join(file.folder, SETTINGS_FILE);
    if (settingsFileIsLink(file.folder)) {
      skipped.push(`No undo for ${path}: it is a link`);
      continue;
    }
    try {
      copies.push({ file, text: readSettingsText(file.folder), at });
    } catch (error) {
      skipped.push(`No undo for ${path}: ${errorText(error)}`);
    }
  }
  return { copies, skipped };
}

/**
 * The restart parent's put-back for `app` over `workingRoot`: copy the enables
 * at each ready, every settings file between the old child's exit and the
 * new child's start, and, when
 * that restart's child fails, put both back, record the failure with what was
 * put back, and start once more. With nothing to put back, the settings files go
 * back to their copy at the last ready, with what that server applied since. A put-back that fails part way is
 * recorded and starts nothing more.
 */
export function restartPutBack(options: PutBackOptions): RestartSupervision {
  const files = startSettingsFiles(options.app, options.workingRoot, options.principals);
  let enables: EnablesCopy | undefined;
  let allowFile: AllowFileCopy | undefined;
  // The settings the last good server came up with or applied since, and those the failing one was started on.
  let atReady: SettingsCopies | undefined;
  let atExit: SettingsCopies | undefined;

  return {
    readyTimeoutMs: READY_TIMEOUT_MS,
    async onReady() {
      atReady = copySettings(files);
      try {
        enables = await copyEnables(files.map((file) => file.folder));
      } catch (error) {
        // An allow file that doesn't read enables nothing; the copy from the ready before stands.
        process.stderr.write(`Couldn't copy the enabled plugins this start came up with: ${errorText(error)}\n`);
      }
    },
    onSettingsApplied(folder, text) {
      // The child's word only says which file to look at. The copy is read here, as every other copy is,
      // and only when it holds what the child applied: a later write to the file still waits for a restart.
      const file = files.find((known) => realOrResolved(known.folder) === realOrResolved(folder));
      if (file === undefined || atReady === undefined) return;
      const [now] = copySettings([file]).copies;
      if (now === undefined || now.text !== text) return;
      atReady = { ...atReady, copies: atReady.copies.map((copy) => (copy.file === file ? now : copy)) };
    },
    async onOldChildExited() {
      try {
        allowFile = await copyAllowFile();
      } catch (error) {
        // A record that doesn't read when the new server starts: the put-back keeps whatever stands then.
        allowFile = undefined;
        process.stderr.write(`Couldn't copy the allow file before this start: ${errorText(error)}\n`);
      }
      atExit = copySettings(files);
      for (const line of atExit.skipped) process.stderr.write(`${line}\n`);
    },
    async onRestartFailed(reason) {
      const rolledBack: RolledBackFile[] = [];
      const plugins: PluginPutBack[] = [];
      const scopeOf = new Map(files.map((file) => [file.folder, file.scope]));
      const errors: unknown[] = [];
      try {
        const { off, changed } = await putBackEnables(
          enables,
          allowFile,
          async (scopePath, name, enable) => {
            const outcome = await treeOutcome(enable.developer ?? join(scopePath, PLUGINS_DIR, name), enable, scopeOf.get(scopePath) === "folder" ? dirname(scopePath) : undefined);
            if (outcome !== "kept") plugins.push({ scope: scopeOf.get(scopePath)!, name, outcome });
            return outcome === "kept";
          },
          () => putBackSettings(atExit, rolledBack, errors),
        );
        for (const [scopePath, names] of off) for (const name of names) plugins.push({ scope: scopeOf.get(scopePath)!, name, outcome: "off" });
        // Nothing went back, so the next start would be this one again: the settings saved since the last ready are what it couldn't run on.
        if (rolledBack.length === 0 && !changed && errors.length === 0) await putBackSettings(atReady, rolledBack, errors);
      } catch (caught) {
        errors.push(caught);
      }
      plugins.sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
      recordFailure(options.dataRoot, reason, { rolledBack, plugins });
      if (errors.length > 0) {
        // A put-back cut short: what went back is recorded, and another start on half-restored state isn't tried.
        process.stderr.write(`${reason}\nPutting back the last good start failed: ${errors.map(errorText).join("; ")}\n`);
        return false;
      }
      const named = [...rolledBack.map((file) => file.file), ...plugins.map((plugin) => `plugin ${plugin.name} (${plugin.outcome})`)];
      process.stderr.write(`${reason}\n${named.length === 0 ? "Nothing changed since the last good start" : `Put back the last good start (${named.join(", ")})`}; starting once more.\n`);
      return true;
    },
  };
}

/**
 * Whether a copied enable still fits its tree: `kept`, `replaced` (other files) or `removed` (none).
 * Hashed as the gate hashes it, with the working-root files it names (`workingRoot`, the folder
 * scope's own folder; absent in the user scope), and a linked plugin's source folder (`path`)
 * read past `DEVELOPER_SKIP`.
 */
async function treeOutcome(path: string, enable: PluginEnable, workingRoot: string | undefined): Promise<"kept" | "replaced" | "removed"> {
  if (!existsSync(path)) return "removed";
  try {
    const { hash } = await readPluginTree(path, {
      ...(workingRoot === undefined ? {} : { workingRoot }),
      ...(enable.developer === undefined ? {} : { skip: DEVELOPER_SKIP }),
    });
    return hash === enable.hash ? "kept" : "replaced";
  } catch {
    // A tree that can't be read (a link in it, say) is never enabled.
    return "replaced";
  }
}

/**
 * Write each copied settings file back where it differs, keeping the text it
 * replaces beside its owner's data. A file that became a link is unlinked and
 * written fresh: its target is never read, copied or written, whatever it is
 * (a directory, a file nobody can read). Pushes each file put back onto
 * `rolledBack` as it goes, and each file that fails onto `errors`, so one file
 * stops neither the others nor the enables.
 */
async function putBackSettings(settings: SettingsCopies | undefined, rolledBack: RolledBackFile[], errors: unknown[]): Promise<void> {
  for (const { file, text, at } of settings?.copies ?? []) {
    try {
      const linked = settingsFileIsLink(file.folder);
      // The link itself goes, never its target; what is read below is then no file, never the target's bytes.
      if (linked) await rm(join(file.folder, SETTINGS_FILE), { force: true });
      const failedCopy = linked ? null : join(file.recordDir, failedFile(file.scope));
      let failed: string | null | undefined;
      await replaceSettingsText(file.folder, async (current) => {
        if (!linked && current === text) return undefined;
        failed = linked ? null : current;
        // The failed copy is written before the settings file is replaced, so its text is never lost.
        if (failedCopy !== null) {
          mkdirSync(file.recordDir, { recursive: true });
          await atomicWriteFile(failedCopy, current ?? "", { mode: 0o600 });
        }
        return text;
      });
      if (failed === undefined) continue;
      rolledBack.push({ scope: file.scope, file: join(file.folder, SETTINGS_FILE), settings: linked ? null : changedSettings(failed, text), savedAt: at, failedCopy });
    } catch (error) {
      errors.push(error);
    }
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
