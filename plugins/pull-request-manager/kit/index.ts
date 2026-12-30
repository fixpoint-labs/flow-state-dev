/** Pull Request Manager: its page with the list of pull requests beside it, and the flow behind it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

const NAME = "pull-request-manager";
const TAB = { title: "Pull Request Manager", icon: "git-branch" } as const;
export default defineKit({
  name: NAME,
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { [NAME]: { ...TAB, entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { [NAME]: { ...TAB, waiting: `${NAME}/waiting`, opens: NAME, entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
