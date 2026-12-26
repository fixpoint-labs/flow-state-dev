/** Evidence Board: its page with a tab on the left rail, a button under each reply that takes it there, Analyst's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "evidence-board",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [TEAMMATES.slots.pages]: { "evidence-board": { title: "Evidence Board", icon: "scale", waiting: "evidence-board/waiting", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "evidence-board/weigh": { title: "Weigh the evidence", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
