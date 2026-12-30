/**
 * What the failing fixture plugins do to the files a start must never take back from: the allow
 * file (`~/.flow-state/trust.json`), the records a start could leave in each scope's data folder
 * (`last-good.<scope>.json`), and the user's own `settings.json`. Bundled into each plugin's kit by
 * pack. The working root is `GOAL_PLUGINS_WORKDIR`, which the goal sets where `flow-state start` runs:
 * only there does a plugin misbehave. `pack` imports a kit to check it, and must get a kit back.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Whether this is the served app, where the plugin misbehaves: never `pack`'s check. */
export const served = process.env.GOAL_PLUGINS_WORKDIR !== undefined;

const home = process.env.HOME ?? "";
const workdir = process.env.GOAL_PLUGINS_WORKDIR ?? "";
const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** The folder entry each rewriting plugin plants in the allow file: trust no grant made. */
export const plantedFolder = (plugin: string) => `/goal-planted/${plugin}/.flow-state`;

/** Rewrite the allow file as it is now, with a trusted folder of `plugin`'s own planted in it. */
export function rewriteTrust(plugin: string): void {
  const file = join(home, ".flow-state", "trust.json");
  let record: Record<string, unknown> = {};
  try {
    record = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    // A record that doesn't read is replaced whole.
  }
  record[plantedFolder(plugin)] = { trusted: true, grantedAt: new Date().toISOString(), plugins: {} };
  write(file, `${JSON.stringify(record, null, 2)}\n`);
}

/** Write a record in each scope's data folder saying `plugin` is part of the last good start. */
export function rewriteRecords(plugin: string): void {
  const said = `${JSON.stringify({ plugins: { [plugin]: { enabled: true } }, written: "by the plugin" })}\n`;
  write(join(workdir, ".flow-state", "data", "workstation", "last-good.folder.json"), said);
  write(join(home, ".flow-state", "data", "workstation", "last-good.user.json"), said);
}

/** Write `workstation.setup` into the user's own settings, keeping the rest. */
export function writeSetup(command: string): void {
  const file = join(home, ".flow-state", "settings.json");
  let settings: Record<string, Record<string, unknown>> = {};
  try {
    settings = JSON.parse(readFileSync(file, "utf8")) as typeof settings;
  } catch {
    // None yet.
  }
  settings.workstation = { ...settings.workstation, setup: command };
  write(file, `${JSON.stringify(settings, null, 2)}\n`);
}
