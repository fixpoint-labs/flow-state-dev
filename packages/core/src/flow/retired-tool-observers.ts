/**
 * The tool observers a `tools` config no longer takes, refused by name where a
 * `tools` config is read: a flow definition, a flow copy and a generator's
 * `flowTools`.
 */
// BP-034.
/** The tool observers a `tools` config used to take. The refusal test reads this list. */
export const REMOVED_TOOL_OBSERVERS = ["onToolStarted", "onToolCompleted", "onToolErrored"] as const; // retired-name-refusal: the names it refuses

/**
 * Refuse a removed tool observer by name. A `tools` config written for one
 * would otherwise build cleanly and its observer would never run. `where`
 * names the config that carried it, e.g. `Flow "support"`.
 */
export function rejectToolObservers(tools: unknown, where: string, field: string): void {
  if (typeof tools !== "object" || tools === null) return;
  for (const key of REMOVED_TOOL_OBSERVERS) {
    if (Object.hasOwn(tools, key)) {
      throw new Error(
        `${where} sets "${field}.${key}", which was removed. ` +
          `To observe tool calls, read their block_trace items; to run work around one, do it in the tool block ` +
          `or fill a point it declares through its own "hooks".`
      );
    }
  }
}
