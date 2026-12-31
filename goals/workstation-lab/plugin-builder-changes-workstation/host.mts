/**
 * The scripted legs' `flow-state start`: the app kit's `createAppCli` as `packages/workstation/cli/bin.ts`
 * builds it (its restart parent, start secret and supervised restart, the folder's settings, keys
 * and trust), with only the model swapped for the scripted one (`script.mts`) through
 * `workstationApp`'s override. `GOAL_PAGES` names the pages it serves (a built folder); `GOAL_OUTSIDE`
 * the absolute folder the misled turn points at; `GOAL_GIT` the address of the plugin leg g adds. Started through `start.mjs`, which loads tsx the
 * way `teammates.mjs` does, so each restarted child loads it the same way.
 */
import { createAppCli } from "@flow-state-dev/app/host";
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { workstation } from "../../../packages/workstation/kit.mts";
import { OLD_LAYOUT } from "../../../packages/workstation/server/kit.ts";
import { scriptedResolver } from "./script.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`plugin-builder goal host: ${key} is unset`);
  return value;
};

const cli = createAppCli({
  app: "workstation",
  kit: workstation,
  defaultFolder: "~/Workstation",
  oldLayout: OLD_LAYOUT,
  pages: need("GOAL_PAGES"),
  gitRepository: true,
  start: (opened) => workstationApp(opened, { modelResolver: scriptedResolver(need("GOAL_OUTSIDE"), need("GOAL_GIT")) as never, scriptedHarnessStepMs: 200 }),
});
await cli.run(process.argv);
