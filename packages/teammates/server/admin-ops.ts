/**
 * What the Settings and Kits screens read and change in an app folder, as plain functions over its
 * files: the `teammates-admin` flow (`admin.ts`) serves them to the page, and the `teammates kit
 * enable` and `disable` commands call {@link setKitEnabled}. Nothing here touches the running
 * server: a change takes effect when the server restarts, and {@link folderFingerprint} is how the
 * page knows one is waiting.
 *
 * No key's value ever leaves this module: a key is reported as set or not, and where from.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { GATEWAY_ENV_VARS, PROVIDER_ENV_VARS } from "@flow-state-dev/core/models";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { ENV_FILE, readEnvFile, updateEnvFile } from "./env-file.ts";
import { DATA_DIR, HARNESSES, readSettings, resolveSettings, SETTING_VARIABLES, SETTINGS_FILE, SettingsError, writeSettings, type ResolvedSettings, type Settings } from "./settings.ts";
import { KIT_FILE, KITS_DIR, KitError, listKits, STARTER_KIT, versionProblem, walkKit, type KitManifest } from "./kits/manifest.ts";
import { contentsOf, inspectKitFile, installKitFile, readLock, type KitContents } from "./kits/share.ts";

/** What the Settings screen calls each model provider and gateway core reads a key for; one it doesn't name goes by its id. */
const PROVIDER_LABELS: Readonly<Record<string, string>> = { openai: "OpenAI", anthropic: "Anthropic (also Claude Code)", google: "Google", vercel: "Vercel AI Gateway", openrouter: "OpenRouter" };

/** The keys the Settings screen sets, in the order it lists them: model providers and gateways, then coding agents, then GitHub. */
export const KEYS: readonly { readonly name: string; readonly label: string }[] = [
  ...Object.entries({ ...PROVIDER_ENV_VARS, ...GATEWAY_ENV_VARS }).map(([id, name]) => ({ name, label: PROVIDER_LABELS[id] ?? id })),
  { name: "CODEX_API_KEY", label: "Codex" },
  { name: "CURSOR_API_KEY", label: "Cursor" },
  { name: "GITHUB_TOKEN", label: "GitHub" },
];

/** The largest kit file the page may send, in bytes; a larger one installs with `teammates kit add`. */
const MAX_PAGE_KIT_BYTES = 5 * 1024 * 1024;

/** Where a start that failed after a change is recorded, for the page to show. */
export const LAST_FAILURE_FILE = "last-failure.json";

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

/** A start that failed after a change, and what Teammates did about it. */
export interface LastFailure {
  readonly message: string;
  readonly at: string;
  /** The kits turned off because they were new since the last good start. */
  readonly disabledKits: readonly string[];
}

/** What the Settings screen reads. */
export interface AdminSettings {
  readonly appDir: string;
  /** `teammates.json` as written. */
  readonly file: Settings;
  /** The settings the folder resolves to now, with the variables and defaults; `null` when the file doesn't read. */
  readonly resolved: ResolvedSettings | null;
  readonly pinned: readonly PinnedSetting[];
  readonly harnesses: readonly string[];
  readonly keys: readonly KeyState[];
  readonly lastFailure: LastFailure | null;
  /** Why the file doesn't read, when it doesn't: the screen shows it in place of the form. */
  readonly problem: string | null;
}

/**
 * The settings of the app folder at `appDir`, for the screen. `fromEnvironment` names the keys the
 * server's environment held before it read `.env.local`.
 */
export function adminSettings(appDir: string, env: NodeJS.ProcessEnv, keysFromEnvironment: ReadonlySet<string>): AdminSettings {
  const keysInFile = readEnvFile(appDir);
  const keys = KEYS.map(({ name, label }) => ({ name, label, from: keysFromEnvironment.has(name) ? ("environment" as const) : keysInFile[name] ? ("file" as const) : null }));
  const lastFailure = readLastFailure(appDir);
  let file: Settings;
  let resolved: ResolvedSettings;
  try {
    file = readSettings(appDir);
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

/** A change to `teammates.json`: values to set, and settings to clear back to their defaults. */
export interface SettingsChange {
  readonly set?: Settings;
  readonly unset?: readonly (keyof Settings)[];
}

/**
 * Apply `change` to `teammates.json` in `appDir`. A setting a variable pins is refused, since the file
 * value would never be read; so is a working folder that isn't a folder on this machine.
 *
 * @throws SettingsError naming each problem; nothing is written.
 */
export async function saveSettings(appDir: string, change: SettingsChange, env: NodeJS.ProcessEnv): Promise<Settings> {
  const file = join(appDir, SETTINGS_FILE);
  const current = readSettings(appDir);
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
  if (problems.length > 0) throw new SettingsError(file, problems);
  const next: Record<string, unknown> = { ...current, ...change.set };
  for (const key of change.unset ?? []) delete next[key];
  await writeSettings(appDir, next as Settings);
  return next as Settings;
}

/**
 * Set or, with `null`, remove keys in `.env.local`. Only the keys in {@link KEYS} are taken.
 * @throws Error naming a key it doesn't take, or a value `.env.local` can't hold.
 */
export async function setKeys(appDir: string, keys: Readonly<Record<string, string | null>>): Promise<void> {
  const known = new Set<string>(KEYS.map((k) => k.name));
  const unknown = Object.keys(keys).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`${unknown.join(", ")} ${unknown.length === 1 ? "is not a key" : "are not keys"} the Settings screen sets.`);
  await updateEnvFile(appDir, Object.fromEntries(Object.entries(keys).map(([name, value]) => [name, value === null || value.trim() === "" ? undefined : value.trim()])));
}

/** A kit as the Kits screen shows it. */
export interface AdminKit {
  readonly name: string;
  readonly manifest: KitManifest | null;
  readonly builtIn: boolean;
  readonly enabled: boolean;
  readonly contents: KitContents | null;
  /** When it was installed or made here, with the sha256 of the file it came from (`null` when made here); `null` when nothing recorded it. */
  readonly installed: { readonly at: string; readonly sha256: string | null } | null;
  /** Why it can't run: its `kit.json` doesn't read, or it needs another Teammates. */
  readonly problem: string | null;
}

/**
 * Every kit the app folder at `appDir` holds, on or off: the starter team, then each folder in
 * `kits/`. A kit that doesn't read is listed with its problem rather than hiding the others.
 */
export function adminKits(appDir: string): AdminKit[] {
  let settings: Settings = {};
  try {
    settings = readSettings(appDir);
  } catch {
    // The Settings screen shows the file's problem; the kits still list, as the file's defaults.
  }
  const disabled = new Set(settings.disabledKits ?? []);
  const lock = readLock(appDir);
  const installedOf = (name: string) => {
    const locked = lock[name];
    return locked === undefined ? null : { at: locked.installedAt, sha256: locked.sha256 ?? null };
  };
  return listKits(appDir, { lenient: true }).map((kit): AdminKit => {
    if ("problem" in kit) return { name: kit.name, manifest: null, builtIn: false, enabled: !disabled.has(kit.name), contents: null, installed: installedOf(kit.name), problem: kit.problem };
    const name = kit.manifest.name;
    let contents: KitContents | null = null;
    let problem = versionProblem(kit.manifest) ?? null;
    try {
      contents = contentsOf(walkKit(kit.dir));
    } catch (error) {
      if (!(error instanceof KitError)) throw error;
      problem = error.problems.join("; ");
    }
    return { name, manifest: kit.manifest, builtIn: kit.builtIn, enabled: !disabled.has(name), contents, installed: kit.builtIn ? null : installedOf(name), problem };
  });
}

/**
 * Turn kit `name` on or off in `teammates.json`, through `disabledKits`: `starter` for the built-in
 * team, or a kit in `kits/`.
 * @throws KitError when the folder holds no such kit.
 */
export async function setKitEnabled(appDir: string, name: string, enabled: boolean): Promise<void> {
  const settings = readSettings(appDir);
  if (name !== STARTER_KIT && !existsSync(join(appDir, KITS_DIR, name, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  const others = (settings.disabledKits ?? []).filter((kit) => kit !== name);
  const { disabledKits: _, ...rest } = settings;
  const disabledKits = enabled ? others : [...others, name].sort();
  await writeSettings(appDir, disabledKits.length === 0 ? rest : { ...rest, disabledKits });
}

/** Where a kit file the page sent waits, by its sha256, between being shown and being installed. */
const incoming = (appDir: string) => join(appDir, DATA_DIR, "incoming");
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Keep a kit file the page sent, and read it as `kit add` does, writing nothing in `kits/`.
 * @throws KitError when it is too large for the page, or isn't a kit this folder can take.
 */
export async function stageKitFile(appDir: string, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_PAGE_KIT_BYTES) throw new KitError([`The file is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; the page takes kits up to ${MAX_PAGE_KIT_BYTES / 1024 / 1024} MB. Install it with: teammates kit add <file>`]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  mkdirSync(incoming(appDir), { recursive: true });
  const file = join(incoming(appDir), `${sha256}.teammates-kit`);
  await atomicWriteFile(file, Buffer.from(bytes));
  try {
    const { file: _, ...info } = await inspectKitFile(appDir, file);
    return info;
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
}

/**
 * Install the kit file {@link stageKitFile} kept under `sha256`, the hash the page showed, then forget it.
 * @throws KitError when none is waiting, or the kept file no longer has that hash.
 */
export async function installStagedKit(appDir: string, sha256: string) {
  const file = join(incoming(appDir), `${sha256}.teammates-kit`);
  if (!SHA256.test(sha256) || !existsSync(file)) throw new KitError(["That kit file is no longer waiting. Choose it again."]);
  try {
    const { file: _, ...info } = await installKitFile(appDir, file, sha256);
    return info;
  } finally {
    rmSync(file, { force: true });
  }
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

/** Forget the recorded start failure: the person has read it. */
export function clearLastFailure(appDir: string): void {
  rmSync(join(appDir, DATA_DIR, LAST_FAILURE_FILE), { force: true });
}

/**
 * What the server is built from, as one hash: `teammates.json`, `.env.local`, and every kit file's
 * path, size and time. The server keeps the one it started with; a different one now means a change
 * waits for a restart.
 */
export function folderFingerprint(appDir: string): string {
  const hash = createHash("sha256");
  for (const name of [SETTINGS_FILE, ENV_FILE]) {
    const file = join(appDir, name);
    hash.update(`${name}\0${existsSync(file) ? readFileSync(file) : ""}\0`);
  }
  const kits = join(appDir, KITS_DIR);
  if (existsSync(kits)) {
    try {
      for (const rel of walkKit(kits)) {
        const stat = statSync(join(kits, rel));
        hash.update(`${rel}\0${stat.size}\0${stat.mtimeMs}\0`);
      }
    } catch (error) {
      // A link in a kit: the kit won't run, and the message is what the hash changes on.
      if (!(error instanceof KitError)) throw error;
      hash.update(error.message);
    }
  }
  return hash.digest("hex");
}
