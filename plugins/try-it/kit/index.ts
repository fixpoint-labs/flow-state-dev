/** Try it: a section under a coding task's result that runs the app from its branch, and the flow behind it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { resultSections: "workstation.resultSections" } } as const;

export default defineKit({
  name: "try-it",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.resultSections]: { "try-it": { title: "Try it", order: 10, entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "section.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
