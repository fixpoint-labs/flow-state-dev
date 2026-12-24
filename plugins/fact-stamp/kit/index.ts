/** Fact Stamp: its page in the main content area, a button under each reply, Checker's tools, and the flow. */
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
  name: "fact-stamp",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [TEAMMATES.slots.pages]: { "fact-stamp": { title: "Fact Stamp", icon: "search", waiting: "fact-stamp/waiting", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "fact-stamp": { title: "Check the facts", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
