/** Security Review: its page with the list of reviews beside it, the flow behind them, and a teammate that says which findings are open. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { REGISTER, teammate } from "./teammate";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "security-review",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "security-review": { title: "Security Review", icon: "shield", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "security-review": { title: "Security Review", icon: "shield", waiting: "security-review/waiting", opens: "security-review", entry: ui("main-list.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [REGISTER]: teammate },
  }),
  install: () => ({ flows: [createFlow()] }),
});
