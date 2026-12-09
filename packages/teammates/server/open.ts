/**
 * An app folder, opened: its settings and keys read, and the Teammates server built from them with
 * `openTeammates` (`host.mts`). The package's `fsdev.config.mts` is its one caller, so every route
 * that serves the app (`teammates start`, `fsdev dev` in a checkout) opens a folder the same way.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitHubAccountFrom } from "@flow-state-dev/core/harness";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { describeModelRoute } from "@flow-state-dev/core/models";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { setupCommandFrom } from "@flow-state-dev/workspace";
import { openTeammates, screenshotCommand, REVIEWERS_EDIT_MODEL, UTILITY_MODEL } from "../host.mts";
import { adminKeysAdapter, adminKit } from "./admin.ts";
import { folderFingerprint, KEYS } from "./admin-ops.ts";
import { kitFilesAdapter } from "./kit-files.ts";
import { loadKits } from "./kits/load.ts";
import type { KitScreens } from "./kits/screens.ts";
import { appSettings, type ResolvedSettings } from "./settings.ts";

/** The workspace the app keeps when no working folder is set, inside its data folder. */
export const OWN_WORKSPACE = "workspace";

/** An opened app folder: the server and what it was built from. */
export interface OpenedApp {
  readonly state: Awaited<ReturnType<typeof openTeammates>>;
  readonly settings: ResolvedSettings;
  /** The working folder the team works in: the setting's, or the app's own workspace. */
  readonly workdir: string;
  /** The kits in `kits/` that run. */
  readonly kits: readonly string[];
  /** Each kit's screens: built, or why they didn't. */
  readonly screens: KitScreens;
}

/** What a test or a goal swaps in; never set from an app folder. */
export interface OpenAppOverrides {
  readonly env?: NodeJS.ProcessEnv;
  readonly modelResolver?: ModelResolver;
  /** Every coding agent runs on the scripted harness, its steps this far apart. */
  readonly scriptedHarnessStepMs?: number;
  /** How the Settings screen's Restart, and Kit Builder's apply, start the server again; without it, both are refused. */
  readonly restart?: () => void;
  /** The port; `0` takes a free one. Default: the app's `port` setting. A restart keeps it. */
  readonly port?: number;
}

/**
 * What `startServer` (`start.ts`) hands the config fsdev loads for it: overrides for the config's
 * {@link openTeammatesApp}, and a slot the config puts the opened app in. Process-wide, as
 * `TEAMMATES_APP` is, since fsdev imports the config itself and can load its own copy of this module.
 */
export interface StartExchange {
  readonly overrides: OpenAppOverrides;
  opened?: OpenedApp;
}

const EXCHANGE = Symbol.for("@flow-state-dev/teammates:start-exchange");
const slot = globalThis as { [EXCHANGE]?: StartExchange };

/** The exchange `startServer` set in this process, or `undefined` when fsdev was run on the config directly. */
export const startExchange = (): StartExchange | undefined => slot[EXCHANGE];

/** Set the exchange for the config fsdev is about to load, or clear it with `undefined`. */
export function setStartExchange(exchange: StartExchange | undefined): void {
  if (exchange === undefined) delete slot[EXCHANGE];
  else slot[EXCHANGE] = exchange;
}

/**
 * Open the app folder at `appDir`: read `.env.local` into the environment (a variable already set
 * wins), read the settings, make the data folder and, with no working folder set, the app's own
 * workspace, then build the server.
 *
 * @throws SettingsError for a bad `teammates.json` or variable; an Error naming the working folder
 *   when it is missing or not a git checkout, or when git isn't installed.
 */
export async function openTeammatesApp(appDir: string, overrides: OpenAppOverrides = {}): Promise<OpenedApp> {
  const env = overrides.env ?? process.env;
  // Read before the file loads: a key already in the environment is one the Settings screen can't change.
  const keysFromEnvironment = new Set(KEYS.map((k) => k.name).filter((name) => env[name]));
  const startedFrom = folderFingerprint(appDir);
  const settings = appSettings(appDir, env);
  mkdirSync(settings.dataDir, { recursive: true });
  const workdir = settings.workdir ?? ownWorkspace(settings.dataDir);
  const { installed, team, screens } = await loadKits(settings.appDir, settings.dataDir, settings.disabledKits);
  const restarts = { ...(overrides.restart === undefined ? {} : { restart: overrides.restart }), ...(overrides.port === undefined ? {} : { port: overrides.port }) };
  const admin = adminKit({ appDir: settings.appDir, env, keysFromEnvironment, startedFrom, screens: () => screens.urls, ...restarts });
  const state = await openTeammates({
    tree: team.tree,
    generated: team.generated,
    kits: [...team.kits, admin],
    kitBuilder: { appDir: settings.appDir, env, ...restarts },
    adapters: [adminKeysAdapter(settings.appDir), kitFilesAdapter(settings.appDir, screens)],
    store: join(settings.dataDir, "teammates.sqlite"),
    model: settings.model,
    models: settings.models,
    userId: settings.user,
    workdir,
    runsRoot: join(settings.dataDir, "runs"),
    harness: settings.harness,
    ...(settings.runTimeoutMs === undefined ? {} : { runTimeoutMs: settings.runTimeoutMs }),
    // Each was checked as one command when the settings were read (`settings.ts`), named where it was written.
    setup: setupCommandFrom(settings.setup, "setup"),
    checks: settings.checks.length === 0 ? undefined : [...settings.checks],
    screenshots: screenshotCommand(env.TEAMMATES_SCREENSHOTS, env.TEAMMATES_SCREENSHOT_PATHS),
    github: readOperatorGitHubToken(),
    agentGitHub: gitHubAccountFrom(env, { token: "TEAMMATES_AGENT_GITHUB_TOKEN", name: "TEAMMATES_AGENT_GIT_NAME", email: "TEAMMATES_AGENT_GIT_EMAIL" }),
    // Helper calls and the reviewers' check use their own models where this machine's keys reach them, else the team's.
    utilityModel: reachable(UTILITY_MODEL, env) ? UTILITY_MODEL : settings.model,
    ...(reachable(REVIEWERS_EDIT_MODEL, env) ? {} : { judgeModel: settings.model }),
    ...(overrides.modelResolver === undefined ? {} : { modelResolver: overrides.modelResolver }),
    ...(overrides.scriptedHarnessStepMs === undefined ? {} : { scriptedHarnessStepMs: overrides.scriptedHarnessStepMs }),
  }).catch((error: unknown) => {
    // An error about the merged tree names the kit file it came from.
    if (error instanceof Error) error.message = team.explain(error.message);
    throw error;
  });
  return { state, settings, workdir, kits: installed.filter((kit) => !kit.builtIn).map((kit) => kit.manifest.name), screens };
}

/** Whether `env`'s keys reach `model`. */
const reachable = (model: string, env: NodeJS.ProcessEnv) => describeModelRoute(model, env).available;

/**
 * The app's own workspace in `dataDir`: a git checkout with one commit, made the first time. The
 * team reads and writes there, and coding tasks land there, until a working folder is set. The kit
 * check makes one in its scratch folder, to build the team in.
 *
 * @throws When git isn't installed, naming what to install.
 */
export function ownWorkspace(dataDir: string): string {
  const dir = join(dataDir, OWN_WORKSPACE);
  if (existsSync(join(dir, ".git"))) return dir;
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  try {
    git("init", "--quiet", "--initial-branch=main");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("teammates: git is not installed. Install git (on a Mac: xcode-select --install) and start again.");
    throw error;
  }
  writeFileSync(join(dir, ".gitignore"), ".fsdev/\n");
  writeFileSync(join(dir, "README.md"), "# Workspace\n\nThe team's working folder. Set `workdir` in Settings to work in one of your own repositories instead.\n");
  git("add", "-A");
  git("-c", "user.name=Teammates", "-c", "user.email=teammates@localhost", "commit", "--quiet", "-m", "Start the workspace");
  return dir;
}
