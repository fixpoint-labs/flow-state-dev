// FIX-3180 (epic FIX-3165); extends FIX-3151 D7's `workstation-admin` flow into the app kit's.
/**
 * The app kit's admin flow: what an app's Settings screen reads and changes in
 * its folder. Its views read the app's own settings by scope, each plugin with
 * its `package.json` → `flowState.config` and saved value, whether a change waits for a
 * restart, the last failed start, and whether each key the app takes is set
 * and where from; its actions save the app's or a plugin's settings, forget
 * the last failed start, and ask for a restart. A save never grants trust. Keys are set
 * through a route of their own ({@link appAdmin}'s `adapter`), never an
 * action: an action's input is kept in the store, where request history would
 * hand a key back.
 *
 * Only the folder's operator reaches any of it: every view, action and the
 * keys route refuse any other principal, a verified one included, before
 * reading or writing anything. Writes to one scope's folder take turns,
 * around the settings and key writers' own file locks. A change applies when
 * the server restarts; the restart itself is the host's.
 */
// FIX-3151's conditions: (a) operator only, (b) the key-write limits, (c) restart and `changed` are
// the host's (FIX-3181), (d) writes serialized per folder.
import { join } from "node:path";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { existsSync, readFileSync, statSync } from "node:fs";
import { analyzeSettingsSchema, type SettingsField } from "@flow-state-dev/contracts/types/suspension";
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { PLUGIN_MAX_BYTES, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { keyEnding } from "@flow-state-dev/core/internal";
import { GATEWAY_ENV_VARS, PROVIDER_ENV_VARS } from "@flow-state-dev/core/models";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { PrincipalResolutionError } from "@flow-state-dev/engine";
import { createKeyedAsyncGate, guardSecretRoute, isDefaultBodyUserIdPrincipalResolver, type InboundTransportAdapter, type PrincipalResolver, type SecretRouteGuard } from "@flow-state-dev/engine/host";
import { extractTenantId, jsonSchemaIssues, type JsonSchemaIssue } from "@flow-state-dev/engine/internal";
import { z } from "zod";
import { installKeyFile, launchEnv, readKeys, writeKeys } from "../keys";
import { clearLastFailure, readLastFailure } from "../host/server/last-failure";
import { resolveScopes, scopeFolderOf, startWhere } from "../scopes";
import { kitSettings } from "../settings";
import { trustedOnlyValues } from "../trusted-only";
import type { PluginUpdates } from "../host/plugins/offered";
import { readEnables, resolveTrust } from "../trust";
import type { ReadFrom, SettingsPrincipal, SettingsScope } from "../where";
import { carriesStartSecret } from "./start-secret";
import { applyStage, exportPlugin, PluginChangeRefused, previewStage, removePlugin, setUpdates, stageDraft, stageGit, stageOffered, stageSlot, stageUpload, sweepStage, turnOff, turnOn } from "./plugin-changes";
import {
  APP_ADMIN_FLOW,
  APP_ADMIN_GUARDED_FLOW,
  APP_PLUGIN_APPLY,
  APP_PLUGIN_EXPORT_PATH,
  APP_PLUGIN_OFF,
  APP_PLUGIN_ON,
  APP_PLUGIN_PREVIEW,
  APP_PLUGIN_REMOVE,
  APP_PLUGIN_STAGE,
  APP_PLUGIN_UPDATES,
  APP_PLUGIN_UPLOAD_PATH,
  APP_ADMIN_DISCOVER_VIEW,
  appliedAnswer,
  discoverAnswer,
  previewAnswer,
  stagedAnswer,
  turnOnAnswer,
  APP_ADMIN_KEYS_PATH,
  APP_ADMIN_KEYS_VIEW,
  APP_ADMIN_CLEAR_FAILURE,
  APP_ADMIN_RESTART,
  APP_ADMIN_SAVE,
  APP_ADMIN_SETTINGS_VIEW,
  keysAnswer,
  listedKey,
  saveAnswer,
  settingsAnswer,
} from "./contract";
import { discoverPlugins, listPlugins, pluginKeys, pluginSettingsKey } from "./plugins";

/** What the admin flow needs from the host that serves it. */
export interface AppAdminOptions {
  /** The app's command, named in the fix a refused key gives (`<app> init --trust`). */
  readonly app?: string;
  /** The folder the app opened: its `.flow-state/` is the folder scope, the install whose `.env` holds the keys. */
  readonly workingRoot: string;
  /**
   * Who may read and change the folder. A `userId` alone on a single-principal
   * host; on a `"multi"` host the full principal, `{ userId, orgId, tenantId? }`,
   * every part compared with the verified caller's (an absent tenant matches
   * only an absent one).
   */
  readonly operator: string | (SettingsPrincipal & { orgId: string });
  /** The app's own kit, whose settings (`settings.json` → its key, default its name) the screen edits too. */
  readonly kit?: { readonly kitName: string; readonly configSchema: z.ZodTypeAny; readonly key?: string };
  /**
   * The app's own settings that apply as soon as they are saved through the guarded flow, whose start
   * secret a restart needs too. A save there that changes only `settings` asks for no restart: `apply` is
   * handed the merged settings as saved, whole, and takes these from them. Every other setting, a save
   * through the settings flow, and an edit to the file by hand still wait for one.
   */
  readonly live?: { readonly settings: readonly string[]; readonly apply: (saved: Record<string, unknown>) => void };
  /** The app's data folder, where a failed start is recorded: the settings view shows it. */
  readonly dataRoot?: string;
  /**
   * `"multi"` on a host serving many principals: the user scope settings read is the caller's own. Keys
   * are per install on every host, saved to the folder scope. Default `"single"`.
   */
  readonly principals?: "single" | "multi";
  /** Keys the app takes beyond every model provider's and gateway's, and those its enabled plugins name (`flowState.keys`). */
  readonly keys?: readonly string[];
  /** The operator's own env files (`--dotenv`), so the keys view can say a key comes from one. */
  readonly dotenv?: readonly string[];
  /** Ask the restart parent for a new server; absent when nothing would start one. */
  readonly restart?: () => void;
  /** Told each time `live` settings applied and nothing else in that settings file waits for a restart: the scope's folder and the file's text, which the server now runs on. A host with `live` and `restart` passes `reportSettingsApplied` here, or a restart that fails can take those settings back. */
  readonly onApplied?: (folder: string, text: string) => void;
  /**
   * The secret the restart parent made at this start (`start-secret.ts`): every guarded action and
   * route needs it, and so does a settings save and a key write unless {@link AppAdminOptions.signsIn}
   * or the host serves many principals. Absent, as under `fsdev dev`: every guarded one is refused,
   * and a settings save or a key write is left to the host's own resolver.
   */
  readonly startSecret?: string;
  /**
   * Whether the host signs callers in with a password. Without it every account on this computer
   * that reaches the port is the operator, so a save needs the start secret too. The host decides
   * it, never a request. Default `false`.
   */
  readonly signsIn?: boolean;
  /**
   * Whether a git address may be staged: the host decides it from where it listens, whom it serves
   * and its proxy setting (loopback, one principal, no trusted proxy), never from a request. Default `false`.
   */
  readonly gitSources?: boolean;
  /**
   * For an app that runs from its own checkout: what this start's `updatePlugins` did with that
   * checkout's `plugins/` folder, whose plugins the page then lists, installs and updates. Absent: none.
   */
  readonly pluginUpdates?: PluginUpdates;
}

/** The admin flows, the routes beside them, and their shared state. */
export interface AppAdmin {
  /**
   * The settings flow (`app-admin`) and the guarded flow (`app-admin-guarded`: restart and the
   * plugin changes), to pass among `createFlowState`'s `flows`.
   */
  readonly flows: readonly [ReturnType<typeof buildFlow>, ReturnType<typeof buildGuardedFlow>];
  /** The keys, upload and export routes, to pass among `createFlowState`'s `adapters`. */
  readonly adapter: InboundTransportAdapter;
}

/** The words every refusal of someone who isn't the operator says. */
const NOT_OPERATOR = "Only this folder's operator can read or change its settings.";

/** The labels the upload and export routes hand the guarded flow's resolver: no action answers to them. */
const UPLOAD_LABEL = "uploadPlugin";
const EXPORT_LABEL = "exportPlugin";
/** Which installed plugin an off or remove names. */
const pluginNamed = z.object({ scope: z.enum(["user", "folder"]), name: z.string().min(1) }).strict();

/** The guarded flow's actions and routes, by the label the resolver reads: each needs the start secret. */
const GUARDED: ReadonlySet<string> = new Set([
  APP_ADMIN_RESTART,
  APP_ADMIN_SAVE,
  APP_PLUGIN_STAGE,
  APP_PLUGIN_PREVIEW,
  APP_PLUGIN_APPLY,
  APP_PLUGIN_ON,
  APP_PLUGIN_OFF,
  APP_PLUGIN_REMOVE,
  APP_PLUGIN_UPDATES,
  UPLOAD_LABEL,
  EXPORT_LABEL,
]);

/**
 * Whether a request to the guarded flow needs the start secret: a guarded action or route, and any
 * other write. The engine's own routes (retry, continue, abort, a session change) hand the resolver
 * the route's kind, not an action, and a retry re-runs a plugin change with new input; only a plain
 * read is left to the host's resolver alone.
 */
function needsStartSecret(context: PrincipalResolutionContext): boolean {
  return GUARDED.has(context.envelope.action) || isWrite(context);
}

/** Whether a request to an admin flow is anything but a plain read. */
function isWrite(context: PrincipalResolutionContext): boolean {
  const method = context.request?.method ?? "POST";
  return method !== "GET" && method !== "HEAD";
}

/** The most a key's value may be, in bytes. */
const MAX_KEY_BYTES = 4096;

/**
 * Who a block's caller is, as the host signed them in: the request's identity, which carries the
 * run's verified user, org and tenant, so a flow read names that principal's user-scope settings.
 */
type Caller = { readonly request?: { readonly identity?: { readonly userId?: string; readonly orgId?: string; readonly tenantId?: string } } };

/** The keys an app takes: every model provider's and gateway's, then its own, each once. */
function allowedKeys(own: readonly string[] = []): string[] {
  return [...new Set([...Object.values(PROVIDER_ENV_VARS), ...Object.values(GATEWAY_ENV_VARS), ...own])];
}

/** A JSON Schema as a zod schema `kitSettings` validates with: the engine's check, every problem by its path. */
function jsonSchemaValidator(schema: Record<string, unknown>): z.ZodTypeAny {
  return z.unknown().superRefine((value, ctx) => {
    let issues: JsonSchemaIssue[];
    try {
      issues = jsonSchemaIssues(schema, value);
    } catch (error) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: errorText(error) });
      return;
    }
    // A parent's `properties`, `items` and `allOf` units repeat the leaf's problem.
    for (const issue of issues) {
      if (issue.keyword === "properties" || issue.keyword === "items" || issue.keyword === "allOf") continue;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue.message, path: [...issue.path] });
    }
  });
}

/** Whether `value` sets one of `fields` marked `trustedOnly`, a fieldset's own fields included. */
function setsMarked(fields: readonly SettingsField[] | null, value: unknown): boolean {
  if (fields === null || typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return fields.some((field) => record[field.key] !== undefined && (field.trustedOnly === true || setsMarked(field.fields ?? null, record[field.key])));
}

/** Whether `next` differs from `was` in no key but `keys`. */
function changesOnly(keys: readonly string[], was: unknown, next: Record<string, unknown>): boolean {
  const before = (typeof was === "object" && was !== null ? was : {}) as Record<string, unknown>;
  return Object.keys({ ...before, ...next }).every((key) => keys.includes(key) || isDeepStrictEqual(before[key], next[key]));
}

function buildFlow(options: AppAdminOptions, state: AdminState) {
  const view = <O extends z.ZodTypeAny>(name: string, description: string, outputSchema: O, read: (from: ReadFrom) => Promise<z.infer<O>>) =>
    defineView({
      scope: "user",
      block: handler({
        name: `app-admin-${name}`,
        description,
        inputSchema: z.object({}),
        outputSchema,
        execute: async (_input: unknown, ctx: Caller) => read(await state.readFrom(ctx)),
      }),
    });

  const { startSecret } = options;
  const writesNeedSecret = startSecret !== undefined && options.signsIn !== true && options.principals !== "multi";
  return defineFlow({
    kind: APP_ADMIN_FLOW,
    ...(writesNeedSecret ? { authentication: saveAuthentication(state, startSecret) } : {}),
    actions: {
      [APP_ADMIN_SAVE]: saveAction(options, state),
      [APP_ADMIN_CLEAR_FAILURE]: operatorAction(state, "clear-failure", "Forget the last failed start: it has been read.", z.object({}), z.object({ ok: z.literal(true) }), async () => {
        if (options.dataRoot !== undefined) clearLastFailure(options.dataRoot);
        return { ok: true as const };
      }),
    },
    views: {
      [APP_ADMIN_SETTINGS_VIEW]: view(
        "settings",
        "The app's own settings by scope, each plugin in this folder's scopes with its package.json flowState.config and saved value, whether a change waits for a restart, and the last failed start.",
        settingsAnswer,
        async (from) => {
          const kit = options.kit;
          let app: z.infer<typeof settingsAnswer>["app"] = null;
          if (kit !== undefined) {
            const settings = kitSettings(kit, kit.key === undefined ? {} : { key: kit.key });
            app = { key: kit.key ?? kit.kitName, user: (await settings.readScope(from, "user")) ?? null, folder: (await settings.readScope(from, "folder")) ?? null };
          }
          return {
            app,
            plugins: await listPlugins(from, options.pluginUpdates),
            changed: state.changed(),
            canRestart: options.restart !== undefined,
            lastFailure: options.dataRoot === undefined ? null : readLastFailure(options.dataRoot),
            folderSettingsFile: join(folderOf(from), SETTINGS_FILE),
            canStageGit: options.gitSources === true,
            canDiscover: options.pluginUpdates !== undefined,
            folderTrusted: from.trust.trusted,
          };
        },
      ),
      [APP_ADMIN_DISCOVER_VIEW]: view("discover", "The plugins the app's own checkout offers, each with its name, version, description, icon and whether it is installed.", discoverAnswer, async (from) => ({
        plugins: options.pluginUpdates === undefined ? [] : await discoverPlugins(from, options.pluginUpdates.folder),
      })),
      [APP_ADMIN_KEYS_VIEW]: view("keys", "Each key this app takes: whether it is set, where from and its last four characters, never the rest of its value; and the key file a key saved here goes to.", keysAnswer, async (from) => {
        const taken = await pluginKeys(from);
        const keys = await keyStates(from, [...new Set([...state.keys, ...taken.keys()])], options.dotenv ?? []);
        return { keys: keys.map((key) => (taken.has(key.name) ? { ...key, plugins: taken.get(key.name) } : key)), keyFile: installKeyFile(from) ?? null };
      }),
    },
  })({ id: APP_ADMIN_FLOW });
}

/** A block of the admin flows that runs `run` for the operator's read; anyone else is refused before it runs. */
function operatorAction<I extends z.ZodTypeAny, O extends z.ZodTypeAny>(state: AdminState, name: string, description: string, inputSchema: I, outputSchema: O, run: (input: z.infer<I>, from: ReadFrom) => Promise<z.infer<O>>) {
  return {
    block: handler({
      name: `app-admin-${name}`,
      description,
      inputSchema,
      outputSchema,
      execute: async (input: z.infer<I>, ctx: Caller) => run(input, await state.readFrom(ctx)),
    }),
  };
}

/**
 * The action that saves one settings key, on both admin flows. Only the guarded flow hands it `guarded`, the
 * app's `live` settings: a save that carried no start secret waits for a restart, which needs one.
 */
function saveAction(options: AppAdminOptions, state: AdminState, guarded?: AppAdminOptions["live"]) {
  return operatorAction(
    state,
    "save-settings",
    "Save one settings key in one scope: a plugin's, checked against its package.json flowState.config and saved in the scope it is installed in, or with no plugin the app's own.",
    z.object({ plugin: z.string().optional(), scope: z.enum(["user", "folder"]), value: z.record(z.string(), z.unknown()) }).strict(),
    saveAnswer,
    async ({ plugin, scope, value }, from) => {
      let target: { kit: { kitName: string; configSchema: z.ZodTypeAny }; key: string; trustedOnly: boolean };
      if (plugin === undefined) {
        const kit = options.kit;
        if (kit === undefined) throw new Error("This app's admin flow names no settings of its own: name a plugin.");
        target = { kit, key: kit.key ?? kit.kitName, trustedOnly: Object.keys(trustedOnlyValues(kit.configSchema, value)).length > 0 };
      } else {
        const listed = (await listPlugins(from)).find((entry) => entry.name === plugin && entry.scope === scope);
        if (listed === undefined) throw new Error(`No plugin "${plugin}" is installed in the ${scope} scope.`);
        if (listed.state !== "ready") throw new Error(listed.problem ?? `"${plugin}" is ${listed.state}.`);
        if (listed.config === null) throw new Error(`"${plugin}" has no settings.`);
        target = { kit: { kitName: plugin, configSchema: jsonSchemaValidator(listed.config) }, key: pluginSettingsKey(plugin), trustedOnly: setsMarked(analyzeSettingsSchema(listed.config), value) };
      }
      const settings = kitSettings(target.kit, { key: target.key });
      await state.inTurn(from, scope, async () => {
        const live = plugin === undefined ? guarded : undefined;
        const was = live === undefined ? undefined : await settings.readScope(from, scope);
        if (live === undefined || !changesOnly(live.settings, was, value)) {
          await settings.write(from, scope, value);
          state.saved = true;
          return;
        }
        await state.writeApplied(from, scope, target.key, async () => {
          await settings.write(from, scope, value);
          // The same save sent twice changes nothing: what the first left waiting for a restart still waits.
          if (!isDeepStrictEqual(was, value)) live.apply((await settings.read(from)) as Record<string, unknown>);
        });
      });
      // A folder's field that runs on this machine applies only once `init` confirms it there; no save grants that.
      return { ok: true as const, needsInit: scope === "folder" && target.trustedOnly };
    },
  );
}

/**
 * The guarded flow: restart and the plugin changes. Its resolver is {@link guardResolver}, so a
 * request reaches an action only with the start secret, on a host that signs callers in; each
 * action then checks the operator, as the settings flow's do.
 */
function buildGuardedFlow(options: AppAdminOptions, state: AdminState) {
  const action = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, run: (input: z.infer<I>, from: ReadFrom) => Promise<z.infer<O>>) =>
    operatorAction(state, name, description, inputSchema, outputSchema, run);
  /** Run a plugin change in its turn; once it has changed what the next start reads, a restart waits for it. */
  const change = async <T>(run: () => Promise<T>, made: (out: T) => boolean = () => true): Promise<T> => {
    const out = await state.pluginTurn(run);
    if (made(out)) state.saved = true;
    return out;
  };
  return defineFlow({
    kind: APP_ADMIN_GUARDED_FLOW,
    authentication: { resolvePrincipal: (context) => guardResolver(state, options.startSecret, context) },
    actions: {
      [APP_ADMIN_RESTART]: action("restart", "Start the server again, so saved changes and plugin changes apply.", z.object({}), z.object({ ok: z.literal(true) }), async () => {
        const restart = options.restart;
        if (restart === undefined) throw new Error("Nothing would start this server again. Restart it yourself.");
        // Answer first: the restart ends this request's connection.
        setTimeout(restart, 250);
        return { ok: true as const };
      }),
      [APP_ADMIN_SAVE]: saveAction(options, state, options.live),
      [APP_PLUGIN_STAGE]: action(
        "stage-plugin",
        "Stage a plugin into the folder's preview slot: from an https or ssh git address, only where the server is this machine's own, a draft Plugin Builder wrote, or a plugin the app's own checkout offers, by its name.",
        // One of `git`, `draft` or `offered`; `scope` goes with the last two. An object, not a union: an action's input is one object schema.
        z.object({ git: z.string().min(1).max(2048).optional(), draft: z.string().min(1).max(256).optional(), offered: z.string().min(1).max(256).optional(), scope: z.enum(["user", "folder"]).optional() }).strict(),
        stagedAnswer,
        async ({ git, draft, offered, scope }, from) => {
          const one = "Stage one plugin: a git address as { git }, a draft as { draft, scope? }, or one this app offers as { offered, scope? }.";
          if ([git, draft, offered].filter((given) => given !== undefined).length !== 1 || (git !== undefined && scope !== undefined)) throw new Error(one);
          if (offered !== undefined) {
            const folder = options.pluginUpdates?.folder;
            if (folder === undefined) throw new Error("This app doesn't run from a checkout with plugins of its own.");
            return { ok: true as const, source: await state.pluginTurn(() => stageOffered(from.workingRoot, folder, offered, scope ?? "folder")) };
          }
          if (draft !== undefined) return { ok: true as const, source: await state.pluginTurn(() => stageDraft(from.workingRoot, draft, scope ?? "folder")) };
          if (git === undefined) throw new Error(one);
          if (options.gitSources !== true) {
            throw new Error("A git address is staged only where the server is this machine's own: listening on loopback, serving one person, behind no trusted proxy. Upload the plugin's pack instead.");
          }
          return { ok: true as const, source: await state.pluginTurn(() => stageGit(from.workingRoot, git)) };
        },
      ),
      [APP_PLUGIN_PREVIEW]: action("preview-plugin", "Show the staged plugin: its files, its hash, its name, and the hash it replaces; or why it can't be applied.", z.object({}).strict(), previewAnswer, (_input, from) =>
        state.pluginTurn(() => previewStage(from, options.pluginUpdates)),
      ),
      [APP_PLUGIN_APPLY]: action(
        "apply-plugin",
        "Install and enable the staged plugin, only while it still hashes to the hash its preview showed. A restart applies it.",
        z.object({ hash: z.string().min(1), scope: z.enum(["user", "folder"]).default("folder"), dependencies: z.array(z.string().min(1)).default([]), scripts: z.array(z.string().min(1)).default([]) }).strict(),
        appliedAnswer,
        ({ hash, scope, dependencies, scripts }, from) => change(() => applyStage(from, options.principals ?? "single", hash, scope, dependencies, scripts, options.pluginUpdates)),
      ),
      [APP_PLUGIN_ON]: action(
        "turn-plugin-on",
        "Turn an installed plugin on: without a hash, show its tree; with one, enable it only while it still hashes to that.",
        z.object({ scope: z.enum(["user", "folder"]), name: z.string().min(1), hash: z.string().min(1).optional() }).strict(),
        turnOnAnswer,
        ({ scope, name, hash }, from) => change(() => turnOn(from, options.principals ?? "single", scope, name, hash, options.pluginUpdates), (shown) => shown.enabled),
      ),
      [APP_PLUGIN_OFF]: action("turn-plugin-off", "Turn an installed plugin off: its enable is dropped, its files kept.", pluginNamed, z.object({ ok: z.literal(true) }), async ({ scope, name }, from) => {
        await change(() => turnOff(from, options.principals ?? "single", scope, name));
        return { ok: true as const };
      }),
      [APP_PLUGIN_UPDATES]: action("set-plugin-updates", "Turn one installed plugin's automatic updates on or off, from the next start.", pluginNamed.extend({ on: z.boolean() }), z.object({ ok: z.literal(true) }), async ({ scope, name, on }, from) => {
        await state.pluginTurn(() => setUpdates(from, options.principals ?? "single", scope, name, on));
        return { ok: true as const };
      }),
      [APP_PLUGIN_REMOVE]: action("remove-plugin", "Remove an installed plugin, and the plugins its listing offers with it: each enable is dropped, then each folder deleted.", pluginNamed.extend({ alsoRemove: z.array(z.string().min(1)).default([]) }), z.object({ ok: z.literal(true) }), async ({ scope, name, alsoRemove }, from) => {
        try {
          await change(() => removePlugin(from, options.principals ?? "single", scope, name, alsoRemove));
        } catch (error) {
          // The enable goes first: once it is gone, the next start runs without the plugin, whatever the delete did.
          try {
            const folder = scopeFolderOf(from, scope);
            if (folder !== undefined && (await readEnables(folder))[name] === undefined) state.saved = true;
          } catch {
            // Keep the plugin-removal error as the one the caller sees.
          }
          throw error;
        }
        return { ok: true as const };
      }),
    },
  })({ id: APP_ADMIN_GUARDED_FLOW });
}

// b' (2026-12-14): keyed on the resolver the host runs, not on whether sign-in is on.
/** Why a host on the development-default resolver takes no guarded change. */
const DEFAULT_RESOLVER_REFUSED =
  "This server signs nobody in: it runs the framework's development-default resolver, which takes the caller's userId from the request, so it takes no restart or plugin change. Configure the host's resolvePrincipal.";

/**
 * The guarded flow's resolver. A host on the development-default resolver is refused outright:
 * that resolver trusts the body's `userId`, and wrapping it would lose the brand the engine
 * reads it by. Any other host's guarded action or route, and any write to this flow, needs the
 * start secret, compared in constant time, before the host's own resolver names the caller. A
 * plain read is the host resolver's alone.
 */
async function guardResolver(state: AdminState, secret: string | undefined, context: PrincipalResolutionContext) {
  const host = boundResolver(state);
  if (isDefaultBodyUserIdPrincipalResolver(host)) throw new PrincipalResolutionError(DEFAULT_RESOLVER_REFUSED, { status: 403 });
  if (needsStartSecret(context)) {
    if (secret === undefined) throw new PrincipalResolutionError("This server was started without a start secret, so it takes no restart or plugin change. Start it with its app's start command.", { status: 403 });
    requireStartSecret(secret, context);
  }
  return host(context);
}

/** The settings flow's views: read with POST, as every view is, and changing nothing. A view not named here needs the start secret. */
const SETTINGS_VIEWS: ReadonlySet<string> = new Set([APP_ADMIN_SETTINGS_VIEW, APP_ADMIN_KEYS_VIEW]);

// b′ (2026-12-14): a host on the development-default resolver keeps its settings saves as they are.
/**
 * The settings flow's authentication where the host signs nobody in: any write to the flow, a retry
 * included, and the keys route need the start secret before the host's own resolver names the
 * caller. A view or a plain read is the host resolver's alone. Read per request, so a host on the
 * development-default resolver, known only once the routes are bound, stays on that resolver.
 */
function saveAuthentication(state: AdminState, secret: string) {
  const resolvePrincipal: PrincipalResolver = (context) => {
    if (isWrite(context) && !SETTINGS_VIEWS.has(context.envelope.action)) requireStartSecret(secret, context);
    return boundResolver(state)(context);
  };
  return {
    get resolvePrincipal() {
      return isDefaultBodyUserIdPrincipalResolver(state.hostResolver) ? undefined : resolvePrincipal;
    },
  };
}

/** The host's own resolver. @throws PrincipalResolutionError (503) before the admin routes are bound. */
function boundResolver(state: AdminState): PrincipalResolver {
  if (state.hostResolver === undefined) throw new PrincipalResolutionError("This server's admin routes aren't bound, so it takes no change.", { status: 503 });
  return state.hostResolver;
}

/** Refuse a request that doesn't carry `secret`. @throws PrincipalResolutionError (401). */
function requireStartSecret(secret: string, context: PrincipalResolutionContext): void {
  if (carriesStartSecret(context.request?.headers, secret)) return;
  throw new PrincipalResolutionError("This change needs the start secret: open the app from the address its start command opened or printed.", { status: 401 });
}

/** Where each of `names` is set for this read, highest source first; never a value. */
async function keyStates(from: ReadFrom, names: readonly string[], dotenv: readonly string[]): Promise<z.infer<typeof listedKey>[]> {
  const launch = launchEnv();
  const { files } = await readKeys(from, { dotenv });
  // `files` is highest first: the `dotenv` files, then the install's and the walk-up's.
  const read = files.map((file) => ({ file, vars: parseEnv(readFileSync(file, "utf8")) as Record<string, string> }));
  return names.map((name) => {
    if (launch[name] !== undefined) return { name, from: "environment" as const, ending: keyEnding(launch[name]) };
    const holder = read.find((entry) => entry.vars[name] !== undefined);
    if (holder === undefined) return { name, from: null, ending: null };
    return { name, from: read.indexOf(holder) < dotenv.length ? ("dotenv" as const) : ("folder" as const), ending: keyEnding(holder.vars[name]) };
  });
}

/** The folder scope's directory, which every read has. @throws Error if a read had none. */
function folderOf(from: ReadFrom): string {
  const folder = scopeFolderOf(from, "folder");
  if (folder === undefined) throw new Error(`The read of ${from.workingRoot} has no folder scope.`);
  return folder;
}

/** What the flow and the keys route share. */
interface AdminState {
  /** The keys the app itself takes; its plugins' are read per request. */
  readonly keys: readonly string[];
  /** Set once a change saved here waits for a restart. */
  saved: boolean;
  /** Whether a save here, or a settings or key file start-up read, changed since start. */
  changed(): boolean;
  /** The read for a verified caller who is the operator. @throws Error for anyone else. */
  readFrom(caller: Caller): Promise<ReadFrom>;
  /** Run `write` once every earlier write to `scope`'s folder has finished. */
  inTurn<T>(from: ReadFrom, scope: SettingsScope, write: () => Promise<T>): Promise<T>;
  /**
   * Run `write`, which saves `key` in `scope`'s settings file and applies it here: the file as written then
   * waits for no restart, unless it already did, or something else in it changed meanwhile. When `write`
   * fails, what it saved waits for one.
   */
  writeApplied(from: ReadFrom, scope: SettingsScope, key: string, write: () => Promise<void>): Promise<void>;
  /** Run `change` once every earlier plugin change to this folder (a stage, an Apply, on, off, remove) has finished. */
  pluginTurn<T>(change: () => Promise<T>): Promise<T>;
  /** The host's own resolver, as the routes' bindings found it: the guarded flow's resolver reads it. */
  hostResolver?: PrincipalResolver;
}

/** The source stamped on the keys route's principal lookups. */
const KEYS_SOURCE = "app-admin-keys";
/** The source stamped on the upload and export routes' principal lookups. */
const PLUGINS_SOURCE = "app-admin-plugins";

/**
 * What the keys route takes: keys to set, or with `null` remove, in the install's `.env`, the folder
 * scope (`scope` may name it, and names nothing else). Keys are per install on every host: a `"user"`
 * scope is refused by name.
 */
function keysInput(names: readonly string[]) {
  const value = z.string().refine((v) => Buffer.byteLength(v, "utf8") <= MAX_KEY_BYTES, `A key's value is at most ${MAX_KEY_BYTES} bytes.`);
  const scope = z.enum(["folder"], { errorMap: () => ({ message: 'keys are per install: a key is saved to this folder\'s .flow-state/.env, scope "folder". The user scope takes no keys.' }) }).default("folder");
  return z.object({ scope, keys: z.record(z.enum(names as [string, ...string[]]), value.nullable()) }).strict();
}

/**
 * The app kit's admin flow over `options.workingRoot`, and the keys route
 * beside it. Mount both: the flow among `createFlowState`'s `flows`, the
 * adapter among its `adapters`.
 */
export function appAdmin(options: AppAdminOptions): AppAdmin {
  const multi = options.principals === "multi";
  const pin = typeof options.operator === "string" ? undefined : options.operator;
  if (multi && pin === undefined) {
    throw new Error("A host that serves more than one principal names its operator as `{ userId, orgId, tenantId? }`, not a userId any org or tenant may also hold.");
  }
  const operatorId = typeof options.operator === "string" ? options.operator : options.operator.userId;
  const writes = createKeyedAsyncGate();
  // The settings and key files as they were when this server started: a later change waits for a restart.
  const startedFrom = new Map<string, string>();
  // Every scope's settings file, and the install's key file: the only `.env` start-up reads (keys per install).
  const scopeFiles = (from: ReadFrom): string[] => {
    const keyFile = installKeyFile(from);
    return [...resolveScopes(from).map(({ path }) => join(path, SETTINGS_FILE)), ...(keyFile === undefined ? [] : [keyFile])];
  };
  const startRead: ReadFrom = { ...startWhere(options.workingRoot, options.principals), trust: { trusted: false } };
  for (const file of scopeFiles(startRead)) startedFrom.set(file, fingerprint(file));
  /** The operator's user, and on a pinned host its org: the part of the check that needs no tenant. */
  const isOperatorUser = (who: { userId?: string; orgId?: string } | undefined): boolean =>
    who?.userId !== undefined && who.userId === operatorId && (pin === undefined || who.orgId === pin.orgId);
  const fromPrincipal = async (who: { userId?: string; orgId?: string; tenantId?: string } | undefined): Promise<ReadFrom> => {
    // Every part of a pinned operator must match, an absent tenant only an absent one: a userId alone
    // can be another org's or tenant's. The stored principal is that same full identity.
    if (who === undefined || !isOperatorUser(who) || (pin !== undefined && who.tenantId !== pin.tenantId)) throw new Error(NOT_OPERATOR);
    const principal: SettingsPrincipal = { userId: operatorId, ...(who.orgId === undefined ? {} : { orgId: who.orgId }), ...(who.tenantId === undefined ? {} : { tenantId: who.tenantId }) };
    // Trust is read per request, from the host's own record (BP-031): a grant made since start counts.
    const trust = await resolveTrust(options.workingRoot, []);
    return { workingRoot: options.workingRoot, trust, ...(multi ? { principal, principals: "multi" as const } : {}) };
  };
  const state: AdminState = {
    keys: allowedKeys(options.keys),
    saved: false,
    // The files start-up read: on a multi-principal host, the folder's only (no principal's user scope).
    changed: () => state.saved || [...startedFrom].some(([file, was]) => fingerprint(file) !== was),
    readFrom: (caller) => fromPrincipal(caller.request?.identity),
    inTurn: (from, scope, write) => {
      const folder = scopeFolderOf(from, scope);
      if (folder === undefined) throw new Error(`This read has no ${scope} scope.`);
      return writes.runExclusive(folder, write);
    },
    writeApplied: async (from, scope, key, write) => {
      const folder = scopeFolderOf(from, scope)!; // `inTurn` refused a scope this read lacks.
      const file = join(folder, SETTINGS_FILE);
      const others = otherSettings(file, key); // Read before the fingerprint, so a change between the two counts as waiting.
      const waited = startedFrom.get(file) !== fingerprint(file);
      await write();
      const written = fingerprint(file);
      const text = readFileSync(file, "utf8");
      if (waited || !isDeepStrictEqual(otherSettings(file, key), others)) return;
      startedFrom.set(file, written);
      options.onApplied?.(folder, text);
    },
    pluginTurn: (change) => writes.runExclusive(stageSlot(options.workingRoot), change),
  };
  // Each start begins with nothing staged: a slot an earlier start left is never applied.
  sweepStage(options.workingRoot);
  /**
   * The operator's read for an adapter route, or the `Response` that refuses the caller. Refusals in
   * order: the guard (cross-site, signed out, not JSON; for a guarded route, the guarded flow's
   * resolver: the start secret and the host's resolver), the operator's user and org, a malformed
   * tenant, then the pinned tenant.
   */
  const routeCaller = async (host: Parameters<InboundTransportAdapter["createBindings"]>[0], req: Request, guard: SecretRouteGuard): Promise<ReadFrom | Response> => {
    const caller = await guardSecretRoute(host, req, guard);
    if (caller instanceof Response) return caller;
    if (!isOperatorUser(caller)) return Response.json({ error: "forbidden", message: NOT_OPERATOR }, { status: 403 });
    // The request's tenant, read as every flow route reads it (the resolver's principal carries none):
    // a pinned operator's tenant must match it too.
    let tenantId: string | undefined;
    try {
      tenantId = extractTenantId(req);
    } catch (error) {
      return Response.json({ error: "invalid-tenant", message: errorText(error) }, { status: 400 });
    }
    try {
      return await fromPrincipal({ userId: caller.userId, ...(caller.orgId === undefined ? {} : { orgId: caller.orgId }), ...(tenantId === undefined ? {} : { tenantId }) });
    } catch {
      return Response.json({ error: "forbidden", message: NOT_OPERATOR }, { status: 403 });
    }
  };
  /** A plugin route's refusal, as JSON with its status. */
  const refused = (error: unknown): Response =>
    error instanceof PluginChangeRefused
      ? Response.json({ error: "refused", message: error.message }, { status: error.status })
      : Response.json({ error: "refused", message: errorText(error) }, { status: 400 });
  const adapter: InboundTransportAdapter = {
    source: KEYS_SOURCE,
    createBindings: (host) => {
      // The guarded flow's resolver checks which resolver this host runs (b').
      state.hostResolver = host.resolvers?.principal;
      return {
        routes: [
          {
            method: "POST",
            path: APP_ADMIN_KEYS_PATH,
            handler: async (req) => {
              // `setKeys` is a label for the resolver to read: no action answers to it.
              let from = await routeCaller(host, req, {
                source: KEYS_SOURCE,
                envelope: { flowKind: APP_ADMIN_FLOW, action: "setKeys", input: {} },
                crossSite: "A key can't be set from another site.",
                jsonBody: 'Send the keys as `application/json`: `{ "keys": { "NAME": "<key>" } }`.',
              });
              if (from instanceof Response) return from;
              // Keys are the install's, so no principal aims a write: on a multi-principal host the read
              // carries none, and only the folder scope is there.
              if (multi) from = { ...from, principal: null };
              const file = installKeyFile(from);
              if (file !== undefined && !from.trust.trusted) {
                const fix = `${options.app === undefined ? "" : `${options.app} `}init --trust`;
                return Response.json({ error: "untrusted", message: `${options.workingRoot} is not a trusted folder, so a key can't be saved to ${file}. Trust it first: ${fix}.` }, { status: 400 });
              }
              // A plugin's keys are read per request: one enabled since start can have its key before the restart that loads it.
              const parsed = keysInput([...state.keys, ...(await pluginKeys(from)).keys()]).safeParse(await req.json().catch(() => undefined));
              if (!parsed.success) {
                return Response.json({ error: "invalid-keys", message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, { status: 400 });
              }
              const { scope, keys } = parsed.data;
              const writeTo = from;
              try {
                // One write for the whole batch: it lands whole or not at all.
                await state.inTurn(writeTo, scope, () => writeKeys(writeTo, keys, scope));
              } catch (error) {
                return Response.json({ error: "invalid-keys", message: errorText(error) }, { status: 400 });
              }
              state.saved = true;
              return Response.json({ ok: true });
            },
          },
          {
            method: "POST",
            path: APP_PLUGIN_UPLOAD_PATH,
            handler: async (req) => {
              const from = await routeCaller(host, req, {
                source: PLUGINS_SOURCE,
                envelope: { flowKind: APP_ADMIN_GUARDED_FLOW, action: UPLOAD_LABEL, input: {} },
                crossSite: "A plugin can't be sent from another site.",
              });
              if (from instanceof Response) return from;
              // Refused before a byte is read when the request says it is past the cap.
              const length = Number(req.headers.get("content-length") ?? "0");
              if (length > PLUGIN_MAX_BYTES) return refused(new PluginChangeRefused(`A plugin pack is at most ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; this one is larger.`, 413));
              const name = new URL(req.url).searchParams.get("name") ?? "";
              try {
                const source = await state.pluginTurn(() => stageUpload(from.workingRoot, req.body, name));
                return Response.json({ ok: true, source } satisfies z.infer<typeof stagedAnswer>);
              } catch (error) {
                return refused(error);
              }
            },
          },
          {
            method: "GET",
            path: APP_PLUGIN_EXPORT_PATH,
            handler: async (req) => {
              const from = await routeCaller(host, req, {
                source: PLUGINS_SOURCE,
                envelope: { flowKind: APP_ADMIN_GUARDED_FLOW, action: EXPORT_LABEL, input: {} },
                crossSite: "A plugin can't be exported to another site.",
              });
              if (from instanceof Response) return from;
              const params = new URL(req.url).searchParams;
              const scope = params.get("scope") ?? "folder";
              if (scope !== "folder" && scope !== "user") return refused(new PluginChangeRefused(`"${scope}" is no scope: it is user or folder.`, 400));
              try {
                const { fileName, bytes } = await state.pluginTurn(() => exportPlugin(from, options.principals ?? "single", scope, params.get("name") ?? ""));
                return new Response(new Blob([new Uint8Array(bytes)]), { headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${fileName}"`, "cache-control": "no-store" } });
              } catch (error) {
                return refused(error);
              }
            },
          },
        ],
      };
    },
  };
  return { flows: [buildFlow(options, state), buildGuardedFlow(options, state)], adapter };
}

/** What the settings file holds beside `key`; empty when there is no file. */
function otherSettings(file: string, key: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const { [key]: _saved, ...others } = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  return others;
}

/** A file's size and modified time, or `-` when it doesn't exist: enough to tell it changed. */
function fingerprint(file: string): string {
  if (!existsSync(file)) return "-";
  const stat = statSync(file);
  return `${stat.size}:${stat.mtimeMs}`;
}
