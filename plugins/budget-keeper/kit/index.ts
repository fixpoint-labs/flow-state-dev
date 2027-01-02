/** Budget Keeper: its page, the flow behind it, and a teammate that says what was spent. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { BOOKS, teammate } from "./teammate";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "budget-keeper",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "budget-keeper": { title: "Budget Keeper", icon: "wallet", waiting: "budget-keeper/waiting", entry: ui("main-page.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [BOOKS]: teammate },
  }),
  install: () => ({ flows: [createFlow()] }),
});
