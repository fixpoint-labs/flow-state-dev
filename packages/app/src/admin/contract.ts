// FIX-3180 (epic FIX-3165); the guarded flow, the plugin actions and routes and the start secret: FIX-3227.
/**
 * What the app kit's admin flows and the page agree on: the flows' names, their
 * views' and actions' names, the keys, upload and export routes' addresses, the
 * start secret's header and address parameter, and the shapes the views and
 * actions answer. A leaf that imports only zod (a host library), so the host
 * (`flow.ts`) and the page (`PluginSettingsPage`) read the same names.
 */
import { z } from "zod";

/**
 * The app kit's admin flow: an app's settings and keys, read and changed by its operator only.
 * Where the host signs nobody in (loopback, no password), each write also needs the secret made at
 * this start, sent as {@link APP_START_SECRET_HEADER}.
 */
export const APP_ADMIN_FLOW = "app-admin";
/**
 * The view a Settings screen reads: the app's own settings by scope, each
 * plugin in the read's scopes with its `package.json` → `flowState.config` and saved
 * value, whether a change waits for a restart, and the last failed start.
 */
export const APP_ADMIN_SETTINGS_VIEW = "settings";
/** The view saying, for each key the app takes, whether it is set and where from: never its value. */
export const APP_ADMIN_KEYS_VIEW = "keys";
/** The view listing the plugins the app's own checkout offers, each with whether it is installed. Answers {@link discoverAnswer}. */
export const APP_ADMIN_DISCOVER_VIEW = "discover";
/**
 * The action that saves one settings key in one scope: input `{ plugin?, scope, value }`, a
 * plugin's `plugins.<name>`, or with no `plugin` the app's own kit's key. Both admin flows have it:
 * saved through the guarded one, a change to only the app's live settings applies with no restart.
 */
export const APP_ADMIN_SAVE = "saveSettings";
/** The action that forgets the last failed start once it has been read. */
export const APP_ADMIN_CLEAR_FAILURE = "clearFailure";
/**
 * The app kit's guarded admin flow: restart, a save that applies at once, and every plugin change. Each of its actions, and
 * the upload and export routes, needs the operator *and* the secret made at this start, sent as
 * {@link APP_START_SECRET_HEADER}; a host on the development-default resolver, which trusts the
 * body's `userId`, refuses them all.
 */
export const APP_ADMIN_GUARDED_FLOW = "app-admin-guarded";
/** The guarded action that asks the restart parent for a new server. Input `{}`. */
export const APP_ADMIN_RESTART = "restart";
/**
 * The guarded action that stages a plugin into the folder's one preview slot. Input `{ git }`, an
 * `https` or `ssh` remote, replacing what was staged: only where the server is this machine's own
 * (loopback, one principal, no trusted proxy; the settings view's `canStageGit`). Or `{ draft,
 * scope? }`, a plugin Plugin Builder wrote under `data/.plugin-drafts/<draft>/`: its kit is built
 * in the slot, confined to the draft, and its code read for what it can reach; code the check
 * can't read is refused, and a draft never replaces a staged pack or git plugin. Or `{ offered,
 * scope? }`, a plugin of the app's own checkout, by its name on {@link APP_ADMIN_DISCOVER_VIEW}: the
 * server finds its folder. Answers {@link stagedAnswer}.
 */
export const APP_PLUGIN_STAGE = "stagePlugin";
/** The start of a draft's source, as its preview shows it and its enable records it: `plugin-builder:<name>`. */
export const PLUGIN_DRAFT_SOURCE_PREFIX = "plugin-builder:";
/** The guarded action that shows what is staged: its files, hash and name, or why it can't be applied. Input `{}`. Answers {@link previewAnswer}. */
export const APP_PLUGIN_PREVIEW = "previewPlugin";
/**
 * The guarded action that installs and enables what is staged, through `addPlugin`, only while it
 * still hashes to `hash`, the hash its preview showed, with every plugin the preview showed it
 * pulling in, each only while it hashes to its hash in `dependencies` (in the preview's order).
 * Input `{ hash, scope?, dependencies?, scripts? }` (`scope` default `"folder"`, the scope the preview
 * resolved for; `scripts`, the plugins whose script switch is on). Answers {@link appliedAnswer}.
 * A restart applies it.
 */
export const APP_PLUGIN_APPLY = "applyPlugin";
/**
 * The guarded action that turns an installed plugin on: input `{ scope, name, hash? }`. Without
 * `hash` it shows the tree as it is now and enables nothing; with it, it enables the plugin only
 * while its tree still hashes to `hash`. Answers {@link turnOnAnswer}.
 */
export const APP_PLUGIN_ON = "turnPluginOn";
/** The guarded action that turns one plugin's automatic updates on or off: input `{ scope, name, on }`. It holds from the next start. Answers `{ ok: true }`. */
export const APP_PLUGIN_UPDATES = "setPluginUpdates";
/** The guarded action that drops a plugin's enable, keeping its files: input `{ scope, name }`. Answers `{ ok: true }`. */
export const APP_PLUGIN_OFF = "turnPluginOff";
/**
 * The guarded action that drops a plugin's enable, then deletes its folder: input `{ scope, name,
 * alsoRemove? }`, `alsoRemove` naming plugins its listing offers with it (`removeOffers`), removed
 * the same way. Answers `{ ok: true }`.
 */
export const APP_PLUGIN_REMOVE = "removePlugin";
/**
 * Where a plugin pack is staged: a route of its own, since an action's input is kept in the
 * store. `POST` the archive's bytes (`content-type: application/octet-stream`), at most
 * `PLUGIN_MAX_BYTES`, with `?name=<file name>` naming the pack it came from. Answers
 * {@link stagedAnswer}; then preview it.
 */
export const APP_PLUGIN_UPLOAD_PATH = "/api/flows/app-admin-plugin-upload";
/**
 * Where an installed plugin is exported: `GET ?scope=<user|folder>&name=<plugin>` answers its
 * enabled tree as one `.fsd-plugin` pack (`content-disposition: attachment`), unbuilt, so the pack
 * added in another folder enables the same hash. A tree that no longer matches its enable is refused.
 */
export const APP_PLUGIN_EXPORT_PATH = "/api/flows/app-admin-plugin-export";
/** A plugin pack's file extension: `<name>-<version>.fsd-plugin`, one part, so an OS can open it with the app. */
export const PLUGIN_PACK_EXTENSION = ".fsd-plugin";
/** The request header that carries the start secret on every guarded action and route, and on a settings or key write where the host signs nobody in. */
export const APP_START_SECRET_HEADER = "x-fsd-start-secret";
/**
 * The address parameter `start` opens the page with: the page keeps its value for the session,
 * sends it as {@link APP_START_SECRET_HEADER}, and takes it off the address bar.
 */
export const APP_START_SECRET_PARAM = "fsd-start-secret";
/**
 * The page global a desktop app sets on the page it serves: the one receive-only bridge,
 * {@link DesktopBridge}. A plugin pack the person opens or drops on the app arrives through it as
 * its file name and bytes, never a path; the page sends them to {@link APP_PLUGIN_UPLOAD_PATH}.
 * Absent outside a desktop app.
 */
export const APP_DESKTOP_BRIDGE = "fsdDesktop";

/** What {@link APP_DESKTOP_BRIDGE} holds: packs only, received. `onPack` answers a function that stops listening. */
export interface DesktopBridge {
  onPack(listener: (name: string, bytes: Uint8Array) => void): () => void;
}

/**
 * Where a key is set: a route of its own, so a key's value is never an
 * action's input, which the store keeps. `POST` `{ scope?, keys: { NAME: value | null } }`.
 * `scope` defaults to `"user"`; on a host that serves more than one principal model keys are the
 * app's, so it is `"folder"`, the only scope taken there.
 */
export const APP_ADMIN_KEYS_PATH = "/api/flows/app-admin-keys";

/**
 * A key a plugin takes, as its `package.json` → `flowState.keys` names it: the variable it is saved
 * under, what a person calls it, and where the plugin says it sends it. What it says, not a limit the
 * app holds it to: a plugin's code runs with the operator's rights.
 */
const pluginKey = z.object({ name: z.string(), title: z.string().optional(), sentTo: z.string().optional() });

/**
 * What a plugin is for, as its `package.json` → `flowState.category` says it: each category's id and the
 * heading a page groups its plugins under, in the order a page lists them. `connectors` is for a plugin
 * that brings an outside service's own tools (its MCP server) into the app.
 */
export const PLUGIN_CATEGORIES = Object.freeze({
  connectors: "Connectors",
  productivity: "Productivity",
  creative: "Creative",
  development: "Development",
  diagnostics: "Diagnostics",
});

/** A plugin category's id. */
export type PluginCategory = keyof typeof PLUGIN_CATEGORIES;

/** The categories' ids, for a schema. */
export const pluginCategory = z.enum(Object.keys(PLUGIN_CATEGORIES) as [PluginCategory, ...PluginCategory[]]);

/** A key a plugin takes. */
export type PluginKey = Readonly<z.infer<typeof pluginKey>>;

/** Where a plugin says it sends a key, as every screen and `add` say it: the plugin's word. */
export function keySentTo(sentTo: string | undefined): string {
  return sentTo === undefined ? "It doesn't say where it sends it." : `It says it sends it to ${new URL(sentTo).host}.`;
}

/** What a plugin asks for, before the yes: the variable first, so its own title can't pass for another service's key. */
export function keyRequestLine({ name, title, sentTo }: PluginKey): string {
  return `asks for a key: ${name}${title === undefined ? "" : ` ("${title}")`}. ${keySentTo(sentTo)}`;
}

/** How an installed plugin stands against the one of its name the app's own checkout offers. */
const pluginStanding = z.object({
  /** It was installed from that folder, so its new versions go in when the app starts. */
  follows: z.boolean(),
  /** Whether its automatic updates are on: only one that `follows` gets any. */
  autoUpdate: z.boolean(),
  /** Plugin Builder or a person changed its files since it was installed. */
  changed: z.boolean(),
  /** The version it had before this start updated it. Absent: this start didn't. */
  updatedFrom: z.string().optional(),
  /** Why this start couldn't put its update in. Absent: it didn't try, or did. */
  failure: z.string().optional(),
  /**
   * The folder's version, when it has one to offer, and why it isn't in: `next-start` (it goes in
   * then), `asks` (it asks for what `asks` lists, so it waits for a yes), `changed` (it would replace
   * the changes), `paused` (automatic updates are off), `off` (the plugin is), `undone` (the restart
   * that put it in failed, so the plugin came back off), `file` (the copy came from a file or a git
   * address) or `checkout` (from another checkout).
   */
  update: z
    .object({
      version: z.string(),
      /** It is a lower version than the installed copy's, which only a copy from elsewhere is offered. */
      older: z.boolean(),
      why: z.enum(["next-start", "asks", "changed", "paused", "off", "undone", "file", "checkout"]),
      asks: z.array(z.string()).optional(),
      /** Why that version can't be installed here. */
      problem: z.string().optional(),
    })
    .optional(),
});

/** How an installed plugin stands against the one of its name the app's own checkout offers. */
export type PluginStanding = z.infer<typeof pluginStanding>;

/** One plugin the app's own checkout offers. */
const discoveredPlugin = z.object({
  name: z.string(),
  version: z.string().optional(),
  description: z.string().optional(),
  category: pluginCategory.optional(),
  /** Its icon, as a `data:` address to draw in an `<img>`. Absent: it has none. */
  icon: z.string().optional(),
  installed: z.boolean(),
  /** Why it can't be installed here. */
  problem: z.string().optional(),
});

/** One plugin the app's own checkout offers. */
export type DiscoveredPlugin = Readonly<z.infer<typeof discoveredPlugin>>;

/** The discover view's answer: none on an app with no such folder. */
export const discoverAnswer = z.object({ plugins: z.array(discoveredPlugin) });

/**
 * Where a plugin is in the read, as the app's start answers it: `ready` (the
 * start's gate passes it; `config` is its `package.json` → `flowState.config`, `null`
 * with none), `untrusted` (a folder plugin on a folder the operator hasn't
 * trusted: nothing in it is read), `refused` (the gate refuses it: never
 * added, files changed since, or its `package.json` names another plugin or
 * another FSD; `problem` is the start's reason) or `unreadable` (it is
 * enabled and its files don't read, so the start fails on it, or the gate
 * passes it and its `config` is not a JSON Schema object; `problem` says which).
 */
const listedPlugin = z.object({
  name: z.string(),
  scope: z.enum(["user", "folder"]),
  /** Its settings' key in `settings.json`: `plugins.<name>`. */
  key: z.string(),
  state: z.enum(["ready", "untrusted", "refused", "unreadable"]),
  /** Its icon, as a `data:` address to draw in an `<img>`. Absent: it has none, or isn't `ready`. */
  icon: z.string().optional(),
  /** Why it isn't `ready`. */
  problem: z.string().nullable(),
  config: z.record(z.string(), z.unknown()).nullable(),
  /** Its scope's own saved value, unmerged; `null` when unset or not read. */
  value: z.unknown(),
  /** The enabled plugins that stop loading when it is turned off or removed (they need it). Absent: none. */
  stopsLoading: z.array(z.string()).optional(),
  /** The plugins `add` pulled in only for it, which nothing else installed needs: offered with its remove. Absent: none. */
  removeOffers: z.array(z.string()).optional(),
  /**
   * Linked in developer mode: it loads from its author's source folder on this machine, held to
   * that folder's hash. Turning it off unlinks it; it is never removed or exported from here. Absent: installed.
   */
  developer: z.literal(true).optional(),
  /** A start turned it off, because the app couldn't start with it (`problem` says why), and it wasn't turned on since. Absent: no. */
  broken: z.literal(true).optional(),
  /** Its `package.json` version. Absent: it is `untrusted`, or its manifest doesn't read. */
  version: z.string().optional(),
  /** Its category. Absent: it names none, is `untrusted`, or its manifest doesn't read. */
  category: pluginCategory.optional(),
  /** Its `package.json` description, once `ready`. Absent: none. */
  description: z.string().optional(),
  /** The keys it takes, once `ready`: each is set through the keys route, as the app's own are. Absent: none. */
  keys: z.array(pluginKey).optional(),
  /** The plugins it needs (its plugin peer dependencies), by name. Absent: none, or its manifest doesn't read. */
  needs: z.array(z.string()).optional(),
  /** Its enable: the tree hash it is held to, and where it came from when that was recorded. Absent: it is off. */
  enabled: z.object({ hash: z.string(), source: z.string().optional() }).optional(),
  /** Against the plugin of its name the app's own checkout offers. Absent: there is none, or it is linked in developer mode. */
  standing: pluginStanding.optional(),
  /** Where its files came from, kept while it is off too. Absent: not recorded. */
  source: z.string().optional(),
});

/** One plugin as the plugins view lists it. */
export type ListedPlugin = Readonly<z.infer<typeof listedPlugin>>;

/** One settings file a failed restart put back: its setting names that differ (`null`: the whole file), never their values. */
const rolledBackFile = z.object({
  scope: z.enum(["user", "folder"]),
  file: z.string(),
  settings: z.array(z.string()).nullable(),
  /**
   * When the text put back was copied: as the failed restart began, or, when settings were all
   * that had changed, at the last start that worked or the last save that applied with no restart since.
   */
  savedAt: z.string(),
  /** Where the text that failed is kept; `null` when the file had become a link, whose target isn't copied. */
  failedCopy: z.string().nullable(),
});

/** One settings file a failed restart put back. */
export type RolledBackFile = z.infer<typeof rolledBackFile>;

/**
 * A plugin whose enable a failed restart didn't put back: `off`, enabled since the last good
 * start (the one that failed, say); `replaced`, its files changed since, so it comes back off;
 * `removed`, its files are gone, so it is removed, not restored.
 */
const pluginPutBack = z.object({
  scope: z.enum(["user", "folder"]),
  name: z.string(),
  outcome: z.enum(["off", "replaced", "removed"]),
});

/** A plugin whose enable a failed restart didn't put back. */
export type PluginPutBack = z.infer<typeof pluginPutBack>;

/** The last failed start: what failed and when; what a failed restart put back; and the start after that, when it failed too. */
export const lastFailure = z.object({
  message: z.string(),
  at: z.string(),
  rolledBack: z.array(rolledBackFile).optional(),
  /** The plugins a failed restart left off, each with why. */
  plugins: z.array(pluginPutBack).optional(),
  retry: z.object({ message: z.string(), at: z.string() }).optional(),
});

/** The last failed start, as the settings view answers it. */
export type LastFailureAnswer = z.infer<typeof lastFailure>;

/** The settings view's answer. */
export const settingsAnswer = z.object({
  /** The app's own kit settings: its key, and each scope's own saved value; `null` when the host named no kit. */
  app: z.object({ key: z.string(), user: z.unknown(), folder: z.unknown() }).nullable(),
  plugins: z.array(listedPlugin),
  /** Whether a settings or key file changed since this server started: a restart applies it. */
  changed: z.boolean(),
  canRestart: z.boolean(),
  /** The last start that failed, until cleared: with the settings files a failed restart put back, never their values. */
  lastFailure: lastFailure.nullable(),
  /** Where the folder's settings are saved: its `settings.json`, as a path a page shows as given. */
  folderSettingsFile: z.string(),
  /** Whether a git address may be staged here: the server is this machine's own (loopback, one principal, no trusted proxy). */
  canStageGit: z.boolean(),
  /** Whether the app runs from a checkout with plugins of its own, so a page offers {@link APP_ADMIN_DISCOVER_VIEW}. */
  canDiscover: z.boolean(),
  /** Whether the folder is trusted, read per request: only then does a plugin install into its scope, so a page offers one. */
  folderTrusted: z.boolean(),
});

/** What a save answers: `needsInit` when it set a field that runs on this machine in the folder, which applies only once `init` confirms it there. */
export const saveAnswer = z.object({ ok: z.literal(true), needsInit: z.boolean() });

/** One key as the keys view lists it: set or not, where from, and its last four characters. Never the rest of its value. */
export const listedKey = z.object({
  name: z.string(),
  from: z.enum(["environment", "dotenv", "folder"]).nullable(),
  /** The key's last four characters, as a usage record names it; `null` when it isn't set, or is too short to quote. */
  ending: z.string().nullable(),
  /** The plugins that take it, each with what it calls the key and where it says it sends it. Absent: only the app does. */
  plugins: z.array(pluginKey.omit({ name: true }).extend({ plugin: z.string() })).optional(),
});

/** The keys view's answer. */
export const keysAnswer = z.object({
  keys: z.array(listedKey),
  /** The key file a key saved here goes to, as a path a page shows as given; `null` when the read has none. */
  keyFile: z.string().nullable(),
});

/** What a save answers. */
export type SaveAnswer = z.infer<typeof saveAnswer>;
/** One key as the keys view lists it. */
export type ListedKey = z.infer<typeof listedKey>;
/** The keys view's answer. */
export type KeysAnswer = z.infer<typeof keysAnswer>;

/** One thing a plugin's code reaches outside the app, and where its code says so. */
const reachFinding = z.object({
  /** What it reaches, in a person's words: `calls fetch on api.example.com`, `reads OPENAI_API_KEY (a key or token)`. */
  what: z.string(),
  /** The plugin's file, as its tree lists it. */
  file: z.string(),
  line: z.number().int(),
});

/**
 * What a staged draft's code can reach outside the app, read from its code without running it:
 * the network (Node's network modules, `fetch`, sockets and every host the code names), the
 * machine (programs, workers, files, the process, native add-ons), the environment variables it
 * reads, and the host libraries it uses. Empty lists: it reaches nothing outside the app.
 */
export const pluginReach = z.object({
  network: z.array(reachFinding),
  machine: z.array(reachFinding),
  env: z.array(reachFinding),
  libraries: z.array(reachFinding),
});

/** One reach finding. */
export type ReachFinding = z.infer<typeof reachFinding>;
/** What a staged draft's code can reach. */
export type PluginReach = z.infer<typeof pluginReach>;

/**
 * One file of a staged draft against the installed plugin of its name: its unified diff, cut at
 * the workspace's patch cap. A bundle the host built is folded: `builtHere`, and no lines.
 */
const draftChange = z.object({
  path: z.string(),
  status: z.enum(["added", "modified", "removed"]),
  patch: z.string(),
  /** The patch was longer than the cap and was cut. */
  cut: z.boolean(),
  /** The host built this file from the draft (the kit's bundle): folded, its lines not shown. */
  builtHere: z.boolean(),
});

/** One file of a staged draft against the installed plugin. */
export type DraftChange = z.infer<typeof draftChange>;

/** What staging answers: the slot holds a tree now, from `source`; preview it next. */
export const stagedAnswer = z.object({ ok: z.literal(true), source: z.string() });

/** One library a plugin's lockfile installs after Apply, marked when it carries an install script. */
const pluginLibrary = z.object({ name: z.string(), version: z.string(), installScript: z.boolean() });

/** One plugin a staged plugin pulls in, as its preview shows it. */
const dependencyShown = z.object({
  name: z.string(),
  version: z.string(),
  files: z.array(z.string()),
  hash: z.string(),
  /** Where its tree comes from (`npm:<name>@<version>`, or its Git address and ref); absent for an installed copy turned on. */
  source: z.string().optional(),
  /** The enabled hash of the copy it replaces. */
  replaces: z.string().optional(),
  /** Whether it is a copy already installed that Apply only turns on. */
  turnsOn: z.boolean(),
  /** The plugins in this change that need it. */
  pulledInBy: z.array(z.string()),
  /** The keys it takes. Absent: none. */
  keys: z.array(pluginKey).optional(),
  /** The libraries its lockfile installs after Apply. Absent: none. */
  libraries: z.array(pluginLibrary).optional(),
  /** Whether its script switch was turned on for this same tree before (its enable stored it). Absent: no. */
  scriptsAllowed: z.literal(true).optional(),
});

/**
 * What a preview answers: the staged tree, as `add` shows it before it enables anything (its
 * files, its hash, its name and version, where it lands in each scope, the hash it replaces
 * there, and where it came from); or, with `ok: false`, why it can't be applied (nothing staged,
 * a link in it, past the limits, `package.json` doesn't read or names another FSD, a kit without
 * its bundle).
 */
export const previewAnswer = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    name: z.string(),
    version: z.string(),
    /** Its icon, as a `data:` address to draw in an `<img>`. Absent: it has none. */
    icon: z.string().optional(),
    /** The keys it takes. Absent: none. */
    keys: z.array(pluginKey).optional(),
    files: z.array(z.string()),
    /** The working-root files its `package.json` → `flowState.workingRoot` names, hashed with its tree, by path from the folder. */
    workingRootFiles: z.array(z.string()),
    hash: z.string(),
    source: z.string(),
    /** The hash enabled now under this name, by scope; absent where none is. */
    replaces: z.object({ user: z.string().optional(), folder: z.string().optional() }),
    /**
     * Each plugin it pulls in that the scope it lands in (a draft's own, else the folder) lacks or
     * has off, as `add` shows it: installed or turned on with it, by one Apply. Absent: none.
     */
    dependencies: z.array(dependencyShown).optional(),
    /** Each folder dependency that isn't installed and on there: the plugin won't load until it is. Absent: none. */
    waiting: z.array(z.object({ name: z.string(), from: z.string(), by: z.string() })).optional(),
    /** The libraries its lockfile installs after Apply, each marked when it carries an install script. Absent: none. */
    libraries: z.array(pluginLibrary).optional(),
    /** Whether its script switch was turned on for this same tree before (its enable stored it). Absent: no. */
    scriptsAllowed: z.literal(true).optional(),
    /**
     * Whether safe mode is on: install scripts run at Apply only for a plugin whose switch Apply
     * names. Off: they run for every plugin, and the preview still marks them.
     */
    safeMode: z.boolean(),
    /**
     * For a draft Plugin Builder wrote, and only then: the draft's name, the scope it lands in, the
     * installed plugin's hash it is diffed against (`null`: none installed there, so every file is
     * new), each changed file's lines, and what its code can reach. Uploads and git show files and a hash.
     */
    draft: z
      .object({
        name: z.string(),
        scope: z.enum(["user", "folder"]),
        base: z.string().nullable(),
        changes: z.array(draftChange),
        reach: pluginReach,
      })
      .optional(),
    /** For a plugin of the app's own checkout: the scope it lands in, and whether it replaces a copy someone changed. */
    offered: z.object({ scope: z.enum(["user", "folder"]), replacesChanges: z.boolean() }).optional(),
  }),
  z.object({ ok: z.literal(false), reason: z.string() }),
]);

/** What Apply answers: the plugin installed and enabled at `hash`, applied by the next restart. */
export const appliedAnswer = z.object({ ok: z.literal(true), name: z.string(), hash: z.string(), scope: z.enum(["user", "folder"]) });

/** What turning a plugin on answers: the tree shown (`enabled: false`), or enabled at `hash`. */
export const turnOnAnswer = z.object({ enabled: z.boolean(), name: z.string(), icon: z.string().optional(), keys: z.array(pluginKey).optional(), files: z.array(z.string()), workingRootFiles: z.array(z.string()), hash: z.string() });

/** One library a plugin's lockfile installs, as a preview shows it. */
export type PluginLibraryAnswer = z.infer<typeof pluginLibrary>;
/** One plugin a staged plugin pulls in, as its preview shows it. */
export type DependencyShownAnswer = z.infer<typeof dependencyShown>;
/** What staging answers. */
export type StagedAnswer = z.infer<typeof stagedAnswer>;
/** What a preview answers. */
export type PreviewAnswer = z.infer<typeof previewAnswer>;
/** What Apply answers. */
export type AppliedAnswer = z.infer<typeof appliedAnswer>;
/** What turning a plugin on answers. */
export type TurnOnAnswer = z.infer<typeof turnOnAnswer>;
