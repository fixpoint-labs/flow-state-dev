/** Prototype Wall: the wall in the main content area, a card for a conversation, the three builders' tools, and the wall's flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { taskEnded, turnEnded } from "./hook";
import { mixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestFinished: "workforce.hooks.requestFinished", taskSettled: "workforce.hooks.taskSettled" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "prototype-wall",
  requires: [WORKSTATION, WORKFORCE, CARDS],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.requestFinished]: [turnEnded],
    [WORKFORCE.slots.taskSettled]: [taskEnded],
    [WORKSTATION.slots.pages]: { "prototype-wall": { title: "Prototype Wall", icon: "layout-grid", entry: ui("wall-page.tsx") } },
    [CARDS.slots.renderers]: { "data:prototype-wall:versions": { entry: ui("versions-card.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
