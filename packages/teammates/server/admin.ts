/**
 * The `teammates-admin` flow: what the Settings and Kits screens read and change, served only when
 * Teammates runs from an app folder. Two views (`settings`, `kits`) the page reads with no session,
 * and the actions that change the folder, which run in a session the page keeps for them. Every
 * change is to the folder's files (`admin-ops.ts`) and takes effect on a restart, which `restart`
 * asks the supervisor for. The flow is installed as a kit beside the folder's own.
 *
 * Keys are set through their own route ({@link adminKeysAdapter}), not an action: an action's input
 * is kept in the store, on its request record and its block's trace, where request history hands it
 * back, so a key's value never goes through one.
 *
 * The flow trusts its caller as the app's one operator, as the rest of the server does: on a
 * loopback bind that is whoever runs the machine, and a network bind sits behind a sign-in.
 */
import { defineKit, defineFlow, defineView, handler, type KitInstance } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import { guardSecretRoute, type InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { z } from "zod";
import { ADMIN_FLOW, ADMIN_KEYS_PATH } from "./admin-ref.ts";
import { adminKits, adminSettings, clearLastFailure, folderFingerprint, installStagedKit, KEYS, saveSettings, setKeys, setKitEnabled, stageKitFile } from "./admin-ops.ts";
import { resolveSettings, settingsSchema, SettingsError } from "./settings.ts";
import { kitManifestSchema, kitNameSchema } from "./kits/manifest.ts";
import type { KitScreensEntry } from "./kits/screens.ts";
import { createKit, kitContentsSchema, removeKit } from "./kits/share.ts";

/** What the flow needs from the server that serves it. */
export interface AdminOptions {
  readonly appDir: string;
  readonly env: NodeJS.ProcessEnv;
  /** The keys the environment held before `.env.local` was read: those the file can't change. */
  readonly keysFromEnvironment: ReadonlySet<string>;
  /** The folder's fingerprint when the server was built from it. */
  readonly startedFrom: string;
  /** Ask the supervisor to start the server again; absent when nothing would. */
  readonly restart?: () => void;
  /** The port the command pins, which a restart keeps; unset, the next start listens on the folder's `port` setting. */
  readonly port?: number;
  /** Each kit's screens: their bundle's address, or why they didn't build. */
  readonly screens: () => Readonly<Record<string, KitScreensEntry>>;
}

const empty = z.object({});
const ok = z.object({ ok: z.literal(true) });
// A kit's name, before any path is built from it: `..`, a separator or an absolute path is refused here.
const kitName = z.object({ name: kitNameSchema });

const kitInfoSchema = z.object({ manifest: kitManifestSchema, sha256: z.string(), files: z.array(z.string()).readonly(), contents: kitContentsSchema, replaces: z.object({ version: z.string(), author: z.string().optional() }).nullable() });

/** What the keys route takes: keys to set, or with `null` to remove. Only the keys the Settings screen lists. */
const keysInput = z.object({ keys: z.record(z.enum(KEYS.map((k) => k.name) as [string, ...string[]]), z.string().max(4096).nullable()) }).strict();

/** The `settings` view: what the Settings screen reads. */
function adminSettingsViewOf(options: AdminOptions) {
  const { appDir, env } = options;
  return defineView({
    scope: "user",
    block: handler({
      name: "teammates-admin-settings",
      description: "The app folder's settings, which a variable pins, which keys are set and where, the last failed start, and whether a change waits for a restart.",
      inputSchema: empty,
      outputSchema: z.object({
        appDir: z.string(),
        file: z.record(z.string(), z.unknown()),
        resolved: z.object({ name: z.string(), model: z.string(), models: z.array(z.string()), harness: z.string(), workdir: z.string().optional(), setup: z.string().optional(), checks: z.array(z.string()), runTimeoutMs: z.number().optional(), port: z.number() }).nullable(),
        pinned: z.array(z.object({ setting: z.string(), variable: z.string() })),
        harnesses: z.array(z.string()),
        keys: z.array(z.object({ name: z.string(), label: z.string(), from: z.enum(["file", "environment"]).nullable() })),
        lastFailure: z.object({ message: z.string(), at: z.string(), disabledKits: z.array(z.string()) }).nullable(),
        problem: z.string().nullable(),
        changed: z.boolean(),
        canRestart: z.boolean(),
      }),
      execute: async () => ({
        ...adminSettings(appDir, env, options.keysFromEnvironment),
        changed: folderFingerprint(appDir) !== options.startedFrom,
        canRestart: options.restart !== undefined,
      }),
    }),
  });
}

/** The `kits` view: what the Kits screen reads. */
function adminKitsViewOf(options: AdminOptions) {
  const { appDir } = options;
  return defineView({
    scope: "user",
    block: handler({
      name: "teammates-admin-kits",
      description: "Every kit the app folder holds, on or off, with what each adds and its screens.",
      inputSchema: empty,
      outputSchema: z.array(
        z.object({
          name: z.string(),
          manifest: kitManifestSchema.nullable(),
          builtIn: z.boolean(),
          enabled: z.boolean(),
          contents: kitContentsSchema.nullable(),
          installed: z.object({ at: z.string(), sha256: z.string().nullable() }).nullable(),
          problem: z.string().nullable(),
          screens: z.union([z.object({ url: z.string(), css: z.string().nullable() }), z.object({ error: z.string() })]).nullable(),
        }),
      ),
      execute: async () => {
        const screens = options.screens();
        return adminKits(appDir).map((kit) => ({ ...kit, screens: screens[kit.name] ?? null }));
      },
    }),
  });
}

/** The `settings` view's type, for the page's ref. */
export type AdminSettingsView = ReturnType<typeof adminSettingsViewOf>;
/** The `kits` view's type, for the page's ref. */
export type AdminKitsView = ReturnType<typeof adminKitsViewOf>;

/** The admin flow for the app folder `options.appDir`, as a kit to install beside the folder's. */
export function adminKit(options: AdminOptions): KitInstance {
  const { appDir, env } = options;
  const settingsView = adminSettingsViewOf(options);
  const kitsView = adminKitsViewOf(options);

  const action = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, execute: (input: z.infer<I>) => Promise<z.infer<O>> | z.infer<O>) => ({
    block: handler({ name: `teammates-admin-${name}`, description, inputSchema, outputSchema, execute: async (input: z.infer<I>) => execute(input) }),
  });
  const settingKeys = Object.keys(settingsSchema.shape) as [string, ...string[]];

  const flow = defineFlow({
    kind: ADMIN_FLOW,
    actions: {
      saveSettings: action(
        "save-settings",
        "Change teammates.json: values to set, and settings to clear to their defaults.",
        z.object({ set: z.record(z.string(), z.unknown()).default({}), unset: z.array(z.enum(settingKeys)).default([]) }),
        ok,
        async ({ set, unset }) => {
          await saveSettings(appDir, { set: set as never, unset: unset as never }, env);
          return { ok: true as const };
        },
      ),
      setKitEnabled: action("set-kit-enabled", "Turn a kit on or off.", kitName.extend({ enabled: z.boolean() }), ok, async ({ name, enabled }) => {
        await setKitEnabled(appDir, name, enabled);
        return { ok: true as const };
      }),
      createKit: action("create-kit", "Make a kit in kits/, or one from a copy of the starter team.", kitName.extend({ fromStarter: z.boolean().default(false), description: z.string().max(200).optional() }), ok, async ({ name, fromStarter, description }) => {
        await createKit(appDir, name, { fromStarter, ...(description === undefined ? {} : { description }) });
        return { ok: true as const };
      }),
      removeKit: action("remove-kit", "Remove a kit from kits/.", kitName, ok, async ({ name }) => {
        await removeKit(appDir, name);
        return { ok: true as const };
      }),
      inspectKit: action(
        "inspect-kit",
        "Read a .teammates-kit file the page sent (base64), as kit add does, and keep it to install.",
        z.object({ base64: z.string().max(Math.ceil((5 * 1024 * 1024 * 4) / 3) + 4) }),
        kitInfoSchema,
        async ({ base64 }) => {
          const info = await stageKitFile(appDir, Buffer.from(base64, "base64"));
          return { ...info, replaces: info.replaces ?? null, files: [...info.files] };
        },
      ),
      installKit: action("install-kit", "Install the kit file inspect-kit kept, by its sha256.", z.object({ sha256: z.string() }), kitInfoSchema, async ({ sha256 }) => {
        const info = await installStagedKit(appDir, sha256);
        return { ...info, replaces: info.replaces ?? null, files: [...info.files] };
      }),
      clearFailure: action("clear-failure", "Forget the last failed start: it has been read.", empty, ok, () => {
        clearLastFailure(appDir);
        return { ok: true as const };
      }),
      restart: action("restart", "Start the server again, so the folder's changes apply. Answers the port the new server listens on: null when it takes a free one.", empty, z.object({ ok: z.literal(true), port: z.number().nullable() }), () => ({
        ok: true as const,
        ...restartServer(options),
      })),
    },
    views: { settings: settingsView, kits: kitsView },
  });
  return defineKit({ name: "teammates-admin", install: () => ({ flows: [flow({ id: ADMIN_FLOW })] }) })();
}

/** Why a server can't restart itself: nothing would start it again. */
export const NO_RESTART = "This server wasn't started with `teammates start`, so nothing would start it again. Restart it yourself.";

/**
 * Ask the supervisor to start the server again, a moment from now: the caller answers first, since
 * the restart closes its connection. What the Settings and Kits screens' Restart runs, and Kit
 * Builder's apply. Answers the port the new server listens on: `null` when it takes a free one.
 *
 * @throws {@link NO_RESTART} when nothing would start it again.
 */
export function restartServer(options: Pick<AdminOptions, "appDir" | "env" | "restart" | "port">): { port: number | null } {
  if (options.restart === undefined) throw new Error(NO_RESTART);
  const port = options.port ?? nextPort(options.appDir, options.env);
  setTimeout(options.restart, 250);
  return { port: port === 0 ? null : port };
}

/** The port the folder's settings name now: where the next start listens. A file that doesn't read starts nothing, and the supervisor puts back the last good one: `null`. */
function nextPort(appDir: string, env: NodeJS.ProcessEnv): number | null {
  try {
    return resolveSettings(appDir, env).port;
  } catch (error) {
    if (error instanceof SettingsError) return null;
    throw error;
  }
}

/** The source stamped on the keys route's principal lookups. */
const KEYS_SOURCE = "teammates-keys";

/**
 * The route the Settings screen sets keys through, as a transport adapter for `createFlowState({ adapters })`:
 * `POST ADMIN_KEYS_PATH` with `{ keys: { NAME: value | null } }` sets each key in `.env.local`, or
 * removes it. No request is dispatched, so nothing is recorded: the value goes to one place, the
 * file. The caller is resolved as the admin flow's is; no answer carries a value.
 */
export function adminKeysAdapter(appDir: string): InboundTransportAdapter {
  return {
    source: KEYS_SOURCE,
    createBindings: (host) => ({
      routes: [
        {
          method: "POST",
          path: ADMIN_KEYS_PATH,
          handler: async (req) => {
            // `setKeys` is a label for the resolver to read: no action answers to it.
            const caller = await guardSecretRoute(host, req, {
              source: KEYS_SOURCE,
              envelope: { flowKind: ADMIN_FLOW, action: "setKeys", input: {} },
              crossSite: "A key can't be set from another site.",
              jsonBody: 'Send the keys as `application/json`: `{ "keys": { "NAME": "<key>" } }`.',
            });
            if (caller instanceof Response) return caller;
            const parsed = keysInput.safeParse(await req.json().catch(() => undefined));
            if (!parsed.success) return Response.json({ error: "invalid-keys", message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, { status: 400 });
            try {
              await setKeys(appDir, parsed.data.keys);
            } catch (error) {
              return Response.json({ error: "invalid-keys", message: errorText(error) }, { status: 400 });
            }
            return Response.json({ ok: true });
          },
        },
      ],
    }),
  };
}
