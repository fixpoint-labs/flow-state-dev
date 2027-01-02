/**
 * An app's folder: which one a command opens (D1), and opening it, in the
 * order the spec fixes for `start`: the launch snapshot (taken when the kit
 * loads), the folder, the old layout refused, trust, keys, settings, the data
 * root. The app's own `start` hook then builds its server from what this reads,
 * the UI slots' fills of the kits it installs and the admin flow among it.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { z } from "zod";
import type { CreateModelResolverOptions, KitInstance } from "@flow-state-dev/core";
import { createModelResolver } from "@flow-state-dev/core";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { FLOW_STATE_DIR, oldLayoutProblem, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { renameFormerFolder, type FormerName } from "../../former-name";
import { installKeyFile, launchEnv, readKeys, renameLaunchVariables, type ReadKeysResult } from "../../keys";
import { dataDir, startWhere } from "../../scopes";
import { kitSettings } from "../../settings";
import { resolveTrust } from "../../trust";
import type { FolderTrust } from "../../where";
import { appAdmin, type AppAdmin, type AppAdminOptions } from "../../admin/flow";
import { updatePlugins, type PluginUpdates } from "../plugins/offered";
import { AppHostError } from "../server/host-error";
import { reportSettingsApplied, requestRestart } from "../server/restart-parent";
import { buildUiFills, serveUiFills, type BuildUiFillsOptions } from "../ui-fills";

/** A kit whose `config` is the app's settings. */
export interface SettingsKit<C extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly kitName: string;
  readonly configSchema: C;
}

/** Whether one process serves one person (`"single"`) or many (`"multi"`). */
export type Principals = "single" | "multi";

/** Why `~/.flow-state/.env` went unread, for the start-up line and `doctor`. */
export const IGNORED_HOME_KEYS = `~/${FLOW_STATE_DIR}/ is the personal layer, never keys: keys are per install.`;

/** Where an app opened on `workingRoot` keeps its keys, for the start-up line and `doctor`. */
export function keysGoIn(workingRoot: string): string {
  const file = installKeyFile({ workingRoot });
  return file === undefined
    ? "Open the app on its own folder: its keys go in that folder's .flow-state/.env."
    : `This folder's keys go in ${file}, where the Settings screen saves them.`;
}

/** Why a command opened the folder it did, for its banner. */
export type FolderChoice = "named" | "here" | "default";

/** `~` and `~/…` as the home folder. */
function expandHome(path: string): string {
  return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/**
 * The folder a command opens (D1): the one named; else the current directory
 * when it holds `.flow-state/settings.json`, or the old layout (core's
 * `OLD_LAYOUT` or a path of `oldLayout`), so the command refuses it by name
 * instead of opening the default past it; else the app's own default folder.
 * The test is the settings file, not `.flow-state/`: fsdev and every app
 * create `.flow-state/data/` wherever they run. `formerDefaultFolder`, the default an app had under its
 * old name, is opened while it is an app folder and the new default isn't one.
 */
export function resolveFolder(o: { folder?: string; cwd: string; defaultFolder: string; formerDefaultFolder?: string; oldLayout?: readonly string[] }): { workingRoot: string; choice: FolderChoice } {
  if (o.folder !== undefined) return { workingRoot: resolve(o.cwd, expandHome(o.folder)), choice: "named" };
  if (existsSync(join(o.cwd, FLOW_STATE_DIR, SETTINGS_FILE)) || oldLayoutProblem(o.cwd, o.oldLayout) !== undefined) return { workingRoot: resolve(o.cwd), choice: "here" };
  const [folder, former] = [o.defaultFolder, o.formerDefaultFolder].map((path) => (path === undefined ? undefined : resolve(o.cwd, expandHome(path))));
  const isApp = (root: string) => existsSync(join(root, FLOW_STATE_DIR, SETTINGS_FILE));
  return { workingRoot: former !== undefined && !isApp(folder!) && isApp(former) ? former : folder!, choice: "default" };
}

/** The banner line naming the folder a command opened, and why that one. */
export function folderLine(workingRoot: string, choice: FolderChoice): string {
  const why = choice === "named" ? "named" : choice === "here" ? "this folder has .flow-state/settings.json" : "the app's own folder";
  return `Folder: ${workingRoot}  (${why})`;
}

/** An app folder, opened: what the app's `start` hook builds its server from. */
export interface OpenedFolder<S = unknown> {
  readonly workingRoot: string;
  readonly trust: FolderTrust;
  /** The keys read for start-up (see {@link openAppFolder}). */
  readonly keys: ReadKeysResult;
  /** The kit's settings: the user file, then the folder's over it. */
  readonly settings: S;
  /** `<workingRoot>/.flow-state/data/<app>/`: the app's data root. */
  readonly dataRoot: string;
  /** The process environment before any env file was read. */
  readonly launchEnv: Readonly<Record<string, string>>;
  /**
   * Whether only this machine's own user reaches the server, as `start` decided from its bind: a
   * loopback host, one user, no sign-in and no proxy. `false` where nobody said so. What reads the
   * whole server, such as the DevTool's debug reads, opens only then.
   */
  readonly local: boolean;
  /**
   * The model resolver to build the server with: core's `createModelResolver`
   * over `process.env`, the install's keys, for every principal the host serves.
   */
  models(options?: CreateModelResolverOptions): ModelResolver;
  /**
   * Build the UI slots' fills of `kits`, the kits the app installs, into
   * `<dataRoot>/ui-fills/`, and serve them: pass `kit` among the kits and
   * `adapter` among the adapters `createFlowState` takes. The hook names the
   * kits, since its settings choose them. `options` as `buildUiFills` takes
   * them: give `root` and `fill` as `createFlowState` is given them.
   */
  uiFills(
    kits: readonly KitInstance[],
    options?: BuildUiFillsOptions,
  ): Promise<{ readonly kit: KitInstance; readonly adapter: InboundTransportAdapter }>;
  /**
   * Put the new versions in `folder`, the `plugins/` of the app's own checkout, into the installed
   * copies that follow it (`updatePlugins`): an app that runs from one calls it once, before
   * `startPlugins`, and passes what it answers to `admin`.
   */
  updatePlugins(folder: string): Promise<PluginUpdates>;
  /**
   * The app kit's admin flows over this folder (the app's own kit settings,
   * its plugins', its keys, the last failed start and whether a change waits
   * for a restart; and, guarded, restart and the plugin changes), and their
   * keys, upload and export routes: pass `flows` among the flows and
   * `adapter` among the adapters `createFlowState` takes.
   * Only `operator` (a verified caller's `userId`; the app's settings name
   * it) reads or changes anything through them, and a guarded change needs the
   * start secret `start` made too. `live` names the settings the app applies as they are
   * saved, with no restart. Its `restart` action asks the restart
   * parent for a new server (exit 75).
   */
  admin(options: Pick<AppAdminOptions, "operator" | "keys" | "live" | "pluginUpdates">): AppAdmin;
}

/**
 * Set each key `read` found in `process.env` where it is unset, never over a launch name: the one
 * place start-up keys reach it. They are the launch environment's, `--dotenv`'s and the trusted
 * install's `.env`, the keys every principal's model calls use (`readKeys` reads no user scope).
 */
export function applyKeys(read: ReadKeysResult): void {
  const launched = launchEnv();
  for (const [name, value] of Object.entries(read.keys)) if (!(name in launched)) process.env[name] ??= value;
}

/**
 * Open `workingRoot` for `app`.
 *
 * Keys are per install, on any host: every key `readKeys` finds (the launch
 * environment, `dotenv`, the trusted install's `.flow-state/.env`) is set in
 * `process.env` where it is unset, once. No user file is read for them:
 * `~/.flow-state/` is the personal layer, and a key left in its `.env` is
 * named, not read.
 * A file skipped for want of trust, a name refused from one, or the ignored
 * `~/.flow-state/.env`, is named on stderr.
 *
 * With `former`, what the app's old name left in the folder is renamed first (`renameFormerFolder`).
 *
 * @throws AppHostError when the folder holds the old layout: core's `OLD_LAYOUT`, or a path of `oldLayout`.
 * @throws SettingsError when the settings don't validate.
 */
export async function openAppFolder<C extends z.ZodTypeAny>(o: {
  app: string;
  kit: SettingsKit<C>;
  workingRoot: string;
  principals: Principals;
  dotenv?: readonly string[];
  /** Paths, relative to the folder, of the app's own layout before `.flow-state/`: refused by name beside core's `OLD_LAYOUT`. */
  oldLayout?: readonly string[];
  /** The name the app had before. */
  former?: FormerName;
  /** Where the skip and refusal lines go. Default stderr. */
  write?: (line: string) => void;
  /** The start secret the restart parent made: the admin flow's guarded changes need it. Absent: they are refused. */
  startSecret?: string;
  /** Whether the host signs callers in with a password: without it, a settings save and a key write need the start secret too. Default `false`. */
  signsIn?: boolean;
  /** Whether the admin flow may stage a git address: `start` decides it from where it listens, whom it serves and its proxy setting. Default `false`. */
  gitSources?: boolean;
  /** {@link OpenedFolder.local}: `start` decides it from its own bind and sign-in. Default `false`. */
  local?: boolean;
  /** This is the start after a failed restart was put back, as the restart parent says: it updates no plugin. Default `false`. */
  recovering?: boolean;
}): Promise<OpenedFolder<z.output<C>>> {
  const write = o.write ?? ((line: string) => process.stderr.write(`${line}\n`));
  if (o.former !== undefined) renameLaunchVariables(o.app, o.former.name, write);
  const launched = launchEnv();
  const { workingRoot } = o;
  const oldLayout = oldLayoutProblem(workingRoot, o.oldLayout);
  if (oldLayout !== undefined) throw new AppHostError(oldLayout);
  if (o.former !== undefined) await renameFormerFolder({ workingRoot, app: o.app, former: o.former.name, configSchema: o.kit.configSchema, write });
  const trust = await resolveTrust(workingRoot, [o.kit]);
  // Start-up reads no principal's user scope on a multi-principal host (`principal: null`).
  const where = { ...startWhere(workingRoot, o.principals), trust };
  const keys = await readKeys(where, { dotenv: o.dotenv ?? [] });
  for (const file of keys.skipped) write(`skipped ${file}: ${workingRoot} is not a trusted folder. Trust it with init --trust.`);
  for (const { name, file } of keys.refused) write(`ignored ${name} in ${file}: a found env file can't set a proxy, a provider base URL, or what a child process loads or runs.`);
  for (const file of keys.ignored) write(`ignored ${file}: ${IGNORED_HOME_KEYS} ${keysGoIn(workingRoot)}`);
  applyKeys(keys);

  const settings = await kitSettings(o.kit).read(where);
  const dataRoot = dataDir(workingRoot, o.app);
  // Model keys are the install's on every host (epic FIX-3165, keys per install): one resolver over the
  // keys start-up applied, for every principal's calls, generators' and evaluators' alike.
  const models = (options: CreateModelResolverOptions = {}): ModelResolver => createModelResolver(options);
  const uiFills = async (kits: readonly KitInstance[], options?: BuildUiFillsOptions) =>
    serveUiFills(await buildUiFills(kits, join(dataRoot, "ui-fills"), options));
  const admin = (options: Pick<AppAdminOptions, "operator" | "keys" | "live" | "pluginUpdates">): AppAdmin =>
    appAdmin({
      ...options,
      app: o.app,
      kit: o.kit,
      dataRoot,
      workingRoot,
      principals: o.principals,
      dotenv: o.dotenv ?? [],
      restart: requestRestart,
      onApplied: reportSettingsApplied,
      ...(o.startSecret === undefined ? {} : { startSecret: o.startSecret }),
      signsIn: o.signsIn === true,
      gitSources: o.gitSources === true,
    });
  return { workingRoot, trust, keys, settings, dataRoot, launchEnv: launched, local: o.local === true, models, uiFills, updatePlugins: (folder) => updatePlugins({ workingRoot, trust }, folder, { principals: o.principals, recovering: o.recovering === true }), admin };
}
