/** Prototype Wall: a row in the sidebar that opens the wall, a card for a conversation, three rival builders' tools, and the wall's flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { taskEnded, turnEnded } from "./hook";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestFinished: "workforce.hooks.requestFinished", taskSettled: "workforce.hooks.taskSettled" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "prototype-wall",
  requires: [TEAMMATES, WORKFORCE, CARDS],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.requestFinished]: [turnEnded],
    [WORKFORCE.slots.taskSettled]: [taskEnded],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/prototype-wall": { opens: "prototype-wall/wall", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "prototype-wall/wall": { title: "Prototype Wall", entry: ui("wall-sheet.tsx") } },
    [CARDS.slots.renderers]: { "data:prototype-wall:versions": { entry: ui("versions-card.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
