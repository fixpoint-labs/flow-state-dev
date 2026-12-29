/**
 * Teammates' settings: the `teammates` kit's `config` (`kit.mts`), read from `.flow-state/settings.json`
 * → `teammates` (the user file, then the folder's over it) by the app kit (`kitSettings`). The working
 * root is where `teammates` was started, never a value a folder sets.
 *
 * `TEAMMATES_*` variables from the launch environment (`launchEnv`, never a found `.env` file) are
 * read over the settings, so a container or a service unit can pin a value without editing the folder.
 */
import { kitSettings, openAppFolder, resolveTrust, type ReadFrom } from "@flow-state-dev/app/host";
import { z } from "zod";
import { teammates } from "../kit.mts";
import { DEFAULT_MODEL, ROUTES, WORK_MODELS, type WorkModelSetting } from "./work-models.ts";
import { HARNESS_SETTING_GONE } from "./config-schema.ts";
import { enabledModels } from "./model-list.ts";
import type { LandOn, WorkIn } from "@flow-state-dev/harness-manager/kit";

/** The port `teammates start` listens on when `--port` names none. */
export const DEFAULT_PORT = 4400;

/**
 * Teammates' layout before `.flow-state/`, refused by name (BP-034): the settings file, the data
 * folder, and a draft kit's manifest. Nothing reads, moves or deletes them. A bare `kits/` is ordinary
 * in a repository, so only a kit manifest under it counts.
 */
export const OLD_LAYOUT: readonly string[] = ["teammates.json", ".teammates", "kits/*/kit.json"];

/** `settings.json` → `teammates`, as read. */
export type TeammatesConfig = z.output<typeof teammates.configSchema>;

/**
 * Open `workingRoot` for Teammates as `teammates start` opens it: the app kit's `openAppFolder`,
 * with Teammates' kit and its old layout refused by name. What `fsdev.config.mts` and a goal's own
 * config hand `teammatesApp`.
 */
export function openTeammatesFolder(workingRoot: string = process.cwd()) {
  return openAppFolder({ app: "teammates", kit: teammates, workingRoot, principals: "single", oldLayout: OLD_LAYOUT });
}

/** The variable each setting is pinned by. */
const SETTING_VARIABLES = {
  name: "TEAMMATES_NAME",
  model: "TEAMMATES_MODEL",
  models: "TEAMMATES_MODELS",
  coding: "TEAMMATES_CODING",
  setup: "TEAMMATES_SETUP",
  checks: "TEAMMATES_CHECKS",
  pass: "TEAMMATES_PASS",
  claudeUserSettings: "TEAMMATES_CLAUDE_USER_SETTINGS",
  codexSandbox: "TEAMMATES_CODEX_SANDBOX",
  codingWorkIn: "TEAMMATES_CODING_WORK_IN",
  codingLandOn: "TEAMMATES_CODING_LAND_ON",
  runTimeoutMs: "TEAMMATES_RUN_TIMEOUT_MS",
  user: "TEAMMATES_USER",
} as const satisfies Partial<Record<keyof TeammatesConfig, string>>;

/** A setting a variable pins: the Settings screen shows it and doesn't offer to change it. */
export interface PinnedSetting {
  readonly setting: keyof typeof SETTING_VARIABLES;
  readonly variable: string;
  /** What the variable says, as the setting would hold it. */
  readonly value: unknown;
}

/** The settings the server is built from: the kit's, the variables over them, the defaults under both. */
export interface ResolvedSettings {
  readonly name: string;
  readonly model: string;
  /** The only models Teammates calls (`enabledModels`). */
  readonly models: readonly string[];
  /** A model's own first account, by model. */
  readonly routeFirst: Readonly<Record<string, string>>;
  /** Who is asked to serve a model, in order. */
  readonly routeOrder: readonly string[];
  /** The models that answer when nobody can serve the one asked for. */
  readonly backupModels: readonly string[];
  /** The model chosen for each type of work, by intent (`intent/<name>`); an intent nobody chose is absent. */
  readonly workModels: Readonly<Record<string, string>>;
  /** Whether coding is on by the setting; git and the repository decide too (`codingState`). */
  readonly coding: boolean;
  readonly setup: string | undefined;
  readonly checks: readonly string[];
  /** The server's variables every coding run is handed by name, beyond its coding agent's own. */
  readonly pass: readonly string[];
  /** Whether Claude Code runs also load the operator's own `~/.claude` settings. */
  readonly claudeUserSettings: boolean;
  /** Whether Codex runs are sandboxed to their checkout. */
  readonly codexSandbox: boolean;
  /** Where a coding task works, and where its commits go, when it doesn't say. */
  readonly codingWorkIn: WorkIn;
  readonly codingLandOn: LandOn;
  readonly runTimeoutMs: number | undefined;
  readonly user: string;
  /** Plugin Manager on the team. */
  readonly pluginManager: boolean;
  readonly pinned: readonly PinnedSetting[];
}

/** A `TEAMMATES_*` variable that doesn't read as its setting's value. */
class VariableError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Teammates' variables are not valid:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "VariableError";
  }
}

/**
 * `settings`, with a folder's own `codexSandbox: true` kept when the operator hasn't confirmed the
 * folder's values, or has since changed one. Every other unconfirmed value is left out because it would
 * give a run more; leaving this one out would run Codex unsandboxed while Settings shows the box checked.
 * An unconfirmed `false` stays out: it can't turn off the user file's `true`.
 */
export async function keepFolderSandbox(settings: TeammatesConfig, from: ReadFrom): Promise<TeammatesConfig> {
  const own = await kitSettings(teammates).readScope(from, "folder");
  return own?.codexSandbox === true ? { ...settings, codexSandbox: true } : settings;
}

/**
 * `settings` (as `kitSettings(teammates).read` answers them) with each `TEAMMATES_*` variable set in
 * `launchEnv` over them, then the defaults.
 *
 * @throws VariableError naming each variable whose value isn't valid for its setting, or `TEAMMATES_HARNESS`, which is gone.
 */
export function resolveSettings(settings: TeammatesConfig, launchEnv: Readonly<Record<string, string | undefined>>): ResolvedSettings {
  if ((launchEnv.TEAMMATES_HARNESS ?? "").trim() !== "") throw new VariableError([`TEAMMATES_HARNESS ${HARNESS_SETTING_GONE}`]);
  const overrides: Record<string, unknown> = {};
  for (const [setting, variable] of Object.entries(SETTING_VARIABLES) as [keyof typeof SETTING_VARIABLES, string][]) {
    const value = launchEnv[variable]?.trim();
    if (value === undefined || value === "") continue;
    overrides[setting] = variableValue(setting, value);
  }
  // The variables are checked on their own first, so a problem is put to the variable, never the folder's file.
  const pins = teammates.configSchema.partial().safeParse(overrides);
  if (!pins.success) {
    throw new VariableError(pins.error.issues.map((issue) => `${SETTING_VARIABLES[issue.path[0] as keyof typeof SETTING_VARIABLES] ?? issue.path.join(".")}: ${issue.message}`));
  }
  const pinned = (Object.keys(overrides) as (keyof typeof SETTING_VARIABLES)[]).map((setting): PinnedSetting => ({ setting, variable: SETTING_VARIABLES[setting], value: pins.data[setting] }));
  const s: TeammatesConfig = { ...settings, ...pins.data };
  const model = s.model ?? DEFAULT_MODEL;
  return {
    name: s.name ?? "Teammates",
    model,
    models: enabledModels({ model, models: s.models, off: s.modelsOff, added: s.modelsAdded }),
    routeFirst: s.routeFirst ?? {},
    routeOrder: s.routeOrder ?? ROUTES,
    backupModels: s.backupModels ?? [],
    workModels: Object.fromEntries(
      Object.entries(WORK_MODELS).flatMap(([setting, intent]) => {
        const chosen = s[setting as WorkModelSetting];
        return chosen === undefined ? [] : [[intent, chosen]];
      }),
    ),
    coding: s.coding ?? true,
    setup: s.setup,
    checks: s.checks ?? [],
    pass: s.pass ?? [],
    claudeUserSettings: s.claudeUserSettings ?? false,
    codexSandbox: s.codexSandbox ?? false,
    codingWorkIn: s.codingWorkIn ?? "worktree",
    codingLandOn: s.codingLandOn ?? "pull-request",
    runTimeoutMs: s.runTimeoutMs,
    user: s.user ?? "you",
    pluginManager: s.pluginManager ?? true,
    pinned,
  };
}

/** A variable's text as the value its setting takes: lists split, numbers and `true`/`false` read. */
function variableValue(setting: keyof TeammatesConfig, value: string): unknown {
  switch (setting) {
    case "models":
      return value.split(",").map((m) => m.trim()).filter((m) => m !== "");
    case "checks":
      return value.split(";").map((c) => c.trim()).filter((c) => c !== "");
    case "pass":
      return value.split(",");
    case "runTimeoutMs":
      return /^\d+$/.test(value) ? Number(value) : value;
    case "coding":
    case "claudeUserSettings":
    case "codexSandbox":
      return value === "true" ? true : value === "false" ? false : value;
    default:
      return value;
  }
}

/**
 * `workingRoot`'s settings as `start` resolves them: the kit's (the person's, then the folder's once
 * trusted), with the `TEAMMATES_*` variables in `launchEnv` over them. For what runs before the
 * server is built: the sign-in page's name, the start banner, `init` and `doctor`. Settings that
 * don't read count as unset: `start` refuses them, and says why, on its own.
 *
 * @throws VariableError when a `TEAMMATES_*` variable in `launchEnv` isn't valid, as `start` refuses it.
 */
export async function folderSettings(workingRoot: string, launchEnv: Readonly<Record<string, string | undefined>>): Promise<ResolvedSettings> {
  let settings: TeammatesConfig = {};
  try {
    settings = await kitSettings(teammates).read({ workingRoot, trust: await resolveTrust(workingRoot, [teammates]) });
  } catch {
    // Unread: the defaults, under the variables.
  }
  return resolveSettings(settings, launchEnv);
}

