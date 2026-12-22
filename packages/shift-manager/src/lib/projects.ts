// BR-18; BR-38.
/**
 * A project's reads: the rows the user reads, and the Lab's project setup.
 *
 * **The rows.** Every row of the organization's `projects` and of the user's
 * own private one, read whole and kept current by `react`'s `useResource`
 * (the directory holds the one read, `directory.tsx`), each parsed by
 * `toProject` (`project.ts`) so a row an earlier version wrote still reads.
 *
 * **The project setup**: the standard worker each user talks to a project
 * through, their project coordinator, from workforce's `projectSetup` view.
 * A Lab with no projects flow serves no such view (404), and has none.
 */
import { useView } from "@flow-state-dev/react";
import { projectSetupView, type ProjectSetup } from "@flow-state-dev/workforce/browser";
import { useLab } from "./lab-data";
import { useReadAgainOnR } from "./page-reads";
import type { ViewReadFailure } from "./failure";
import type { ProjectVisibility } from "./project";

/** A project's address: where it lives, and its id. */
export type ProjectAddress = { visibility: ProjectVisibility; id: string };

/** A read on screen: its value once it lands, why the last read failed, and a read on demand. */
export type ScreenRead<T> = { value: T | undefined; failure: ViewReadFailure | undefined; refresh: () => void };

/**
 * The Lab's project setup, from workforce's `projectSetup` view, read with no
 * session and kept current by it. `null` for a Lab that serves none (a 404):
 * it has no projects flow, so no project coordinator.
 */
export function useProjectSetup(): ScreenRead<ProjectSetup | null> {
  const { client } = useLab();
  const { value, failure, refresh } = useView(projectSetupView, {}, { client });
  useReadAgainOnR(refresh);
  const none = value === undefined && failure?.httpStatus === 404;
  return { value: none ? null : value, failure: none ? undefined : failure, refresh };
}
