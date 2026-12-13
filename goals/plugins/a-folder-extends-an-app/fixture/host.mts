// On a multi-principal host, FIX-3165 D8.
/**
 * The fixture host: the workforce kit and `relay`, and nothing that reads a
 * file. Its folders are the app's own source folder (this one, whose
 * `workforce/` holds its own worker, read where it is) and the scopes
 * `@flow-state-dev/app/host`'s `resolveScopes` gives for the working root,
 * answered from the host's own records: the trust record, the enables `add`
 * wrote, and `checkPlugin`. A plugin's bundled kit loads through `pluginKits`,
 * the same gate.
 *
 * On a host that serves many principals, start-up reads no principal's user
 * scope (`principal: null`), as `openAppFolder` does.
 *
 * Its probe flow, built on the installation the kit hired, answers a task with
 * the worker it names, reads the relay kit's settings as the app does, and
 * tells the run's verified principal its scopes.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { checkPlugin, kitSettings, pluginKits, readEnables, resolveScopes, resolveTrust } from "@flow-state-dev/app/host";
import { workforce } from "@flow-state-dev/workforce/kit";
import { recorder, relay } from "./kits.mts";

/** The app's own source folder: where its `workforce/` is. */
export const APP_SOURCE = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");

export interface HostOptions {
  readonly workingRoot: string;
  readonly principals: "single" | "multi";
  /** `true`: the app also fills `relay`'s `quiet` hook from code, which no flow declares. */
  readonly deadCodeFill?: boolean;
  /** `true` (a control): the scopes are resolved as a single-user host's, whatever `principals` says. */
  readonly sharedUserScope?: boolean;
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
      scopes: {
        block: handler({
          name: "scopes",
          inputSchema: z.object({}).passthrough(),
          execute: (_input: unknown, ctx: any) => {
            const principal = principalOf(ctx);
            let unnamed: string;
            try {
              unnamed = JSON.stringify(resolveScopes({ workingRoot: options.workingRoot, principals: "multi" } as never));
            } catch (error) {
              unnamed = `throws: ${(error as Error).message}`;
            }
            return { principal: principal ?? null, scopes: principal === undefined ? null : resolveScopes({ workingRoot: options.workingRoot, principal, principals: "multi" } as never), unnamed };
          },
        }),
      },
    },
  })();

/** The host's FlowState over `workingRoot`. */
export async function buildHost(options: HostOptions) {
  const { workingRoot, principals } = options;
  const multi = principals === "multi" && options.sharedUserScope !== true;
  const scopes = resolveScopes({ workingRoot, ...(multi ? { principal: null, principals: "multi" } : {}) } as never);
  const folders = {
    scopes: [{ path: APP_SOURCE, scope: "folder" as const }, ...scopes],
    trusted: async (scopePath: string) => scopePath === APP_SOURCE || (await resolveTrust(dirname(scopePath), [])).trusted,
    enables: readEnables,
    plugin: checkPlugin,
  };
  return createFlowState({
    kits: [workforce(), relay(), ...(await pluginKits(folders)).map(({ kit }) => kit() as never)],
    folders,
    fill: {
      [workforce.slots.flows]: { probe: (installation: any) => [probe(installation, options)] },
      ...(options.deadCodeFill === true ? { [relay.slots.hooks.quiet]: [recorder("from-code")] } : {}),
    },
    stores: { default: { primary: inMemoryStores() } },
  } as never);
}
