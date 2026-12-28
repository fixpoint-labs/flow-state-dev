/** Document Table: its page in the main area, and the flow behind it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "document-table",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "document-table": { title: "Document Table", icon: "table", waiting: "document-table/waiting", entry: ui("main-page.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
