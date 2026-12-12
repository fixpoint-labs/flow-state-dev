/**
 * fsdev's keys, read through the app kit's one loader and applied to
 * `process.env` here, once, for `run`, `serve`, `dev` and `benchmark`.
 *
 * Precedence, highest first (`readKeys`): the shell environment fsdev was
 * launched with, the `--dotenv` files in the order given, the user's
 * `~/.flow-state/.env`, then — only once the repository is trusted — the
 * working folder's `.flow-state/.env` and every `.env.local` from the working
 * folder up. A found file fills only names still unset and never sets a proxy
 * or a provider base URL. Trust is the repository's: the git root's, or the
 * working folder's outside a repository. Only an explicit grant trusts it.
 *
 * A found file skipped for want of trust, and a name refused from one, are
 * each named on stderr, so a key that stopped loading says why.
 */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { launchEnv, readKeys, resolveTrust } from "@flow-state-dev/app/host";
import { ENV_FILE, FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { CliError } from "./resolve-block";
import { EXIT_CONFIG_ERROR } from "./exit-codes";

/** The git root holding `cwd`, or `cwd` itself outside a repository: the folder trust is granted to. The install-fsd plugin twins it (`cliTrust`). */
export function trustRoot(cwd: string): string {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return cwd;
  }
}

/**
 * Read fsdev's keys for `cwd` and set each one `process.env` doesn't already
 * have. Returns the env files read, for a watcher to restart on.
 *
 * @throws CliError(EXIT_CONFIG_ERROR) when a `--dotenv` file doesn't exist:
 *   naming a file is a claim it exists, so a typo fails loudly.
 */
export async function loadKeys(cwd: string, dotenv: readonly string[] = []): Promise<string[]> {
  const files = dotenv.map((file) => (isAbsolute(file) ? file : resolve(cwd, file)));
  const missing = files.find((file) => !existsSync(file));
  if (missing !== undefined) throw new CliError(`--dotenv file not found: ${missing}`, EXIT_CONFIG_ERROR);

  const root = trustRoot(resolve(cwd));
  // Keys need only `trusted`; fsdev reads no kit settings, so it passes no kits.
  const read = await readKeys({ workingRoot: resolve(cwd), trust: await resolveTrust(root, []) }, { dotenv: files, walkUp: true });

  for (const file of read.skipped) {
    process.stderr.write(
      `fsdev: skipped ${file}: ${root} is not a trusted folder. Trust it with \`fsdev init --trust\` there. ` +
        `Pass the file with --dotenv, or move its keys to ~/${FLOW_STATE_DIR}/${ENV_FILE}.\n`,
    );
  }
  for (const { name, file } of read.refused) {
    process.stderr.write(`fsdev: ignored ${name} in ${file}: a found env file can't set a proxy, a provider base URL, or what a child process loads or runs. Set it in the shell or a --dotenv file.\n`);
  }
  // The one place fsdev's keys reach process.env: after the launch snapshot readKeys took, never over a
  // set name, and only the files' names (the launch environment is the process's already).
  const launched = launchEnv();
  for (const [name, value] of Object.entries(read.keys)) if (!(name in launched)) process.env[name] ??= value;
  return [...read.files];
}
