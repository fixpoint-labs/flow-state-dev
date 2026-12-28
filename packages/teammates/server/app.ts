/**
 * The Teammates server for a folder the app kit opened (`createAppCli`'s `start`, or `fsdev dev --app`
 * over `fsdev.config.mts`): its settings resolved, the team working in the repository that holds the
 * folder when coding is on (`codingState`), its store and coding runs in the folder's data root (`.flow-state/data/teammates/`), and
 * the app kit's admin flow and keys route served beside the team's flows for the Settings screen.
 *
 * Every `TEAMMATES_*` variable comes from the launch environment (`opened.launchEnv`), never a found
 * `.env` file: a trusted folder's `.env` reaches `process.env` outside the trust fingerprint, so
 * `TEAMMATES_CHECKS` there would run a command nobody confirmed.
 *
 * A goal's own config sets a scripted coder through `TeammatesAppOverrides.scriptedHarnessStepMs`. A goal
 * that runs the real `teammates` command can take no override, so `GOAL_HARNESS=stub` (steps
 * `GOAL_HARNESS_STEP_MS` apart, default 2000) is read for it; that read goes once every goal reaches the override.
 */
import { join } from "node:path";
import { hostLibrariesFrom, kitSettings, pluginKits, pluginSettingsKey, resolveScopes, startSources, type OpenedFolder } from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import { gitHubAccountFrom } from "@flow-state-dev/core/harness";
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { setupCommandFrom } from "@flow-state-dev/workspace";
import { openTeammates, screenshotCommand, REVIEWERS_EDIT_MODEL, type TeammatesOptions } from "../host.mts";
import { codingState } from "./coding-state.ts";
import { directProviders } from "./direct-providers.ts";
import { resolveSettings, type TeammatesConfig } from "./kit.ts";
import { helperModel, includesModel } from "./work-models.ts";

// A plugin imports the packages Teammates depends on, `@flow-state-dev/workforce` among them.
hostLibrariesFrom(import.meta.url);

/** Keys the Settings screen sets beyond every model provider's and gateway's: the coding agents' and GitHub's. */
const APP_KEYS: readonly string[] = ["CLAUDE_CODE_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY", "GITHUB_TOKEN"];

/**
 * What a test or a goal's own config swaps in, in process: never set from a folder or a request.
 * Each is one `openTeammates` option (`host.mts`).
 */
export interface TeammatesAppOverrides {
  readonly modelResolver?: ModelResolver;
  /** Who each request is, by the request: a test's second caller. Unset, every request is the folder's `user`. */
  readonly user?: (context: PrincipalResolutionContext) => string | undefined;
  /** The workers' tree, in place of the package's own `workforce/`. */
  readonly tree?: string;
  /** Harnesses beside the lab's own: a goal's scripted planner. */
  readonly moreHarnesses?: TeammatesOptions["moreHarnesses"];
  /** Every coding agent on the scripted harness, its steps this far apart (as `GOAL_HARNESS=stub` sets). */
  readonly scriptedHarnessStepMs?: number;
  /** Kits installed beside the enabled plugins': a goal's workstreams and the flow that opens one. */
  readonly moreKits?: readonly KitInstance[];
}

/**
 * Build the server for `opened`. A restart that fails is undone by the app kit's restart parent, which
 * puts back the enables and settings it copied and records the failure.
 *
 * @throws What building it throws: a `TEAMMATES_*` variable that doesn't read, a folder the app kit
 *   refuses (`codingState`), a workers' tree that doesn't load.
 */
export async function teammatesApp(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides = {}) {
  return build(opened, overrides);
}

async function build(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides) {
  const env = opened.launchEnv;
  const settings = resolveSettings(opened.settings, env);
  // Once, at start: on in the repository that holds the folder, else off with why. No git or no
  // repository turns coding off and the team still starts; a folder the app kit refuses stays refused.
  const coding = await codingState(opened.workingRoot, settings);
  if (overrides.modelResolver === undefined && !includesModel(settings.models, settings.model)) {
    console.warn(`teammates: the team's model, ${settings.model}, is turned off or not on the list of models, so no teammate can answer on it. Turn it on or add it in Settings, under Models, or choose another.`);
  }
  const admin = opened.admin({ operator: settings.user, keys: APP_KEYS });
  // A goal's config sets the scripted coder as the override. A goal that runs the real `teammates`
  // command can take none, so `GOAL_HARNESS=stub` is read too; it goes once every goal reaches the override.
  const stepMs = overrides.scriptedHarnessStepMs ?? (env.GOAL_HARNESS === "stub" ? Number(env.GOAL_HARNESS_STEP_MS ?? 2_000) : undefined);
  // The user's `.flow-state/`, then the folder's once trusted: their workers join the team and
  // their enabled plugins install, each with the settings saved on its page (`plugins.<name>`).
  const where = { workingRoot: opened.workingRoot, trust: opened.trust };
  const folders = startSources(where);
  const plugins: KitInstance[] = [];
  for (const { name, kit } of await pluginKits(folders)) {
    // A plugin kit with no `config` takes none.
    const config = kit.configSchema === undefined ? undefined : await kitSettings(kit as never, { key: pluginSettingsKey(name) }).read(where);
    plugins.push((config === undefined ? kit() : kit(config as Record<string, unknown>)) as KitInstance);
  }
  return openTeammates({
    folders,
    kits: [...plugins, ...(overrides.moreKits ?? [])],
    flows: [...admin.flows],
    adapters: [admin.adapter],
    ...(overrides.user === undefined ? {} : { user: overrides.user }),
    ...(overrides.tree === undefined ? {} : { tree: overrides.tree }),
    ...(overrides.moreHarnesses === undefined ? {} : { moreHarnesses: overrides.moreHarnesses }),
    // Plugin Manager writes its drafts under this folder's data, and only once the folder is trusted.
    pluginManager: { on: settings.pluginManager, folder: { workingRoot: opened.workingRoot, trusted: opened.trust.trusted, scopes: resolveScopes(where) } },
    store: join(opened.dataRoot, "teammates.sqlite"),
    model: settings.model,
    models: settings.models,
    routeFirst: settings.routeFirst,
    userId: settings.user,
    workdir: coding.repository ?? opened.workingRoot,
    coding,
    runsRoot: join(opened.dataRoot, "runs"),
    // The runtime's own files (blobs) in the folder's data root too, never the launch directory's.
    dataRoot: opened.dataRoot,
    // Each with the value it pins, as read: the Settings screen formats it as its field does.
    pinned: settings.pinned.map(({ setting, variable }) => ({ setting, variable, value: settings[setting] })),
    ...(settings.runTimeoutMs === undefined ? {} : { runTimeoutMs: settings.runTimeoutMs }),
    // Each was checked as one command when the settings were read (`kit.ts`), named where it was written.
    setup: setupCommandFrom(settings.setup, "setup"),
    checks: settings.checks.length === 0 ? undefined : [...settings.checks],
    screenshots: screenshotCommand(env.TEAMMATES_SCREENSHOTS, env.TEAMMATES_SCREENSHOT_PATHS),
    github: readOperatorGitHubToken(),
    agentGitHub: gitHubAccountFrom(env, { token: "TEAMMATES_AGENT_GITHUB_TOKEN", name: "TEAMMATES_AGENT_GIT_NAME", email: "TEAMMATES_AGENT_GIT_EMAIL" }),
    pass: settings.pass,
    claudeUserSettings: settings.claudeUserSettings,
    routeOrder: settings.routeOrder,
    backupModels: settings.backupModels,
    // Unless Settings choose otherwise, helper calls and the reviewers' check use their own models where this machine's keys reach them, else the team's.
    workModels: { utility: helperModel(settings.routeOrder, process.env, settings.models) ?? settings.model, ...settings.workModels },
    ...(describeModelRoute(REVIEWERS_EDIT_MODEL, process.env, { routeOrder: settings.routeOrder, routeFirst: settings.routeFirst, allow: settings.models }).available ? {} : { judgeModel: settings.model }),
    providers: directProviders(process.env),
    ...(overrides.modelResolver === undefined ? {} : { modelResolver: overrides.modelResolver }),
    ...(stepMs === undefined ? {} : { scriptedHarnessStepMs: stepMs }),
  });
}


