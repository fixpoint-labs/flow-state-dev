/**
 * An app folder's settings: `teammates.json`, what the Settings screen writes, read with the
 * `TEAMMATES_*` variables layered over it. A variable set in the environment always wins over the
 * file, so a container or a service unit can pin a value without editing the folder.
 *
 * Paths in the file are read against the app folder; the store, the coding runs and the other
 * things the app keeps go under `.teammates/` in it.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { checkoutCommandProblem } from "@flow-state-dev/workspace";
import { loadEnvFile } from "./env-file.ts";

/** The settings file's name, at the root of an app folder. */
export const SETTINGS_FILE = "teammates.json";
/** The folder, inside an app folder, that holds what the app keeps. */
export const DATA_DIR = ".teammates";
/** The model a new app folder answers on. */
export const DEFAULT_MODEL = "openai/gpt-6-luna";
/** The port `teammates start` listens on when nothing names one. */
export const DEFAULT_PORT = 4400;
/** The coding agents a task can run on. */
export const HARNESSES = ["claude-code", "codex", "cursor"] as const;

/**
 * Why the folder at the absolute path `dir` can't be the working folder, or `undefined` when it can:
 * it must be a git checkout on this machine. `init` and the Settings screen both ask this.
 */
export function workdirProblem(dir: string): string | undefined {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return `${dir} is not a folder on this machine.`;
  if (!existsSync(join(dir, ".git"))) return `${dir} is not a git checkout. Run git init there, or pick another folder.`;
  return undefined;
}

/** A line a coding run starts with no shell: one command, refused when it is read, where it was written. */
const command = z
  .string()
  .trim()
  .min(1)
  .superRefine((line, ctx) => {
    const problem = checkoutCommandProblem(line);
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
  });
const commandList = z.array(command);

/**
 * `teammates.json`. Every key is optional: an empty object is a working app folder.
 * Unknown keys are refused by name, so a misspelled setting never reads as unset.
 */
export const settingsSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional().describe("The name in the page's title and the sidebar."),
    model: z.string().trim().min(1).optional().describe("The model the team answers on."),
    models: z.array(z.string().trim().min(1)).optional().describe("The models a teammate may be given in *Edit teammate* and *Hire a teammate*."),
    harness: z.enum(HARNESSES).optional().describe("The coding agent a conversation with no *Code with* pick runs its tasks on."),
    workdir: z.string().trim().min(1).nullable().optional().describe("The git checkout the team works in. Unset: a workspace the app keeps in `.teammates/workspace`."),
    setup: command.nullable().optional().describe("A command each fresh coding worktree runs first, such as `pnpm install --frozen-lockfile`."),
    checks: commandList.optional().describe("The commands a coding run must pass before its task is done."),
    runTimeoutMs: z.number().int().positive().nullable().optional().describe("The wall-clock cap on one coding run, in milliseconds. Unset: a run stops after 20 quiet minutes or 4 hours."),
    user: z.string().trim().min(1).optional().describe("Who the page acts as."),
    port: z.number().int().min(1).max(65535).optional().describe("The port `teammates start` listens on."),
    disabledKits: z.array(z.string().trim().min(1)).optional().describe("Kits that are kept but don't run, by name. `starter` is the team Teammates ships with (its lead, researcher, writer, coder and Kit Builder): turn it off when a kit brings your team."),
  })
  .strict();

/** `teammates.json`, as written. */
export type Settings = z.infer<typeof settingsSchema>;

/** The settings the server is built from: the file, the variables over it, and the defaults under both. */
export interface ResolvedSettings {
  readonly appDir: string;
  readonly dataDir: string;
  readonly name: string;
  readonly model: string;
  readonly models: readonly string[];
  readonly harness: (typeof HARNESSES)[number];
  /** The working folder, or `undefined` for the app's own workspace. */
  readonly workdir: string | undefined;
  readonly setup: string | undefined;
  readonly checks: readonly string[];
  readonly runTimeoutMs: number | undefined;
  readonly user: string;
  readonly port: number;
  /** The kits that don't run: `starter` for the built-in team, or a kit in `kits/`. */
  readonly disabledKits: readonly string[];
  /** Which settings a variable set, so the Settings screen can say it can't change them. */
  readonly fromEnvironment: readonly (keyof Settings)[];
}

/** A settings file that doesn't read: the path and what is wrong with it, every problem named. */
export class SettingsError extends Error {
  constructor(
    readonly file: string,
    readonly problems: readonly string[],
  ) {
    super(`${file} is not valid:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "SettingsError";
  }
}

/** Read `teammates.json` in `appDir`; `{}` when there is none. @throws SettingsError when it isn't valid. */
export function readSettings(appDir: string): Settings {
  const file = join(appDir, SETTINGS_FILE);
  if (!existsSync(file)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new SettingsError(file, [`it is not JSON: ${(error as Error).message}`]);
  }
  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) throw new SettingsError(file, parsed.error.issues.map(issueText));
  return parsed.data;
}

/** Write `settings` to `teammates.json` in `appDir`, atomically. @throws SettingsError when they aren't valid. */
export async function writeSettings(appDir: string, settings: Settings): Promise<void> {
  const file = join(appDir, SETTINGS_FILE);
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) throw new SettingsError(file, parsed.error.issues.map(issueText));
  await atomicWriteFile(file, `${JSON.stringify(parsed.data, null, 2)}\n`);
}

/** One schema problem as a sentence naming its key. */
function issueText(issue: z.ZodIssue): string {
  const at = issue.path.length === 0 ? "" : `"${issue.path.join(".")}": `;
  if (issue.code === "unrecognized_keys") return `${issue.keys.map((k) => `"${k}"`).join(", ")} ${issue.keys.length === 1 ? "is not a setting" : "are not settings"}`;
  return `${at}${issue.message}`;
}

/** The variable each setting is overridden by. */
const ENV: Partial<Record<keyof Settings, string>> = {
  name: "TEAMMATES_NAME",
  model: "TEAMMATES_MODEL",
  models: "TEAMMATES_MODELS",
  harness: "TEAMMATES_HARNESS",
  workdir: "TEAMMATES_WORKDIR",
  setup: "TEAMMATES_SETUP",
  checks: "TEAMMATES_CHECKS",
  runTimeoutMs: "TEAMMATES_RUN_TIMEOUT_MS",
  user: "TEAMMATES_USER",
  port: "TEAMMATES_PORT",
  disabledKits: "TEAMMATES_DISABLED_KITS",
};

/** The variables {@link resolveSettings} reads, by setting: what the Settings screen names when one is set. */
export const SETTING_VARIABLES: Readonly<Partial<Record<keyof Settings, string>>> = ENV;

/**
 * The app folder's settings with its `.env.local` read into `env` first (a variable already set
 * wins). The default `env` is a copy of `process.env`, which this leaves alone; pass `process.env`
 * to load the folder's keys into the process itself.
 *
 * @throws SettingsError naming every bad value, in the file or a variable.
 */
export function appSettings(appDir: string, env: NodeJS.ProcessEnv = { ...process.env }): ResolvedSettings {
  loadEnvFile(appDir, env);
  return resolveSettings(appDir, env);
}

/**
 * The settings of the app folder at `appDir`: `teammates.json`, each variable that is set over it,
 * then the defaults.
 *
 * @throws SettingsError naming every bad value, in the file or a variable.
 */
export function resolveSettings(appDir: string, env: NodeJS.ProcessEnv = process.env): ResolvedSettings {
  const dir = resolve(appDir);
  const file = readSettings(dir);
  const problems: string[] = [];
  const fromEnvironment: (keyof Settings)[] = [];
  const overrides: Record<string, unknown> = {};
  for (const [key, name] of Object.entries(ENV) as [keyof Settings, string][]) {
    const value = env[name]?.trim();
    if (value === undefined || value === "") continue;
    fromEnvironment.push(key);
    overrides[key] = envValue(key, value);
  }
  const merged = settingsSchema.safeParse({ ...file, ...overrides });
  if (!merged.success) {
    for (const issue of merged.error.issues) {
      const key = issue.path[0] as keyof Settings | undefined;
      problems.push(key !== undefined && fromEnvironment.includes(key) ? `${ENV[key]}: ${issue.message}` : issueText(issue));
    }
    throw new SettingsError(join(dir, SETTINGS_FILE), problems);
  }
  const s = merged.data;
  const model = s.model ?? DEFAULT_MODEL;
  const workdir = s.workdir === undefined || s.workdir === null ? undefined : isAbsolute(s.workdir) ? s.workdir : resolve(dir, s.workdir);
  return {
    appDir: dir,
    dataDir: join(dir, DATA_DIR),
    name: s.name ?? "Teammates",
    model,
    models: [...new Set([model, ...(s.models ?? [])])],
    harness: s.harness ?? "cursor",
    workdir,
    setup: s.setup ?? undefined,
    checks: s.checks ?? [],
    runTimeoutMs: s.runTimeoutMs ?? undefined,
    user: s.user ?? "you",
    port: s.port ?? DEFAULT_PORT,
    disabledKits: s.disabledKits ?? [],
    fromEnvironment,
  };
}

/** A variable's text as the value its setting takes: lists split, numbers read. */
function envValue(key: keyof Settings, value: string): unknown {
  switch (key) {
    case "models":
    case "disabledKits":
      return value.split(",").map((m) => m.trim()).filter((m) => m !== "");
    case "checks":
      return value.split(";").map((c) => c.trim()).filter((c) => c !== "");
    case "port":
    case "runTimeoutMs":
      return /^\d+$/.test(value) ? Number(value) : value;
    default:
      return value;
  }
}
