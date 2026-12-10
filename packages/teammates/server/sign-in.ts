/**
 * What `teammates serve`'s sign-in reads: the password's hash, from the environment it was started
 * with and nowhere else, and the shortest password `teammates hash-password` hashes. The server never
 * holds the password itself. The gateway is `gateway.ts`.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { hashPassword, isPasswordHash } from "@flow-state-dev/node/sign-in";

/** The variable that holds the sign-in password's hash. */
export const HASH_VARIABLE = "TEAMMATES_PASSWORD_HASH";
/** The shortest password `teammates hash-password` takes: the server sees only the hash, so this is the one place it is checked. */
const MIN_PASSWORD_LENGTH = 10;
/** Where a cookie-signing key used to be kept. The key is random per process now, so the file is removed. */
const OLD_SECRET_FILE = "sign-in-secret";

/**
 * The sign-in password's hash: `TEAMMATES_PASSWORD_HASH` from where Teammates was started. Never
 * from `.env.local`, which anything that writes the app folder can change.
 *
 * @param startedWith The environment as `serve` was started, before any env file loads.
 * @returns The hash, or why there is none to use.
 */
export function readPasswordHash(startedWith: NodeJS.ProcessEnv): { hash: string } | { problem: string } {
  const hash = startedWith[HASH_VARIABLE] ?? "";
  const make = `Make one with \`teammates hash-password\` and set ${HASH_VARIABLE} where Teammates is started (the systemd unit's environment file, or the container's environment); it is never read from .env.local.`;
  if (hash === "") return { problem: `${HASH_VARIABLE} isn't set. It's the hash of the password people sign in with. ${make}` };
  if (!isPasswordHash(hash)) return { problem: `${HASH_VARIABLE} isn't a hash from \`teammates hash-password\`. ${make}` };
  return { hash };
}

/**
 * A hash of `password` for {@link HASH_VARIABLE}.
 * @returns The hash, or why the password can't be used.
 */
export function makePasswordHash(password: string): { hash: string } | { problem: string } {
  if (password.length < MIN_PASSWORD_LENGTH) return { problem: `The password is ${password.length} characters; a server needs at least ${MIN_PASSWORD_LENGTH} characters.` };
  return { hash: hashPassword(password) };
}

/** Remove the cookie-signing key an earlier `serve` kept in the data folder: the key is random per process now. */
export function removeOldSignInSecret(dataDir: string): void {
  rmSync(join(dataDir, OLD_SECRET_FILE), { force: true });
}
