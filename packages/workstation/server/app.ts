/**
 * The Workstation server for a folder the app kit opened (`createAppCli`'s `start`, or `fsdev dev --app`
 * over `fsdev.config.mts`): its settings resolved, the team working in the repository that holds the
 * folder when coding is on (`codingState`), its store and coding runs in the folder's data root (`.flow-state/data/workstation/`), and
 * the app kit's admin flow and keys route served beside the team's flows for the Settings screen.
 *
 * Every `WORKSTATION_*` variable comes from the launch environment (`opened.launchEnv`), never a found
 * `.env` file: a trusted folder's `.env` reaches `process.env` outside the trust fingerprint, so
 * `WORKSTATION_CHECKS` there would run a command nobody confirmed.
 *
 * A goal's own config sets a scripted coder through `WorkstationAppOverrides.scriptedHarnessStepMs`. A goal
 * that runs the real `flow-state` command can take no override, so `GOAL_HARNESS=stub` (steps
 * `GOAL_HARNESS_STEP_MS` apart, default 2000) is read for it; that read goes once every goal reaches the override.
 */
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { hostLibrariesFrom, kitSettings, pluginIcons, pluginKits, pluginSettingsKey, pluginTrustedKits, resolveScopes, resolveTrust, startPlugins, startSources, type OpenedFolder, type PluginStart, type PluginUpdates } from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import { gitHubAccountFrom } from "@flow-state-dev/core/harness";
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { readOperatorGitHubToken } from "@flow-state-dev/github";
import { setupCommandFrom } from "@flow-state-dev/workspace";
import { openWorkstation, screenshotCommand, type WorkstationOptions } from "../host.mts";
import { devtool } from "../kit.mts";
import { codingState } from "./coding-state.ts";
import { SEARCH_KEYS } from "../src/lib/search-keys.ts";
import { packageRoot } from "./package-root.ts";
import { directKeys, directProviders } from "./direct-providers.ts";
import { fillsUnderNewName } from "./former-fills.ts";
import { pluginAddsFlow, recordingAdds, type PluginAdds } from "./plugin-adds.ts";
import { FORMER, keepFolderSandbox, resolveSettings, type WorkstationConfig } from "./kit.ts";
import { JUDGE_MODEL, helperModel } from "./work-models.ts";

// A plugin imports the packages Workstation depends on, `@flow-state-dev/workforce` among them.
hostLibrariesFrom(import.meta.url);

/** Keys the Settings screen sets beyond every model provider's and gateway's: the coding agents', GitHub's and each web search provider's. */
const APP_KEYS: readonly string[] = ["CLAUDE_CODE_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY", "GITHUB_TOKEN", ...Object.keys(SEARCH_KEYS)];

/**
 * What a test or a goal's own config swaps in, in process: never set from a folder or a request.
 * Each is one `openWorkstation` option (`host.mts`).
 */
export interface WorkstationAppOverrides {
  readonly modelResolver?: ModelResolver;
  /** Who each request is, by the request: a test's second caller. Unset, every request is the folder's `user`. */
  readonly user?: (context: PrincipalResolutionContext) => string | undefined;
  /** The workers' tree, in place of the package's own `workforce/`. */
  readonly tree?: string;
  /** Harnesses beside the lab's own: a goal's scripted planner. */
  readonly moreHarnesses?: WorkstationOptions["moreHarnesses"];
  /** Every coding agent on the scripted harness, its steps this far apart (as `GOAL_HARNESS=stub` sets). */
  readonly scriptedHarnessStepMs?: number;
  /** How long a request's heartbeat may be silent before the server takes it as interrupted. */
  readonly staleThresholdMs?: number;
  /** Kits installed beside the enabled plugins': a goal's workstreams and the flow that opens one. */
  readonly moreKits?: readonly KitInstance[];
  /** The `plugins/` folder Discover lists and updates come from, in place of this checkout's own. */
  readonly plugins?: string;
}

/**
 * Build the server for `opened`. A plugin it can't start with is turned off, and the rest starts
 * (`startPlugins`). From a checkout, the new versions in its `plugins/` go in first, once. A restart that fails is undone by the app kit's restart parent, which
 * puts back the enables and settings it copied and records the failure.
 *
 * @throws What building it throws: a `WORKSTATION_*` variable that doesn't read, a folder the app kit
 *   refuses (`codingState`), a workers' tree that doesn't load.
 */
export async function workstationApp(opened: OpenedFolder<WorkstationConfig>, overrides: WorkstationAppOverrides = {}) {
  const folder = overrides.plugins ?? (await checkoutPlugins());
  const updates = folder === undefined ? undefined : await opened.updatePlugins(folder);
  return startPlugins({ workingRoot: opened.workingRoot, trust: opened.trust }, (start) => build(opened, overrides, start, updates));
}

/**
 * The `plugins/` folder of the checkout Workstation itself runs from, or `undefined` for an installed
 * package: never one of the project it is opened on. Its real path, so a link to it is the same checkout.
 */
export async function checkoutPlugins(from: string = import.meta.url): Promise<string | undefined> {
  const packages = dirname(await realpath(packageRoot(from)));
  const folder = join(dirname(packages), "plugins");
  return basename(packages) === "packages" && existsSync(folder) ? folder : undefined;
}

/** The store in the folder's data root. One made under the app's old name keeps its file name: renaming a SQLite file another process may have open can corrupt it. */
function storeFile(dataRoot: string): string {
  const former = join(dataRoot, `${FORMER.name}.sqlite`);
  return existsSync(former) ? former : join(dataRoot, "workstation.sqlite");
}

async function build(opened: OpenedFolder<WorkstationConfig>, overrides: WorkstationAppOverrides, start: PluginStart, updates: PluginUpdates | undefined) {
  const env = opened.launchEnv;
  const where = { workingRoot: opened.workingRoot, trust: opened.trust };
  const settings = resolveSettings(await keepFolderSandbox(opened.settings, where), env);
  // Once, at start: on in the repository that holds the folder, else off with why. No git or no
  // repository turns coding off and the team still starts; a folder the app kit refuses stays refused.
  const coding = await codingState(opened.workingRoot, settings);
  // Read at each model call, when a teammate is hired or edited and when the page draws the choices, so a saved list needs no restart.
  let models = settings.models;
  const admin = opened.admin({
    operator: settings.user,
    keys: APP_KEYS,
    ...(updates === undefined ? {} : { pluginUpdates: updates }),
    live: { settings: ["models", "modelsOff", "modelsAdded"], apply: (saved) => (models = resolveSettings(saved as WorkstationConfig, env).models) },
  });
  // A goal's config sets the scripted coder as the override. A goal that runs the real `flow-state`
  // command can take none, so `GOAL_HARNESS=stub` is read too; it goes once every goal reaches the override.
  const stepMs = overrides.scriptedHarnessStepMs ?? (env.GOAL_HARNESS === "stub" ? Number(env.GOAL_HARNESS_STEP_MS ?? 2_000) : undefined);
  // The user's `.flow-state/`, then the folder's once trusted: their workers join the team and
  // their enabled plugins install, each with the settings saved on its page (`plugins.<name>`).
  const folders = startSources(where);
  const plugins: KitInstance[] = [];
  // What each plugin adds to the rail, recorded as the start plans the kits, for the Plugins screen.
  const pluginAdds: PluginAdds = {};
  const loaded = await pluginKits(folders);
  // The folder's trust, over each plugin's own settings: a value that runs on this machine applies once `init` confirmed it.
  const pluginsWhere = { ...where, trust: await resolveTrust(opened.workingRoot, pluginTrustedKits(loaded)) };
  for (const plugin of loaded) {
    const { name, kit } = plugin;
    const instance = await start.instance(plugin, async () => {
      // A plugin kit with no `config` takes none.
      const config = kit.configSchema === undefined ? undefined : await kitSettings(kit as never, { key: pluginSettingsKey(name) }).read(pluginsWhere);
      return fillsUnderNewName((config === undefined ? kit() : kit(config as Record<string, unknown>)) as KitInstance);
    });
    plugins.push(recordingAdds(instance, name, pluginAdds));
  }
  return openWorkstation({
    folders,
    pluginsTurnedOff: start.turnedOff.map((plugin) => plugin.name),
    kits: [...plugins, ...(overrides.moreKits ?? []), ...(settings.devtool ? [devtool()] : [])],
    debugReads: settings.devtool && opened.local,
    flows: [...admin.flows, pluginAddsFlow(pluginAdds, await pluginIcons(folders))],
    adapters: [admin.adapter],
    ...(overrides.user === undefined ? {} : { user: overrides.user }),
    ...(overrides.tree === undefined ? {} : { tree: overrides.tree }),
    ...(overrides.moreHarnesses === undefined ? {} : { moreHarnesses: overrides.moreHarnesses }),
    ...(overrides.staleThresholdMs === undefined ? {} : { staleThresholdMs: overrides.staleThresholdMs }),
    // Plugin Manager writes its drafts under this folder's data, and only once the folder is trusted.
    pluginManager: { on: settings.pluginManager, folder: { workingRoot: opened.workingRoot, trusted: opened.trust.trusted, scopes: resolveScopes(where) } },
    store: storeFile(opened.dataRoot),
    model: settings.model,
    models: () => models,
    routeFirst: settings.routeFirst,
    userId: settings.user,
    workdir: coding.repository ?? opened.workingRoot,
    coding,
    runsRoot: join(opened.dataRoot, "runs"),
    // The runtime's own files (blobs) in the folder's data root too, never the launch directory's.
    dataRoot: opened.dataRoot,
    pinned: settings.pinned,
    ...(settings.runTimeoutMs === undefined ? {} : { runTimeoutMs: settings.runTimeoutMs }),
    // Each was checked as one command when the settings were read (`kit.ts`), named where it was written.
    setup: setupCommandFrom(settings.setup, "setup"),
    checks: settings.checks.length === 0 ? undefined : [...settings.checks],
    screenshots: screenshotCommand(env.WORKSTATION_SCREENSHOTS, env.WORKSTATION_SCREENSHOT_PATHS),
    github: readOperatorGitHubToken(),
    agentGitHub: gitHubAccountFrom(env, { token: "WORKSTATION_AGENT_GITHUB_TOKEN", name: "WORKSTATION_AGENT_GIT_NAME", email: "WORKSTATION_AGENT_GIT_EMAIL" }),
    pass: settings.pass,
    claudeUserSettings: settings.claudeUserSettings,
    codexSandbox: settings.codexSandbox,
    githubReads: settings.githubReads,
    ...(settings.address === undefined ? {} : { address: settings.address }),
    codingWorkIn: settings.codingWorkIn,
    codingLandOn: settings.codingLandOn,
    codingModels: settings.codingModels,
    routeOrder: settings.routeOrder,
    backupModels: settings.backupModels,
    // Unless Settings choose otherwise, helper calls and the reviewers' check use their own models where this machine's keys reach them, else the team's.
    // The team's own stands behind the model of each type of work, for when Settings turns that one off, now or while the server runs.
    workModels: Object.fromEntries(
      Object.entries({ utility: helperModel(settings.routeOrder, process.env, settings.models) ?? settings.model, ...settings.workModels }).map(([intent, chosen]) => [intent, [...new Set([chosen, settings.model])]]),
    ),
    ...(describeModelRoute(JUDGE_MODEL, process.env, { routeOrder: settings.routeOrder, routeFirst: settings.routeFirst, allow: settings.models }).available ? {} : { judgeModel: settings.model }),
    providers: directProviders(process.env),
    providerKeys: directKeys(process.env),
    ...(overrides.modelResolver === undefined ? {} : { modelResolver: overrides.modelResolver }),
    ...(stepMs === undefined ? {} : { scriptedHarnessStepMs: stepMs }),
  });
}


