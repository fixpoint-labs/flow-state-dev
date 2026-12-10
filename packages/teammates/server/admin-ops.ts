/**
 * What the Settings screen reads and changes in an app folder, as plain functions: the
 * `teammates-admin` flow (`admin.ts`) serves them to the page. Settings and keys are read and written
 * only through `settings-store.ts`. Nothing here touches the running server: a change takes effect
 * when the server restarts, and `storedFingerprint` is how the page knows one is waiting.
 *
 * No key's value ever leaves this module: a key is reported as set or not, and where from.
 */
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { GATEWAY_ENV_VARS, PROVIDER_ENV_VARS } from "@flow-state-dev/core/models";
import { readLastFailure, type LastFailure } from "./recover.ts";
import { HARNESSES, resolveSettings, SETTING_VARIABLES, SETTINGS_FILE, SettingsError, type ResolvedSettings, type Settings } from "./settings.ts";
import { readStoredSecretNames, readStoredSettings, writeStoredSecrets, writeStoredSettings } from "./settings-store.ts";

/** What the Settings screen calls each model provider and gateway core reads a key for; one it doesn't name goes by its id. */
const PROVIDER_LABELS: Readonly<Record<string, string>> = { openai: "OpenAI", anthropic: "Anthropic (also Claude Code)", google: "Google", vercel: "Vercel AI Gateway", openrouter: "OpenRouter" };

/** The keys the Settings screen sets, in the order it lists them: model providers and gateways, then coding agents, then GitHub. */
export const KEYS: readonly { readonly name: string; readonly label: string }[] = [
  ...Object.entries({ ...PROVIDER_ENV_VARS, ...GATEWAY_ENV_VARS }).map(([id, name]) => ({ name, label: PROVIDER_LABELS[id] ?? id })),
  { name: "CODEX_API_KEY", label: "Codex" },
  { name: "CURSOR_API_KEY", label: "Cursor" },
  { name: "GITHUB_TOKEN", label: "GitHub" },
];

/** A setting a variable pins, so the screen shows it and doesn't offer to change it. */
export interface PinnedSetting {
  readonly setting: keyof Settings;
  readonly variable: string;
}

/** One key, as the screen shows it: never its value. */
export interface KeyState {
  readonly name: string;
  readonly label: string;
  /** `file`: in `.env.local`, which the screen changes. `environment`: set where Teammates was started, which wins. */
  readonly from: "file" | "environment" | null;
}

/** What the Settings screen reads. */
export interface AdminSettings {
  readonly appDir: string;
  /** The settings as stored. */
  readonly file: Settings;
  /** The settings the folder resolves to now, with the variables and defaults; `null` when the stored settings don't read. */
  readonly resolved: ResolvedSettings | null;
  readonly pinned: readonly PinnedSetting[];
  readonly harnesses: readonly string[];
  readonly keys: readonly KeyState[];
  readonly lastFailure: LastFailure | null;
  /** Why the stored settings don't read, when they don't: the screen shows it in place of the form. */
  readonly problem: string | null;
}

/**
 * The settings of the app folder at `appDir`, for the screen. `keysFromEnvironment` names the keys
 * the server's environment held before it read `.env.local`.
 */
export async function adminSettings(appDir: string, env: NodeJS.ProcessEnv, keysFromEnvironment: ReadonlySet<string>): Promise<AdminSettings> {
  const stored = new Set(await readStoredSecretNames(appDir));
  const keys = KEYS.map(({ name, label }) => ({ name, label, from: keysFromEnvironment.has(name) ? ("environment" as const) : stored.has(name) ? ("file" as const) : null }));
  const lastFailure = readLastFailure(appDir);
  let file: Settings;
  let resolved: ResolvedSettings;
  try {
    file = await readStoredSettings(appDir);
    resolved = resolveSettings(appDir, env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    return { appDir, file: {}, resolved: null, pinned: [], harnesses: HARNESSES, keys, lastFailure, problem: error.message };
  }
  return {
    appDir,
    file,
    resolved,
    pinned: resolved.fromEnvironment.map((setting) => ({ setting, variable: SETTING_VARIABLES[setting]! })),
    harnesses: HARNESSES,
    keys,
    lastFailure,
    problem: null,
  };
}

/** A change to the settings: values to set, and settings to clear back to their defaults. */
export interface SettingsChange {
  readonly set?: Settings;
  readonly unset?: readonly (keyof Settings)[];
}

/**
 * Apply `change` to the settings of `appDir`. A setting a variable pins is refused, since the stored
 * value would never be read; so is a working folder that isn't a git checkout on this machine.
 *
 * @throws SettingsError naming each problem; nothing is written.
 */
export async function saveSettings(appDir: string, change: SettingsChange, env: NodeJS.ProcessEnv): Promise<Settings> {
  const current = await readStoredSettings(appDir);
  const touched = [...Object.keys(change.set ?? {}), ...(change.unset ?? [])] as (keyof Settings)[];
  const problems: string[] = [];
  for (const key of touched) {
    const variable = SETTING_VARIABLES[key];
    if (variable !== undefined && env[variable]?.trim()) problems.push(`"${key}" is set by ${variable} where Teammates was started; change it there.`);
  }
  const workdir = change.set?.workdir;
  if (typeof workdir === "string") {
    const dir = isAbsolute(workdir) ? workdir : resolve(appDir, workdir);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) problems.push(`"workdir": ${dir} is not a folder on this machine.`);
    else if (!existsSync(join(dir, ".git"))) problems.push(`"workdir": ${dir} is not a git checkout. Run git init there, or pick another folder.`);
  }
  if (problems.length > 0) throw new SettingsError(join(appDir, SETTINGS_FILE), problems);
  const next: Record<string, unknown> = { ...current, ...change.set };
  for (const key of change.unset ?? []) delete next[key];
  await writeStoredSettings(appDir, next as Settings);
  return next as Settings;
}

/**
 * Set or, with `null`, remove keys. Only the keys in {@link KEYS} are taken.
 * @throws Error naming a key it doesn't take, or a value that can't be stored.
 */
export async function setKeys(appDir: string, keys: Readonly<Record<string, string | null>>): Promise<void> {
  const known = new Set<string>(KEYS.map((k) => k.name));
  const unknown = Object.keys(keys).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`${unknown.join(", ")} ${unknown.length === 1 ? "is not a key" : "are not keys"} the Settings screen sets.`);
  await writeStoredSecrets(appDir, Object.fromEntries(Object.entries(keys).map(([name, value]) => [name, value === null || value.trim() === "" ? undefined : value.trim()])));
}
