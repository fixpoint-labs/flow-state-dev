/**
 * The workforce kit's own read of its folders, with nothing hired: for a host
 * that needs its workers' declarations before it starts, and for a test or a
 * goal that asserts on the records.
 *
 * Node-only, by way of the engine's walk.
 */
import { defineKit } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import type { FolderSources, InstallReport } from "@flow-state-dev/engine/folder";
import { assembleRoster, type WorkforceRoster } from "./roster";
import { workforceFileSlots } from "./slots";

/**
 * Read `folders` as the workforce kit reads them at start: its file slots on
 * the shared walk, then the roster.
 *
 * @throws The app's refusal when it would not start: every file a reader
 *   refused, and every problem putting the roster together, named.
 */
export async function readWorkforceRoster(folders: FolderSources): Promise<WorkforceRoster & { readonly report: InstallReport }> {
  let roster: WorkforceRoster | undefined;
  const reader = defineKit({ name: "workforce-files", slots: workforceFileSlots, install: ({ slots }) => ((roster = assembleRoster(slots)), { flows: [] }) });
  const state = createFlowState({ kits: [reader()], folders, stores: { read: { primary: inMemoryStores() } } });
  try {
    const { installReport } = await state.getRuntime();
    return { ...roster!, report: installReport };
  } finally {
    await state.dispose();
  }
}
