/**
 * The `teammates-admin` flow: what the Settings screen reads and changes, served only when Teammates
 * runs from an app folder. A `settings` view the page reads with no session, and the actions that
 * change the folder, which run in a session the page keeps for them. Every change is to the stored
 * settings (`admin-ops.ts`, through `settings-store.ts`) and takes effect on a restart, which
 * `restart` asks the supervisor for.
 *
 * Keys are set through their own route ({@link adminKeysAdapter}), not an action: an action's input
 * is kept in the store, on its request record and its block's trace, where request history hands it
 * back, so a key's value never goes through one.
 *
 * Only the app's operator (its `user` setting) reaches either: anyone else the host signs in is refused.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import { guardSecretRoute, type InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { z } from "zod";
import { ADMIN_FLOW, ADMIN_KEYS_PATH } from "./admin-ref.ts";
import { adminSettings, KEYS, saveSettings, setKeys } from "./admin-ops.ts";
import { clearLastFailure } from "./recover.ts";
import { resolveSettings, settingsSchema, SettingsError } from "./settings.ts";
import { storedFingerprint } from "./settings-store.ts";

/** What the flow needs from the server that serves it. */
export interface AdminOptions {
  readonly appDir: string;
  readonly env: NodeJS.ProcessEnv;
  /** The one user who may read and change the folder: the app's `user` setting. */
  readonly operator: string;
  /** The keys the environment held before `.env.local` was read: those the file can't change. */
  readonly keysFromEnvironment: ReadonlySet<string>;
  /** The stored settings' fingerprint when the server was built from them. */
  readonly startedFrom: string;
  /** Ask the supervisor to start the server again; absent when nothing would. */
  readonly restart?: () => void;
  /** The port the command pins, which a restart keeps; unset, the next start listens on the folder's `port` setting. */
  readonly port?: number;
}

const empty = z.object({});
const ok = z.object({ ok: z.literal(true) });

/** The words every refusal of someone who isn't the operator says. */
const NOT_OPERATOR = "Only the app's operator can read or change its settings.";

/** Who a block's caller is, as the host signed them in. */
type Caller = { readonly user?: { readonly identity?: { readonly userId?: string } } };

/** Refuse anyone but `operator`. */
function asOperator(operator: string, ctx: Caller): void {
  if (ctx.user?.identity?.userId !== operator) throw new Error(NOT_OPERATOR);
}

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
        lastFailure: z.object({ message: z.string(), at: z.string() }).nullable(),
        problem: z.string().nullable(),
        changed: z.boolean(),
        canRestart: z.boolean(),
      }),
      execute: async (_input, ctx) => {
        asOperator(options.operator, ctx);
        return {
          ...(await adminSettings(appDir, env, options.keysFromEnvironment)),
          changed: (await storedFingerprint(appDir)) !== options.startedFrom,
          canRestart: options.restart !== undefined,
        };
      },
    }),
  });
}

/** The `settings` view's type, for the page's ref. */
export type AdminSettingsView = ReturnType<typeof adminSettingsViewOf>;

/** The admin flow for the app folder `options.appDir`, to serve beside the team's flows. */
export function adminFlow(options: AdminOptions) {
  const { appDir, env } = options;
  const action = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, execute: (input: z.infer<I>) => Promise<z.infer<O>> | z.infer<O>) => ({
    block: handler({
      name: `teammates-admin-${name}`,
      description,
      inputSchema,
      outputSchema,
      execute: async (input: z.infer<I>, ctx: Caller) => {
        asOperator(options.operator, ctx);
        return execute(input);
      },
    }),
  });
  const settingKeys = Object.keys(settingsSchema.shape) as [string, ...string[]];

  return defineFlow({
    kind: ADMIN_FLOW,
    actions: {
      saveSettings: action(
        "save-settings",
        "Change the settings: values to set, and settings to clear to their defaults.",
        z.object({ set: z.record(z.string(), z.unknown()).default({}), unset: z.array(z.enum(settingKeys)).default([]) }),
        ok,
        async ({ set, unset }) => {
          await saveSettings(appDir, { set: set as never, unset: unset as never }, env);
          return { ok: true as const };
        },
      ),
      clearFailure: action("clear-failure", "Forget the last failed start: it has been read.", empty, ok, () => {
        clearLastFailure(appDir);
        return { ok: true as const };
      }),
      restart: action("restart", "Start the server again, so the folder's changes apply. Answers the port the new server listens on: null when it takes a free one.", empty, z.object({ ok: z.literal(true), port: z.number().nullable() }), () => {
        if (options.restart === undefined) throw new Error("This server wasn't started with `teammates start`, so nothing would start it again. Restart it yourself.");
        const port = options.port ?? nextPort(appDir, env);
        // Answer first: the restart closes this request's connection.
        setTimeout(options.restart, 250);
        return { ok: true as const, port: port === 0 ? null : port };
      }),
    },
    views: { settings: adminSettingsViewOf(options) },
  })({ id: ADMIN_FLOW });
}

/** The port the folder's settings name now: where the next start listens. Settings that don't read start nothing, and the supervisor puts back the last good ones: `null`. */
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
 * `POST ADMIN_KEYS_PATH` with `{ keys: { NAME: value | null } }` sets each key, or removes it. No
 * request is dispatched, so nothing is recorded: the value goes to one place, the secrets store
 * (`settings-store.ts`). The caller is resolved as the admin flow's is, and must be `operator`; no
 * answer carries a value.
 */
export function adminKeysAdapter(appDir: string, operator: string): InboundTransportAdapter {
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
            if (caller.userId !== operator) return Response.json({ error: "forbidden", message: NOT_OPERATOR }, { status: 403 });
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
