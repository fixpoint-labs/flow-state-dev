/** Security Review: its page with a tab on the left rail, and the flow behind it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "security-review",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "security-review": { title: "Security Review", icon: "shield", waiting: "security-review/waiting", entry: ui("main-page.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
