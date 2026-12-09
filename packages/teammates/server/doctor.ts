/**
 * `teammates doctor`: what an app folder needs before it starts, each line saying what is wrong and
 * what to do. The checks only read: nothing is written, and no server is started.
 */
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describeModelRoute } from "@flow-state-dev/core/models";
import { errorText } from "@flow-state-dev/core/helpers";
import { codingAgents } from "../src/lib/coding-harnesses.ts";
import { TEAMMATES_COMMAND } from "./init.ts";
import { listKits, versionProblem } from "./kits/manifest.ts";
import { appSettings, SETTINGS_FILE, type ResolvedSettings } from "./settings.ts";

/**
 * One check's outcome. `off` is something not set up that nothing needs yet; `warn` is a problem the
 * app starts with; `fail` stops it or the work it names.
 */
export interface Check {
  readonly name: string;
  readonly status: "ok" | "off" | "warn" | "fail";
  readonly detail: string;
  /** What to do about it, when it isn't `ok`. */
  readonly fix?: string;
}

/** The lowest Node major the package runs on, as `engines` says. */
const NODE_MAJOR = 24;

/**
 * Check the app folder at `appDir`. Its `.env.local` is loaded into `env` first, as `teammates start`
 * loads it: a variable already set wins. The coding agents read the server's `process.env`, so
 * their readiness sees the folder's keys only when `env` is `process.env`, the default. Readiness is
 * asked of each coding agent, which can take a few seconds.
 */
export async function checkAppFolder(appDir: string, env: NodeJS.ProcessEnv = process.env): Promise<Check[]> {
  const checks: Check[] = [];
  const major = Number(process.versions.node.split(".")[0]);
  checks.push(
    major >= NODE_MAJOR
      ? { name: "Node", status: "ok", detail: process.versions.node }
      : { name: "Node", status: "fail", detail: `${process.versions.node} is older than ${NODE_MAJOR}`, fix: `Install Node ${NODE_MAJOR} or newer from https://nodejs.org` },
  );
  checks.push(gitCheck());
  if (!existsSync(join(appDir, SETTINGS_FILE))) {
    checks.push({ name: "App folder", status: "fail", detail: `${appDir} has no ${SETTINGS_FILE}`, fix: `Run: ${TEAMMATES_COMMAND} init <folder>, or run this in an app folder` });
    return checks;
  }
  let settings: ResolvedSettings;
  try {
    settings = appSettings(appDir, env);
  } catch (error) {
    checks.push({ name: "Settings", status: "fail", detail: errorText(error), fix: `Fix ${SETTINGS_FILE}, or the variable it names` });
    return checks;
  }
  checks.push({ name: "Settings", status: "ok", detail: `${SETTINGS_FILE} reads${settings.fromEnvironment.length === 0 ? "" : `; set by variables: ${settings.fromEnvironment.join(", ")}`}` });
  for (const model of settings.models) {
    const route = describeModelRoute(model, env);
    checks.push(
      route.available
        ? { name: `Model ${model}`, status: "ok", detail: `through ${route.via}` }
        : { name: `Model ${model}`, status: model === settings.model ? "fail" : "warn", detail: route.reason, fix: "Add a key to .env.local: AI_GATEWAY_API_KEY reaches every provider, or a provider's own (OPENAI_API_KEY, ANTHROPIC_API_KEY)" },
    );
  }
  checks.push(workdirCheck(settings), kitsCheck(settings));
  for (const harness of codingAgents(undefined).harnesses()) {
    try {
      const ready = await harness.readiness();
      const isDefault = harness.id === settings.harness;
      checks.push(
        ready.ready
          ? { name: `Coding agent ${harness.label ?? harness.id}`, status: "ok", detail: `ready${ready.credential === undefined ? "" : ` (${ready.credential === "login" ? "signed in" : "API key"})`}${isDefault ? ", the default" : ""}` }
          : { name: `Coding agent ${harness.label ?? harness.id}`, status: isDefault ? "warn" : "off", detail: `not set up: ${ready.reason}`, ...(isDefault || ready.remedy !== undefined ? { fix: ready.remedy ?? "Sign in to it, or pick another default coding agent in Settings" } : {}) },
      );
    } catch (error) {
      checks.push({ name: `Coding agent ${harness.label ?? harness.id}`, status: "warn", detail: `couldn't check: ${errorText(error)}` });
    }
  }
  checks.push(
    env.GITHUB_TOKEN
      ? { name: "GitHub", status: "ok", detail: "GITHUB_TOKEN is set: routines can follow pull requests" }
      : { name: "GitHub", status: "off", detail: "no GITHUB_TOKEN: routines that follow pull requests are off (gh auth token is read at start if gh is signed in)" },
  );
  return checks;
}

/** Whether git runs: coding tasks and the app's own workspace need it. */
function gitCheck(): Check {
  try {
    const version = execFileSync("git", ["--version"], { stdio: "pipe" }).toString().trim();
    return { name: "git", status: "ok", detail: version };
  } catch {
    return { name: "git", status: "fail", detail: "git is not installed", fix: "Install git (on a Mac: xcode-select --install)" };
  }
}

/** The kits the app runs: each reads, and runs on this Teammates. Whether their code loads, `start` says. */
function kitsCheck(settings: ResolvedSettings): Check {
  try {
    const kits = listKits(settings.appDir, { disabled: settings.disabledKits });
    const problems = kits.flatMap((kit) => versionProblem(kit.manifest) ?? []);
    if (problems.length > 0) return { name: "Kits", status: "fail", detail: problems.join("; "), fix: "Update Teammates, or remove the kit with: teammates kit remove <name>" };
    // The same rule `assembleTeam` refuses a start on: some kit has to bring a workforce/ tree.
    if (!kits.some((kit) => kit.workforceDir !== undefined)) return { name: "Kits", status: "fail", detail: "no team: the starter team is off and no kit in kits/ has a workforce/ folder", fix: "Take starter out of disabledKits in teammates.json, or add a kit with a team" };
    const off = settings.disabledKits.length === 0 ? "" : `; off: ${settings.disabledKits.join(", ")}`;
    return { name: "Kits", status: "ok", detail: `${kits.map((kit) => `${kit.manifest.name} ${kit.manifest.version}`).join(", ")}${off}` };
  } catch (error) {
    return { name: "Kits", status: "fail", detail: errorText(error), fix: "Fix the kit it names, or remove it with: teammates kit remove <name>" };
  }
}

/** Whether the working folder is a git checkout, or the app keeps its own. */
function workdirCheck(settings: ResolvedSettings): Check {
  if (settings.workdir === undefined) return { name: "Working folder", status: "ok", detail: "none set: the team works in the app's own workspace (.teammates/workspace)" };
  const dir = settings.workdir;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return { name: "Working folder", status: "fail", detail: `${dir} is not a folder on this machine`, fix: "Set workdir in Settings to a git checkout, or clear it" };
  if (!existsSync(join(dir, ".git"))) return { name: "Working folder", status: "fail", detail: `${dir} is not a git checkout`, fix: `Run git init in it, or set workdir to another folder` };
  return { name: "Working folder", status: "ok", detail: dir };
}
