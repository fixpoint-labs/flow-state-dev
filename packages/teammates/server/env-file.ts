/**
 * An app folder's keys: `.env.local`, read into the server's environment at start and written by
 * `teammates init` and the Settings screen. The file is written `0600`; a variable already set in
 * the environment is never replaced by the file.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { writeFileAtomic } from "./files.ts";

/** The keys file's name, at the root of an app folder. */
export const ENV_FILE = ".env.local";

/** The keys in `appDir`'s `.env.local`; `{}` when there is none. */
export function readEnvFile(appDir: string): Record<string, string> {
  const file = join(appDir, ENV_FILE);
  if (!existsSync(file)) return {};
  return parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
}

/** Copy each key of `appDir`'s `.env.local` into `env` unless `env` already has it. Returns the names it set. */
export function loadEnvFile(appDir: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const set: string[] = [];
  for (const [key, value] of Object.entries(readEnvFile(appDir))) {
    if (env[key] !== undefined) continue;
    env[key] = value;
    set.push(key);
  }
  return set;
}

/**
 * Set (or, with `undefined`, remove) keys in `appDir`'s `.env.local`, keeping its other lines,
 * comments included, in place.
 */
export function updateEnvFile(appDir: string, changes: Readonly<Record<string, string | undefined>>): void {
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
    if (value !== undefined) out.push(`${key}=${quote(value)}`);
  }
  for (const [key, value] of pending) if (value !== undefined) out.push(`${key}=${quote(value)}`);
  writeFileAtomic(file, `${out.join("\n")}\n`, 0o600);
}

/** A value as `.env` text: bare when it is plain, else double-quoted with its quotes and backslashes escaped. */
function quote(value: string): string {
  if (/^[A-Za-z0-9_./:@+-]*$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}
