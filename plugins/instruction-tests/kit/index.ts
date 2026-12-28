/** Instruction Tests: its page, a button under each reply that opens it, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "instruction-tests",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "instruction-tests": { title: "Instruction Tests", icon: "flask", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "instruction-tests/save": { title: "Save as test", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
