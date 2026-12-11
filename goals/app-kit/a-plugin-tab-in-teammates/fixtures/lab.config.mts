/**
 * The goal's Teammates: the lab's own host (`packages/teammates/host.mts`) on a fresh store over a
 * scratch checkout, with the plugin kits `GOAL_PLUGINS` names installed beside it and, when
 * `GOAL_WITHHOLD` names a built-in tab, `teammatesSidebar` without it. `fsdev dev --config` serves
 * it over the pages the run built. Nothing here is imported by Teammates' page.
 *
 * - `usage`: a tab, an item in it that opens a sheet, and that sheet.
 * - `team-notes`: only an item in the built-in `workers` tab, and the sheet it opens.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineKit } from "@flow-state-dev/core";
import { openTeammates } from "../../../../packages/teammates/host.mts";
import { teammates, teammatesSidebar } from "../../../../packages/teammates/kit.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`a-plugin-tab-in-teammates: ${key} is unset`);
  return value;
};
const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const PLUGINS = {
  usage: defineKit({
    name: "usage",
    requires: [teammates],
    contributes: () => ({
      [teammates.slots.tabs]: { usage: { title: "Usage", order: 15, entry: ui("usage-tab") } },
      [teammates.slots.tabItems]: { "usage/spend": { entry: ui("spend-item"), opens: "usage/spend" } },
      [teammates.slots.sheets]: { "usage/spend": { title: "Spend this week", entry: ui("spend-sheet") } },
    }),
    install: () => ({ flows: [] }),
  }),
  "team-notes": defineKit({
    name: "team-notes",
    requires: [teammates],
    contributes: () => ({
      [teammates.slots.tabItems]: { "workers/notes": { entry: ui("notes-item"), opens: "team-notes/notes" } },
      [teammates.slots.sheets]: { "team-notes/notes": { title: "Team notes", entry: ui("notes-sheet") } },
    }),
    install: () => ({ flows: [] }),
  }),
} as const;

const plugins = (process.env.GOAL_PLUGINS ?? "").split(",").filter((name) => name !== "");
const withhold = process.env.GOAL_WITHHOLD ?? "";
const store = need("TEAMMATES_STORE");
mkdirSync(dirname(store), { recursive: true });

export default await openTeammates({
  store,
  model: "openai/gpt-6-luna",
  userId: need("TEAMMATES_USER"),
  workdir: need("TEAMMATES_WORKDIR"),
  runsRoot: join(dirname(store), "teammates-runs"),
  scriptedHarnessStepMs: 200,
  kits: plugins.map((name) => PLUGINS[name as keyof typeof PLUGINS]()),
  ...(withhold === "" ? {} : { sidebar: teammatesSidebar().without(teammates.slots.tabs, withhold) }),
});
