/**
 * The shared walk: slots filled from files, one walk per scope.
 *
 * The host hands over its scopes, lowest first (the user's own `.flow-state/`,
 * then the working root's), and its answers about them. Each root passes one
 * gate before anything under it is read:
 *
 * - a scope's own folder is read when it is the user scope, or when the host's
 *   `trusted` answers yes for it. With no `trusted`, no folder scope is read.
 * - a plugin, `plugins/<name>/` in a read scope, is read only when its
 *   tree hash (`readTree`) equals the hash the host's `enables` recorded for
 *   that name in that scope, and the host's `plugin` accepts its manifest. With
 *   no `enables` or no `plugin`, no plugin is read. The gate reads each of its
 *   files once and keeps the bytes it hashed, and the walk fills the plugin
 *   from those bytes, so what fills is exactly what was hashed.
 * - a plugin whose `package.json` names `flowState.workingRoot` paths (in a folder scope
 *   only) takes in those files of the folder holding the `.flow-state/`, by
 *   the allow-list `workingRootRefusal` keeps, read once into the same bytes
 *   and under the same hash (`readPluginTree`), so a changed file stops the
 *   plugin until it is enabled again. A path off the list refuses it, named.
 * - a plugin that needs other plugins (the host's answer names them) passes
 *   only once each of them passed too; otherwise it is reported with the
 *   dependency and why that one didn't load, and the rest of the start runs.
 *
 * A scope whose folder is not a `.flow-state/` is an app's own folder (its
 * source tree, which holds `workforce/` beside everything else): it has no
 * plugins, and only the top-level folders a slot's pattern reaches are read,
 * so the rest of the app is never walked. A `.flow-state/` and every plugin
 * in it are read whole, so a file no slot reads there is always reported.
 *
 * A root that fails the gate is listed in the report and never opened. Every
 * root that passes is opened through `openRoot` and listed once; each
 * real file is matched against every slot's `files` pattern and handed, one at
 * a time, to the matching slot's reader. A file no slot reads is a report line,
 * grouped by folder; a link or an unreadable entry, a reader that rejects, a
 * plugin's required file no slot reads, and two files in one scope giving one
 * key all fail the install. Across scopes, the later scope wins a key.
 *
 * The scope's own layout (`settings.json`, the keys file, `data/`, the trust
 * record, `plugins/` itself) and a plugin's (`package.json`, `kit/`) are the
 * host's, so they are neither read nor reported, and a reader's neighbour must
 * be a file the walk listed.
 *
 * Node-only (`node:fs`).
 */
import fs from "node:fs/promises";
import path from "node:path";
import picomatch from "picomatch";
import type { KeyedSlot, ListSlot, SlotFile, SlotFiles } from "@flow-state-dev/core";
import {
  DATA_DIR,
  ENV_FILE,
  FLOW_STATE_DIR,
  PLUGIN_INSTALLED_MAX_BYTES,
  PLUGIN_KIT_DIR,
  PLUGIN_LIBRARIES_DIR,
  PLUGIN_LOCKFILE,
  PLUGIN_MANIFEST,
  PLUGINS_DIR,
  SETTINGS_FILE,
  TRUST_FILE,
} from "@flow-state-dev/core/flow-state-dir";
import { DEVELOPER_SKIP, developerFolderProblem, listFiles, PluginRefused, readPluginTree, type PluginTree } from "./tree";
import { classify, ignoredEntry, openRoot, openStructuralDirectory, refusedIgnoredName, refusedSymlink } from "./walk";

/** One scope's folder, as the host resolved it: a `.flow-state/` path, and which scope it is. */
export interface FolderScope {
  readonly path: string;
  readonly scope: "user" | "folder";
}

/** A plugin the gate asks the host about. */
export interface PluginRoot {
  readonly name: string;
  readonly path: string;
  readonly scope: "user" | "folder";
  /** Set for a plugin loaded in developer mode, from the source folder its enable names (`path`). */
  readonly developer?: true;
}

/**
 * One plugin a scope enabled: the tree hash recorded when it was added, and for a plugin linked in
 * developer mode the source folder on this machine it loads from, hashed past `DEVELOPER_SKIP`.
 */
export interface PluginEnableView {
  readonly hash: string;
  readonly developer?: string;
}

/** The host's answer about one plugin's manifest. */
export interface PluginAnswer {
  /** Whether the plugin may fill slots here (its manifest reads, its host range holds). */
  readonly fills: boolean;
  /** Paths in the plugin, relative to its folder, that some slot in this app must read. */
  readonly required?: readonly string[];
  /** Why it may not, shown in the install report as given. */
  readonly reason?: string;
  /**
   * The plugins it needs, by name, each with how its manifest wrote it (`from`, a range, a Git
   * address or a `file:` folder) for the report. It passes only once each passed too: in its own
   * scope or, for a folder-scope plugin, the user scope, since the next folder wouldn't have a
   * folder-scope dependency of a user-scope plugin.
   */
  readonly needs?: readonly { readonly name: string; readonly from: string }[];
}

/**
 * The folders slots are filled from, and the host's answers about them. The
 * answers come from the host's own records (the trust record, the enables),
 * never from a request or a setting.
 */
export interface FolderSources {
  /** The scopes, lowest first: on a shared key, a later scope's file wins. */
  readonly scopes: readonly FolderScope[];
  /** Whether a folder scope is trusted. Omitted: no folder scope is. The user scope needs no answer. */
  readonly trusted?: (scopePath: string) => boolean | Promise<boolean>;
  /** The plugins a scope enabled, by name, each with the tree hash recorded when it was added. Omitted: none is. */
  readonly enables?: (scopePath: string) => Readonly<Record<string, PluginEnableView>> | Promise<Readonly<Record<string, PluginEnableView>>>;
  /** The host's check of a plugin's manifest. Omitted: no plugin fills anything. */
  readonly plugin?: (root: PluginRoot) => PluginAnswer | Promise<PluginAnswer>;
}

/** What the walk read and skipped: printed at every start, and handed to the host as a value. */
export interface InstallReport {
  /** Files no slot reads, grouped by the folder they are in (an absolute path), each folder once. */
  readonly skipped: readonly { readonly folder: string; readonly files: readonly string[] }[];
  /** Folder scopes not read, because the host does not trust them; only their settings are. */
  readonly notTrusted: readonly string[];
  /** Plugins not read, each with why. */
  readonly notEnabled: readonly { readonly name: string; readonly path: string; readonly scope: "user" | "folder"; readonly reason: string }[];
  /** Hook fills from files that never run: the point is not the slot's, or no installed flow of its kit declares it. */
  readonly deadHookFills: readonly { readonly slot: string; readonly point: string; readonly from: string; readonly block?: string; readonly reason: string }[];
}

/** One slot with `files`, by its slot key. */
export interface FileSlot {
  readonly key: string;
  readonly files: SlotFiles<unknown>;
}

/** One file's fill of one slot: who gave it (a file, named for messages), its scope's place, and what its reader returned. */
export interface FileFill {
  readonly from: string;
  readonly scopeIndex: number;
  readonly value: unknown;
  /** Where the walk found the file. */
  readonly origin: Pick<SlotFile, "path" | "scope" | "plugin">;
  /** Whether its plugin requires the file to fill a slot here. */
  readonly required: boolean;
}

/** What {@link fillFromFiles} hands back. */
export interface FilledFromFiles {
  /** Each slot's fills, in scope order, then root order, then path order. */
  readonly fills: ReadonlyMap<string, readonly FileFill[]>;
  readonly report: InstallReport;
  /** Every reason the install must fail, each named. */
  readonly problems: readonly string[];
}

/** A scope's own entries, the host's: neither read nor reported. */
const SCOPE_LAYOUT: ReadonlySet<string> = new Set([SETTINGS_FILE, ENV_FILE, DATA_DIR, TRUST_FILE, PLUGINS_DIR]);
/** A plugin's own entries, the host's: neither read nor reported. */
const PLUGIN_LAYOUT: ReadonlySet<string> = new Set([PLUGIN_MANIFEST, PLUGIN_KIT_DIR, PLUGIN_LOCKFILE, PLUGIN_LIBRARIES_DIR]);

/** A root the gate passed. */
interface OpenRoot {
  readonly path: string;
  readonly scope: FolderScope;
  readonly scopeIndex: number;
  readonly plugin?: string;
  readonly skip: ReadonlySet<string>;
  readonly required: readonly string[];
  /** A plugin's dependencies, as the host's answer named them (`PluginAnswer.needs`). */
  readonly needs?: PluginAnswer["needs"];
  /** A plugin's files as the gate read and hashed them: the walk fills from these bytes, never from disk again. */
  readonly contents?: ReadonlyMap<string, Buffer>;
  /** The files of `contents` its `workingRoot` named, each with its path from the working root. */
  readonly named?: ReadonlyMap<string, string>;
  /** Set for a plugin loaded in developer mode. */
  readonly developer?: true;
}

/** Whether a scope's folder is a `.flow-state/`, the host's layout, rather than an app's own folder. */
const isFlowStateDir = (scope: FolderScope): boolean => path.basename(scope.path) === FLOW_STATE_DIR;

/**
 * The top-level names the slots' patterns reach, or `undefined` when a pattern
 * starts with a glob and so may reach any of them.
 */
function reachedTops(slots: readonly FileSlot[]): ReadonlySet<string> | undefined {
  const tops = new Set<string>();
  for (const { files } of slots) {
    const top = files.pattern.split("/")[0]!;
    if (/[*?[\]{}()!+@]/.test(top)) return undefined;
    tops.add(top);
  }
  return tops;
}

/**
 * Walk every scope once and fill every slot's `files` from it. Two scopes of
 * one kind (two `folder` scopes, say) are refused, naming both: a reader is
 * handed a file's scope kind, so it could not tell their files apart.
 *
 * Never throws for what it finds: everything that must fail the install is in
 * `problems`, so the caller names all of it at once.
 */
export async function fillFromFiles(slots: readonly FileSlot[], sources: FolderSources): Promise<FilledFromFiles> {
  // The verdict `passedPlugins` gave for these sources, taken once: the files read come from the check the code was imported by.
  const verdict = gated.get(sources) ?? (await gate(sources));
  gated.delete(sources);
  const { roots, problems, notTrusted, notEnabled, skipped } = verdict;
  const fills = new Map<string, FileFill[]>(slots.map((entry) => [entry.key, []]));
  const matchers = slots.map((entry) => ({ entry, matches: picomatch(entry.files.pattern) }));
  const reached = reachedTops(slots);

  // A reader is handed a file's scope kind, not its folder: two scopes of one kind would be
  // one root to it, and one would shadow the other or leak its fills into it. Refused, naming both.
  const firstOfKind = new Map<string, string>();
  for (const scope of sources.scopes) {
    const earlier = firstOfKind.get(scope.scope);
    if (earlier !== undefined) {
      problems.push(`two ${scope.scope} scopes, ${earlier} and ${scope.path}: a slot's reader can't tell their files apart, so the host names one ${scope.scope} scope.`);
    } else firstOfKind.set(scope.scope, scope.path);
  }
  if (problems.length > 0) {
    return { fills, report: { skipped: [], notTrusted: [], notEnabled: [], deadHookFills: [] }, problems };
  }

  for (const root of roots) {
    const where = root.plugin === undefined ? `${root.scope.scope} scope folder` : `plugin "${root.plugin}"`;
    let files: readonly string[];
    /** A file's text: for a plugin, the bytes its gate hashed; for a scope's own folder, read from disk, confined. */
    let textOf: (rel: string) => Promise<string>;
    if (root.contents !== undefined) {
      const contents = root.contents;
      // The walk's listing of the same tree: past the layout and the OS droppings, as `listFiles` lists for slots.
      files = [...contents.keys()].filter((file) => !root.skip.has(file.split("/")[0]!.toLowerCase()) && ignoredEntry(path.posix.basename(file), { kind: "file" }) !== "skip");
      textOf = async (rel) => contents.get(rel)!.toString("utf8");
    } else {
      try {
        await openRoot(root.path, where);
        // An app's own folder is read only where a slot's pattern reaches; a `.flow-state/` is read whole.
        const only = isFlowStateDir(root.scope) ? undefined : reached;
        const listed = await listFiles(root.path, root.skip, only === undefined ? {} : { only });
        for (const report of listed.refused) problems.push(`${where}: ${report.error.message} (${root.path})`);
        files = listed.files;
      } catch (err) {
        problems.push(`${(err as Error).message}`);
        continue;
      }
      const realRoot = await fs.realpath(root.path);
      textOf = async (rel) => fs.readFile(await confined(root.path, realRoot, rel), "utf8");
    }
    /** A neighbour must be one of these: the listing already left out the layout and ignored names. */
    const listing = new Set(files);
    const read = new Set<string>();
    /** Neighbour refusals already named, so a reader that rethrows one is not named twice. */
    const named = new WeakSet<object>();
    const matched = new Set<string>();
    for (const file of files) {
      for (const { entry, matches } of matchers) {
        if (!matches(file)) continue;
        matched.add(file);
        read.add(file);
        const label = labelOf(root, file);
        try {
          const origin = { path: file, scope: root.scope.scope, ...(root.plugin !== undefined ? { plugin: root.plugin } : {}) };
          const fromWorkingRoot = root.named?.get(file);
          const handed: SlotFile = {
            ...origin,
            ...(fromWorkingRoot === undefined ? {} : { workingRoot: fromWorkingRoot }),
            text: await textOf(file),
            neighbour: async (asked) => {
              try {
                const rel = neighbourPath(file, asked);
                if (!listing.has(rel)) throw new Error(`"${rel}" is not a file this root lists for slots — refused.`);
                const text = await textOf(rel);
                read.add(rel);
                return text;
              } catch (err) {
                // Failed here, whatever the reader does with the rejection.
                problems.push(`slot "${entry.key}": ${label} asked for "${asked}": ${(err as Error).message}`);
                named.add(err as object);
                throw err;
              }
            },
          };
          const value = await entry.files.read(handed);
          fills.get(entry.key)!.push({ from: label, scopeIndex: root.scopeIndex, value, origin, required: root.required.includes(file) });
        } catch (err) {
          if (!named.has(err as object)) problems.push(`slot "${entry.key}": the reader of ${label} failed: ${(err as Error).message}`);
        }
      }
    }
    for (const required of root.required) {
      if (!matched.has(required)) {
        problems.push(`plugin "${root.plugin}" (${root.path}) requires "${required}" to fill a slot, and no slot in this app reads it.`);
      }
    }
    for (const file of files) {
      if (read.has(file)) continue;
      const folder = path.join(root.path, ...path.posix.dirname(file).split("/").filter((segment) => segment !== "."));
      (skipped.get(folder) ?? skipped.set(folder, []).get(folder)!).push(path.posix.basename(file));
    }
  }

  return {
    fills,
    report: { skipped: [...skipped].map(([folder, names]) => ({ folder, files: names })), notTrusted, notEnabled, deadHookFills: [] },
    problems,
  };
}

/**
 * A keyed slot's fills from files, one record per file: two files in one
 * scope giving one key is a problem naming both, and across scopes the later
 * scope's file wins the key.
 */
export function keyedByScope(key: string, given: readonly FileFill[], problems: string[]): { from: string; value: Record<string, unknown> }[] {
  const winners = new Map<string, { from: string; scopeIndex: number; entry: unknown }>();
  for (const { from, scopeIndex, value } of given) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      problems.push(`slot "${key}" is keyed, but the reader of ${from} returned something other than a record of entries.`);
      continue;
    }
    for (const [entryKey, entry] of Object.entries(value)) {
      const earlier = winners.get(entryKey);
      if (earlier !== undefined && earlier.scopeIndex === scopeIndex) {
        problems.push(`slot "${key}": the key "${entryKey}" is filled by ${earlier.from} and by ${from}; withhold one of them.`);
        continue;
      }
      winners.set(entryKey, { from, scopeIndex, entry });
    }
  }
  const byFile = new Map<string, Record<string, unknown>>();
  for (const [entryKey, { from, entry }] of winners) {
    const record = byFile.get(from) ?? Object.create(null);
    record[entryKey] = entry;
    byFile.set(from, record);
  }
  return [...byFile].map(([from, value]) => ({ from, value }));
}

/** What `checkEntry` returns for an entry its slot's schema refused. */
export const NOT_PARSED: unique symbol = Symbol("not parsed");

/**
 * Who gave a list entry, as an authored list slot hands it on: the
 * contribution's own label for code (`kit "<name>"`, `the app`), and for a
 * file the plugin it came from, or the scope folder it sat in. Never what the
 * entry says of itself.
 */
export function authorOf(from: string, origin: FileFill["origin"] | undefined): string {
  if (origin === undefined) return from;
  if (origin.plugin !== undefined) return `plugin "${origin.plugin}"`;
  return origin.scope === "user" ? "the user folder" : "the working folder";
}

/**
 * One slot entry checked against its slot's schema: the entry as the schema
 * parsed it (defaults, coercions), or `NOT_PARSED` with the refusal, naming
 * who gave it, in `problems`. The one check an install and
 * `fillSlotsFromFiles` both run, so a host reading files ahead of a start
 * refuses what the start would.
 */
export function checkEntry(
  schema: KeyedSlot<unknown>["schema"],
  entry: unknown,
  at: { readonly key: string; readonly from: string; readonly label: string },
  problems: string[],
): unknown {
  const parsed = schema.safeParse(entry);
  if (parsed.success) return parsed.data;
  problems.push(`slot "${at.key}": ${at.from} gave ${at.label} its schema refuses: ${parsed.error.issues.map((issue) => issue.message).join("; ")}.`);
  return NOT_PARSED;
}

/**
 * Fill keyed and list slots from `sources`, as a kit's install would see
 * them, with no runtime: the walk, then each keyed slot by scope (the later
 * scope wins a key) and each list in walk order, every entry checked
 * against its slot's schema as an install checks it. For a host or a kit that reads its files before anything
 * starts; `createFlowState({ folders })` runs the same walk and merge.
 *
 * Never throws for what it finds: everything that would fail an install is
 * in `problems`.
 *
 * @param slots The slots by name; one with no `files` is left out.
 */
export async function fillSlotsFromFiles(
  slots: Readonly<Record<string, KeyedSlot<unknown> | ListSlot<unknown>>>,
  sources: FolderSources,
): Promise<{ values: Record<string, unknown>; report: InstallReport; problems: string[] }> {
  const named = Object.entries(slots).filter(([, declaration]) => declaration.files !== undefined);
  const walked = await fillFromFiles(named.map(([key, declaration]) => ({ key, files: declaration.files as SlotFiles<unknown> })), sources);
  const problems = [...walked.problems];
  const values: Record<string, unknown> = {};
  for (const [key, declaration] of named) {
    const given = walked.fills.get(key) ?? [];
    if (declaration.kind === "keyed") {
      const into: Record<string, unknown> = Object.create(null);
      for (const { from, value } of keyedByScope(key, given, problems)) {
        for (const [entryKey, entry] of Object.entries(value)) {
          const parsed = checkEntry(declaration.schema, entry, { key, from, label: `the entry "${entryKey}"` }, problems);
          if (parsed !== NOT_PARSED) into[entryKey] = parsed;
        }
      }
      values[key] = into;
      continue;
    }
    values[key] = given.flatMap(({ from, value, origin }) =>
      (Array.isArray(value) ? value : [value]).flatMap((entry) => {
        const parsed = checkEntry(declaration.schema, entry, { key, from, label: "an entry" }, problems);
        if (parsed === NOT_PARSED) return [];
        return [declaration.authored === true ? { author: authorOf(from, origin), value: parsed } : parsed];
      }),
    );
  }
  return { values, report: walked.report, problems };
}

/**
 * The plugins the gate passes, in scope order: what a host may import a
 * plugin's code from (its bundled `kit/`). The same gate the walk runs, so
 * code loads only from a tree that also fills slots. What it refuses, the
 * walk reports.
 *
 * Asked before the start that walks the same `sources` object, its verdict is
 * the one that walk takes, so each plugin is hashed once per start and the
 * files read come from the check the code was imported by. Every call checks
 * again, and a walk takes a verdict once, so a restart checks again too.
 */
export async function passedPlugins(sources: FolderSources): Promise<PluginRoot[]> {
  const verdict = await gate(sources);
  // Kept for the next walk over these sources, the start this host is booting, which takes it instead of hashing again.
  gated.set(sources, verdict);
  return passedOf(verdict);
}

/**
 * The gate's verdict on the plugins in `sources`, for a host that shows it
 * without starting (a Settings list): the plugins it passes, and the ones the
 * install report lists as not enabled, each with the start's reason, and the
 * enabled ones whose files don't read, each with the problem that fails the
 * start. It neither hands its verdict to a walk nor takes one.
 */
export async function pluginVerdicts(sources: FolderSources): Promise<{ passed: PluginRoot[]; notEnabled: InstallReport["notEnabled"]; unreadable: GateVerdict["unreadable"] }> {
  const verdict = await gate(sources);
  return { passed: passedOf(verdict), notEnabled: verdict.notEnabled, unreadable: verdict.unreadable };
}

/** The plugins among a verdict's roots. */
function passedOf(verdict: GateVerdict): PluginRoot[] {
  return verdict.roots.flatMap((root) => (root.plugin === undefined ? [] : [{ name: root.plugin, path: root.path, scope: root.scope.scope, ...(root.developer === undefined ? {} : { developer: true as const }) }]));
}

/** What the gate decided for a set of sources: the roots it passed, and what it refused and why. */
interface GateVerdict {
  readonly roots: OpenRoot[];
  readonly problems: string[];
  readonly notTrusted: string[];
  readonly notEnabled: InstallReport["notEnabled"][number][];
  /** The enabled plugins whose files don't read, each also in `problems`. */
  readonly unreadable: InstallReport["notEnabled"][number][];
  readonly skipped: Map<string, string[]>;
}

/** The verdict `passedPlugins` last gave for a sources object, until one walk over it takes it. */
const gated = new WeakMap<FolderSources, GateVerdict>();

/** Run the gate over every scope: each scope's own folder, then each plugin in a read scope, hashed once. */
async function gate(sources: FolderSources): Promise<GateVerdict> {
  const verdict: GateVerdict = { roots: [], problems: [], notTrusted: [], notEnabled: [], unreadable: [], skipped: new Map() };
  for (const [scopeIndex, scope] of sources.scopes.entries()) {
    const read = await scopeGate(scope, sources);
    if (read === "absent") continue; // A scope with no folder fills nothing.
    if (read === "not-trusted") {
      verdict.notTrusted.push(scope.path);
      continue;
    }
    if (!isFlowStateDir(scope)) {
      // An app's own folder: no plugins, and the walk reads only the top-level folders its slots reach.
      verdict.roots.push({ path: scope.path, scope, scopeIndex, skip: new Set(), required: [] });
      continue;
    }
    verdict.roots.push({ path: scope.path, scope, scopeIndex, skip: SCOPE_LAYOUT, required: [] });
    verdict.roots.push(...(await pluginRoots(scope, scopeIndex, sources, verdict)));
  }
  dropUnmetNeeds(verdict);
  return verdict;
}

/**
 * The gate's dependency rule: a plugin passes only if each plugin it needs passed, in
 * its own scope or, for a folder-scope plugin, the user scope. Applied until nothing more drops,
 * so a plugin whose dependency dropped for its own dependency drops too, each with the reason.
 */
function dropUnmetNeeds(verdict: GateVerdict): void {
  for (let dropped = true; dropped; ) {
    dropped = false;
    for (const root of [...verdict.roots]) {
      if (root.plugin === undefined) continue;
      const unmet = (root.needs ?? []).find(
        (need) => !verdict.roots.some((other) => other.plugin === need.name && (other.scope.scope === root.scope.scope || other.scope.scope === "user")),
      );
      if (unmet === undefined) continue;
      const why = verdict.notEnabled.find((entry) => entry.name === unmet.name && (entry.scope === root.scope.scope || entry.scope === "user"))?.reason;
      verdict.roots.splice(verdict.roots.indexOf(root), 1);
      verdict.notEnabled.push({
        name: root.plugin,
        path: root.path,
        scope: root.scope.scope,
        reason: `it needs plugin "${unmet.name}" (${unmet.from}), which didn't load${root.scope.scope === "user" ? " in the user scope" : ""}: ${why ?? "it is not installed"}`,
      });
      dropped = true;
    }
  }
}

/** Whether a scope's own folder is read: absent, not trusted (a folder scope the host doesn't trust), or read. */
async function scopeGate(scope: FolderScope, sources: FolderSources): Promise<"absent" | "not-trusted" | "read"> {
  if ((await classify(scope.path)).kind === "absent") return "absent";
  if (scope.scope === "folder" && (sources.trusted === undefined || !(await sources.trusted(scope.path)))) return "not-trusted";
  return "read";
}

/** The plugins under a read scope that pass the gate; the rest are reported. */
async function pluginRoots(
  scope: FolderScope,
  scopeIndex: number,
  sources: FolderSources,
  { problems, notEnabled, unreadable, skipped }: GateVerdict,
): Promise<OpenRoot[]> {
  const dir = path.join(scope.path, PLUGINS_DIR);
  const opened = await openStructuralDirectory(dir, dir);
  if (opened.refusal !== undefined) {
    problems.push(opened.refusal.error.message);
    return [];
  }
  const roots: OpenRoot[] = [];
  let enables: Readonly<Record<string, PluginEnableView>> | undefined;
  const installed = new Set<string>();
  for (const name of (opened.entries ?? []).sort()) {
    const pluginPath = path.join(dir, name);
    const entry = await classify(pluginPath);
    const ignored = ignoredEntry(name, entry);
    if (ignored === "skip") continue;
    if (ignored === "refuse") {
      problems.push(`${refusedIgnoredName(name, entry).message} (${dir})`);
      continue;
    }
    if (entry.kind === "symlink") {
      problems.push(`${refusedSymlink("plugin", name).message} (${dir})`);
      continue;
    }
    if (entry.kind !== "directory") {
      // A file beside the plugins is not one: listed like any file no slot reads.
      if (entry.kind === "file") (skipped.get(dir) ?? skipped.set(dir, []).get(dir)!).push(name);
      else if (entry.kind === "unreadable") problems.push(`Entry "${name}" could not be read (${dir})`);
      continue;
    }
    installed.add(name);
    const refuse = (reason: string) => notEnabled.push({ name, path: pluginPath, scope: scope.scope, reason });
    enables ??= sources.enables === undefined ? {} : await sources.enables(scope.path);
    const enabled = Object.hasOwn(enables, name) ? enables[name] : undefined;
    if (enabled === undefined) {
      refuse("it was never added here; add it to enable it");
      continue;
    }
    if (enabled.developer !== undefined) {
      refuse(`it is linked in developer mode and installed in plugins/ too; remove one: a plugin loads from one folder`);
      continue;
    }
    const root = await gatedRoot(name, pluginPath, enabled, scope, scopeIndex, sources, { problems, notEnabled, unreadable });
    if (root !== undefined) roots.push(root);
  }
  // Each plugin linked in developer mode, from its source folder on this machine, held to that folder's hash.
  enables ??= sources.enables === undefined ? {} : await sources.enables(scope.path);
  for (const [name, enabled] of Object.entries(enables).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (enabled.developer === undefined || installed.has(name)) continue;
    const entry = await classify(enabled.developer);
    if (entry.kind !== "directory") {
      notEnabled.push({ name, path: enabled.developer, scope: scope.scope, reason: entry.kind === "symlink" ? `its developer folder ${enabled.developer} is a link, and a link is never followed` : `its developer folder ${enabled.developer} isn't there` });
      continue;
    }
    const owned = await developerFolderProblem(enabled.developer);
    if (owned !== undefined) {
      notEnabled.push({ name, path: enabled.developer, scope: scope.scope, reason: owned });
      continue;
    }
    const root = await gatedRoot(name, enabled.developer, enabled, scope, scopeIndex, sources, { problems, notEnabled, unreadable });
    if (root !== undefined) roots.push({ ...root, developer: true });
  }
  return roots;
}

/**
 * Plugin `name` at `pluginPath`, once its tree hashes to its enable and the host takes its
 * manifest; otherwise `undefined`, with the reason reported. A developer-mode plugin's source
 * folder is read past `DEVELOPER_SKIP`.
 */
async function gatedRoot(
  name: string,
  pluginPath: string,
  enabled: PluginEnableView,
  scope: FolderScope,
  scopeIndex: number,
  sources: FolderSources,
  { problems, notEnabled, unreadable }: Pick<GateVerdict, "problems" | "notEnabled" | "unreadable">,
): Promise<OpenRoot | undefined> {
  const refuse = (reason: string) => void notEnabled.push({ name, path: pluginPath, scope: scope.scope, reason });
  if (sources.plugin === undefined) return refuse("this host does not check plugin manifests");
  // Hashed only once it could pass: a plugin that can't is never read. Its bytes are kept, so what fills is what was hashed.
  // No larger tree was ever enabled (`add` refuses one), so reading stops at the cap. Its installed libraries
  // are hashed, so a changed one fails the gate, but their bytes aren't kept: no slot reads them.
  const tooLarge = new Error("over the cap");
  // A plugin whose package.json names working-root paths takes them in here, under the same hash and cap: the folder holding this `.flow-state/`.
  let tree: PluginTree;
  try {
    tree = await readPluginTree(pluginPath, {
      ...(scope.scope === "folder" ? { workingRoot: path.dirname(scope.path) } : {}),
      cap: { maxBytes: PLUGIN_INSTALLED_MAX_BYTES, tooLarge: () => tooLarge, retain: (file) => !file.startsWith(`${PLUGIN_LIBRARIES_DIR}/`) },
      ...(enabled.developer === undefined ? {} : { skip: DEVELOPER_SKIP }),
    });
  } catch (err) {
    if (err === tooLarge) return refuse(`its files total more than ${PLUGIN_INSTALLED_MAX_BYTES / 1024 / 1024} MB, more than any plugin add enables`);
    if (err instanceof PluginRefused) return refuse(err.message);
    const reason = `plugin "${name}": ${(err as Error).message}`;
    problems.push(reason);
    unreadable.push({ name, path: pluginPath, scope: scope.scope, reason });
    return undefined;
  }
  if (enabled.hash !== tree.hash) {
    return refuse(enabled.developer === undefined ? "its files changed since it was added; add it again to see the change and enable it" : "its files changed since it was linked; link it again to see the change and enable it");
  }
  const answer = await sources.plugin({ name, path: pluginPath, scope: scope.scope });
  if (!answer.fills) return refuse(answer.reason ?? "the host refused its manifest");
  return { path: pluginPath, scope, scopeIndex, plugin: name, skip: PLUGIN_LAYOUT, required: answer.required ?? [], needs: answer.needs ?? [], contents: tree.contents, named: tree.named };
}

/** How a file is named in a message: its path under its scope, and the scope's folder. */
function labelOf(root: OpenRoot, file: string): string {
  return fileLabel({ path: file, scope: root.scope.scope, ...(root.plugin === undefined ? {} : { plugin: root.plugin }) }, [root.scope]);
}

/**
 * How the walk names a file in its messages: its path under its root (a plugin's under
 * `plugins/<name>/`), then its scope and that scope's folder, from `scopes`.
 */
export function fileLabel(file: Pick<SlotFile, "path" | "scope" | "plugin">, scopes: readonly FolderScope[]): string {
  const under = file.plugin === undefined ? file.path : `${PLUGINS_DIR}/${file.plugin}/${file.path}`;
  return `"${under}" in the ${file.scope} scope (${scopes.find((scope) => scope.scope === file.scope)?.path})`;
}

/**
 * A neighbour's path under the root, from a path relative to `file`'s folder.
 * Refuses an absolute path and any `..`: a reader reaches only what is beside
 * or below the file it was handed.
 */
function neighbourPath(file: string, asked: string): string {
  if (typeof asked !== "string" || asked.length === 0 || path.isAbsolute(asked) || /^[A-Za-z]:/.test(asked)) {
    throw new Error(`a neighbour is a path relative to the file's folder; "${String(asked)}" is refused.`);
  }
  const segments = asked.split(/[\\/]/).filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) throw new Error(`"${asked}" steps out of the file's folder with ".." — refused.`);
  const folder = path.posix.dirname(file);
  return [...(folder === "." ? [] : folder.split("/")), ...segments].join("/");
}

/**
 * The absolute path of `rel` under `root`, once every segment of it is a real
 * directory or, last, a real file, and its real path stays under the root's.
 * A link anywhere on the way, or a path that resolves outside, is refused.
 */
async function confined(root: string, realRoot: string, rel: string): Promise<string> {
  const segments = rel.split("/");
  for (let index = 1; index <= segments.length; index++) {
    const kind = (await classify(path.join(root, ...segments.slice(0, index)))).kind;
    const last = index === segments.length;
    if (kind === "symlink") throw refusedSymlink("path", segments.slice(0, index).join("/"));
    if (last ? kind !== "file" : kind !== "directory") {
      throw new Error(`"${rel}" is not a readable file under ${root}.`);
    }
  }
  const absolute = path.join(root, ...segments);
  const real = await fs.realpath(absolute);
  if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) {
    throw new Error(`"${rel}" resolves outside ${root} — refused.`);
  }
  return absolute;
}

/** A hook fill that never runs, as one line names it; `block` names a fill given in code, whose `from` doesn't single it out. */
export function deadHookLine(fill: InstallReport["deadHookFills"][number]): string {
  return `${fill.from} fills "${fill.point}" on hooks slot "${fill.slot}"${fill.block === undefined ? "" : ` (block "${fill.block}")`}, ${fill.reason}`;
}

/**
 * The report as people read it: nothing when there is nothing to say;
 * otherwise each folder not read, each plugin not enabled, each folder of
 * files no slot reads, with a count and the first few names, and each hook
 * fill from a file that never runs.
 */
export function formatInstallReport(report: InstallReport): string | undefined {
  const lines: string[] = [];
  for (const folder of report.notTrusted) {
    lines.push(`  not trusted: ${folder} — only its settings.json is read; nothing else in it loads until it is trusted`);
  }
  for (const plugin of report.notEnabled) {
    lines.push(`  not enabled: plugin "${plugin.name}" in the ${plugin.scope} scope (${plugin.path}) — ${plugin.reason}`);
  }
  for (const { folder, files } of report.skipped) {
    const shown = files.slice(0, 3).join(", ");
    const more = files.length > 3 ? `, and ${files.length - 3} more` : "";
    lines.push(`  no slot reads ${files.length} file${files.length === 1 ? "" : "s"} in ${folder}: ${shown}${more}`);
  }
  for (const fill of report.deadHookFills) lines.push(`  never runs: ${deadHookLine(fill)}`);
  return lines.length === 0 ? undefined : `[flowstate] install report:\n${lines.join("\n")}`;
}
