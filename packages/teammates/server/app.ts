/**
 * The Teammates server for a folder the app kit opened (`createAppCli`'s `start`, or `fsdev dev --app`
 * over `fsdev.config.mts`): its settings resolved, the team working in the repository that holds the
 * folder, its store and coding runs in the folder's data root (`.flow-state/data/teammates/`), and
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
import { checkPlugin, kitSettings, pluginKits, pluginSettingsKey, readEnables, resolveScopes, workingRepositoryTop, type OpenedFolder } from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { gitHubAccountFrom } from "@flow-state-dev/core/harness";
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { setupCommandFrom } from "@flow-state-dev/workspace";
import { openTeammates, screenshotCommand, REVIEWERS_EDIT_MODEL, UTILITY_MODEL, type TeammatesOptions } from "../host.mts";
import { resolveSettings, type TeammatesConfig } from "./kit.ts";

/** Keys the Settings screen sets beyond every model provider's and gateway's: the coding agents' and GitHub's. */
const APP_KEYS: readonly string[] = ["CODEX_API_KEY", "CURSOR_API_KEY", "GITHUB_TOKEN"];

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
}

/**
 * The repository the team works in: the one holding `workingRoot`, at its top. A folder inside a
 * larger repository (a monorepo package) works in it, unless that repository's top is `$HOME` or
 * above it (the app kit's `workingRepositoryTop`).
 *
 * @throws Error naming the folder when no git repository holds it, or git isn't installed;
 *   AppHostError naming the repository when its top is `$HOME` or above it.
 */
async function workingRepository(workingRoot: string): Promise<string> {
  // The app kit's check, shared with `init` and `start` (which run it before writing anything); here
  // too for a host that opens the folder without them (`fsdev dev`, a goal's config). The workspace's host git (an allowlisted environment, hooks and fsmonitor
  // off), git's own message for any failure but "not a git repository".
  const top = await workingRepositoryTop(workingRoot);
  if (top === undefined) throw new Error(`teammates: ${workingRoot} is not in a git repository, and the team works in one. Run: teammates init ${workingRoot}`);
  return top;
}

/**
 * Build the server for `opened`. A restart that fails is undone by the app kit's `start`, which puts
 * back the last good start's settings and records the failure.
 *
 * @throws What building it throws: a `TEAMMATES_*` variable that doesn't read, a folder no repository
 *   holds, a workers' tree that doesn't load.
 */
export async function teammatesApp(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides = {}) {
  return build(opened, overrides);
}

async function build(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides) {
  const env = opened.launchEnv;
  const settings = resolveSettings(opened.settings, env);
  const workdir = await workingRepository(opened.workingRoot);
  const admin = opened.admin({ operator: settings.user, keys: APP_KEYS });
  // A goal's config sets the scripted coder as the override. A goal that runs the real `teammates`
  // command can take none, so `GOAL_HARNESS=stub` is read too; it goes once every goal reaches the override.
  const stepMs = overrides.scriptedHarnessStepMs ?? (env.GOAL_HARNESS === "stub" ? Number(env.GOAL_HARNESS_STEP_MS ?? 2_000) : undefined);
  // The user's `.flow-state/`, then the folder's once trusted: their workers join the team and
  // their enabled plugins install, each with the settings saved on its page (`plugins.<name>`).
  const where = { workingRoot: opened.workingRoot, trust: opened.trust };
  const scopes = resolveScopes(where);
  const folderScope = scopes.find((scope) => scope.scope === "folder")!.path;
  const folders: FolderSources = { scopes, trusted: (path) => path === folderScope && opened.trust.trusted, enables: readEnables, plugin: checkPlugin };
  const plugins: KitInstance[] = [];
  for (const { name, kit } of await pluginKits(folders)) {
    // A plugin kit with no `config` takes none.
    const config = kit.configSchema === undefined ? undefined : await kitSettings(kit as never, { key: pluginSettingsKey(name) }).read(where);
    plugins.push((config === undefined ? kit() : kit(config as Record<string, unknown>)) as KitInstance);
  }
  return openTeammates({
    folders,
    kits: plugins,
    flows: [admin.flow],
    adapters: [admin.adapter],
    ...(overrides.user === undefined ? {} : { user: overrides.user }),
    ...(overrides.tree === undefined ? {} : { tree: overrides.tree }),
    ...(overrides.moreHarnesses === undefined ? {} : { moreHarnesses: overrides.moreHarnesses }),
    store: join(opened.dataRoot, "teammates.sqlite"),
    model: settings.model,
    models: settings.models,
    userId: settings.user,
    workdir,
    runsRoot: join(opened.dataRoot, "runs"),
    // The runtime's own files (blobs) in the folder's data root too, never the launch directory's.
    dataRoot: opened.dataRoot,
    harness: settings.harness,
    // Each with the value it pins, as read: the Settings screen formats it as its field does.
    pinned: settings.pinned.map(({ setting, variable }) => ({ setting, variable, value: settings[setting] })),
    ...(settings.runTimeoutMs === undefined ? {} : { runTimeoutMs: settings.runTimeoutMs }),
    // Each was checked as one command when the settings were read (`kit.ts`), named where it was written.
    setup: setupCommandFrom(settings.setup, "setup"),
    checks: settings.checks.length === 0 ? undefined : [...settings.checks],
    screenshots: screenshotCommand(env.TEAMMATES_SCREENSHOTS, env.TEAMMATES_SCREENSHOT_PATHS),
    github: readOperatorGitHubToken(),
    agentGitHub: gitHubAccountFrom(env, { token: "TEAMMATES_AGENT_GITHUB_TOKEN", name: "TEAMMATES_AGENT_GIT_NAME", email: "TEAMMATES_AGENT_GIT_EMAIL" }),
    // Helper calls and the reviewers' check use their own models where this machine's keys reach them, else the team's.
    utilityModel: reachable(UTILITY_MODEL) ? UTILITY_MODEL : settings.model,
    ...(reachable(REVIEWERS_EDIT_MODEL) ? {} : { judgeModel: settings.model }),
    modelResolver: overrides.modelResolver ?? opened.models(),
    ...(stepMs === undefined ? {} : { scriptedHarnessStepMs: stepMs }),
  });
}

/** Whether this process's keys (the ones start-up applied) reach `model`. */
const reachable = (model: string) => describeModelRoute(model, process.env).available;

