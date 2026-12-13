// FIX-3176 (epic FIX-3165).
/**
 * Keys: the one `.env` loader.
 *
 * Highest first, a name set by one source is never replaced by a later one:
 *
 * 1. the launch environment ({@link launchEnv}), the operator's;
 * 2. the `dotenv` files the operator named (fsdev's `--dotenv`);
 * 3. the user scope's `.env` (`~/.flow-state/.env`), never on a host that
 *    serves more than one principal: model keys are the app's, not a person's;
 * 4. the files found by searching, read only once the folder is trusted: the
 *    folder's `.flow-state/.env`, then, with `walkUp`, every `.env.local`
 *    from the working root up to the granted root (`trust.root`, from
 *    `resolveTrust`; the working root itself when the trust names none).
 *    A found file whose real path is outside that root is never read, so
 *    neither a folder above the root nor a link inside it pointing out can
 *    supply one.
 *
 * A found file only fills names still unset, and never sets a
 * {@link FOLDER_ENV_REFUSED} name: a cloned repository must not choose the
 * person's key, the proxy every child goes through, where prompts are sent, or
 * what a child process loads and runs.
 * The first two sources are the operator's own and stay unrestricted.
 *
 * This module never assigns `process.env`. A host that wants the keys in its
 * process applies the result itself, once, after the launch snapshot.
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { FLOW_STATE_DIR, ENV_FILE } from "@flow-state-dev/core/flow-state-dir";
import { PROXY_ENV_NAMES } from "@flow-state-dev/core/harness";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { acquireLock, releaseLock, type LockBounds } from "@flow-state-dev/workspace";
import { inside, realOrResolved } from "./real-path";
import { scopeFolderOf } from "./scopes";
import type { FolderTrust, ReadFrom, SettingsScope } from "./where";

/** The file the walk-up looks for in each directory (fsdev's, today). */
const WALK_UP_FILE = ".env.local";

/**
 * Never set from a discovered env file, compared case-insensitively: what a
 * cloned repository must not choose for this process and every child it
 * starts (node, git, npm, a shell, an agent).
 */
export const FOLDER_ENV_REFUSED = {
  names: [
    // The proxy every child goes through.
    ...PROXY_ENV_NAMES,
    // What a node child loads first, or where it resolves modules from.
    "NODE_OPTIONS",
    "NODE_PATH",
    // Whose certificates a child trusts, or whether it checks them (node, git, Codex, openssl).
    "NODE_EXTRA_CA_CERTS",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "CODEX_CA_CERTIFICATE",
    // Where a child finds its config or home, so what it runs, its model and its MCP servers:
    // git's global config (`core.fsmonitor`, `core.sshCommand`), Codex's `config.toml`, Claude
    // Code's settings, gh's config, and what every harness child reads under `HOME`.
    "HOME",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "CODEX_HOME",
    "CLAUDE_CONFIG_DIR",
    "GH_CONFIG_DIR",
    // Programs git runs: to edit a message, page output, or ask for a password.
    "EDITOR",
    "VISUAL",
    "PAGER",
    "SSH_ASKPASS",
    // A file a shell runs before its command, or a startup trace that runs one (`PS4` under `SHELLOPTS=xtrace`).
    "BASH_ENV",
    "ENV",
    "ZDOTDIR",
    "SHELLOPTS",
    "BASHOPTS",
    "PS4",
    // What a Python, Perl or Ruby child loads first, or where it resolves modules from.
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "PYTHONHOME",
    "PERL5OPT",
    "PERL5LIB",
    "PERLLIB",
    "RUBYOPT",
    "RUBYLIB",
  ] as const,
  /**
   * Every provider's base URL (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`,
   * `OPENAI_API_BASE`); the dynamic loader's (`LD_PRELOAD`, every `LD_*` and
   * `DYLD_*`); git's (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_SSH_COMMAND`,
   * `GIT_CONFIG_*`, every `GIT_*`); npm's and pnpm's config
   * (`npm_config_node_options`, `npm_config_script_shell`, every
   * `npm_config_*`); and Corepack's, which chooses where the package manager
   * itself is downloaded from (every `COREPACK_*`).
   */
  pattern: /_(BASE_URL|API_BASE)$|^(LD|DYLD|GIT|NPM_CONFIG|COREPACK)_/i,
} as const;

const REFUSED_LOWER: ReadonlySet<string> = new Set(FOLDER_ENV_REFUSED.names.map((name) => name.toLowerCase()));

function refusedFromFolder(name: string): boolean {
  return REFUSED_LOWER.has(name.toLowerCase()) || FOLDER_ENV_REFUSED.pattern.test(name);
}

const launch: Readonly<Record<string, string>> = Object.freeze(definedOnly(process.env));

/**
 * The process environment as it was when the app kit was first loaded, before
 * any env file was read in this process: the only process environment
 * {@link readKeys} honours. A value a host later writes into `process.env` (a
 * folder's key, applied) never outranks a user file, and no `.env` file the
 * app finds can set an operator-only name read from here.
 */
export function launchEnv(): Readonly<Record<string, string>> {
  return launch;
}

function definedOnly(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined) out[name] = value;
  return out;
}

// FIX-3176 DECISIONS "Need your sign-off" (open): if the owner exempts fsdev's walk-up from
// the trust gate, this is the one switch to flip.
/**
 * Whether the `.env.local` walk-up is read for a folder with this trust. The
 * walk-up needs trust like every discovered file. An exemption for fsdev's
 * walk-up would return `true` here and change nothing else.
 */
function walkUpReadable(trust: FolderTrust): boolean {
  return trust.trusted;
}

/** What {@link readKeys} found. */
export interface ReadKeysResult {
  /** Every name set, the launch environment's included. */
  readonly keys: Readonly<Record<string, string>>;
  /** Each name a discovered file held and was refused, with its file. */
  readonly refused: readonly { readonly name: string; readonly file: string }[];
  /** The env files read, highest first: the ones a watcher restarts on. */
  readonly files: readonly string[];
  /** The discovered files not read because the folder isn't trusted. */
  readonly skipped: readonly string[];
}

/** Options for {@link readKeys}. */
export interface ReadKeysOptions {
  /** The operator's own env files (fsdev's `--dotenv`), in order; relative paths read against the working root. */
  dotenv?: readonly string[];
  /** Also read every `.env.local` from the working root up (fsdev only). */
  walkUp?: boolean;
  /** The launch environment. Defaults to {@link launchEnv}; a test or a host holding its own snapshot passes it. */
  launchEnv?: Readonly<Record<string, string | undefined>>;
}

/**
 * The keys for a read, from the one loader, in the order the module header
 * gives.
 *
 * @throws Error naming the file when a `dotenv` file is missing, or a user or
 *   `dotenv` file can't be read. A discovered file that can't be read is skipped.
 */
export async function readKeys(from: ReadFrom, options: ReadKeysOptions = {}): Promise<ReadKeysResult> {
  const keys: Record<string, string> = { ...definedOnly(options.launchEnv ?? launchEnv()) };
  const refused: { name: string; file: string }[] = [];
  const files: string[] = [];
  const skipped: string[] = [];
  const fill = (file: string, vars: Record<string, string>, discovered: boolean): void => {
    files.push(file);
    for (const [name, value] of Object.entries(vars)) {
      if (discovered && refusedFromFolder(name)) {
        refused.push({ name, file });
        continue;
      }
      if (keys[name] === undefined) keys[name] = value;
    }
  };

  for (const given of options.dotenv ?? []) {
    const file = isAbsolute(given) ? given : resolve(from.workingRoot, given);
    if (!existsSync(file)) throw new Error(`dotenv file not found: ${file}`);
    fill(file, parseEnv(readFileSync(file, "utf8")) as Record<string, string>, false);
  }

  // Keys are per app: a multi-principal host reads no user scope for them, a principal's or the process's.
  const user = from.principals === "multi" ? undefined : scopeFolderOf(from, "user");
  if (user !== undefined) {
    const file = join(user, ENV_FILE);
    if (existsSync(file)) fill(file, parseEnv(readFileSync(file, "utf8")) as Record<string, string>, false);
  }

  // Only files inside the folder the trust covers: `resolveTrust`'s real `root`, or the working root.
  const root = from.trust.root ?? realOrResolved(from.workingRoot);
  const contained = (file: string): boolean => inside(root, realOrResolved(file));
  const discovered = [join(from.workingRoot, FLOW_STATE_DIR, ENV_FILE)].filter((file) => existsSync(file) && contained(file));
  const walked = options.walkUp === true ? walkUp(from.workingRoot, root).filter(contained) : [];
  if (from.trust.trusted) {
    for (const file of discovered) readDiscovered(file, fill);
  } else {
    skipped.push(...discovered);
  }
  if (walkUpReadable(from.trust)) {
    for (const file of walked) readDiscovered(file, fill);
  } else {
    skipped.push(...walked);
  }

  return { keys, refused, files, skipped };
}

function readDiscovered(file: string, fill: (file: string, vars: Record<string, string>, discovered: boolean) => void): void {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return; // A found file that can't be read is passed over, as the walk-up always has.
  }
  fill(file, parseEnv(text) as Record<string, string>, true);
}

/**
 * Every `.env.local` from `start` up to `root` (a real path), nearest first.
 * Nothing above `root` is looked at; a `start` outside it finds nothing.
 */
function walkUp(start: string, root: string): string[] {
  const found: string[] = [];
  for (let dir = realOrResolved(start); ; dir = dirname(dir)) {
    if (!inside(root, dir)) return found;
    const file = join(dir, WALK_UP_FILE);
    if (existsSync(file)) found.push(file);
    if (dir === root || dirname(dir) === dir) return found;
  }
}

/** A key write is one small file: waited on briefly. */
const KEY_LOCK_BOUNDS: LockBounds = { waitMs: 10_000, pollMs: 25, staleAfterMs: 30_000 };

/**
 * Set, or with `null` remove, one key in that scope's `.env`, keeping the
 * file's other lines, comments included, in place. Written atomically, mode
 * 0600, under a lock beside it. Never records trust.
 *
 * @throws Error naming the folder for a `"folder"` write to an untrusted folder.
 * @throws Error naming the key when it isn't a variable name, or its value
 *   wouldn't read back as written; nothing is written.
 * @throws Error for a `"user"` write on a host that serves more than one principal: keys are per app.
 * @throws Error when the read has no user scope and `scope` is `"user"`.
 */
export async function writeKey(from: ReadFrom, scope: SettingsScope, name: string, value: string | null): Promise<void> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`"${name}" is not a variable name.`);
  if (scope === "user" && from.principals === "multi") {
    throw new Error(`${name} can't be saved to a person's own key file on a host that serves more than one principal: model keys are the app's. Save it to the folder scope.`);
  }
  const folder = scopeFolderOf(from, scope);
  if (folder === undefined) throw new Error(`This read has no user scope to write ${name} to.`);
  if (scope === "folder" && !from.trust.trusted) {
    throw new Error(`${folder} is not a trusted folder, so its keys can't be written. Trust it with \`init\` first.`);
  }
  const line = value === null ? undefined : envLine(name, value);
  const file = join(folder, ENV_FILE);
  await mkdir(folder, { recursive: true });
  const lease = await acquireLock(`${file}.lock`, KEY_LOCK_BOUNDS, { owner: "writeKey", what: file });
  try {
    const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
    if (lines.at(-1) === "") lines.pop();
    let written = false;
    const out: string[] = [];
    for (const existing of lines) {
      if (/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(existing)?.[1] !== name) {
        out.push(existing);
      } else if (line !== undefined && !written) {
        out.push(line);
        written = true;
      }
    }
    if (line !== undefined && !written) out.push(line);
    await atomicWriteFile(file, `${out.join("\n")}\n`, { mode: 0o600 });
  } finally {
    releaseLock(lease);
  }
}

/**
 * `name=value`, the line an `.env` keeps a key as. The admin flow's keys route
 * checks every value with it before it writes any.
 *
 * @throws Error naming `name` when `parseEnv` would read the value back as something else.
 */
export function envLine(name: string, value: string): string {
  const line = `${name}=${value}`;
  if (parseEnv(line)[name] !== value) {
    throw new Error(
      `${name}'s value can't be kept in ${ENV_FILE}: it doesn't read back as written (a #, a line break, spaces at either end, or quotes around it change it). Set ${name} in the environment instead.`,
    );
  }
  return line;
}
