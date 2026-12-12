/**
 * The fixture app: the workforce kit and nothing else, over two scopes: the
 * user's own `.flow-state/` (`GOAL_USER`) and the app's own folder
 * (`GOAL_APP`), which the app trusts in its own code.
 *
 * Its one probe flow is built on the installation the kit hired, through the
 * kit's `flows` slot, so the roster the goal reads is the running app's.
 */
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

const app = process.env.GOAL_APP ?? "";
const user = process.env.GOAL_USER ?? "";
if (app === "" || user === "") throw new Error("GOAL_APP and GOAL_USER must each name a folder");

/** The probe: the hired roster, read off the installation the kit built. */
const probe = (installation: any) =>
  defineFlow({
    kind: "probe",
    actions: {
      roster: {
        block: handler({
          name: "roster",
          inputSchema: z.object({}).passthrough(),
          execute: () => ({
            workers: installation.standardWorkers().map((worker: any) => ({
              id: worker.id,
              description: worker.declared.description,
              skills: (worker.skills ?? []).map((skill: any) => skill.name),
              packages: (worker.packages ?? []).map((found: any) => found.path),
              team: worker.teamInstructions ?? null,
            })),
            documents: Object.keys(installation.documents).sort(),
          }),
        }),
      },
    },
  })();

export default createFlowState({
  kits: [workforce()],
  folders: { scopes: [{ path: user, scope: "user" }, { path: app, scope: "folder" }], trusted: (root: string) => root === app },
  fill: { [workforce.slots.flows]: { probe: (installation: any) => [probe(installation)] } },
  // Where a kit read its folder before it named its files: the app's own folder.
  root: app,
  stores: { default: { primary: inMemoryStores() } },
} as never);
