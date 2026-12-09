/**
 * The first run: the app folder doesn't exist yet, so the app asks for what `teammates init` asks at
 * a terminal (a model key and a working folder), then shows what each coding agent needs and which
 * one the team codes with. Every write goes through Teammates' own functions (`initAppFolder`,
 * `setKeys`, `saveSettings`), bundled from the same checkout as the Teammates in the app, so the
 * folder is exactly the one `init` and the Settings screen make. The readiness shown is
 * `teammates doctor --json`, run on the folder just made by the bundled command.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { KEYS, saveSettings, setKeys } from "../../../packages/teammates/server/admin-ops.ts";
import type { Check } from "../../../packages/teammates/server/doctor.ts";
import { initAppFolder, MODEL_FOR_KEY } from "../../../packages/teammates/server/init.ts";
import { HARNESSES, SETTINGS_FILE } from "../../../packages/teammates/server/settings.ts";
import { harnessName } from "../../../packages/teammates/src/lib/harness.ts";

/** What the first run offers: the model keys a team can start on, and the coding agents. */
export interface SetupChoices {
  readonly keys: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly harnesses: ReadonlyArray<{ readonly id: string; readonly label: string }>;
}

/** What the first window's form sends. Empty fields are left out. */
export interface SetupAnswers {
  readonly key?: { readonly name: string; readonly value: string };
  readonly workdir?: string;
}

/** A coding agent as the second step shows it: whether it is ready, and what to do when it isn't. */
export interface AgentReadiness {
  readonly id: string;
  readonly label: string;
  readonly ready: boolean;
  readonly detail: string;
  readonly fix?: string;
}

/** Whether the app folder still has to be made: no settings file in it yet. */
export const needsFirstRun = (appDir: string) => !existsSync(join(appDir, SETTINGS_FILE));

/** The choices, in the Settings screen's order and words. */
export function setupChoices(): SetupChoices {
  return {
    keys: KEYS.filter((key) => key.name in MODEL_FOR_KEY).map(({ name, label }) => ({ name, label })),
    harnesses: HARNESSES.map((id) => ({ id, label: harnessName(id) })),
  };
}

/**
 * Make the app folder from `answers`, or, when an earlier try made it, apply them to it. The model
 * follows the key, as `init` picks it. A working folder that isn't a git checkout is refused with
 * the Settings screen's words, and the form can be sent again.
 *
 * @throws SettingsError or Error, with a message for the form.
 */
export function applySetup(appDir: string, answers: SetupAnswers, env: NodeJS.ProcessEnv): void {
  const keys = answers.key === undefined || answers.key.value.trim() === "" ? {} : { [answers.key.name]: answers.key.value.trim() };
  if (needsFirstRun(appDir)) {
    initAppFolder(appDir, { name: "Teammates", keys });
  } else if (answers.key !== undefined && Object.keys(keys).length > 0) {
    setKeys(appDir, keys);
    const model = MODEL_FOR_KEY[answers.key.name];
    if (model !== undefined) saveSettings(appDir, { set: { model } }, env);
  }
  if (answers.workdir !== undefined && answers.workdir.trim() !== "") saveSettings(appDir, { set: { workdir: answers.workdir } }, env);
}

/** Make `harness` the coding agent the team codes with. */
export function chooseHarness(appDir: string, harness: string, env: NodeJS.ProcessEnv): void {
  if (!(HARNESSES as readonly string[]).includes(harness)) throw new Error(`${harness} is not a coding agent Teammates runs.`);
  saveSettings(appDir, { set: { harness: harness as (typeof HARNESSES)[number] } }, env);
}

/** `teammates doctor <appDir> --json` on the bundled command: the checks, or the reason there are none. */
export function runDoctor(node: string, teammates: string, appDir: string, env: NodeJS.ProcessEnv): Promise<Check[]> {
  return new Promise((resolve, reject) => {
    execFile(node, [teammates, "doctor", appDir, "--json"], { env, encoding: "utf8", timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const printed = stdout.trim().split("\n").at(-1) ?? "";
      try {
        resolve(JSON.parse(printed) as Check[]);
      } catch {
        reject(new Error(`teammates doctor didn't answer: ${(stderr || error?.message || "no output").trim()}`));
      }
    });
  });
}

/** Whether each coding agent is ready, from doctor's checks: an agent doctor didn't report shows as not checked. */
export function agentReadiness(checks: readonly Check[]): AgentReadiness[] {
  return HARNESSES.map((id) => {
    const label = harnessName(id);
    const check = checks.find((c) => c.name === `Coding agent ${label}`);
    if (check === undefined) return { id, label, ready: false, detail: "not checked" };
    return { id, label, ready: check.status === "ok", detail: check.detail, ...(check.fix === undefined ? {} : { fix: check.fix }) };
  });
}

/** Doctor's other problems, the ones worth saying before the app opens: what fails or warns, coding agents aside. */
export function otherProblems(checks: readonly Check[]): Check[] {
  return checks.filter((c) => !c.name.startsWith("Coding agent ") && (c.status === "fail" || c.status === "warn"));
}
