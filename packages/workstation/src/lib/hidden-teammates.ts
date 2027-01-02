/**
 * The teammates a plugin brought that aren't on the user's list (`userSession: none`): each has its
 * plugin's page in the list's place. What opens a teammate opens that page, and what waits on the
 * user with one is counted on the page's tab. Workstation's own workers on no list (the coders, the
 * Plugin Builder) came with no plugin, so they are none of these.
 */
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { PluginAdds } from "../../server/plugin-adds.ts";
import { isTeammate } from "./roster";

/** The plugins' teammates among `workers` that are on no list, each with its plugin's page, by its key in the `pages` slot: the first, when it has one. `from` names each worker's plugin, and `adds` what each plugin adds. */
export function hiddenTeammates(workers: readonly RosterEntry[], from: Readonly<Record<string, string>> = {}, adds: Readonly<PluginAdds> = {}) {
  return workers.flatMap((worker) => {
    const plugin = from[worker.id];
    if (plugin === undefined || isTeammate(worker)) return [];
    return [{ worker, page: adds[plugin]?.find((add) => add.kind === "page")?.key }];
  });
}
