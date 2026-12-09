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
    if (value !== undefined) out.push(`${key}=${quote(key, value)}`);
  }
  for (const [key, value] of pending) if (value !== undefined) out.push(`${key}=${quote(key, value)}`);
  writeFileAtomic(file, `${out.join("\n")}\n`, 0o600);
}

/**
 * A value as `.env` text that `parseEnv` reads back unchanged: bare when it is plain. Single and
 * back quotes are literal there, and double quotes turn only `\n` into a line break, so a value
 * goes in the first quote it holds none of; a line break needs double quotes. A value no quote can
 * hold is refused, naming its key.
 */
function quote(key: string, value: string): string {
  if (/^[A-Za-z0-9_./:@+-]*$/.test(value)) return value;
  if (!value.includes("\n")) {
    if (!value.includes("'")) return `'${value}'`;
    if (!value.includes("`")) return `\`${value}\``;
  }
  if (!value.includes('"') && !value.includes("\\n")) return `"${value.replace(/\n/g, "\\n")}"`;
  throw new Error(`${key}'s value can't be kept in ${ENV_FILE}: it holds a line break with a double quote or a "\\n", or all three quote marks.`);
}
