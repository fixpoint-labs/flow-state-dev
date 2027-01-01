/** Task Monitor: a page on the left rail, a button under each reply, the sheets it opens, the hook that watches, and the analyst with its tools, its card and its panel tab. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { ANALYST } from "../ui/rules";
import { analystMixin } from "./analyst";
import { createFlow } from "./flow";
import { watch } from "./watch";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sheets: "workstation.sheets", replyButtons: "workstation.replyButtons", panelTabs: "workstation.panelTabs" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", flows: "workforce.flows", hooks: { requestFinished: "workforce.hooks.requestFinished" } } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "task-monitor",
  requires: [WORKSTATION, WORKFORCE, CARDS],
  contributes: () => {
    let team: WorkerInstallation | undefined;
    return {
      // The team as it was put together at start, for the analyst to look at. It adds no flow.
      [WORKFORCE.slots.flows]: { "task-monitor": (installation: WorkerInstallation) => ((team = installation), []) },
      [WORKFORCE.slots.uses]: [analystMixin(() => team)],
      [WORKFORCE.slots.hooks.requestFinished]: [watch],
      [WORKSTATION.slots.pages]: { "task-monitor": { title: "Task Monitor", icon: "target", waiting: "task-monitor/waiting", entry: ui("main-page.tsx") } },
      [WORKSTATION.slots.sheets]: { "task-monitor/report": { title: "Look into this", entry: ui("report-sheet.tsx") }, "task-monitor/case": { title: "What was found out", entry: ui("case-sheet.tsx") } },
      [WORKSTATION.slots.panelTabs]: { "task-monitor": { title: "Found out", icon: "target", worker: ANALYST, entry: ui("panel.tsx") } },
      [CARDS.slots.renderers]: { "data:task-monitor:case": { entry: ui("case-card.tsx") } },
      [WORKSTATION.slots.replyButtons]: { "task-monitor": { title: "Look into this", icon: "target", entry: ui("reply-button.tsx") } },
    };
  },
  install: () => ({ flows: [createFlow()] }),
});
