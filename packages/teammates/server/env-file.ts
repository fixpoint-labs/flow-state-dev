/**
 * An app folder's keys: `.env.local`, read into the server's environment at start and written by
 * `teammates init` and the Settings screen. The file is written `0600`; a variable already set in
 * the environment is never replaced by the file.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { atomicWriteFile } from "@flow-state-dev/engine/host";

/** The keys file's name, at the root of an app folder. */
export const ENV_FILE = ".env.local";

/** The keys in `appDir`'s `.env.local`; `{}` when there is none. */
export function readEnvFile(appDir: string): Record<string, string> {
  const file = join(appDir, ENV_FILE);
  if (!existsSync(file)) return {};
  return parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
}

/**
 * Copy each key of `appDir`'s `.env.local` into `env` unless `env` already has it; an empty variable
 * counts as unset, as compose passes a key nobody filled in. Returns the names it set.
 */
export function loadEnvFile(appDir: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const set: string[] = [];
  for (const [key, value] of Object.entries(readEnvFile(appDir))) {
    if (env[key] !== undefined && env[key] !== "") continue;
    env[key] = value;
    set.push(key);
  }
  return set;
}

/**
 * Set (or, with `undefined`, remove) keys in `appDir`'s `.env.local`, keeping its other lines,
 * comments included, in place. Each value is written bare, as `KEY=value`.
 *
 * @throws Error naming the key when a value doesn't read back bare, before anything is written.
 */
export async function updateEnvFile(appDir: string, changes: Readonly<Record<string, string | undefined>>): Promise<void> {
  const file = join(appDir, ENV_FILE);
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  if (lines.at(-1) === "") lines.pop();
  const pending = new Map(Object.entries(changes));
  const out: string[] = [];
  for (const line of lines) {
    const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    if (key === undefined || !pending.has(key)) {
      out.push(line);
      continue;
    }
    const value = pending.get(key);
    pending.delete(key);
    if (value !== undefined) out.push(envLine(key, value));
  }
  for (const [key, value] of pending) if (value !== undefined) out.push(envLine(key, value));
  await atomicWriteFile(file, `${out.join("\n")}\n`, { mode: 0o600 });
}

/**
 * `key=value`, the line `.env.local` keeps a key as.
 *
 * @throws Error naming `key` when `parseEnv` would read the value back as something else.
 */
export function envLine(key: string, value: string): string {
  const line = `${key}=${value}`;
  if (parseEnv(line)[key] !== value) {
    throw new Error(`${key}'s value can't be kept in ${ENV_FILE}: it doesn't read back as written (a #, a line break, spaces at either end, or quotes around it change it). Set ${key} in the environment instead.`);
  }
  return line;
}
