/** Resource Explorer: a list on the left and a page that shows what the list picks. It stores nothing and adds no flow, tool or teammate. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "resource-explorer",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "resource-explorer": { title: "Resource Explorer", icon: "archive", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "resource-explorer": { title: "Resource Explorer", icon: "archive", opens: "resource-explorer", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
