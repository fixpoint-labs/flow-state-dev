/** Fact Stamp: a panel beside an open document of Artifacts, the same in a tab beside the conversation with a sheet for each fact, and the flow behind both. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } } as const;
const ARTIFACTS = { kitName: "artifacts", slots: { beside: "artifacts.beside" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "fact-stamp",
  requires: [WORKSTATION, ARTIFACTS],
  contributes: () => ({
    [ARTIFACTS.slots.beside]: { "fact-stamp": { title: "Facts", kind: "document", entry: ui("beside.tsx") } },
    [WORKSTATION.slots.panelTabs]: { "fact-stamp": { title: "Facts", icon: "search", entry: ui("conversation-tab.tsx") } },
    [WORKSTATION.slots.sheets]: { "fact-stamp/fact": { title: "Fact", entry: ui("fact-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
