// BR-18; BR-38.
/**
 * A project's reads: the rows the user reads.
 *
 * **The rows.** Every row of the organization's `projects` and of the user's
 * own private one, read whole and kept current by `react`'s `useResource`
 * (the directory holds the one read, `directory.tsx`), each parsed by
 * `toProject` (`project.ts`) so a row an earlier version wrote still reads.
 */
import type { ViewReadFailure } from "./failure";
import type { ProjectVisibility } from "./project";

/** A project's address: where it lives, and its id. */
export type ProjectAddress = { visibility: ProjectVisibility; id: string };

/** A read on screen: its value once it lands, why the last read failed, and a read on demand. */
export type ScreenRead<T> = { value: T | undefined; failure: ViewReadFailure | undefined; refresh: () => void };
