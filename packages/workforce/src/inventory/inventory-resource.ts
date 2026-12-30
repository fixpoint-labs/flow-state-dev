// FIX-2774.
/**
 * The organization's worker inventory under one accessor: a block that reads
 * the inventory and the flow that installs it must name the same one, with
 * the one declaration, `workerInventoryResource`. The roster flow declares
 * it, and its inbox view reads it.
 */

/** The accessor the inventory is read under. */
export const INVENTORY_RESOURCE = "inventoryWorkers";
