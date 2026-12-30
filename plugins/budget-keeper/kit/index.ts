/** Budget Keeper: its page and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "budget-keeper",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "budget-keeper": { title: "Budget Keeper", icon: "wallet", waiting: "budget-keeper/waiting", entry: ui("main-page.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
