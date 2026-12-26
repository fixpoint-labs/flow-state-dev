/** Living Spec: its page, its teammate's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "living-spec",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [TEAMMATES.slots.pages]: { "living-spec": { title: "Living Spec", icon: "circle-check", waiting: "living-spec/broken", entry: ui("main-page.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
