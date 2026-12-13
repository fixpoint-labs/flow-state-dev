/**
 * What `teammates serve`'s sign-in reads: the password's hash, from the environment it was started
 * with and nowhere else. The server never holds the password itself. The gateway is `gateway.ts`;
 * `teammates hash-password` is the app kit's.
 */
import { isPasswordHash } from "@flow-state-dev/node/sign-in";

/** The variable that holds the sign-in password's hash. */
export const HASH_VARIABLE = "TEAMMATES_PASSWORD_HASH";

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
