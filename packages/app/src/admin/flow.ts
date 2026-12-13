// FIX-3180 (epic FIX-3165); extends FIX-3151 D7's `teammates-admin` flow into the app kit's.
/**
 * The app kit's admin flow: what an app's Settings screen reads and changes in
 * its folder. Its views read the app's own settings by scope, each plugin with
 * its `plugin.json` → `config` and saved value, whether a change waits for a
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
import { parseEnv } from "node:util";
import { existsSync, readFileSync, statSync } from "node:fs";
import { analyzeSettingsSchema, type SettingsField } from "@flow-state-dev/contracts/types/suspension";
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { GATEWAY_ENV_VARS, PROVIDER_ENV_VARS } from "@flow-state-dev/core/models";
import { createKeyedAsyncGate, guardSecretRoute, type InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { extractTenantId, jsonSchemaIssues, type JsonSchemaIssue } from "@flow-state-dev/engine/internal";
import { z } from "zod";
import { envLine, installKeyFile, launchEnv, readKeys, writeKey } from "../keys";
import { clearLastFailure, readLastFailure } from "../host/server/last-failure";
import { resolveScopes, scopeFolderOf } from "../scopes";
import { kitSettings } from "../settings";
import { trustedOnlyValues } from "../trusted-only";
import { resolveTrust } from "../trust";
import type { ReadFrom, SettingsPrincipal, SettingsScope } from "../where";
import {
  APP_ADMIN_FLOW,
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
import { listPlugins, pluginSettingsKey } from "./plugins";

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
  /** The app's data folder, where a failed start is recorded: the settings view shows it. */
  readonly dataRoot?: string;
  /**
   * `"multi"` on a host serving many principals: the user scope settings read is the caller's own. Keys
   * are per install on every host, saved to the folder scope. Default `"single"`.
   */
  readonly principals?: "single" | "multi";
  /** Keys the app takes beyond every model provider's and gateway's. */
  readonly keys?: readonly string[];
  /** The operator's own env files (`--dotenv`), so the keys view can say a key comes from one. */
  readonly dotenv?: readonly string[];
  /** Ask the restart parent for a new server; absent when nothing would start one. */
  readonly restart?: () => void;
}

/** The admin flow, the keys route beside it, and their shared state. */
export interface AppAdmin {
  /** The flow, to pass among `createFlowState`'s `flows`. */
  readonly flow: ReturnType<typeof buildFlow>;
  /** The keys route, to pass among `createFlowState`'s `adapters`. */
  readonly adapter: InboundTransportAdapter;
}

/** The words every refusal of someone who isn't the operator says. */
const NOT_OPERATOR = "Only this folder's operator can read or change its settings.";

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
  const action = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, run: (input: z.infer<I>, from: ReadFrom) => Promise<z.infer<O>>) => ({
    block: handler({
      name: `app-admin-${name}`,
      description,
      inputSchema,
      outputSchema,
      execute: async (input: z.infer<I>, ctx: Caller) => run(input, await state.readFrom(ctx)),
    }),
  });

  return defineFlow({
    kind: APP_ADMIN_FLOW,
    actions: {
      [APP_ADMIN_SAVE]: action(
        "save-settings",
        "Save one settings key in one scope: a plugin's, checked against its plugin.json config and saved in the scope it is installed in, or with no plugin the app's own.",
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
          await state.inTurn(from, scope, () => settings.write(from, scope, value));
          state.saved = true;
          // A folder's field that runs on this machine applies only once `init` confirms it there; no save grants that.
          return { ok: true as const, needsInit: scope === "folder" && target.trustedOnly };
        },
      ),
      [APP_ADMIN_CLEAR_FAILURE]: action("clear-failure", "Forget the last failed start: it has been read.", z.object({}), z.object({ ok: z.literal(true) }), async () => {
        if (options.dataRoot !== undefined) clearLastFailure(options.dataRoot);
        return { ok: true as const };
      }),
      [APP_ADMIN_RESTART]: action("restart", "Start the server again, so saved changes apply.", z.object({}), z.object({ ok: z.literal(true) }), async () => {
        const restart = options.restart;
        if (restart === undefined) throw new Error("Nothing would start this server again. Restart it yourself.");
        // Answer first: the restart ends this request's connection.
        setTimeout(restart, 250);
        return { ok: true as const };
      }),
    },
    views: {
      [APP_ADMIN_SETTINGS_VIEW]: view(
        "settings",
        "The app's own settings by scope, each plugin in this folder's scopes with its plugin.json config and saved value, whether a change waits for a restart, and the last failed start.",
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
            plugins: await listPlugins(from),
            changed: state.changed(),
            canRestart: options.restart !== undefined,
            lastFailure: options.dataRoot === undefined ? null : readLastFailure(options.dataRoot),
            folderSettingsFile: join(folderOf(from), SETTINGS_FILE),
          };
        },
      ),
      [APP_ADMIN_KEYS_VIEW]: view("keys", "Each key this app takes: whether it is set and where from, never its value; and the key file a key saved here goes to.", keysAnswer, async (from) => ({
        keys: await keyStates(from, state.keys, options.dotenv ?? []),
        keyFile: installKeyFile(from) ?? null,
      })),
    },
  })({ id: APP_ADMIN_FLOW });
}

/** Where each of `names` is set for this read, highest source first; never a value. */
async function keyStates(from: ReadFrom, names: readonly string[], dotenv: readonly string[]): Promise<z.infer<typeof listedKey>[]> {
  const launch = launchEnv();
  const { files } = await readKeys(from, { dotenv });
  // `files` is highest first: the `dotenv` files, then the install's and the walk-up's.
  const read = files.map((file) => ({ file, vars: parseEnv(readFileSync(file, "utf8")) as Record<string, string> }));
  return names.map((name) => {
    if (launch[name] !== undefined) return { name, from: "environment" as const };
    const holder = read.find((entry) => entry.vars[name] !== undefined);
    if (holder === undefined) return { name, from: null };
    return { name, from: read.indexOf(holder) < dotenv.length ? ("dotenv" as const) : ("folder" as const) };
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
  readonly keys: readonly string[];
  /** Set once a change saved here waits for a restart. */
  saved: boolean;
  /** Whether a save here, or a settings or key file start-up read, changed since start. */
  changed(): boolean;
  /** The read for a verified caller who is the operator. @throws Error for anyone else. */
  readFrom(caller: Caller): Promise<ReadFrom>;
  /** Run `write` once every earlier write to `scope`'s folder has finished. */
  inTurn<T>(from: ReadFrom, scope: SettingsScope, write: () => Promise<T>): Promise<T>;
}

/** The source stamped on the keys route's principal lookups. */
const KEYS_SOURCE = "app-admin-keys";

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
  const startRead: ReadFrom = { workingRoot: options.workingRoot, trust: { trusted: false }, ...(multi ? { principal: null, principals: "multi" as const } : {}) };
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
  };
  const input = keysInput(state.keys);
  const adapter: InboundTransportAdapter = {
    source: KEYS_SOURCE,
    createBindings: (host) => ({
      routes: [
        {
          method: "POST",
          path: APP_ADMIN_KEYS_PATH,
          handler: async (req) => {
            // Refusals in order: the guard (cross-site, signed out, not JSON), the operator's user and
            // org, a malformed tenant, then the pinned tenant. `setKeys` is a label for the resolver to
            // read: no action answers to it.
            const caller = await guardSecretRoute(host, req, {
              source: KEYS_SOURCE,
              envelope: { flowKind: APP_ADMIN_FLOW, action: "setKeys", input: {} },
              crossSite: "A key can't be set from another site.",
              jsonBody: 'Send the keys as `application/json`: `{ "keys": { "NAME": "<key>" } }`.',
            });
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
            let from: ReadFrom;
            try {
              from = await fromPrincipal({ userId: caller.userId, ...(caller.orgId === undefined ? {} : { orgId: caller.orgId }), ...(tenantId === undefined ? {} : { tenantId }) });
            } catch {
              return Response.json({ error: "forbidden", message: NOT_OPERATOR }, { status: 403 });
            }
            // Keys are the install's, so no principal aims a write: on a multi-principal host the read
            // carries none, and only the folder scope is there.
            if (multi) from = { ...from, principal: null };
            const file = installKeyFile(from);
            if (file !== undefined && !from.trust.trusted) {
              const fix = `${options.app === undefined ? "" : `${options.app} `}init --trust`;
              return Response.json({ error: "untrusted", message: `${options.workingRoot} is not a trusted folder, so a key can't be saved to ${file}. Trust it first: ${fix}.` }, { status: 400 });
            }
            const parsed = input.safeParse(await req.json().catch(() => undefined));
            if (!parsed.success) {
              return Response.json({ error: "invalid-keys", message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, { status: 400 });
            }
            const { scope, keys } = parsed.data;
            try {
              // Every value is checked before any is written, so a batch lands whole or not at all.
              for (const [name, value] of Object.entries(keys)) if (value !== null) envLine(name, value);
              await state.inTurn(from, scope, async () => {
                for (const [name, value] of Object.entries(keys)) await writeKey(from, scope, name, value);
              });
            } catch (error) {
              return Response.json({ error: "invalid-keys", message: errorText(error) }, { status: 400 });
            }
            state.saved = true;
            return Response.json({ ok: true });
          },
        },
      ],
    }),
  };
  return { flow: buildFlow(options, state), adapter };
}

/** A file's size and modified time, or `-` when it doesn't exist: enough to tell it changed. */
function fingerprint(file: string): string {
  if (!existsSync(file)) return "-";
  const stat = statSync(file);
  return `${stat.size}:${stat.mtimeMs}`;
}
