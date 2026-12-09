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
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { ENV_FILE, readEnvFile, updateEnvFile } from "./env-file.ts";
import { writeFileAtomic } from "./files.ts";
import { DATA_DIR, HARNESSES, readSettings, resolveSettings, SETTING_VARIABLES, SETTINGS_FILE, SettingsError, writeSettings, type Settings } from "./settings.ts";
import { kitAt, KIT_FILE, KITS_DIR, KitError, starterKit, STARTER_KIT, versionProblem, type KitManifest } from "./kits/manifest.ts";
import { contentsOf, inspectKitFile, installKitFile, kitFiles, readLock, type KitContents } from "./kits/share.ts";

/** The keys the Settings screen sets, in the order it lists them: model providers, then coding agents, then GitHub. */
export const KEYS = [
  { name: "OPENAI_API_KEY", label: "OpenAI" },
  { name: "ANTHROPIC_API_KEY", label: "Anthropic (also Claude Code)" },
  { name: "AI_GATEWAY_API_KEY", label: "Vercel AI Gateway" },
  { name: "OPENROUTER_API_KEY", label: "OpenRouter" },
  { name: "GOOGLE_GENERATIVE_AI_API_KEY", label: "Google" },
  { name: "CODEX_API_KEY", label: "Codex" },
  { name: "CURSOR_API_KEY", label: "Cursor" },
  { name: "GITHUB_TOKEN", label: "GitHub" },
] as const;

/** A key the Settings screen sets. */
export type KeyName = (typeof KEYS)[number]["name"];

/** The largest kit file the page may send, in bytes; a larger one installs with `teammates kit add`. */
export const MAX_PAGE_KIT_BYTES = 5 * 1024 * 1024;

/** Where a start that failed after a change is recorded, for the page to show. */
export const LAST_FAILURE_FILE = "last-failure.json";

/** A setting a variable pins, so the screen shows it and doesn't offer to change it. */
export interface PinnedSetting {
  readonly setting: keyof Settings;
  readonly variable: string;
}

/** One key, as the screen shows it: never its value. */
export interface KeyState {
  readonly name: KeyName;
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
  /** The settings the folder resolves to now, with the variables and defaults. */
  readonly resolved: {
    readonly name: string;
    readonly model: string;
    readonly models: readonly string[];
    readonly harness: string;
    readonly workdir: string | null;
    readonly setup: string | null;
    readonly checks: readonly string[];
    readonly runTimeoutMs: number | null;
    readonly port: number;
  };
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
  let resolved;
  try {
    file = readSettings(appDir);
    resolved = resolveSettings(appDir, env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    return { appDir, file: {}, resolved: { name: "Teammates", model: "", models: [], harness: "", workdir: null, setup: null, checks: [], runTimeoutMs: null, port: 0 }, pinned: [], harnesses: HARNESSES, keys, lastFailure, problem: error.message };
  }
  return {
    appDir,
    file,
    resolved: {
      name: resolved.name,
      model: resolved.model,
      models: resolved.models,
      harness: resolved.harness,
      workdir: resolved.workdir ?? null,
      setup: resolved.setup ?? null,
      checks: resolved.checks,
      runTimeoutMs: resolved.runTimeoutMs ?? null,
      port: resolved.port,
    },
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
export function saveSettings(appDir: string, change: SettingsChange, env: NodeJS.ProcessEnv): Settings {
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
  writeSettings(appDir, next as Settings);
  return next as Settings;
}

/**
 * Set or, with `null`, remove keys in `.env.local`. Only the keys in {@link KEYS} are taken.
 * @throws Error naming a key it doesn't take, or a value `.env.local` can't hold.
 */
export function setKeys(appDir: string, keys: Readonly<Record<string, string | null>>): void {
  const known = new Set<string>(KEYS.map((k) => k.name));
  const unknown = Object.keys(keys).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`${unknown.join(", ")} ${unknown.length === 1 ? "is not a key" : "are not keys"} the Settings screen sets.`);
  updateEnvFile(appDir, Object.fromEntries(Object.entries(keys).map(([name, value]) => [name, value === null || value.trim() === "" ? undefined : value.trim()])));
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
  const starter = starterKit();
  const kits: AdminKit[] = [{ name: STARTER_KIT, manifest: starter.manifest, builtIn: true, enabled: settings.starterTeam ?? true, contents: contentsOf(kitFiles(starter.dir)), installed: null, problem: null }];
  const root = join(appDir, KITS_DIR);
  if (!existsSync(root)) return kits;
  for (const entry of readdirSync(root).sort()) {
    const dir = join(root, entry);
    if (entry.startsWith(".") || !lstatSync(dir).isDirectory()) continue;
    const locked = lock[entry];
    const installed = locked === undefined ? null : { at: locked.installedAt, sha256: locked.sha256 ?? null };
    try {
      const kit = kitAt(dir);
      const problem = kit.manifest.name !== entry ? `its kit.json names it "${kit.manifest.name}", not "${entry}"` : (versionProblem(kit.manifest) ?? null);
      kits.push({ name: entry, manifest: kit.manifest, builtIn: false, enabled: !disabled.has(entry), contents: contentsOf(kitFiles(dir)), installed, problem });
    } catch (error) {
      kits.push({ name: entry, manifest: null, builtIn: false, enabled: !disabled.has(entry), contents: null, installed, problem: error instanceof KitError ? error.problems.join("; ") : String(error) });
    }
  }
  return kits;
}

/**
 * Turn kit `name` on or off in `teammates.json`: the starter team through `starterTeam`, any other
 * through `disabledKits`.
 * @throws KitError when the folder holds no such kit.
 */
export function setKitEnabled(appDir: string, name: string, enabled: boolean): void {
  const settings = readSettings(appDir);
  if (name === STARTER_KIT) {
    const { starterTeam: _, ...rest } = settings;
    writeSettings(appDir, enabled ? rest : { ...rest, starterTeam: false });
    return;
  }
  if (!existsSync(join(appDir, KITS_DIR, name, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  const others = (settings.disabledKits ?? []).filter((kit) => kit !== name);
  const { disabledKits: _, ...rest } = settings;
  const disabledKits = enabled ? others : [...others, name].sort();
  writeSettings(appDir, disabledKits.length === 0 ? rest : { ...rest, disabledKits });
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
  writeFileAtomic(file, bytes);
  try {
    const { file: _, ...info } = await inspectKitFile(appDir, file);
    return info;
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
}

/** Install the kit file {@link stageKitFile} kept under `sha256`, then forget it. @throws KitError when none is waiting. */
export async function installStagedKit(appDir: string, sha256: string) {
  const file = join(incoming(appDir), `${sha256}.teammates-kit`);
  if (!SHA256.test(sha256) || !existsSync(file)) throw new KitError(["That kit file is no longer waiting. Choose it again."]);
  try {
    const { file: _, ...info } = await installKitFile(appDir, file);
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
  const walk = (dir: string, rel: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path, `${rel}${name}/`);
      else hash.update(`${rel}${name}\0${stat.size}\0${stat.mtimeMs}\0`);
    }
  };
  walk(join(appDir, KITS_DIR), "");
  return hash.digest("hex");
}
