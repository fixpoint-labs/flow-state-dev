/**
 * A section's outcome, as a screen draws it: its value, or why its read
 * failed, in react's own failure shape (`ViewReadFailure`), so a Retry note
 * reads the same whether a hook's read failed or a write the screen sent was
 * refused.
 *
 * The one shift-manager file that imports `failureOf` and `ViewReadFailure`
 * from react; every other file takes them from here.
 */
import type { ViewReadFailure } from "@flow-state-dev/react/internal";

/** React's reader of a thrown value as a `ViewReadFailure`, and that shape. */
export { failureOf, type ViewReadFailure } from "@flow-state-dev/react/internal";

/** One section's outcome: its value, or why it has none. */
export type Section<T> = { ok: true; value: T } | { ok: false; failure: ViewReadFailure };
