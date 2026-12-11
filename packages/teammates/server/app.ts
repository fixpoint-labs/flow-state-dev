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
 * `GOAL_HARNESS=stub` is for goal checks only: every coding worker runs on a scripted harness whose
 * steps are `GOAL_HARNESS_STEP_MS` apart (default 2000).
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { OpenedFolder } from "@flow-state-dev/app/host";
import { gitHubAccountFrom } from "@flow-state-dev/core/harness";
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { setupCommandFrom } from "@flow-state-dev/workspace";
import { openTeammates, screenshotCommand, REVIEWERS_EDIT_MODEL, UTILITY_MODEL, type TeammatesOptions } from "../host.mts";
import { resolveSettings, type TeammatesConfig } from "./kit.ts";
import { recordGoodStart, recoverFromFailedStart } from "./recover.ts";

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
 * Names that point git at another repository, index or object store, or load code into it: never
 * passed to a git Teammates runs, whatever the environment it was started with holds.
 */
const GIT_STEERING = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE", "LD_PRELOAD", "LD_LIBRARY_PATH"] as const;

/** This process's environment without {@link GIT_STEERING}: what each git Teammates runs gets. */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of GIT_STEERING) delete out[name];
  return out;
}

/**
 * The repository the team works in: the one holding `workingRoot`, at its top.
 *
 * @throws Error naming the folder when no git repository holds it, or git isn't installed.
 */
function workingRepository(workingRoot: string): string {
  try {
    return resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: workingRoot, stdio: "pipe", encoding: "utf8", env: gitEnv() }).trim());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("teammates: git is not installed. Install git (on a Mac: xcode-select --install) and start again.");
    // Git refuses a repository another user owns (a host bind mount, say). Teammates never turns that
    // check off: it is what keeps a tree someone else made, and its hooks, out of what runs here.
    if (/dubious ownership/.test(String((error as { stderr?: unknown }).stderr ?? ""))) throw new Error(ownedByAnother(workingRoot));
    throw new Error(`teammates: ${workingRoot} is not in a git repository, and the team works in one. Run: git init ${workingRoot}`);
  }
}

/** Why a folder another user owns is refused, and the two ways to fix it. */
function ownedByAnother(workingRoot: string): string {
  const { uid, gid } = statSync(workingRoot);
  return (
    `teammates: ${workingRoot} belongs to uid ${uid}, and git refuses a repository another user owns. ` +
    `Run Teammates as that user (in Docker: docker run --user ${uid}:${gid} …), or take the folder over: chown -R $(id -u):$(id -g) ${workingRoot}`
  );
}

/**
 * Build the server for `opened`. A start that fails after a change puts the settings back to the
 * last good start's (`recover.ts`) before the failure goes on to the app kit, which records it.
 *
 * @throws What building it throws: a `TEAMMATES_*` variable that doesn't read, a folder no repository
 *   holds, a workers' tree that doesn't load.
 */
export async function teammatesApp(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides = {}) {
  try {
    const state = await build(opened, overrides);
    // Built: these settings start. A failure to record that is logged, never a failed start.
    await recordGoodStart(opened.workingRoot, opened.dataRoot).catch((error: unknown) => {
      process.stderr.write(`teammates: couldn't record this start as the last good one: ${errorText(error)}\n`);
    });
    return state;
  } catch (error) {
    if (await recoverFromFailedStart(opened.workingRoot, opened.dataRoot).catch(() => false)) {
      process.stderr.write("teammates: the settings didn't start, so they were put back as they last worked. Start again to use them.\n");
    }
    throw error;
  }
}

async function build(opened: OpenedFolder<TeammatesConfig>, overrides: TeammatesAppOverrides) {
  const env = opened.launchEnv;
  const settings = resolveSettings(opened.settings, env);
  const workdir = workingRepository(opened.workingRoot);
  const admin = opened.admin({ operator: settings.user, keys: APP_KEYS });
  const stepMs = overrides.scriptedHarnessStepMs ?? (env.GOAL_HARNESS === "stub" ? Number(env.GOAL_HARNESS_STEP_MS ?? 2_000) : undefined);
  return openTeammates({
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

