/**
 * What `teammates serve`'s sign-in reads from the app folder: the password and the key its cookie
 * is signed with. The gateway itself is `gateway.ts`.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { loadEnvFile } from "./env-file.ts";

/** The variable that holds the sign-in password. */
export const PASSWORD_VARIABLE = "TEAMMATES_PASSWORD";
/** The shortest password `teammates serve` takes. */
export const MIN_PASSWORD_LENGTH = 10;
/** The file in the data folder holding the cookie-signing key, made on the first `serve`. */
const SECRET_FILE = "sign-in-secret";

/**
 * The sign-in password: `TEAMMATES_PASSWORD` from where Teammates was started, else from the app
 * folder's `.env.local`. Read again on each restart, so a new one in `.env.local` applies then.
 *
 * @returns The password, or why there is none to use.
 */
export function readPassword(appDir: string, startedWith: NodeJS.ProcessEnv = process.env): { password: string } | { problem: string } {
  const env = { ...startedWith };
  loadEnvFile(appDir, env);
  const password = env[PASSWORD_VARIABLE] ?? "";
  if (password === "") return { problem: `${PASSWORD_VARIABLE} isn't set. It's the password people sign in with: set it in ${join(appDir, ".env.local")}, or where Teammates is started.` };
  if (password.length < MIN_PASSWORD_LENGTH) return { problem: `${PASSWORD_VARIABLE} is ${password.length} characters; a server needs at least ${MIN_PASSWORD_LENGTH}.` };
  return { password };
}

/**
 * The key the session cookie is signed with, kept in the data folder (`0600`) so a restart, of the
 * server or the machine, doesn't sign anyone out. Made on first use.
 */
export async function signInSecret(dataDir: string): Promise<string> {
  const file = join(dataDir, SECRET_FILE);
  if (existsSync(file)) {
    const kept = readFileSync(file, "utf8").trim();
    if (kept.length >= 32) return kept;
  }
  const secret = randomBytes(32).toString("hex");
  mkdirSync(dataDir, { recursive: true });
  await atomicWriteFile(file, `${secret}\n`, { mode: 0o600, fsync: true });
  return secret;
}
