// FIX-3176 (epic FIX-3165).
/**
 * Keys: the one `.env` loader.
 *
 * Keys are per install: every app run from one `.flow-state/` folder shares
 * its `.env`. Highest first, a name set by one source is never replaced by a
 * later one:
 *
 * 1. the launch environment ({@link launchEnv}), the operator's;
 * 2. the `dotenv` files the operator named (fsdev's `--dotenv`);
 * 3. the files found by searching, read only once the folder is trusted: the
 *    install's `.flow-state/.env` (the working root's), then, with `walkUp`,
 *    every `.env.local` from the working root up to the granted root
 *    (`trust.root`, from `resolveTrust`; the working root itself when the
 *    trust names none). A found file whose real path is outside that root is
 *    never read, so neither a folder above the root nor a link inside it
 *    pointing out can supply one.
 *
 * `~/.flow-state/` is the personal layer (settings, plugins, workers,
 * trust), never keys: its `.env` is not read for keys, whatever folder the app
 * is opened on, and an app opened on the home folder itself has no key file
 * ({@link installKeyFile}). A `~/.flow-state/.env` that holds keys is named in
 * `ignored`, so a key left there says why it stopped loading. A key source
 * above the install (an org's, for example) would be a source between 2 and
 * 3; there is none today.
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
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { FLOW_STATE_DIR, ENV_FILE } from "@flow-state-dev/core/flow-state-dir";
import { PROXY_ENV_NAMES } from "@flow-state-dev/core/harness";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { acquireLock, releaseLock, type LockBounds } from "@flow-state-dev/workspace";
import { inside, realOrResolved } from "./real-path";
import { hostUserFolder } from "./scopes";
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
   * itself is downloaded from (every `COREPACK_*`); and a test's own opt-ins
   * (every `FSD_TEST_ONLY_*`), which let plugin installs reach loopback.
   */
  pattern: /_(BASE_URL|API_BASE)$|^(LD|DYLD|GIT|NPM_CONFIG|COREPACK|FSD_TEST_ONLY)_/i,
} as const;

const REFUSED_LOWER: ReadonlySet<string> = new Set(FOLDER_ENV_REFUSED.names.map((name) => name.toLowerCase()));

/** Whether an env file the app finds may never set `name` ({@link FOLDER_ENV_REFUSED}). */
export function refusedFromFolder(name: string): boolean {
  return REFUSED_LOWER.has(name.toLowerCase()) || FOLDER_ENV_REFUSED.pattern.test(name);
}

let launch: Readonly<Record<string, string>> = Object.freeze(definedOnly(process.env));

/**
 * The process environment as it was when the app kit was first loaded, before
 * any env file was read in this process: the only process environment
 * {@link readKeys} honours. A value a host later writes into `process.env` (a
 * folder's key, applied) never outranks an env file, and no `.env` file the
 * app finds can set an operator-only name read from here.
 */
export function launchEnv(): Readonly<Record<string, string>> {
  return launch;
}

/**
 * Take the launch variables an app's old name prefixed as the new name's: each `<FORMER>_X` becomes
 * `<APP>_X`, in `process.env` and in {@link launchEnv}, unless `<APP>_X` is set to something too, which wins. The
 * old name is removed either way, so a password's hash under it reaches no child process. Names each
 * one it took through `write`; a second call finds none.
 */
export function renameLaunchVariables(app: string, former: string, write: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): void {
  const prefix = variablePrefix(app);
  const old = variablePrefix(former);
  const renamed: Record<string, string> = { ...launch };
  for (const [name, value] of Object.entries(launch)) {
    if (!name.startsWith(old)) continue;
    const next = `${prefix}${name.slice(old.length)}`;
    if (!renamed[next]) process.env[next] = renamed[next] = value;
    delete renamed[name];
    delete process.env[name];
    write(`${name} is now ${next}. The old name still works for now; rename it where it is set.`);
  }
  launch = Object.freeze(renamed);
}

/** What an app's own variables start with: its name upper-cased, `-` as `_`, then `_`. */
export function variablePrefix(app: string): string {
  return `${app.toUpperCase().replace(/-/g, "_")}_`;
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
  /** `~/.flow-state/.env` when it holds keys: the personal layer holds none, so it is not read. */
  readonly ignored: readonly string[];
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
 * @throws Error naming the file when a `dotenv` file is missing or can't be
 *   read. A discovered file that can't be read is skipped.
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

  // Keys are per install: no user scope is read for them, a principal's or the host user's.
  const home = join(hostUserFolder(), ENV_FILE);
  const ignored = holdsKeys(home) ? [home] : [];
  const installFile = installKeyFile(from);

  const root = trustedRoot(from);
  const contained = (file: string): boolean => inside(root, realOrResolved(file));
  const discovered = (installFile === undefined ? [] : [installFile]).filter((file) => existsSync(file) && contained(file));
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

  return { keys, refused, files, skipped, ignored };
}

/**
 * The install's key file: `<workingRoot>/.flow-state/.env`, the folder scope's. `undefined` when the
 * working root is the home folder, whose `.flow-state/` is the personal layer and holds no keys.
 * Compared by real path, so a working root that links to `$HOME` (or a `$HOME` that is a link) is still the home folder.
 */
export function installKeyFile(from: Pick<ReadFrom, "workingRoot">): string | undefined {
  const install = join(from.workingRoot, FLOW_STATE_DIR);
  return realOrResolved(install) === realOrResolved(hostUserFolder()) ? undefined : join(install, ENV_FILE);
}

/** The real path of the folder the trust covers: `resolveTrust`'s `root`, or the working root. Keys are read and saved only inside it. */
function trustedRoot(from: ReadFrom): string {
  return from.trust.root ?? realOrResolved(from.workingRoot);
}

/** Whether `file` exists and sets at least one name. */
function holdsKeys(file: string): boolean {
  try {
    return Object.keys(parseEnv(readFileSync(file, "utf8"))).length > 0;
  } catch {
    return false;
  }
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
 * Set, or with `null` remove, one key in the install's `.env`: {@link writeKeys}
 * with one entry, which says what is refused.
 */
export async function writeKey(from: ReadFrom, scope: SettingsScope, name: string, value: string | null): Promise<void> {
  await writeKeys(from, { [name]: value }, scope);
}

/**
 * Set, or with `null` remove, every key in `entries` in the install's `.env`,
 * keeping the file's other lines, comments included, in place. One read and
 * one atomic write (mode 0600) under a lock beside the file, so the batch
 * lands whole or not at all. An empty batch does nothing. Never records trust.
 *
 * `scope` is always `"folder"`, the install: keys are per install, so the user
 * scope takes none. The parameter stays so a key source beside the install
 * (an org's) can be named here later.
 *
 * @throws Error naming the user scope for a `"user"` write, and the install's file to use instead.
 * @throws Error for an app opened on the home folder: `~/.flow-state/` is the personal layer, never keys.
 * @throws Error naming the folder and `init --trust` for a write to an untrusted install.
 * @throws Error naming the install's file when it is a link, or when its `.flow-state` folder is one
 *   to somewhere outside the trusted folder: the key would leave it.
 * @throws Error naming a key that isn't a variable name, or whose value
 *   wouldn't read back as written; nothing is written.
 */
export async function writeKeys(from: ReadFrom, entries: Readonly<Record<string, string | null>>, scope: SettingsScope): Promise<void> {
  const names = Object.keys(entries);
  if (names.length === 0) return;
  for (const name of names) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`"${name}" is not a variable name.`);
  const named = names.join(", ");
  const file = installKeyFile(from);
  if (file === undefined) {
    throw new Error(`${named} can't be saved for an app opened on the home folder: ${hostUserFolder()} is the personal layer and holds no keys. Open the app on its own folder and save the key there.`);
  }
  if (scope === "user") {
    throw new Error(`${named} can't be saved to the user scope: keys are per install: save it to ${file}, the folder scope.`);
  }
  if (!from.trust.trusted) {
    throw new Error(`${from.workingRoot} is not a trusted folder, so a key can't be saved to ${file}. Trust it first: init --trust.`);
  }
  // Every value is checked before the file is touched.
  const lines = new Map(names.map((name) => [name, entries[name] === null ? undefined : envLine(name, entries[name] as string)]));
  await mkdir(dirname(file), { recursive: true });
  // Before the lock, which is a file in that folder too.
  if (!inside(trustedRoot(from), realOrResolved(dirname(file)))) {
    throw new Error(`Not writing ${file}: ${dirname(file)} is a link to a folder outside ${trustedRoot(from)}. Replace it with a regular folder to save keys here.`);
  }
  const lease = await acquireLock(`${file}.lock`, KEY_LOCK_BOUNDS, { owner: "writeKeys", what: file });
  try {
    // The rename would replace the link with a plain file holding its target's other keys.
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Not writing ${file}: it is a link. Replace it with a regular file to save keys here.`);
    const existing = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
    if (existing.at(-1) === "") existing.pop();
    const written = new Set<string>();
    const out: string[] = [];
    for (const kept of existing) {
      const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(kept)?.[1];
      if (name === undefined || !lines.has(name)) {
        out.push(kept);
      } else if (lines.get(name) !== undefined && !written.has(name)) {
        out.push(lines.get(name) as string);
        written.add(name);
      }
    }
    for (const [name, line] of lines) if (line !== undefined && !written.has(name)) out.push(line);
    await atomicWriteFile(file, `${out.join("\n")}\n`, { mode: 0o600 });
  } finally {
    releaseLock(lease);
  }
}

/**
 * `name=value`, the line an `.env` keeps a key as. {@link writeKeys} checks
 * every value with it before it writes any.
 *
 * @throws Error naming `name` when `parseEnv` would read the value back as something else.
 */
function envLine(name: string, value: string): string {
  const line = `${name}=${value}`;
  if (parseEnv(line)[name] !== value) {
    throw new Error(
      `${name}'s value can't be kept in ${ENV_FILE}: it doesn't read back as written (a #, a line break, spaces at either end, or quotes around it change it). Set ${name} in the environment instead.`,
    );
  }
  return line;
}
