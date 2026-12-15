/**
 * The lab's worker inventory: one entry per standard worker, written when the
 * lab opens. The entry says what the worker's door takes, and the workforce
 * client reads it before a send that carries turn `fields` (a *Code with*
 * pick): with no entry, that send is refused before anything is sent.
 *
 * The entries are written from inside a flow ({@link inventoryWriterFlow}, an
 * internal action no request reaches), through the engine's own action door.
 */
import { defineFlow } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { runAction, type createFlowState } from "@flow-state-dev/engine";
import { inventoryWorkers, inventoryWriterActions, openInventory, type InventoryActionRequest, type WorkerInstallation } from "@flow-state-dev/workforce";

/** The flow the worker entries are written through. It serves no request: its one action is internal. */
export const inventoryWriterFlow = defineFlow({ kind: "inventory-writer", internal: { actions: { ...inventoryWriterActions() } } } as never)() as unknown as FlowInstance;

/**
 * Write the standard workers of the installation the kit hired (`installed`, read once the app is built) into the inventory of `orgId`, as `userId`.
 *
 * @throws Naming what could not be written: a lab whose inventory is empty refuses every pick a message carries.
 */
export async function openAppInventory(state: ReturnType<typeof createFlowState>, installed: () => WorkerInstallation | undefined, who: { userId: string; orgId: string }): Promise<void> {
  const runtime = await state.getRuntime();
  const installation = installed();
  if (installation === undefined) throw new Error("teammates: the workforce kit hired no workers, so there is no inventory to write");
  const run = async (request: InventoryActionRequest) => {
    const result = (await runAction({
      flow: inventoryWriterFlow,
      actionName: request.action,
      input: request.input,
      userId: request.userId,
      orgId: request.orgId,
      sessionId: request.sessionId,
      source: request.source,
      stores: runtime.stores,
      runtimeConfig: runtime.runtimeConfig,
    } as never)) as { error?: unknown };
    if (result?.error !== undefined) throw new Error(String((result.error as Error).message ?? result.error));
    return result;
  };
  const opened = await openInventory({ workers: inventoryWorkers(installation) }, { run, workerWriter: { flowKind: inventoryWriterFlow.kind }, ...who });
  if (opened.problems.length > 0) throw new Error(`teammates: the worker inventory did not open: ${opened.problems.join("; ")}`);
}
