/**
 * The fixture host: hands `createFlowState` two scopes and its answers about
 * them, as `@flow-state-dev/app/host`'s readers would. The goal writes the
 * scopes and the enable record to a temp folder and names them here:
 *
 * - `FILES_USER`, `FILES_REPO`: the user's and the repo's `.flow-state/`.
 * - `FILES_TRUST`: `yes` trusts the repo's folder, `no` answers no, `omit`
 *   passes no `trusted` at all.
 * - `FILES_ENABLES`: a JSON file of `{ <scope path>: { <plugin>: { hash } } }`,
 *   what `add` would have recorded.
 * - `GOAL_CASE=required-slot` also lists the `strict` kit.
 *
 * `plugin` reads a plugin's `package.json` for its `flowState.required` list, as
 * the app kit's `checkPlugin` does; this fixture checks no host range.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { notes, strict } from "./kits.mts";

const user = process.env.FILES_USER!;
const repo = process.env.FILES_REPO!;
const trust = process.env.FILES_TRUST ?? "yes";
const enables = JSON.parse(readFileSync(process.env.FILES_ENABLES!, "utf8")) as Record<string, Record<string, { hash: string }>>;

export default createFlowState({
  kits: [notes(), ...(process.env.GOAL_CASE === "required-slot" ? [strict()] : [])],
  folders: {
    scopes: [
      { path: user, scope: "user" },
      { path: repo, scope: "folder" },
    ],
    ...(trust === "omit" ? {} : { trusted: (scopePath: string) => trust === "yes" && scopePath === repo }),
    enables: (scopePath) => enables[scopePath] ?? {},
    plugin: ({ path }) => {
      const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { flowState?: { required?: string[] } };
      return { fills: true, required: manifest.flowState?.required ?? [] };
    },
  },
  stores: { default: { primary: inMemoryStores() } },
});
