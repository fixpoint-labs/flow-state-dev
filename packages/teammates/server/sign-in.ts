/**
 * What `teammates serve`'s sign-in reads from the app folder: the password and the key its cookie
 * is signed with. The gateway itself is `gateway.ts`.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "./env-file.ts";
import { writeFileAtomic } from "./files.ts";
import { MIN_PASSWORD_LENGTH } from "./gateway.ts";

/** The variable that holds the sign-in password. */
export const PASSWORD_VARIABLE = "TEAMMATES_PASSWORD";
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
export function signInSecret(dataDir: string): string {
  const file = join(dataDir, SECRET_FILE);
  if (existsSync(file)) {
    const kept = readFileSync(file, "utf8").trim();
    if (kept.length >= 32) return kept;
  }
  const secret = randomBytes(32).toString("hex");
  writeFileAtomic(file, `${secret}\n`, 0o600);
  return secret;
}
