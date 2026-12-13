/**
 * The workforce kit's own read of its folders, with nothing hired: for a host
 * that needs its workers' declarations before it starts, and for a test or a
 * goal that asserts on the records.
 *
 * Node-only, by way of the engine's walk.
 */
import { fillSlotsFromFiles, type FolderSources, type InstallReport } from "@flow-state-dev/engine/folder";
import { assembleRoster, type WorkforceFills, type WorkforceRoster } from "./roster";
import { workforceFileSlots } from "./slots";

/**
 * Read `folders` as the workforce kit reads them at start: its file slots on
 * the shared walk, then the roster.
 *
 * @throws When the kit would not start: every file a reader refused, and every
 *   problem putting the roster together, named.
 */
export async function readWorkforceRoster(folders: FolderSources): Promise<WorkforceRoster & { readonly report: InstallReport }> {
  const { values, report, problems } = await fillSlotsFromFiles(workforceFileSlots, folders);
  if (problems.length > 0) throw new Error(`the workforce folder did not load:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  return { ...assembleRoster(values as unknown as WorkforceFills), report };
}
