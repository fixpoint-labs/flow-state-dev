// FIX-3176 (epic FIX-3165).
/**
 * Folder trust and plugin enables: the host OS user's one allow file,
 * `~/.flow-state/trust.json`.
 *
 * ```json
 * { "<real path of a .flow-state folder>": { "trusted": true, "grantedAt": "…",
 *     "trustedOnlyHash": { "<settings key>": "<hash>" },
 *     "plugins": { "<name>": { "hash": "…", "enabledAt": "…", "source": "…" } } } }
 * ```
 *
 * - **Keyed by the folder's real path**, never its content or its remote: a
 *   clone of a trusted repository is a new path and is asked about again, and
 *   a moved folder is too. The working root is resolved through `realpath`;
 *   the `.flow-state` name is joined after it, unresolved, so a repository
 *   whose `.flow-state` is a link to a trusted folder doesn't borrow its trust.
 * - **One writer of trust**, {@link grantTrust}, which `init` calls only after
 *   the operator confirms. No settings or key write records it.
 * - **Trust also binds the `trustedOnly` values the operator confirmed** (the
 *   epic's A1 (b)): {@link grantTrust} records, for each kit it is given, a
 *   hash of that kit's `trustedOnly` values under its settings key. {@link
 *   resolveTrust} recomputes each kit's and reports it `confirmed` only while
 *   its hash matches. `kitSettings.read` applies a folder's `trustedOnly`
 *   field only for a kit confirmed `true`; a kit the grant didn't cover, or
 *   whose values changed, reads them as from an untrusted folder. Every other
 *   setting, and the folder's keys, stay trusted.
 * - **Writes are atomic and serialized**: a lock beside the file, then a temp
 *   file and a rename. Trust and enables share the file and the lock.
 *
 * Always the host OS user's `~/.flow-state/`, on a multi-principal host too:
 * the folder's code and commands run as that user, so no principal grants or
 * revokes it.
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { FLOW_STATE_DIR, TRUST_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { acquireLock, releaseLock, type LockBounds } from "@flow-state-dev/workspace";
import { valueHash } from "./confirmed";
import { realOrResolved } from "./real-path";
import { hostUserFolder, scopeFolderOf } from "./scopes";
import { getAt, readSettingsFile } from "./settings";
import { trustedOnlyValues } from "./trusted-only";
import type { FolderTrust, ReadFrom, SettingsScope } from "./where";

/** One plugin a scope enabled, by the hash of the files enabled. */
export interface PluginEnable {
  readonly hash: string;
  readonly enabledAt: string;
  /** Where the tree came from: a git address without its credential, or the pack's file name. Absent on an enable that recorded none. */
  readonly source?: string;
  /**
   * The plugins whose add brought this one in only as their dependency: a remove of
   * the last of them offers it too. Absent on a plugin added on its own.
   */
  readonly pulledInBy?: string[];
  /**
   * The shown tree's hash the card's script switch allowed install scripts for: a new version,
   * shown at another hash, asks again. Absent when the switch was off.
   */
  readonly scripts?: string;
  /** For a plugin linked in developer mode: the source folder on this machine it loads from, by its real path. */
  readonly developer?: string;
}

/** One enable {@link enablePlugins} writes: plugin `name` in `scope`, at `hash`. */
export interface PluginEnableWrite {
  readonly scope: SettingsScope;
  readonly name: string;
  readonly hash: string;
  readonly source?: string;
  readonly pulledInBy?: readonly string[];
  readonly scripts?: string;
  readonly developer?: string;
  /** For a copy of a plugin the app's own checkout offers: that checkout's `plugins/` folder, which the copy follows. */
  readonly checkout?: string;
}

/**
 * What is kept of an installed plugin beside its enable, through turning it off and on, updates and a
 * failed restart, until it is removed. An install that says where its tree came from writes `source`,
 * `hash` and `checkout` anew; turning a plugin on keeps them, so files edited since still differ from `hash`.
 */
export interface PluginRecord {
  /** Where its installed tree came from, as {@link PluginEnable.source} was then. */
  readonly source?: string;
  /** The tree hash that install enabled. */
  readonly hash?: string;
  /** The `plugins/` folder of the checkout it was installed from: only that folder's versions update it. Absent: a file, a git address or a draft. */
  readonly checkout?: string;
  /** `false` once the operator turned its automatic updates off. Absent: on. */
  readonly updates?: false;
  /** Why the app couldn't start with it, when a start turned it off, until it is enabled again. */
  readonly broken?: string;
}

const entrySchema = z.object({
  trusted: z.boolean().optional(),
  grantedAt: z.string().optional(),
  trustedOnlyHash: z.record(z.string()).optional(),
  plugins: z.record(z.object({ hash: z.string(), enabledAt: z.string(), source: z.string().optional(), pulledInBy: z.array(z.string()).optional(), scripts: z.string().optional(), developer: z.string().optional() })).default({}),
  /** What is kept of each installed plugin beside its enable ({@link PluginRecord}). */
  pluginRecords: z.record(z.object({ source: z.string().optional(), hash: z.string().optional(), checkout: z.string().optional(), updates: z.literal(false).optional(), broken: z.string().optional() })).optional(),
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
  return join(realOrResolved(dirname(resolve(scopePath))), basename(scopePath));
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

/**
 * Read, change and write the allow file under its lock. `first` runs under the lock before it
 * is read; `unread`, given, stands in for a record that doesn't read (else that throws).
 */
async function updateRecord(change: (record: TrustRecord) => void | Promise<void>, first?: () => Promise<void>, unread?: () => TrustRecord): Promise<void> {
  const file = trustFile();
  await mkdir(dirname(file), { recursive: true });
  const lease = await acquireLock(`${file}.lock`, TRUST_LOCK_BOUNDS, { owner: "trust.json", what: file });
  try {
    await first?.();
    let record: TrustRecord;
    try {
      record = readRecord();
    } catch (error) {
      if (unread === undefined) throw error;
      record = unread();
      process.stderr.write(`${errorText(error)}\nPutting it back from the copy taken when this start began.\n`);
    }
    await change(record);
    await atomicWriteFile(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  } finally {
    releaseLock(lease);
  }
}

/** A kit whose settings a grant covers: its `config` schema, at `settings.json` → `key` (default its name). */
export interface TrustedKit {
  readonly kitName: string;
  readonly configSchema: unknown;
  /** The settings key, for a kit read under another one (`"plugins.<name>"`). */
  readonly key?: string;
}

/** Each kit's settings key, and the hash of the `trustedOnly` values it reads from the folder's `settings.json` now. */
export function trustedOnlyHashes(folder: string, kits: readonly TrustedKit[]): Record<string, string> {
  const file = readSettingsFile(folder);
  const hashes: Record<string, string> = {};
  for (const kit of kits) {
    const key = kit.key ?? kit.kitName;
    const path = key.split(".");
    hashes[key] = valueHash(trustedOnlyValues(kit.configSchema, getAt(file, path), path));
  }
  return hashes;
}

/**
 * Carry a grant's confirmation of a kit's `trustedOnly` values from the settings key `former` to the
 * kit's own, when the values under the kit's key now are the ones confirmed under the old one: a
 * renamed section with the same commands in it needs no second yes. Any other value stays
 * unconfirmed. Nothing recorded under `former`, or something already under the kit's key: nothing changes.
 */
export async function renameTrustedKey(workingRoot: string, kit: { readonly kitName: string; readonly configSchema: unknown }, former: string): Promise<void> {
  const folder = join(workingRoot, FLOW_STATE_DIR);
  const recorded = readRecord()[recordKey(folder)]?.trustedOnlyHash ?? {};
  if (recorded[former] === undefined || recorded[kit.kitName] !== undefined) return;
  // The hash covers the key's own name, so the values now are hashed as they were: under the old one.
  const values = readSettingsFile(folder)[kit.kitName];
  if (valueHash(trustedOnlyValues(kit.configSchema, values, [former])) !== recorded[former]) return;
  const own = trustedOnlyHashes(folder, [kit])[kit.kitName]!;
  await updateRecord((record) => {
    const entry = record[recordKey(folder)];
    if (entry?.trustedOnlyHash?.[former] !== recorded[former]) return;
    const { [former]: _former, ...rest } = entry.trustedOnlyHash;
    record[recordKey(folder)] = { ...entry, trustedOnlyHash: { ...rest, [kit.kitName]: own } };
  });
}

/**
 * Whether the host OS user granted trust to `workingRoot`'s `.flow-state/`
 * folder. Only a grant counts. A working root of the home folder needs one
 * too: reading the user scope as the user layer needs no trust, but the home
 * folder as a working root (a dotfiles repository, say, that a folder under
 * it resolves its git root to) is treated like any other folder.
 *
 * `root` is `workingRoot`'s real path: the folder the grant covers, and the
 * bound `readKeys` reads discovered env files within.
 *
 * For a trusted folder, `confirmed` says, for each of `kits` by its settings
 * key, whether its `trustedOnly` values still hash to what the grant recorded
 * for that key; a key the grant didn't record is `false`. A kit `confirmed`
 * `false` is what `init` asks about again.
 * `kits` is required, so leaving it out is a type error rather than a skipped
 * check. A caller that needs only `trusted` (fsdev's keys) passes `[]`. A
 * settings file that no longer reads confirms nothing.
 *
 * @throws Error when the allow file can't be read as one.
 */
export async function resolveTrust(workingRoot: string, kits: readonly TrustedKit[]): Promise<FolderTrust> {
  const root = realOrResolved(workingRoot);
  const folder = join(workingRoot, FLOW_STATE_DIR);
  const entry = readRecord()[recordKey(folder)];
  if (entry?.trusted !== true) return { trusted: false, root };
  let now: Record<string, string> = {};
  try {
    now = trustedOnlyHashes(folder, kits);
  } catch {
    // A settings file that doesn't read holds none of the values the operator confirmed.
  }
  const recorded = entry.trustedOnlyHash ?? {};
  const confirmed: Record<string, boolean> = {};
  for (const kit of kits) {
    const key = kit.key ?? kit.kitName;
    confirmed[key] = now[key] !== undefined && recorded[key] === now[key];
  }
  return { trusted: true, root, confirmed };
}

/**
 * Record that the operator trusts `workingRoot`'s folder. The one writer of
 * trust: call it only after the operator confirmed (`init` on a terminal, or
 * its `--trust`). Its plugin enables are kept.
 *
 * Records, for each of `kits` by its settings key, a hash of the
 * `trustedOnly` values it reads from the folder's `settings.json` (the empty
 * set's hash for a kit with none): now, or as `confirmed` holds them, which a
 * caller that asks takes with {@link trustedOnlyHashes} before it shows the
 * values, so one changed during the question stays unconfirmed. It replaces what an earlier grant recorded, so only the kits given
 * here are confirmed. `kits` is required.
 *
 * @throws SettingsError when the folder's `settings.json` isn't a JSON object.
 */
export async function grantTrust(workingRoot: string, kits: readonly TrustedKit[], confirmed?: Readonly<Record<string, string>>): Promise<void> {
  const folder = join(workingRoot, FLOW_STATE_DIR);
  const key = recordKey(folder);
  const trustedOnlyHash = { ...(confirmed ?? trustedOnlyHashes(folder, kits)) };
  await updateRecord((record) => {
    record[key] = {
      ...record[key],
      plugins: record[key]?.plugins ?? {},
      trusted: true,
      grantedAt: new Date().toISOString(),
      trustedOnlyHash,
    };
  });
}

/**
 * Record that `scope` of the read `from` (the user's own `.flow-state/`, or
 * the working root's) enables plugin `name` at `hash`, as `writeKey` writes a
 * key, with where its tree came from (`source`) when known. Never records trust.
 *
 * @throws Error naming the folder for a `"folder"` enable in an untrusted folder.
 * @throws Error when `name` is not a legal segment name, or the read has no user scope and `scope` is `"user"`.
 */
export async function enablePlugin(from: ReadFrom, scope: SettingsScope, name: string, hash: string, source?: string): Promise<void> {
  await enablePlugins(from, [{ scope, name, hash, ...(source === undefined ? {} : { source }) }]);
}

/**
 * Record every enable in `writes` in one write of the allow file, as {@link enablePlugin} records
 * one: all of them, or, when the write fails, none. What `add` writes for a plugin and the
 * plugins it pulls in.
 *
 * @throws Error as {@link enablePlugin} does, for any of them, before anything is written.
 */
export async function enablePlugins(from: ReadFrom, writes: readonly PluginEnableWrite[]): Promise<void> {
  const targets = writes.map((write) => ({ write, key: enableTarget(from, write.scope, write.name, "enabled").key }));
  await updateRecord((record) => {
    const enabledAt = new Date().toISOString();
    for (const { write, key } of targets) {
      const entry = record[key] ?? { plugins: {} };
      const enable = {
        hash: write.hash,
        enabledAt,
        ...(write.source === undefined ? {} : { source: write.source }),
        ...(write.pulledInBy === undefined ? {} : { pulledInBy: [...write.pulledInBy] }),
        ...(write.scripts === undefined ? {} : { scripts: write.scripts }),
        ...(write.developer === undefined ? {} : { developer: write.developer }),
      };
      const { broken: _started, ...kept } = entry.pluginRecords?.[write.name] ?? {};
      const installed = write.source === undefined ? kept : { ...(kept.updates === undefined ? {} : { updates: kept.updates }), source: write.source, hash: write.hash, ...(write.checkout === undefined ? {} : { checkout: write.checkout }) };
      record[key] = { ...withRecord(entry, write.name, installed), plugins: { ...entry.plugins, [write.name]: enable } };
    }
  });
}

// FIX-3227: the drop writer, for off and remove.
/**
 * Drop plugin `name`'s enable in `scope` of the read `from`, under the same lock as
 * {@link enablePlugin}; its files and its {@link PluginRecord} stay. `broken`, why the app couldn't
 * start with it, is kept in that record; without it, an earlier reason goes too.
 *
 * @throws Error as {@link enablePlugin} does: a `"folder"` scope in an untrusted folder, a name
 *   that is no legal segment, or a `"user"` scope the read has none of.
 */
export async function disablePlugin(from: ReadFrom, scope: SettingsScope, name: string, broken?: string): Promise<void> {
  await dropEnable(from, scope, name, ({ broken: _earlier, ...kept }) => ({ ...kept, ...(broken === undefined ? {} : { broken }) }));
}

/** Drop plugin `name`'s enable and its {@link PluginRecord}, for a remove. @throws Error as {@link disablePlugin} does. */
export async function forgetPlugin(from: ReadFrom, scope: SettingsScope, name: string): Promise<void> {
  await dropEnable(from, scope, name, () => ({}));
}

async function dropEnable(from: ReadFrom, scope: SettingsScope, name: string, keep: (kept: PluginRecord) => PluginRecord): Promise<void> {
  const { key } = enableTarget(from, scope, name, "changed");
  await updateRecord((record) => {
    const entry = record[key];
    if (entry === undefined) return;
    const { [name]: _dropped, ...plugins } = entry.plugins;
    record[key] = { ...withRecord(entry, name, keep(entry.pluginRecords?.[name] ?? {})), plugins };
  });
}

/** Turn plugin `name`'s automatic updates on or off in `scope`. @throws Error as {@link disablePlugin} does. */
export async function setPluginUpdates(from: ReadFrom, scope: SettingsScope, name: string, on: boolean): Promise<void> {
  const { key } = enableTarget(from, scope, name, "changed");
  await updateRecord((record) => {
    const entry = record[key] ?? { plugins: {} };
    const { updates: _was, ...kept } = entry.pluginRecords?.[name] ?? {};
    record[key] = withRecord(entry, name, on ? kept : { ...kept, updates: false });
  });
}

/** `entry` with `kept` as plugin `name`'s record; an empty one is left out. */
function withRecord(entry: TrustRecord[string], name: string, kept: PluginRecord): TrustRecord[string] {
  const { pluginRecords = {}, ...rest } = entry;
  const { [name]: _was, ...others } = pluginRecords;
  const next = Object.keys(kept).length === 0 ? others : { ...others, [name]: kept };
  return Object.keys(next).length === 0 ? rest : { ...rest, pluginRecords: next };
}

/** What is kept of each plugin installed in the scope at `scopePath`, by name. */
export async function readPluginRecords(scopePath: string): Promise<Readonly<Record<string, PluginRecord>>> {
  return readRecord()[recordKey(scopePath)]?.pluginRecords ?? {};
}

/** The record key an enable of `name` in `scope` is written under, once the name, the scope and its trust allow the write. */
function enableTarget(from: ReadFrom, scope: SettingsScope, name: string, verb: string): { key: string } {
  const problem = segmentNameProblem(name);
  if (problem !== undefined) throw new Error(`"${name}" can't name a plugin (${problem}).`);
  const scopePath = scopeFolderOf(from, scope);
  if (scopePath === undefined) throw new Error(`This read has no user scope to enable plugin "${name}" in.`);
  // FIX-3176 D:89: the write-time backstop; a commit in an untrusted folder can never enable its own plugin.
  if (scope === "folder" && !from.trust.trusted) {
    throw new Error(`${scopePath} is not a trusted folder, so its plugins can't be ${verb}. Trust it with \`init\` first.`);
  }
  return { key: recordKey(scopePath) };
}

/** The plugins the scope at `scopePath` enables, by name; `{}` when it enables none. */
export async function readEnables(scopePath: string): Promise<Readonly<Record<string, PluginEnable>>> {
  return readRecord()[recordKey(scopePath)]?.plugins ?? {};
}

/** The enables a restart parent copies at each ready, by each scope's `.flow-state/` path. */
export type EnablesCopy = ReadonlyMap<string, Readonly<Record<string, PluginEnable>>>;

/** The whole allow file, as a restart parent copies it when a new server is about to start. Opaque outside this module. */
export interface AllowFileCopy {
  readonly record: Readonly<TrustRecord>;
}

/**
 * Copy the enables of `scopePaths`, as they are now.
 *
 * @throws Error when the allow file can't be read as one.
 */
export async function copyEnables(scopePaths: readonly string[]): Promise<EnablesCopy> {
  const record = readRecord();
  return new Map(scopePaths.map((path) => [path, record[recordKey(path)]?.plugins ?? {}]));
}

/**
 * Copy the whole allow file, as it is now.
 *
 * @throws Error when the allow file can't be read as one.
 */
export async function copyAllowFile(): Promise<AllowFileCopy> {
  return { record: structuredClone(readRecord()) };
}

// FIX-3227 ER-3.
/** What {@link putBackEnables} did. */
export interface AllowFilePutBack {
  /** The names it turned off in each scope: enabled just before it, or when the failing start began, and not in its copy. */
  readonly off: ReadonlyMap<string, readonly string[]>;
  /**
   * Whether the next start reads anything else from the allow file: an enable, a grant or a folder's
   * entry that came back, or went. An enable dropped because its plugin's files no longer match it
   * doesn't count: the failed start left that plugin out too.
   */
  readonly changed: boolean;
}

/**
 * Put the allow file back after a failed restart. It comes back as it stood when the new server
 * started (`started`): every folder's entry and trust, its confirmed values and its enables, and
 * no folder entry that copy lacks, so a grant the failing child wrote is undone and an entry it
 * deleted comes back; a change another process made before then is kept. The exception is the
 * app's own scopes' enables (`enables`, the copy at the last ready): each goes back only while
 * `keep` passes it (its tree still hashes to it), so an enable made since the last good start is
 * dropped. The same holds when the record no longer reads. With no `started` copy, the copy is
 * built on the record as it stands; if that record doesn't read either, nothing is written and
 * the read error is thrown. Runs `first` under the allow file's lock before the record
 * is read, so writes that belong with the put-back (the settings files) take the same turn.
 */
export async function putBackEnables(
  enables: EnablesCopy | undefined,
  started: AllowFileCopy | undefined,
  keep: (scopePath: string, name: string, enable: PluginEnable) => Promise<boolean>,
  first: () => Promise<void>,
): Promise<AllowFilePutBack> {
  const off = new Map<string, string[]>();
  let changed = false;
  await updateRecord(
    async (record) => {
      // The record as the failed start left it: names the enables turned off, and tells whether anything changed.
      const found = structuredClone(record);
      if (started !== undefined) {
        for (const key of Object.keys(record)) delete record[key];
        Object.assign(record, structuredClone(started.record));
      }
      for (const [scopePath, copied] of enables ?? []) {
        const key = recordKey(scopePath);
        // Named from the child's record and from the copy taken before it was spawned, which it can't
        // touch: an enable made since the last ready is named even when the child left the record unreadable.
        const since = new Set([...Object.keys(found[key]?.plugins ?? {}), ...Object.keys(started?.record[key]?.plugins ?? {})]);
        off.set(scopePath, [...since].filter((name) => !Object.hasOwn(copied, name)));
        const plugins: Record<string, PluginEnable> = {};
        const before = found[key]?.plugins;
        for (const [name, enable] of Object.entries(copied)) {
          if (await keep(scopePath, name, enable)) plugins[name] = enable;
          // Its files don't match its enable, so the start that failed left it out too: turning it off is no change to the next.
          else if (before !== undefined && isDeepStrictEqual(before[name], enable)) delete before[name];
        }
        if (!isDeepStrictEqual(record[key]?.plugins ?? {}, plugins)) record[key] = { ...(record[key] ?? {}), plugins };
      }
      changed ||= !isDeepStrictEqual(found, structuredClone(record));
    },
    first,
    // A record that no longer reads: the same merge, on the copy from when the new server started. With no
    // such copy it was broken before then, and writing one would erase every folder's trust: it is left as it is.
    started === undefined
      ? undefined
      : () => {
          changed = true;
          return {};
        },
  );
  return { off, changed };
}
