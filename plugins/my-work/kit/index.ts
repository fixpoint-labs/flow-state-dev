/** My Work: a page with the work you handed to your team. It shows what Workstation already knows, and keeps only a line about each long text. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./summaries";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "my-work",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "my-work": { title: "My Work", icon: "briefcase", entry: ui("office.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
