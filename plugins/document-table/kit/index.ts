/** Document Table: its page in the main area, the flow behind it, and a teammate of its own that tells others what the tables say. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { ANSWERS, answers } from "./answers";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "document-table",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "document-table": { title: "Document Table", icon: "table", waiting: "document-table/waiting", entry: ui("main-page.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [ANSWERS]: answers },
  }),
  install: () => ({ flows: [createFlow()] }),
});
