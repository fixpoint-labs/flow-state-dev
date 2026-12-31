/** Linear: its own MCP tools for its teammate, and cards for what it finds, and a page for approvals and the changes made. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, defineMixin } from "@flow-state-dev/core";
import { connectTo, keyOf } from "./connection";
import { createFlow } from "./flow";
import { resources } from "./store";
import { linearTools } from "./tools";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "linear",
  requires: [WORKSTATION, WORKFORCE, CARDS],
  contributes: () => {
    const key = keyOf();
    return {
      // Off until a worker's file picks it: `mixins: { linear: [tools] }`.
      [WORKFORCE.slots.uses]: [defineMixin({ name: "linear", resources, presets: { tools: { tools: key === undefined ? [] : linearTools(connectTo(key)) }, default: [] } })],
      [WORKSTATION.slots.pages]: { linear: { title: "Linear", icon: "kanban", entry: ui("main-page.tsx") } },
      [CARDS.slots.renderers]: Object.fromEntries(["issues", "issue", "progress", "activity", "change"].map((name) => [`data:linear:${name}`, { entry: ui(`card-${name}.tsx`) }])),
    };
  },
  install: () => {
    const key = keyOf();
    return { flows: [createFlow(key === undefined ? undefined : connectTo(key))] };
  },
});
