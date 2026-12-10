/**
 * Where the Settings screen's settings and keys are kept: the one module the `teammates-admin` flow
 * (`admin-ops.ts`) reads and writes them through. Two halves that never mix: the settings object
 * (`teammates.json`, checked against `settingsSchema` on every write) and the secrets (the keys in
 * `.env.local`, read back only by name). Today both are files at the app folder's root; a later
 * storage swaps this module and nothing that calls it.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ENV_FILE, readEnvFile, updateEnvFile } from "./env-file.ts";
import { readSettings, SETTINGS_FILE, writeSettings, type Settings } from "./settings.ts";

/** The app folder's settings as stored; `{}` when none are. @throws SettingsError when they don't read. */
export async function readStoredSettings(appDir: string): Promise<Settings> {
  return readSettings(appDir);
}

/** Store `settings` in place of the app folder's, whole. @throws SettingsError when the schema refuses them; nothing is written. */
export async function writeStoredSettings(appDir: string, settings: Settings): Promise<void> {
  await writeSettings(appDir, settings);
}

/** The names of the secrets the app folder stores: never a value. */
export async function readStoredSecretNames(appDir: string): Promise<readonly string[]> {
  return Object.entries(readEnvFile(appDir))
    .filter(([, value]) => value !== "")
    .map(([name]) => name);
}

/**
 * Set each secret in `changes`, or with `undefined` remove it, leaving the others as they are.
 * @throws Error naming a secret whose value can't be stored, before anything is written.
 */
export async function writeStoredSecrets(appDir: string, changes: Readonly<Record<string, string | undefined>>): Promise<void> {
  await updateEnvFile(appDir, changes);
}

/**
 * What the server is built from, as one hash over the stored settings and secrets. The server keeps
 * the one it started with; a different one now means a change waits for a restart.
 */
export async function storedFingerprint(appDir: string): Promise<string> {
  const hash = createHash("sha256");
  for (const name of [SETTINGS_FILE, ENV_FILE]) {
    const file = join(appDir, name);
    hash.update(`${name}\0${existsSync(file) ? readFileSync(file) : ""}\0`);
  }
  return hash.digest("hex");
}
