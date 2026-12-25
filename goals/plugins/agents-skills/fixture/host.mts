/**
 * The fixture host: the workforce kit and nothing that reads a file of its
 * own. Its folders are `@flow-state-dev/app/host`'s `resolveScopes` for the
 * working root (`$HOME/.flow-state/`, then the working root's), answered from
 * the host's own records: the trust record, the enables `add` wrote, and
 * `checkPlugin`.
 *
 * Its probe flow, built on the installation the kit hired, answers with each
 * standard worker's skills and the references the installation serves.
 */
import { dirname } from "node:path";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { checkPlugin, readEnables, resolveScopes, resolveTrust } from "@flow-state-dev/app/host";
import { workforce } from "@flow-state-dev/workforce/kit";

/** The probe: each worker's skills, and each reference's text, read off the installation the kit hired. */
const probe = (installation: any) =>
  defineFlow({
    kind: "probe",
    actions: {
      roster: {
        block: handler({
          name: "roster",
          inputSchema: z.object({}).passthrough(),
          execute: () => ({
            workers: Object.fromEntries(installation.standardWorkers().map((worker: any) => [worker.id, (worker.skills ?? []).map((skill: any) => ({ name: skill.name, body: skill.skillMd ?? null }))])),
            references: Object.fromEntries(Object.entries(installation.documents as Record<string, any>).map(([ref, entry]) => [ref, entry?.content ?? entry?.config?.content ?? null])),
          }),
        }),
      },
    },
  })();

/** The host's FlowState over `workingRoot`. */
export async function buildHost(workingRoot: string) {
  const folders = {
    scopes: resolveScopes({ workingRoot }),
    trusted: async (scopePath: string) => (await resolveTrust(dirname(scopePath), [])).trusted,
    enables: readEnables,
    plugin: checkPlugin,
  };
  return createFlowState({
    kits: [workforce()],
    folders,
    fill: { [workforce.slots.flows]: { probe: (installation: any) => [probe(installation)] } },
    stores: { default: { primary: inMemoryStores() } },
  } as never);
}
