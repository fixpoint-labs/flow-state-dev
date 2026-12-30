/** The goal's plugin kit: one sidebar of its own, so the rail has a tab beside the two built-in lists. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const WORKSTATION_KIT = { kitName: "workstation", slots: { sidebars: "workstation.sidebars" } } as const;

export default defineKit({
  name: "dock-crew",
  requires: [WORKSTATION_KIT],
  contributes: () => ({
    [WORKSTATION_KIT.slots.sidebars]: { tides: { title: "Tides", entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "tides-sidebar.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
