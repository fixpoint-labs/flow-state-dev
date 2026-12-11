/**
 * A new app on the app kit, for the goal check: one kit whose `config` is its
 * settings, one flow that answers what the server opened, and a way to ask for
 * a restart. It imports the kit, core, engine and a store, and nothing from
 * Teammates or fsdev.
 */
import { z } from "zod";
import { join } from "node:path";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { requestRestart } from "@flow-state-dev/app/host";
import { trustedOnly } from "@flow-state-dev/app/kit";

export const noteKit = defineKit({
  name: "note-app",
  config: z.object({
    title: z.string().default("Notes"),
    setup: trustedOnly(z.string()).optional(),
  }),
  install: () => ({ flows: [] }),
});

/** The flow: what this server opened, and a restart on request. */
function notesFlow(opened: { title: string; dataRoot: string }) {
  return defineFlow({
    kind: "notes",
    actions: {
      info: {
        inputSchema: z.object({}).passthrough(),
        block: handler({
          name: "info",
          inputSchema: z.object({}).passthrough(),
          execute: () => ({ title: opened.title, dataRoot: opened.dataRoot, pid: process.pid }),
        }),
      },
      restart: {
        inputSchema: z.object({}).passthrough(),
        block: handler({
          name: "restart",
          inputSchema: z.object({}).passthrough(),
          execute: () => {
            // After the answer goes out: a Settings save that needs a new process does this.
            setTimeout(() => requestRestart(), 200).unref();
            return { restarting: true };
          },
        }),
      },
    },
  })();
}

/** The server for an opened folder. */
export function noteHost(opened: { settings: { title: string }; dataRoot: string }): FlowState {
  return createFlowState({
    flows: [notesFlow({ title: opened.settings.title, dataRoot: opened.dataRoot })],
    root: import.meta.url,
    stores: sqliteStores({ filename: join(opened.dataRoot, "notes.sqlite") }),
  });
}
