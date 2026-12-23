/** War Room: a row in the sidebar that opens the room, its teammates' tools, what it notes when they start and end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin, onSettled, onStarted } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", started: "workforce.hooks.requestStarted", settled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "war-room",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.started]: [onStarted],
    [WORKFORCE.slots.settled]: [onSettled],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/war-room": { opens: "war-room/room", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "war-room/room": { title: "War Room", entry: ui("room-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
