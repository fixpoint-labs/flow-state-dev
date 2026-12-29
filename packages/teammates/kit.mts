/**
 * `@flow-state-dev/teammates/kit`: `teammates`, its UI slots (`server/slots.ts`), filled only by a kit that requires it,
 * `coder`, the coding part of the teammate forms, `devtool`, the DevTool's tab, and `teammatesSidebar`, which fills `sections` with the built-in ones. An app withholds a built-in with
 * `teammatesSidebar().without(teammates.slots.sections, key)`.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { configSchema } from "./server/config-schema.ts";
import { slots } from "./server/slots.ts";
export type { OpenPage, TeammatesCardProps, TeammatesContentTabProps, TeammatesLinks, TeammatesPageProps, TeammatesPanelTabProps, TeammatesReplyButtonProps, TeammatesSheetProps, TeammatesSidebarProps, TeammatesWorkerSettingsProps } from "./src/components/fill-props.ts";

/**
 * Teammates' kit. Its `config` is Teammates' settings, `.flow-state/settings.json` → `teammates`
 * (`server/config-schema.ts`, read by `server/kit.ts`).
 */
export const teammates = defineKit({ name: "teammates", config: configSchema, slots, install: () => ({ flows: [] }) });

/** A built-in fill's module: the source beside `kit.mts` in a checkout, its build beside `dist/kit.mjs` in an install. */
const fill = (name: string, folder = "sidebar-fills") => join(dirname(fileURLToPath(import.meta.url)), "src", folder, `${name}${import.meta.url.endsWith(".mts") ? ".ts" : ".js"}`);
/** The default sidebar's built-in sections, by the public key an app withholds one by: the team list, the teammates that hand no work on, and the ones plugins added. */
export const BUILT_IN_SECTIONS = Object.freeze({
  workers: { title: "Team", order: 10, entry: fill("workers") },
  contributors: { title: "Experts", order: 20, entry: fill("contributors") },
  plugins: { title: "From plugins", order: 30, entry: fill("plugins") },
});

/** Fills `teammates`' sections with {@link BUILT_IN_SECTIONS}. */
export const teammatesSidebar = defineKit({
  name: "teammates-sidebar",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.sections]: { ...BUILT_IN_SECTIONS } }),
  install: () => ({ flows: [] }),
});

// FIX-3295 D1.
/** The coding part of the teammate forms: which coders a teammate can hand work to. An app without coding leaves it out: `coder().without(teammates.slots.workerSettings, "coder")`. */
export const coder = defineKit({
  name: "coder",
  requires: [teammates, harnesses],
  contributes: () => ({ [teammates.slots.workerSettings]: { coder: { title: "Can hand coding to", order: 10, entry: fill("coders", "coder-fills") } } }),
  install: () => ({ flows: [] }),
});

// FIX-3449.
/** The DevTool as a page with a tab of its own, last on the rail. `openPage("devtool", sessionId)` opens it on one session. Installed only when the `devtool` setting is on. */
export const devtool = defineKit({
  name: "teammates-devtool",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.pages]: { devtool: { title: "DevTool", icon: "wrench", entry: fill("page", "devtool-fills") } } }),
  install: () => ({ flows: [] }),
});
