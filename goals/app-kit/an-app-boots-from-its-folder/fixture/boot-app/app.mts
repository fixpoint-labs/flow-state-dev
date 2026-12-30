/**
 * A new app on the app kit, for the closure's leg a: one kit whose `config`
 * is its settings and which declares a UI slot, and a plugin kit that fills it
 * and declares `config`, whose settings page comes from its `package.json`. One
 * flow answers what the server opened and read. It imports the kit, core,
 * engine and a store, and nothing from Workstation or fsdev.
 */
import { z } from "zod";
import { join } from "node:path";
import { defineFlow, defineKit, handler, slot } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { kitSettings, pluginSettingsKey, type OpenedFolder } from "@flow-state-dev/app/host";
import { trustedOnly, uiSlotValue } from "@flow-state-dev/app/kit";

/** Who reads and saves the app's settings: the page names this user, on loopback. */
export const OPERATOR = "goal-operator";

export const bootKit = defineKit({
  name: "boot-app",
  config: z.object({
    title: z.string().default("Boot"),
    setup: trustedOnly(z.string()).optional(),
  }),
  slots: { panels: slot.keyed(uiSlotValue) },
  install: () => ({ flows: [] }),
});

/** A plugin: one fill of the app's panels, from its own entry, and a setting of its own. */
export const pinnedKit = defineKit({
  name: "pinned",
  requires: [bootKit],
  config: z.object({ greeting: z.string().default("unset") }),
  contributes: () => ({ [bootKit.slots.panels]: { pinned: { entry: "./ui/pinned.tsx", title: "Pinned" } } }),
  install: () => ({ flows: [] }),
});

/** Every process variable whose value the run planted as one a found env file must not set. */
const plantedRefused = () => Object.entries(process.env).filter(([, value]) => value?.startsWith("goal-refused-")).map(([name]) => name);

function bootFlow(opened: { title: string; dataRoot: string; greeting: string }) {
  return defineFlow({
    kind: "boot",
    actions: {
      info: {
        inputSchema: z.object({}).passthrough(),
        block: handler({
          name: "info",
          inputSchema: z.object({}).passthrough(),
          execute: () => ({ ...opened, pid: process.pid, refused: plantedRefused(), folderOnly: process.env.GOAL_FOLDER_ONLY ?? null }),
        }),
      },
    },
  })();
}

/** The server for an opened folder: its settings, its plugin's saved setting, its fills built and served, its admin flow. */
export async function bootHost(opened: OpenedFolder<{ title: string }>): Promise<FlowState> {
  const pinned = await kitSettings(pinnedKit, { key: pluginSettingsKey("pinned") }).read({ workingRoot: opened.workingRoot, trust: opened.trust });
  const kits = [bootKit(opened.settings), pinnedKit(pinned)];
  const fills = await opened.uiFills(kits, { root: import.meta.url });
  const admin = opened.admin({ operator: OPERATOR });
  return createFlowState({
    kits: [...kits, fills.kit],
    adapters: [fills.adapter, admin.adapter],
    flows: [bootFlow({ title: opened.settings.title, dataRoot: opened.dataRoot, greeting: pinned.greeting }), ...admin.flows],
    dataRoot: opened.dataRoot,
    stores: sqliteStores({ filename: join(opened.dataRoot, "boot.sqlite") }),
    // A configured resolver: a host on the development default takes no restart (FIX-3227 b').
    resolvePrincipal: () => ({ userId: OPERATOR, orgId: "goal-org" }),
  });
}
