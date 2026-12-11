/**
 * A new app on the app kit, for the goal check: one kit whose `config` is its
 * settings and which declares a UI slot, a plugin kit that fills it, one flow
 * that answers what the server opened, and a way to ask for a restart. It
 * imports the kit, core, engine and a store, and nothing from Teammates or fsdev.
 */
import { z } from "zod";
import { join } from "node:path";
import { defineFlow, defineKit, handler, slot, type KitInstance } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { requestRestart } from "@flow-state-dev/app/host";
import { trustedOnly, uiSlotValue } from "@flow-state-dev/app/kit";

export const noteKit = defineKit({
  name: "note-app",
  config: z.object({
    title: z.string().default("Notes"),
    setup: trustedOnly(z.string()).optional(),
  }),
  slots: { panels: slot.keyed(uiSlotValue) },
  install: () => ({ flows: [] }),
});

/** A plugin: one fill of the app's panels, from its own entry. */
const pinnedNotes = defineKit({
  name: "pinned-notes",
  requires: [noteKit],
  contributes: () => ({ [noteKit.slots.panels]: { pinned: { entry: "./ui/pinned.tsx", title: "Pinned notes" } } }),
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

/** What the server is built from: the folder `start` opened. */
interface Opened {
  settings: { title: string };
  dataRoot: string;
  uiFills(kits: readonly KitInstance[], options: { root: string }): Promise<{ kit: KitInstance; adapter: InboundTransportAdapter }>;
}

/** The server for an opened folder, its kits' fills built and served. */
export async function noteHost(opened: Opened): Promise<FlowState> {
  const kits = [noteKit(opened.settings), pinnedNotes()];
  const fills = await opened.uiFills(kits, { root: import.meta.url });
  return createFlowState({
    kits: [...kits, fills.kit],
    adapters: [fills.adapter],
    flows: [notesFlow({ title: opened.settings.title, dataRoot: opened.dataRoot })],
    root: import.meta.url,
    dataRoot: opened.dataRoot,
    stores: sqliteStores({ filename: join(opened.dataRoot, "notes.sqlite") }),
  });
}
