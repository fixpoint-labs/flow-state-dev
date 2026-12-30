/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the Workstation folder
 * `fsdev dev` runs in (a scratch repository the run made with `workstationFolder`), its store in that
 * folder's data root, with the plugin kits `GOAL_PLUGINS` names installed beside it and, when
 * `GOAL_WITHHOLD` names a built-in section, `workstationSidebar` without it. `fsdev dev --config` serves
 * it over the pages the run built. Nothing here is imported by Workstation's page.
 *
 * - `usage`: a section, an item in it that opens a sheet, and that sheet.
 * - `team-notes`: only an item in the built-in `workers` section, and the sheet it opens.
 * - `panel-log`: a tab of every teammate's right panel, and the sheet it opens.
 * - `ledger`: a sidebar of its own on the rail (the pins goal, `goals/workstation-lab/pins-a-teammate-to-the-rail`).
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineKit } from "@flow-state-dev/core";
import { openWorkstation } from "../../../../packages/workstation/host.mts";
import { workstation, workstationSidebar } from "../../../../packages/workstation/kit.mts";
import { workstationStore } from "../../../workstation-lab/lab.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`a-plugin-section-in-workstation: ${key} is unset`);
  return value;
};
const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const PLUGINS = {
  usage: defineKit({
    name: "usage",
    requires: [workstation],
    contributes: () => ({
      [workstation.slots.sections]: { usage: { title: "Usage", order: 15, entry: ui("usage-section") } },
      [workstation.slots.sectionItems]: { "usage/spend": { entry: ui("spend-item"), opens: "usage/spend" } },
      [workstation.slots.sheets]: { "usage/spend": { title: "Spend this week", entry: ui("spend-sheet") } },
    }),
    install: () => ({ flows: [] }),
  }),
  "team-notes": defineKit({
    name: "team-notes",
    requires: [workstation],
    contributes: () => ({
      [workstation.slots.sectionItems]: { "workers/notes": { entry: ui("notes-item"), opens: "team-notes/notes" } },
      [workstation.slots.sheets]: { "team-notes/notes": { title: "Team notes", entry: ui("notes-sheet") } },
    }),
    install: () => ({ flows: [] }),
  }),
  "panel-log": defineKit({
    name: "panel-log",
    requires: [workstation],
    contributes: () => ({
      [workstation.slots.panelTabs]: { log: { title: "Log", entry: ui("log-tab") } },
      [workstation.slots.sheets]: { "panel-log/log": { title: "Panel log", entry: ui("log-sheet") } },
    }),
    install: () => ({ flows: [] }),
  }),
  ledger: defineKit({
    name: "ledger",
    requires: [workstation],
    contributes: () => ({ [workstation.slots.sidebars]: { ledger: { title: "Ledger", entry: ui("ledger-sidebar") } } }),
    install: () => ({ flows: [] }),
  }),
} as const;

const plugins = (process.env.GOAL_PLUGINS ?? "").split(",").filter((name) => name !== "");
const withhold = process.env.GOAL_WITHHOLD ?? "";
const workdir = process.cwd();
const store = workstationStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openWorkstation({
  store,
  model: "openai/gpt-6-luna",
  userId: need("WORKSTATION_USER"),
  workdir,
  runsRoot: join(dirname(store), "runs"),
  scriptedHarnessStepMs: 200,
  kits: plugins.map((name) => PLUGINS[name as keyof typeof PLUGINS]()),
  ...(withhold === "" ? {} : { sidebar: workstationSidebar().without(workstation.slots.sections, withhold) }),
});
