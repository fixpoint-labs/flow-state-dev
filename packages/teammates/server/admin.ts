/**
 * The `teammates-admin` flow: what the Settings and Kits screens read and change, served only when
 * Teammates runs from an app folder. Two views (`settings`, `kits`) the page reads with no session,
 * and the actions that change the folder, which run in a session the page keeps for them. Every
 * change is to the folder's files (`admin-ops.ts`) and takes effect on a restart, which `restart`
 * asks the supervisor for. The flow is installed as a kit beside the folder's own.
 *
 * The flow trusts its caller as the app's one operator, as the rest of the server does: on a
 * loopback bind that is whoever runs the machine, and a network bind sits behind a sign-in.
 */
import { defineKit, defineFlow, defineView, handler, type KitInstance } from "@flow-state-dev/core";
import { z } from "zod";
import { ADMIN_FLOW } from "../src/lib/admin-ref.ts";
import { adminKits, adminSettings, clearLastFailure, folderFingerprint, installStagedKit, KEYS, saveSettings, setKeys, setKitEnabled, stageKitFile } from "./admin-ops.ts";
import { settingsSchema } from "./settings.ts";
import type { KitScreensEntry } from "./kits/screens.ts";
import { createKit, removeKit } from "./kits/share.ts";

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
  /** Each kit's screens: their bundle's address, or why they didn't build. */
  readonly screens: () => Readonly<Record<string, KitScreensEntry>>;
}

const empty = z.object({});
const ok = z.object({ ok: z.literal(true) });
const kitName = z.object({ name: z.string().min(1) });

const names = z.array(z.string()).readonly();
const contentsSchema = z.object({ teams: names, workers: names, skills: names, blocks: names, code: z.boolean(), screens: z.boolean() });
const manifestSchema = z.object({ name: z.string(), version: z.string(), description: z.string(), author: z.string().optional(), homepage: z.string().optional(), teammates: z.string().optional() });
const kitInfoSchema = z.object({ manifest: manifestSchema, sha256: z.string(), files: names, contents: contentsSchema, replaces: z.object({ version: z.string(), author: z.string().optional() }).nullable() });

/** The `settings` view: what the Settings screen reads. */
export function adminSettingsViewOf(options: AdminOptions) {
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
        resolved: z.object({ name: z.string(), model: z.string(), models: z.array(z.string()), harness: z.string(), workdir: z.string().nullable(), setup: z.string().nullable(), checks: z.array(z.string()), runTimeoutMs: z.number().nullable(), port: z.number() }),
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
export function adminKitsViewOf(options: AdminOptions) {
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
          manifest: manifestSchema.nullable(),
          builtIn: z.boolean(),
          enabled: z.boolean(),
          contents: contentsSchema.nullable(),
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
        ({ set, unset }) => {
          saveSettings(appDir, { set: set as never, unset: unset as never }, env);
          return { ok: true as const };
        },
      ),
      setKeys: action(
        "set-keys",
        "Set keys in .env.local, or remove one with null. Only the keys the Settings screen lists.",
        z.object({ keys: z.record(z.enum(KEYS.map((k) => k.name) as [string, ...string[]]), z.string().max(4096).nullable()) }),
        ok,
        ({ keys }) => {
          setKeys(appDir, keys);
          return { ok: true as const };
        },
      ),
      setKitEnabled: action("set-kit-enabled", "Turn a kit on or off.", kitName.extend({ enabled: z.boolean() }), ok, ({ name, enabled }) => {
        setKitEnabled(appDir, name, enabled);
        return { ok: true as const };
      }),
      createKit: action("create-kit", "Make a kit in kits/, or one from a copy of the starter team.", kitName.extend({ fromStarter: z.boolean().default(false), description: z.string().max(200).optional() }), ok, ({ name, fromStarter, description }) => {
        createKit(appDir, name, { fromStarter, ...(description === undefined ? {} : { description }) });
        return { ok: true as const };
      }),
      removeKit: action("remove-kit", "Remove a kit from kits/.", kitName, ok, ({ name }) => {
        removeKit(appDir, name);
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
      restart: action("restart", "Start the server again, so the folder's changes apply.", empty, ok, () => {
        if (options.restart === undefined) throw new Error("This server wasn't started with `teammates start`, so nothing would start it again. Restart it yourself.");
        // Answer first: the restart closes this request's connection.
        setTimeout(options.restart, 250);
        return { ok: true as const };
      }),
    },
    views: { settings: settingsView, kits: kitsView },
  });
  return defineKit({ name: "teammates-admin", install: () => ({ flows: [flow({ id: ADMIN_FLOW })] }) })();
}
