/**
 * The scripted legs' `teammates start`: the app kit's `createAppCli` as `packages/teammates/cli/bin.ts`
 * builds it (its restart parent, start secret and supervised restart, the folder's settings, keys
 * and trust), with only the model swapped for the scripted one (`script.mts`) through
 * `teammatesApp`'s override. `GOAL_PAGES` names the pages it serves (a built folder); `GOAL_OUTSIDE`
 * the absolute folder the misled turn points at. Started through `start.mjs`, which loads tsx the
 * way `teammates.mjs` does, so each restarted child loads it the same way.
 */
import { createAppCli } from "@flow-state-dev/app/host";
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { teammates } from "../../../packages/teammates/kit.mts";
import { OLD_LAYOUT } from "../../../packages/teammates/server/kit.ts";
import { scriptedResolver } from "./script.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`plugin-builder goal host: ${key} is unset`);
  return value;
};

const cli = createAppCli({
  app: "teammates",
  kit: teammates,
  defaultFolder: "~/Teammates",
  oldLayout: OLD_LAYOUT,
  pages: need("GOAL_PAGES"),
  gitRepository: true,
  start: (opened) => teammatesApp(opened, { modelResolver: scriptedResolver(need("GOAL_OUTSIDE")) as never, scriptedHarnessStepMs: 200 }),
});
await cli.run(process.argv);
