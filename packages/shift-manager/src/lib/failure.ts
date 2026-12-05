/**
 * A section's outcome, as a screen draws it: its value, or why its read
 * failed, in react's own failure shape (`ViewReadFailure`), so a Retry note
 * reads the same whether a hook's read failed or a write the screen sent was
 * refused.
 */
import type { ViewReadFailure } from "@flow-state-dev/react/internal";

/** One section's outcome: its value, or why it has none. */
export type Section<T> = { ok: true; value: T } | { ok: false; failure: ViewReadFailure };
