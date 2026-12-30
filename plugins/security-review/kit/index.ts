/** Security Review: its page with the list of reviews beside it, and the flow behind it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "security-review",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "security-review": { title: "Security Review", icon: "shield", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "security-review": { title: "Security Review", icon: "shield", waiting: "security-review/waiting", opens: "security-review", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
