// FIX-3176 (epic FIX-3165).
/**
 * Folder trust and plugin enables: the host OS user's one allow file,
 * `~/.flow-state/trust.json`.
 *
 * ```json
 * { "<real path of a .flow-state folder>": { "trusted": true, "grantedAt": "…",
 *     "plugins": { "<name>": { "hash": "…", "enabledAt": "…" } } } }
 * ```
 *
 * - **Keyed by the folder's real path**, never its content or its remote: a
 *   clone of a trusted repository is a new path and is asked about again, and
 *   a moved folder is too. The working root is resolved through `realpath`;
 *   the `.flow-state` name is joined after it, unresolved, so a repository
 *   whose `.flow-state` is a link to a trusted folder doesn't borrow its trust.
 * - **One writer of trust**, {@link grantTrust}, which `init` calls only after
 *   the operator confirms. No settings or key write records it.
 * - **Each entry is an object**, so a later field (a hash over the folder's
 *   `trustedOnly` values, should the epic's reopened A1 ask for one) is one
 *   more key, checked in {@link resolveTrust}.
 * - **Writes are atomic and serialized**: a lock beside the file, then a temp
 *   file and a rename. Trust and enables share the file and the lock.
 *
 * Always the host OS user's `~/.flow-state/`, on a multi-principal host too:
 * the folder's code and commands run as that user, so no principal grants or
 * revokes it.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { FLOW_STATE_DIR, TRUST_FILE } from "@flow-state-dev/core/flow-state-dir";
import { segmentNameProblem } from "@flow-state-dev/core/helpers";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { acquireLock, releaseLock, type LockBounds } from "@flow-state-dev/workspace";
import { hostUserFolder } from "./scopes";
import type { FolderTrust } from "./where";

/** One plugin a scope enabled, by the hash of the files enabled. */
export interface PluginEnable {
  readonly hash: string;
  readonly enabledAt: string;
}

const entrySchema = z.object({
  trusted: z.boolean().optional(),
  grantedAt: z.string().optional(),
  plugins: z.record(z.object({ hash: z.string(), enabledAt: z.string() })).default({}),
});
const fileSchema = z.record(entrySchema);
type TrustRecord = z.infer<typeof fileSchema>;

/** A write to the allow file is one small file: waited on briefly, and a holder that died is passed quickly. */
const TRUST_LOCK_BOUNDS: LockBounds = { waitMs: 10_000, pollMs: 25, staleAfterMs: 30_000 };

function trustFile(): string {
  return join(hostUserFolder(), TRUST_FILE);
}

/**
 * The key a `.flow-state` folder is recorded under: its parent's real path,
 * then its own name, unresolved. A parent that doesn't exist yet is used as
 * given, made absolute.
 */
function recordKey(scopePath: string): string {
  const parent = dirname(resolve(scopePath));
  let real = parent;
  try {
    real = realpathSync(parent);
  } catch {
    // Not on disk yet: nothing to resolve.
  }
  return join(real, basename(scopePath));
}

/** @throws Error naming the file when it isn't the allow file's shape: an unreadable record trusts nothing. */
function readRecord(): TrustRecord {
  const file = trustFile();
  if (!existsSync(file)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not JSON (${(error as Error).message}). Fix or delete it; until then no folder is trusted.`);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file} is not a trust record: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

/** Read, change and write the allow file under its lock. */
async function updateRecord(change: (record: TrustRecord) => void): Promise<void> {
  const file = trustFile();
  await mkdir(dirname(file), { recursive: true });
  const lease = await acquireLock(`${file}.lock`, TRUST_LOCK_BOUNDS, { owner: "trust.json", what: file });
  try {
    const record = readRecord();
    change(record);
    await atomicWriteFile(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  } finally {
    releaseLock(lease);
  }
}

/**
 * Whether the host OS user granted trust to `workingRoot`'s `.flow-state/`
 * folder. Only a grant counts. A working root of the home folder needs one
 * too: reading the user scope as the user layer needs no trust, but the home
 * folder as a working root (a dotfiles repository, say, that a folder under
 * it resolves its git root to) is treated like any other folder.
 *
 * @throws Error when the allow file can't be read as one.
 */
export async function resolveTrust(workingRoot: string): Promise<FolderTrust> {
  return { trusted: readRecord()[recordKey(join(workingRoot, FLOW_STATE_DIR))]?.trusted === true };
}

/**
 * Record that the operator trusts `workingRoot`'s folder. The one writer of
 * trust: call it only after the operator confirmed (`init` on a terminal, or
 * its `--trust`). Its plugin enables are kept.
 */
export async function grantTrust(workingRoot: string): Promise<void> {
  const key = recordKey(join(workingRoot, FLOW_STATE_DIR));
  await updateRecord((record) => {
    record[key] = { ...record[key], plugins: record[key]?.plugins ?? {}, trusted: true, grantedAt: new Date().toISOString() };
  });
}

/**
 * Record that the scope at `scopePath` (a `.flow-state` folder, from
 * `resolveScopes`) enables plugin `name` at `hash`. Never records trust.
 *
 * @throws Error when `name` is not a legal segment name.
 */
export async function enablePlugin(scopePath: string, name: string, hash: string): Promise<void> {
  const problem = segmentNameProblem(name);
  if (problem !== undefined) throw new Error(`"${name}" can't name a plugin (${problem}).`);
  const key = recordKey(scopePath);
  await updateRecord((record) => {
    const entry = record[key] ?? { plugins: {} };
    record[key] = { ...entry, plugins: { ...entry.plugins, [name]: { hash, enabledAt: new Date().toISOString() } } };
  });
}

/** The plugins the scope at `scopePath` enables, by name; `{}` when it enables none. */
export async function readEnables(scopePath: string): Promise<Readonly<Record<string, PluginEnable>>> {
  return readRecord()[recordKey(scopePath)]?.plugins ?? {};
}
