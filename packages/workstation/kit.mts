/**
 * `@flow-state-dev/workstation/kit`: `workstation`, its UI slots (`server/slots.ts`), filled only by a kit that requires it,
 * `coder`, the coding part of the teammate forms, `work`, the *Work* tab, `devtool`, the DevTool's tab, and `workstationSidebar`, which fills `sections` with the built-in ones. An app withholds a built-in with
 * `workstationSidebar().without(workstation.slots.sections, key)`.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { workItems } from "@flow-state-dev/work-items";
import { configSchema } from "./server/config-schema.ts";
import { slots } from "./server/slots.ts";
export type { OpenPage, WorkstationCardProps, WorkstationContentTabProps, WorkstationLinks, WorkstationPageProps, WorkstationPanelTabProps, WorkstationReplyButtonProps, WorkstationResultSectionProps, WorkstationSheetProps, WorkstationSidebarProps, WorkstationWorkerSettingsProps } from "./src/components/fill-props.ts";

/**
 * Workstation's kit. Its `config` is Workstation's settings, `.flow-state/settings.json` → `workstation`
 * (`server/config-schema.ts`, read by `server/kit.ts`).
 */
export const workstation = defineKit({ name: "workstation", config: configSchema, slots, install: () => ({ flows: [] }) });

/** A built-in fill's module: the source beside `kit.mts` in a checkout, its build beside `dist/kit.mjs` in an install. */
const fill = (name: string, folder = "sidebar-fills") => join(dirname(fileURLToPath(import.meta.url)), "src", folder, `${name}${import.meta.url.endsWith(".mts") ? ".ts" : ".js"}`);
/** The default sidebar's built-in sections, by the public key an app withholds one by: your direct reports, and the ones plugins added. */
export const BUILT_IN_SECTIONS = Object.freeze({
  workers: { title: "Direct Reports", order: 10, entry: fill("workers") },
  plugins: { title: "From plugins", order: 30, entry: fill("plugins") },
});

/** Fills `workstation`'s sections with {@link BUILT_IN_SECTIONS}. */
export const workstationSidebar = defineKit({
  name: "workstation-sidebar",
  requires: [workstation],
  contributes: () => ({ [workstation.slots.sections]: { ...BUILT_IN_SECTIONS } }),
  install: () => ({ flows: [] }),
});

// FIX-3295 D1.
/** The coding part of the teammate forms: which coders a teammate can hand work to. An app without coding leaves it out: `coder().without(workstation.slots.workerSettings, "coder")`. */
export const coder = defineKit({
  name: "coder",
  requires: [workstation, harnesses],
  contributes: () => ({ [workstation.slots.workerSettings]: { coder: { title: "Can hand coding to", order: 10, entry: fill("coders", "coder-fills") } } }),
  install: () => ({ flows: [] }),
});

// FIX-3539.
const WORK = { title: "Work", icon: "kanban", order: 10 } as const;
/** The *Work* tab: the list of work items and a page for each. Its count is what waits on the user. */
export const work = defineKit({
  name: "workstation-work",
  requires: [workstation, workItems],
  contributes: () => ({
    [workstation.slots.pages]: { work: { ...WORK, entry: fill("page", "work-fills") } },
    [workstation.slots.sidebars]: { work: { ...WORK, opens: "work", waiting: "work-item/needsYouCount", entry: fill("sidebar", "work-fills") } },
  }),
  install: () => ({ flows: [] }),
});

/** The DevTool as a page with a tab of its own, installed when the `devtool` setting is on. `openPage("devtool", sessionId)` opens it on one session. */
export const devtool = defineKit({ name: "workstation-devtool", requires: [workstation], contributes: () => ({ [workstation.slots.pages]: { devtool: { title: "DevTool", icon: "wrench", entry: fill("page", "devtool-fills") } } }), install: () => ({ flows: [] }) });
