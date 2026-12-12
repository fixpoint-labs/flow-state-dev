/**
 * The `teammates` kit: its `config` is Teammates' settings, read from `.flow-state/settings.json` →
 * `teammates` (the user file, then the folder's over it) by the app kit (`kitSettings`). The fields
 * that run a command on this machine or choose who and what runs it (`user`, `harness`, `setup`,
 * `checks`) are `trustedOnly`: a folder nobody trusted can't set them. The working root is where
 * `teammates` was started, never a value a folder sets.
 *
 * `TEAMMATES_*` variables from the launch environment (`launchEnv`, never a found `.env` file) are
 * read over the settings, so a container or a service unit can pin a value without editing the folder.
 */
import { kitSettings, openAppFolder, resolveTrust } from "@flow-state-dev/app/host";
import { defineKit } from "@flow-state-dev/core";
import { trustedOnly } from "@flow-state-dev/app/kit";
import { checkoutCommandProblem } from "@flow-state-dev/workspace";
import { z } from "zod";
import { HARNESSES } from "./harnesses.ts";

/** The model a new folder answers on. */
const DEFAULT_MODEL = "openai/gpt-6-luna";
/** The port `teammates start` listens on when `--port` names none. */
export const DEFAULT_PORT = 4400;

/**
 * Teammates' layout before `.flow-state/`, refused by name (BP-034): the settings file, the data
 * folder, and a draft kit's manifest. Nothing reads, moves or deletes them. A bare `kits/` is ordinary
 * in a repository, so only a kit manifest under it counts.
 */
export const OLD_LAYOUT: readonly string[] = ["teammates.json", ".teammates", "kits/*/kit.json"];

/** A line a coding run starts with no shell: one command, refused when it is read, where it was written. */
const command = z
  .string()
  .trim()
  .min(1)
  .superRefine((line, ctx) => {
    const problem = checkoutCommandProblem(line);
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
  });

/**
 * `settings.json` → `teammates`. Every key is optional: an empty object is a working folder. Unknown
 * keys are refused by name, so a misspelled setting never reads as unset.
 */
const configSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional().describe("The name in the page's title and the sidebar."),
    model: z.string().trim().min(1).optional().describe("The model the team answers on."),
    models: z.array(z.string().trim().min(1)).optional().describe("The models a teammate may be given in *Edit teammate* and *Hire a teammate*."),
    harness: trustedOnly(z.enum(HARNESSES)).optional().describe("The coding agent a conversation with no *Code with* pick runs its tasks on."),
    setup: trustedOnly(command).optional().describe("A command each fresh coding worktree runs first, such as `pnpm install --frozen-lockfile`."),
    checks: trustedOnly(z.array(command)).optional().describe("The commands a coding run must pass before its task is done."),
    runTimeoutMs: z.number().int().positive().optional().describe("The wall-clock cap on one coding run, in milliseconds. Unset: a run stops after 20 quiet minutes or 4 hours."),
    user: trustedOnly(z.string().trim().min(1)).optional().describe("Who the page acts as: the folder's operator."),
  })
  .strict();

/** `settings.json` → `teammates`, as read. */
export type TeammatesConfig = z.output<typeof configSchema>;

/** The `teammates` kit. It installs nothing itself: `teammates start` builds the server from its settings. */
export const teammatesKit = defineKit({
  name: "teammates",
  config: configSchema,
  install: () => ({ flows: [] }),
});

/**
 * Open `workingRoot` for Teammates as `teammates start` opens it: the app kit's `openAppFolder`,
 * with Teammates' kit and its old layout refused by name. What `fsdev.config.mts` and a goal's own
 * config hand `teammatesApp`.
 */
export function openTeammatesFolder(workingRoot: string = process.cwd()) {
  return openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot, principals: "single", oldLayout: OLD_LAYOUT });
}

/** The variable each setting is pinned by. */
const SETTING_VARIABLES = {
  name: "TEAMMATES_NAME",
  model: "TEAMMATES_MODEL",
  models: "TEAMMATES_MODELS",
  harness: "TEAMMATES_HARNESS",
  setup: "TEAMMATES_SETUP",
  checks: "TEAMMATES_CHECKS",
  runTimeoutMs: "TEAMMATES_RUN_TIMEOUT_MS",
  user: "TEAMMATES_USER",
} as const satisfies Record<keyof TeammatesConfig, string>;

/** A setting a variable pins: the Settings screen shows it and doesn't offer to change it. */
export interface PinnedSetting {
  readonly setting: keyof TeammatesConfig;
  readonly variable: string;
}

/** The settings the server is built from: the kit's, the variables over them, the defaults under both. */
export interface ResolvedSettings {
  readonly name: string;
  readonly model: string;
  readonly models: readonly string[];
  readonly harness: (typeof HARNESSES)[number];
  readonly setup: string | undefined;
  readonly checks: readonly string[];
  readonly runTimeoutMs: number | undefined;
  readonly user: string;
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
 * `settings` (as `kitSettings(teammatesKit).read` answers them) with each `TEAMMATES_*` variable set in
 * `launchEnv` over them, then the defaults.
 *
 * @throws VariableError naming each variable whose value isn't valid for its setting.
 */
export function resolveSettings(settings: TeammatesConfig, launchEnv: Readonly<Record<string, string | undefined>>): ResolvedSettings {
  const overrides: Record<string, unknown> = {};
  const pinned: PinnedSetting[] = [];
  for (const [setting, variable] of Object.entries(SETTING_VARIABLES) as [keyof TeammatesConfig, string][]) {
    const value = launchEnv[variable]?.trim();
    if (value === undefined || value === "") continue;
    pinned.push({ setting, variable });
    overrides[setting] = variableValue(setting, value);
  }
  // The variables are checked on their own first, so a problem is put to the variable, never the folder's file.
  const pins = configSchema.partial().safeParse(overrides);
  if (!pins.success) {
    throw new VariableError(pins.error.issues.map((issue) => `${SETTING_VARIABLES[issue.path[0] as keyof TeammatesConfig] ?? issue.path.join(".")}: ${issue.message}`));
  }
  const s: TeammatesConfig = { ...settings, ...pins.data };
  const model = s.model ?? DEFAULT_MODEL;
  return {
    name: s.name ?? "Teammates",
    model,
    models: [...new Set([model, ...(s.models ?? [])])],
    harness: s.harness ?? "cursor",
    setup: s.setup,
    checks: s.checks ?? [],
    runTimeoutMs: s.runTimeoutMs,
    user: s.user ?? "you",
    pinned,
  };
}

/** A variable's text as the value its setting takes: lists split, numbers read. */
function variableValue(setting: keyof TeammatesConfig, value: string): unknown {
  switch (setting) {
    case "models":
      return value.split(",").map((m) => m.trim()).filter((m) => m !== "");
    case "checks":
      return value.split(";").map((c) => c.trim()).filter((c) => c !== "");
    case "runTimeoutMs":
      return /^\d+$/.test(value) ? Number(value) : value;
    default:
      return value;
  }
}

/**
 * The team's name for `workingRoot`, as `start` resolves it: the kit's settings (the person's, then
 * the folder's), with `TEAMMATES_NAME` from `launchEnv` over them, as of when `serve` started.
 * Settings that don't read leave the variable, or the default: `start` refuses them, and says why,
 * right after.
 *
 * @throws VariableError when a `TEAMMATES_*` variable in `launchEnv` isn't valid, as `start` refuses it.
 */
export async function teamName(workingRoot: string, launchEnv: Readonly<Record<string, string | undefined>>): Promise<string> {
  try {
    const settings = await kitSettings(teammatesKit).read({ workingRoot, trust: await resolveTrust(workingRoot, [teammatesKit]) });
    return resolveSettings(settings, launchEnv).name;
  } catch {
    return resolveSettings({}, launchEnv).name;
  }
}

