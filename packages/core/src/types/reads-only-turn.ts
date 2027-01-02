// FIX-3589.
/**
 * The mark of a turn that may read but not change anything outside the app: a
 * worker answering another worker's message on the board they share. The server writes it on the
 * turn's request state as the turn starts, and a tool that changes something
 * in an outside service reads it here (`@flow-state-dev/tools/connectors`).
 */
/** The request-state field holding the mark. Absent on every other turn. */
export const READS_ONLY_TURN_STATE = "readsOnlyTurn";

/** Whether the running turn may only read. */
export function turnOnlyReads(ctx: { readonly request?: { readonly state?: unknown } }): boolean {
  return (ctx.request?.state as Record<string, unknown> | undefined)?.[READS_ONLY_TURN_STATE] === true;
}
