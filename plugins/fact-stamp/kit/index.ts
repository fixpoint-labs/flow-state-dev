/** Fact Stamp: a row in the sidebar, the sheet with your drafts, a button under each reply, Checker's tools, and the flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets", replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "fact-stamp",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/fact-stamp": { opens: "fact-stamp/desk", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "fact-stamp/desk": { title: "Fact Stamp", entry: ui("desk-sheet.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "fact-stamp": { title: "Check the facts", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
