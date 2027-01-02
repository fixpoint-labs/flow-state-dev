/** Runbooks: its page with a list beside it, a button under a reply, its flow, and the flow Runbook Clerk runs the runs on. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { CLERK_FLOW, clerk } from "./clerk";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars", replyButtons: "workstation.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "runbooks",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.workerFlows]: { [CLERK_FLOW]: clerk },
    [WORKSTATION.slots.pages]: { runbooks: { title: "Runbooks", icon: "route", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { runbooks: { title: "Runbooks", icon: "route", waiting: "runbooks/waiting", opens: "runbooks", entry: ui("main-list.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "runbooks/from-reply": { title: "Make a runbook", icon: "route", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
