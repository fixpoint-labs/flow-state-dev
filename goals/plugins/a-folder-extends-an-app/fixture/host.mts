// On a multi-principal host, FIX-3165 D8.
/**
 * The fixture host: the workforce kit and `relay`, and nothing that reads a
 * file. Its own worker (this folder's `workforce/`) is built in: read once and
 * filled in code under a root of its own, as Workstation fills its team, so the
 * one folder scope stays the working root's. Its folders are the scopes
 * `@flow-state-dev/app/host`'s `resolveScopes` gives for the working root,
 * answered from the host's own records: the trust record, the enables `add`
 * wrote, and `checkPlugin`. A plugin's bundled kit loads through `pluginKits`,
 * the same gate.
 *
 * On a host that serves many principals, start-up reads no principal's user
 * scope (`principal: null`), as `openAppFolder` does.
 *
 * Its probe flow, built on the installation the kit hired, answers a task with
 * the worker it names and reads the relay kit's settings as the app does.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { checkPlugin, kitSettings, pluginKits, readEnables, resolveScopes, resolveTrust } from "@flow-state-dev/app/host";
import { workforce } from "@flow-state-dev/workforce/kit";
import { readWorkforceFills } from "@flow-state-dev/workforce/loader";
import { recorder, relay } from "./kits.mts";

/** The app's own source folder: where its `workforce/` is. */
export const APP_SOURCE = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");

export interface HostOptions {
  readonly workingRoot: string;
  readonly principals: "single" | "multi";
  /** `true`: the app also fills `relay`'s `quiet` hook from code, which no flow declares. */
  readonly deadCodeFill?: boolean;
  /** `true` (a control): no user scope is read (`principal: null`), as on a multi-principal host. */
  readonly noUserScope?: boolean;
}

/** The root key the built-in worker carries: never a scope's (`user:…`, `folder:…`). */
const BUILT_IN_ROOT = "fixture:built-in";

/** The app's own workers, read from its source folder and filled in code, not walked as a second folder scope. */
async function builtInWorkers(): Promise<Record<string, unknown>> {
  const { fills } = await readWorkforceFills({ scopes: [{ path: APP_SOURCE, scope: "folder" }], trusted: (root) => root === APP_SOURCE });
  return Object.fromEntries(Object.entries(fills.workers).map(([key, entry]) => [key, { ...entry, root: BUILT_IN_ROOT }]));
}

/** The principal a run was verified as, from its user scope's identity. */
const principalOf = (ctx: any) => {
  const identity = ctx.user?.identity ?? {};
  return identity.userId === undefined ? undefined : { userId: identity.userId as string, ...(identity.orgId ? { orgId: identity.orgId as string } : {}), ...(identity.tenantId ? { tenantId: identity.tenantId as string } : {}) };
};

/** The probe: a task answered by the worker it names, read off the installation the kit hired. */
const probe = (installation: any, options: HostOptions) =>
  defineFlow({
    kind: "probe",
    actions: {
      ask: {
        block: handler({
          name: "ask",
          inputSchema: z.object({ worker: z.string(), task: z.string() }),
          execute: (input: { worker: string; task: string }, ctx: any) => {
            const worker = installation.standardWorker(input.worker);
            return {
              principal: principalOf(ctx) ?? null,
              roster: installation.standardWorkers().map((entry: any) => entry.id).sort(),
              answer: worker === undefined ? null : `${worker.id} (${worker.declared.description}) takes "${input.task}"`,
            };
          },
        }),
      },
      settings: {
        block: handler({
          name: "settings",
          inputSchema: z.object({}).passthrough(),
          // The relay kit's settings as the app reads them: the user file, then the folder's, trust applied.
          execute: async () => ({ relay: await kitSettings(relay).read({ workingRoot: options.workingRoot, trust: await resolveTrust(options.workingRoot, [relay]) }) }),
        }),
      },
    },
  })();

/** The host's FlowState over `workingRoot`. */
export async function buildHost(options: HostOptions) {
  const { workingRoot, principals } = options;
  const scopes = resolveScopes({ workingRoot, ...(principals === "multi" || options.noUserScope === true ? { principal: null, principals } : {}) } as never);
  const folders = {
    scopes,
    trusted: async (scopePath: string) => (await resolveTrust(dirname(scopePath), [])).trusted,
    enables: readEnables,
    plugin: checkPlugin,
  };
  return createFlowState({
    kits: [workforce(), relay(), ...(await pluginKits(folders)).map(({ kit }) => kit() as never)],
    folders,
    fill: {
      [workforce.slots.flows]: { probe: (installation: any) => [probe(installation, options)] },
      [workforce.slots.workers]: await builtInWorkers(),
      ...(options.deadCodeFill === true ? { [relay.slots.hooks.quiet]: [recorder("from-code")] } : {}),
    },
    stores: { default: { primary: inMemoryStores() } },
  } as never);
}
