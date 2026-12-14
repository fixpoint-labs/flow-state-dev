// FIX-3180 (epic FIX-3165).
/**
 * What the app kit's admin flow and the page agree on: the flow's name, its
 * views' and actions' names, the keys route's address, and the shapes the
 * views answer. A leaf that imports only zod (a host library), so the host
 * (`flow.ts`) and the page (`PluginSettingsPage`) read the same names.
 */
import { z } from "zod";

/** The app kit's admin flow: an app's settings and keys, read and changed by its operator only. */
export const APP_ADMIN_FLOW = "app-admin";
/**
 * The view a Settings screen reads: the app's own settings by scope, each
 * plugin in the read's scopes with its `plugin.json` → `config` and saved
 * value, whether a change waits for a restart, and the last failed start.
 */
export const APP_ADMIN_SETTINGS_VIEW = "settings";
/** The view saying, for each key the app takes, whether it is set and where from: never its value. */
export const APP_ADMIN_KEYS_VIEW = "keys";
/**
 * The action that saves one settings key in one scope: input `{ plugin?, scope, value }`, a
 * plugin's `plugins.<name>`, or with no `plugin` the app's own kit's key.
 */
export const APP_ADMIN_SAVE = "saveSettings";
/** The action that forgets the last failed start once it has been read. */
export const APP_ADMIN_CLEAR_FAILURE = "clearFailure";
/** The action that asks the restart parent for a new server. */
export const APP_ADMIN_RESTART = "restart";
/**
 * Where a key is set: a route of its own, so a key's value is never an
 * action's input, which the store keeps. `POST` `{ scope?, keys: { NAME: value | null } }`.
 * `scope` defaults to `"user"`; on a host that serves more than one principal model keys are the
 * app's, so it is `"folder"`, the only scope taken there.
 */
export const APP_ADMIN_KEYS_PATH = "/api/flows/app-admin-keys";

/**
 * Where a plugin is in the read, as the app's start answers it: `ready` (the
 * start's gate passes it; `config` is its `plugin.json` → `config`, `null`
 * with none), `untrusted` (a folder plugin on a folder the operator hasn't
 * trusted: nothing in it is read), `refused` (the gate refuses it: never
 * added, files changed since, or its `plugin.json` names another plugin or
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
  /** Why it isn't `ready`. */
  problem: z.string().nullable(),
  config: z.record(z.string(), z.unknown()).nullable(),
  /** Its scope's own saved value, unmerged; `null` when unset or not read. */
  value: z.unknown(),
});

/** One plugin as the plugins view lists it. */
export type ListedPlugin = Readonly<z.infer<typeof listedPlugin>>;

/** One settings file a failed restart put back: its setting names that differ (`null`: the whole file), never their values. */
const rolledBackFile = z.object({
  scope: z.enum(["user", "folder"]),
  file: z.string(),
  settings: z.array(z.string()).nullable(),
  /** When the file was copied, after the old child exited and before the new one existed: the text put back is the file as it was then. */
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
});

/** What a save answers: `needsInit` when it set a field that runs on this machine in the folder, which applies only once `init` confirms it there. */
export const saveAnswer = z.object({ ok: z.literal(true), needsInit: z.boolean() });

/** One key as the keys view lists it: set or not, and where from. Never its value. */
export const listedKey = z.object({
  name: z.string(),
  from: z.enum(["environment", "dotenv", "user", "folder"]).nullable(),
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
