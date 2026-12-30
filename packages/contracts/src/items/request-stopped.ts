/**
 * The status item the runtime writes when a request is stopped: its code, and
 * the one test for it, so a reader never matches the code by hand.
 */

/** The `detail.code` of the status item that records a request was stopped. */
export const REQUEST_STOPPED_CODE = "system.request_aborted";

/** Whether `item` is the status item that records its request was stopped. */
export function isRequestStoppedItem(item: { readonly type: string; readonly detail?: unknown }): boolean {
  const detail = item.detail;
  return item.type === "status" && typeof detail === "object" && detail !== null && (detail as { code?: unknown }).code === REQUEST_STOPPED_CODE;
}
