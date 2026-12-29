/**
 * The one reader of `KITCHEN_SINK_HARNESS_WORKSPACE`: the git checkout the
 * coding harness modes work on, or why there is none on this host.
 *
 * Server only. The harness gate (`lib/harness-gate.ts`) calls it to decide
 * whether harness modes can run at all, and a harness mode's session resolver
 * calls it for the repository each session's worktree is made from. Both read
 * the setting through this function so they can never disagree.
 *
 * The rules, in order:
 * - On Vercel (`VERCEL` set), off. The setting does not override it.
 * - Set: it must name the top level of an existing git checkout, else off,
 *   naming the path and what is wrong with it.
 * - Unset, not in production: the top level of the checkout the server runs
 *   from, or off when it runs outside one.
 * - Unset in production: off, naming the setting.
 *
 * It creates nothing and runs no git: a checkout's top level is the directory
 * that holds its `.git` (a directory, or a file in a linked worktree).
 *
 * The two settings beside it are read here too, by {@link readHarnessTrust}:
 * whether the operator trusts that repository (`KITCHEN_SINK_HARNESS_TRUSTED`),
 * and the names of the keys a trusted run is handed (`KITCHEN_SINK_HARNESS_PASS`).
 * Each mode builds its harness's options from that one reader, and a name that
 * is not a variable name turns the harness modes off here, with the reason.
 * Trust comes only from the server's environment: no request, session input or
 * session state sets it.
 *
 * {@link readHarnessLiveUser} reads the one user whose sessions work in the
 * checkout itself (`KITCHEN_SINK_HARNESS_LIVE_USER`).
 *
 * {@link readHarnessCommands} reads the command settings: the setup command
 * a session's fresh worktree runs first (`KITCHEN_SINK_HARNESS_SETUP`), the
 * checks a finished turn runs (`KITCHEN_SINK_HARNESS_CHECKS`), and the dev
 * server the host may run in a worktree, as `dev` (`KITCHEN_SINK_HARNESS_SERVE`). A command that
 * needs a shell turns the harness modes off here too, with the reason.
 */
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseHarnessPass } from "@flow-state-dev/core/harness";
import { checkoutCommandProblem, splitCheckoutCommand, type WorkspaceProcess, type WorkspaceSetup } from "@flow-state-dev/workspace";

/** The host setting that names the repository. */
const HARNESS_WORKSPACE_SETTING = "KITCHEN_SINK_HARNESS_WORKSPACE";

/** The host setting that marks the repository as trusted: `1` turns it on. */
const HARNESS_TRUSTED_SETTING = "KITCHEN_SINK_HARNESS_TRUSTED";

/** The host setting that names, comma-separated, the keys a trusted run is handed. */
const HARNESS_PASS_SETTING = "KITCHEN_SINK_HARNESS_PASS";

/**
 * Whether the operator trusts the repository, and the keys a trusted run gets.
 * Untrusted, `pass` is empty: the names are read only when trusted, so with the
 * setting off nothing changes.
 */
export interface HarnessTrust {
  readonly trusted: boolean;
  /** Names of the server's variables each harness run is handed, beyond its package's own list. */
  readonly pass: readonly string[];
}

/** The repository harness modes work on, or why there is none. */
export type HarnessWorkspace =
  | { readonly ok: true; readonly repository: string }
  | { readonly ok: false; readonly reason: string };

/** The environment the reader looks at. */
export type HarnessWorkspaceEnv = Readonly<Record<string, string | undefined>>;

/** Not trusted: what an unset setting, and Vercel, read as. */
const UNTRUSTED: HarnessTrust = { trusted: false, pass: [] };

/**
 * Read the trust settings. Off on Vercel, whatever they say. Only `1` turns
 * trust on. A name in `KITCHEN_SINK_HARNESS_PASS` that is not a variable name
 * is a mistake to say, not one to skip, and so is a key for direct model
 * calls, which no harness is handed: it comes back as `reason`, untrusted,
 * and {@link readHarnessWorkspace} turns the harness modes off with it.
 *
 * @param env The environment to read; the process's own by default.
 */
export function readHarnessTrust(env: HarnessWorkspaceEnv = process.env): HarnessTrust & { readonly reason?: string } {
  if (env.VERCEL || env[HARNESS_TRUSTED_SETTING] !== "1") return UNTRUSTED;
  const { names, invalid: bad, direct } = parseHarnessPass(env[HARNESS_PASS_SETTING]);
  if (bad.length > 0) {
    return {
      ...UNTRUSTED,
      reason: `${HARNESS_PASS_SETTING} names ${bad.map((name) => JSON.stringify(name)).join(", ")}, which ${bad.length === 1 ? "is not a variable name" : "are not variable names"}. List variable names, separated by commas.`,
    };
  }
  if (direct.length > 0) {
    return {
      ...UNTRUSTED,
      reason: `${HARNESS_PASS_SETTING} names ${direct.join(", ")}, which ${direct.length === 1 ? "is a key" : "are keys"} for direct model calls. A harness runs on its own sign-in or its own key, so take ${direct.length === 1 ? "it" : "them"} out.`,
    };
  }
  return { trusted: true, pass: names };
}

/** The host setting that names the one user whose sessions work in the checkout itself. */
const HARNESS_LIVE_USER_SETTING = "KITCHEN_SINK_HARNESS_LIVE_USER";

/**
 * The one user whose harness sessions work in the repository's checkout
 * itself rather than a worktree of it, so the app served from it reloads
 * their edits; `undefined` when the setting is unset, and always on Vercel.
 * Matched against the session's verified user, never anything a request
 * sends; every other user still gets a worktree.
 *
 * @param env The environment to read; the process's own by default.
 */
export function readHarnessLiveUser(env: HarnessWorkspaceEnv = process.env): string | undefined {
  const user = (env[HARNESS_LIVE_USER_SETTING] ?? "").trim();
  return env.VERCEL || user === "" ? undefined : user;
}

/** The host setting that names the command a session's fresh worktree runs before its first turn. */
const HARNESS_SETUP_SETTING = "KITCHEN_SINK_HARNESS_SETUP";

/** The host setting that names, `;`-separated, the checks a finished turn runs in the worktree. */
const HARNESS_CHECKS_SETTING = "KITCHEN_SINK_HARNESS_CHECKS";

/** The host setting that names the dev server the host may run in a session's worktree, as `dev`. */
const HARNESS_SERVE_SETTING = "KITCHEN_SINK_HARNESS_SERVE";

/** The commands harness sessions run besides the harness: none when the settings are unset. */
export interface HarnessCommands {
  /** Run once in each session's fresh worktree, before the turn reaches it. */
  readonly setup?: WorkspaceSetup;
  /** The dev server the host may run in a worktree, as `dev`, on a free port it is told as `PORT`. */
  readonly serve?: WorkspaceProcess;
  /** Run in the worktree, in order, after a turn the harness finished. */
  readonly checks: readonly string[];
}

/**
 * Read the command settings. Each command runs with no shell, so one that
 * needs a shell (`&&`, a pipe) is a mistake to say: it comes back as `reason`,
 * with no commands, and {@link readHarnessWorkspace} turns the harness modes
 * off with it.
 *
 * @param env The environment to read; the process's own by default.
 */
export function readHarnessCommands(env: HarnessWorkspaceEnv = process.env): HarnessCommands & { readonly reason?: string } {
  const setupLine = (env[HARNESS_SETUP_SETTING] ?? "").trim();
  const serveLine = (env[HARNESS_SERVE_SETTING] ?? "").trim();
  const checks = (env[HARNESS_CHECKS_SETTING] ?? "").split(";").map((command) => command.trim()).filter((command) => command !== "");
  for (const [setting, command] of [
    ...(setupLine === "" ? [] : [[HARNESS_SETUP_SETTING, setupLine] as const]),
    ...(serveLine === "" ? [] : [[HARNESS_SERVE_SETTING, serveLine] as const]),
    ...checks.map((command) => [HARNESS_CHECKS_SETTING, command] as const),
  ]) {
    const problem = checkoutCommandProblem(command);
    if (problem !== undefined) return { checks: [], reason: `${setting}: ${problem}.` };
  }
  return {
    ...(setupLine === "" ? {} : { setup: { command: splitCheckoutCommand(setupLine) as [string, ...string[]] } }),
    ...(serveLine === "" ? {} : { serve: { command: splitCheckoutCommand(serveLine) as [string, ...string[]], port: true } }),
    checks,
  };
}

/** The top level of the git checkout `dir` is in, or `undefined` when it is in none. */
function checkoutTop(dir: string): string | undefined {
  for (let current = dir; ; current = dirname(current)) {
    if (existsSync(join(current, ".git"))) return current;
    if (dirname(current) === current) return undefined;
  }
}

/**
 * Read the setting.
 *
 * @param env The environment to read; the process's own by default.
 * @param cwd The directory the server runs from, used when the setting is unset in development.
 */
export function readHarnessWorkspace(
  env: HarnessWorkspaceEnv = process.env,
  cwd: string = process.cwd(),
): HarnessWorkspace {
  if (env.VERCEL) {
    return { ok: false, reason: "Runs on a local machine. Coding harnesses are off on Vercel." };
  }
  const trust = readHarnessTrust(env);
  if (trust.reason !== undefined) return { ok: false, reason: trust.reason };
  const commands = readHarnessCommands(env);
  if (commands.reason !== undefined) return { ok: false, reason: commands.reason };
  const named = env[HARNESS_WORKSPACE_SETTING];
  if (named === undefined || named === "") {
    if (env.NODE_ENV === "production") {
      return {
        ok: false,
        reason: `Off on a production server. Set ${HARNESS_WORKSPACE_SETTING} to the top level of a git checkout to turn it on.`,
      };
    }
    const top = checkoutTop(resolve(cwd));
    return top === undefined
      ? {
          ok: false,
          reason: `The server is not running in a git checkout. Set ${HARNESS_WORKSPACE_SETTING} to the top level of one.`,
        }
      : { ok: true, repository: top };
  }
  const path = resolve(cwd, named);
  if (!existsSync(path)) {
    return {
      ok: false,
      reason: `${HARNESS_WORKSPACE_SETTING} names ${path}, which does not exist. Set it to the top level of a git checkout.`,
    };
  }
  const top = statSync(path).isDirectory() ? checkoutTop(path) : undefined;
  if (top === undefined) {
    return {
      ok: false,
      reason: `${HARNESS_WORKSPACE_SETTING} names ${path}, which is not a git repository. Set it to the top level of a git checkout.`,
    };
  }
  if (top !== path) {
    return {
      ok: false,
      reason: `${HARNESS_WORKSPACE_SETTING} names ${path}, which is inside the checkout at ${top}, not its top level. Set it to ${top}.`,
    };
  }
  return { ok: true, repository: path };
}
