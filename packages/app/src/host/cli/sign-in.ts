// FIX-3198 (epic FIX-3165).
/**
 * A kit app's sign-in: what `start` hands the host (`runAppHost`'s `signIn`)
 * from the four variables named after the app, and the `hash-password`
 * built-in that makes the hash.
 *
 * `<APP>_PASSWORD_HASH`, `<APP>_SECURE_COOKIE`, `<APP>_ALLOW_HTTP` and
 * `<APP>_TRUST_PROXY` (`<APP>` the app name upper-cased, `-` as `_`) are read
 * only from the launch environment, never a folder `.env`: anything that
 * writes the folder, a coding run included, could otherwise set them. A valid
 * hash turns the sign-in on, on any host. Off loopback there is no serving
 * without it, whatever the app's resolver.
 */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { hashPassword, isLoopbackHost, isPasswordHash, plainHttpRefusal } from "@flow-state-dev/node/sign-in";
import { variablePrefix } from "../../keys";
import { AppHostError } from "../server/host-error";
import type { AppHostSignIn } from "../server/serve-host";

/** A refusal before anything listens: exit 2, as bad arguments. */
const EXIT_REFUSED = 2;

/** The shortest password `hash-password` hashes. The server sees only the hash, so this is the one place it is checked. */
const MIN_PASSWORD_LENGTH = 10;

/**
 * The four launch-environment variables an app's sign-in reads, named after the app: `<APP>` is
 * `app` upper-cased with `-` as `_` (`my-app` → `MY_APP_PASSWORD_HASH`).
 *
 * @returns `hash` (`<APP>_PASSWORD_HASH`), `secureCookie`, `allowHttp` and `trustProxy`.
 */
export function signInVariables(app: string) {
  const prefix = variablePrefix(app);
  return {
    hash: `${prefix}PASSWORD_HASH`,
    secureCookie: `${prefix}SECURE_COOKIE`,
    allowHttp: `${prefix}ALLOW_HTTP`,
    trustProxy: `${prefix}TRUST_PROXY`,
  } as const;
}

/**
 * The sign-in `start` serves `workingRoot` behind on `host`, or `undefined`
 * for none (loopback, no hash).
 *
 * @param command The command the refusals name. Default: `app`.
 * @param launched The launch environment (`launchEnv()`), never `process.env` after a folder's keys.
 * @throws AppHostError (exit 2) off loopback with no hash, for a hash that doesn't read, and off
 *   loopback over plain HTTP unless `<APP>_SECURE_COOKIE=1` or `<APP>_ALLOW_HTTP=1`.
 */
export function hostSignIn(options: {
  app: string;
  command?: string;
  host: string;
  workingRoot: string;
  launched: Readonly<Record<string, string>>;
}): AppHostSignIn | undefined {
  const { app, host, launched } = options;
  const command = options.command ?? app;
  const names = signInVariables(app);
  const hash = launched[names.hash] ?? "";
  const make = `Make one with \`${command} hash-password\` and set ${names.hash} where ${app} is started (a service's environment, or the container's); it is never read from a folder's .env.`;
  if (hash === "") {
    if (isLoopbackHost(host)) return undefined;
    throw new AppHostError(`${command} start signs no one in without ${names.hash}, so it binds loopback only, not ${host}. ${make}`, EXIT_REFUSED);
  }
  if (!isPasswordHash(hash)) throw new AppHostError(`${names.hash} isn't a hash from \`${command} hash-password\`. ${make}`, EXIT_REFUSED);
  const secureCookie = launched[names.secureCookie] === "1";
  const refusal = plainHttpRefusal(host, {
    secureCookie,
    allowHttp: launched[names.allowHttp] === "1",
    names: { secureCookie: names.secureCookie, allowHttp: names.allowHttp },
  });
  if (refusal !== undefined) throw new AppHostError(refusal, EXIT_REFUSED);
  return {
    passwordHash: () => hash,
    name: app,
    cookie: sessionCookie(app, options.workingRoot),
    secureCookie,
    trustProxy: launched[names.trustProxy] === "1",
  };
}

/**
 * The session cookie's name for an app folder: `<app>_session_` and the first 12 hex digits of the
 * folder's resolved path's SHA-256. A browser shares cookies across a host's ports, so two folders
 * served on one host each need their own; the port can change, the folder doesn't.
 */
export function sessionCookie(app: string, workingRoot: string): string {
  return `${app}_session_${createHash("sha256").update(resolve(workingRoot)).digest("hex").slice(0, 12)}`;
}

/**
 * `<app> hash-password`: read a password from `input` (its first line) and write the hash
 * `<APP>_PASSWORD_HASH` takes. On stdin, not as an argument, so it stays out of shell history and
 * the process list. A password under {@link MIN_PASSWORD_LENGTH} characters is refused (exit 2).
 * The hash goes to `write` (stdout) alone; the prompt and a refusal go to `error` (stderr), so a
 * script can write stdout to a file.
 */
export async function hashPasswordCommand(io: {
  input: AsyncIterable<string | Buffer> & { isTTY?: boolean };
  write(line: string): void;
  error(text: string): void;
}): Promise<number> {
  if (io.input.isTTY === true) io.error(`Password (at least ${MIN_PASSWORD_LENGTH} characters), then Enter: `);
  let text = "";
  for await (const chunk of io.input) {
    text += String(chunk);
    if (text.includes("\n")) break;
  }
  const password = text.split(/\r?\n/)[0] ?? "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    io.error(`The password is ${password.length} characters; a server needs at least ${MIN_PASSWORD_LENGTH} characters.\n`);
    return EXIT_REFUSED;
  }
  io.write(hashPassword(password));
  return 0;
}
